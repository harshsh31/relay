import {
  Injectable,
  Inject,
  NotFoundException,
  ConflictException,
} from "@nestjs/common";
import { and, eq, desc } from "drizzle-orm";
import { DB, Database } from "../../db/db.module";
import { deliveries, attempts, type Delivery } from "../../db/schema";

@Injectable()
export class DeliveriesService {
  constructor(@Inject(DB) private readonly db: Database) {}

  listByEvent(tenantId: string, eventId: string): Promise<Delivery[]> {
    return this.db
      .select()
      .from(deliveries)
      .where(
        and(eq(deliveries.tenantId, tenantId), eq(deliveries.eventId, eventId)),
      );
  }

  listByEndpoint(tenantId: string, endpointId: string): Promise<Delivery[]> {
    return this.db
      .select()
      .from(deliveries)
      .where(
        and(
          eq(deliveries.tenantId, tenantId),
          eq(deliveries.endpointId, endpointId),
        ),
      );
  }

  async getWithAttempts(tenantId: string, id: string) {
    const delivery = await this.findOwned(tenantId, id);
    const history = await this.db
      .select()
      .from(attempts)
      .where(eq(attempts.deliveryId, id))
      .orderBy(desc(attempts.attemptNumber));
    return { ...delivery, attempts: history };
  }

  async replay(tenantId: string, id: string): Promise<Delivery> {
    const delivery = await this.findOwned(tenantId, id);
    if (delivery.status === "in_flight") {
      throw new ConflictException("Delivery is in flight; cannot replay");
    }
    const [row] = await this.db
      .update(deliveries)
      .set(this.requeue())
      .where(and(eq(deliveries.id, id), eq(deliveries.tenantId, tenantId)))
      .returning();
    return row;
  }

  async replayDeadLettered(
    tenantId: string,
    endpointId: string,
  ): Promise<{ replayed: number }> {
    const rows = await this.db
      .update(deliveries)
      .set(this.requeue())
      .where(
        and(
          eq(deliveries.tenantId, tenantId),
          eq(deliveries.endpointId, endpointId),
          eq(deliveries.status, "dead_letter"),
        ),
      )
      .returning({ id: deliveries.id });
    return { replayed: rows.length };
  }

  // Reset to pending with a fresh retry budget.
  private requeue() {
    return {
      status: "pending" as const,
      attemptCount: 0,
      nextAttemptAt: new Date(),
      lockedAt: null,
      lockedBy: null,
      deadLetteredAt: null,
      deliveredAt: null,
      updatedAt: new Date(),
    };
  }

  private async findOwned(tenantId: string, id: string): Promise<Delivery> {
    const [row] = await this.db
      .select()
      .from(deliveries)
      .where(and(eq(deliveries.id, id), eq(deliveries.tenantId, tenantId)))
      .limit(1);
    if (!row) throw new NotFoundException("Delivery not found");
    return row;
  }
}
