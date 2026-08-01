# DECISIONS

Design record for Relay. Covers the choices the brief asks to be justified, the
trade-offs, and what was deliberately left out.

## Queue / backlog mechanism & work claiming

**Postgres table-as-queue** (`deliveries`), not a broker. Rationale: the system
already needs Postgres for durable state (events, endpoints, attempt history);
adding Redis/Kafka/SQS buys nothing at this scale and adds an operational moving
part and a second consistency story. A `deliveries` row _is_ the work item — its
`status` + `next_attempt_at` columns are the queue.

Workers claim with `FOR UPDATE SKIP LOCKED` inside a transaction
(`worker.service.ts#claim`):

```
SELECT id ... WHERE status='pending' AND next_attempt_at <= now()
ORDER BY next_attempt_at LIMIT :batch FOR UPDATE SKIP LOCKED;   -- lock the batch
UPDATE deliveries SET status='in_flight', locked_at=now(), locked_by=:worker
WHERE id IN (:ids) RETURNING *;                                 -- lease it
```

`SKIP LOCKED` lets N workers claim **disjoint** batches with zero coordination —
no two workers ever claim the same row. Index `deliveries(status, next_attempt_at)`
keeps the claim scan cheap.

## Retry / backoff & dead-letter

Exponential backoff with **full jitter** (`backoff.ts`):
`delay = random(0, min(base·2^(n-1), maxDelay))`.

Defaults: `base=1s`, `maxDelay=1h`, `maxAttempts=8`. Pre-jitter ceilings are
1s, 2s, 4s, 8s, 16s, 32s, 64s, 128s → a healthy blip recovers in seconds; a dead
endpoint is given up on after 8 attempts spread over a bounded window (minutes,
capped at 1h/attempt) rather than hammered forever. **Full** jitter (vs equal)
because a thundering fan-out that all fails at once must not retry in lockstep
against a recovering endpoint.

After the last attempt (or a permanent response) the delivery moves to
`dead_letter` with `last_error`/`last_status_code` captured. Dead-letters are
inspectable (`GET /deliveries/:id`) and replayable (`POST /deliveries/:id/replay`,
`POST /endpoints/:id/replay-dead-lettered`) — replay resets the retry budget.

**Transient vs permanent** (`delivery-processor.ts#classify`): 2xx = success;
5xx / 408 / 429 / timeout / connection error = transient (retry); 410 Gone, other
4xx, and un-followed 3xx = permanent (dead-letter immediately — retrying a bad
config just wastes attempts).

## Delivery semantics & crash-mid-delivery

**At-least-once.** We record the attempt result _after_ the HTTP call returns. If
a worker crashes after sending the request but before writing the result, the
lease expires and the **reaper** (`worker.service.ts#reap`) flips the row back to
`pending`, so it is retried — the receiver may see the event twice. That is the
correct trade-off: the brief says lost-forever is unacceptable, duplicates are
acceptable. Receivers dedupe on the stable `Relay-Event-Id` header (see below).
Lease/visibility timeout defaults to 60s (`DELIVERY_LEASE_MS`).

## Per-endpoint isolation / concurrency (BR-3, NFR-2)

Two bulkheads in the worker (`semaphore.ts`): a **global** cap
(`WORKER_MAX_CONCURRENCY=50`) on in-flight HTTP calls per process, and a
**per-endpoint** cap (`WORKER_PER_ENDPOINT_CONCURRENCY=5`). A task takes the
per-endpoint permit _before_ the global one, so requests queued behind one slow
endpoint don't sit on global slots others could use. Combined with a hard
per-attempt timeout (`DELIVERY_TIMEOUT_MS=10s`), one 25-second endpoint can tie
up at most 5 slots for at most 10s each — it cannot starve the rest.

## SSRF threat model (FR-13)

Defended (`ssrf/`):

- **Scheme/host allowlist** — only `http`/`https`; literal blocked IPs rejected up front.
- **Full private/reserved deny-list** — v4 (RFC1918, loopback, link-local incl.
  `169.254.169.254`, CGNAT, test-nets, multicast, reserved) and v6 (loopback,
  ULA `fc00::/7`, link-local, mapped/embedded v4, documentation).
- **DNS rebinding** — resolve once, require _every_ resolved address to be public,
  then **connect to the pinned IP** (undici `connect.lookup` override) so a rebind
  between validation and connect can't redirect us.
- **Redirect SSRF** — redirects are **not followed** (`maxRedirections: 0`); a 3xx
  is a delivery failure. Simpler and strictly safe vs re-validating each hop.

Escape hatch: an operator `SSRF_ALLOWED_HOSTS` allowlist (for the dev
mock-receiver). There is deliberately **no** global "allow private" boolean — a
single leaked env var must not disable the guard for arbitrary hosts.

Gaps: TOCTOU still has a tiny window (we pin the IP, which closes the main one,
but the OS resolver cache is trusted); no per-tenant destination policy; the
allowlist bypasses classification entirely for named hosts (trusted operator input).

## Ordering

**No per-endpoint ordering guarantee.** Deliveries are claimed by `next_attempt_at`
and processed concurrently; retries reschedule independently. Cost: a receiver may
see `event B` before `event A` even if A was published first. Accepted because the
alternative (serialize per endpoint) sacrifices throughput and isolation, and the
stable event ID + receiver-side idempotency already require receivers to not
assume order. Adding a strict-order mode later means a per-endpoint FIFO lease.

## Horizontal scaling & bottlenecks

API and worker are separate processes; scale workers with
`docker compose up --scale worker=N`. `SKIP LOCKED` means added workers take
disjoint work with no reconfiguration. The bottleneck is Postgres: the claim
UPDATE and attempt writes. Mitigations before sharding: batch claims (already),
raise `maxConcurrency`, then partition `deliveries` by tenant / move to a broker
if write throughput saturates a single primary.

## Signature scheme (what a receiver verifies)

Headers: `Relay-Id`, `Relay-Event-Id` (stable dedup key), `Relay-Event-Type`,
`Relay-Timestamp`, `Relay-Signature: v1=<hex hmac-sha256>`. Signed string is
`${timestamp}.${body}` with the endpoint secret. Receiver: reject if
`|now-ts| > tolerance` (300s, defeats replay), recompute HMAC, constant-time
compare, dedupe on `Relay-Event-Id`. Relay signs the body it **sends** (canonical
JSON of the stored payload), so no raw-inbound-byte capture is needed.

## Deliberately not built / known limitations

- No fair cross-endpoint scheduling within a claim batch — a tenant with many due
  deliveries can dominate a batch (bounded by batch size; per-endpoint cap still
  applies at execution).
- Signing secret stored plaintext (needed to sign every delivery). Real deploy:
  envelope-encrypt with a KMS. API keys are already stored hashed.
- No rate-limiting toward receivers beyond the concurrency caps.
- `/metrics` and `/health` are unauthenticated (internal scrape surface).
- Endpoint list/delivery views are unpaginated.
