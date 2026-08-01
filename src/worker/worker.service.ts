import {
  Injectable,
  OnApplicationBootstrap,
  OnModuleDestroy,
  Inject,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PinoLogger, InjectPinoLogger } from "nestjs-pino";
import { and, eq, lte, lt, inArray, sql, count } from "drizzle-orm";
import { DB, Database } from "../db/db.module";
import { deliveries } from "../db/schema";
import type { Delivery } from "../db/schema";
import { MetricsService } from "../common/metrics/metrics.service";
import { Semaphore } from "../common/concurrency/semaphore";
import { DeliveryProcessor } from "../delivery/delivery-processor.service";

/**
 * The delivery worker. Loops: claim a batch of due deliveries with SKIP LOCKED
 * (so N workers take disjoint rows), run each through the processor under global
 * and per-endpoint concurrency caps, repeat. A separate reaper reclaims leases
 * from workers that died mid-delivery.
 */
@Injectable()
export class WorkerService implements OnApplicationBootstrap, OnModuleDestroy {
  private running = false;
  private reaperTimer?: NodeJS.Timeout;
  private readonly workerId: string;
  private readonly pollIntervalMs: number;
  private readonly batchSize: number;
  private readonly leaseMs: number;
  private readonly globalSem: Semaphore;
  private readonly perEndpointCap: number;
  private readonly endpointSems = new Map<string, Semaphore>();

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly config: ConfigService,
    private readonly processor: DeliveryProcessor,
    private readonly metrics: MetricsService,
    @InjectPinoLogger(WorkerService.name)
    private readonly logger: PinoLogger,
  ) {
    this.workerId = this.config.get<string>("worker.id")!;
    this.pollIntervalMs = this.config.get<number>("worker.pollIntervalMs")!;
    this.batchSize = this.config.get<number>("worker.batchSize")!;
    this.leaseMs = this.config.get<number>("worker.leaseMs")!;
    this.perEndpointCap = this.config.get<number>(
      "worker.perEndpointConcurrency",
    )!;
    this.globalSem = new Semaphore(
      this.config.get<number>("worker.maxConcurrency")!,
    );
  }

  onApplicationBootstrap() {
    this.running = true;
    this.logger.info({ workerId: this.workerId }, "delivery worker started");
    this.reaperTimer = setInterval(
      () => void this.reap(),
      Math.max(this.leaseMs / 2, 5_000),
    );
    void this.loop();
  }

  async onModuleDestroy() {
    this.running = false;
    if (this.reaperTimer) clearInterval(this.reaperTimer);
  }

  private async loop(): Promise<void> {
    while (this.running) {
      try {
        const claimed = await this.claim();
        if (claimed.length === 0) {
          await this.updateBacklogGauge();
          await this.sleep(this.pollIntervalMs);
          continue;
        }
        await Promise.all(claimed.map((d) => this.runOne(d)));
      } catch (err) {
        this.logger.error({ err }, "worker loop iteration failed");
        await this.sleep(this.pollIntervalMs);
      }
    }
  }

  // Take the per-endpoint permit before the global one, so work queued behind a
  // slow endpoint doesn't sit on global slots others could use.
  private async runOne(d: Delivery): Promise<void> {
    const sem = this.endpointSem(d.endpointId);
    await sem.acquire();
    try {
      await this.globalSem.run(() => this.processor.process(d));
    } catch (err) {
      // Leave the row in_flight; the reaper will reclaim it.
      this.logger.error(
        { err, deliveryId: d.id },
        "delivery processing threw; lease will be reclaimed",
      );
    } finally {
      sem.release();
    }
  }

  private endpointSem(endpointId: string): Semaphore {
    let s = this.endpointSems.get(endpointId);
    if (!s) {
      s = new Semaphore(this.perEndpointCap);
      this.endpointSems.set(endpointId, s);
    }
    return s;
  }

  // Atomically claim up to batchSize due deliveries and lease them.
  private async claim(): Promise<Delivery[]> {
    return this.db.transaction(async (tx) => {
      const due = await tx
        .select({ id: deliveries.id })
        .from(deliveries)
        .where(
          and(
            eq(deliveries.status, "pending"),
            lte(deliveries.nextAttemptAt, sql`now()`),
          ),
        )
        .orderBy(deliveries.nextAttemptAt)
        .limit(this.batchSize)
        .for("update", { skipLocked: true });

      if (due.length === 0) return [];

      return tx
        .update(deliveries)
        .set({
          status: "in_flight",
          lockedAt: new Date(),
          lockedBy: this.workerId,
          updatedAt: new Date(),
        })
        .where(
          inArray(
            deliveries.id,
            due.map((d) => d.id),
          ),
        )
        .returning();
    });
  }

  // Reclaim leases that outlived leaseMs — the worker holding them is gone.
  private async reap(): Promise<void> {
    try {
      const cutoff = new Date(Date.now() - this.leaseMs);
      const reclaimed = await this.db
        .update(deliveries)
        .set({
          status: "pending",
          lockedAt: null,
          lockedBy: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(deliveries.status, "in_flight"),
            lt(deliveries.lockedAt, cutoff),
          ),
        )
        .returning({ id: deliveries.id });
      if (reclaimed.length > 0) {
        this.logger.warn(
          { count: reclaimed.length },
          "reclaimed expired delivery leases",
        );
      }
    } catch (err) {
      this.logger.error({ err }, "reaper failed");
    }
  }

  private async updateBacklogGauge(): Promise<void> {
    const [row] = await this.db
      .select({ n: count() })
      .from(deliveries)
      .where(
        and(
          eq(deliveries.status, "pending"),
          lte(deliveries.nextAttemptAt, sql`now()`),
        ),
      );
    this.metrics.backlogDepth.set(Number(row?.n ?? 0));
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
