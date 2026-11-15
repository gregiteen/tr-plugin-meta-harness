# ROUTER_EFFICIENCY — Development Plan

Final parent verification: owner full code-quality gates (npm test and native SSSS verification) passed, zero findings, fresh source at ee0653c. Final local run completed exit 0 and saved native SSSS report; exported evidence is retained. Finish by committing only owned documentation/evidence, landing source in main and removing owned isolated worktrees. Preserve unrelated dirty package, wiki and UI files.

> **Project Prefix**: `ROUTER_EFFICIENCY`
> **Kanban State**: In Progress
> **Author**: Codex
> **Date**: 2026-11-15
> **Based on audit**: ROUTER_EFFICIENCY_AUDIT.md (Complete, 4e9534a)

1. Audit actual owner and host contracts; record live retrieval baseline and inventory identity.
2. Add corpus, evaluator, verified host adapter, metric aggregation and threshold validation. Keep production routing behavior unchanged.
3. Expose explicit flags through owner CLI and composable manifest; document contracts and missing metrics.
4. Add meaningful tests for independent labels, ranking failures, unavailable inventory, missing labels, thresholds, real retrieval and SSSS persistence/events.
5. Run live before/after reports against unchanged router; run full isolated suite and native SSSS gate in background on Mini, inspect configured quality gate, clean fixtures and record evidence. Hand changes to parent without committing.

## Integration follow-up — 2026-11-15
Integration work complete: label/source/coverage fixes and regression cases implemented; focused 11/11, full owner 410/410, native SSSS validation/save and threshold failure verified. Owner quality configuration restored by detection; combined full gate remains parent-owned.

Final bounded contract fix: set the save-capable command effect to `write`, preserve provider-free evaluation description, and regress native SSSS saving plus host catalog effect propagation. Run only the focused benchmark suite in background on the Mini with `TR_PACKAGE_ROOT=/Users/gregoryiteen/github/total-recall`; commit this fix without pushing. Full gates remain parent-owned.
