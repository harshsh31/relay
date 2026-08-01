import { Controller, Get, Header, Inject } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { sql } from "drizzle-orm";
import { DB, Database } from "../../db/db.module";
import { MetricsService } from "../../common/metrics/metrics.service";

@ApiTags("ops")
@Controller()
export class HealthController {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly metrics: MetricsService,
  ) {}

  @Get("health")
  async health() {
    let dbOk = true;
    try {
      await this.db.execute(sql`select 1`);
    } catch {
      dbOk = false;
    }
    return {
      status: dbOk ? "ok" : "degraded",
      checks: { database: dbOk ? "up" : "down" },
    };
  }

  @Get("metrics")
  @Header("Content-Type", "text/plain")
  async prometheus(): Promise<string> {
    return this.metrics.metrics();
  }
}
