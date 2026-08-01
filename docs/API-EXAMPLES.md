# Relay — API Examples (curl)

Assumes the stack is up (`make run`) and the demo seed loaded. The seeded
`rly_demo_acme_key` is a `both`-capability key, so it works for producer
(events) and config (endpoints/deliveries) routes alike.

```bash
BASE=http://localhost:3000
KEY="Authorization: Bearer rly_demo_acme_key"
```

## Ops (no auth)

```bash
curl -s $BASE/health                 # {"status":"ok","checks":{"database":"up"}}
curl -s $BASE/metrics | head         # Prometheus text (API-process counters)
# Swagger UI: open $BASE/docs in a browser
```

## Endpoints — FR-1 / FR-2 (config key)

```bash
# Create — signing secret is returned ONCE here and never again
curl -sX POST $BASE/endpoints -H "$KEY" -H 'Content-Type: application/json' -d '{
  "url": "https://example.com/webhooks",
  "eventTypes": ["payment.succeeded", "payment.failed"],
  "description": "my prod receiver"
}'

# List (tenant-scoped; no secrets)
curl -s $BASE/endpoints -H "$KEY"

# Get one
EP=aaaaaaaa-0000-0000-0000-000000000001
curl -s $BASE/endpoints/$EP -H "$KEY"

# Update URL / subscriptions
curl -sX PATCH $BASE/endpoints/$EP -H "$KEY" -H 'Content-Type: application/json' \
  -d '{"eventTypes":["payment.succeeded"]}'

# Disable / re-enable (re-enable is the recovery path for auto_disabled)
curl -sX POST $BASE/endpoints/$EP/disable -H "$KEY"
curl -sX POST $BASE/endpoints/$EP/enable  -H "$KEY"

# Delete
curl -sX DELETE $BASE/endpoints/$EP -H "$KEY" -o /dev/null -w '%{http_code}\n'   # 204
```

## Publish an event — FR-3 / FR-4 / FR-5 (producer key)

```bash
# Publish -> fans out one delivery per matching enabled endpoint. Returns 202.
curl -sX POST $BASE/events -H "$KEY" -H 'Content-Type: application/json' -d '{
  "eventType": "payment.succeeded",
  "idempotencyKey": "order-9931",
  "payload": { "orderId": "9931", "amount": 4200, "currency": "GBP" }
}'
# -> {"eventId":"...","deduplicated":false,"deliveriesCreated":3}

# Re-publish with the SAME idempotencyKey -> one event, no new fan-out
curl -sX POST $BASE/events -H "$KEY" -H 'Content-Type: application/json' -d '{
  "eventType": "payment.succeeded",
  "idempotencyKey": "order-9931",
  "payload": { "orderId": "9931", "amount": 4200, "currency": "GBP" }
}'
# -> {"eventId":"<same>","deduplicated":true,"deliveriesCreated":0}
```

## Observe & replay — FR-11 / FR-12 (config key)

```bash
EVENT_ID=<from publish response>

# All deliveries for an event (status, attempts, last code, next retry)
curl -s $BASE/events/$EVENT_ID/deliveries -H "$KEY"

# All deliveries for an endpoint
curl -s $BASE/endpoints/$EP/deliveries -H "$KEY"

# One delivery + its full attempt history (BR-7)
DELIVERY_ID=<from above>
curl -s $BASE/deliveries/$DELIVERY_ID -H "$KEY"

# Replay a single delivery (fresh retry budget)
curl -sX POST $BASE/deliveries/$DELIVERY_ID/replay -H "$KEY"

# Replay every dead-lettered delivery for an endpoint
FAIL_EP=aaaaaaaa-0000-0000-0000-000000000003
curl -sX POST $BASE/endpoints/$FAIL_EP/replay-dead-lettered -H "$KEY"
# -> {"replayed": N}
```

## End-to-end walk-through (with jq)

```bash
BASE=http://localhost:3000; KEY="Authorization: Bearer rly_demo_acme_key"

EVENT_ID=$(curl -sX POST $BASE/events -H "$KEY" -H 'Content-Type: application/json' \
  -d '{"eventType":"payment.succeeded","idempotencyKey":"walk-1","payload":{"amount":100}}' \
  | jq -r .eventId)

sleep 8   # let the worker attempt + retry

curl -s $BASE/events/$EVENT_ID/deliveries -H "$KEY" \
  | jq -r '.[] | "status=\(.status) attempts=\(.attemptCount) code=\(.lastStatusCode)"'
# /ok    -> succeeded (1)      /flaky -> succeeded (4)      /fail -> dead_letter (8)
```

## Auth failure shapes

```bash
curl -s $BASE/endpoints                              -o /dev/null -w '%{http_code}\n'  # 401 no token
curl -s $BASE/endpoints -H 'Authorization: Bearer x' -o /dev/null -w '%{http_code}\n'  # 401 bad token
# A producer-only key hitting /endpoints, or a config-only key hitting /events -> 403
```
