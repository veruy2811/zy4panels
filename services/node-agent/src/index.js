'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { verifyAgentSignature, signAgentPayload, sanitizeIdentifier } = require('../../../packages/shared/src/security');
const { collectHostTelemetry } = require('./telemetry');
const { DockerClient, buildContainerSpec } = require('./docker');
const kvm = require('./kvm');
const fileManager = require('./file-manager');

const PORT = Number(process.env.AGENT_PORT || 8080);
const NODE_ID = process.env.AGENT_NODE_ID || 'node-primary-01';
const API_URL = process.env.AGENT_API_URL || 'http://localhost:4000';
const HMAC_SECRET = process.env.AGENT_HMAC_SECRET || '';
const DATA_ROOT = process.env.AGENT_DATA_ROOT || '/var/lib/zy4-nexus/volumes';
const AGENT_VERSION = '1.1.0';

const docker = new DockerClient();

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 35 * 1024 * 1024) { req.destroy(); reject(new Error('Body too large')); }
    });
    req.on('end', () => {
      if (!raw) return resolve({ raw: '', json: {} });
      try { resolve({ raw, json: JSON.parse(raw) }); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
}

function serverVolumeRoot(serverId) {
  const safeId = sanitizeIdentifier(serverId, 64);
  return `${DATA_ROOT}/${safeId}`;
}

function startAgentServer() {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${PORT}`);

    if (url.pathname === '/health' && req.method === 'GET') {
      try {
        await docker.ping();
        return sendJson(res, 200, { status: 'ok', docker: 'connected', node_id: NODE_ID, version: AGENT_VERSION });
      } catch (error) {
        return sendJson(res, 503, { status: 'degraded', docker: 'unavailable', node_id: NODE_ID, version: AGENT_VERSION, error: error.message });
      }
    }

    let body;
    try { body = await readJsonBody(req); } catch { return sendJson(res, 400, { error: 'Invalid JSON body' }); }

    const sig = req.headers['x-zy4-signature'];
    const ts = req.headers['x-zy4-timestamp'];
    if (!HMAC_SECRET || !verifyAgentSignature({ secret: HMAC_SECRET, timestamp: ts, body: body.raw, signature: sig })) {
      return sendJson(res, 401, { error: 'Unauthorized: invalid or expired agent signature' });
    }

    try {
      // Telemetry
      if (url.pathname === '/v1/telemetry' && req.method === 'GET') {
        return sendJson(res, 200, collectHostTelemetry());
      }

      // Docker Engine endpoints
      if (url.pathname === '/v1/docker/containers' && req.method === 'GET') {
        return sendJson(res, 200, { containers: await docker.listContainers(true) });
      }
      if (url.pathname === '/v1/docker/containers' && req.method === 'POST') {
        if (!body.json.image) return sendJson(res, 400, { error: 'Docker image is required' });
        if (body.json.volumeHostPath) {
          const volumeRoot = path.resolve(DATA_ROOT);
          const volumePath = path.resolve(String(body.json.volumeHostPath));
          if (!volumePath.startsWith(`${volumeRoot}${path.sep}`)) {
            return sendJson(res, 400, { error: 'Container volume path is outside the node data root' });
          }
          fs.mkdirSync(volumePath, { recursive: true });
          fs.chownSync(volumePath, 1000, 10001);
          fs.chmodSync(volumePath, 0o2770);
        }
        await docker.pullImage(body.json.image);
        const spec = buildContainerSpec(body.json);
        const created = await docker.createContainer(spec);
        await docker.startContainer(created.Id);
        return sendJson(res, 201, { ...created, started: true });
      }
      const logsMatch = url.pathname.match(/^\/v1\/docker\/logs\/([^/]+)$/);
      if (logsMatch && req.method === 'POST') {
        const id = decodeURIComponent(logsMatch[1]);
        const tail = Math.min(2000, Math.max(1, Number(body.json.tail || 200)));
        return sendJson(res, 200, { logs: await docker.getContainerLogs(id, tail) });
      }
      if (url.pathname === '/v1/docker/images' && req.method === 'GET') {
        return sendJson(res, 200, { images: await docker.listImages() });
      }
      if (url.pathname === '/v1/docker/volumes' && req.method === 'GET') {
        return sendJson(res, 200, await docker.listVolumes());
      }
      if (url.pathname === '/v1/docker/networks' && req.method === 'GET') {
        return sendJson(res, 200, { networks: await docker.listNetworks() });
      }
      if (url.pathname.startsWith('/v1/docker/power/') && req.method === 'POST') {
        const id = url.pathname.replace('/v1/docker/power/', '');
        const { action } = body.json;
        if (action === 'start') await docker.startContainer(id);
        else if (action === 'stop') await docker.stopContainer(id);
        else if (action === 'restart') await docker.restartContainer(id);
        else if (action === 'kill') await docker.killContainer(id);
        else if (action === 'remove') await docker.removeContainer(id);
        else return sendJson(res, 400, { error: 'Invalid power action' });
        return sendJson(res, 200, { ok: true, id, action });
      }

      // KVM / libvirt endpoints
      if (url.pathname === '/v1/kvm/domains' && req.method === 'GET') {
        return sendJson(res, 200, { domains: await kvm.listDomains() });
      }
      if (url.pathname === '/v1/kvm/domains' && req.method === 'POST') {
        return sendJson(res, 201, { result: await kvm.defineDomain(body.json) });
      }
      if (url.pathname === '/v1/kvm/power' && req.method === 'POST') {
        const { name, action } = body.json;
        if (action === 'start') await kvm.startDomain(name);
        else if (action === 'stop') await kvm.shutdownDomain(name);
        else if (action === 'force_stop') await kvm.destroyDomain(name);
        else if (action === 'reboot') await kvm.rebootDomain(name);
        else if (action === 'delete') await kvm.undefineDomain(name);
        else return sendJson(res, 400, { error: 'Invalid VM action' });
        return sendJson(res, 200, { ok: true, name, action });
      }
      if (url.pathname === '/v1/kvm/snapshots' && req.method === 'POST') {
        const { name, snapshot_name, action } = body.json;
        if (action === 'create') return sendJson(res, 201, { result: await kvm.createSnapshot(name, snapshot_name) });
        if (action === 'revert') return sendJson(res, 200, { result: await kvm.revertSnapshot(name, snapshot_name) });
        if (action === 'delete') return sendJson(res, 200, { result: await kvm.deleteSnapshot(name, snapshot_name) });
        return sendJson(res, 200, { snapshots: await kvm.listSnapshots(name) });
      }

      // Sandboxed File Manager endpoints
      if (url.pathname.startsWith('/v1/files/') && req.method === 'POST') {
        const op = url.pathname.replace('/v1/files/', '');
        const root = serverVolumeRoot(body.json.server_id);
        const quotaBytes = Number(body.json.quota_bytes || 0);
        if (op === 'list') return sendJson(res, 200, { entries: fileManager.listDirectory(root, body.json.path || '.') });
        if (op === 'read') return sendJson(res, 200, { content: fileManager.readTextFile(root, body.json.path) });
        if (op === 'write') return sendJson(res, 200, fileManager.writeTextFile(root, body.json.path, body.json.content, quotaBytes));
        if (op === 'upload') return sendJson(res, 201, fileManager.writeBase64Upload(root, body.json.path, body.json.content_base64, quotaBytes));
        if (op === 'download') return sendJson(res, 200, fileManager.readFileBase64(root, body.json.path));
        if (op === 'delete') return sendJson(res, 200, fileManager.deleteEntry(root, body.json.path));
        if (op === 'rename') return sendJson(res, 200, fileManager.renameEntry(root, body.json.from, body.json.to));
        if (op === 'move') return sendJson(res, 200, fileManager.moveEntry(root, body.json.from, body.json.to));
        if (op === 'copy') return sendJson(res, 200, fileManager.copyEntry(root, body.json.from, body.json.to, quotaBytes));
        if (op === 'mkdir') return sendJson(res, 201, fileManager.createDirectory(root, body.json.path));
        if (op === 'chmod') return sendJson(res, 200, fileManager.chmodEntry(root, body.json.path, body.json.mode));
        if (op === 'search') return sendJson(res, 200, { results: fileManager.searchEntries(root, body.json.query) });
        if (op === 'archive') return sendJson(res, 201, await fileManager.createTarArchive(root, body.json.archive_path, body.json.sources));
        if (op === 'extract') return sendJson(res, 200, await fileManager.extractTarArchive(root, body.json.archive_path, body.json.dest_dir || '.'));
      }

      return sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      return sendJson(res, err.code === 'STORAGE_QUOTA_EXCEEDED' ? 413 : 500, { error: err.message });
    }
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[zy4-agent] Node Agent v${AGENT_VERSION} (${NODE_ID}) listening on :${PORT}`);
  });

  const intervalMs = Number(process.env.AGENT_HEARTBEAT_INTERVAL_MS || 10_000);
  if (HMAC_SECRET) {
    setInterval(async () => {
      try {
        const payload = JSON.stringify({ node_id: NODE_ID, version: AGENT_VERSION, telemetry: collectHostTelemetry() });
        const ts = String(Date.now());
        const sig = signAgentPayload(HMAC_SECRET, ts, payload);
        await fetch(`${API_URL}/api/v1/internal/agent/heartbeat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-zy4-node-id': NODE_ID, 'x-zy4-timestamp': ts, 'x-zy4-signature': sig },
          body: payload,
        });
      } catch (err) {
        console.warn(`[zy4-agent] Heartbeat failed: ${err.message}`);
      }
    }, intervalMs).unref();
  }

  return server;
}

if (require.main === module) {
  startAgentServer();
}

module.exports = { startAgentServer };
