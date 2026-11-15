# ROUTER_EFFICIENCY — Audit

Final audit disposition (2026-11-15): all bounded evaluator findings and the save-effect correction are implemented. The combined owner full gates pass with zero findings and fresh source. The shared local plugin replacement is installed; final real-core evaluation and native SSSS save succeeded (report 92669b5e-4290-448a-afd3-f234fdb70f07). No live API/MCP declarations were installed; fixture retrieval is reported separately. Final Decision/Jev accuracy, token cost and provider latency are deliberately unmeasured. Prior worker-only no-commit restrictions do not apply to parent landing.

> **Project Prefix**: `ROUTER_EFFICIENCY`
> **Kanban State**: In Progress
> **Author**: Codex
> **Date**: 2026-11-15
> **Audit Status**: Complete
> **Audited commit**: 4e9534a428fc830f4e43e8b8a202b6f97f75ae4b

The owner has no routing efficiency evaluation. `src/router.mjs` routes harnesses; `getBenchmarks` reports sourced model scores and receipt pass rates, not capability routing accuracy. `src/learner.mjs` owns execution receipts, which must not receive benchmark fixtures. `PluginStateStore` validates native SSSS documents and produces kernel events. `plugin.json` declares composable CLI operations; `cli.mjs` dispatches them.

The real capability retrieval implementation belongs to Total Recall: `src/core/action-predictor.mjs#shortlistActions` calls `cli-semantic-index.mjs#queryCliSemanticIndex`. It ranks harvested core/plugin/composed verbs using lexical overlap and optionally cached embeddings. It has no abstention or activation filtering contract. Decision selection is a separate provider stage and is outside the default benchmark. Do not replace either router with benchmark heuristics.

Live `total-recall plugin library --json` and `total-recall composable-cli library --json` both succeeded, schema 1, fingerprint `ee877347830796fbad2e10777d69d1a189268201c3028cc94506b94f50a8025b`. Inventory exposes commands and operations, not API/MCP surfaces. Importer work belongs to another worker. Evaluate missing labels explicitly and preserve inventory identity for future adapters.

Live baseline on the sanctioned Mini: real shortlist, lexical mode, k=5, query “Inspect encrypted auth credentials”, expected independently chosen `plugin:auth:status`; results auth root, ai-models token, auth session, auth secret, auth password. Expected absent; 12.443ms; exit 0. This is evidence of retrieval ambiguity, not final Decision failure. The full corpus baseline must be captured after evaluator implementation, before any router changes (none planned).

Existing tests use `npm test` with isolated brains and Node test runner. `npm run ssss:validate` exercises native persistence/events. No local quality overlay exists in this checkout. Official Node timing documentation reviewed at https://nodejs.org/api/perf_hooks.html on 2026-11-15; elapsed monotonic timings use performance.now(). Cached harness references live under the shared brain's memory-derived/meta-harness/docs; no harness integration changes planned.

P1: Missing benchmark, reproducible corpus, and regression thresholds. P1: retrieval refusal, inactive filtering and API/MCP coverage are unsupported; report limits without inventing success. Parent dirty package files and unrelated UI/wiki work are excluded. Work only in this clean managed checkout; no commits, publishing, core edits or recursive agents.

## Integration follow-up — 2026-11-15
Integration finding: final core uses plugin:ID:cli:OP; nonCLI declarations are catalog-discoverable but unsupported/inactive declarations are excluded by actionableOnly. Verified actual source and recorded separate retrieval measurements.

Final contract audit: `--save` appends a canonical owner SSSS ledger/event, but the command declares `effect: read`. Generic host/UI/auth consumers receive one effect for the whole command, so the declaration must be `write`; provider-free evaluation remains unchanged.
