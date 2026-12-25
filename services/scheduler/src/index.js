'use strict';

/**
 * ZY4 Nexus — Smart Resource Scheduler & Linear-Regression Capacity Forecaster
 */

/**
 * Recommend optimal node placement based on real capacity, health, workload type, and strategy.
 * @param {Array<Object>} nodes
 * @param {Object} request - { workload_type, cpu_cores_needed, ram_mb_needed, disk_gb_needed, required_labels, strategy }
 */
function recommendNodePlacement(nodes, request) {
  const {
    workload_type = 'game',
    cpu_cores_needed = 1,
    ram_mb_needed = 1024,
    disk_gb_needed = 10,
    required_labels = {},
    strategy = 'balanced_spread',
  } = request;

  const rejected = [];
  const candidates = [];

  for (const node of nodes) {
    const reasons = [];
    if (node.status !== 'online') reasons.push(`status is ${node.status}`);
    if (workload_type === 'vm' && !node.supports_kvm) reasons.push('KVM/libvirt not enabled');
    if (workload_type !== 'vm' && !node.supports_docker) reasons.push('Docker Engine not enabled');

    const maxRam = Math.floor(node.ram_total_mb * (node.ram_overcommit || 1));
    const maxDisk = Math.floor(node.disk_total_gb * (node.disk_overcommit || 1));
    const availRam = maxRam - (node.ram_used_mb || 0);
    const availDisk = maxDisk - (node.disk_used_gb || 0);
    const availCpuCores = (node.cpu_cores || 1) * (1 - (node.cpu_used_pct || 0) / 100);

    if (availRam < ram_mb_needed) reasons.push(`insufficient RAM (${availRam}MB < ${ram_mb_needed}MB)`);
    if (availDisk < disk_gb_needed) reasons.push(`insufficient disk (${availDisk}GB < ${disk_gb_needed}GB)`);
    if (availCpuCores < Math.min(cpu_cores_needed, node.cpu_cores || 1) * 0.25) {
      reasons.push('CPU headroom below 25% threshold');
    }

    for (const [k, v] of Object.entries(required_labels)) {
      if (!node.labels || node.labels[k] !== v) {
        reasons.push(`missing label ${k}=${v}`);
      }
    }

    if (reasons.length > 0) {
      rejected.push({ node_id: node.id, name: node.name, reasons });
      continue;
    }

    const ramFreeRatio = maxRam > 0 ? (availRam - ram_mb_needed) / maxRam : 0;
    const diskFreeRatio = maxDisk > 0 ? (availDisk - disk_gb_needed) / maxDisk : 0;
    const cpuFreeRatio = Math.max(0, 1 - (node.cpu_used_pct || 0) / 100);

    // Weighted score: balanced_spread prefers empty nodes; bin_pack prefers tightly packed eligible nodes
    let score = 0.45 * ramFreeRatio + 0.35 * cpuFreeRatio + 0.20 * diskFreeRatio;
    if (strategy === 'bin_pack') {
      score = 1 - score;
    }

    candidates.push({
      node_id: node.id,
      name: node.name,
      region: node.region || 'default',
      score: Number((score * 100).toFixed(2)),
      headroom: {
        cpu_free_pct: Number((cpuFreeRatio * 100).toFixed(1)),
        ram_free_mb_after: availRam - ram_mb_needed,
        disk_free_gb_after: availDisk - disk_gb_needed,
      },
    });
  }

  candidates.sort((a, b) => b.score - a.score);

  return {
    strategy,
    recommended: candidates[0] || null,
    candidates,
    rejected,
  };
}

/**
 * Simple Ordinary Least Squares (OLS) linear regression for capacity exhaustion forecasting.
 * @param {Array<{timestampMs: number, value: number}>} samples - chronological metric samples
 * @param {number} capacityLimit - maximum capacity (e.g., 100 for CPU%, or total MB for RAM)
 */
function forecastCapacityExhaustion(samples, capacityLimit) {
  if (!Array.isArray(samples) || samples.length < 2) {
    return { status: 'insufficient_data', slope_per_hour: 0, projected_exhaustion_hours: null, r_squared: 0 };
  }

  const t0 = samples[0].timestampMs;
  const xs = samples.map((s) => (s.timestampMs - t0) / 3_600_000); // hours
  const ys = samples.map((s) => Number(s.value));
  const n = samples.length;

  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;

  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - meanX) * (ys[i] - meanY);
    den += (xs[i] - meanX) ** 2;
  }

  const slope = den === 0 ? 0 : num / den;
  const intercept = meanY - slope * meanX;

  let ssTot = 0;
  let ssRes = 0;
  for (let i = 0; i < n; i++) {
    const pred = intercept + slope * xs[i];
    ssTot += (ys[i] - meanY) ** 2;
    ssRes += (ys[i] - pred) ** 2;
  }
  const rSquared = ssTot === 0 ? 1 : Math.max(0, 1 - ssRes / ssTot);

  const currentVal = ys[n - 1];
  if (currentVal >= capacityLimit) {
    return {
      status: 'exhausted',
      current_value: currentVal,
      capacity_limit: capacityLimit,
      slope_per_hour: Number(slope.toFixed(4)),
      projected_exhaustion_hours: 0,
      r_squared: Number(rSquared.toFixed(4)),
    };
  }

  if (slope <= 0.0001) {
    return {
      status: 'stable_or_decreasing',
      current_value: currentVal,
      capacity_limit: capacityLimit,
      slope_per_hour: Number(slope.toFixed(4)),
      projected_exhaustion_hours: null,
      r_squared: Number(rSquared.toFixed(4)),
    };
  }

  const hoursLeft = (capacityLimit - currentVal) / slope;
  return {
    status: hoursLeft <= 24 ? 'critical' : hoursLeft <= 168 ? 'warning' : 'healthy',
    current_value: currentVal,
    capacity_limit: capacityLimit,
    slope_per_hour: Number(slope.toFixed(4)),
    projected_exhaustion_hours: Number(hoursLeft.toFixed(2)),
    r_squared: Number(rSquared.toFixed(4)),
  };
}

module.exports = {
  recommendNodePlacement,
  forecastCapacityExhaustion,
};
