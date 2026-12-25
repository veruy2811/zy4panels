'use strict';

/**
 * ZY4 Nexus — Role-Based Access Control (RBAC) & Per-Server Permission Matrix
 */
const ROLE_PERMISSIONS = Object.freeze({
  superadmin: ['*'],
  admin: [
    'dashboard.view',
    'users.read', 'users.write', 'users.suspend',
    'nodes.read', 'nodes.write', 'nodes.maintain', 'nodes.drain',
    'servers.read', 'servers.create', 'servers.update', 'servers.delete',
    'servers.power', 'servers.force_stop', 'servers.suspend', 'servers.reinstall',
    'servers.console', 'servers.files', 'servers.backups', 'servers.migrate',
    'vms.read', 'vms.create', 'vms.manage', 'vms.snapshots', 'vms.console',
    'templates.read', 'templates.write',
    'storage.read', 'storage.write',
    'billing.read', 'billing.manage', 'billing.credits',
    'automation.read', 'automation.write',
    'audit.read', 'settings.write', 'announcements.write', 'jobs.read',
  ],
  support: [
    'dashboard.view',
    'users.read',
    'nodes.read',
    'servers.read', 'servers.power', 'servers.console', 'servers.backups',
    'vms.read',
    'billing.read',
    'audit.read', 'jobs.read',
  ],
  customer: [
    'dashboard.view',
    'servers.read.own', 'servers.power.own', 'servers.console.own',
    'servers.files.own', 'servers.backups.own', 'servers.settings.own',
    'vms.read.own', 'vms.power.own', 'vms.snapshots.own', 'vms.console.own',
    'billing.read.own', 'apikeys.manage.own', 'webhooks.manage.own',
    'notifications.read.own',
  ],
});

const SUBUSER_PERMISSIONS = Object.freeze([
  'control.start',
  'control.stop',
  'control.restart',
  'control.force_stop',
  'console.read',
  'console.write',
  'file.read',
  'file.write',
  'file.delete',
  'file.archive',
  'backup.read',
  'backup.create',
  'backup.restore',
  'startup.read',
  'startup.write',
  'settings.rename',
]);

function hasPermission(role, permission) {
  const perms = ROLE_PERMISSIONS[role];
  if (!perms) return false;
  if (perms.includes('*')) return true;
  if (perms.includes(permission)) return true;
  // Wildcard namespace support e.g. servers.*
  const [namespace] = String(permission).split('.');
  return perms.includes(`${namespace}.*`);
}

function hasServerPermission(user, server, requiredPerm) {
  if (!user || !server) return false;
  if (user.role === 'superadmin' || user.role === 'admin') return true;
  if (server.owner_id === user.id) return true;
  if (Array.isArray(server.subuser_permissions)) {
    return (
      server.subuser_permissions.includes('*') ||
      server.subuser_permissions.includes(requiredPerm)
    );
  }
  return false;
}

function hasApiKeyScope(scopes, requiredScope) {
  if (!Array.isArray(scopes)) return false;
  if (scopes.includes('*') || scopes.includes(requiredScope)) return true;
  const [ns] = String(requiredScope).split(':');
  return scopes.includes(`${ns}:*`);
}

module.exports = {
  ROLE_PERMISSIONS,
  SUBUSER_PERMISSIONS,
  hasPermission,
  hasServerPermission,
  hasApiKeyScope,
};
