import { Injectable, Inject } from "@nestjs/common";
import { and, eq, sql } from "drizzle-orm";
import { DB, Database } from "../../db/db.module";
import { events, endpoints, deliveries } from "../../db/schema";
import { PublishEventDto } from "./dto";

export interface PublishResult {
  eventId: string;
  deduplicated: boolean;
  deliveriesCreated: number;
}

@Injectable()
export class EventsService {
  constructor(@Inject(DB) private readonly db: Database) {}

  /**
   * Persist the event and fan out one pending delivery per matching enabled
   * endpoint, in one transaction, then return. Delivery happens later in the
   * worker. Idempotent on (tenantId, idempotencyKey): a retried publish returns
   * the original event and creates no new fan-out.
   */
  async publish(
    tenantId: string,
    dto: PublishEventDto,
  ): Promise<PublishResult> {
    return this.db.transaction(async (tx) => {
      const inserted = await tx
        .insert(events)
        .values({
          tenantId,
          eventType: dto.eventType,
          payload: dto.payload,
          idempotencyKey: dto.idempotencyKey,
        })
        .onConflictDoNothing({
          target: [events.tenantId, events.idempotencyKey],
        })
        .returning({ id: events.id });

      if (inserted.length === 0) {
        const [existing] = await tx
          .select({ id: events.id })
          .from(events)
          .where(
            and(
              eq(events.tenantId, tenantId),
              eq(events.idempotencyKey, dto.idempotencyKey),
            ),
          )
          .limit(1);
        return {
          eventId: existing.id,
          deduplicated: true,
          deliveriesCreated: 0,
        };
      }

      const eventId = inserted[0].id;

      const matching = await tx
        .select({ id: endpoints.id })
        .from(endpoints)
        .where(
          and(
            eq(endpoints.tenantId, tenantId),
            eq(endpoints.status, "enabled"),
            sql`${dto.eventType} = ANY(${endpoints.eventTypes})`,
          ),
        );

      if (matching.length === 0) {
        return { eventId, deduplicated: false, deliveriesCreated: 0 };
      }

      const created = await tx
        .insert(deliveries)
        .values(matching.map((e) => ({ eventId, endpointId: e.id, tenantId })))
        .onConflictDoNothing({
          target: [deliveries.eventId, deliveries.endpointId],
        })
        .returning({ id: deliveries.id });

      return {
        eventId,
        deduplicated: false,
        deliveriesCreated: created.length,
      };
    });
  }
}
