import { Injectable, Inject } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PinoLogger, InjectPinoLogger } from "nestjs-pino";
import { eq, sql } from "drizzle-orm";
import { DB, Database } from "../db/db.module";
import { deliveries, endpoints, events, attempts } from "../db/schema";
import type { Delivery } from "../db/schema";
import { MetricsService } from "../common/metrics/metrics.service";
import { SsrfGuard, SsrfBlockedError } from "./ssrf/ssrf-guard";
import { DeliveryClient } from "./http/delivery-client";
import { buildSignatureHeaders } from "./signing/signer";
import {
  nextBackoffMs,
  shouldRetry,
  type BackoffPolicy,
} from "./retry/backoff";

type Classification = "success" | "transient_failure" | "permanent_failure";

/**
 * Runs one already-claimed delivery: load endpoint+event, SSRF-resolve, sign,
 * POST, then record the attempt and move the delivery to its next state
 * (succeed / reschedule with backoff / dead-letter) plus endpoint auto-disable.
 * Stateless per row, so the worker can run many concurrently.
 */
@Injectable()
export class DeliveryProcessor {
  private readonly policy: BackoffPolicy;
  private readonly timeoutMs: number;
  private readonly toleranceSeconds: number;
  private readonly autoDisableThreshold: number;

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly config: ConfigService,
    private readonly ssrf: SsrfGuard,
    private readonly client: DeliveryClient,
    private readonly metrics: MetricsService,
    @InjectPinoLogger(DeliveryProcessor.name)
    private readonly logger: PinoLogger,
  ) {
    this.policy = {
      baseMs: this.config.get<number>("delivery.backoffBaseMs")!,
      maxDelayMs: this.config.get<number>("delivery.backoffMaxMs")!,
      maxAttempts: this.config.get<number>("delivery.maxAttempts")!,
    };
    this.timeoutMs = this.config.get<number>("delivery.timeoutMs")!;
    this.toleranceSeconds = this.config.get<number>(
      "signature.toleranceSeconds",
    )!;
    this.autoDisableThreshold = this.config.get<number>(
      "delivery.autoDisableThreshold",
    )!;
  }

  async process(delivery: Delivery): Promise<void> {
    const attemptNumber = delivery.attemptCount + 1;

    const endpoint = (
      await this.db
        .select()
        .from(endpoints)
        .where(eq(endpoints.id, delivery.endpointId))
        .limit(1)
    )[0];

    // Endpoint deleted or disabled after fan-out: stop, don't deliver.
    if (!endpoint || endpoint.status !== "enabled") {
      await this.finish(delivery, attemptNumber, {
        classification: "permanent_failure",
        error: `endpoint ${endpoint ? endpoint.status : "missing"}`,
        durationMs: 0,
      });
      return;
    }

    const event = (
      await this.db
        .select()
        .from(events)
        .where(eq(events.id, delivery.eventId))
        .limit(1)
    )[0];
    if (!event) {
      await this.finish(delivery, attemptNumber, {
        classification: "permanent_failure",
        error: "event missing",
        durationMs: 0,
      });
      return;
    }

    // Sign the exact bytes we send.
    const body = JSON.stringify(event.payload);
    const timestamp = Math.floor(Date.now() / 1000);
    const sig = buildSignatureHeaders(endpoint.signingSecret, body, timestamp);
    const headers = {
      "Relay-Id": delivery.id,
      "Relay-Event-Id": event.id,
      "Relay-Event-Type": event.eventType,
      ...sig,
    };

    let target;
    try {
      target = await this.ssrf.resolveAndValidate(endpoint.url);
    } catch (err) {
      // A blocked destination is a config error, not a transient blip.
      if (err instanceof SsrfBlockedError) {
        await this.finish(delivery, attemptNumber, {
          classification: "permanent_failure",
          error: `ssrf_blocked: ${err.reason}`,
          durationMs: 0,
        });
        return;
      }
      throw err;
    }

    const started = Date.now();
    const outcome = await this.client.post({
      url: endpoint.url,
      target,
      headers,
      body,
      timeoutMs: this.timeoutMs,
    });
    const durationMs = Date.now() - started;

    const { classification, statusCode, error } = classify(outcome);
    await this.finish(delivery, attemptNumber, {
      classification,
      statusCode,
      error,
      responseSnippet:
        outcome.kind === "response" ? outcome.bodySnippet : undefined,
      durationMs,
    });
  }

  // Records the attempt and transitions delivery + endpoint in one transaction.
  private async finish(
    delivery: Delivery,
    attemptNumber: number,
    r: {
      classification: Classification;
      statusCode?: number;
      error?: string;
      responseSnippet?: string;
      durationMs: number;
    },
  ): Promise<void> {
    this.metrics.deliveriesAttempted.inc({ outcome: r.classification });
    this.metrics.attemptLatency.observe(
      { outcome: r.classification },
      r.durationMs / 1000,
    );

    const success = r.classification === "success";
    const permanent = r.classification === "permanent_failure";
    const retry =
      !success && !permanent && shouldRetry(attemptNumber, this.policy);

    await this.db.transaction(async (tx) => {
      await tx.insert(attempts).values({
        deliveryId: delivery.id,
        attemptNumber,
        statusCode: r.statusCode ?? null,
        outcome: r.classification,
        error: r.error ?? null,
        responseSnippet: r.responseSnippet ?? null,
        durationMs: r.durationMs,
      });

      const base = {
        attemptCount: attemptNumber,
        lastStatusCode: r.statusCode ?? null,
        lastError: r.error ?? null,
        lockedAt: null,
        lockedBy: null,
        updatedAt: new Date(),
      };

      if (success) {
        await tx
          .update(deliveries)
          .set({ ...base, status: "succeeded", deliveredAt: new Date() })
          .where(eq(deliveries.id, delivery.id));
      } else if (retry) {
        const delayMs = nextBackoffMs(attemptNumber, this.policy);
        await tx
          .update(deliveries)
          .set({
            ...base,
            status: "pending",
            nextAttemptAt: new Date(Date.now() + delayMs),
          })
          .where(eq(deliveries.id, delivery.id));
      } else {
        await tx
          .update(deliveries)
          .set({ ...base, status: "dead_letter", deadLetteredAt: new Date() })
          .where(eq(deliveries.id, delivery.id));
        this.metrics.deliveriesDeadLettered.inc();
      }

      if (success) {
        await tx
          .update(endpoints)
          .set({ consecutiveFailures: 0, updatedAt: new Date() })
          .where(eq(endpoints.id, delivery.endpointId));
        this.metrics.deliveriesSucceeded.inc();
      } else {
        // Atomic bump avoids a race between concurrent deliveries to one endpoint.
        const [row] = await tx
          .update(endpoints)
          .set({
            consecutiveFailures: sql`${endpoints.consecutiveFailures} + 1`,
            updatedAt: new Date(),
          })
          .where(eq(endpoints.id, delivery.endpointId))
          .returning({ failures: endpoints.consecutiveFailures });
        if (row && row.failures >= this.autoDisableThreshold) {
          await tx
            .update(endpoints)
            .set({
              status: "auto_disabled",
              disabledReason: `auto-disabled after ${row.failures} consecutive failures`,
              updatedAt: new Date(),
            })
            .where(eq(endpoints.id, delivery.endpointId));
          this.logger.warn(
            { endpointId: delivery.endpointId, failures: row.failures },
            "endpoint auto-disabled",
          );
        }
      }
    });
  }
}

// 5xx / 408 / 429 / timeouts are worth retrying; a 410, other 4xx, or an
// unfollowed 3xx means the config is wrong, so give up now.
function classify(outcome: import("./http/delivery-client").DeliveryOutcome): {
  classification: Classification;
  statusCode?: number;
  error?: string;
} {
  if (outcome.kind === "response") {
    const code = outcome.statusCode;
    if (code >= 200 && code < 300) {
      return { classification: "success", statusCode: code };
    }
    if (code >= 500 || code === 408 || code === 429) {
      return {
        classification: "transient_failure",
        statusCode: code,
        error: `http ${code}`,
      };
    }
    return {
      classification: "permanent_failure",
      statusCode: code,
      error: `http ${code}`,
    };
  }
  return { classification: "transient_failure", error: outcome.error };
}
