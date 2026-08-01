import {
  Injectable,
  Inject,
  NotFoundException,
  BadRequestException,
} from "@nestjs/common";
import { and, eq } from "drizzle-orm";
import { DB, Database } from "../../db/db.module";
import { endpoints, type Endpoint } from "../../db/schema";
import { generateSigningSecret } from "../../common/crypto/tokens";
import { SsrfGuard, SsrfBlockedError } from "../../delivery/ssrf/ssrf-guard";
import { CreateEndpointDto, UpdateEndpointDto } from "./dto";

export type PublicEndpoint = Omit<Endpoint, "signingSecret">;

function strip(e: Endpoint): PublicEndpoint {
  const { signingSecret: _omit, ...rest } = e;
  void _omit;
  return rest;
}

@Injectable()
export class EndpointsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly ssrf: SsrfGuard,
  ) {}

  // The signing secret is returned here and nowhere else.
  async create(
    tenantId: string,
    dto: CreateEndpointDto,
  ): Promise<PublicEndpoint & { signingSecret: string }> {
    this.assertUrl(dto.url);
    const signingSecret = generateSigningSecret();
    const [row] = await this.db
      .insert(endpoints)
      .values({
        tenantId,
        url: dto.url,
        eventTypes: dto.eventTypes,
        description: dto.description,
        signingSecret,
      })
      .returning();
    return { ...strip(row), signingSecret };
  }

  async list(tenantId: string): Promise<PublicEndpoint[]> {
    const rows = await this.db
      .select()
      .from(endpoints)
      .where(eq(endpoints.tenantId, tenantId));
    return rows.map(strip);
  }

  async get(tenantId: string, id: string): Promise<PublicEndpoint> {
    return strip(await this.findOwned(tenantId, id));
  }

  async update(
    tenantId: string,
    id: string,
    dto: UpdateEndpointDto,
  ): Promise<PublicEndpoint> {
    await this.findOwned(tenantId, id);
    if (dto.url) this.assertUrl(dto.url);
    const [row] = await this.db
      .update(endpoints)
      .set({
        ...(dto.url !== undefined ? { url: dto.url } : {}),
        ...(dto.eventTypes !== undefined ? { eventTypes: dto.eventTypes } : {}),
        ...(dto.description !== undefined
          ? { description: dto.description }
          : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(endpoints.id, id), eq(endpoints.tenantId, tenantId)))
      .returning();
    return strip(row);
  }

  async setStatus(
    tenantId: string,
    id: string,
    status: "enabled" | "disabled",
  ): Promise<PublicEndpoint> {
    await this.findOwned(tenantId, id);
    // Re-enabling (including from auto_disabled) clears the failure counter.
    const [row] = await this.db
      .update(endpoints)
      .set({
        status,
        disabledReason: status === "enabled" ? null : "disabled by tenant",
        consecutiveFailures: status === "enabled" ? 0 : undefined,
        updatedAt: new Date(),
      })
      .where(and(eq(endpoints.id, id), eq(endpoints.tenantId, tenantId)))
      .returning();
    return strip(row);
  }

  async remove(tenantId: string, id: string): Promise<void> {
    await this.findOwned(tenantId, id);
    await this.db
      .delete(endpoints)
      .where(and(eq(endpoints.id, id), eq(endpoints.tenantId, tenantId)));
  }

  private async findOwned(tenantId: string, id: string): Promise<Endpoint> {
    const [row] = await this.db
      .select()
      .from(endpoints)
      .where(and(eq(endpoints.id, id), eq(endpoints.tenantId, tenantId)))
      .limit(1);
    if (!row) throw new NotFoundException("Endpoint not found");
    return row;
  }

  private assertUrl(url: string): void {
    try {
      this.ssrf.assertUrlAllowed(url);
    } catch (err) {
      if (err instanceof SsrfBlockedError) {
        throw new BadRequestException(`Destination rejected: ${err.reason}`);
      }
      throw err;
    }
  }
}
