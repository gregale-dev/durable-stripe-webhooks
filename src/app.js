import http from 'node:http';

const MAX_BODY_BYTES = 1024 * 1024;

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

async function readRawBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      const err = new Error('payload_too_large');
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * In-memory bounded receipt store. Swap with PostgreSQL (`CREATE TABLE webhook_receipts (event_id TEXT PRIMARY KEY, ...)`)
 * if running multiple replicas across scale-to-zero instances.
 */
export class MemoryEventStore {
  constructor(maxEntries = 500) {
    this.maxEntries = maxEntries;
    this.byId = new Map();
  }

  has(eventId) {
    return this.byId.has(eventId);
  }

  get(eventId) {
    return this.byId.get(eventId) || null;
  }

  record(receipt) {
    if (this.byId.has(receipt.event_id)) return false;
    this.byId.set(receipt.event_id, receipt);
    if (this.byId.size > this.maxEntries) {
      const oldestKey = this.byId.keys().next().value;
      this.byId.delete(oldestKey);
    }
    return true;
  }

  list() {
    return Array.from(this.byId.values());
  }
}

export function createServer(options = {}) {
  const store = options.store || new MemoryEventStore();

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');

      if (req.method === 'GET' && url.pathname === '/healthz') {
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'GET' && url.pathname === '/events') {
        const events = store.list();
        return sendJson(res, 200, { count: events.length, events });
      }

      if (
        req.method === 'POST' &&
        (url.pathname === '/internal/stripe' || url.pathname === '/internal/webhooks')
      ) {
        // Platform-owned header stamped by Gregale after verifying Stripe-Signature / HMAC and persisting the event.
        // Spoofed public requests cannot forge X-Faas-Invocation-Source: inbound_webhook.
        const source = String(req.headers['x-faas-invocation-source'] || '');
        if (source !== 'inbound_webhook') {
          return sendJson(res, 403, { error: 'untrusted_invocation_source' });
        }

        const rawBody = await readRawBody(req);
        let payload;
        try {
          payload = JSON.parse(rawBody.toString('utf8'));
        } catch {
          return sendJson(res, 400, { error: 'invalid_json' });
        }

        const provider = String(
          req.headers['x-gregale-webhook-provider'] ||
            (url.pathname === '/internal/stripe' ? 'stripe' : 'generic')
        );
        const eventId = String(
          req.headers['x-gregale-webhook-event-id'] || payload?.id || ''
        ).trim();
        const endpointId = String(req.headers['x-gregale-webhook-endpoint-id'] || '');
        const eventType = String(payload?.type || payload?.event_type || 'unknown');

        if (!eventId) {
          return sendJson(res, 400, { error: 'missing_event_id' });
        }

        if (store.has(eventId)) {
          return sendJson(res, 200, {
            status: 'duplicate',
            event_id: eventId,
            provider,
          });
        }

        // Intentional transient error hook to test automatic retries + `gregale dlq replay`.
        if (payload?.simulate_failure === true) {
          return sendJson(res, 500, {
            error: 'simulated_downstream_failure',
            event_id: eventId,
          });
        }

        const receipt = {
          event_id: eventId,
          endpoint_id: endpointId || null,
          provider,
          event_type: eventType,
          received_at: new Date().toISOString(),
        };
        store.record(receipt);

        return sendJson(res, 200, {
          status: 'processed',
          ...receipt,
        });
      }

      return sendJson(res, 404, { error: 'not_found' });
    } catch (err) {
      return sendJson(res, err.status || 500, { error: err.message || 'internal_error' });
    }
  });
}
