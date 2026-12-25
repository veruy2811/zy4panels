'use strict';

const security = require('./security');
const rbac = require('./rbac');

const WORKLOAD_TYPES = Object.freeze(['game', 'linux_container', 'windows_workload', 'vm']);
const SERVER_STATUSES = Object.freeze([
  'installing', 'stopped', 'starting', 'running', 'stopping',
  'restarting', 'suspended', 'crashed', 'migrating', 'error',
]);

function validateCreateServerInput(body) {
  const errors = [];
  if (!body || typeof body !== 'object') return { valid: false, errors: ['Request body must be an object'] };

  if (!body.name || typeof body.name !== 'string' || body.name.trim().length < 2 || body.name.trim().length > 128) {
    errors.push('name must be between 2 and 128 characters');
  }
  if (!WORKLOAD_TYPES.includes(body.workload_type)) {
    errors.push(`workload_type must be one of: ${WORKLOAD_TYPES.join(', ')}`);
  }
  if (!Number.isInteger(body.cpu_limit_pct) || body.cpu_limit_pct < 10 || body.cpu_limit_pct > 12800) {
    errors.push('cpu_limit_pct must be an integer between 10 and 12800');
  }
  if (!Number.isInteger(body.ram_limit_mb) || body.ram_limit_mb < 128 || body.ram_limit_mb > 1048576) {
    errors.push('ram_limit_mb must be an integer between 128 and 1048576');
  }
  if (!Number.isInteger(body.disk_quota_gb) || body.disk_quota_gb < 1 || body.disk_quota_gb > 50000) {
    errors.push('disk_quota_gb must be an integer between 1 and 50000');
  }

  return { valid: errors.length === 0, errors };
}

function validateEmail(email) {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

module.exports = {
  ...security,
  ...rbac,
  WORKLOAD_TYPES,
  SERVER_STATUSES,
  validateCreateServerInput,
  validateEmail,
};
