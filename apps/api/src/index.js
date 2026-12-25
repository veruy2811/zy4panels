'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const {
  hasPermission,
  hasServerPermission,
  validateCreateServerInput,
  validateEmail,
  verifyAgentSignature,
  signAgentPayload,
  verifyTotp,
  RateLimiter,
  generateApiKey,
  hashToken,
} = require('../../../packages/shared/src');
const { recommendNodePlacement, forecastCapacityExhaustion } = require('../../../services/scheduler/src');
const { evaluateAndDispatch } = require('../../../services/automation/src');
const {
  UnconfiguredPaymentProvider,
  calculateInvoiceTotals,
  calculateHourlyCharge,
  shouldSuspendOverdueInvoice,
} = require('../../../services/billing/src');
const fileManager = require('../../../services/node-agent/src/file-manager');
const {
  hashPassword,
  verifyPassword,
  signAccessToken,
  verifyAccessToken,
  extractBearerToken,
  generateTotpSecretBase32,
} = require('./auth');
const { createMemoryStore, sanitizeUser, recordAudit, pushNotification } = require('./store');

const PORT = Number(process.env.API_PORT || 4000);
const DATA_ROOT = process.env.AGENT_DATA_ROOT || '/tmp/zy4-nexus-volumes';

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  res.setHeader('Cache-Control', 'no-store');
  const origin = process.env.CORS_ORIGINS?.split(',')[0]?.trim() || 'http://localhost:3000';
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-CSRF-Token');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
}

function sendJson(res, status, data) {
  setSecurityHeaders(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 35 * 1024 * 1024) { req.destroy(); reject(new Error('Payload too large')); }
    });
    req.on('end', () => {
      if (!raw) return resolve({ raw: '', body: {} });
      try { resolve({ raw, body: JSON.parse(raw) }); } catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}


async function callNodeAgent(node, route, payload = {}, timeoutMs = 60_000) {
  const baseUrl = String(node?.agent_url || process.env.NODE_AGENT_URL || (node?.fqdn ? `http://${node.fqdn}:${node.agent_port || 8080}` : '')).replace(/\/$/, '');
  const secret = process.env.AGENT_HMAC_SECRET || '';
  if (!baseUrl || !secret) throw new Error('Node agent URL or HMAC secret is not configured');
  const body = JSON.stringify(payload);
  const timestamp = String(Date.now());
  const signature = signAgentPayload(secret, timestamp, body);
  const response = await fetch(`${baseUrl}${route}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-zy4-timestamp': timestamp,
      'x-zy4-signature': signature,
    },
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || `Node agent request failed (${response.status})`);
  return result;
}

function createHttpServer({ store = createMemoryStore(), db = null, dataRoot = DATA_ROOT } = {}) {
  const rateLimiter = new RateLimiter({
    windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 60_000),
    maxRequests: Number(process.env.RATE_LIMIT_MAX_REQUESTS || 300),
  });
  const authLimiter = new RateLimiter({
    windowMs: 60_000,
    maxRequests: Number(process.env.AUTH_RATE_LIMIT_MAX || 30),
  });
  const paymentProvider = new UnconfiguredPaymentProvider();

  function getAuthUser(req) {
    const token = extractBearerToken(req);
    if (!token) return null;
    if (token.startsWith('zy4_live_')) {
      const h = hashToken(token);
      const key = [...store.apiKeys.values()].find((k) => k.key_hash === h && !k.revoked_at);
      if (!key) return null;
      key.last_used_at = new Date().toISOString();
      const user = store.users.get(key.user_id);
      return user ? { ...user, api_key_scopes: key.scopes } : null;
    }
    const payload = verifyAccessToken(token);
    if (!payload) return null;
    if (payload.sid) {
      const session = store.sessions.get(payload.sid);
      if (!session || session.revoked_at) return null;
    }
    return store.users.get(payload.sub) || null;
  }

  function requireAuth(req, res) {
    const user = getAuthUser(req);
    if (!user) { sendJson(res, 401, { error: 'Authentication required' }); return null; }
    if (user.account_status === 'suspended') { sendJson(res, 403, { error: 'Account is suspended' }); return null; }
    return user;
  }

  function requirePerm(req, res, perm) {
    const user = requireAuth(req, res);
    if (!user) return null;
    if (!hasPermission(user.role, perm)) {
      sendJson(res, 403, { error: `Forbidden: missing permission ${perm}` });
      return null;
    }
    return user;
  }

  function getServerWithSubuser(serverId, userId) {
    const srv = store.servers.get(serverId);
    if (!srv) return null;
    const subKey = `${serverId}:${userId}`;
    const sub = store.subusers.get(subKey);
    return { ...srv, subuser_permissions: sub ? sub.permissions : [] };
  }

  return http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      setSecurityHeaders(res);
      res.writeHead(204);
      return res.end();
    }

    const clientIp = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
    const url = new URL(req.url, `http://localhost:${PORT}`);
    const p = url.pathname;
    const m = req.method;

    const rl = rateLimiter.check(clientIp);
    if (!rl.allowed) return sendJson(res, 429, { error: 'Too many requests' });

    try {
      // --- HEALTH ---
      if (p === '/api/v1/health' && m === 'GET') {
        return sendJson(res, 200, {
          status: 'ok',
          service: 'zy4-nexus-api',
          version: '1.1.0',
          storage_driver: store.driver,
          persistence_mode: 'memory-only',
          database_connected: Boolean(db),
          database_used_for_application_state: false,
          payment_provider: paymentProvider.name,
          timestamp: new Date().toISOString(),
        });
      }

      // --- SIGNED NODE AGENT HEARTBEAT ---
      if (p === '/api/v1/internal/agent/heartbeat' && m === 'POST') {
        const parsed = await readJson(req);
        const secret = process.env.AGENT_HMAC_SECRET || '';
        if (!verifyAgentSignature({ secret, timestamp: req.headers['x-zy4-timestamp'], body: parsed.raw, signature: req.headers['x-zy4-signature'] })) {
          return sendJson(res, 401, { error: 'Invalid agent HMAC signature' });
        }
        const node = [...store.nodes.values()].find((n) => n.slug === parsed.body.node_id || n.id === parsed.body.node_id);
        if (node && parsed.body.telemetry) {
          const t = parsed.body.telemetry;
          node.status = node.maintenance_mode ? 'maintenance' : 'online';
          node.agent_version = parsed.body.version || node.agent_version;
          node.cpu_used_pct = t.cpu_used_pct ?? node.cpu_used_pct;
          node.ram_used_mb = t.ram_used_mb ?? node.ram_used_mb;
          node.net_rx_bytes = t.net_rx_bytes ?? node.net_rx_bytes;
          node.net_tx_bytes = t.net_tx_bytes ?? node.net_tx_bytes;
          node.last_heartbeat_at = new Date().toISOString();
        }
        return sendJson(res, 200, { received: true, server_time: Date.now() });
      }

      // --- AUTH ---
      if (p.startsWith('/api/v1/auth/')) {
        const arl = authLimiter.check(`auth:${clientIp}`);
        if (!arl.allowed) return sendJson(res, 429, { error: 'Too many authentication attempts' });
      }

      if (p === '/api/v1/auth/register' && m === 'POST') {
        const { body } = await readJson(req);
        if (!validateEmail(body.email)) return sendJson(res, 400, { error: 'Valid email is required' });
        if (!body.username || String(body.username).trim().length < 3) return sendJson(res, 400, { error: 'Username must be at least 3 characters' });
        if (!body.password || String(body.password).length < 10) return sendJson(res, 400, { error: 'Password must be at least 10 characters' });
        const email = body.email.trim().toLowerCase();
        if ([...store.users.values()].some((u) => u.email === email)) {
          return sendJson(res, 409, { error: 'Email already registered' });
        }
        const { hash, algo } = await hashPassword(body.password);
        const isFirstUser = store.users.size === 0;
        const user = {
          id: store.nextId(),
          email,
          username: body.username.trim(),
          full_name: body.full_name || body.username.trim(),
          password_hash: hash,
          password_algo: algo,
          role: isFirstUser ? 'superadmin' : 'customer',
          account_status: 'active',
          credit_balance: 0,
          totp_enabled: false,
          totp_secret: null,
          created_at: new Date().toISOString(),
        };
        store.users.set(user.id, user);
        const sessionId = store.nextId();
        store.sessions.set(sessionId, { id: sessionId, user_id: user.id, ip: clientIp, user_agent: req.headers['user-agent'] || '', created_at: new Date().toISOString(), revoked_at: null });
        recordAudit(store, { actor: user, action: 'user.registered', resource_type: 'user', resource_id: user.id, ip: clientIp });
        const token = signAccessToken({ sub: user.id, role: user.role, email: user.email, sid: sessionId });
        return sendJson(res, 201, { user: sanitizeUser(user), access_token: token, session_id: sessionId });
      }

      if (p === '/api/v1/auth/login' && m === 'POST') {
        const { body } = await readJson(req);
        const email = String(body.email || '').trim().toLowerCase();
        const user = [...store.users.values()].find((u) => u.email === email);
        if (!user || !(await verifyPassword(body.password, user.password_hash))) {
          return sendJson(res, 401, { error: 'Invalid email or password' });
        }
        if (user.account_status === 'suspended') return sendJson(res, 403, { error: 'Account suspended' });
        if (user.totp_enabled) {
          if (!verifyTotp(user.totp_secret, body.totp_code)) {
            return sendJson(res, 401, { error: 'Invalid 2FA TOTP code', requires_2fa: true });
          }
        }
        const sessionId = store.nextId();
        store.sessions.set(sessionId, { id: sessionId, user_id: user.id, ip: clientIp, user_agent: req.headers['user-agent'] || '', created_at: new Date().toISOString(), revoked_at: null });
        const token = signAccessToken({ sub: user.id, role: user.role, email: user.email, sid: sessionId });
        recordAudit(store, { actor: user, action: 'auth.login', resource_type: 'session', resource_id: sessionId, ip: clientIp });
        return sendJson(res, 200, { user: sanitizeUser(user), access_token: token, session_id: sessionId });
      }

      if (p === '/api/v1/auth/me' && m === 'GET') {
        const user = requireAuth(req, res);
        if (!user) return;
        return sendJson(res, 200, { user: sanitizeUser(user) });
      }

      if (p === '/api/v1/auth/logout' && m === 'POST') {
        const token = extractBearerToken(req);
        const payload = verifyAccessToken(token);
        if (payload?.sid && store.sessions.has(payload.sid)) {
          store.sessions.get(payload.sid).revoked_at = new Date().toISOString();
        }
        return sendJson(res, 200, { logged_out: true });
      }

      if (p === '/api/v1/auth/2fa/setup' && m === 'POST') {
        const user = requireAuth(req, res);
        if (!user) return;
        const secret = generateTotpSecretBase32();
        user.totp_secret = secret;
        return sendJson(res, 200, { secret, otpauth_uri: `otpauth://totp/ZY4Nexus:${encodeURIComponent(user.email)}?secret=${secret}&issuer=ZY4Nexus` });
      }

      if (p === '/api/v1/auth/2fa/enable' && m === 'POST') {
        const user = requireAuth(req, res);
        if (!user) return;
        const { body } = await readJson(req);
        if (!user.totp_secret || !verifyTotp(user.totp_secret, body.totp_code)) {
          return sendJson(res, 400, { error: 'Invalid verification code' });
        }
        user.totp_enabled = true;
        recordAudit(store, { actor: user, action: 'auth.2fa_enabled', resource_type: 'user', resource_id: user.id, ip: clientIp });
        return sendJson(res, 200, { totp_enabled: true });
      }

      // --- TEMPLATES (Public catalog of all 10 game server manifests) ---
      if (p === '/api/v1/templates' && m === 'GET') {
        return sendJson(res, 200, { templates: store.templates });
      }

      // --- API KEYS ---
      if (p === '/api/v1/api-keys' && m === 'GET') {
        const user = requireAuth(req, res);
        if (!user) return;
        const keys = [...store.apiKeys.values()].filter((k) => k.user_id === user.id).map(({ key_hash, ...rest }) => rest);
        return sendJson(res, 200, { api_keys: keys });
      }
      if (p === '/api/v1/api-keys' && m === 'POST') {
        const user = requireAuth(req, res);
        if (!user) return;
        const { body } = await readJson(req);
        const generated = generateApiKey();
        const rec = { id: store.nextId(), user_id: user.id, name: String(body.name || 'API Key'), prefix: generated.prefix, key_hash: generated.hash, scopes: Array.isArray(body.scopes) ? body.scopes : ['*'], created_at: new Date().toISOString(), revoked_at: null };
        store.apiKeys.set(rec.id, rec);
        recordAudit(store, { actor: user, action: 'apikey.created', resource_type: 'api_key', resource_id: rec.id, ip: clientIp });
        return sendJson(res, 201, { id: rec.id, name: rec.name, key: generated.key, prefix: rec.prefix, scopes: rec.scopes });
      }
      if (p.match(/^\/api\/v1\/api-keys\/[^/]+$/) && m === 'DELETE') {
        const user = requireAuth(req, res);
        if (!user) return;
        const id = p.split('/').pop();
        const key = store.apiKeys.get(id);
        if (!key || (key.user_id !== user.id && !hasPermission(user.role, 'users.write'))) return sendJson(res, 404, { error: 'API key not found' });
        key.revoked_at = new Date().toISOString();
        return sendJson(res, 200, { revoked: true });
      }

      // --- USERS (Admin) ---
      if (p === '/api/v1/users' && m === 'GET') {
        if (!requirePerm(req, res, 'users.read')) return;
        return sendJson(res, 200, { users: [...store.users.values()].map(sanitizeUser) });
      }
      if (p.match(/^\/api\/v1\/users\/[^/]+$/) && m === 'PATCH') {
        const admin = requirePerm(req, res, 'users.write');
        if (!admin) return;
        const id = p.split('/').pop();
        const target = store.users.get(id);
        if (!target) return sendJson(res, 404, { error: 'User not found' });
        const { body } = await readJson(req);
        if (body.role && ['superadmin', 'admin', 'support', 'customer'].includes(body.role)) target.role = body.role;
        if (body.account_status && ['active', 'suspended'].includes(body.account_status)) target.account_status = body.account_status;
        if (typeof body.credit_delta === 'number') target.credit_balance = Number((target.credit_balance + body.credit_delta).toFixed(4));
        recordAudit(store, { actor: admin, action: 'user.updated', resource_type: 'user', resource_id: target.id, ip: clientIp, details: body });
        return sendJson(res, 200, { user: sanitizeUser(target) });
      }

      // --- NODES ---
      if (p === '/api/v1/nodes' && m === 'GET') {
        if (!requireAuth(req, res)) return;
        return sendJson(res, 200, { nodes: [...store.nodes.values()] });
      }
      if (p === '/api/v1/nodes' && m === 'POST') {
        const admin = requirePerm(req, res, 'nodes.write');
        if (!admin) return;
        const { body } = await readJson(req);
        if (!body.name || !body.fqdn) return sendJson(res, 400, { error: 'name and fqdn are required' });
        const node = {
          id: store.nextId(),
          slug: body.slug || (store.nodes.size === 0 && process.env.AGENT_NODE_ID ? process.env.AGENT_NODE_ID : String(body.name).toLowerCase().replace(/[^a-z0-9]+/g, '-')),
          name: body.name,
          region: body.region || 'default',
          fqdn: body.fqdn,
          ip_address: body.ip_address || '127.0.0.1',
          agent_port: Number(body.agent_port || 8080),
          agent_url: body.agent_url || process.env.NODE_AGENT_URL || null,
          status: body.status || 'online',
          maintenance_mode: false,
          supports_docker: body.supports_docker !== false,
          supports_kvm: Boolean(body.supports_kvm),
          cpu_cores: Number(body.cpu_cores || 8),
          ram_total_mb: Number(body.ram_total_mb || 32768),
          disk_total_gb: Number(body.disk_total_gb || 500),
          cpu_used_pct: Number(body.cpu_used_pct || 0),
          ram_used_mb: Number(body.ram_used_mb || 0),
          disk_used_gb: Number(body.disk_used_gb || 0),
          labels: body.labels || {},
          created_at: new Date().toISOString(),
        };
        store.nodes.set(node.id, node);
        recordAudit(store, { actor: admin, action: 'node.created', resource_type: 'node', resource_id: node.id, ip: clientIp });
        return sendJson(res, 201, { node });
      }
      if (p.match(/^\/api\/v1\/nodes\/[^/]+\/status$/) && m === 'PATCH') {
        const admin = requirePerm(req, res, 'nodes.maintain');
        if (!admin) return;
        const id = p.split('/')[4];
        const node = store.nodes.get(id);
        if (!node) return sendJson(res, 404, { error: 'Node not found' });
        const { body } = await readJson(req);
        if (!['online', 'offline', 'maintenance', 'draining'].includes(body.status)) return sendJson(res, 400, { error: 'Invalid status' });
        node.status = body.status;
        node.maintenance_mode = body.status === 'maintenance';
        recordAudit(store, { actor: admin, action: 'node.status_changed', resource_type: 'node', resource_id: node.id, details: { status: body.status } });
        return sendJson(res, 200, { node });
      }

      // --- SERVERS, VMs, POWER, FILES, BACKUPS, SNAPSHOTS, SUBUSERS ---
      if (p === '/api/v1/servers' && m === 'GET') {
        const user = requireAuth(req, res);
        if (!user) return;
        const list = [...store.servers.values()].filter((s) => {
          if (hasPermission(user.role, 'servers.read')) return true;
          return s.owner_id === user.id || store.subusers.has(`${s.id}:${user.id}`);
        });
        return sendJson(res, 200, { servers: list });
      }

      if (p === '/api/v1/servers' && m === 'POST') {
        const user = requireAuth(req, res);
        if (!user) return;
        const { body } = await readJson(req);
        const check = validateCreateServerInput(body);
        if (!check.valid) return sendJson(res, 400, { error: 'Validation failed', details: check.errors });
        let nodeId = body.node_id;
        if (!nodeId) {
          const rec = recommendNodePlacement([...store.nodes.values()], {
            workload_type: body.workload_type,
            cpu_cores_needed: Math.max(1, body.cpu_limit_pct / 100),
            ram_mb_needed: body.ram_limit_mb,
            disk_gb_needed: body.disk_quota_gb,
          });
          if (!rec.recommended) return sendJson(res, 409, { error: 'No eligible node available for placement', rejected: rec.rejected });
          nodeId = rec.recommended.node_id;
        }
        const srv = {
          id: store.nextId(),
          external_id: 'zy4-' + crypto.randomBytes(4).toString('hex'),
          owner_id: body.owner_id && hasPermission(user.role, 'servers.create') ? body.owner_id : user.id,
          node_id: nodeId,
          template_slug: body.template_slug || null,
          workload_type: body.workload_type,
          name: body.name.trim(),
          docker_image: body.docker_image || null,
          startup_command: body.startup_command || '',
          env_vars: body.env_vars || {},
          status: 'stopped',
          cpu_limit_pct: body.cpu_limit_pct,
          ram_limit_mb: body.ram_limit_mb,
          disk_quota_gb: body.disk_quota_gb,
          iso_image: body.iso_image || null,
          created_at: new Date().toISOString(),
        };
        const node = store.nodes.get(nodeId);
        if (!node) return sendJson(res, 409, { error: 'Selected node does not exist in the control plane' });
        if (srv.workload_type === 'vm') {
          return sendJson(res, 501, { error: 'KVM VM provisioning is not wired end-to-end yet; use a container workload for this evaluation build' });
        }
        if (srv.workload_type === 'windows_workload') {
          return sendJson(res, 501, { error: 'Windows workloads require a Windows node agent; the bundled node agent runs on Linux' });
        }
        const template = store.templates.find((item) => item.slug === srv.template_slug);
        const image = srv.docker_image || template?.docker_image;
        if (!image) {
          return sendJson(res, 400, { error: 'A valid Docker image is required for container workloads' });
        }
        fs.mkdirSync(path.join(dataRoot, srv.id), { recursive: true });
        try {
          {
            const created = await callNodeAgent(node, '/v1/docker/containers', {
              name: srv.external_id,
              image,
              env: Object.entries(srv.env_vars).map(([key, value]) => `${key}=${String(value)}`),
              cmd: srv.startup_command ? ['/bin/sh', '-lc', srv.startup_command] : [],
              cpuLimitPct: srv.cpu_limit_pct,
              ramLimitMb: srv.ram_limit_mb,
              volumeHostPath: path.join(dataRoot, srv.id),
              ports: Array.isArray(body.ports) ? body.ports : [],
            }, 15 * 60_000);
            srv.container_id = created.Id || created.id;
            srv.status = 'running';
          }
        } catch (err) {
          fs.rmSync(path.join(dataRoot, srv.id), { recursive: true, force: true });
          return sendJson(res, 502, { error: `Node provisioning failed: ${err.message}` });
        }
        store.servers.set(srv.id, srv);
        recordAudit(store, { actor: user, action: 'server.created', resource_type: 'server', resource_id: srv.id, ip: clientIp });
        pushNotification(store, { user_id: srv.owner_id, category: 'server', severity: 'success', title: 'Server Created', message: `${srv.name} (${srv.workload_type}) created.` });
        return sendJson(res, 201, { server: srv });
      }

      const srvMatch = p.match(/^\/api\/v1\/servers\/([^/]+)(?:\/(.*))?$/);
      if (srvMatch) {
        const user = requireAuth(req, res);
        if (!user) return;
        const serverId = srvMatch[1];
        const subRoute = srvMatch[2] || '';
        const srv = getServerWithSubuser(serverId, user.id);
        if (!srv) return sendJson(res, 404, { error: 'Server not found' });
        if (!hasServerPermission(user, srv, 'control.start') && !hasPermission(user.role, 'servers.read') && srv.owner_id !== user.id) {
          return sendJson(res, 403, { error: 'Forbidden' });
        }
        const liveSrv = store.servers.get(serverId);

        if (!subRoute && m === 'GET') return sendJson(res, 200, { server: liveSrv });
        if (!subRoute && m === 'PATCH') {
          const { body } = await readJson(req);
          if (body.name) liveSrv.name = String(body.name).trim();
          if (body.startup_command !== undefined) liveSrv.startup_command = String(body.startup_command);
          if (body.env_vars && typeof body.env_vars === 'object') liveSrv.env_vars = body.env_vars;
          if (hasPermission(user.role, 'servers.update')) {
            if (Number.isInteger(body.cpu_limit_pct)) liveSrv.cpu_limit_pct = body.cpu_limit_pct;
            if (Number.isInteger(body.ram_limit_mb)) liveSrv.ram_limit_mb = body.ram_limit_mb;
            if (Number.isInteger(body.disk_quota_gb)) liveSrv.disk_quota_gb = body.disk_quota_gb;
          }
          recordAudit(store, { actor: user, action: 'server.updated', resource_type: 'server', resource_id: serverId, ip: clientIp });
          return sendJson(res, 200, { server: liveSrv });
        }
        if (!subRoute && m === 'DELETE') {
          if (srv.owner_id !== user.id && !hasPermission(user.role, 'servers.delete')) return sendJson(res, 403, { error: 'Forbidden' });
          if (liveSrv.container_id) {
            const node = store.nodes.get(liveSrv.node_id);
            try {
              await callNodeAgent(node, `/v1/docker/power/${encodeURIComponent(liveSrv.container_id)}`, { action: 'remove' });
            } catch (err) {
              return sendJson(res, 502, { error: `Node container removal failed: ${err.message}` });
            }
          }
          store.servers.delete(serverId);
          fs.rmSync(path.join(dataRoot, serverId), { recursive: true, force: true });
          recordAudit(store, { actor: user, action: 'server.deleted', resource_type: 'server', resource_id: serverId, ip: clientIp });
          return sendJson(res, 200, { deleted: true });
        }
        if (subRoute === 'power' && m === 'POST') {
          const { body } = await readJson(req);
          const actionMap = { start: 'running', stop: 'stopped', restart: 'running', force_stop: 'stopped', suspend: 'suspended', unsuspend: 'stopped', reinstall: 'stopped' };
          if (!actionMap[body.action]) return sendJson(res, 400, { error: 'Invalid power action' });
          if (['suspend', 'unsuspend'].includes(body.action) && !hasPermission(user.role, 'servers.suspend')) {
            return sendJson(res, 403, { error: 'Forbidden: admin only' });
          }
          if (['reinstall', 'suspend', 'unsuspend'].includes(body.action)) {
            return sendJson(res, 501, { error: `Power action "${body.action}" is not implemented by the node agent yet` });
          }
          if (!liveSrv.container_id) return sendJson(res, 409, { error: 'This workload has no provisioned container on its node' });
          const node = store.nodes.get(liveSrv.node_id);
          const agentAction = { start: 'start', stop: 'stop', restart: 'restart', force_stop: 'kill' }[body.action];
          try {
            await callNodeAgent(node, `/v1/docker/power/${encodeURIComponent(liveSrv.container_id)}`, { action: agentAction });
          } catch (err) {
            return sendJson(res, 502, { error: `Node power operation failed: ${err.message}` });
          }
          liveSrv.status = actionMap[body.action];
          recordAudit(store, { actor: user, action: `server.${body.action}`, resource_type: 'server', resource_id: serverId, ip: clientIp });
          return sendJson(res, 200, { server: liveSrv, action: body.action });
        }

        // Read-only container output. Interactive PTY/WebSocket is a separate pending feature.
        if (subRoute === 'console' && m === 'POST') {
          const { body } = await readJson(req);
          if (!liveSrv.container_id) return sendJson(res, 409, { error: 'This workload has no running container' });
          const node = store.nodes.get(liveSrv.node_id);
          try {
            const result = await callNodeAgent(node, `/v1/docker/logs/${encodeURIComponent(liveSrv.container_id)}`, {
              tail: Math.min(2000, Math.max(1, Number(body.tail || 200))),
            });
            return sendJson(res, 200, { logs: result.logs || '' });
          } catch (err) {
            return sendJson(res, 502, { error: `Console log request failed: ${err.message}` });
          }
        }

        // Real filesystem-backed File Manager API
        if (subRoute.startsWith('files/') && m === 'POST') {
          const op = subRoute.replace('files/', '');
          const { body } = await readJson(req);
          const root = path.join(dataRoot, serverId);
          fs.mkdirSync(root, { recursive: true });
          const quotaBytes = liveSrv.disk_quota_gb * 1024 * 1024 * 1024;
          if (op === 'list') return sendJson(res, 200, { entries: fileManager.listDirectory(root, body.path || '.') });
          if (op === 'read') return sendJson(res, 200, { content: fileManager.readTextFile(root, body.path) });
          if (op === 'write') return sendJson(res, 200, fileManager.writeTextFile(root, body.path, body.content, quotaBytes));
          if (op === 'upload') return sendJson(res, 201, fileManager.writeBase64Upload(root, body.path, body.content_base64, quotaBytes));
          if (op === 'download') return sendJson(res, 200, fileManager.readFileBase64(root, body.path));
          if (op === 'delete') return sendJson(res, 200, fileManager.deleteEntry(root, body.path));
          if (op === 'rename') return sendJson(res, 200, fileManager.renameEntry(root, body.from, body.to));
          if (op === 'move') return sendJson(res, 200, fileManager.moveEntry(root, body.from, body.to));
          if (op === 'copy') return sendJson(res, 200, fileManager.copyEntry(root, body.from, body.to, quotaBytes));
          if (op === 'mkdir') return sendJson(res, 201, fileManager.createDirectory(root, body.path));
          if (op === 'chmod') return sendJson(res, 200, fileManager.chmodEntry(root, body.path, body.mode));
          if (op === 'search') return sendJson(res, 200, { results: fileManager.searchEntries(root, body.query) });
          if (op === 'archive') return sendJson(res, 201, await fileManager.createTarArchive(root, body.archive_path, body.sources));
          if (op === 'extract') return sendJson(res, 200, await fileManager.extractTarArchive(root, body.archive_path, body.dest_dir || '.'));
          return sendJson(res, 404, { error: 'Unknown file operation' });
        }

        // Sub-users
        if (subRoute === 'subusers' && m === 'POST') {
          const { body } = await readJson(req);
          const key = `${serverId}:${body.user_id}`;
          const rec = { server_id: serverId, user_id: body.user_id, permissions: body.permissions || [] };
          store.subusers.set(key, rec);
          return sendJson(res, 201, { subuser: rec });
        }

        // Backups
        if (subRoute === 'backups' && m === 'GET') {
          return sendJson(res, 200, { backups: [...store.backups.values()].filter((b) => b.server_id === serverId) });
        }
        if (subRoute === 'backups' && m === 'POST') {
          const { body } = await readJson(req);
          const bk = { id: store.nextId(), server_id: serverId, name: body.name || `backup-${Date.now()}`, backup_type: body.backup_type || 'manual', status: 'completed', created_at: new Date().toISOString() };
          store.backups.set(bk.id, bk);
          pushNotification(store, { user_id: liveSrv.owner_id, category: 'backup', severity: 'success', title: 'Backup Created', message: `${bk.name} for ${liveSrv.name}` });
          return sendJson(res, 201, { backup: bk });
        }

        // VM Snapshots
        if (subRoute === 'snapshots' && m === 'GET') {
          return sendJson(res, 200, { snapshots: [...store.snapshots.values()].filter((s) => s.server_id === serverId) });
        }
        if (subRoute === 'snapshots' && m === 'POST') {
          const { body } = await readJson(req);
          const snap = { id: store.nextId(), server_id: serverId, name: body.name || `snap-${Date.now()}`, status: 'ready', created_at: new Date().toISOString() };
          store.snapshots.set(snap.id, snap);
          return sendJson(res, 201, { snapshot: snap });
        }
      }

      // --- SCHEDULER, FORECASTING & TOPOLOGY ---
      if (p === '/api/v1/scheduler/recommend' && m === 'POST') {
        const { body } = await readJson(req);
        const nodes = Array.isArray(body.nodes) ? body.nodes : [...store.nodes.values()];
        return sendJson(res, 200, recommendNodePlacement(nodes, body.requirements || {}));
      }
      if (p === '/api/v1/analytics/forecast' && m === 'POST') {
        const { body } = await readJson(req);
        return sendJson(res, 200, forecastCapacityExhaustion(body.samples || [], Number(body.capacity_limit || 100)));
      }
      if (p === '/api/v1/topology' && m === 'GET') {
        if (!requireAuth(req, res)) return;
        return sendJson(res, 200, {
          nodes: [...store.nodes.values()],
          workloads: [...store.servers.values()],
          storage: [...store.storage.values()],
        });
      }

      // --- STORAGE ---
      if (p === '/api/v1/storage' && m === 'GET') {
        if (!requireAuth(req, res)) return;
        return sendJson(res, 200, { storage_backends: [...store.storage.values()] });
      }
      if (p === '/api/v1/storage' && m === 'POST') {
        const admin = requirePerm(req, res, 'storage.write');
        if (!admin) return;
        const { body } = await readJson(req);
        const rec = { id: store.nextId(), name: body.name, driver: body.driver || 'local', total_gb: Number(body.total_gb || 0), used_gb: 0, status: 'active', created_at: new Date().toISOString() };
        store.storage.set(rec.id, rec);
        return sendJson(res, 201, { storage_backend: rec });
      }

      // --- BILLING ---
      if (p === '/api/v1/billing/plans' && m === 'GET') return sendJson(res, 200, { plans: [...store.plans.values()] });
      if (p === '/api/v1/billing/plans' && m === 'POST') {
        if (!requirePerm(req, res, 'billing.manage')) return;
        const { body } = await readJson(req);
        const plan = { id: store.nextId(), ...body, is_active: true, created_at: new Date().toISOString() };
        store.plans.set(plan.id, plan);
        return sendJson(res, 201, { plan });
      }
      if (p === '/api/v1/billing/invoices' && m === 'GET') {
        const user = requireAuth(req, res);
        if (!user) return;
        const list = [...store.invoices.values()].filter((i) => hasPermission(user.role, 'billing.read') || i.user_id === user.id);
        return sendJson(res, 200, { invoices: list });
      }
      if (p === '/api/v1/billing/invoices/calculate' && m === 'POST') {
        const { body } = await readJson(req);
        return sendJson(res, 200, calculateInvoiceTotals(body));
      }
      if (p === '/api/v1/billing/checkout' && m === 'POST') {
        try { await paymentProvider.createCheckoutSession(); } catch (err) {
          return sendJson(res, 503, { error: err.message, code: err.code || 'PAYMENT_PROVIDER_UNCONFIGURED' });
        }
      }

      // --- AUTOMATION ---
      if (p === '/api/v1/automation/workflows' && m === 'GET') {
        if (!requireAuth(req, res)) return;
        return sendJson(res, 200, { workflows: [...store.workflows.values()], runs: store.automationRuns.slice(0, 50) });
      }
      if (p === '/api/v1/automation/workflows' && m === 'POST') {
        const admin = requirePerm(req, res, 'automation.write');
        if (!admin) return;
        const { body } = await readJson(req);
        const wf = { id: store.nextId(), name: body.name, trigger_event: body.trigger_event, conditions: body.conditions || [], actions: body.actions || [], is_enabled: body.is_enabled !== false, created_at: new Date().toISOString() };
        store.workflows.set(wf.id, wf);
        return sendJson(res, 201, { workflow: wf });
      }
      if (p === '/api/v1/automation/trigger' && m === 'POST') {
        const admin = requirePerm(req, res, 'automation.write');
        if (!admin) return;
        const { body } = await readJson(req);
        const results = await evaluateAndDispatch({
          workflows: [...store.workflows.values()],
          eventName: body.event,
          payload: body.payload || {},
          handlers: {
            notify: async (params, payload) => pushNotification(store, { category: 'automation', severity: 'info', title: params.title || 'Automation Event', message: JSON.stringify(payload) }),
          },
        });
        store.automationRuns.unshift(...results.map((r) => ({ ...r, executed_at: new Date().toISOString() })));
        return sendJson(res, 200, { results });
      }

      // --- WEBHOOKS & NOTIFICATIONS ---
      if (p === '/api/v1/webhooks' && m === 'GET') {
        const user = requireAuth(req, res);
        if (!user) return;
        return sendJson(res, 200, { webhooks: [...store.webhooks.values()].filter((w) => w.user_id === user.id) });
      }
      if (p === '/api/v1/webhooks' && m === 'POST') {
        const user = requireAuth(req, res);
        if (!user) return;
        const { body } = await readJson(req);
        const wh = { id: store.nextId(), user_id: user.id, name: body.name, url: body.url, events: body.events || [], is_active: true, created_at: new Date().toISOString() };
        store.webhooks.set(wh.id, wh);
        return sendJson(res, 201, { webhook: wh });
      }
      if (p === '/api/v1/notifications' && m === 'GET') {
        const user = requireAuth(req, res);
        if (!user) return;
        const list = store.notifications.filter((n) => !n.user_id || n.user_id === user.id || hasPermission(user.role, 'audit.read'));
        return sendJson(res, 200, { notifications: list });
      }

      // --- ADMIN CONTROL CENTER ---
      if (p === '/api/v1/admin/stats' && m === 'GET') {
        if (!requirePerm(req, res, 'audit.read')) return;
        return sendJson(res, 200, {
          total_users: store.users.size,
          total_nodes: store.nodes.size,
          online_nodes: [...store.nodes.values()].filter((n) => n.status === 'online').length,
          total_servers: store.servers.size,
          running_servers: [...store.servers.values()].filter((s) => s.status === 'running').length,
          total_templates: store.templates.length,
          audit_log_count: store.auditLogs.length,
          maintenance_mode: Boolean(store.settings.get('platform.maintenance_mode')),
        });
      }
      if (p === '/api/v1/admin/audit-logs' && m === 'GET') {
        if (!requirePerm(req, res, 'audit.read')) return;
        return sendJson(res, 200, { audit_logs: store.auditLogs.slice(0, 200) });
      }
      if (p === '/api/v1/admin/settings' && m === 'GET') {
        if (!requirePerm(req, res, 'audit.read')) return;
        return sendJson(res, 200, { settings: Object.fromEntries(store.settings.entries()) });
      }
      if (p === '/api/v1/admin/settings' && m === 'PATCH') {
        const admin = requirePerm(req, res, 'settings.write');
        if (!admin) return;
        const { body } = await readJson(req);
        for (const [k, v] of Object.entries(body || {})) store.settings.set(k, v);
        recordAudit(store, { actor: admin, action: 'settings.updated', resource_type: 'settings', details: body });
        return sendJson(res, 200, { settings: Object.fromEntries(store.settings.entries()) });
      }
      if (p === '/api/v1/admin/announcements' && m === 'GET') {
        return sendJson(res, 200, { announcements: store.announcements });
      }
      if (p === '/api/v1/admin/announcements' && m === 'POST') {
        const admin = requirePerm(req, res, 'announcements.write');
        if (!admin) return;
        const { body } = await readJson(req);
        const a = { id: store.nextId(), title: body.title, body: body.body, severity: body.severity || 'info', is_active: true, created_at: new Date().toISOString() };
        store.announcements.unshift(a);
        return sendJson(res, 201, { announcement: a });
      }

      return sendJson(res, 404, { error: 'Route not found', path: p });
    } catch (err) {
      if (err.code === 'STORAGE_QUOTA_EXCEEDED') return sendJson(res, 413, { error: err.message });
      if (/Path traversal/.test(err.message)) return sendJson(res, 400, { error: err.message });
      return sendJson(res, 500, { error: err.message });
    }
  });
}

async function start() {
  // The current route layer stores application entities in JavaScript Maps.
  // A successful PostgreSQL connection is only a connectivity check; it does
  // not make those Maps durable. Refuse production mode until a real
  // PostgreSQL-backed repository adapter replaces the in-memory store.
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'Production startup blocked: API application state is still memory-only. ' +
      'PostgreSQL connectivity alone does not provide persistence. Use NODE_ENV=development ' +
      'for local evaluation only; do not expose this build to customers.'
    );
  }

  const store = createMemoryStore();
  let db = null;
  if (process.env.DATABASE_URL) {
    try {
      const { Pool } = require('pg');
      db = new Pool({ connectionString: process.env.DATABASE_URL });
      await db.query('SELECT 1');
      console.log('[zy4-api] PostgreSQL connectivity check passed (application state remains memory-only).');
    } catch (err) {
      console.error(`[zy4-api] PostgreSQL connectivity check failed: ${err.message}`);
      db = null;
    }
  }
  const server = createHttpServer({ store, db });
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[zy4-api] ZY4 Nexus API v1.1.0 listening on :${PORT} (storage: ${store.driver})`);
  });
}

if (require.main === module) {
  start();
}

module.exports = { createHttpServer, createMemoryStore, calculateHourlyCharge, shouldSuspendOverdueInvoice };
