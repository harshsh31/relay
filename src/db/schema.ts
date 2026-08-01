import {
  pgTable,
  pgEnum,
  uuid,
  text,
  timestamp,
  integer,
  jsonb,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const apiKeyKind = pgEnum("api_key_kind", [
  "producer", // may publish events
  "config", // may manage endpoints
  "both",
]);

export const endpointStatus = pgEnum("endpoint_status", [
  "enabled",
  "disabled", // by the tenant
  "auto_disabled", // by Relay, after persistent failure
]);

// This column doubles as the queue state:
//   pending    -> claimable once next_attempt_at <= now()
//   in_flight  -> leased by a worker; reclaimed if the lease expires
//   succeeded  -> got a 2xx
//   dead_letter-> retries exhausted or a permanent response
export const deliveryStatus = pgEnum("delivery_status", [
  "pending",
  "in_flight",
  "succeeded",
  "dead_letter",
]);

export const tenants = pgTable("tenants", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    // Only the SHA-256 hash is stored; the plaintext is shown once.
    tokenHash: text("token_hash").notNull(),
    kind: apiKeyKind("kind").notNull().default("both"),
    label: text("label"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  },
  (t) => ({
    tokenHashIdx: uniqueIndex("api_keys_token_hash_idx").on(t.tokenHash),
    tenantIdx: index("api_keys_tenant_idx").on(t.tenantId),
  }),
);

export const endpoints = pgTable(
  "endpoints",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    description: text("description"),
    eventTypes: text("event_types").array().notNull(),
    // Sensitive: never logged, never returned after create.
    signingSecret: text("signing_secret").notNull(),
    status: endpointStatus("status").notNull().default("enabled"),
    disabledReason: text("disabled_reason"),
    // Drives auto-disable; reset to 0 on any success.
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    tenantIdx: index("endpoints_tenant_idx").on(t.tenantId),
  }),
);

export const events = pgTable(
  "events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    eventType: text("event_type").notNull(),
    payload: jsonb("payload").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    // Same event key twice -> one event, one fan-out.
    idempotencyIdx: uniqueIndex("events_tenant_idempotency_idx").on(
      t.tenantId,
      t.idempotencyKey,
    ),
    tenantTypeIdx: index("events_tenant_type_idx").on(t.tenantId, t.eventType),
  }),
);

// One row per (event, endpoint). This table is the delivery queue.
export const deliveries = pgTable(
  "deliveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    endpointId: uuid("endpoint_id")
      .notNull()
      .references(() => endpoints.id, { onDelete: "cascade" }),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    status: deliveryStatus("status").notNull().default("pending"),
    attemptCount: integer("attempt_count").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lockedAt: timestamp("locked_at", { withTimezone: true }), // lease
    lockedBy: text("locked_by"),
    lastStatusCode: integer("last_status_code"),
    lastError: text("last_error"),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    deadLetteredAt: timestamp("dead_lettered_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    claimIdx: index("deliveries_claim_idx").on(t.status, t.nextAttemptAt),
    endpointIdx: index("deliveries_endpoint_idx").on(t.endpointId, t.status),
    eventIdx: index("deliveries_event_idx").on(t.eventId),
    // Makes fan-out idempotent.
    eventEndpointIdx: uniqueIndex("deliveries_event_endpoint_idx").on(
      t.eventId,
      t.endpointId,
    ),
  }),
);

// Immutable per-attempt audit log.
export const attempts = pgTable(
  "attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deliveryId: uuid("delivery_id")
      .notNull()
      .references(() => deliveries.id, { onDelete: "cascade" }),
    attemptNumber: integer("attempt_number").notNull(),
    statusCode: integer("status_code"),
    outcome: text("outcome").notNull(), // success | transient_failure | permanent_failure
    error: text("error"),
    responseSnippet: text("response_snippet"),
    durationMs: integer("duration_ms"),
    attemptedAt: timestamp("attempted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    deliveryIdx: index("attempts_delivery_idx").on(t.deliveryId),
  }),
);

export type Tenant = typeof tenants.$inferSelect;
export type ApiKey = typeof apiKeys.$inferSelect;
export type Endpoint = typeof endpoints.$inferSelect;
export type EventRow = typeof events.$inferSelect;
export type Delivery = typeof deliveries.$inferSelect;
export type Attempt = typeof attempts.$inferSelect;
