// Existing admission specs inject a completed one-shot probe. Session protocol
// specs use real pipes separately; this seam tests admission, not session IO.
import { dispatchAgent as dispatch, parseAgentResult, readOpenClawResult } from '../src/worker.mjs';
export function dispatchAgent(request, dependencies) {
  return dispatch(request, { agentUser: { euid: 1000 }, ...dependencies, sessionRunner: async ({ adapter, binary, args, env, prompt }) => {
    const execution = await dependencies.probe(binary, args, { cwd: request.cwd, env, input: prompt });
    return adapter.id === 'openclaw' ? readOpenClawResult(execution, { binary, cwd: request.cwd, env, probe: dependencies.probe,
      sessionId: args[args.indexOf('--session-id') + 1] }) : parseAgentResult(adapter.id, execution);
  } });
}
