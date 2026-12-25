'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function loadGameTemplates() {
  const dir = path.join(__dirname, '..', '..', '..', 'templates', 'games');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
}

/**
 * MemoryStore is ONLY for local offline dev and automated integration tests.
 * It is explicitly labeled `storage_driver: 'memory-dev'` in /api/v1/health.
 */
function createMemoryStore() {
  return {
    driver: 'memory-dev',
    users: new Map(),
    sessions: new Map(),
    apiKeys: new Map(),
    nodes: new Map(),
    servers: new Map(),
    subusers: new Map(),
    backups: new Map(),
    snapshots: new Map(),
    migrations: [],
    storage: new Map(),
    plans: new Map(),
    subscriptions: new Map(),
    coupons: new Map(),
    invoices: new Map(),
    workflows: new Map(),
    automationRuns: [],
    webhooks: new Map(),
    notifications: [],
    announcements: [],
    auditLogs: [],
    jobs: [],
    settings: new Map([
      ['platform.name', 'ZY4 Nexus'],
      ['platform.maintenance_mode', false],
      ['billing.grace_period_days', 7],
      ['scheduler.strategy', 'balanced_spread'],
    ]),
    templates: loadGameTemplates(),
    nextId: () => crypto.randomUUID(),
  };
}

function sanitizeUser(u) {
  if (!u) return null;
  const { password_hash, totp_secret, ...safe } = u;
  return safe;
}

function recordAudit(store, { actor = null, action, resource_type, resource_id = null, ip = null, details = {} }) {
  const entry = {
    id: store.auditLogs.length + 1,
    actor_id: actor?.id || null,
    actor_email: actor?.email || null,
    action,
    resource_type,
    resource_id,
    ip_address: ip,
    details,
    created_at: new Date().toISOString(),
  };
  store.auditLogs.unshift(entry);
  if (store.auditLogs.length > 5000) store.auditLogs.pop();
  return entry;
}

function pushNotification(store, { user_id = null, category = 'system', severity = 'info', title, message, metadata = {} }) {
  const note = {
    id: store.nextId(),
    user_id,
    category,
    severity,
    title,
    message,
    metadata,
    read_at: null,
    created_at: new Date().toISOString(),
  };
  store.notifications.unshift(note);
  if (store.notifications.length > 1000) store.notifications.pop();
  return note;
}

module.exports = { createMemoryStore, loadGameTemplates, sanitizeUser, recordAudit, pushNotification };
