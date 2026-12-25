'use strict';

/**
 * ZY4 Nexus — Official JavaScript/TypeScript API SDK
 */
class Zy4NexusClient {
  constructor({ baseUrl, apiKey }) {
    if (!baseUrl) throw new Error('baseUrl is required');
    this.baseUrl = String(baseUrl).replace(/\/+$/, '');
    this.apiKey = apiKey || null;
  }

  async request(method, path, body = undefined) {
    const headers = { 'Content-Type': 'application/json' };
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `HTTP ${res.status}`);
      err.status = res.status;
      err.details = data;
      throw err;
    }
    return data;
  }

  health() { return this.request('GET', '/health'); }
  listServers() { return this.request('GET', '/servers'); }
  createServer(payload) { return this.request('POST', '/servers', payload); }
  recommendNode(nodes, requirements) { return this.request('POST', '/scheduler/recommend', { nodes, requirements }); }
  forecastCapacity(samples, capacityLimit) { return this.request('POST', '/analytics/forecast', { samples, capacity_limit: capacityLimit }); }
}

module.exports = { Zy4NexusClient };
