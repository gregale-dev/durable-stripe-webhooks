import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../src/app.js';
import { signGenericWebhook, verifyGenericWebhook } from '../src/signing.js';

const TEST_SECRET = 'whsec_0123456789abcdef0123456789abcdef';

describe('generic webhook HMAC signing', () => {
  it('signs and verifies timestamp + event_id + event_type + rawBody', () => {
    const body = Buffer.from('{"order_id":"ord_123"}', 'utf8');
    const now = 1764150000;
    const headers = signGenericWebhook({
      secret: TEST_SECRET,
      timestamp: now,
      eventId: 'evt_100',
      eventType: 'order.paid',
      body,
    });

    assert.match(headers['X-Gregale-Signature'], /^sha256=[0-9a-f]{64}$/);
    const ok = verifyGenericWebhook({ secret: TEST_SECRET, headers, rawBody: body, nowSeconds: now + 30 });
    assert.equal(ok.valid, true);
    assert.equal(ok.eventId, 'evt_100');

    const stale = verifyGenericWebhook({ secret: TEST_SECRET, headers, rawBody: body, nowSeconds: now + 400 });
    assert.equal(stale.valid, false);
    assert.equal(stale.reason, 'timestamp_out_of_window');

    const tampered = verifyGenericWebhook({
      secret: TEST_SECRET,
      headers,
      rawBody: Buffer.from('{"order_id":"ord_999"}', 'utf8'),
      nowSeconds: now,
    });
    assert.equal(tampered.valid, false);
    assert.equal(tampered.reason, 'signature_mismatch');
  });
});

describe('durable-stripe-webhooks HTTP handler', () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    server = createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('rejects requests without platform-owned X-Faas-Invocation-Source: inbound_webhook', async () => {
    const res = await fetch(`${baseUrl}/internal/stripe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Gregale-Webhook-Event-Id': 'evt_spoof',
      },
      body: JSON.stringify({ type: 'checkout.session.completed' }),
    });
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { error: 'untrusted_invocation_source' });
  });

  it('processes verified deliveries and deduplicates repeated event IDs', async () => {
    const headers = {
      'Content-Type': 'application/json',
      'X-Faas-Invocation-Source': 'inbound_webhook',
      'X-Gregale-Webhook-Provider': 'stripe',
      'X-Gregale-Webhook-Event-Id': 'evt_stripe_1',
      'X-Gregale-Webhook-Endpoint-Id': 'wh_ep_1',
    };
    const payload = JSON.stringify({ id: 'evt_stripe_1', type: 'checkout.session.completed' });

    const first = await fetch(`${baseUrl}/internal/stripe`, { method: 'POST', headers, body: payload });
    assert.equal(first.status, 200);
    const firstJson = await first.json();
    assert.equal(firstJson.status, 'processed');
    assert.equal(firstJson.provider, 'stripe');

    const replay = await fetch(`${baseUrl}/internal/stripe`, { method: 'POST', headers, body: payload });
    assert.equal(replay.status, 200);
    const replayJson = await replay.json();
    assert.equal(replayJson.status, 'duplicate');

    const list = await fetch(`${baseUrl}/events`);
    assert.equal((await list.json()).count, 1);
  });

  it('returns 500 on simulate_failure without recording receipt so retries and DLQ replay work', async () => {
    const headers = {
      'Content-Type': 'application/json',
      'X-Faas-Invocation-Source': 'inbound_webhook',
      'X-Gregale-Webhook-Provider': 'generic',
      'X-Gregale-Webhook-Event-Id': 'evt_fail_once',
    };

    const fail = await fetch(`${baseUrl}/internal/webhooks`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ type: 'order.paid', simulate_failure: true }),
    });
    assert.equal(fail.status, 500);

    const retry = await fetch(`${baseUrl}/internal/webhooks`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ type: 'order.paid', simulate_failure: false }),
    });
    assert.equal(retry.status, 200);
    assert.equal((await retry.json()).status, 'processed');
  });
});
