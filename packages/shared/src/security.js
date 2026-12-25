'use strict';

const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');

/**
 * Compute HMAC-SHA256 signature for authenticated Node Agent <-> API requests.
 */
function signAgentPayload(secret, timestamp, body) {
  const payload = `${timestamp}.${typeof body === 'string' ? body : JSON.stringify(body)}`;
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

/**
 * Constant-time verification of Node Agent HMAC-SHA256 signature with replay window.
 */
function verifyAgentSignature({ secret, timestamp, body, signature, maxSkewMs = 300_000 }) {
  if (!secret || !timestamp || !signature) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return false;
  if (Math.abs(Date.now() - ts) > maxSkewMs) return false;

  const expected = signAgentPayload(secret, timestamp, body);
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(String(signature), 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Strictly resolve a relative path inside a server volume root, preventing path traversal.
 * Throws if the resolved path escapes rootDir.
 */
function resolveSafePath(rootDir, userPath) {
  if (typeof rootDir !== 'string' || !rootDir.trim()) throw new Error('Root directory must be a non-empty string');
  const input = String(userPath ?? '');
  if (input.includes(String.fromCharCode(0))) throw new Error('Invalid null byte in path');
  let requestedRoot = path.resolve(rootDir);
  const missingRootParts = [];
  let canonicalParent;
  while (true) {
    try { canonicalParent = fs.realpathSync(requestedRoot); break; }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const parent = path.dirname(requestedRoot);
      if (parent === requestedRoot) throw error;
      missingRootParts.unshift(path.basename(requestedRoot));
      requestedRoot = parent;
    }
  }
  const root = path.join(canonicalParent, ...missingRootParts);
  const relativeInput = input.replace(/^[/\\\\]+/, '');
  const candidate = path.resolve(root, relativeInput);
  if (candidate !== root && !candidate.startsWith(root + path.sep)) throw new Error('Path traversal attempt blocked');
  let current = root;
  for (const segment of path.relative(root, candidate).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    try {
      if (fs.lstatSync(current).isSymbolicLink()) throw new Error('Symbolic links are not allowed in server file paths');
    } catch (error) {
      if (error.code === 'ENOENT') break;
      throw error;
    }
  }
  return candidate;
}

/**
 * AES-256-GCM symmetric encryption for secrets stored at rest (TOTP secrets, webhook secrets, etc.).
 */
function encryptSecret(plaintext, hexKey) {
  const key = Buffer.from(hexKey, 'hex');
  if (key.length !== 32) {
    throw new Error('ENCRYPTION_KEY must be a 64-character hex string (32 bytes)');
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}.${tag.toString('hex')}.${encrypted.toString('hex')}`;
}

function decryptSecret(encoded, hexKey) {
  const key = Buffer.from(hexKey, 'hex');
  if (key.length !== 32) {
    throw new Error('ENCRYPTION_KEY must be a 64-character hex string (32 bytes)');
  }
  const parts = String(encoded).split('.');
  if (parts.length !== 3) throw new Error('Malformed encrypted payload');
  const [ivHex, tagHex, dataHex] = parts;
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]).toString('utf8');
}

/**
 * RFC 6238 TOTP generator & verifier (SHA-1, 6 digits, 30-second window).
 */
function base32Decode(base32) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const cleaned = String(base32).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = '';
  for (const ch of cleaned) {
    bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

function generateTotp(secretBase32, timestampMs = Date.now(), stepSeconds = 30, digits = 6) {
  const counter = Math.floor(timestampMs / 1000 / stepSeconds);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const key = base32Decode(secretBase32);
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 10 ** digits).padStart(digits, '0');
}

function verifyTotp(secretBase32, token, windowSteps = 1, timestampMs = Date.now()) {
  const sanitized = String(token || '').trim();
  if (!/^\d{6}$/.test(sanitized)) return false;
  for (let delta = -windowSteps; delta <= windowSteps; delta++) {
    const candidate = generateTotp(secretBase32, timestampMs + delta * 30_000);
    if (
      candidate.length === sanitized.length &&
      crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(sanitized))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * In-memory sliding-window rate limiter (Redis-backed adapter used in clustered prod).
 */
class RateLimiter {
  constructor({ windowMs = 60_000, maxRequests = 120, maxBuckets = 10_000 } = {}) {
    this.windowMs = windowMs;
    this.maxRequests = maxRequests;
    this.maxBuckets = Math.max(100, Number(maxBuckets) || 10_000);
    this.buckets = new Map();
  }

  check(key, now = Date.now()) {
    const normalizedKey = String(key || 'unknown');
    const entry = this.buckets.get(normalizedKey) || [];
    const cutoff = now - this.windowMs;
    const recent = entry.filter((t) => t > cutoff);
    if (recent.length >= this.maxRequests) {
      this.buckets.delete(normalizedKey);
      this.buckets.set(normalizedKey, recent);
      const retryAfterMs = Math.max(0, recent[0] + this.windowMs - now);
      return { allowed: false, remaining: 0, retryAfterMs };
    }
    recent.push(now);
    this.buckets.delete(normalizedKey);
    this.buckets.set(normalizedKey, recent);
    while (this.buckets.size > this.maxBuckets) this.buckets.delete(this.buckets.keys().next().value);
    return { allowed: true, remaining: this.maxRequests - recent.length, retryAfterMs: 0 };
  }
}

/**
 * Reject dangerous shell metacharacters from customer-provided arguments or container names.
 */
function sanitizeIdentifier(value, maxLen = 64) {
  const str = String(value || '').trim();
  if (!str || str.length > maxLen || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(str)) {
    throw new Error('Identifier contains invalid characters');
  }
  return str;
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function generateApiKey(prefix = 'zy4_live_') {
  const raw = prefix + crypto.randomBytes(24).toString('base64url');
  return {
    key: raw,
    prefix: raw.slice(0, 16),
    hash: hashToken(raw),
  };
}

/**
 * Timing-safe token comparison.
 */
function safeEqual(a, b) {
  const bufA = Buffer.from(String(a || ''));
  const bufB = Buffer.from(String(b || ''));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Escape HTML entities to neutralize XSS in rendered notifications/emails.
 */
function escapeHtml(input) {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

module.exports = {
  signAgentPayload,
  verifyAgentSignature,
  resolveSafePath,
  encryptSecret,
  decryptSecret,
  generateTotp,
  verifyTotp,
  RateLimiter,
  sanitizeIdentifier,
  hashToken,
  generateApiKey,
  safeEqual,
  escapeHtml,
};
