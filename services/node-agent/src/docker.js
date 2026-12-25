'use strict';

const http = require('node:http');
const net = require('node:net');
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
  if (typeof image !== 'string' || image.length > 255 || !/^[a-zA-Z0-9][a-zA-Z0-9._/:@-]*$/.test(image)) throw new Error('Invalid Docker image reference');
  if (!Array.isArray(env) || env.length > 256 || env.some((item) => typeof item !== 'string' || item.length > 8192 || !/^[A-Za-z_][A-Za-z0-9_]*=/.test(item) || item.includes(String.fromCharCode(0)))) throw new Error('Invalid container environment variables');
  if (!Array.isArray(cmd) || cmd.length > 256 || cmd.some((item) => typeof item !== 'string' || item.includes(String.fromCharCode(0)))) throw new Error('Invalid container command');
  const cpu = Number(cpuLimitPct);
  const ram = Number(ramLimitMb);
  if (!Number.isInteger(cpu) || cpu < 10 || cpu > 12800) throw new Error('CPU limit must be between 10 and 12800 percent');
  if (!Number.isInteger(ram) || ram < 128 || ram > 1048576) throw new Error('RAM limit must be between 128 and 1048576 MiB');
  if (!Array.isArray(ports) || ports.length > 128) throw new Error('Invalid container port mappings');
  const exposedPorts = {};
  const portBindings = {};
  for (const p of ports) {
    const containerPort = Number(p.container);
    const hostPort = Number(p.host ?? p.container);
    if (!Number.isInteger(containerPort) || containerPort < 1 || containerPort > 65535 || !Number.isInteger(hostPort) || hostPort < 1 || hostPort > 65535) throw new Error('Container and host ports must be integers between 1 and 65535');
    const proto = (p.protocol || 'tcp').toLowerCase();
    if (proto !== 'tcp' && proto !== 'udp') throw new Error('Port protocol must be tcp or udp');
    const hostIp = p.host_ip || '0.0.0.0';
    if (net.isIP(hostIp) === 0) throw new Error('Port host_ip must be a valid IP address');
    const key = `${containerPort}/${proto}`;
    if (exposedPorts[key]) throw new Error(`Duplicate container port mapping: ${key}`);
    exposedPorts[key] = {};
    portBindings[key] = [{ HostIp: hostIp, HostPort: String(hostPort) }];
  }
  return {
    name: safeName, Image: image, Env: env, Cmd: cmd, Tty: true, OpenStdin: true, ExposedPorts: exposedPorts,
    User: '1000:10001',
    HostConfig: {
      Memory: ram * 1024 * 1024,
      NanoCpus: Math.floor((cpu / 100) * 1e9),
      PidsLimit: 512, SecurityOpt: ['no-new-privileges:true'], CapDrop: ['ALL'], ReadonlyRootfs: false,
      Binds: volumeHostPath ? [`${volumeHostPath}:${containerMountPath}:rw`] : [],
      PortBindings: portBindings, RestartPolicy: { Name: 'on-failure', MaximumRetryCount: 3 },
    },
  };
}

module.exports = { DockerClient, buildContainerSpec };
