## Pre-reactivation pilot sequence — December 18, 2026

1. Keep Metaharness closed to general agent submission. Reconcile the shared activation state (Mac mini active; cloud still inactive), finish task placement and the project's unplaced `fleet-observe`/`reconcile` items, and confirm the active config (DSH-only routing, `manualOrchestrationOnly:false`, maxManagedJobs 2) reads back on every reachable node.
2. Run pilot jobs on `portfolio-site` with explicit `--max-turns`/`--max-tokens`: (a) read-only smoke job that reports skill/context/routing; (b) one small write job with one expected diff. Inspect receipts, gate output, worktree cleanup and token/turn usage after each. Do not reuse an existing branch or duplicate a completed job.
3. Fix any pilot failure or regression at the owner source, then re-run the same evidence. Only after at least two clean pilots (including one write job) open dashboard to every agent.
4. Fix monitoring gaps first: un-suppress the agy/metered alerts, align the `usage-drain` schedule and skill wording, and add the weekly scorecard record. Keep `skills/meta-harness/SKILL.md` current with the active defaults.

## MH-HOLD-01 — Current direct execution sequence

Keep Metaharness inactive. Verify the shared admission regression, then run the relevant isolated admission, queue, recovery, cancellation and native-host suites. Review/land the coherent owner patch and synchronize the bundled projection through the existing release path. Verify shared-off state and current runtime identity on each reachable node, Auth-only reopening, and disabled-host status/cancellation access. Recover relevant original objectives manually, record their exact landed commits and gate evidence, then cancel obsolete job records without dispatch or backlog replay. Do not reopen on a timer or as a consequence of capacity recovery. Do not count a network timeout as a successful policy change.

## Token burn emergency & execution governance plan — December 14, 2026

| Order | Work | Exit evidence |
| --- | --- | --- |
| 1 | **MH-BURN-01 (Emergency containment & queue purge).** Stop daemons across all mesh nodes (`macmini`, `cloud`, `gregs-macbook-pro`), stop Project Manager background reconciliation, kill all active jobs, and cancel all 32 waiting queue jobs. | 0 active sessions, 0 waiting jobs on Mac mini & Cloud, daemons stopped, PM stopped. |
| 2 | **MH-BURN-02 (Total Recall rule overhaul & `moogie_crm` retirement).** Supersede blanket "everything through Metaharness" rules with tiered direct-vs-Metaharness policy (max 1 repo / 1 bounded objective per job) and mandatory Project Manager + Action Log compliance; reinforce `no-work-on-moogie-crm`. | New/updated rules recorded in global Total Recall vault via CLI and verified via `total-recall rules verify`. |
| 3 | **MH-BURN-03 (Tighter circuit breaker, weekly quota gate & un-suppressed alerts).** Lower `DEFAULT_BREAKER_LIMITS` (`1.5M/hr`, `8/15m`, `5 internal/15m`), add weekly quota hard-stop (`60%` default for background/retry dispatches), and ensure `>=80%` alerts are not suppressed. | Unit tests in `test/alert-sink.test.mjs` / `test/breaker-launch-count.test.mjs` / `test/included-usage.test.mjs` pass. |
| 4 | **MH-BURN-04 (Enqueue deduplication, blocked-workspace guard & `cancel` SIGKILL escalation).** Deduplicate active/waiting jobs by `(workspace, normalized task)` and block `moogie_crm` in `src/usage-queue.mjs`; escalate `cancel` `SIGTERM` → `SIGKILL` after 10s grace in `src/control.mjs` / `src/termination.mjs`. | Unit tests in `test/queue-reorder.test.mjs` / `test/cancellation.test.mjs` pass; full `tr-plugin-meta-harness` suite passes. |
| 5 | **MH-BURN-05 (Repairable landing gate handling).** Prevent landing gate failures on fixable checks (like missing `dist`) from discarding completed worker branches as unrecoverable. | Unit test in `test/closeout.test.mjs` / `test/gate-repair-owner.test.mjs` passes. |
| 6 | **MH-BURN-06 (Worktree/branch audit & direct execution of real open fixes).** Audit all lingering worktrees and `meta-harness/*` branches (`maintenance --branches`); directly finish `tr-plugin-auth` (`--remove-dead` removal), `portfolio-site` (`5cc2078b` Publisher fix + blog article verification), manual `HANDOFF.md` cleanups (`dd`, `festech.live`, `portfolio-site`), and remaining verified-open Group D/E items — updating each repo's Project Manager tracker & Action Log. | Every valuable commit landed, orphaned worktrees audited (0 lost commits), both blog articles live HTTP 200, all 4 Wave-1 plugins pushed, and Project Manager trackers updated. |
| 7 | **Phase A1 / MH-OPT-01 (P0 — Harness Enable/Disable CLI, Live Quotas & No 60% Hard Stop).** Remove 60% weekly hard-stop (`maxWeeklyUsagePercent: null`) in `src/alerts.mjs`; clear stale `claudePlan`/`claudeToken`; add `meta-harness harness enable\|disable\|list` (default `agy` ON, `codex` OFF, `claude` OFF); query OpenRouter + `agy`/`codex` live automatically; never classify `agy` startup timeouts as `needs_auth`; broadcast Mac mini quota snapshot across Mesh. | `harness list` shows `agy` enabled, `codex`/`claude` disabled; `alerts check` has no 60% hard stop; live balances queried automatically; focused tests pass. |
| 8 | **Phase A2 / MH-OPT-02 (P0 — Pre-Submit Instant-Return Dedup, Bounded Discrete Tasks & Retry Cap).** Check running/waiting/30m-recent jobs at the top of `orchestrate` and return existing job ID immediately (`deduplicated: true`); upgrade `assertSingleRepoScope()` → `assertBoundedDiscreteTask()` (reject ≥2 unrelated repos without `--peer-workspaces` and unbounded/multi-phase prompts); cap `usage-retry` at 2 attempts and fail fast pre-spawn if no enabled harness is ready. | Focused unit tests in `test/queue-reorder.test.mjs` and `test/orchestrator.test.mjs` pass. |
| 9 | **Phase A3 / MH-OPT-06 (P0 — Zero Leftover Worktrees & Zero Orphaned Jobs).** Commit WIP on incomplete tasks, resume/repair on branch until merged to `main`, always remove worktrees on exit, auto-reconcile dead-PID zombie jobs, and resolve/remove the 2 lingering temp worktrees (`total-recall`, `portfolio-site`). | 0 leftover worktrees, 0 orphaned zombie jobs; focused worktree/job reconciliation tests pass. |
| 10 | **Phase B1 / MH-OPT-03 (P1 — Action-scoped context capsule & non-blocking rule activation).** Prune 43 stale / 29 orphan policy entries, action-scope universal rules (`<1,800` tokens for `read,edit,test`), and add local deterministic contradiction fallback in `total-recall/src/core/rule-contradiction.mjs`. | `total-recall rules audit --json` shows `<1,800` tokens on `read,edit,test` and 0 stale/orphan entries; `remember` activates cleanly under breaker hold. |
| 11 | **Phase B2 / MH-OPT-04 (P1 — Fast one-shot CLI, race-free preflight & cached quota).** Guard `vault-cache.mjs` `fs.watch` behind `TR_LONG_LIVED=1`, bump `CALLER_WINDOW_MS` (`15s` → `60s`) and `DEFAULT_MAX_AGE_MS` (`30m` → `2h`), and cache `meta-harness quota` for `60s` skipping blocked/uninstalled probes unless `--all`. | `tr-preflight` drops below 5s with zero watcher noise; `meta-harness quota` drops from 26s to <3s cached. |
| 12 | **Phase B3 / MH-OPT-05 (P1 — Hook false-positive fixes & plugin runner timeout matching).** Fix `preflight-gate.mjs` `-C` git-grep, quoted `mesh exec`, `env -C` `callerArguments()` offset, and Rule 7 skill-gate scoping; match plugin subcommand `timeout_ms` past leading flags (`-C <repo> push` → `600000ms`, then push `festech.live`); bump `tr-plugin-deploy` release timeout to `1200000ms`. | `total-recall git -C festech.live push` succeeds without 30s kill; `env -C` preflight ack works; sanctioned `git -C ... grep` and `mesh exec` pass gate; focused tests pass. |
| 13 | **Phase C / MH-HARNESS-06 (P1 — Per-Harness Plugin Sole Ownership & Core Purge).** Store each harness's enabled/status/plan/quota in its own `tr-plugin-<harness>` SSSS state, route Metaharness exclusively through `src/harness-providers.mjs`, publish & install all harness plugins across Mac mini/Cloud/MacBook, and delete legacy built-in harness code from `total-recall` core and `tr-plugin-meta-harness`. | Every harness operates solely from its plugin across the fleet; legacy built-in harness definitions deleted; full suites pass. |

## Per-harness plugin migration plan — December 14, 2026

| Order | Work | Exit evidence |
| --- | --- | --- |
| 1 | **MH-HARNESS-01 (Baseline & `agy` fix).** Fix `agy.mjs` fail-open `deny` + `ui`/`meta` tool classes, fix `maintenance.test.mjs` schedule assertion, delete stale remote branch `codex/orchestrator-improvement-intake`, and pass full Mac mini `code-quality` gate. | `test` (922/922) and `ssss-validate` exit 0; live `agy` hook blocks denied calls and allows `update_focus`/`update_steps` with zero dialogs. |
| 2 | **MH-HARNESS-02 (Contract & Dynamic Discovery).** Ship `src/harness-providers.mjs` and `capability/harness-plugin-kit.mjs` in `tr-plugin-meta-harness`; wire `gate-adapters/index.mjs`, `worker.mjs`, and `documentation.mjs` to discover installed harness plugins first; wire Total Recall `connect.mjs` and `harness-hooks.mjs` to consume plugin-provided surfaces. | Unit & integration tests prove a plugin exporting `manifest.harness.provider` overrides built-in gate, execution, connect, and doc definitions cleanly. |
| 3 | **MH-HARNESS-03 (Upgrade existing plugins).** Add `manifest.harness` + `src/harness-provider.mjs` + `preferences`/`workflows` to `tr-plugin-dsh`, `tr-plugin-hermes`, and `tr-plugin-openclaw`. | Each plugin passes `record.mjs`, `code-quality`, and dynamic discovery by Metaharness. |
| 4 | **MH-HARNESS-04 (Tier 1 harness plugins).** Create `tr-plugin-agy`, `tr-plugin-claude`, and `tr-plugin-codex` with full official-doc hook coverage (`PreToolUse`, `PostToolUse`, `SessionStart`, `PreInvocation`/`UserPromptSubmit`, `Stop`), preferences, workflows, Home UI, and `SKILL.md`. | Each plugin passes `record.mjs`, `code-quality`, live hook verification, and global brain registration. |
| 5 | **MH-HARNESS-05 (Tier 2 & Tier 3 harness plugins).** Create `tr-plugin-grok`, `tr-plugin-cline`, `tr-plugin-pi`, `tr-plugin-muse`, `tr-plugin-goose`, `tr-plugin-aider`, `tr-plugin-openhands`, `tr-plugin-ollama`, `tr-plugin-cursor`, `tr-plugin-devin`, `tr-plugin-replit`, and `tr-plugin-lovable`, verifying each against its cached official docs. | Every supported harness has its own passing plugin and dynamic discovery covers the full fleet. |

## Execution order — December 12, 2026

Use [the tracker](META_HARNESS_UNIFICATION_PROJECT_TRACKER.md#current-priorities--december-12-2026) to assign each slice and record its evidence. Perform Metaharness maintenance directly in the owner repository. Retain the operator's hold on automated dispatch until explicitly lifted.

| Order | Work and prerequisites | Exit evidence |
| --- | --- | --- |
| 1 | **MH-VERIFY-01 / MH-GATE-01.** Baseline recorded. Repair native SSSS event verification against the actual Mac mini host contract. Investigate the cancellation-prefix failure under full-suite conditions in parallel. | Sealed and legacy fixtures prove the declared supported paths, corrupted chain or semantic evidence fails, and the original cancellation case succeeds in the full suite with its retained work and terminal receipt intact. The configured `test` and `ssss-validate` gates both exit 0 on the reviewed revision. |
| 2 | **MH-ENTRY-01 / MH-INTAKE-01.** Inventory the actual CLI, detached, HTTP and Mesh submitters. Design verifiable owner admission and confirm what each exception must carry before removing it. In parallel, implement **MH-ADOPTION-01** attempt-level execution attribution. | Focused admission cases prove unrelated interleaved work, unverified claims and stale peer requests cannot launch. Authorized paths preserve job ID and result shape. Status fixtures distinguish initial refusal, actual alternate success and incomplete legacy evidence. |
| 3 | **MH-RECOVERY-01.** Exercise one saved parent through safe quota or review recovery and one deterministic gate hold. Use disposable fixtures first. Keep real retained jobs read-only until their current state and authorization are confirmed. | The original parent keeps plan, completed steps, branch, review constraints and limits. A reconnecting caller can read the latest hold or terminal reason. Uncertain writes stay held, a changed unsafe candidate cannot land, and retry does not relaunch completed work. |
| 4 | **MH-STORAGE-05.** In parallel with admission and recovery, measure the current Codex user task, rules and evidence sizes and verify the installed Core/native acknowledgment contract. Then implement the supported split with compatibility fallback. | Protocol and installed smoke evidence cover initial delivery, an unchanged revision, changed context, resume, fork, compaction and quoted evidence. The same mandatory context is recoverable after fallback. The planner stays ephemeral. |
| 5 | **MH-STORAGE-06.** Inventory managed history, validate ownership joins and implement a dry-run policy while the delivery change is underway. Establish archive/restore support and approval before applying retention. | Repeatable counts, per-class eligibility and explicit skip reasons. Restore is demonstrated with disposable data. Active, held, resumable, interactive and unclassified records stay protected. |
| 6 | **MH-OPS-01 / MH-STORAGE-07.** Once the relevant gates and admission checks pass, verify the approved candidate release with the owner workflow and stage it on an authorized peer. Treat release propagation and dispatch activation as separate decisions. | Record exact gate, review, remote, package and per-node evidence. Verify status, admission, recovery and relevant maintenance receipts independently. A controlled read-only provider smoke requires authorization and records the actual native receipt. |
| 7 | **MH-HISTORY-01.** Close historical items by matching evidence to each current acceptance check. Follow up with Core, Code Quality, Operator Alerts, or another owner where their change is required. | Each remaining older item has an owner and current acceptance or a linked successor. Archived incident counts and retired version targets stay dated. |

## Managed session storage and instruction efficiency plan

1. Inventory registered and physical checkouts, unique branch changes and current dirty main work. Integrate directly relevant prior work first; validate core incremental delivery in an isolated checkout, then fast-forward only if safe.
2. Enable disposable Codex planner sessions through the existing ephemeral driver without altering worker persistence, goal checks, included-plan policy or operator budgets. Test wire contract and quota failover; record receipts.
3. Verify native context separation and same-session acknowledgments using installed protocol and Core integration tests. Measure context by component; avoid duplicate compiled rules and query the original goal rather than boilerplate. Keep required rules and evidence available and correctly scoped.
4. Implement managed-session inventory and receipt-aware dry-run retention with documented native deletion/archival semantics and reversible backup. Prove active and resumable session protection; measure filesystem savings separately from logical bytes.
5. Run focused tests and the full project gate in the sanctioned Mac mini checkout. Record the controlled native smoke and authorized release independently.

## Verify operator-approved same-family reviews

Exercise an authorized Codex reviewer in a fresh read-only snapshot and retain the default family exclusion. Replay a pre-dispatch hold with its original checkpoint and verify that uncertain work retains its hold. Confirm manifest and skill coverage, then verify the installed operation against the existing owned jobs.

## Verify queued job names

Exercise legacy queue rows, a new capacity hold and its retry, redaction, and the Jobs API response. Verify the installed CLI against existing queue records after release.

## Owned follow-ups and repeated alerts

Verify that automatic subtask handoffs and queued pipeline holds skip delivery. Verify that terminal outcomes opt out of responder dispatch and retain their IDs across retries. Run the notification, coordinator, cascade, and orchestration tests through the sanctioned Mac mini workflow.

## Verify routing and release closeout

Verify that a reused PID does not consume an admission slot, receive a cancellation, or select an unrelated saved session. Exercise the retained attempt and mirrored owner receipt through the normal job APIs.

Exercise plan-first routing, reject another OpenRouter harness or DSH model, and verify full-gate ordering and recovery from a publication failure. Read back Git and registry state for the sanctioned release.

## Verify AH-18 read-only host admission

Exercise a new contained read-only dispatch, an already-held read-only dispatch, and a writing dispatch while the host reports saturation. Check that the first two start and the writing dispatch still returns a durable hold. Verify mesh candidate ordering and that an ambiguous peer launch never starts a local duplicate.

Cover both a new and previously held dispatch with the legacy tools-off setting at high load. Verify shared CLI access at native dispatch. Use a fresh release version to distinguish the corrected package from the intermediate version previously installed directly from Git.

## Verify saved-work quota failover

Verify that a quota-held read-only replay retains its schema, timeout, token limits and original job ID on a different admitted subscription. Test the authorized paid fallback, explicit included-only behavior, and worker-side admission refusal without executing a job.

Concurrent queue retries exhausted the Mac mini's headroom and competed to write the same durable queue. Keep fresh read-only admission independent of host load. During automatic drain, use the node's existing worker count to pace already-queued read-only retries and keep their recorded reasons. Verify that a failed preflight preserves the replay and concurrent state conflicts are retried from the latest ledger.

1. Cover a saved Claude session hitting quota and an authenticated Codex route selecting its own exact model. Assert the original parent and Git base and checkpoint survive.
2. Cover a fresh review route after a quota refusal, Fable exclusion for Lesson Review, and a set of held siblings taking turns under the workspace claim.
3. Verify Mac mini gates and inspect the installed runtime and original job receipts.
4. Record the stated discretionary reset count through the owner CLI. Verify source, timestamp and all provider-reset fields in both command surfaces without resetting an account.
5. Verify cold Codex inventory is resolved after admission in the same route.

## Verify Claude model selection

1. Cover Haiku preference, Opus admission and Fable exclusion at review selection and dispatch.
2. Cover Fable exclusion on the first automatic attempt and admission as a later eligible fallback or explicit choice outside review.
3. Run the affected review, routing and dispatch suites on the Mac mini without starting a provider turn. Record the finished time and installed verification.

## Lesson Review handoff implementation

1. Add keyed submission and expose terminal evidence through the jobs service.
2. Preserve workspace, billing, approval and publication controls across planner, execution and recovery.
3. Verify duplicate submission, permission and workspace constraints, review-only closeout and result retrieval through existing tests on the Mac mini.

## Release gate fixture repair

## Saved-session retry implementation

Use the existing orchestration outcome and queue review state. Test both immediate resume and durable retry, and assert that the saved branch and earlier successful stages survive. Verify that a viable saved session and a quota hold still work.

1. Apply isolated Decision fixtures to pipeline cancellation and restrict the cascade review fixture to its single candidate.
2. Re-run the two reproduced cases and their owning test files on the Mini, then verify the integrated source through the full gate before activating the cloud plugin.

## Account model discovery and Decision provenance (R57)

1. Verify the assigned branch and already-landed planner fixes. Reconcile the previous stopped attempt, baseline installed inventory and Decision receipt, and cached official source contracts.
2. Correct executable lookup. Add bounded per-source discovery, precise error statuses, snapshot write and readback verification, and the AGY-only freshness path. Preserve independent refresh outcomes and original last-good timestamps. Keep genuine sources and existing Automations placement.
3. Use verified exact IDs at selection and launch. Carry inventory provenance into Decision and its route/run receipts. Diagnose provider response timeout separately. Exercise cold, stale, missing and failed inventory, expiry, path handling, exclusions, readback and serialized Decision state on the Mini.
4. Verify genuine source refresh and Decision selection through the owner CLI, then verify normal orchestration and included-plan AGY launch through the controlling orchestrator. Coordinate additive docs with the t1 track. Hand the candidate to the controlling harness for independent review, integrated gates, commit, landing and release. Verify installed versions, receipts and terminal evidence after integration.

5. Exercise Claude Code’s native SDK initialization without starting a turn. Use its resolved exact IDs for Claude candidate and prelaunch support. Keep models requiring usage credits outside included selection and refuse unknown native inventory.

## Public package project labels — 2026-12-03

Remove the alias, verify a generic CRM repository label and existing plugin labels, then gate and publish the owner patch. Regenerate Core's bundle through its pinned sync and rerun its shipped-path check.

## Two-fault remediation revalidation (R56) — execution plan, 2026-12-04

1. Re-read audit A-144/A-145, R56, the architecture boundary, and the existing append-only action log. Preserve baseline commits `2f2a02fa97323ea0fcbfd0f83f1bff5d4521a4cf` and `81dc58ed2f24ac15fd4af01937844f2aafb223aa`, and preserve unrelated work.
2. Audit the current owner source and focused tests: `hermesAdapter.install/verify`, `cursorAdapter.install/verify`, `gateLauncherScript`, `writeGateLauncher`, `installAll`, `HARNESS_UPDATERS`, and `updateHarnesses`. Treat `inspectUpstreamFleet` as observation only. The source already includes the planned launcher and updater, so identify a concrete remaining gap before changing either path.
3. Read the installed plugin's current maintenance, version, and adoption receipts for the selected reachable nodes. Confirm the actual Hermes and Cursor hook configuration, launcher presence, and process reload state. Keep source behavior, installed package state, and remote rollout as separate findings. Do not perform an install, real update, gateway restart, or deployment as part of the read-only audit.
4. If runtime evidence reveals a source defect, make the smallest owner-path correction only after updating this five-file plan. Add or adjust focused tests for the demonstrated failure while preserving each harness's payload and native denial contract, updater-specific ownership, bounded deadlines, successful version readback, and per-row outcomes.
5. Run the focused suites and declared repository gates on the Mac mini against integrated source, then verify the real entry points: the two installed hook adapters and `maintenance --harnesses`/`upstream`. Compare receipts before and after; a dry run, fixture, or source check cannot prove a real update or rollout.
6. Obtain independent review and hand the completed changes to the controlling orchestration for its authorized landing. Verify its terminal evidence, exact commit and clean worktree. Do not commit, push, publish, or modify another repository from this checkout.

## Gate launcher and harness update steps — 0.5.0, 2026-11-16

## Repeated multilingual evaluation

Run two locales with three repeats per setting. Check forecast coverage, threshold accuracy, Brier score, language totals and exact live Home output.

## Per-model harness profiles

Measure two settings for each available model, pair settings on the same inference node, reuse the pinned candidate on a separate grading process, and verify the saved report and Home projection.

## Metaharness evaluation batch

Implement the deterministic fixture runner, paired-case scoring and independent verification. Prove both source revisions on the Mac mini and the held-out set on a distinct recorded peer. Inspect the saved result and record run evidence.

MH-MAINT-01. Add tests for a timed-out installer followed by another harness and for an update with missing version readback. Run the owner gates and repeat maintenance by the installed plugin.

1. Launcher for Hermes; move existing entries; tests against a real spawned stand-in command (present, missing, crashing, returning mid-wait).
2. Share the launcher and apply it to Cursor's `failClosed` hook.
3. `harness-updates.mjs` for claude, codex, agy, grok, cursor and hermes; then pi, cline, openclaw and DSH through npm, the in-use check and the pinned-runtime rule.
4. Daily task, manifest arguments, README and skill.
5. Full `npm test`; a real dry run and real updates on the Mac mini; verify gates afterwards.
6. After release: the cloud node receives the plugin, maintenance moves its Hermes entry onto the launcher, and the gateway picks it up at its next restart.

# META_HARNESS_UNIFICATION — Development Plan

## MH-WORKTREE-01 verification

Add a shared recursive removal policy for Metaharness worktree directories. Use a regression through `removeWorktree` to check retry configuration and cleanup on the Mac mini, then run the repository gates and verify the linked runtime.

## Fleet discovery and sandbox placement

1. Fix the shared Mesh import and verify live discovery and real peer access.
2. Add read-only peer placement for registered target workspaces. Require explicit job eligibility and preserve the Mini gate boundary.
3. Connect the Cloudroom owner capability as an explicit sandbox target and verify its authenticated lifecycle, cancellation and result provenance. Run regression tests and quality gates on the Mini.

## Derived goal length steps — 0.4.8, 2026-11-16

1. Audit inherited fallback caps, explicit validation, regression specs and the four version-only edits.
2. Add pipeline/race long-task coverage and strengthen routed assertions for complete task preservation and explicit goal handling.
3. Run the full declared `npm test` in place; inspect terminal status and exact counts. Record final diff/version checks and leave changes uncommitted for the harness.

## Ancestor ACL regression steps — 0.4.7, 2026-11-16

1. Audit inherited mode checks, named-entry inspection, stat regressions and four version fields; run the baseline full suite.
2. Forward injected exec into ACL inspection, preserve numeric uid entries, refuse inspection failures, and exercise the production helper with injected stat/exec.
3. Keep the missing/failed setfacl regressions exercising setfacl, then run focused and full plain npm test in place/background.
4. Record counts, final diff/version audit and terminal handles. Remove temporary logs; leave all changes uncommitted for the harness.

## MH-AGENT-USER steps — 2026-11-16

1. Repair inherited account/ACL integration gaps and worker bundling without widening brain access.
2. Add regressions for direct job grants, root environment isolation, account parsing, runAs forwarding/continuations, CLI/manifest and per-job MCP access.
3. Pin a published host supporting benchmark capabilities, fix independent scratch setup, run targeted tests and full npm test in place/background on the Mini.
4. Record exact results, unresolved root-Linux/Decision limits and changed files. Leave commits and release to the parent harness.

> **Project Prefix**: `META_HARNESS_UNIFICATION`
> **Kanban State**: 🏗️ In Progress
> **Author**: Antigravity
> **Date**: 2026-11-02
> **Based on audit**: META_HARNESS_UNIFICATION_AUDIT.md (Complete, 14064603b9d0c871adbe3043726ff955d15d45f0)

---

## Execution contract
Derived from architecture and PRD requirements R1 through R14 and `META_HARNESS_RESEARCH_REPORT.md`. The project tracker must be updated before executing source modifications. Preserve all existing uncommitted work across Total Recall and respect repository boundaries. Follow established testing standards on the Mac mini, capturing actual command outputs and exit codes. Never perform a git push or package publication without explicit authorization from the operator.

## Phase 0 — Audit, research, baseline, and tracker migration
1. Audit the repository surface, run baseline unit test suites, and record verification outputs in durable evidence logs.
2. Conduct industry and academic research on 2026 meta-harness systems, benchmarks, cost-vs-frontier routing, multi-agent coordination, and self-learning loops (`META_HARNESS_RESEARCH_REPORT.md`).
3. Transfer all unfinished tasks and visual verification obligations from `CLI_AGENTS_CARD_PROJECT_TRACKER.md` into this project tracker.
4. Archive the superseded `CLI_AGENTS_CARD` folder with an explicit successor pointer.
Exit: Audit status complete, research report published, baseline evidence logged, and tracker active.

## Phase 1 — Immediate retirement and legacy cleansing (R2, R3, R8)
1. Execute `total-recall plugin remove sticker-generator` across project and global plugin registrations.
2. Remove sticker-generator references from default plugin lists and scaffold definitions.
3. Eradicate deprecated Google `gemini` CLI adapters and commands from Total Recall core and plugin registries.
4. Eliminate hardcoded fallback version maps and stale Node v24 directory assumptions in core harness logic.
Exit: `sticker-generator` unlinked cleanly; zero remaining `gemini` CLI definitions; `meta-harness.spec.mjs` passes 15/15.

## Phase 2 — Plugin engine unification, extensible adapters, and upstream tracking (R1, R5, R9)
1. Rebrand and unify plugin package metadata to `meta-harness` while preserving a backwards-compatible `cli-agents` CLI alias.
2. Modernize the Google agent adapter to invoke the native Antigravity CLI binary (`agy`) with modern non-interactive flags (`-p`, `--mode accept-edits`, `--output-format json`).
3. Expand built-in harness coverage to 15 harnesses and implement declarative/CLI custom adapter loading (`adapter list|add|remove`).
4. Author the upstream tracking module (`src/tracker.mjs`) to dynamically resolve installed binary versions, query registry latest tags, and parse `agy changelog`.
5. Update official documentation origins to point to authoritative references (`https://antigravity.google/docs/cli/reference` and `https://antigravity.google/changelog`).
Exit: Dynamic version detection and custom adapter registry operational; `agy` execution verified with real changelog parsing.

## Phase 3 — Vendorable Capability Brick and Universal Total Recall + SSSS Bootstrap (R4, R14)

For the 2026-12-03 documentation patch, trace session continuation, velocity admission, structured result parsing and task bootstrap to their owners. Revise the existing shipped guidance and bump the patch version across the package, manifest and skill. Run `npm test` in the assigned Mac mini checkout, review the documentation and metadata diff, and record the terminal outcome in the tracker for the harness handoff.
1. Author the zero-dependency, host-free `capability/index.mjs` and `capability/BRICK.md` exporting pure adapter catalogs, task complexity classification, cost-vs-frontier utility scoring, bootstrap envelope construction, gate cascade evaluation, and empirical scorecard aggregation.
2. Refactor Total Recall core `src/cli/harness.mjs` and plugin `src/worker.mjs` to consume the unified engine and enforce fail-closed Total Recall bootstrap (`context "<task>" --action <effect>`, `tr-preflight --ack`, plugin/command catalogs, and secret-free credential hydration).
3. Author and synchronize the bundled operational skill (`skills/meta-harness/SKILL.md` and `.agent/skills/meta-harness/SKILL.md`).
Exit: `record.mjs --scaffold` passes with zero errors and zero warnings; every harness dispatch enforces Total Recall + SSSS bootstrap and preflight receipts.

## Phase 4 — Smart Router, Benchmarks, Quotas, Coordination, Self-Learning & Alerts (R10, R11, R12, R13)
1. Implement `src/router.mjs` exposing `quota` (5-hour/7-day subscription windows, OpenRouter metered credits, mesh free RAM) and `benchmarks` (SWE-bench Pro, Terminal-Bench 2.0, Artificial Analysis API sync, and local empirical pass rates).
2. Implement `total-recall meta-harness route "<task>"` combining up-front Jev complexity classification (`decision`) with verification-gated escalation (`code-quality`).
3. Implement `src/coordinator.mjs` exposing `coordinate "<task>"` across `pipeline` (`Architect -> Implementer -> Verifier` with cross-family verification and git worktree isolation), `council`, and `race` modes, plus local agent mesh placement.
4. Implement `src/learner.mjs` exposing `learn` (post-run SSSS execution receipts, empirical scorecard updates, and friction proposals) and `alerts` (quota threshold, cascade escalation, and completion notifications via `total-recall alerts`).
Exit: Unit tests for `capability`, `router`, `coordinator`, and `learner` pass 100%; CLI subcommands verified end-to-end.

## Phase 5 — Bespoke card interface and branding (R6)
1. Author card presentation under the clean descriptive name "Metaharness" (eradicating legacy `[FLEET//COMMAND]` styling).
2. Fix card lifecycle data binding in `ui/card.js` by calling `status` instead of empty `catalog` data so `this.agents` populates immediately.
3. Add interactive views for Fleet/Quotas, Smart Router/Benchmarks, and Changelogs/Docs, plus the dynamic mesh node switcher.
Exit: Card renders real agent, quota, benchmark, and node data without placeholders.

## Phase 6 — Full verification and readiness (R7)
1. Execute the complete unit test suite in the unified `meta-harness` repository and Total Recall core.
2. Run `record.mjs --scaffold` to verify 18/18 passed, 0 failed, 0 warnings.
3. Inspect card layout rendering across 360px, 768px, and 1280px viewports.
4. Rebuild instruction surfaces via `total-recall compile` and verify clean status.
Exit: All unit and validator tests pass; visual inspections verified; ready for operator review.

## Phase 7 — Subagent Multi-Step Orchestration, Cross-Platform Threads & Cross-Model Review Engine (R15–R17)
1. Implement `decomposeTask` and `synthesizeOneWayValve` in `capability/index.mjs` with task decomposition into Explorer, Architect, Implementer, and Verifier.
2. Implement cross-platform thread store and management in `src/threads.mjs` supporting multi-platform sessions (`agy`, `claude`, `codex`, `dsh`, `hermes`, `openclaw`), branches, and statuses.
3. Implement automated cross-model adversarial code review in `src/review.mjs` with Git diff extraction, non-author model family assignment, and structured review verdicts (`APPROVE`, `REQUEST_CHANGES`, `NEEDS_DISCUSSION`).
4. Update `src/coordinator.mjs` to integrate Explorer subagent sweeps and thread tracking.
5. Expose `decompose`, `orchestrate`, `threads`, and `review` in `cli.mjs` and `plugin.json`.
6. Add the Threads & Code Review interactive view in `ui/card.js`.
7. Author comprehensive unit test suites in `test/threads.test.mjs`, `test/review.test.mjs`, and update `test/coordinator.test.mjs`.
8. Synchronize to scaffold, compile instruction surfaces, and verify all quality gates.

## Phase 8 — Re-audit remediation (R18–R23)
1. Isolate tests from live state, purge fixture rows, and restore a truthful green suite.
2. Replace fabricated benchmark and catalog data with sourced projections.
3. Restore measured auth, the credential boundary, quota-wall detection, and fleet-accurate `quota`.
4. Rebuild pipeline, race and council on worktree isolation and explicit verdicts.
5. Fix review target selection and verdict semantics.
6. Implement `route --execute --gate`, `--jev`, SSSS receipts, `learn --emit` and `alerts`.
7. Finish plugin identity: alias, stale copy, `harness` delegation, server routes, maintenance split.
8. Update the card to the new contracts and inspect it in a real browser at 360, 768 and 1280px.
9. Run every operation live, then run plugin tests, `record.mjs --scaffold`, core specs and compile.
Exit: no fabricated data; every operation verified live or explicitly reported as blocked and why.

## Phase 9 — Complete the foundation before use (R24–R28)

1. Preserve and move this entire suite/evidence into the plugin owner; archive the core location with a successor pointer and keep only a launch dependency in core.
2. Move remaining harness/runtime/process implementations from core into the plugin and migrate all callers, tests and generated references. No duplicated implementation survives.
3. Repair explicit auth opt-in, node execution, thread SSSS/locking, pipeline early exits, failed branch cleanup and verified race semantics.
4. Validate custom adapter paths/contracts and documentation; complete typed thread CLI.
5. Audit actual per-task semantic/vicinity/compaction assembly and enabled configuration. Repair evidenced gaps, bound worker bootstrap and measure useful context retained versus tokens delivered.
6. Unify executor receipts and metadata, finish real card controls/targeting, and configure actual owner quality gates.
7. Run focused regressions then the full owner/core suites and required quality gates in background on the Mini; validate scaffold/contracts and inspect the real UI. Do not use Metaharness for task work until acceptance passes. Cloudroom follows with its own audit/plan.

Parallel ownership: execution agent owns coordinator/cascade/pool/review/threads and tests; core ownership agent owns core harness/runtime/process migration plus new plugin compatibility modules and tests; root owns this plan, CLI/worker/executor/receipt/card integration and verification. Context assembly audit is independent read-only until its findings enter the owning core launch plan.

## Whole-job remote completion (R29)

1. Record A-048 and the explicit workspace/transport contract before implementation.
2. Add the shared remote-operation helper and call it before any local repository/pool inspection in route, coordination and review. Root forwards CLI cwd and supplies the direct worker's bounded timeout.
3. Preserve node, workspace, remote branch/commit and failure identity; reject missing/relative cwd and unmapped automatic remote execution without local fallback.
4. Add injected transport regressions for all three operation families, option/JSON integrity, nested local selection, timeouts, failed/malformed responses and absence of local dispatch. Run focused tests in background on the Mini and report exact limits; no live Metaharness job is authorized during repair.

## Release hardening (R30)

1. Fix `learn --emit` and `--jev` against their real owners and verify both live.
2. Add termination cleanup, the asynchronous gate, whole-job budgets, bounded prompts and receipt safety, each with a regression test.
3. Read plan-only routes from the selected node.
4. Verify gate-failure escalation live, then re-run the owner suite, quality gate, scaffold record, scaffold sync and the full core suite.

## R31 execution

1. Review and test `installAll`, the manifest block and the run marker already written, then commit.
2. Resolve authentication state for `agy`, `dsh`, `pi` and `hermes`, and the `openclaw` version report.
3. Document routing and enforcement in the README and skill.

## R32 verification gate

1. Use the current baseline and existing live evidence to separate source failures from obsolete fixtures.
2. Add the target-aware runtime SSSS verifier and named npm gate. Exercise real thread/receipt storage and validate canonical mutation evidence with negative cases.
3. Correct the live-owner guard fixture alongside the core ownership repair. Verify the gate directly and through the owning Code Quality configuration, then repeat the owner suite and scaffold record on the Mini.

## R32 execution

1. Implement the shared inspection, concurrent probes and on-demand fleet and balance reads, with regression tests.
2. Measure `route` through the real CLI before and after.
3. Remove the subagent gate declaration.

## R33 execution

Add `warnings` and warned `emit` to all eleven adapters with tests, then correct the six install targets, one harness at a time from its documentation. Accept only a hook seen firing, or report it as not proved.

## Metaharness CLI and runtime acceptance — 2026-11-05

1. Reconcile the capability declaration with the importable surface, then pack and verify exactly what the host will install.
2. Run direct, coordinator and remote failure cases in disposable checkouts. Collect final thread/exit/gate receipts with target and source identity. Recheck installed adapter warnings and upkeep receipts independently.
3. Verify command discovery, permission metadata and card wiring only after the owner operations pass.

For MH-B03, align the manifest and worker deadlines, discard unneeded command transcript events within a bounded stream, and parse native permission denials. Verify the worker using a real child process emitting large JSONL command output, test denied permission frames and ensure the installed CLI still dispatches through the native agent.

For MH-R3a, capture the native expiry response and a fresh login status. Extend the shared failure classifier and return the same auth failure kind when the login probe rejects a supported account. Test both paths and read back an existing misclassified receipt through the existing learning logic. Verify with the owner suite on the Mini, an installed signed-out dispatch, and a real scoped Claude command after subscription reauthorization. Record those checks separately.

## R34 live thread view

1. Reuse Metaharness thread identity at the execution entry points. Link agent attempts at start and record outcomes and finish times for success, failure, cancellation and interruption. Carry the owner identity through background and remote execution. Check compatibility with older records.
2. Expose bounded read-only thread status through the existing authenticated plugin command path. Verify the read operation with read access and verify that mutation commands still require write access.
3. Connect **Open plugin** to a full page inside Total Recall using existing plugin detail and workspace rendering. Add the owner-defined Metaharness view with an expandable thread list and live agent status.
4. Run a real managed thread in an isolated project. Observe the parent and child as active, then confirm that the same child row reports the outcome and finish time after completion and reopening. Exercise a failed or cancelled child, a remote node with unavailable status, and the card link for a second plugin. Record the CLI and browser evidence separately.

## R35 OpenClaw gate

Adapter code loads on every gate call for every harness, so it changes on a staged copy (`anti-patterns-4a2dc209`).

1. In a staged copy of this repository, write the plugin (`openclaw-plugin/`), rewrite the adapter, add `removeAll`, and write the tests: real child processes for the plugin, and a real `openclaw plugins install` in a throwaway state folder, skipped only where no OpenClaw app is present.
2. Run the plugin's whole suite on the staged copy.
3. Swap into the live checkout with a health check through the real gate for two harnesses, and restore on failure.
4. Core: `removeHarnessHooks` called from `uninstall`, with a spec, staged the same way. Update `docs/guides/preflight-gate.md`.
5. `tr-plugin-openclaw`: `status` reports the gate and exits 1 when it is missing.
6. Raise the version, sync the scaffold, and run `check:plugin-versions`, the install check, both suites and the gates.
7. Install through `total-recall preflight install --harness openclaw`, apply to the gateway, and run a real agent turn. Read the outcome from the gate log, confirm the gateway and Telegram bot are healthy, and only then mark the adapter `enforced`.

## R36 managed adoption

1. Add exact maintenance admission and public dispatch validation. Cover native launch alternatives, reserved dispatch keys, and denied preflight results.
2. Forward simple remote dispatch over the recorded mesh path into the target's installed plugin, with an explicit absolute workspace, bounded stdin, and no fallback. Verify success and failure preservation.
3. Add a read-only local and fleet adoption report. Keep login, hook evidence, launch receipts and node availability independent. Document its command and evidence limits.
4. Run focused and full owner gates on the Mini. Read the report from the installed link and probe reachable peers. Record exact peer versions and which evidence remains unavailable before any rollout decision.

## R37 Included usage and deferred jobs

1. Verify the real Console grant, key identity and billing controls without a completion call. Keep the binding disabled if any evidence is unavailable.
2. Add the SSSS policy and queue to the owning plugin. Apply the allowlist and quota guard at dispatch and routing, require matching policy at the destination, and prevent quota escalation.
3. Use the native Codex read-only account protocol. Recognize the documented Claude exhaustion response and keep exact evidence where possible. Allow retry of an eligible job through the same admission path and require review where a previous write or orchestration might have side effects.
4. Verify missing and changed key handling, Codex auth and quota, paid adapter exclusion, queue persistence, replay protection and remote refusal on the Mini. Enable only the provider paths with verified live billing. Record fleet rollout separately.

## Approved mesh rollout

1. Align the owner package and manifest at 0.3.5 and run the full owner gate on the Mini. Package only release files from the verified commit.
2. Transfer and verify the artifact through the mesh. Stage runtime dependencies and verify native plugin loading and included policy before switching live paths. Preserve rollback for each prior install.
3. Verify the live CLI, included-usage policy, adoption, and cloud startup before retiring temporary staging files. Check plugin resolution in the actual target workspace and retarget any confirmed stale aliases. Repeat reachability checks and document devices without a CLI transport. Record native hook and launch receipt evidence separately.

## Automatic memory handoff (R38)

1. Record the previous live outcomes and the current Mini owner baseline. Validate the audit before editing the worker.
2. Consume the Total Recall capsule's evidence offset and quote the excerpts beside the current request. Retain required rules and the CLI inventories. Verify the previous JSON shape and forged permission text in evidence.
3. Run the owner gates on the Mini. Compare exact value and source across managed and native turns, then repeat after a persisted native compaction boundary. Record runtime evidence in the launch plan.
4. Align the staged owner package and manifest at 0.3.6. Sync that version into the Total Recall default scaffold after the owner checks.
5. Exercise a malformed in-range offset and reject it before preflight or agent launch. Recheck the actual owner bundle and regenerate its scaffold pin.
6. Verify current corrections against stale retrieved evidence by keeping the request last. Prove the native write and then verify both blind probes through the same staged worker.

## Two-Mac authentication repair (R39)

1. Confirm the MacBook's loopback target, serving Auth store and rejected client token. Verify a scoped replacement with a read before configuring it through Connect, then verify again with the saved configuration.
2. Request one native ChatGPT token refresh on the MacBook. If the provider requires fresh sign-in, use the documented native flow. Read the included allowance again and dispatch a minimal read-only turn on each Mac.
3. Verify Claude grant availability in the plan and Console. When visible, validate the grant expiry, billing controls and key hint before binding it through each host's Auth store. Require native managed receipts before marking Claude ready.

## Native Claude Max admission (R40)

1. Record the operator's included-only rule, compare native auth on both Macs, and verify current Anthropic plan billing and credential precedence.
2. Add subscription binding and dispatch with the existing SSSS policy and worker. Use the same read-only credential check for route visibility, and keep legacy key verification and quota deferral.
3. Gate on the Mini with focused coverage for subscription, wrong accounts, overage proof, key isolation, and legacy bindings. Verify the provider switch, sign in the MacBook if needed, then run one managed Claude turn on each Mac and read back the receipts.

## Fleet coverage, OpenRouter admission, and tool output (R41)

1. Inventory the supported native installers, host prerequisites, provider defaults, Auth bindings and running gateways. Verify keys at OpenRouter through Auth and install missing supported runtimes.
2. Add operator-owned OpenRouter bindings and enforce their provider on the destination. Keep automatic routing and included quota deferral isolated from this route.
3. Preserve bounded native tool results for Codex and Claude. Exercise completed, failed and absent tool events and check that credential output is redacted.
4. Run the Mini gates, stage the same plugin on reachable peers, and switch verified links atomically. Preserve existing healthy services and verify both the shared and repository entry points.
5. Run read-only tool calls through the normal launcher on each Mac. Verify live OpenRouter runs for enabled adapters, check gateway health and record unsupported and unavailable nodes.

## Tool output across the approved OpenRouter adapters (R42)

1. Consume each native tool-result contract and cap and redact the user-visible output. Verify failed calls, unmatched requests and a missing transcript.
2. Repair cloud documentation readiness and let the OpenClaw owner resolve its Linux user service without relying on shell initialization.
3. Run the Mini gates, activate the staged release on each reachable CLI host and use read-only native tools to verify the dispatch output and destination receipt.

For R43, test background results with existing process state and test Git tree discovery under a REST limit. Stage the gated release and verify a real background Read and a complete cloud DSH documentation refresh.

Exercise a Pi stream with large intermediate snapshots and small native results, then repeat the failed Mini background Read through the installed build.

Read the completed peer logs again and confirm the initiating process list reflects the terminal results.

## Default Chat handoff (R44)

1. Declare separate read and write commands and bind the preference to the existing host SSSS state store.
2. Verify target resolution for unset, single and multiple brain selections, an unavailable saved adapter, and invalid launch URLs.
3. Author the root design and Chat handoff chunk. Validate the design, chunk registry and packaged file list.
4. Verify the owner suite and SSSS state gate on the Mac mini in an isolated worktree. Keep runtime activation and provider execution separate from checkout verification.

## Native Home and complete workflow catalog (R45)

1. Inventory the dedicated candidate-linked owner and review the verified Chat and SSSS interfaces.
2. Replace the card and card-only checks with a useful native Chat settings Home and complete the root design. Keep the owner CLI contracts and the Auth declaration.
3. Hand-author the 11 workflow blocks and verify all 40 manifest operations are covered. Verify safe field bindings using local owner commands, an isolated setting and existing route preview evidence.
4. Run the owner's test and SSSS state gates, the candidate creator and SSSS validators, package inspection and an isolated browser bridge check on the Mini. Verify Home load, explicit Save and invalid URL handling without launching Chat or a managed run.

## Focused operator blocks — 2026-11-08

Author distinct blocks for harness routing, inclusion, quota, documentation and run evidence. Validate them through the installed owner and run the package's existing tests. Exercise safe installed workflows and record separate evidence for any unavailable provider path.

## Running job cancellation (R44)

1. Add shared cancellation state and stop the owned process tree before cleanup. Block further cascade attempts and pipeline stages.
2. Keep the current changes on their branch, remove worktrees, then record cancelled progress and the final job result.
3. Record job PIDs and add `cancel` to the CLI and manifest by hand. Resolve job prefixes and reject finished or unknown jobs.
4. Test real signals against fake harness processes, including a live cancel and a finished job. Run all of `npm test`. Tick A-111 and A-112 only after their specs pass. Do not commit or push.

## Job session control (R45, A-115)

1. **S1 Control channel and events.** Job inbox (`jobs/<job>.inbox.jsonl`), inbox tailing in the worker, `ack` events, new event kinds in `normalizeFrame` and `watch`. CLI: `reply`, `approve`, `interrupt`, `goal`, by hand in plugin.json. Remote delivery through `mesh exec`. Specs: a fake driver receives each command in order and acknowledges it; a remote command is routed to `mesh exec`.
2. **S2 Claude stream driver.** `src/session/claude.mjs`: stream-json in and out, session id and name, limits, effort, fallback model, schema, hook and subagent events, capability read from `system/init`, interrupt by control message or SIGTERM. Specs with a fake `claude` that speaks stream-json, including a reply mid-turn and an interrupt.
3. **S3 Codex app-server driver.** `src/session/codex.mjs`: JSON-RPC client over stdio, thread and turn lifecycle, `turn/steer`, `turn/interrupt`, `thread/fork`, `thread/goal/set`, `thread/name/set`, server requests to `approval`/`question`, usage, plan, diff and reroute notifications. Specs with a fake app server.
4. **S4 Resume driver.** `src/session/resume.mjs` for all other adapters: send = stop and resume with the message; capabilities report the path. Specs with a fake one-shot harness.
5. **S5 Metaharness MCP server.** `meta-harness mcp` with `ask` and `approve`; wiring for Claude (`--mcp-config`, `--permission-prompt-tool`) and Codex (`-c mcp_servers…`). Approval policies `auto|operator|rules`. Question timeout. Specs drive the server over stdio.
6. **S6 Goal, limits, structured result.** `--goal`, `--max-turns`, `--max-budget-usd`, `--max-tokens`, `--result-schema` on route, coordinate and dispatch; goal-check turn; limit interrupt with `failureKind: 'limit'`. Specs: unmet goal fails with `remaining`; a limit stops the turn without escalation.
7. **S7 Fork and resume.** `fork <job> [--at <turn>]`, `resume <job> "<text>"`, on the job's branch. Specs with both fake drivers.
8. **S8 Review before push.** Cascade runs a cross-family review after the gate and before A-113's push; blocking findings fail the attempt. Specs with a fake reviewer.
9. **S9 Dispatch switch and shipping.** `dispatchAgent` uses the drivers; the executor ships `src/session/` with the worker to remote nodes. Specs: a remote dispatch bundle imports only Node built-ins; existing 252 specs still pass.
10. **S10 Live check.** On the Mac mini, one real Claude job and one real Codex job: send a reply mid-turn, answer a question, interrupt, fork; record evidence. Update the skill (`skills/meta-harness/SKILL.md`) with every new command.

## Plans in every agent checkout (R46, A-116)

1. Link untracked `docs/projects` into each checkout in `createWorktree`; unstage it in `commitAll`. Specs: an ignored plan folder is visible in the checkout and absent from the commit; a tracked one is unchanged.

## A-118 — Durable reviews, scheduled quota alerts, clean thread history

1. Review store. 2. Quota alert task. 3. Remove `learn --emit`. 4. Fixture thread cleanup with record.

Source implementation uses an append-only native SSSS review ledger, the existing daemon task scheduler and a one-time atomic thread cleanup. Fixture specs cover independent review retention, failed review writes, exact task placement, all 19 documentation sources, owner failures, emit rejection and cleanup records. Live placement and live cleanup require a separate operation outside this checkout-only job.

## A-117 — Maintenance placement and documentation coverage

1. Assign every selected-node manifest task at setup, including `maintenance --models` and `alerts check`. Preserve unrelated placements.
2. Attempt all stale documentation sources and report failures. Continue documentation after setup or gate errors.
3. Verify with isolated fixtures and the full repository test command. Do not install or change live node state in this job.

## Enforced gates and route-to-session binding (R44; next routed implementation)

1. Complete the blocked operational work through Total Recall: update `invariants-4485a577` and save the under-300-character global anti-pattern recorded in the tracker, then refresh context. Inventory enrolled CLI nodes through `mesh`; on each named peer run both enforce setters and read `preflight mode` back. Record observed settings separately from attempted commands. The current sandbox cannot write the global vault or unlock mesh auth; do not bypass those boundaries or SSH the Mini into itself.
2. Add the A-100 regression cases before implementing the binding. In core `src/core/preflight-receipt.spec.mjs`, prove structured selection/task/session persistence, freshness, isolation, legacy rejection and failed writes. In `src/core/preflight-gate.spec.mjs`, prove mismatched harness denial and matching harness allowance, the dispatch/read/review allowlist, owner-health fallback and preserved raw-commit ownership denial. In `src/cli/preflight.spec.mjs`, prove actual harness/caller correlation and that merely permitting or failing a route command creates no authority.
3. Implement the core writer/readers in `src/core/preflight-receipt.mjs`, completion correlation and canonical identity wiring in `src/cli/preflight.mjs`, and the comparison/allowlist in `src/core/preflight-gate.mjs`. Replace `markRouted`'s timestamp-only authority; remove pre-tool route stamping. Do not expose an arbitrary selected-harness assertion as a trusted receipt setter.
4. Update owner `cli.mjs` and `src/router.mjs` to publish the successful result through the core-owned contract. Update `src/cascade.mjs`, `src/dispatch.mjs` and `src/worker.mjs` to carry a verified binding for each actual managed attempt and destination; reject public trusted fields in `src/dispatch-request.mjs`. Extend `test/router.test.mjs`, `test/cascade.test.mjs`, `test/dispatch-admission.test.mjs`, `test/completion.test.mjs` and `test/gate-adapters.test.mjs` for failed selection, handoff, escalation, spoofed fields and native denial output.
5. On the Mini, run the configured owner and core gates through code-quality and inspect their actual reports. Exercise selected Codex/current Claude and the inverse through real installed hooks: read/review/dispatch remains possible, working tools are denied, and the dispatched matching harness can work. Confirm raw `git commit` remains denied without executing a commit. Record unsupported hooks and unknown identities explicitly. Deployment and cross-repository implementation belong to the next authorized routed task, not this planning checkout.

## MH-DEPS bounded verification (2026-11-15)

1. Complete source audit and baseline, append all existing owner five files before spec edits.
2. Add focused bootstrap ordering, dependency failure and actual disposable preflight npm install/run regressions; bind the host through TR_PACKAGE_ROOT/public installed package resolution, never a developer path.
3. Run focused background tests on the sanctioned Mini, inspect actual results and fixture cleanup; commit only specs and these owner docs if no source gap exists. Parent owns integration/full gates/release.

### MH-DEPS owner integration steps — 2026-11-15

1. Preserve dirty baseline and fast-forward c506a65 onto actual main (done).
2. Run declared npm test in background on the Mini, inspect actual exit and complete output; clean owned fixture effects.
3. Commit only owner integration documentation/evidence, push main through Total Recall Git and verify remote HEAD. Keep 0.4.5 and unrelated dirty files; parent owns final core checker/bundling/publication.

## Agent-user security completion — 2026-11-16

1. Preserve inherited cherry-picks and the existing OpenWiki removal; inspect baseline suite and cached official references.
2. Discover/protect nested git metadata and strengthen pointer identity/byte checks; include the guard in portable bundles.
3. Preserve and report refused direct/cascade checkouts without subsequent root git calls; cover tampering, ordering, inside/outside common directories, newly created nested metadata and unchanged default behavior. Correct README's inherited writable-common-dir description.
4. Run focused tests and final full npm test in place/background; record actual counts and diff checks. Retain 0.4.6; no commit/push/publish.

### Nov. 17 automation incident

Update the existing owner entry points, run the owner checks, and verify the active install on supported mesh hosts.

### Scoped interactive cache priority

Add the policy CLI and rolling telemetry, cover the active session and unprivileged paths with fixtures, then configure and verify the priority checkout on its host.

## Codex lifecycle gate parity

Test generated prompts and session matchers, repeat installs, preservation of user hooks and full removal in an isolated home.
### Job truth and limits (R-60 to R-65)

One test per requirement, seen to fail first; then the skill, manifest and version 0.5.7; full suite; live proof with one DSH job that commits to its branch.

### Truthful DSH results (R-66 to R-69)

One test per requirement, seen to fail first, using DSH's real frame shapes; then skill, manifest and version 0.5.8; full suite; live proof with one DSH job that reads ok and reports its summed tokens.

## Background dispatch length (MH-BACKGROUND-LENGTH)

1. Limit by mode in `validateDispatchRequest`; thread `background` from `run()`. 2. Tests: foreground limit, local background 90 minutes, remote background refused, default unchanged. 3. Full suite; ship with the pending 0.5.6 work.

## 2026-11-30 incident notification changes

1. Wire the shared incident state to the monitor and admission guard.
2. Verify immediate first notification, suppression while still active, retries with the same identity, and a fresh alert after recovery. Preserve the existing guard and unaffected quota alerts.

Verify internal quota admission retains the refusal receipt without queueing, the reasoning runtime defers when a quota wall is already known, and a supported fallback can still complete. Reconcile legacy entries from durable owner evidence and verify the live queue after installation.

## Caller-owned background work

Verify a caller's noninteractive subprocess receives the orchestration result and nonzero failures with no manual progress reads. Exercise the explicit detached mode and the host's independent CLI and API deadlines. Verify project-management guidance in the shared worker bootstrap and run both owners' configured checks before release.

## Caller background and CLI compatibility

Align catalog and session launch arguments with current references and installed help. Preserve explicit detached jobs, change execution defaults to return terminal results, and assert legacy peer compatibility. Run focused subprocess and output regressions plus both configured owner gates on the Mini.

Capture the installed Claude Code stream while a real MetaHarness subprocess completes. Reproduce the premature result with a deterministic stream fixture, hold the managed session open through native delivery and validate the same-session follow-up before releasing the owner change.

Exercise the shared progress file with an active worker and an idle controller. Preserve watchdog recovery and lost-process reporting. Assert that an exhausted route returns the final attempt's error and failure kind.

Connect documentation commands and managed bootstrap to the selected authority. Exercise local ownership, remote reads, placement mismatch and unreachable peers. Apply the same maintenance placement on each reachable node and verify identical documentation fingerprints plus a remote job receipt from the Mini.

## Flag values and job deadlines

1. Parse boolean flag values in `parseArguments`; strip them in `detachRun`; honour `--background false`.
2. Default local detached dispatch to 60 minutes; persist `timeoutMs`; inherit and validate it in resume and fork; route `--timeout-ms` to resume and fork.
3. Document stdin JSON in dispatch help and the skill.
4. Tests: resume and fork with `--background true` in both orders; `--background false`; detached default deadline; resume inherits and overrides the deadline within limits. Owner gates, release, install on every reachable node, and verify the live resume.

## Codex managed session visibility

Separate managed Codex storage and test the native resume and fork requests. Verify the installed app-server against the desktop thread inventory. Archive visible legacy chats where the job receipt establishes ownership.

DOC-R1: update the two sources and the origin list, add the collapse guard, add `test/documentation-collapse.test.mjs`, update the origin in `test/integration.test.mjs` fixtures, refresh both harnesses on the Mini, release 0.5.23 and update installed copies.

INC-R1: add the policy field, `agyPlanProblems`, `bindAgyPlan` and the admission branch in `src/included-usage.mjs`; carry `agy` in `src/dispatch.mjs`; add `AGY_PLAN_ARGS`, the environment removal and the included-adapter list in `src/worker.mjs`; add the `included-bind-agy` CLI command and manifest entry; tests for unbound refusal, paid settings refusal, bound admission, launch arguments and environment. Bind on the Mini and complete one real run. INC-R2 follows.

### Core rule rewrite admission

Implement the owner export and admission policy, cover paid and disabled-policy refusals, then sync the owner release into Core.

### 2026-12-01 complete capsule backfill follow-up

Reproduce the live failure in the internal reasoning suite with a full startup capsule. Verify two separate bounds, one-turn enforcement, and behavior of ordinary jobs. Run the owner suite and sync the tested release into Core.

### Included-plan background dispatch

Validate the dispatch field, verify policy refusal before a metered call, exercise replay serialization and run the owner tests.

### Orchestration failover and usage accounting

1. Cover the observed Antigravity receipt shape with the rolling usage regression. Verify that real over-limit usage still trips the monitor.
2. Exercise provider quota and admission failover, verifier independence, shared holds and explicit terminal failures. Run the owner suite and SSSS validation.
3. Verify the installed monitor and relaunch the original home-network orchestration through the operator’s included route.

## Held-out failure detection

Freeze the new cases and control responses, verify both good and bad proposals on the pinned candidate, run all six rounds, and independently tally the original forecast and grade pairs.

## Route identity verification

Exercise two routed attempts against distinct disposable repository fixtures with a fixed clock and one shared progress directory. The regression must distinguish both branches and event paths and reproduce the collision on the baseline.

## VIBEBRAIN_REMOTE W2 (C2, A-002)

Extract the shared detached dispatch worker. Register the scoped C2 router and native mesh operations. Read progress through job storage and delegate inbox and cancel actions to their owners. Exercise authenticated and refused requests with the declared host, verify SSE lifecycle and replay, run the full local suite, and record the results.

## 2026-12-03 — Active Tasks Top-of-Home Plan
1. Update `ui/home.js` template to place the live Active Tasks card directly at the top of Metaharness Home (above tabs) with a subtle live pulse indicator and Refresh button.
2. Wire 5-second auto-refresh in `connectedCallback()` / `disconnectedCallback()` with re-entrancy guard (`#sessionsLoading`) so `active-sessions` updates seamlessly without resetting user input or active tab state.
3. Verify `record.mjs . --home --json` (0 fail, 0 warn) and unit tests (`test/job-truth.test.mjs`, `test/manifest.test.mjs`), then record verification in `PROJECT_TRACKER`.

## 2026-12-03 — Task Title Distillation Plan
1. Upgrade `summarizeTaskTitle()` and `activeSessions()` in `src/jobs.mjs` with `humanizeRepo()`, boilerplate/path stripping, and `explicitTitle` tracking.
2. Add unit tests in `test/job-truth.test.mjs` covering duplicate multi-repo skill rewrite prompts, explicit titles, and secret redaction.
3. Verify against live `total-recall meta-harness active-sessions --json`, run `test/job-truth.test.mjs` + `record.mjs . --home --json`, update `PROJECT_TRACKER`, and commit.

## 2026-12-03 — Job Branch Lookup Plan
1. Add `jobForBranch()` and `jobSummary()` to `src/jobs.mjs`; call them from `resolveJob()` and `watch` in `cli.mjs`.
2. Add `test/job-branch-lookup.test.mjs`; run it and check the live `watch` command with a real branch UUID.

## 2026-12-03 — Brief File Path Plan
1. Add `src/brief-paths.mjs` and the `allowMissingPaths` field; call the check from `runDispatch()` and before the detached launch in `cli.mjs`.
2. Add `test/brief-paths.test.mjs` with a real temporary Git repository: the recorded failing brief is refused, a correct brief passes, a deleted file passes at its parent, and writing, override and non-repository requests are skipped. Remove the check and confirm the test fails.
3. Run the focused test and the full `npm test` on the Mac mini. Document the field in the skill and README.

## 2026-12-03 — Review-Unavailable Plan
1. Add `reviewUnavailable()` to `src/review.mjs`; use it in `executeRoutedTask()` to stop without escalation and report the branch for landing.
2. Add cascade tests: a reviewer that fails, a review that throws and an unreadable review each stop after one dispatch with one branch; a blocking finding still escalates. Restore the old behavior once to see the new test fail.
3. Run `test/cascade.test.mjs` and `test/review.test.mjs`; record the result in the tracker. Document `review-unavailable` in the skill.

## Orchestrator landing and branch closeout (2026-12-03)

1. Reuse the Git worktree helpers and independent review in one closeout routine.
2. Connect each successful write entry point and route failures to a recoverable receipt. Send only the winning race entry to closeout.
3. Prove success, review rejection, conflicting changes, and cleanup ordering against real Git remotes in isolated test fixtures. Run the owner suite and check the final branch inventory.

### Recovery reproduction and acceptance plan — 2026-12-04 UTC

1. **Publish the five-file baseline to the fix owners.** The harness for this documentation assignment records its commit and verified landing revision. The cancelled parent `mx8i8dj3-084efef8` cannot provide that dependency. Routed workers can start from local `HEAD` (`src/cascade.mjs:51,104`) while closeout publishes from a detached checkout (`src/closeout.mjs:80–82,104–116`). Pass the exact verified revision to each cleanup, landing, and queue owner and record that each can read the Audit, PRD, Architecture, Development Plan, and Tracker from its starting context before source edits. Keep the earlier `0a86410` handoff as evidence and land the refreshed sections once.
2. **A-146 / R-RECOVERY-1 — Reproduce cleanup errors.** On the Mac mini, invoke the normal worktree lifecycle with controlled transient `ENOTEMPTY` and persistent removal failure against disposable Git worktrees. Cover setup-error cleanup, routed and dispatch teardown, and detached closeout after a verified push. Check directory and Git-registration removal, repeat cleanup, preserve the primary outcome when retry is exhausted, and verify that retained refs and paths identify recoverable work. Confirm that post-push recovery keeps the verified remote commit and never publishes twice. Recheck cancellation, unsafe Git pointers, symlinks, and uncommitted writes.
3. **A-147 / R-RECOVERY-2 — Reproduce concurrent tracker appends.** Use two branches from the same base and a disposable bare remote. Append different entries to the same Action Log on both sides and change a second file cleanly on the job branch. Use Metaharness closeout to show the baseline conflict, then verify the exact reviewed and published candidate preserves both append sequences and the second file, with no duplicated entries on replay. Cover overlapping duplicate appends, tracker rewrites or deletions, unrelated conflicts, review denial, and a remote advance during review. Verify the remote and the recoverable ref for each refused landing.
4. **A-148 / R-RECOVERY-3 — Reproduce a dead owner.** Use an isolated queue and a real short-lived owner process. Read `watch`, `usage-queue`, and Jobs status as soon as the owner exits, before drain. Exercise planning, a safe between-steps checkpoint with saved outcomes, a missing checkpoint, and an in-flight write with an uncertain result. Verify that live owners remain authoritative, status readers converge, and competing retry or drain requests can claim safe work only once under the original ID. Cover reset and cooldown, same-workspace exclusion, retained completions, and a new owner claim arriving during reconciliation. Recheck historical receipts without restarting them while saved writes or a live successor remain unresolved.
5. **A-149 / R-RECOVERY-4 — Reproduce the core hook failure.** Total Recall core should capture exit status and redacted event metadata from a harmless tool call through the installed Antigravity `PreToolUse` path. Exercise the stdin reader with delayed or fragmented JSON and a nonblocking pipe that temporarily yields `EAGAIN`, plus malformed and incomplete payloads. After the core fix, use an acknowledged managed job to show a permitted read or `pwd` executing and a policy-denied call remaining blocked. Record hook, session, and policy receipts from that real runner. Keep the repair in core and the verification in Metaharness.
6. **Integrate and coordinate the release.** Reconcile both sets of five-file changes with `mx8i5x2z-47700adf`, keeping both Action Log histories. Combine teardown and append handling in `src/closeout.mjs` and coordinate any shared dispatch edit with R57. Once the authorized release owner has an integrated revision, run the focused regressions, `npm test`, `npm run ssss:validate`, and configured gates in the background on the Mac mini's primary checkout. Keep regression notifications in the isolated sink. Record exact commits, checks and exits, review, remote and branch verification, and open findings in the tracker. The same release owner serializes any authorized version change, package and fleet publication, and verifies actual installed source and version through the owner CLI on each designated node. The core hook uses its own release and receipt.

## 2026-12-03 — Hybrid Orchestrator Development Plan
1. Extend `src/jobs.mjs` with `recentJobs()` and include `recent` in `activeSessions()`.
2. Create `src/orchestrator.mjs` implementing agent-driven goal decomposition, wave-based parallel execution, event-driven failure recovery (resume-first), and safe reviewed-branch landing; wire `orchestrate` in `cli.mjs`.
3. Add comprehensive unit tests in `test/orchestrator.test.mjs` and `test/job-truth.test.mjs`.
4. Upgrade `ui/home.js` to display **Recent Tasks** with status badges and one-click **Resume** right beneath **Active Tasks**.
5. Update `tr-plugin-vibebrain-remote` (`VIBEBRAIN_REMOTE` five-file docs + `RemoteViewModel.swift` + `ContentView.swift`) to show Recent Tasks alongside Active Tasks, rebuild `/Applications/VibeBrainRemote.app`, verify all tests + `record.mjs --home`, and commit.

## MH-MAINT-02 — Verification plan

Fleet follow-up. Bind the selected task's original CLI to fleet coordination and preserve the existing updater for local or targeted execution. Bind a dedicated incoming operation to Mesh authorization and the native plugin runner, with deadline and run claim checks before launch. Persist full receipts outside Automations' bounded output tail. On the Mac mini run focused transport, receipt and local updater tests, owner conformance and a bounded live read-only pass. Compare candidate peer responses with separately authenticated installed-plugin metadata where the candidate ingress is absent. Changes stay in this checkout with no version, schedule, deployment or gateway changes.

Record the actual daily receipt and node placement. Align the probe and add the five maintenance rows without touching routing or Decisions. Add focused coverage for retry, failure reporting, daemon discovery, uv provenance and busy handling, external owners and updater inventory parity. Run these tests in this checkout on the Mac mini. Run the candidate's real dry run and inventory under interactive and launchd-like environments, then submit one bounded read-only Antigravity dispatch through the existing included-usage path. Record the tested checkout and any open fleet gaps.

Reproduce the one-turn false failure, verify one completed native reply with the Lesson Review controls, and regression-test refusal of a second invocation. Keep the change in the one-shot session driver.

## Typed task and stage selection (2026-12-03)

1. Wire the typed selector into automatic routing and cascade. Preserve explicit override, allowance holds, isolated checkout recovery and destination launch admission.
2. Verify full serialized Decision input and exact launch parameters for a non-default pair. Exercise malformed or unavailable choices, singleton requests, failed-admission changes, and a fresh retry choice.
3. Reuse the selector for hybrid stages, independent review, and the owner side of approved Lesson Review when possible. Record the remaining Core bridge separately.
4. Run focused owner suites in place on the Mac mini and record actual exits and boundary evidence. The controlling harness owns the commit.

5. Verify explicit Lesson Review opt-in, unchanged generic reasoning, and the Lesson Fix selection-only export. After focused checks pass, run one bounded Decision-only preview with a non-sensitive task and real Mini inventory.

6. Capture priced benchmark evidence for an excluded installed harness at the serialized Decision boundary and prove its model is absent from the Choice options.

7. Replay the fleet symptom in an isolated regression: initial decision selects Codex, launch admission times out with zero worker launches, and exactly one fresh choice can select the other admitted included harness. Check terminal behavior for a billing-policy denial or a failure after a worker starts. Do not replay the historical job or repeat the live preview.
8. R54: add the explicit test sink at the notifier boundary; default synthetic coordinator fixtures to recording; test normal CLI forwarding with a disposable fake executable; rerun only coordinator, hardening, cancellation and related notifier regressions with the isolated sink.
9. After the first seven-suite target produced external receipts, add direct fixture recorders for every notification-producing suite in that target. Re-run only alert-sink, coordinator, hardening, cascade, MCP and review fixtures. Exclude the unrelated base cancellation readiness test from the final pass; do not run broad tests or live alert flows.
10. Propagate the test sink into MCP child config and assert its forwarding; inject in-memory recording notifiers into cascade, review, and cancellation fixtures before any further test run.
### R54 — Alert fixture isolation

1. Add a fail-closed test-mode guard at `notifyAlert` and propagate its environment through MCP child configuration.
2. Inject recording notifiers in coordinator, cascade, routing-decision, review, and alert-capable fixtures; assert configuration forwarding.
3. Verify the blocked path cannot invoke a CLI, the explicit sink records, and production mode forwards to a disposable fake CLI.
4. Run only the guarded no-delivery regression suites and compare the operator alert ledger before and after.
5. Exercise the MCP outbound callback with test mode set and the sink missing; verify that its CLI adapter is never invoked.
6. Resolve independent review finding by extracting test-sink behavior to a built-ins-only helper, including it in the portable worker bundle, and verifying the bundled worker starts plus all guarded alert suites pass.

### Ollama alert fallback assessment — 2026-12-04

No route-source change is planned for this incident. The current adapter cannot run the authorized Alert workflow and has no verified remote workspace path. Before a future fallback, add tool-capability evidence and a harmless live route acceptance on a mapped node; preserve no-charge billing and existing metered/included admission rules.

### Orchestration recovery ownership

Correct native Claude quota classification and planner goal scope. Connect recoverable orchestration holds to scheduled retry, preserve completed outcomes and the original job identity, and verify the failure and recovery paths in focused Mac mini tests. Remove fixed timeouts from the planner and its local workers. Preserve goal, gate, and review evidence on completion.

### Included usage holds — December 4, 2026

1. Router: count a quota-walled harness as a future verifier.
2. Cascade: fail over on quota, hold once when every included harness is exhausted.
3. Review and closeout: classify a deferred reviewer as quota with its reset.
4. Orchestrator: planner failover on quota; replay only the closeout for a branch awaiting review; report holds as holds; no alert for a hold.
5. Usage queue and `usage-drain`: start every eligible held job, one per workspace.
6. Tests in `test/cascade.test.mjs`, `test/orchestrator.test.mjs` and `test/routing-decision.test.mjs`; run the focused suites and the repository gate on the Mac mini; update the skill; install and verify `mx8dkwiy-0273ee1f` resumes.

## Contention under load — December 4, 2026

1. Retry a busy guard in `src/ssss-store.mjs`; test with an injected failing write.
2. Retry and reclassify busy Auth reads in `includedAdmission`; test.
3. Set `GIT_OPTIONAL_LOCKS=0` in `src/worktree.mjs`.
4. Add the deferred reviewer test to `test/review.test.mjs`.
5. Recheck `model-selection` and `session-codex` tests alone; fix what is deterministic.
6. Cancel the two superseded waiting jobs. Run focused suites and the fast gate on the Mac mini, commit, push.

## Managed Decision Auth and Jobs HTTP gate recovery

1. Recover and hash the evidence and original patches. Verify owner defaults and preserve concurrent work. Reconcile the Metaharness patch with the landed R57 transport behavior and inspect the adjacent quota job's shared surfaces.
2. Keep the stream open while the real authenticated HTTP controls run. Apply independent readiness, stream open, terminal body and worker-exit deadlines while preserving all assertions. Run the focused Jobs HTTP, routing, recovery, orchestration and usage paths on the Mini.
3. Integrate in dependency order: Auth, Decision, Metaharness and Project Manager. Use immutable owner revisions and give the clean full gate to the coordinating Chat. Verify the installed native planning path on the Mini with the configured provider, a typed decision and a valid read-only plan.
4. Verify current capacity, existing claims and a fresh exact-ID preview before rearming each approved batch through the installed operation. Capture its receipt and re-read all 76 original IDs. The coordinating Chat owns subsequent cloud installation.

The source reconciliation, fixture repair and focused verification are recorded in the [recovery handoff](evidence/decision-auth-recovery-handoff-2026-12-04.md). The handoff pins the candidate trees and lists the Mini install, managed planning probe, exact preview, rearm and readback commands.

## R55 native Claude retry delivery and outcome reconciliation

1. Verify live main and integrate the still-missing source and tests from `53a597f..6eea4be`. Preserve newer closeout and load-handling behavior.
2. Run the isolated retry, provider-frame, portable worker, planner cap, reviewer, and recovery tests in the assigned Mac mini checkout. Obtain independent review and source-matched release gate evidence through Metaharness closeout.
3. Coordinate landing and installation with `mx8iywmm-7adc12cf`, `mx8j9abu-a46f813b`, and `mx8ivbbr-6c3e1d48`. Recheck both installed baselines and capture before-and-after job identities, exact source, retry behavior, and runtime health.
4. Check each original for successors and compare objective, saved state, and terminal evidence. Recover remaining cases through each owner while preserving completed stages and verifying uncertain writes. Record five outcomes and both verified releases in the tracker.

## R55 continuation and release verification

1. Record the original job and both gate receipts. Compare the complete bounded baseline against the original candidate run and partial reruns. Preserve both R55 and current main project records.
2. Apply the retained R55 patch to verified current main. Reuse the Decision Auth SSE patch with digest `edb32e2a629ac168f7570da433524dfd825436eac2fd69e485aaa746676aa4b0`. Set the package test command to two concurrent files. Retain reviewer quota evidence when selection cannot produce an alternative and preserve the review checkpoint across quota refusals.
3. Exercise the configured full gate in this assignment, using the installed Decision client. The harness commits the changes. Run the entire configured gate again after commit on the exact clean source, before independent review. Retain the full gate receipt, raw output, exit status, and commit.
4. Coordinate with the Decision Auth, queue availability, and fleet release owners. If capacity blocks review, retain the gated candidate and test evidence under the orchestration's durable checkpoint. Let Metaharness select an admitted independent reviewer. Require an approving verdict and identity match before publication.
5. After the fleet owner activates the reviewed source, verify both installed source identities and actual usage-drain execution. Observe progression from an eligible hold to its terminal successor before crediting replay. Preserve unrelated jobs and daemon services during the gate.
6. Check the two Cloud, two Lesson Fix, and one VibeBrain Remote owner records for successors. Use the saved sessions and owner-specific recovery operations only where completion evidence is missing. Record each terminal successor or the precise remaining owner checkpoint in the tracker.

## R57 — Included usage replay and capacity recovery (audit A-146)

1. **Queue and workflow evidence:** retain the original queue IDs and checkpoints; identify the eight handoff holds plus the additional hold in current `usage-queue`. Keep the shared-capacity breaker result separate from provider quota. Add safe inspection fixtures for planner, worker, goal-check, reviewer, included-plan dispatch/route/orchestrate, manual `usage-retry`, scheduled `usage-drain`, and legacy reasoning. Completed/cancelled records must remain non-replayable.
2. **Scope quota evidence:** extend receipt wall identity with billing/provider, model and provider bucket/window scope. Reconcile a live Codex account read only against matching Codex account-window evidence; do not let unrelated success or bucket data clear an active wall. Keep transport, local frame limits, and caller execution caps out of provider quota classification.
3. **Re-evaluate live capacity:** remove reset-only queue selection/claim gates. Retain atomic workspace claims and original workflow replay. On retry, re-run route admission and persist the same row's new result; a fresh quota response updates its scoped reset, a shared-capacity hold remains a breaker hold, and available included capacity proceeds without waiting for a stale reset.
4. **Orchestration and bounded retries:** propagate limits through planner, worker continuation, goal check, and reviewer. Track measured cumulative usage against the caller's original cap. Continue only when remaining allowance is proven; otherwise retain a visible verification hold. Report safely recoverable parent work as held/waiting, select the earliest relevant reset, and preserve completed subtasks and pending landing.
5. **Persistence failures:** make queue write failures visible at the owning operation. Direct dispatch cannot claim an automatic replay without a persisted row; existing orchestration checkpoints remain queryable and unresolved finalization/storage failures receive a concrete verification blocker. Never turn a storage error into quota or a silent success.
6. **Verification:** focused tests cover scoped walls, transport-vs-quota classification, early retry on alternate included capacity, stale native Codex wall reconciliation, exact limit propagation/accounting, storage write refusal, and completed/cancelled/legacy non-replay. Run repository gates only in the designated Mac mini checkout against integrated source. Inspect original live IDs read-only after implementation; do not trigger their production replays as tests. Record terminal receipts and remaining external verification in the tracker.

Integrate the saved availability patch in the R55 candidate. Resolve only shared queue and test context, retain both owners' regressions, and rerun the full Mac mini gate with the installed Decision client. After exact-source review and activation, observe the new drain handling an eligible held ID before the recorded reset only when real admission allows that attempt. Keep the original parent and other queued IDs.

Reconcile the CLI and queue changes on top of `4ba11cb`. Run the full configured gate on the exact combined commit and use that commit for independent review and activation.

Move fleet roster loading behind the maintenance route's authentication middleware. Verify that cold startup mounts the route, a missing credential triggers no roster read, and unavailable Mesh status starts no maintenance. Rerun the full Mac mini gate.

## MH-STASH-01 reconciliation

1. Compare each saved path against the current default branch. Preserve the stash while accounting for every path.
2. Reconcile workspace claims with managed setup and the portable worker. Verify the versioned System Monitor contract and ownership at the removal boundary.
3. Compare the saved branch maintenance commands with the automatic sweep and normal closeout. Compare the saved quota-wall changes with the retry branch ending at `e3ee53a` and preserve planner and usage accounting.
4. Run focused Mac mini checks for workspace ownership, cleanup, branch maintenance and quota admission. Record the disposition of each saved path and the result of the integration checks in the tracker.

Integrate the prepared `8269a22` candidate with the stash reconciliation on local `main`. Retain the current fleet behavior and the independent Decision Auth safeguards. Verify the combined owner entry points, then run the configured Mac mini gate on the integrated source.

## Live job admission continuation — 2026-12-04

1. Preserve the disk repair edits and record the paired runtime changes before editing source.
2. Extend the System Monitor runtime and port the saved Metaharness status command to the current owner source. Add reservation and queue handling to the managed entry points and preserve the existing usage and recovery behavior.
3. Run a high-load then low-load test through the native runner on the Mini. Compare the held ID with the replay and observe worker start. Run each owner's focused checks and configured gates sequentially, preserving the machine-wide gate and recording the results in both trackers.

Re-run the concurrency fixture with a Code Quality parent environment and explicit Metaharness ownership for the child configuration. Verify the cap across distinct scoped brains, then rerun the unchanged configured gate.


## Capacity verification follow-up — 2026-12-04

Implement durable remote receipts and bounded observation, then verify disconnect and reconnection through the real runner. Use Project Manager to execute the two owners' fast tiers in sequence on the Mac mini. Exercise hold and replay in interactive Chat, record matching job IDs and reasons, and record joined receipts in both trackers.


## Capacity-held prompt verification — 2026-12-04

Update the Jobs owner and Remote prompt client. Verify in a real browser through the mounted Jobs service and authenticated stream. Run an isolated actual Automations scheduler on the Mac mini through consecutive due slots with a high then lower measured load. Record the hold, scheduler receipt, worker start count and public ID in both owner trackers.

## Lesson Review usage-limit failover — 2026-12-04

1. Change `runApprovedLessonReview` in `src/reasoning.mjs` to loop over approved pairs with an excluded-harness set and an injectable `dependencies.route`.
2. Add a focused failover test to `test/reasoning.test.mjs`: quota on the first harness must dispatch the next approved pair and return its response; with no pair left, it must defer to the earliest reset.
3. Run the focused test and the reasoning test file in the isolated checkout, then the repository gate on the Mac mini. Record receipts in the tracker.
## Decision availability and original parent recovery (2026-12-04)

Test ordered Decision transport fallback, fail-closed invalid selections, retryable prelaunch failure, and safe re-admission of historical parents. Run the existing owner gates on the Mini. Verify the original iiiii-holdco parent and both admitted subscription harnesses using installed routing and exact queue receipts.
## Automated placement and closeout (2026-12-04)

Exercise the early refusal receipt and verified capacity-hold transition. Observe the next real usage-drain receipt and compare the original queue IDs.

Read the installed Cloudroom account verdict, fix any verified schema mismatch, and run the original analysis through the existing fallback path.

Add project identity resolution to the owner Jobs transport, place the existing capacity refresh on the cloud daemon, and verify automatic discovery and live load with the installed runtime.

Connect destination capacity to peer placement, skip the origin capacity gate for offloads, verify Cloudroom fallback and cleanup, and preserve safe closeout recovery in the existing orchestration queue. Use the configured gate on the Mini and read exact peer and Cloudroom outcomes.

## Whole-host admission — 2026-12-04

Work in worktree `mh-admission-all-load`, so the live linked checkout never loads partial edits. Add a focused `test/drain-order.test.mjs` covering isolated parallel retry, in-place serialization, priority order and external load registration counted by `readManagedJobCount`. Declare `--priority` in the manifest. Run the focused tests and the configured fast gate on the Mac mini, land on `main`, then register gates from Code Quality and verify the live drain starts the held Lesson Review jobs.

## Operator alert response — 2026-12-04

1. Done: AH-05 critical priority (0.5.38) and AH-07 `usage-priority` plus parallel read-only retries (0.5.39).
2. AH-08: add the offload path for held read-only dispatches through `placeFleetJob`, carry `resultSchema` to the destination, allow a peer's default workspace for unregistered read-only work, and keep the local hold on a `fallbackSafe` refusal. Test with the existing placement fixtures; verify live that a held alert job runs on the MacBook or cloud node under its original ID.
3. AH-10: trace each recurring load source with `automations activity` and fix it at its owning plugin.
4. AH-11 and AH-12: fix the reasoning test and identify the propagation failure.
5. Operator gates: AH-09 Cloudroom Codex sign-in; AH-13 alert sender identity.
6. Coordinate with the concurrent AH-06 session in this checkout: commit only files this work changes.

## Documentation cache coverage — 2026-12-04

AH-14: extend `test/documentation-collapse.test.mjs` with a catalog source whose index omits a page that a cached Markdown page links to; assert the page is cached under its `.md` URL, an extensionless duplicate is not cached twice, and a dead discovered link is skipped. Run the documentation tests and the fast gate on the Mac mini, release, then run `docs-refresh --agent codex` and verify `docs-read` returns `auth/ci-cd-auth.md`.

## Mission priority and offload destinations — 2026-12-04

1. AH-16: add `mission` ahead of `critical`; test the order in `test/drain-order.test.mjs`; document it in the skill and manifest; correct the global rules `chat-jobs-front-of-metaharness-queue` and `alerts-front-of-metaharness-queue`; after release, raise this thread's waiting jobs to `mission`.
2. AH-08: tests in `test/fleet-placement.test.mjs` (global workspace, carried role and result schema, refused-create failover, offload guard) and `test/jobs-http.test.mjs` (create and workspace actions). Release with AH-14 and AH-16 as one version.
3. AH-15: after the Cloudroom parity orchestration lands, add hosted Cloudroom and the Claude and Codex cloud task CLIs as placement candidates, each admitted on included usage only.
## Lesson Review recovery — AH-17

1. Reuse the persisted checkpoint to resume unfinished Lesson goals and retry Decision selection failures that did not launch a worker.
2. Use the retained branch and source evidence to route an inspection when a saved session returns no result. Migrate recoverable waiting rows when the normal queue claims them.
3. Fix the worker CLI environment and preflight recovery prompt. Add regression cases for the affected queue, runtime and disposition paths. Run focused and full gates on the Mac mini, then verify the original jobs through their receipts.
4. Expire stale internal Lesson follow-ups during the existing drain and reject claims past expiry. Verify the age boundary, manual retry, active and unrelated jobs. Run the full Mac mini gate before publishing and verify fleet installs.
5. Remove the interactive and Decision approval paths from managed sessions and test the legacy options over the native and MCP entry points before running the release gate.
6. Add plugin configuration for routing and Lesson queue age. Prove an empty install has no selected model, ordered failover respects current admission, and dispatch honors the same role profiles. Configure the existing fleet separately from publication.

## Verify mesh admission for standard orchestration

Exercise fresh load ordering, stale readings, missing or mismatched workspaces, a destination that fills before reservation, and interrupted observation. Verify both initial admission and replay without duplicate starts. Verify local affinity and the existing explicit read-only fleet path.

## Provision missing mesh checkouts from Git

Exercise a fresh checkout, an older requested commit, a refused URL, an unavailable revision, and cleanup after completion. Verify a live checkout on a mesh node and verify each installed release by commit and package version.

## Orchestration reliability, December 6, 2026

1. Reproduce the baseline title loss in an isolated HTTP workspace with a stable long name. Add placement tests for a dirty origin and an origin revision changed during peer discovery. Add observation tests for a transient read failure, persistent failure, and wrong job identity.
2. Implement the changes at the existing source, observation and job-title boundaries. Re-run the same fixtures and the Mac mini configured gates on the release candidate.
3. Verify npm and Git source identity and the live fleet admission readback. Record unavailable or inactive nodes by their observed state and preserve existing job IDs.

Reproduce the oversized response and the duplicate catalog entries with controlled public-doc fixtures. Verify the recovered page, full distinct-page coverage, alias readback, and unchanged last-good behavior. Compare against the vendor's actual response representations and record the next daemon result for the deployed runtime.

Reproduce the timeout through the local-only maintenance dry run. Check that the shared probe sets offline mode for both callers and that the updater subprocess and input environment remain unaffected. Run the Mac mini full gate and verify the installed dry run.

## Project Manager job titles

Reproduce the UUID title with a saved parent and retry. Verify the queue, live and recent listings, watch and HTTP views. Check that a newly recorded job remains recoverable by its original receipt.

## Live peer and queue recovery verification

1. Verify the installed peer activation and read back the same approved fleet profiles on all three nodes.
2. Mark empty model selection as prelaunch and prove the original queue can replay the limited legacy checkpoint without changing reviewer policy. Keep uncertain attempts under review.
3. Run the focused tests and Mac mini release gates. Verify a native subtask start on `mxblp3re-2c29916f` and a separate live read-only failover with destination evidence.

4. Use the admitted model as an exact native request on included-use peer dispatches. Verify that a mismatched model on a peer receipt triggers the existing read-only recovery path. Repeat the cloud terminal smoke against the corrected installed package.

## December 11 manual reconciliation

The recovered changes are committed on main and targeted regressions pass. Run the full local quality gate and package contract checks, verify an independent archive of every remaining remote branch tip, push main without force, then remove only remote refs whose tips still match the verified archive. Keep installation activation and cross-node rollout separate until explicitly resumed. Deferred experiments remain in the recovery inventory.


### December 12 native producer ownership migration

Core Lesson Fix and CLI Curator preserve the exact selected subscription model, existing deterministic job key and durable hold owner using the one-use native selection API. Google Accounts passes its bounded one-turn structured schema to the native research owner. Publisher uses an exact local model and named private scratch files, copied into containment only after validation. Code Quality reads the canonical reserved case, isolates the repair and retains its exact commit for the original independent gate; no automatic publication. No caller-declared authorization flag is accepted. Paid fallback, installed fleet proof and synchronized deployment remain separate acceptance gates.

## Peer admission status help

Cover both flags and the unchanged protocol response in an isolated fixture. Carry only the help patch into the Core release candidate.

## December 13 UTC — 0.5.72 release closeout reconciliation

1. Retain the verified clean release receipts; do not rerun the superseded failed candidate as if it were current.
2. Reconcile the package and per-node install evidence through the owning Plugin Manager. Inspect linked-checkout differences before any approved replacement; do not discard dependency changes.
3. Finish the native Operator Alerts owner contract and migration with synthetic acceptance and negative cases, coordinated with its existing owner edits. Keep manual hold enforced.
4. Reconcile the current priority checklist and historical crosswalk against exact source and installed receipts. Record unresolved external-owner and live acceptance work explicitly. Keep the project open until its acceptance criteria are satisfied.

## December 13 UTC — bounded alert reservation identity

Add source and synthetic tests for decision-reply limits, unexpected mode changes, token-cap fingerprint conflicts, and legacy binding refusal. Keep the actual launch migration and installed acceptance separate.

## December 13 UTC — exact alert request verification

Implement and test exact candidate verification and rejection paths, with no provider or mesh execution. Actual owner intake, atomic consumption, detached handoff and remote acceptance remain separate.

## December 13 UTC — atomic alert intake claim

Implement the internal one-shot intake claim and test identical concurrent requests, changed owner evidence, existing unclaimed jobs, legacy or corrupt claims, and manual hold. Do not connect a launch path until detached worker and destination checks are verified.

## December 13 UTC — detached alert claim consumption

Implement and test claim consumption, worker handoff shape, one-time use, changed owner evidence, manual hold and local-only policy. Run focused regressions. Integrate the native producer only after the local handoff contract is verified.

## December 13 UTC — native local alert submission migration

Migrate the local responder and its reconciliation rules, verify the native owner service and caller fixtures, and document the explicit remote and installed acceptance gaps. Do not activate or deploy the candidate.


## December 17 UTC — MH-DSH-01: implementation sequence

1. P0: Add owner-supported held-state configuration/status and direct rule-review path; apply DSH-first policy, quarantine unavailable subscriptions, assert held-state mutation cannot start jobs. Reconcile global draft and verify compiled instruction.
2. P0: Validate DSH provider adapter and dynamic AI Models/OpenRouter catalogue; query actual balance, apply budget reservations, cost ceilings and quota state before selecting model. Cover missing catalogue, exhausted balance and Auth failure without inference.
3. P1: Test DSH-first route, unavailable harness exclusion, sole admitted pair, no eligible pair, independent-review hold, exact checkpoint replay, concurrent budget and shared hold. Use synthetic fixtures with no provider calls.
4. P1: Fix remaining 0.5.80 full quality failures from tracker; run isolated cloud gates and compare signed policy/package evidence on all nodes. No duplicate checkout or queue drain.
5. P2: After operator activation authorization only, run one bounded DSH canary and independent verification; stop on quota, missing receipts or unauthorized writes. Expand concurrency only from measured completion/cost evidence.

## P5 · Bounded execution · 19 December 2026
Test missing usage, exhaustion, parallel allocation, bootstrap fallback and review limits offline. Keep the existing pilot and launch gates.

## Shared live work across harnesses — 2026-12-21

Verify from a non-Git folder and a dirty checkout with a saturated Mini. Prove a remote agent sees a live uncommitted change, coordinates conflicting edits, and completes once with no sandbox or additional worktree. Verify across installed harnesses.
