# Agent instructions

This project runs on Gregale (https://gregale.dev) with Durable Inbound Webhooks.

## Overview
- Entrypoint: `src/server.js` (HTTP routes in `src/app.js`, HMAC helper in `src/signing.js`)
- Config: `gregale.yaml` (`port: 8080`, `health: /healthz`)
- Tests: `node --test`

## Security & delivery rules
1. Always check `X-Faas-Invocation-Source === "inbound_webhook"` on delivery
   routes (`/internal/stripe`, `/internal/webhooks`). Gregale strips
   `X-Gregale-Webhook-*` and overwrites `X-Faas-Invocation-Source` at the
   platform boundary.
2. Never put webhook signing secrets in git or CLI logs.
3. Failed webhook deliveries land in the app DLQ; inspect with
   `gregale --non-interactive --json dlq list --app <app>` and replay with
   `gregale --non-interactive --json dlq replay`.

More: https://gregale.dev/docs/inbound-webhooks and https://gregale.dev/docs/agents
