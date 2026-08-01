# Relay — Reliable Webhook Delivery Service

Accepts events from internal producers and delivers them reliably — at-least-once,
HMAC-signed, SSRF-safe, with exponential-backoff retries, a dead-letter path, and
replay — to tenant-configured endpoints. Backend only.

- **Live demo:** https://relay-ly0w.onrender.com — Swagger UI at [`/docs`](https://relay-ly0w.onrender.com/docs)
- **Design rationale:** [DECISIONS.md](./DECISIONS.md)
- **Deploy guide:** [Hosting](#hosting-free) below
- **Status / review:** [docs/STATUS.md](./docs/STATUS.md), [docs/STAFF-REVIEW.md](./docs/STAFF-REVIEW.md)
- **API examples:** [docs/API-EXAMPLES.md](./docs/API-EXAMPLES.md)

## Architecture

Three concerns, cleanly separated (NFR-8):

- **API** (`src/main.ts`) — ingestion + tenant config. Publishing persists the
  event and fans out one delivery row per matching endpoint, then returns; it
  never blocks on delivery.
- **Worker** (`src/worker.ts`) — claims due deliveries with
  `FOR UPDATE SKIP LOCKED`, signs + POSTs them, and handles retries / dead-letter.
  Scales horizontally; a lease reaper recovers work from crashed workers.
- **Postgres** — the durable system of record. The `deliveries` table _is_ the
  queue (its `status` + `next_attempt_at` columns).

The worker can run as its own process (default) or inside the API process via
`EMBED_WORKER=true` for single-service hosting.

## Run locally (one command)

```bash
make run          # docker compose: postgres + migrate/seed + api + worker + mock-receiver
```

API on `:3000`, mock receiver on `:4000`, Swagger at http://localhost:3000/docs.
Scale workers: `docker compose up --scale worker=3`. Stop with `make stop`; wipe
the DB with `make clean`.

Local without Docker: `make install build`, point `DATABASE_URL` at a Postgres,
then `make migrate seed`, and run `npm run start:api` + `npm run start:worker`.

## Test

```bash
make test-unit    # pure units: backoff, signature, SSRF classifier, semaphore (43 tests)
make test-e2e     # integration (needs Docker): proves eventual delivery + dead-letter
```

`test/delivery.e2e-spec.ts` spins a real Postgres (testcontainers) + a flaky HTTP
receiver and asserts a delivery survives transient failures and lands **delivered
or dead-lettered** with a full attempt audit trail — never silently lost.

## Seeded demo data

Idempotent seed, stable credentials:

| Tenant | API key               |
| ------ | --------------------- |
| Acme   | `rly_demo_acme_key`   |
| Globex | `rly_demo_globex_key` |

Acme has three endpoints subscribed to `payment.succeeded`: a healthy one
(`/ok`), a flaky one (`/flaky`, fails 3× then succeeds), and an always-failing
one (`/fail`, → dead-letter). Their URLs point at the local `mock-receiver`, so
in a cloud deploy they dead-letter — register your own endpoint (below) to see
successful deliveries.

## Worked example

Works against local (`http://localhost:3000`) or the live URL. Capture IDs into
shell variables — don't paste literal `<...>` placeholders (your shell reads `<`
as a redirect).

```bash
BASE=http://localhost:3000            # or https://relay-ly0w.onrender.com
KEY="Authorization: Bearer rly_demo_acme_key"

# 0. spin up a throwaway public receiver to watch deliveries arrive
UUID=$(curl -s -X POST https://webhook.site/token | jq -r .uuid)
echo "watch: https://webhook.site/#!/$UUID"

# 1. register an endpoint (returns the signing secret ONCE)
curl -s -X POST $BASE/endpoints -H "$KEY" -H 'Content-Type: application/json' \
  -d "{\"url\":\"https://webhook.site/$UUID\",\"eventTypes\":[\"payment.succeeded\"]}" | jq

# 2. publish — fans out to all matching enabled endpoints. Idempotent on the key.
EVENT_ID=$(curl -s -X POST $BASE/events -H "$KEY" -H 'Content-Type: application/json' \
  -d '{"eventType":"payment.succeeded","idempotencyKey":"demo-'"$(date +%s)"'","payload":{"amount":4200,"currency":"GBP"}}' \
  | jq -r .eventId)
echo "event=$EVENT_ID"

# 3. watch the fan-out + per-endpoint status
sleep 5
curl -s "$BASE/events/$EVENT_ID/deliveries" -H "$KEY" \
  | jq -r '.[] | "status=\(.status) attempts=\(.attemptCount) code=\(.lastStatusCode)"'

# 4. inspect one delivery + its full attempt history (BR-7)
DID=$(curl -s "$BASE/events/$EVENT_ID/deliveries" -H "$KEY" | jq -r '.[0].id')
curl -s "$BASE/deliveries/$DID" -H "$KEY" | jq

# 5. replay a delivery (or all dead-lettered ones for an endpoint)
curl -s -X POST "$BASE/deliveries/$DID/replay" -H "$KEY" | jq
```

Re-publishing with the same `idempotencyKey` returns `deduplicated:true,
deliveriesCreated:0` — one event, no re-fan-out (FR-5).

## API surface

| Method & path                                                              | Purpose                                                      |
| -------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `POST /events`                                                             | Publish an event (producer key). 202.                        |
| `POST /endpoints`                                                          | Register endpoint; reveals signing secret once (config key). |
| `GET /endpoints` · `GET/PATCH/DELETE /endpoints/:id`                       | List / read / update / delete.                               |
| `POST /endpoints/:id/{disable,enable}`                                     | Disable / re-enable (recovery path).                         |
| `GET /events/:id/deliveries` · `GET /endpoints/:id/deliveries`             | Delivery status views.                                       |
| `GET /deliveries/:id`                                                      | Delivery + attempt history.                                  |
| `POST /deliveries/:id/replay` · `POST /endpoints/:id/replay-dead-lettered` | Replay.                                                      |
| `GET /health` · `GET /metrics`                                             | Liveness + Prometheus (unauthenticated).                     |

Keys have a capability `kind`: `producer` (publish), `config` (manage endpoints /
deliveries), or `both`. Signature verification a receiver implements is in
[DECISIONS.md](./DECISIONS.md#signature-scheme-what-a-receiver-verifies); a
reference verifier ships in `src/delivery/signing/signer.ts`.

## Hosting (free)

Single-service deploy on **Render** + **Neon** (Postgres), no code changes:

1. **Neon** → create a project → copy the **Direct** connection string (not the
   pooled one — `postgres.js` uses prepared statements the pooler rejects).
2. **Render** → New → Web Service → connect this repo (it detects the Dockerfile)
   → Free instance. Set env vars:
   - `DATABASE_URL` = your Neon direct string
   - `EMBED_WORKER` = `true` ← runs the delivery worker in the API process
   - `SSRF_ALLOWED_HOSTS` = _(empty — only deliver to public URLs)_
3. Deploy. The image's default command runs `migrate` + `seed` on boot, so the
   demo tenants/keys/endpoints are present automatically.

Caveats: Render's free tier sleeps after ~15 min idle (first request cold-starts,
~30s), and the worker there is a background thread of the API process rather than
a separate scalable service — fine for a demo; use a dedicated worker service for
production. Never commit `DATABASE_URL`; set it only in the host's env.
