# ROUTER_EFFICIENCY — Project Tracker

> **Project Prefix**: `ROUTER_EFFICIENCY`
> **Kanban State**: Completed
> **Author**: Codex
> **Date**: 2026-11-15
> **Based on audit**: ROUTER_EFFICIENCY_AUDIT.md (Complete, 4e9534a)

## Phase 0: Audit
- [x] Audit owner router, host retrieval, catalog, persistence and test contracts; run live baseline.

## Phase 1: P1 audit fixes
- [x] Implement reproducible real-router benchmark, independent corpus, missing metrics and thresholds.
- [x] Register CLI contract and documentation.

## Phase 2: Verification
- [x] Unit/integration tests including missing/unavailable catalogs and regression failure.
- [x] Live baseline/after with complete metadata and exit status.
- [x] Full owner suite and native persistence on Mini.
- [x] Owner code-quality detect --apply recorded discovered npm test and ssss:validate configuration; config validate passed. Combined full gate is reserved for the parent, per operator direction.
- [x] Clean owned fixtures/processes; hand off source branch without commit.

## Verification Log
- 2026-11-15: live real shortlist probe exit 0; expected auth status absent at k=5; 12.443ms. Both live catalog commands exit 0.
- 2026-11-15: `npm test` (background Mini) exit 0: 406 tests passed, 0 skipped/failed, 34.204s. Includes 7 new benchmark tests. Earlier baseline full suite: 399/399, exit 0.
- 2026-11-15: `node --import ./test/isolate.mjs --test test/router-benchmark.test.mjs` exit 0, 7/7; real host retrieval and native persistence included. Aggregation fixtures are identified as test doubles; live reports use actual host retrieval.
- 2026-11-15: `TR_PACKAGE_ROOT=/Users/gregoryiteen/github/total-recall npm run ssss:validate` exit 0. Initial invocation without the host root failed binding; configured invocation passed canonical document/event checks.
- 2026-11-15: `total-recall code-quality run --tier full` exit 1: missing repository config.json. No quality pass claimed. `total-recall git diff --check` exit 0.
- 2026-11-15: owner handler invoked with `router-benchmark --json`, exit 0; baseline report b28607f5-8b0b-4eb4-ae60-fd7bb22b15f2. After: `router-benchmark --baseline /tmp/metaharness-router-before.json --save --json`, exit 0; report 976e9454-3e7f-4c0c-b3b9-4b1ca4dedb6c. Explicit save used this checkout's project brain, persisted validated owner ledger/event. Global save initially failed existing native pending-commit recovery; no core or global-store repair attempted.
- 2026-11-15: `router-benchmark --min-mrr 1 --json` exit 1, actual MRR 0.9061866125760649. Report 7043e22b-59ef-495f-b258-c28c547d3190 proves threshold failure from live router results.
- Both live runs: corpus hash 9e153dafff577a32349be4a624e1047d2732357dc47ff23075f918641b91cf08; 37 cases, 3 unsupported surfaces, 93 retrieval samples + 9 harness-scenario samples. Combined recall@20 1, MRR .906187, top-one .892857. Independent positive cases: recall 1, MRR .455882, top-one .25. Description probes: recall/MRR/top-one 1. Harness scenarios: correctness and refusal correctness 1. Candidate reduction .965577; mean question bytes 3606.806 vs full catalog question 75365 bytes. No provider tokens, costs, final Decision correctness or actual prompt savings measured.
- Before retrieval p50/p95: 4.623/6.603ms; after: 5.793/10.162ms, with concurrent verification load. No production router behavior changed; these are repeatability observations, not a speedup claim. Per-call/warm/first-call measurements and all output are in evidence/*.json. Logs are exported evidence, not canonical replacement; saved owner report remains SSSS.
- Source branch `meta-harness/route-mwhl7hxs-1-codex`; base 4e9534a428fc830f4e43e8b8a202b6f97f75ae4b. Worker made no commit. Parent integration must preserve dirty package files and unrelated wiki/UI work. No UI authored; contextual UI reminder requires no screen changes.

## Action Log
| Timestamp (UTC) | Agent | Action / files or commands | Result | Evidence |
| --- | --- | --- | --- | --- |
| 2026-11-15T08:45:00Z | Codex | Audit and sequential five-file planning | Complete before source edits | Audit and current checkout contracts |
| 2026-11-15T08:51:00Z | Codex | Implemented evaluator, manifest/CLI, documentation and tests; live comparisons and native SSSS save | 406 tests pass; configured quality gate missing; no production router changes | evidence/before.json, after.json, regression.json and full-suite.log |

## Integration completion — 2026-11-15
- Corrected CLI identity mapping for legacy/new declarations without using router outputs as truth; removed placeholder nonCLI labels and blanket skips.
- Added strict --core-root; catalog loads via absolute selected node CLI, imports use that root, catalog/harvest mismatch fails. Independent semantic corpus stays fixed; dynamic probes remain separate. Changed-catalog comparisons require explicit permission plus compatible fixed labels.
- Real-module API/MCP/router fixture retrieval: coverage/recall/top-one 1; actionable unsupported coverage/recall 0. Fixtures inject declarations into actual core queryCliSemanticIndex, never a replacement ranking heuristic. Live measurements use actual shortlistActions separately. No provider or Decision execution.
- Final focused benchmark suite: 11/11 passed (481.392ms). Full owner npm test: 410/410 passed, zero skips/failures (35.253s), exit 0. Final small surface-reporting refinement rechecked by focused suite. Earlier in-progress full run failed one fixture missing its hash; corrected before passing full/focused runs.
- Native ssss:validate exit 0: state 3 events, ledger 2 events, all four malformed/foreign operation checks rejected. SSSS save succeeded in this checkout's owner ledger.
- Quality detect/config validate exit 0. It discovered npm run ssss:validate (fast) and npm run test (full). No full gate run while parent owns core gate. git diff --check exit 0.
- Selected core /Users/gregoryiteen/github/total-recall, version 3.48.0. Observed HEAD 3b2c60c553022d43ac9695fc645de22ea4a09416 (parent additive work advanced from supplied 7f06f798); benchmark before/after source hashes, corpus and catalog match exactly. Source fingerprints are in both reports.
- Live before c91f3734-bc8a-400e-adaa-86092996eab9 / after ac92b3c1-b332-4c5b-ba03-7858aa09d44f: 34 cases, 93 catalog-query + 93 actionable + 9 harness calls. Both catalog-query recall@20 .965517, MRR .917898, top-one .928571, label coverage 1. Independent positives: recall .8, MRR .523810, top-one .5; description probes: all 1. Actionable recall/coverage .931034, MRR .855829, top-one .857143. Readiness scenario correctness/refusal 1.
- Installed coverage: 581 CLI declarations and 5 nested routers; API and MCP absent and explicitly unscored. Router probes: 6 samples, recall/MRR/top-one 1. API/MCP fixture correctness does not fill live coverage.
- Before/after catalog-query p50/p95 57.412/81.990ms and 48.121/62.792ms. Concurrent owner verification load; repeatability observations only, no production speedup claim. Mean question payload 3748.806 bytes vs full declared catalog 99609; no token/cost/prompt-saving claim.
- Reports: evidence/integrated-before.json, integrated-after.json, integrated-regression.json; final full/focused logs alongside them. Parent retains combined gated review. No commit, push, publish, recursive delegation, UI work, or unrelated package/wiki/session-controls edits.

- Final report audit: every numeric value in integrated-before/after/regression is finite. Regression report exit 1, actual MRR .9178981937602628 versus threshold 1. Source/corpus/catalog equality checked before handoff; final diff whitespace check passed.

## Action Log — final contract fix
| Timestamp (UTC) | Agent | Action / files or commands | Result | Evidence |
| --- | --- | --- | --- | --- |
| 2026-11-15T09:16:50Z | Codex | Bootstrap ready context; same-harness route --json; audit manifest, CLI save forwarding, native SSSS append and host catalog effect projection; save task directive in Total Recall | Route selected Codex; local host is sanctioned Mac Mini. `--save` writes canonical reports/events but manifest says read. Plan command-wide write effect and persistence/catalog regression; preserve metrics, corpus, core and unrelated owner changes. Initial docs patch missed architecture context; corrected before source. | plugin.json; cli.mjs; src/router-benchmark.mjs; selected host src/core/plugin-catalog.mjs; facts-28baa2fe |
| 2026-11-15T09:18:05Z | Codex | Changed only command effect/description and benchmark regressions after planning; ran `TR_PACKAGE_ROOT=/Users/gregoryiteen/github/total-recall node --import ./test/isolate.mjs --test test/router-benchmark.test.mjs` in background on Gregorys-Mac-mini.local, session 54560 | Completed exit 0, 11/11 pass, 0 failures/skips, 717.692583ms. Native SSSS save and host command/capability write projection pass; provider/dispatch stay zero. Isolation removes owned fixtures at process exit; no running owned test job. No full suite/gates run. | Actual terminal test result; test/router-benchmark.test.mjs |
| 2026-11-15T09:18:05Z | Codex | Reviewed complete seven-file diff, `total-recall git diff --check`, status and saved completion evidence through Total Recall; prepare bounded source commit on managed branch | Whitespace check exit 0; only manifest, benchmark test and five project docs changed. Routing metrics/corpus/core and unrelated owner package/wiki/UI work untouched. No push/publication. | Reviewed source diff; managed branch based on fbc3aa4; source commit returned in handoff |

Readiness Status: Verified (local evaluator and native persistence; no provider/Jev accuracy claim)
Readiness Evidence: evidence/final-local.json; fresh owner full gate report, two checks, zero findings, Mac mini, source ee0653c.

| 2026-11-15T09:44Z | Codex | Parent final verification and local installed-plugin run; preserved unrelated dirty files | Owner full gates pass (npm suite and SSSS validation); report 92669b5e-4290-448a-afd3-f234fdb70f07 saved through native SSSS. 38 plugins, 749 harvested records, 34 cases, 93 catalog + 93 actionable + 9 controlled harness calls. Catalog p50/p95 47.523/60.515ms. Independent recall@20 .8, MRR .523810, top-one .5; overall catalog recall .965517. Live API/MCP absent; five routers present. No speedup, provider cost or final Jev correctness claim. Installed replacement retains prior copy. Source landing and cleanup are parent-owned. | evidence/final-local.json; total-recall code-quality-report --json clean/fresh |
