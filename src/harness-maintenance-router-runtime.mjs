import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { hostModule, hostPackageRoot } from './executor.mjs';
import { dispatchLocalMaintenance } from './harness-fleet.mjs';
import { createHarnessMaintenanceRouter } from './harness-maintenance-router.mjs';

const { Router } = createRequire(path.join(hostPackageRoot(), 'package.json'))('express');
const [meshAuth, mesh] = await Promise.all([hostModule('mesh-auth'), hostModule('mesh', { liveMesh: false })]);
const ownerDir = fileURLToPath(new URL('../', import.meta.url));

export default createHarnessMaintenanceRouter({ Router, meshAuth, mesh,
  dispatchLocal: options => dispatchLocalMaintenance(options, ownerDir),
});
