import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "./schema";
import { hashToken } from "../common/crypto/tokens";

// Idempotent demo seed with fixed IDs/tokens so re-runs are safe. Not for prod.
const RECEIVER = process.env.SEED_RECEIVER_URL ?? "http://localhost:4000";

// Stable demo credentials (printed below; safe to re-run).
const ACME_TENANT = "11111111-1111-1111-1111-111111111111";
const GLOBEX_TENANT = "22222222-2222-2222-2222-222222222222";
const ACME_TOKEN = "rly_demo_acme_key";
const GLOBEX_TOKEN = "rly_demo_globex_key";

async function main() {
  const url =
    process.env.DATABASE_URL ?? "postgres://relay:relay@localhost:5432/relay";
  const client = postgres(url, { max: 1 });
  const db = drizzle(client, { schema, casing: "snake_case" });

  await db
    .insert(schema.tenants)
    .values([
      { id: ACME_TENANT, name: "Acme Corp" },
      { id: GLOBEX_TENANT, name: "Globex" },
    ])
    .onConflictDoNothing();

  await db
    .insert(schema.apiKeys)
    .values([
      {
        tenantId: ACME_TENANT,
        tokenHash: hashToken(ACME_TOKEN),
        kind: "both",
        label: "acme-demo",
      },
      {
        tenantId: GLOBEX_TENANT,
        tokenHash: hashToken(GLOBEX_TOKEN),
        kind: "both",
        label: "globex-demo",
      },
    ])
    .onConflictDoNothing();

  await db
    .insert(schema.endpoints)
    .values([
      {
        id: "aaaaaaaa-0000-0000-0000-000000000001",
        tenantId: ACME_TENANT,
        url: `${RECEIVER}/ok`,
        description: "healthy receiver",
        eventTypes: ["payment.succeeded", "payment.failed"],
        signingSecret: "whsec_demo_ok",
      },
      {
        id: "aaaaaaaa-0000-0000-0000-000000000002",
        tenantId: ACME_TENANT,
        url: `${RECEIVER}/flaky?failures=3`,
        description: "flaky receiver (fails 3x then succeeds)",
        eventTypes: ["payment.succeeded"],
        signingSecret: "whsec_demo_flaky",
      },
      {
        id: "aaaaaaaa-0000-0000-0000-000000000003",
        tenantId: ACME_TENANT,
        url: `${RECEIVER}/fail`,
        description: "always-failing receiver (dead-letters)",
        eventTypes: ["payment.succeeded"],
        signingSecret: "whsec_demo_fail",
      },
    ])
    .onConflictDoNothing();

  await client.end();

  /* eslint-disable no-console */
  console.log("[seed] done. Demo credentials:");
  console.log(`  Acme    tenant=${ACME_TENANT}   API key: ${ACME_TOKEN}`);
  console.log(`  Globex  tenant=${GLOBEX_TENANT}   API key: ${GLOBEX_TOKEN}`);
  console.log(`  Receiver base: ${RECEIVER}`);
  /* eslint-enable no-console */
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error("[seed] failed:", err);
  process.exit(1);
});
