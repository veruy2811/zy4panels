'use strict';

const fs = require('node:fs');
const os = require('node:os');

function parseProcNetDev(content) {
  let rxBytes = 0;
  let txBytes = 0;
  const lines = String(content || '').split('\n').slice(2);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('lo:')) continue;
    const parts = trimmed.split(':');
    if (parts.length < 2) continue;
    const cols = parts[1].trim().split(/\s+/);
    if (cols.length >= 9) {
      rxBytes += Number(cols[0]) || 0;
      txBytes += Number(cols[8]) || 0;
    }
  }
  return { rx_bytes: rxBytes, tx_bytes: txBytes };
}

function collectHostTelemetry() {
  const cpus = os.cpus();
  const totalMemBytes = os.totalmem();
  const freeMemBytes = os.freemem();
  const usedMemBytes = Math.max(0, totalMemBytes - freeMemBytes);
  const loadAvg = os.loadavg();

  let net = { rx_bytes: 0, tx_bytes: 0 };
  if (fs.existsSync('/proc/net/dev')) {
    net = parseProcNetDev(fs.readFileSync('/proc/net/dev', 'utf8'));
  }

  let cpuUsedPct = 0;
  if (cpus.length > 0) {
    let idle = 0;
    let total = 0;
    for (const c of cpus) {
      for (const t of Object.values(c.times)) total += t;
      idle += c.times.idle;
    }
    cpuUsedPct = total > 0 ? Number((((total - idle) / total) * 100).toFixed(2)) : 0;
  }

  return {
    hostname: os.hostname(),
    platform: os.platform(),
    arch: os.arch(),
    uptime_seconds: Math.floor(os.uptime()),
    cpu_cores: cpus.length,
    cpu_used_pct: cpuUsedPct,
    load_avg_1m: Number((loadAvg[0] || 0).toFixed(2)),
    ram_total_mb: Math.floor(totalMemBytes / (1024 * 1024)),
    ram_used_mb: Math.floor(usedMemBytes / (1024 * 1024)),
    net_rx_bytes: net.rx_bytes,
    net_tx_bytes: net.tx_bytes,
    timestamp: new Date().toISOString(),
  };
}

module.exports = { parseProcNetDev, collectHostTelemetry };
