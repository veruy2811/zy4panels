'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const rootPackage = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
assert.ok(Array.isArray(rootPackage.workspaces), 'root workspaces must be declared');

for (const pattern of rootPackage.workspaces) {
  const base = pattern.replace(/\*$/, '');
  const absolute = path.join(root, base);
  const entries = fs.readdirSync(absolute, { withFileTypes: true }).filter((entry) => entry.isDirectory());
  for (const entry of entries) {
    const manifestPath = path.join(absolute, entry.name, 'package.json');
    assert.ok(fs.existsSync(manifestPath), `missing workspace manifest: ${manifestPath}`);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.ok(manifest.name, `workspace name missing: ${manifestPath}`);
    for (const [dependency, version] of Object.entries(manifest.dependencies || {})) {
      assert.notEqual(version, 'workspace:*', `${manifest.name} uses unsupported npm workspace protocol for ${dependency}`);
    }
  }
}

for (const required of [
  'docker-compose.yml',
  '.env.example',
  'infrastructure/scripts/install.sh',
  'infrastructure/docker/Dockerfile.api',
  'infrastructure/docker/Dockerfile.web',
  'infrastructure/docker/Dockerfile.agent',
  'packages/database/migrations/001_initial_schema.sql',
]) {
  assert.ok(fs.existsSync(path.join(root, required)), `required deployment file missing: ${required}`);
}

console.log('Workspace manifests and deployment files verified.');
