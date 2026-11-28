# Durable Stripe & Generic Webhooks (Scale to Zero)

[![Deploy on Gregale](https://gregale.dev/deploy-badge.svg)](https://gregale.dev/deploy?repo=https://github.com/gregale-dev/durable-stripe-webhooks)

Accept Stripe and custom HMAC-SHA256 webhooks reliably even while your backend
MicroVM is parked at `$0` compute.

With [Gregale Inbound Webhooks](https://gregale.dev/features/durable-webhooks-and-workflows),
Gregale checks the provider signature (`Stripe-Signature` or generic
`X-Gregale-Signature`) at the edge, deduplicates retries on event ID, persists
the payload to your durable invocation queue, and returns `202 Accepted`
immediately — then wakes your app to `POST` the verified payload.

If your handler fails or returns `500`, Gregale retries automatically and moves
exhausted deliveries to the dead-letter queue for inspection and replay (`gregale dlq replay`).

## Trust boundary (`X-Faas-Invocation-Source`)

Because Gregale verifies signatures before waking your app, the original
`Stripe-Signature` timestamp may expire across cold starts or retries. Your
handler trusts `X-Faas-Invocation-Source: inbound_webhook`, a platform-owned
header overwritten by Gregale on delivery, and deduplicates on
`X-Gregale-Webhook-Event-Id`.

## Run locally

```sh
npm test
npm start
```

## Deploy & register an inbound webhook

1. Deploy this service:

```sh
gregale deploy --name webhooks-demo --size small
```

2. Create a `stripe` or `generic` inbound webhook endpoint (`endpoint_url` is shown once on creation):

```sh
curl -X POST https://api.gregale.dev/v1/apps/webhooks-demo/inbound-webhooks \
  -H "Authorization: Bearer $GREGALE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "stripe-primary",
    "provider": "stripe",
    "signing_secret": "whsec_...",
    "delivery_path": "/internal/stripe"
  }'
```

For custom services using Gregale's HMAC-SHA256 format (`provider: "generic"`,
32+ byte secret), use [scripts/send-signed-webhook.mjs](./scripts/send-signed-webhook.mjs)
to sign `timestamp + "\n" + event_id + "\n" + event_type + "\n" + rawBody` and test delivery.

## Test retries & dead-letter replay

Send an event with `"simulate_failure": true` to trigger a `500` from `/internal/webhooks`.
Then inspect and replay from the dead-letter queue:

```sh
gregale dlq list --app webhooks-demo
gregale dlq replay <delivery-id>
```

## Multi-replica note

The starter ships with an in-memory bounded `MemoryEventStore` for zero-setup
local testing. Swap `store` in [src/app.js](./src/app.js) with a PostgreSQL
`INSERT ... ON CONFLICT DO NOTHING` table before running multiple replicas.

## Guides

On [gregale.dev](https://gregale.dev):

- [Receive Stripe and signed webhooks while scaled to zero](https://gregale.dev/articles/durable-inbound-webhooks-scale-to-zero)

## License

MIT — see [LICENSE](./LICENSE).
