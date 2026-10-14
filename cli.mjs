import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ADAPTERS, inspectAgents } from './src/worker.mjs';
import { inspectNode, listTargets, executeCommand } from './src/executor.mjs';

export async function run(argv = []) {
  const args = argv.slice(3); const operation = args[0] || 'status';
  if (['--help', '-h', 'help'].includes(operation)) { console.log('total-recall cli-agents status|catalog|nodes|inspect [--node ID]|run-command --stdin --json'); return; }
  let result;
  if (operation === 'status') result = await inspectAgents();
  else if (operation === 'catalog') result = { adapters: ADAPTERS, permissions: ['read', 'write', 'send', 'destructive'] };
  else if (operation === 'nodes') result = await listTargets();
  else if (operation === 'inspect') {
    const index = args.indexOf('--node');
    if (index >= 0 && (!args[index + 1] || args[index + 1].startsWith('--'))) throw new Error('--node requires a recorded node identifier');
    result = await inspectNode(index >= 0 ? args[index + 1] : 'local');
  }
  else if (operation === 'run-command') {
    if (!args.includes('--stdin')) throw new Error('Supply the command request through stdin');
    const input = fs.readFileSync(0, 'utf8'); if (Buffer.byteLength(input) > 65536) throw new Error('Command request is too large');
    const request = JSON.parse(input);
    const root = process.env.TR_PACKAGE_ROOT;
    if (!root) throw new Error('Native host context required');
    if (!path.isAbsolute(root)) throw new Error('Absolute native host context required');
    if (JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).name !== 'total-recall-brain') throw new Error('Native host identity mismatch');
    const { getPlugin } = await import(pathToFileURL(path.join(root, 'src/core/plugin-loader.mjs')));
    const plugin = getPlugin(request.pluginId, request.projectRoot || process.cwd());
    result = await executeCommand({ ...request, plugin });
    if (!result.ok) process.exitCode = 1;
  } else throw new Error('Unknown CLI-agents operation');
  console.log(JSON.stringify(result));
}
export default run;
