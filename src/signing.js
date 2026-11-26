import crypto from 'node:crypto';

/**
 * Signs a payload matching Gregale's `generic` inbound webhook specification:
 *   X-Gregale-Signature = "sha256=" + hex(HMAC-SHA256(secret, `${ts}\n${eventId}\n${eventType}\n` + rawBody))
 */
export function signGenericWebhook({ secret, timestamp, eventId, eventType, body }) {
  if (!secret || Buffer.byteLength(secret, 'utf8') < 32) {
    throw new Error('generic webhook signing_secret must be at least 32 bytes');
  }
  const rawBody = Buffer.isBuffer(body) ? body : Buffer.from(String(body ?? ''), 'utf8');
  const prefix = Buffer.from(`${timestamp}\n${eventId}\n${eventType}\n`, 'utf8');
  const mac = crypto.createHmac('sha256', Buffer.from(secret, 'utf8'));
  mac.update(prefix);
  mac.update(rawBody);
  return {
    'X-Gregale-Event-ID': String(eventId),
    'X-Gregale-Event-Type': String(eventType),
    'X-Gregale-Timestamp': String(timestamp),
    'X-Gregale-Signature': `sha256=${mac.digest('hex')}`,
  };
}

/**
 * Verifies headers and raw body bytes signed with `signGenericWebhook`.
 */
export function verifyGenericWebhook({
  secret,
  headers,
  rawBody,
  nowSeconds = Math.floor(Date.now() / 1000),
  maxSkewSeconds = 300,
}) {
  const getHeader = (name) => {
    const key = Object.keys(headers || {}).find((k) => k.toLowerCase() === name.toLowerCase());
    return key ? String(headers[key]) : '';
  };

  const eventId = getHeader('x-gregale-event-id');
  const eventType = getHeader('x-gregale-event-type');
  const tsRaw = getHeader('x-gregale-timestamp');
  const signature = getHeader('x-gregale-signature');

  if (!eventId || !eventType || !tsRaw || !signature.startsWith('sha256=')) {
    return { valid: false, reason: 'missing_headers' };
  }

  const timestamp = Number(tsRaw);
  if (!Number.isFinite(timestamp) || Math.abs(nowSeconds - timestamp) > maxSkewSeconds) {
    return { valid: false, reason: 'timestamp_out_of_window' };
  }

  const expected = signGenericWebhook({
    secret,
    timestamp: tsRaw,
    eventId,
    eventType,
    body: rawBody,
  })['X-Gregale-Signature'];

  const a = Buffer.from(signature, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: 'signature_mismatch' };
  }

  return { valid: true, eventId, eventType, timestamp };
}
