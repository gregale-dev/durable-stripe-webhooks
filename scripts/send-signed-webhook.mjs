#!/usr/bin/env node
import { signGenericWebhook } from '../src/signing.js';

const targetUrl = process.env.WEBHOOK_URL || process.argv[2];
const secret = process.env.WEBHOOK_SIGNING_SECRET || '';
const eventType = process.env.EVENT_TYPE || 'order.paid';
const eventId = process.env.EVENT_ID || `evt_${Date.now()}`;

if (!targetUrl || !secret) {
  console.error('Usage: WEBHOOK_SIGNING_SECRET=<32+byte-secret> node scripts/send-signed-webhook.mjs <https://api.gregale.dev/v1/hooks/gwh_...>');
  process.exit(1);
}

const body = JSON.stringify({ id: eventId, type: eventType, amount_cents: 4900 });
const timestamp = Math.floor(Date.now() / 1000);
const sigHeaders = signGenericWebhook({ secret, timestamp, eventId, eventType, body });

const res = await fetch(targetUrl, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    ...sigHeaders,
  },
  body,
});

const text = await res.text();
console.log(`HTTP ${res.status}: ${text}`);
process.exit(res.ok ? 0 : 1);
