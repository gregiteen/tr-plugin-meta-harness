import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { configDir, resolveScratchDir } from '../src/paths.mjs';
import { PluginStateStore } from '../src/ssss-store.mjs';
import { includedJobAdmissionWorkspace } from '../src/usage-queue.mjs';
import { meshCheckoutDiskPath, meshCheckoutPath } from '../src/mesh-checkout.mjs';
import { diskHoldReasons, canReserveCapacity } from '../src/capacity.mjs';
import { submitApplicationRead } from '../src/reasoning.mjs';

const floor = 5 * 1024**3;
const healthy = () => ({ version: 1, observedAt: new Date().toISOString(), workspaceFreeBytes: floor, scratchFreeBytes: floor });
const packet = (disk, reasons = [], verdict = 'admit') => ({ ok: true, verdict, reasons, limits: { minDiskFreeBytes: floor }, disk });

test('all jobs require admitting capacity and verified disk', () => {
  for (const disk of [undefined, { ...healthy(), workspaceFreeBytes: floor-1 }, { ...healthy(), scratchFreeBytes: 0 },
    { ...healthy(), workspaceFreeBytes: null }, { ...healthy(), scratchFreeBytes: '5' },
    { ...healthy(), observedAt: new Date(Date.now()-300_000).toISOString() }]) {
    const value = packet(disk);
    assert.ok(diskHoldReasons(value).length);
    assert.equal(canReserveCapacity(value, { readOnly: true }), false);
  }
  assert.equal(canReserveCapacity(packet(healthy(), ['disk-free-limit'], 'hold'), { readOnly: true }), false);
  assert.equal(canReserveCapacity(packet(healthy(), ['managed-job-limit'], 'hold'), { readOnly: true }), false);
  assert.equal(canReserveCapacity(packet(healthy(), ['load-per-core-limit'], 'hold'), { readOnly: true }), false);
  assert.equal(canReserveCapacity(packet(healthy(), ['managed-job-limit'], 'hold')), false);
  assert.equal(canReserveCapacity(packet(healthy())), true);
});

test('private staging refuses disk hold before routing or launch', async () => {
  const result = await submitApplicationRead({ app:'fixture',use:'draft',messages:[{role:'user',content:'fixture'}],maxTokens:1024,timeoutMs:10000 }, {
    manualRefusal: async () => null,
    diskAdmission: async () => ({ ok:false, reasons:['disk-free-limit'] }),
    route: async () => assert.fail('must not route'),
    launch: async () => assert.fail('must not launch'),
  });
  assert.equal(result.failureKind, 'host-capacity');
  assert.equal(result.launchPrevented, true);
});


test('queued retry admission measures the recorded execution workspace', async () => {
  const directory = configDir();
  const store = new PluginStateStore(path.join(directory, 'usage-queue.json'), 'meta-harness');
  const workspace = path.join(directory, 'workspace');
  const actual = path.join(directory, 'actual-dispatch');
  const job = { task: 'synthetic', status: 'waiting', attempts: 0, workspace, role: 'Capacity' };
  store.write([
    { ...job, id: 'disk-retry-a', replay: { kind: 'host-dispatch', request: { cwd: actual } } },
    { ...job, id: 'disk-retry-b', replay: { kind: 'orchestrate' } },
    { ...job, id: 'disk-retry-c', replay: { kind: 'dispatch', request: {} } },
  ]);
  assert.equal(await includedJobAdmissionWorkspace('disk-retry-a'), actual);
  assert.equal(await includedJobAdmissionWorkspace('disk-retry-b'), workspace);
  await assert.rejects(includedJobAdmissionWorkspace('disk-retry-c'), /workspace is unavailable/);
  await assert.rejects(includedJobAdmissionWorkspace('disk-retry-missing'), /No exact queued job/);
});

test('new managed checkout admission measures its existing parent without creating it', () => {
  const id = 'request-' + 'b'.repeat(32);
  const checkout = meshCheckoutPath(id);
  const parent = path.dirname(checkout);
  assert.equal(fs.existsSync(checkout), false);
  const measured = meshCheckoutDiskPath(id, checkout);
  assert.equal(fs.statSync(measured).isDirectory(), true);
  assert.equal(path.relative(measured, checkout).startsWith('..'), false);
  assert.equal(fs.existsSync(checkout), false);
  fs.mkdirSync(parent, { recursive: true });
  assert.equal(meshCheckoutDiskPath(id, checkout), parent);
  assert.throws(() => meshCheckoutDiskPath(id, path.join(parent, 'different')), /Invalid managed checkout/);
  assert.throws(() => meshCheckoutDiskPath('invalid', checkout), /Invalid managed checkout/);
});

test('resolveScratchDir falls back to /var/tmp on Linux when /tmp tmpfs is smaller than the disk floor', () => {
  const gib = 1024 ** 3;
  const statfsSmallTmp = target => target === '/tmp'
    ? { blocks: 3900, bsize: 1024 * 1024 }
    : { blocks: 155 * 1024, bsize: 1024 * 1024 };
  assert.equal(resolveScratchDir({
    minDiskFreeBytes: 5 * gib, env: {}, platform: 'linux', tmpdir: '/tmp',
    statfsSync: statfsSmallTmp, accessSync: () => {},
  }), '/var/tmp');
  // Respects explicit TMPDIR or non-Linux platforms
  assert.equal(resolveScratchDir({
    minDiskFreeBytes: 5 * gib, env: { TMPDIR: '/custom/tmp' }, platform: 'linux', tmpdir: '/custom/tmp',
    statfsSync: statfsSmallTmp, accessSync: () => {},
  }), '/custom/tmp');
  assert.equal(resolveScratchDir({
    minDiskFreeBytes: 5 * gib, env: {}, platform: 'darwin', tmpdir: '/tmp',
    statfsSync: statfsSmallTmp, accessSync: () => {},
  }), '/tmp');
  // Keeps /tmp when /tmp itself is large enough
  assert.equal(resolveScratchDir({
    minDiskFreeBytes: 5 * gib, env: {}, platform: 'linux', tmpdir: '/tmp',
    statfsSync: () => ({ blocks: 20 * 1024, bsize: 1024 * 1024 }), accessSync: () => {},
  }), '/tmp');
});
