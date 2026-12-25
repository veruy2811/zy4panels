'use strict';

const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { sanitizeIdentifier, escapeHtml } = require('../../../packages/shared/src/security');

function buildDomainXml({
  name,
  vcpus = 2,
  ramMb = 2048,
  diskPath,
  isoPath = null,
  networkName = 'default',
  osType = 'linux',
}) {
  const safeName = sanitizeIdentifier(name, 64);
  const safeVcpus = Math.max(1, Math.min(128, Number(vcpus) || 2));
  const safeRamKb = Math.max(512, Math.min(1048576, Number(ramMb) || 2048)) * 1024;
  const safeNet = sanitizeIdentifier(networkName, 64);

  const cdromBlock = isoPath
    ? `    <disk type='file' device='cdrom'>
      <driver name='qemu' type='raw'/>
      <source file='${escapeHtml(isoPath)}'/>
      <target dev='sda' bus='sata'/>
      <readonly/>
    </disk>`
    : '';

  const clockBlock =
    osType === 'windows'
      ? `<clock offset='localtime'><timer name='rtc' tickpolicy='catchup'/><timer name='hypervclock' present='yes'/></clock>`
      : `<clock offset='utc'/>`;

  return `<domain type='kvm'>
  <name>${escapeHtml(safeName)}</name>
  <memory unit='KiB'>${safeRamKb}</memory>
  <vcpu placement='static'>${safeVcpus}</vcpu>
  <os>
    <type arch='x86_64' machine='q35'>hvm</type>
    <boot dev='${isoPath ? 'cdrom' : 'hd'}'/>
    <boot dev='hd'/>
  </os>
  <features>
    <acpi/>
    <apic/>
  </features>
  ${clockBlock}
  <devices>
    <disk type='file' device='disk'>
      <driver name='qemu' type='qcow2' cache='none' io='native'/>
      <source file='${escapeHtml(diskPath)}'/>
      <target dev='vda' bus='virtio'/>
    </disk>
${cdromBlock}
    <interface type='network'>
      <source network='${escapeHtml(safeNet)}'/>
      <model type='virtio'/>
    </interface>
    <graphics type='vnc' port='-1' autoport='yes' listen='127.0.0.1'/>
    <console type='pty'/>
  </devices>
</domain>`;
}

function runVirsh(args, uri = process.env.LIBVIRT_URI || 'qemu:///system') {
  return new Promise((resolve, reject) => {
    execFile('virsh', ['-c', uri, ...args], { timeout: 30_000 }, (err, stdout, stderr) => {
      if (err) {
        return reject(new Error(`virsh failed: ${stderr || err.message}`));
      }
      resolve(stdout.trim());
    });
  });
}

async function listDomains(uri) { return runVirsh(['list', '--all', '--name'], uri); }
async function startDomain(name, uri) { return runVirsh(['start', sanitizeIdentifier(name, 64)], uri); }
async function shutdownDomain(name, uri) { return runVirsh(['shutdown', sanitizeIdentifier(name, 64)], uri); }
async function destroyDomain(name, uri) { return runVirsh(['destroy', sanitizeIdentifier(name, 64)], uri); }
async function rebootDomain(name, uri) { return runVirsh(['reboot', sanitizeIdentifier(name, 64)], uri); }
async function undefineDomain(name, uri) { return runVirsh(['undefine', sanitizeIdentifier(name, 64), '--remove-all-storage'], uri); }
async function createSnapshot(name, snapName, uri) {
  return runVirsh(['snapshot-create-as', sanitizeIdentifier(name, 64), sanitizeIdentifier(snapName, 64)], uri);
}
async function listSnapshots(name, uri) { return runVirsh(['snapshot-list', sanitizeIdentifier(name, 64), '--name'], uri); }
async function revertSnapshot(name, snapName, uri) {
  return runVirsh(['snapshot-revert', sanitizeIdentifier(name, 64), sanitizeIdentifier(snapName, 64)], uri);
}
async function deleteSnapshot(name, snapName, uri) {
  return runVirsh(['snapshot-delete', sanitizeIdentifier(name, 64), sanitizeIdentifier(snapName, 64)], uri);
}
async function getVncDisplay(name, uri) { return runVirsh(['vncdisplay', sanitizeIdentifier(name, 64)], uri); }

async function defineDomain(params, uri) {
  const xml = buildDomainXml(params);
  const tmpFile = path.join(os.tmpdir(), `zy4-domain-${Date.now()}.xml`);
  fs.writeFileSync(tmpFile, xml, 'utf8');
  try {
    return await runVirsh(['define', tmpFile], uri);
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
}

module.exports = {
  buildDomainXml,
  runVirsh,
  listDomains,
  defineDomain,
  startDomain,
  shutdownDomain,
  destroyDomain,
  rebootDomain,
  undefineDomain,
  createSnapshot,
  listSnapshots,
  revertSnapshot,
  deleteSnapshot,
  getVncDisplay,
};
