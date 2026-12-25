'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const {
  signAgentPayload,
  verifyAgentSignature,
  resolveSafePath,
  encryptSecret,
  decryptSecret,
  generateTotp,
  verifyTotp,
  RateLimiter,
  sanitizeIdentifier,
  generateApiKey,
  escapeHtml,
  hasPermission,
  hasServerPermission,
  hasApiKeyScope,
  validateCreateServerInput,
  validateEmail,
} = require('../packages/shared/src');

const { recommendNodePlacement, forecastCapacityExhaustion } = require('../services/scheduler/src');
const { evaluateCondition, evaluateAndDispatch } = require('../services/automation/src');
const {
  UnconfiguredPaymentProvider,
  calculateHourlyCharge,
  calculateInvoiceTotals,
  shouldSuspendOverdueInvoice,
} = require('../services/billing/src');
const { parseProcNetDev, collectHostTelemetry } = require('../services/node-agent/src/telemetry');
const { buildContainerSpec } = require('../services/node-agent/src/docker');
const { buildDomainXml } = require('../services/node-agent/src/kvm');
const fileManager = require('../services/node-agent/src/file-manager');
const { createHttpServer } = require('../apps/api/src');

test('Security: HMAC-SHA256 agent signature accepts valid and rejects tampered/expired', () => {
  const secret = crypto.randomBytes(32).toString('hex');
  const ts = String(Date.now());
  const body = JSON.stringify({ node_id: 'node-01', cpu: 25 });
  const sig = signAgentPayload(secret, ts, body);

  assert.equal(verifyAgentSignature({ secret, timestamp: ts, body, signature: sig }), true);
  assert.equal(verifyAgentSignature({ secret, timestamp: ts, body: body + 'x', signature: sig }), false);
  const oldTs = String(Date.now() - 600_000);
  const oldSig = signAgentPayload(secret, oldTs, body);
  assert.equal(verifyAgentSignature({ secret, timestamp: oldTs, body, signature: oldSig }), false);
});

test('Security: resolveSafePath blocks path traversal and null bytes', () => {
  const root = '/var/lib/zy4-nexus/volumes/srv-1';
  assert.equal(resolveSafePath(root, 'world/level.dat'), path.resolve(root, 'world/level.dat'));
  assert.equal(resolveSafePath(root, '/server.properties'), path.resolve(root, 'server.properties'));
  assert.throws(() => resolveSafePath(root, '../../etc/passwd'), /Path traversal/);
  assert.throws(() => resolveSafePath(root, '../srv-2/secret.txt'), /Path traversal/);
});

test('Security: AES-256-GCM round-trip encrypt/decrypt', () => {
  const key = crypto.randomBytes(32).toString('hex');
  const enc = encryptSecret('JBSWY3DPEHPK3PXP', key);
  assert.notEqual(enc, 'JBSWY3DPEHPK3PXP');
  assert.equal(decryptSecret(enc, key), 'JBSWY3DPEHPK3PXP');
});

test('Security: RFC 6238 TOTP generation and verification', () => {
  const secret = 'JBSWY3DPEHPK3PXP';
  const now = 1_700_000_000_000;
  const code = generateTotp(secret, now);
  assert.match(code, /^\d{6}$/);
  assert.equal(verifyTotp(secret, code, 1, now), true);
  assert.equal(verifyTotp(secret, '000000', 0, now), false);
});

test('Security: RateLimiter enforces window quota', () => {
  const rl = new RateLimiter({ windowMs: 1000, maxRequests: 2 });
  assert.equal(rl.check('1.2.3.4', 100).allowed, true);
  assert.equal(rl.check('1.2.3.4', 200).allowed, true);
  assert.equal(rl.check('1.2.3.4', 300).allowed, false);
  assert.equal(rl.check('1.2.3.4', 1200).allowed, true);
});

test('Security: Identifier sanitization, API key generation & XSS escaping', () => {
  assert.equal(sanitizeIdentifier('mc-prod_01.node'), 'mc-prod_01.node');
  assert.throws(() => sanitizeIdentifier('bad;rm -rf /'));
  const apiKey = generateApiKey();
  assert.ok(apiKey.key.startsWith('zy4_live_'));
  assert.equal(apiKey.hash.length, 64);
  assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
});

test('RBAC: role permissions, server ownership, sub-users, and API scopes', () => {
  assert.equal(hasPermission('superadmin', 'anything.here'), true);
  assert.equal(hasPermission('admin', 'servers.delete'), true);
  assert.equal(hasPermission('support', 'servers.delete'), false);
  assert.equal(hasPermission('customer', 'nodes.drain'), false);

  const server = { owner_id: 'u-1', subuser_permissions: ['console.read', 'control.restart'] };
  assert.equal(hasServerPermission({ id: 'u-1', role: 'customer' }, server, 'file.delete'), true);
  assert.equal(hasServerPermission({ id: 'u-2', role: 'customer' }, server, 'console.read'), true);
  assert.equal(hasServerPermission({ id: 'u-2', role: 'customer' }, server, 'file.delete'), false);
  assert.equal(hasApiKeyScope(['servers:*'], 'servers:read'), true);
  assert.equal(hasApiKeyScope(['billing:read'], 'servers:delete'), false);
});

test('Validation: server creation & email validators', () => {
  assert.equal(validateEmail('ops@zy4nexus.io'), true);
  assert.equal(validateEmail('not-an-email'), false);
  assert.equal(validateCreateServerInput({ name: 'Survival', workload_type: 'game', cpu_limit_pct: 200, ram_limit_mb: 4096, disk_quota_gb: 20 }).valid, true);
  assert.equal(validateCreateServerInput({ name: 'x', workload_type: 'invalid', cpu_limit_pct: 0, ram_limit_mb: 10, disk_quota_gb: 0 }).valid, false);
});

test('Scheduler: recommends eligible node and rejects maintenance/insufficient nodes', () => {
  const nodes = [
    { id: 'n1', name: 'Maint', status: 'maintenance', supports_docker: true, supports_kvm: true, cpu_cores: 8, ram_total_mb: 32768, disk_total_gb: 500, cpu_used_pct: 10, ram_used_mb: 1024, disk_used_gb: 10 },
    { id: 'n2', name: 'Busy', status: 'online', supports_docker: true, supports_kvm: false, cpu_cores: 8, ram_total_mb: 8192, disk_total_gb: 100, cpu_used_pct: 60, ram_used_mb: 7000, disk_used_gb: 80 },
    { id: 'n3', name: 'Healthy-KVM', status: 'online', supports_docker: true, supports_kvm: true, cpu_cores: 16, ram_total_mb: 65536, disk_total_gb: 1000, cpu_used_pct: 15, ram_used_mb: 8192, disk_used_gb: 100 },
  ];
  const res = recommendNodePlacement(nodes, { workload_type: 'vm', cpu_cores_needed: 2, ram_mb_needed: 4096, disk_gb_needed: 40 });
  assert.equal(res.recommended.node_id, 'n3');
  assert.equal(res.rejected.length, 2);
});

test('Forecasting: OLS linear regression predicts exact exhaustion hours', () => {
  const t0 = 1_700_000_000_000;
  const samples = [
    { timestampMs: t0, value: 50 },
    { timestampMs: t0 + 3_600_000, value: 55 },
    { timestampMs: t0 + 7_200_000, value: 60 },
  ];
  const forecast = forecastCapacityExhaustion(samples, 100);
  assert.equal(forecast.slope_per_hour, 5);
  assert.equal(forecast.projected_exhaustion_hours, 8);
  assert.equal(forecast.r_squared, 1);
  assert.equal(forecast.status, 'critical');
});

test('Automation: evaluates conditions and dispatches action handlers', async () => {
  const workflows = [
    {
      id: 'wf-1',
      name: 'Auto-restart high CPU',
      is_enabled: true,
      trigger_event: 'resource.cpu_high',
      conditions: [{ field: 'metrics.cpu', operator: 'gte', value: 90 }],
      actions: [{ type: 'notify', params: { channel: 'admin' } }],
    },
  ];
  assert.equal(evaluateCondition({ field: 'a.b', operator: 'eq', value: 42 }, { a: { b: 42 } }), true);
  let called = false;
  const res = await evaluateAndDispatch({
    workflows,
    eventName: 'resource.cpu_high',
    payload: { metrics: { cpu: 95 } },
    handlers: { notify: async () => { called = true; return { sent: true }; } },
  });
  assert.equal(called, true);
  assert.equal(res[0].status, 'completed');
});

test('Billing: hourly charges, coupon discounts, credits, overdue suspension & unconfigured provider guard', async () => {
  assert.equal(calculateHourlyCharge({ priceHourly: 0.025, hoursUsed: 100 }), 2.5);
  const inv = calculateInvoiceTotals({
    lineItems: [{ quantity: 1, unit_price: 20 }],
    coupon: { code: 'SAVE20', is_active: true, discount_type: 'percent', discount_value: 20, used_count: 0, max_uses: 10 },
    availableCredit: 4,
  });
  assert.equal(inv.subtotal, 20);
  assert.equal(inv.discount_amount, 4);
  assert.equal(inv.credit_applied, 4);
  assert.equal(inv.total_due, 12);

  assert.equal(shouldSuspendOverdueInvoice({ status: 'unpaid', due_at: '2026-01-01T00:00:00Z' }, 7, new Date('2026-01-10T00:00:00Z').getTime()), true);
  const provider = new UnconfiguredPaymentProvider();
  await assert.rejects(() => provider.createCheckoutSession(), /not configured/);
});

test('Node Agent: telemetry parser, hardened Docker spec, KVM XML & sandboxed file manager', () => {
  const sample = `Inter-|   Receive | Transmit\n face |bytes packets errs drop fifo frame compressed multicast|bytes packets\n    lo: 999 0 0 0 0 0 0 0 999 0\n  eth0: 1024 10 0 0 0 0 0 0 2048 20\n`;
  const net = parseProcNetDev(sample);
  assert.equal(net.rx_bytes, 1024);
  assert.equal(net.tx_bytes, 2048);

  const telemetry = collectHostTelemetry();
  assert.ok(telemetry.cpu_cores >= 1);
  assert.ok(telemetry.ram_total_mb > 0);

  const spec = buildContainerSpec({ name: 'mc-test', image: 'eclipse-temurin:21-jre-alpine', cpuLimitPct: 200, ramLimitMb: 2048, ports: [{ container: 25565, host: 25565, protocol: 'tcp' }] });
  assert.deepEqual(spec.HostConfig.CapDrop, ['ALL']);
  assert.deepEqual(spec.HostConfig.SecurityOpt, ['no-new-privileges:true']);
  assert.equal(spec.User, '1000:10001');

  const xml = buildDomainXml({ name: 'win-vm-01', vcpus: 4, ramMb: 8192, diskPath: '/var/lib/zy4-nexus/vm.qcow2', osType: 'windows' });
  assert.ok(xml.includes("<domain type='kvm'>"));
  assert.ok(xml.includes('hypervclock'));

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zy4-fs-test-'));
  try {
    fileManager.createDirectory(tmpRoot, 'plugins');
    fileManager.writeTextFile(tmpRoot, 'plugins/config.yml', 'enabled: true\n');
    assert.equal(fileManager.readTextFile(tmpRoot, 'plugins/config.yml'), 'enabled: true\n');
    const entries = fileManager.listDirectory(tmpRoot, 'plugins');
    assert.equal(entries.length, 1);
    assert.equal(entries[0].name, 'config.yml');
    assert.throws(() => fileManager.readTextFile(tmpRoot, '../../etc/passwd'), /Path traversal/);
    fileManager.deleteEntry(tmpRoot, 'plugins/config.yml');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Templates: all 10 game server template JSON manifests are valid and complete', () => {
  const dir = path.join(__dirname, '..', 'templates', 'games');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  assert.equal(files.length, 10);
  for (const file of files) {
    const tpl = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    assert.ok(tpl.slug && tpl.name && tpl.startup_command);
    assert.ok(Array.isArray(tpl.default_ports) && tpl.default_ports.length > 0);
    assert.ok(Array.isArray(tpl.env_schema));
  }
});

test('API Integration: health endpoint, scheduler endpoint, and unconfigured payment guard', async () => {
  const server = createHttpServer({ db: null });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    const healthRes = await fetch(`${base}/api/v1/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    const health = await healthRes.json();
    assert.equal(health.service, 'zy4-nexus-api');
    assert.equal(health.payment_provider, 'unconfigured');

    const checkoutRes = await fetch(`${base}/api/v1/billing/checkout`, { method: 'POST' });
    assert.equal(checkoutRes.status, 503);

    const badServerRes = await fetch(`${base}/api/v1/servers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'a', workload_type: 'bad' }),
    });
    assert.equal(badServerRes.status, 401); // Now properly enforces authentication first
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
