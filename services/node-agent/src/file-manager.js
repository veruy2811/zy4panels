'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { resolveSafePath } = require('../../../packages/shared/src/security');

function listDirectory(rootDir, relPath = '.') {
  const target = resolveSafePath(rootDir, relPath);
  const entries = fs.readdirSync(target, { withFileTypes: true });
  return entries.map((entry) => {
    const full = path.join(target, entry.name);
    const stat = fs.lstatSync(full);
    return {
      name: entry.name,
      path: path.relative(path.resolve(rootDir), full).replace(/\\/g, '/'),
      is_directory: entry.isDirectory(),
      is_symlink: entry.isSymbolicLink(),
      size_bytes: stat.size,
      mode: (stat.mode & 0o777).toString(8).padStart(4, '0'),
      modified_at: stat.mtime.toISOString(),
    };
  });
}

function calculateDirectorySizeBytes(dirPath) {
  let total = 0;
  if (!fs.existsSync(dirPath)) return 0;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    const stat = fs.lstatSync(full);
    if (stat.isDirectory()) {
      total += calculateDirectorySizeBytes(full);
    } else if (stat.isFile()) {
      total += stat.size;
    }
  }
  return total;
}

function enforceQuota(rootDir, additionalBytes, quotaBytes) {
  if (!quotaBytes || quotaBytes <= 0) return { allowed: true, used_bytes: 0 };
  const used = calculateDirectorySizeBytes(path.resolve(rootDir));
  if (used + Number(additionalBytes || 0) > quotaBytes) {
    const err = new Error(`Storage quota exceeded (${used + Number(additionalBytes || 0)} > ${quotaBytes} bytes)`);
    err.code = 'STORAGE_QUOTA_EXCEEDED';
    throw err;
  }
  return { allowed: true, used_bytes: used, remaining_bytes: quotaBytes - used - Number(additionalBytes || 0) };
}

function existingRegularFileSize(target) {
  try {
    const stat = fs.lstatSync(target);
    return stat.isFile() ? stat.size : 0;
  } catch (error) {
    if (error.code === 'ENOENT') return 0;
    throw error;
  }
}

function readTextFile(rootDir, relPath, maxBytes = 2 * 1024 * 1024) {
  const target = resolveSafePath(rootDir, relPath);
  const stat = fs.statSync(target);
  if (stat.size > maxBytes) {
    throw new Error(`File exceeds maximum editable size (${maxBytes} bytes)`);
  }
  return fs.readFileSync(target, 'utf8');
}

function writeTextFile(rootDir, relPath, content, quotaBytes = 0) {
  const target = resolveSafePath(rootDir, relPath);
  const bytes = Buffer.byteLength(String(content), 'utf8');
  if (quotaBytes > 0) enforceQuota(rootDir, bytes - existingRegularFileSize(target), quotaBytes);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, String(content), 'utf8');
  return { path: relPath, size_bytes: bytes };
}

function writeBase64Upload(rootDir, relPath, base64Data, quotaBytes = 0) {
  const target = resolveSafePath(rootDir, relPath);
  const buf = Buffer.from(String(base64Data || ''), 'base64');
  if (quotaBytes > 0) enforceQuota(rootDir, buf.length - existingRegularFileSize(target), quotaBytes);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, buf);
  return { path: relPath, size_bytes: buf.length };
}

function readFileBase64(rootDir, relPath, maxBytes = 25 * 1024 * 1024) {
  const target = resolveSafePath(rootDir, relPath);
  const stat = fs.statSync(target);
  if (stat.size > maxBytes) {
    throw new Error(`File exceeds download buffer limit (${maxBytes} bytes)`);
  }
  return {
    name: path.basename(target),
    size_bytes: stat.size,
    content_base64: fs.readFileSync(target).toString('base64'),
  };
}

function deleteEntry(rootDir, relPath) {
  const target = resolveSafePath(rootDir, relPath);
  if (target === path.resolve(rootDir)) {
    throw new Error('Refusing to delete server root directory');
  }
  fs.rmSync(target, { recursive: true, force: true });
  return { deleted: relPath };
}

function renameEntry(rootDir, fromRel, toRel) {
  const src = resolveSafePath(rootDir, fromRel);
  const dst = resolveSafePath(rootDir, toRel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.renameSync(src, dst);
  return { from: fromRel, to: toRel };
}

function moveEntry(rootDir, fromRel, toRel) {
  return renameEntry(rootDir, fromRel, toRel);
}

function copyEntry(rootDir, fromRel, toRel, quotaBytes = 0) {
  const src = resolveSafePath(rootDir, fromRel);
  const dst = resolveSafePath(rootDir, toRel);
  const stat = fs.lstatSync(src);
  if (quotaBytes > 0) {
    const needed = stat.isDirectory() ? calculateDirectorySizeBytes(src) : stat.size;
    enforceQuota(rootDir, needed, quotaBytes);
  }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.cpSync(src, dst, { recursive: true });
  return { from: fromRel, to: toRel };
}

function createDirectory(rootDir, relPath) {
  const target = resolveSafePath(rootDir, relPath);
  fs.mkdirSync(target, { recursive: true });
  return { created: relPath };
}

function chmodEntry(rootDir, relPath, octalMode) {
  const target = resolveSafePath(rootDir, relPath);
  const modeStr = String(octalMode || '').trim();
  if (!/^[0-7]{3,4}$/.test(modeStr)) {
    throw new Error('Invalid octal permission mode (expected e.g. 0755 or 644)');
  }
  fs.chmodSync(target, parseInt(modeStr, 8));
  return { path: relPath, mode: modeStr };
}

function searchEntries(rootDir, query, maxResults = 100) {
  const root = path.resolve(rootDir);
  const needle = String(query || '').trim().toLowerCase();
  if (!needle) return [];
  const results = [];

  function walk(dir) {
    if (results.length >= maxResults) return;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (results.length >= maxResults) return;
      const full = path.join(dir, entry.name);
      if (entry.name.toLowerCase().includes(needle)) {
        const stat = fs.lstatSync(full);
        results.push({
          name: entry.name,
          path: path.relative(root, full).replace(/\\/g, '/'),
          is_directory: entry.isDirectory(),
          size_bytes: stat.size,
        });
      }
      if (entry.isDirectory() && !entry.isSymbolicLink()) {
        walk(full);
      }
    }
  }
  walk(root);
  return results;
}

function createTarArchive(rootDir, archiveRelPath, sourceRelPaths = ['.']) {
  const root = path.resolve(rootDir);
  const archiveAbs = resolveSafePath(root, archiveRelPath);
  const safeSources = sourceRelPaths.map((s) => {
    const abs = resolveSafePath(root, s);
    return path.relative(root, abs) || '.';
  });

  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(archiveAbs), { recursive: true });
    execFile('tar', ['-czf', archiveAbs, '-C', root, ...safeSources], { timeout: 120_000 }, (err, _stdout, stderr) => {
      if (err) return reject(new Error(`tar create failed: ${stderr || err.message}`));
      const stat = fs.statSync(archiveAbs);
      resolve({ archive: archiveRelPath, size_bytes: stat.size });
    });
  });
}

function extractTarArchive(rootDir, archiveRelPath, destRelDir = '.') {
  const root = path.resolve(rootDir);
  const archiveAbs = resolveSafePath(root, archiveRelPath);
  const destAbs = resolveSafePath(root, destRelDir);

  return new Promise((resolve, reject) => {
    fs.mkdirSync(destAbs, { recursive: true });
    execFile('tar', ['-xzf', archiveAbs, '-C', destAbs], { timeout: 120_000 }, (err, _stdout, stderr) => {
      if (err) return reject(new Error(`tar extract failed: ${stderr || err.message}`));
      resolve({ extracted: archiveRelPath, destination: destRelDir });
    });
  });
}

module.exports = {
  listDirectory,
  calculateDirectorySizeBytes,
  enforceQuota,
  readTextFile,
  writeTextFile,
  writeBase64Upload,
  readFileBase64,
  deleteEntry,
  renameEntry,
  moveEntry,
  copyEntry,
  createDirectory,
  chmodEntry,
  searchEntries,
  createTarArchive,
  extractTarArchive,
};
