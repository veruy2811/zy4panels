'use strict';

const crypto = require('node:crypto');
const { hashToken, safeEqual } = require('../../../packages/shared/src/security');

function accessSecret() {
  const configured = process.env.JWT_ACCESS_SECRET;
  if (process.env.NODE_ENV === 'production') {
    if (!configured || !/^[a-f0-9]{64}$/i.test(configured)) {
      throw new Error('JWT_ACCESS_SECRET must be configured as exactly 64 hexadecimal characters in production');
    }
    return Buffer.from(configured, 'hex');
  }
  return configured || crypto.createHash('sha256').update('zy4-dev-ephemeral-secret').digest();
}

async function hashPassword(password) {
  try {
    const argon2 = require('argon2');
    return {
      hash: await argon2.hash(password, {
        type: argon2.argon2id,
        memoryCost: Number(process.env.ARGON2_MEMORY_COST || 65536),
        timeCost: Number(process.env.ARGON2_TIME_COST || 3),
        parallelism: Number(process.env.ARGON2_PARALLELISM || 4),
      }),
      algo: 'argon2id',
    };
  } catch {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Argon2id package is required in production');
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
    return { hash: `scrypt$${salt}$${derived}`, algo: 'scrypt-dev' };
  }
}

async function verifyPassword(password, storedHash) {
  if (!storedHash) return false;
  if (storedHash.startsWith('$argon2')) {
    const argon2 = require('argon2');
    return argon2.verify(storedHash, String(password));
  }
  if (storedHash.startsWith('scrypt$')) {
    const [, salt, expectedHex] = storedHash.split('$');
    const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
    return safeEqual(derived, expectedHex);
  }
  return false;
}

function base64UrlEncode(obj) {
  return Buffer.from(JSON.stringify(obj)).toString('base64url');
}

function signAccessToken(payload, ttlSeconds = 3600) {
  const header = base64UrlEncode({ alg: 'HS256', typ: 'JWT' });
  const now = Math.floor(Date.now() / 1000);
  const body = base64UrlEncode({ ...payload, iat: now, exp: now + ttlSeconds });
  const sig = crypto.createHmac('sha256', accessSecret()).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

function verifyAccessToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expected = crypto.createHmac('sha256', accessSecret()).update(`${header}.${body}`).digest('base64url');
  if (!safeEqual(sig, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

function extractBearerToken(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  const cookie = req.headers.cookie || '';
  const match = cookie.match(/(?:^|;\\s*)zy4_token=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

function generateTotpSecretBase32() {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bytes = crypto.randomBytes(20);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += alphabet[bytes[i] % 32];
  }
  return out;
}

module.exports = {
  hashPassword,
  verifyPassword,
  signAccessToken,
  verifyAccessToken,
  extractBearerToken,
  generateTotpSecretBase32,
  hashToken,
};
