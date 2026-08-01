import { createServer, Server } from "node:http";
import { AddressInfo } from "node:net";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { eq } from "drizzle-orm";
import {
  PostgreSqlContainer,
  StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import * as schema from "../src/db/schema";
import {
  tenants,
  endpoints,
  events,
  deliveries,
  attempts,
} from "../src/db/schema";
import { MetricsService } from "../src/common/metrics/metrics.service";
import { SsrfGuard } from "../src/delivery/ssrf/ssrf-guard";
import { DeliveryClient } from "../src/delivery/http/delivery-client";
import { DeliveryProcessor } from "../src/delivery/delivery-processor.service";
import { verifySignature } from "../src/delivery/signing/signer";
import type { ConfigService } from "@nestjs/config";
import type { PinoLogger } from "nestjs-pino";

/**
 * Proves the delivery core (deliverable #5): a delivery survives transient
 * endpoint failure and lands EITHER delivered OR dead-lettered — never silently
 * lost — with a full attempt audit trail. Drives the real DeliveryProcessor
 * against a real Postgres (testcontainers) and a real flaky HTTP receiver.
 *
 * Requires Docker to be running.
 */

const SECRET = "whsec_test_e2e_secret";
const TENANT = "33333333-3333-3333-3333-333333333333";

const CONFIG: Record<string, unknown> = {
  "delivery.backoffBaseMs": 10,
  "delivery.backoffMaxMs": 100,
  "delivery.maxAttempts": 5,
  "delivery.timeoutMs": 2000,
  "signature.toleranceSeconds": 300,
  "delivery.autoDisableThreshold": 1000,
  "ssrf.allowedHosts": ["127.0.0.1", "localhost"],
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const noopLogger = {
  info() {},
  warn() {},
  error() {},
} as unknown as PinoLogger;
const config = { get: (k: string) => CONFIG[k] } as unknown as ConfigService;

describe("delivery core (integration)", () => {
  let container: StartedPostgreSqlContainer;
  let client: postgres.Sql;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let processor: DeliveryProcessor;
  let server: Server;
  let baseUrl: string;
  const flakyCounts = new Map<string, number>();

  beforeAll(async () => {
    container = await new PostgreSqlContainer("postgres:16-alpine").start();
    client = postgres(container.getConnectionUri(), { max: 4 });
    db = drizzle(client, { schema, casing: "snake_case" });
    await migrate(drizzle(client), { migrationsFolder: "migrations" });

    processor = new DeliveryProcessor(
      db as never,
      config,
      new SsrfGuard(config),
      new DeliveryClient(),
      new MetricsService(),
      noopLogger,
    );

    // Flaky receiver: /flaky fails `failures` times per event id then 200; it
    // verifies the Relay signature (proves FR-6 end-to-end). /fail always 500.
    server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const body = Buffer.concat(chunks).toString("utf8");
      const url = new URL(req.url ?? "/", "http://127.0.0.1");

      if (url.pathname === "/flaky") {
        const sig = verifySignature({
          secret: SECRET,
          rawBody: body,
          timestampHeader: String(req.headers["relay-timestamp"] ?? ""),
          signatureHeader: String(req.headers["relay-signature"] ?? ""),
          toleranceSeconds: 300,
        });
        if (!sig.valid) {
          res.writeHead(401).end(sig.reason);
          return;
        }
        const id = String(req.headers["relay-event-id"] ?? "");
        const n = (flakyCounts.get(id) ?? 0) + 1;
        flakyCounts.set(id, n);
        const failures = Number(url.searchParams.get("failures") ?? 2);
        res.writeHead(n <= failures ? 503 : 200).end();
        return;
      }
      res.writeHead(500).end(); // /fail
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    await db
      .insert(tenants)
      .values({ id: TENANT, name: "e2e" })
      .onConflictDoNothing();
  }, 120_000);

  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    await client.end();
    await container.stop();
  });

  /** Simulate the worker: claim (in_flight) + process, respecting backoff. */
  async function drive(deliveryId: string, maxIters = 30) {
    for (let i = 0; i < maxIters; i++) {
      const [d] = await db
        .select()
        .from(deliveries)
        .where(eq(deliveries.id, deliveryId));
      if (d.status === "succeeded" || d.status === "dead_letter") return d;
      const wait = d.nextAttemptAt.getTime() - Date.now();
      if (wait > 0) await sleep(wait + 5);
      await db
        .update(deliveries)
        .set({ status: "in_flight", lockedAt: new Date(), lockedBy: "test" })
        .where(eq(deliveries.id, deliveryId));
      const [claimed] = await db
        .select()
        .from(deliveries)
        .where(eq(deliveries.id, deliveryId));
      await processor.process(claimed);
    }
    throw new Error("delivery did not reach a terminal state");
  }

  it("eventually DELIVERS after transient failures", async () => {
    const [ep] = await db
      .insert(endpoints)
      .values({
        tenantId: TENANT,
        url: `${baseUrl}/flaky?failures=2`,
        eventTypes: ["t.ok"],
        signingSecret: SECRET,
      })
      .returning();
    const [ev] = await db
      .insert(events)
      .values({
        tenantId: TENANT,
        eventType: "t.ok",
        payload: { hello: "world" },
        idempotencyKey: "k-ok",
      })
      .returning();
    const [del] = await db
      .insert(deliveries)
      .values({ tenantId: TENANT, eventId: ev.id, endpointId: ep.id })
      .returning();

    const final = await drive(del.id);
    expect(final.status).toBe("succeeded");
    expect(final.deliveredAt).not.toBeNull();
    expect(final.attemptCount).toBe(3); // 2 transient + 1 success

    const history = await db
      .select()
      .from(attempts)
      .where(eq(attempts.deliveryId, del.id));
    expect(history).toHaveLength(3); // no silent loss: every attempt recorded
    expect(history.filter((a) => a.outcome === "success")).toHaveLength(1);
  });

  it("DEAD-LETTERS after exhausting retries (never silently lost)", async () => {
    const [ep] = await db
      .insert(endpoints)
      .values({
        tenantId: TENANT,
        url: `${baseUrl}/fail`,
        eventTypes: ["t.fail"],
        signingSecret: SECRET,
      })
      .returning();
    const [ev] = await db
      .insert(events)
      .values({
        tenantId: TENANT,
        eventType: "t.fail",
        payload: { doomed: true },
        idempotencyKey: "k-fail",
      })
      .returning();
    const [del] = await db
      .insert(deliveries)
      .values({ tenantId: TENANT, eventId: ev.id, endpointId: ep.id })
      .returning();

    const final = await drive(del.id);
    expect(final.status).toBe("dead_letter");
    expect(final.deadLetteredAt).not.toBeNull();
    expect(final.attemptCount).toBe(5); // maxAttempts

    const history = await db
      .select()
      .from(attempts)
      .where(eq(attempts.deliveryId, del.id));
    expect(history).toHaveLength(5);
  });
});
