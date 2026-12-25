'use strict';

const test = require('node:test');
const http = require('node:http');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHttpServer, createMemoryStore } = require('../apps/api/src');
const { generateTotp, signAgentPayload, verifyAgentSignature } = require('../packages/shared/src');

test('End-to-End API Integration: Auth, 2FA, RBAC, Nodes, Servers, Full File Manager, Backups, Automation, Billing, Admin', async () => {
  process.env.AGENT_HMAC_SECRET = '0123456789abcdef0123456789abcdef';
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'zy4-e2e-'));
  const agentServer = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const valid = verifyAgentSignature({
      secret: process.env.AGENT_HMAC_SECRET,
      timestamp: req.headers['x-zy4-timestamp'],
      body: raw,
      signature: req.headers['x-zy4-signature'],
    });
    if (!valid) {
      res.writeHead(401, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'bad signature' }));
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    if (req.url === '/v1/docker/containers') return res.end(JSON.stringify({ Id: 'container-ci-123', started: true }));
    if (req.url.startsWith('/v1/docker/logs/')) return res.end(JSON.stringify({ logs: 'mock container output\\n' }));
    return res.end(JSON.stringify({ ok: true }));
  });
  await new Promise((resolve) => agentServer.listen(0, '127.0.0.1', resolve));
  const agentUrl = `http://127.0.0.1:${agentServer.address().port}`;
  const store = createMemoryStore();
  const server = createHttpServer({ store, dataRoot: tmpData });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}/api/v1`;

  async function api(route, method = 'GET', body = null, token = null) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${base}${route}`, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  }

  try {
    // 1. Health check reports honest driver & unconfigured payment provider
    const h = await api('/health');
    assert.equal(h.status, 200);
    assert.equal(h.json.storage_driver, 'memory-dev');
    assert.equal(h.json.payment_provider, 'unconfigured');

    // 2. Register first user (superadmin) and second user (customer)
    const rAdmin = await api('/auth/register', 'POST', { email: 'admin@zy4.test', username: 'admin', password: 'StrongPassword123!' });
    assert.equal(rAdmin.status, 201);
    assert.equal(rAdmin.json.user.role, 'superadmin');
    const adminToken = rAdmin.json.access_token;

    const rCust = await api('/auth/register', 'POST', { email: 'cust@zy4.test', username: 'customer1', password: 'StrongPassword123!' });
    assert.equal(rCust.status, 201);
    assert.equal(rCust.json.user.role, 'customer');
    const custToken = rCust.json.access_token;

    // 3. 2FA setup, enable, and login check
    const setup2fa = await api('/auth/2fa/setup', 'POST', {}, adminToken);
    assert.equal(setup2fa.status, 200);
    const code = generateTotp(setup2fa.json.secret);
    const enable2fa = await api('/auth/2fa/enable', 'POST', { totp_code: code }, adminToken);
    assert.equal(enable2fa.status, 200);
    assert.equal(enable2fa.json.totp_enabled, true);

    const badLogin = await api('/auth/login', 'POST', { email: 'admin@zy4.test', password: 'StrongPassword123!' });
    assert.equal(badLogin.status, 401);
    assert.equal(badLogin.json.requires_2fa, true);

    const goodLogin = await api('/auth/login', 'POST', { email: 'admin@zy4.test', password: 'StrongPassword123!', totp_code: generateTotp(setup2fa.json.secret) });
    assert.equal(goodLogin.status, 200);

    // 4. API key creation & authenticated usage
    const ak = await api('/api-keys', 'POST', { name: 'CI Key', scopes: ['*'] }, custToken);
    assert.equal(ak.status, 201);
    const me = await api('/auth/me', 'GET', null, ak.json.key);
    assert.equal(me.status, 200);
    assert.equal(me.json.user.email, 'cust@zy4.test');

    // 5. RBAC blocks customer from admin routes
    assert.equal((await api('/users', 'GET', null, custToken)).status, 403);
    assert.equal((await api('/nodes', 'POST', { name: 'n', fqdn: 'n.local' }, custToken)).status, 403);
    assert.equal((await api('/admin/stats', 'GET', null, custToken)).status, 403);

    // 6. Register node & send signed HMAC heartbeat
    const nodeRes = await api('/nodes', 'POST', { slug: 'node-sg-1', name: 'SG Primary', fqdn: 'sg1.zy4.test', agent_url: agentUrl, supports_kvm: true, cpu_cores: 16, ram_total_mb: 65536, disk_total_gb: 1000 }, adminToken);
    assert.equal(nodeRes.status, 201);
    const nodeId = nodeRes.json.node.id;

    const hbBody = JSON.stringify({ node_id: 'node-sg-1', version: '1.1.0', telemetry: { cpu_used_pct: 12.5, ram_used_mb: 4096, net_rx_bytes: 1000, net_tx_bytes: 2000 } });
    const ts = String(Date.now());
    const sig = signAgentPayload(process.env.AGENT_HMAC_SECRET, ts, hbBody);
    const hbRes = await fetch(`${base}/internal/agent/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-zy4-timestamp': ts, 'x-zy4-signature': sig },
      body: hbBody,
    });
    assert.equal(hbRes.status, 200);

    // 7. Game templates catalog returns all 10
    const tplRes = await api('/templates');
    assert.equal(tplRes.status, 200);
    assert.equal(tplRes.json.templates.length, 10);

    // 8. Create server via Smart Scheduler & test power lifecycle
    const srvRes = await api('/servers', 'POST', { name: 'MC Survival', workload_type: 'game', docker_image: 'alpine:latest', cpu_limit_pct: 200, ram_limit_mb: 4096, disk_quota_gb: 10 }, custToken);
    assert.equal(srvRes.status, 201);
    assert.equal(srvRes.json.server.node_id, nodeId);
    const sid = srvRes.json.server.id;

    assert.equal((await api(`/servers/${sid}/power`, 'POST', { action: 'start' }, custToken)).json.server.status, 'running');
    assert.equal((await api(`/servers/${sid}/power`, 'POST', { action: 'stop' }, custToken)).json.server.status, 'stopped');
    assert.equal((await api(`/servers/${sid}/power`, 'POST', { action: 'restart' }, custToken)).json.server.status, 'running');
    assert.equal((await api(`/servers/${sid}/power`, 'POST', { action: 'force_stop' }, custToken)).json.server.status, 'stopped');
    const consoleOutput = await api(`/servers/${sid}/console`, 'POST', { tail: 50 }, custToken);
    assert.equal(consoleOutput.status, 200);
    assert.match(consoleOutput.json.logs, /mock container output/);
    assert.equal((await api(`/servers/${sid}/power`, 'POST', { action: 'suspend' }, adminToken)).status, 501);

    // 9. Full File Manager E2E over HTTP (real temp filesystem)
    assert.equal((await api(`/servers/${sid}/files/mkdir`, 'POST', { path: 'plugins' }, custToken)).status, 201);
    assert.equal((await api(`/servers/${sid}/files/write`, 'POST', { path: 'plugins/app.yml', content: 'port: 25565\n' }, custToken)).status, 200);
    assert.equal((await api(`/servers/${sid}/files/read`, 'POST', { path: 'plugins/app.yml' }, custToken)).json.content, 'port: 25565\n');
    assert.equal((await api(`/servers/${sid}/files/upload`, 'POST', { path: 'bin.dat', content_base64: Buffer.from('hello').toString('base64') }, custToken)).status, 201);
    assert.equal(Buffer.from((await api(`/servers/${sid}/files/download`, 'POST', { path: 'bin.dat' }, custToken)).json.content_base64, 'base64').toString(), 'hello');
    assert.equal((await api(`/servers/${sid}/files/copy`, 'POST', { from: 'plugins/app.yml', to: 'plugins/app-copy.yml' }, custToken)).status, 200);
    assert.equal((await api(`/servers/${sid}/files/move`, 'POST', { from: 'plugins/app-copy.yml', to: 'plugins/app-moved.yml' }, custToken)).status, 200);
    assert.equal((await api(`/servers/${sid}/files/chmod`, 'POST', { path: 'plugins/app-moved.yml', mode: '0644' }, custToken)).status, 200);
    assert.ok((await api(`/servers/${sid}/files/search`, 'POST', { query: 'moved' }, custToken)).json.results.length === 1);
    assert.equal((await api(`/servers/${sid}/files/archive`, 'POST', { archive_path: 'backup.tar.gz', sources: ['plugins'] }, custToken)).status, 201);
    assert.equal((await api(`/servers/${sid}/files/extract`, 'POST', { archive_path: 'backup.tar.gz', dest_dir: 'restored' }, custToken)).status, 200);
    assert.equal((await api(`/servers/${sid}/files/read`, 'POST', { path: 'restored/plugins/app.yml' }, custToken)).json.content, 'port: 25565\n');
    assert.equal((await api(`/servers/${sid}/files/read`, 'POST', { path: '../../etc/passwd' }, custToken)).status, 400);

    // 10. Backups, Snapshots, Automation, Storage, Billing, Webhooks, Admin Stats & Audit Logs
    assert.equal((await api(`/servers/${sid}/backups`, 'POST', { name: 'pre-update' }, custToken)).status, 201);
    assert.equal((await api(`/servers/${sid}/snapshots`, 'POST', { name: 'snap-1' }, custToken)).status, 201);
    assert.equal((await api('/storage', 'POST', { name: 'Local NVMe', driver: 'local', total_gb: 2000 }, adminToken)).status, 201);
    assert.equal((await api('/billing/checkout', 'POST', {}, custToken)).status, 503);
    assert.equal((await api('/automation/workflows', 'POST', { name: 'CPU Alert', trigger_event: 'cpu.high', conditions: [{ field: 'cpu', operator: 'gt', value: 80 }], actions: [{ type: 'notify', params: { title: 'High CPU' } }] }, adminToken)).status, 201);
    const trig = await api('/automation/trigger', 'POST', { event: 'cpu.high', payload: { cpu: 92 } }, adminToken);
    assert.equal(trig.json.results[0].status, 'completed');
    assert.ok((await api('/notifications', 'GET', null, adminToken)).json.notifications.length >= 1);
    assert.equal((await api('/webhooks', 'POST', { name: 'Discord', url: 'https://example.com/hook', events: ['server.created'] }, custToken)).status, 201);
    assert.equal((await api('/admin/stats', 'GET', null, adminToken)).json.total_servers, 1);
    assert.ok((await api('/admin/audit-logs', 'GET', null, adminToken)).json.audit_logs.length >= 4);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => agentServer.close(resolve));
    fs.rmSync(tmpData, { recursive: true, force: true });
  }
});
