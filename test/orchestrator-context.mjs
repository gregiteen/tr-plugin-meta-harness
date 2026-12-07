/**
 * Test-only helper: enter the orchestrator context so a test can exercise the internal submission engine.
 *
 * Production never imports this. It exists because tests call `dispatchWithReceipt` directly to prove the
 * engine's admission, billing and receipt behavior; that call is the same internal submission the orchestrator
 * makes. It wraps the imported function so an existing `dispatchWithReceipt(request, options)` call site stays
 * unchanged. Its absence in operator code is exactly what the submission guard refuses.
 */
import { dispatchWithReceipt as engine } from '../src/dispatch.mjs';
import { runInOrchestratorContext, requireOrchestratorSubmission } from '../src/submission-guard.mjs';

/** The internal dispatch engine, run inside an orchestrator context. */
export function dispatchWithReceipt(request, options) {
  return runInOrchestratorContext(() => engine(request, options));
}

/** Assert the shared guard refuses a direct operator submission with the distinct bypass failureKind. */
export function assertSubmissionBypass(result) {
  if (!result || result.ok !== false) throw new Error(`Expected a refused submission, received ${JSON.stringify(result)}`);
  if (result.failureKind !== 'submission-bypass') throw new Error(`Expected failureKind submission-bypass, received ${result.failureKind}`);
  if (typeof result.operatorAction !== 'string' || !result.operatorAction.includes('orchestrate')) {
    throw new Error('A bypass refusal must name the owning orchestrate command.');
  }
  return result;
}

export { runInOrchestratorContext, requireOrchestratorSubmission };
