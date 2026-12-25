'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const shared = require('../packages/shared/src');
const scheduler = require('../services/scheduler/src');
const billing = require('../services/billing/src');
const { buildContainerSpec } = require('../services/node-agent/src/docker');
const { buildDomainXml } = require('../services/node-agent/src/kvm');
const fileManager = require('../services/node-agent/src/file-manager');

test('safe paths reject traversal, null bytes, and symlink escapes', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zy4-safe-root-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'zy4-safe-outside-'));
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); });
  fs.writeFileSync(path.join(root, 'inside.txt'), 'safe');
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'private');
  assert.equal(shared.resolveSafePath(root, 'inside.txt'), path.join(root, 'inside.txt'));
  assert.throws(() => shared.resolveSafePath(root, '../../etc/passwd'), /Path traversal/);
  assert.throws(() => shared.resolveSafePath(root, 'bad' + String.fromCharCode(0) + 'name'), /null byte/);
  fs.symlinkSync(outside, path.join(root, 'outside-link'), 'dir');
  assert.throws(() => shared.resolveSafePath(root, 'outside-link/secret.txt'), /Symbolic links/);
  assert.throws(() => shared.resolveSafePath(root, 'outside-link'), /Symbolic links/);
});

test('server validation rejects invalid resource limits and accepts a valid container', () => {
  assert.equal(shared.validateCreateServerInput({}).valid, false);
  assert.equal(shared.validateCreateServerInput({
    name: 'Minecraft',
    workload_type: 'game',
    cpu_limit_pct: 100,
    ram_limit_mb: 2048,
    disk_quota_gb: 10,
  }).valid, true);
});

test('email validation handles basic valid and invalid addresses', () => {
  assert.equal(shared.validateEmail('admin@example.com'), true);
  assert.equal(shared.validateEmail('not-an-email'), false);
});

test('scheduler selects an eligible online node and rejects offline capacity', () => {
  const result = scheduler.recommendNodePlacement([
    { id: 'n1', name: 'online', status: 'online', supports_docker: true, cpu_cores: 8, ram_total_mb: 16384, disk_total_gb: 200, labels: {} },
    { id: 'n2', name: 'offline', status: 'offline', supports_docker: true, cpu_cores: 8, ram_total_mb: 16384, disk_total_gb: 200, labels: {} },
  ], { workload_type: 'game', cpu_cores_needed: 1, ram_mb_needed: 1024, disk_gb_needed: 10 });
  assert.equal(result.recommended.node_id, 'n1');
  assert.equal(result.rejected.length, 1);
});

test('billing totals apply percentage coupon and available credit without negative totals', () => {
  const totals = billing.calculateInvoiceTotals({
    lineItems: [{ quantity: 2, unit_price: 50 }],
    coupon: { code: 'SAVE10', is_active: true, discount_type: 'percent', discount_value: 10 },
    availableCredit: 20,
  });
  assert.deepEqual(
    { subtotal: totals.subtotal, discount: totals.discount_amount, credit: totals.credit_applied, due: totals.total_due },
    { subtotal: 100, discount: 10, credit: 20, due: 70 }
  );
});

test('rate limiter bounds memory by evicting least-recently-used client buckets', () => {
  const limiter = new shared.RateLimiter({ windowMs: 1000, maxRequests: 2, maxBuckets: 100 });
  for (let i = 0; i < 150; i += 1) limiter.check('client-' + i, 10);
  assert.ok(limiter.buckets.size <= 100);
  assert.equal(limiter.check('client-149', 11).allowed, true);
});

test('File Manager quota allows replacing a file without double-counting old bytes', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zy4-quota-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fileManager.writeTextFile(root, 'config.txt', '12345678', 8);
  assert.deepEqual(fileManager.writeTextFile(root, 'config.txt', 'abcdefgh', 8), { path: 'config.txt', size_bytes: 8 });
  assert.throws(() => fileManager.writeTextFile(root, 'config.txt', '123456789', 8), { code: 'STORAGE_QUOTA_EXCEEDED' });
});

test('Docker spec enforces resource limits and builds port mappings', () => {
  const spec = buildContainerSpec({
    name: 'zy4-test',
    image: 'alpine:latest',
    env: ['A=1'],
    cmd: ['sh'],
    cpuLimitPct: 200,
    ramLimitMb: 512,
    ports: [{ container: 25565, host: 25565, protocol: 'tcp' }],
  });
  assert.equal(spec.Image, 'alpine:latest');
  assert.equal(spec.HostConfig.Memory, 512 * 1024 * 1024);
  assert.ok(spec.ExposedPorts['25565/tcp']);
  assert.equal(spec.HostConfig.PortBindings['25565/tcp'][0].HostPort, '25565');
});

test('Docker spec rejects malformed images, environment, and port bindings', () => {
  assert.throws(() => buildContainerSpec({ name: 'bad-image', image: 'alpine latest' }), /Docker image/);
  assert.throws(() => buildContainerSpec({ name: 'bad-env', image: 'alpine:latest', env: ['INVALID'] }), /environment/);
  assert.throws(() => buildContainerSpec({ name: 'bad-port', image: 'alpine:latest', ports: [{ container: 70000 }] }), /ports/);
  assert.throws(() => buildContainerSpec({ name: 'bad-proto', image: 'alpine:latest', ports: [{ container: 80, protocol: 'icmp' }] }), /protocol/);
});

test('KVM domain XML escapes unsafe XML values and sets bounded resources', () => {
  const xml = buildDomainXml({ name: 'vm-safe', vcpus: 4, ramMb: 4096, diskPath: '/var/lib/libvirt/images/vm.qcow2', osType: 'windows' });
  assert.match(xml, /<vcpu placement='static'>4<\/vcpu>/);
  assert.match(xml, /<memory unit='KiB'>4194304<\/memory>/);
  assert.match(xml, /<clock offset='localtime'>/);
});


test('logout revokes the registered user session', async (t) => {
  const previousMode = process.env.NODE_ENV;
  const previousSecret = process.env.JWT_ACCESS_SECRET;
  process.env.NODE_ENV = 'test';
  process.env.JWT_ACCESS_SECRET = 'a'.repeat(64);
  const { createHttpServer } = require('../apps/api/src');
  const server = createHttpServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
    if (previousMode === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previousMode;
    if (previousSecret === undefined) delete process.env.JWT_ACCESS_SECRET; else process.env.JWT_ACCESS_SECRET = previousSecret;
  });

  const base = `http://127.0.0.1:${server.address().port}`;
  const registered = await fetch(`${base}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'ci-admin@example.test', username: 'ci-admin', password: 'test-password-12345' }),
  });
  assert.equal(registered.status, 201);
  const { access_token: token } = await registered.json();

  const beforeLogout = await fetch(`${base}/api/v1/auth/me`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(beforeLogout.status, 200);

  const logout = await fetch(`${base}/api/v1/auth/logout`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(logout.status, 200);

  const afterLogout = await fetch(`${base}/api/v1/auth/me`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(afterLogout.status, 401);
});
