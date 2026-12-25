'use strict';

const http = require('node:http');
const { sanitizeIdentifier } = require('../../../packages/shared/src/security');

/**
 * Dependency-free Docker Engine API client over Unix socket.
 */
class DockerClient {
  constructor(socketPath = process.env.DOCKER_SOCKET_PATH || '/var/run/docker.sock') {
    this.socketPath = socketPath;
  }

  request(method, path, body = null) {
    return new Promise((resolve, reject) => {
      const payload = body ? JSON.stringify(body) : null;
      const req = http.request(
        {
          socketPath: this.socketPath,
          path,
          method,
          headers: payload
            ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
            : {},
        },
        (res) => {
          let data = '';
          res.on('data', (chunk) => { data += chunk; });
          res.on('end', () => {
            if (res.statusCode >= 400) {
              return reject(new Error(`Docker API ${res.statusCode}: ${data.slice(0, 300)}`));
            }
            if (!data) return resolve(null);
            try { resolve(JSON.parse(data)); } catch { resolve(data); }
          });
        }
      );
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  }

  ping() { return this.request('GET', '/_ping'); }
  listContainers(all = true) { return this.request('GET', `/containers/json?all=${all ? '1' : '0'}`); }
  createContainer(spec) { return this.request('POST', `/containers/create?name=${encodeURIComponent(spec.name)}`, spec); }
  removeContainer(id, force = true) { return this.request('DELETE', `/containers/${sanitizeIdentifier(id, 128)}?force=${force ? '1' : '0'}&v=0`); }
  startContainer(id) { return this.request('POST', `/containers/${sanitizeIdentifier(id, 128)}/start`); }
  stopContainer(id, timeoutSec = 10) { return this.request('POST', `/containers/${sanitizeIdentifier(id, 128)}/stop?t=${Number(timeoutSec)}`); }
  restartContainer(id, timeoutSec = 10) { return this.request('POST', `/containers/${sanitizeIdentifier(id, 128)}/restart?t=${Number(timeoutSec)}`); }
  killContainer(id) { return this.request('POST', `/containers/${sanitizeIdentifier(id, 128)}/kill`); }
  inspectContainer(id) { return this.request('GET', `/containers/${sanitizeIdentifier(id, 128)}/json`); }
  getContainerStats(id) { return this.request('GET', `/containers/${sanitizeIdentifier(id, 128)}/stats?stream=false`); }
  getContainerLogs(id, tail = 200) { return this.request('GET', `/containers/${sanitizeIdentifier(id, 128)}/logs?stdout=1&stderr=1&tail=${Number(tail)}`); }
  listImages() { return this.request('GET', '/images/json'); }
  pullImage(fromImage) { return this.request('POST', `/images/create?fromImage=${encodeURIComponent(fromImage)}`); }
  removeImage(id) { return this.request('DELETE', `/images/${encodeURIComponent(id)}`); }
  listVolumes() { return this.request('GET', '/volumes'); }
  createVolume(name) { return this.request('POST', '/volumes/create', { Name: sanitizeIdentifier(name, 128) }); }
  removeVolume(name) { return this.request('DELETE', `/volumes/${sanitizeIdentifier(name, 128)}`); }
  listNetworks() { return this.request('GET', '/networks'); }
  createNetwork(name, driver = 'bridge') { return this.request('POST', '/networks/create', { Name: sanitizeIdentifier(name, 128), Driver: driver }); }
  removeNetwork(name) { return this.request('DELETE', `/networks/${sanitizeIdentifier(name, 128)}`); }
}

function buildContainerSpec({ name, image, env = [], cmd = [], cpuLimitPct = 100, ramLimitMb = 1024, ports = [], volumeHostPath, containerMountPath = '/home/container' }) {
  const safeName = sanitizeIdentifier(name, 128);
  const exposedPorts = {};
  const portBindings = {};
  for (const p of ports) {
    const proto = (p.protocol || 'tcp').toLowerCase() === 'udp' ? 'udp' : 'tcp';
    const key = `${Number(p.container)}/${proto}`;
    exposedPorts[key] = {};
    portBindings[key] = [{ HostIp: p.host_ip || '0.0.0.0', HostPort: String(Number(p.host || p.container)) }];
  }

  return {
    name: safeName,
    Image: image,
    Env: env,
    Cmd: cmd,
    Tty: true,
    OpenStdin: true,
    ExposedPorts: exposedPorts,
    User: '1000:10001',
    HostConfig: {
      Memory: Math.max(128, Number(ramLimitMb)) * 1024 * 1024,
      NanoCpus: Math.floor((Math.max(10, Number(cpuLimitPct)) / 100) * 1e9),
      PidsLimit: 512,
      SecurityOpt: ['no-new-privileges:true'],
      CapDrop: ['ALL'],
      ReadonlyRootfs: false,
      Binds: volumeHostPath ? [`${volumeHostPath}:${containerMountPath}:rw`] : [],
      PortBindings: portBindings,
      RestartPolicy: { Name: 'on-failure', MaximumRetryCount: 3 },
    },
  };
}

module.exports = { DockerClient, buildContainerSpec };
