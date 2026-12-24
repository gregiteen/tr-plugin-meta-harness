## Pre-reactivation pilot gate — architectural contract

Before the hold is lifted for general use, run a bounded pilot in `META_HARNESS_UNIFICATION` with DSH + OpenRouter `deepseek/deepseek-v4.1-flash-1214` on `portfolio-site`: a read-only smoke job (checks skill/context and admission) and a small write job (one repo, one expected diff, gate evidence). Every pilot job records turns, tokens and terminal status. The task-size guard rejects or splits unbounded briefs at submission; monitoring covers `learn` scorecards, usage queue, capacity verdicts and OpenRouter credit/wall state. Pilot failures block opening until fixed and re-verified. The loaded `skills/meta-harness/SKILL.md` must match the active defaults (breaker limits, drain cadence, job limits) before release.

## MH-HOLD-01 — Admission authority

Reuse the Core global brain resolver and validated SSSS plugin activation record; do not introduce a second queue, runtime or environment switch. configuration.mjs reads the canonical shared record, not project activation overrides or runtime package directories. The CLI/orchestration guard, dispatch admission and final launch, detached parent/child, peer issue/verify, and queue creation/recovery mutation share this denial. Read-only queue projections and cancellation do not require admission. Missing/invalid activation is a nonrecoverable submission-held result. Per-node source checks do not themselves establish fleet convergence or prevent authorized modification of the shared record; close those boundaries with Auth and Mesh owner contracts before reactivation.

## Token burn safeguards & execution governance architecture — December 14, 2026

1. **Circuit breaker, harness enable/disable & live quota guard (`src/alerts.mjs`, `src/included-usage.mjs`, `src/usage-queue.mjs`)**:
   - Tighten `DEFAULT_BREAKER_LIMITS` to `{ maxInternalRunsPer15m: 5, maxDispatchesPer15m: 8, maxHourlyTokenBurn: 1_500_000, maxWeeklyUsagePercent: null }` (no 60% weekly hard-stop).
   - Provide `total-recall meta-harness harness enable|disable|list` persisted in SSSS (and in each `tr-plugin-<harness>` plugin's SSSS state), defaulting to `agy` ON/primary, `codex` OFF, `claude` OFF (stale `claudePlan`/`claudeToken` cleared).
   - Query OpenRouter credits and `agy`/`codex` quotas live automatically (never hardcoded); never classify slow `agy` startup timeouts as `needs_auth`; never suppress `>= 80%` quota alerts.
2. **Pre-submit instant-return dedup, bounded discrete tasks & blocked-workspace guard (`src/usage-queue.mjs`, `src/orchestrator.mjs`)**:
   - At the top of `orchestrate`, check running, waiting, and 30m-recent completed jobs by `(workspace, normalizedTask)` and return the existing job ID immediately (`deduplicated: true`) instead of launching or enqueueing a duplicate.
   - Enforce `assertBoundedDiscreteTask()` (reject ≥2 unrelated repos without `--peer-workspaces` and reject unbounded/multi-phase prompts).
   - Refuse blocked workspaces (`moogie_crm`) at submission and enqueue boundaries.
3. **Process-group termination, zero leftover worktrees & orphan job reconciliation (`src/jobs.mjs`, `src/worktree.mjs`, `src/maintenance.mjs`)**:
   - On `cancel`, send `SIGTERM` to the job PID / process group, poll for up to 10s, and escalate to `SIGKILL`.
   - Incomplete tasks commit WIP, resume/repair on branch until verified and merged to `main`, and always remove worktrees on exit; dead-PID zombie jobs are automatically reconciled on startup/maintenance.
4. **Repairable landing gates (`src/closeout.mjs`, `src/orchestrator.mjs`)**:
   - Distinguish non-repairable policy blocks from repairable landing gate failures (e.g., `dist-freshness` / `memory-package` / fixable test failures) so the orchestrator routes a bounded repair attempt on the retained branch instead of discarding completed work with `recoverable: false`.
5. **Rule & Project Manager governance (Total Recall vault + `tr-plugin-project-manager`)**:
   - Supersede the blanket "Chat must never edit source directly" rule with a tiered policy: direct execution for small/in-context/single-file/landing tasks; Metaharness for genuinely isolated/heavy single-repo work (max 1 repo / 1 bounded objective per job).
   - Enforce Project Manager tracker + Action Log updates across all non-trivial tasks via `total-recall project-manager log`.
6. **Pre-Resume System Optimizations & Per-Harness Plugin Sole Ownership (`Phase A–C`)**:
   - **Shared Fleet Quota & Pre-Spawn Guard (`src/included-usage.mjs`, `src/alerts.mjs`, `src/router.mjs`)**: Persist a timestamped fleet quota snapshot readable across Mesh nodes; cache `quota` probes for `60s` and skip `blocked`/`not_installed` harnesses unless `--all`; fail fast before spawning when no enabled harness is ready.
   - **One-Shot CLI & Preflight Speed (`total-recall/src/core/vault-cache.mjs`, `preflight-receipt.mjs`, `rule-contradiction.mjs`)**: Start `fs.watch` only when `TR_LONG_LIVED=1`; raise `CALLER_WINDOW_MS` to `60s` and `DEFAULT_MAX_AGE_MS` to `2h` (invalidating on `rules_hash` / compaction / new task); allow deterministic local contradiction check when included-plan breaker is tripped; action-scope universal rules (`<1,800` tokens for `read,edit,test`).
   - **Hook Accuracy & Plugin Runner Timeouts (`total-recall/src/core/preflight-gate.mjs`, `plugin-runner`, `tr-plugin-deploy`)**: Honor `-C <repo>` in `total-recall git grep`, quoted remote `mesh exec` strings, and `env -C <dir>` in `callerArguments()`; scope Rule 7 skill gates to skill-owned commands; match plugin subcommand `timeout_ms` past leading flags (e.g. `-C <repo> push` → `600000ms`); set deploy release timeout to `1200000ms`.
   - **Per-Harness Plugin Cutover & Core Purge**: Each `tr-plugin-<harness>` owns its enabled/status/plan/quota SSSS state and execution/gate/connect/docs provider; Metaharness calls them exclusively via `src/harness-providers.mjs`; legacy built-in harness code in `total-recall` core and `tr-plugin-meta-harness` is deleted after fleet publish/install.

## Per-harness plugin contract & dynamic discovery — December 14, 2026

To eliminate the 3–4 way duplication across `total-recall/src/cli/connect.mjs`, `tr-plugin-meta-harness/src/worker.mjs`, `tr-plugin-meta-harness/src/gate-adapters/`, and existing `tr-plugin-*` repos — and to give every harness its own SSSS storage for user preferences and workflows — each harness plugin implements one contract:

1. **Manifest (`plugin.json`)**: declares `"harness": { "id", "name", "aliases": [...], "provider": "./src/harness-provider.mjs", "capabilities": { "gate", "connect", "execute", "preferences", "workflows", "docs" } }` plus standard CLI subcommands (`status`, `setup`, `verify`, `preferences`, `workflows`), bespoke `DESIGN.md`, Home UI, and `SKILL.md`.
2. **Provider module (`./src/harness-provider.mjs`)**: exports `{ id, name, aliases, gateAdapter, executionAdapter, connectSurface, docSource, preferencesSchema }`.
3. **Shared kit (`tr-plugin-meta-harness/capability/harness-plugin-kit.mjs`)**: reusable helper for SSSS-backed per-harness `preferences` and `workflows` CRUD, standard `status`/`verify`/`setup` JSON output, and provider validation so every `tr-plugin-<harness>` stays small, consistent, and fail-closed.
4. **Dynamic discovery (`src/harness-providers.mjs` in Metaharness + `src/core/harness-hooks.mjs` & `src/cli/connect.mjs` in Total Recall)**: discovers installed valid plugins with `manifest.harness.provider`, loads their provider module, and gives plugin-owned providers precedence over built-ins during migration.

## Runtime boundaries and target design — December 12, 2026

The [audit](META_HARNESS_UNIFICATION_AUDIT.md#current-state-audit--december-12-2026) records behavior at `698c1bb`. The target contracts below implement [R-DEC12-01 through R-DEC12-08](META_HARNESS_UNIFICATION_PRD.md#current-release-and-recovery-requirements--december-12-2026).

| Boundary | Current authority and evidence | Target contract |
| --- | --- | --- |
| Submission | [CLI](../../../../cli.mjs) checks managed-worker and manual-mode state. [Submission guard](../../../../src/submission-guard.mjs) supplies async-local ownership, a process-wide fallback and cross-process provenance. [Jobs service](../../../../src/jobs-service.mjs) exposes direct creation and placement through its own request validation. | Scope in-process authority to a unique, revocable asynchronous execution marker; nested calls reuse the owner. A supplied marker must match the active scope. Require verifiable, purpose-bound authority on detach and Mesh hops. Apply checks before reservation and launch, with an explicit owner and removal condition for each migration path. Keep read-only job observation available under its existing access scope. |
| Orchestrator and queue | [Orchestrator](../../../../src/orchestrator.mjs) owns planning, execution and recovery decisions. [Queue](../../../../src/usage-queue.mjs) owns durable parent IDs, claims, checkpoints and hold reasons. [Jobs service](../../../../src/jobs-service.mjs) projects status and events to consumers. | Save state before dispatch when re-execution could duplicate work. Bind live status, reconnects and notifications to the same parent ID. Assign each recoverable hold a verified trigger and each unresolvable hold a concrete owner action. |
| Review, landing and evidence | [Closeout](../../../../src/closeout.mjs) gates and reviews an integrated candidate before publishing it in the manual closeout path. [Worktree ownership](../../../../src/worktree.mjs) checks Git registration before deletion. | Keep tested, reviewed, pushed, published and installed identities independently readable. If review, publication or cleanup fails, retain only the affected job assets and resume from the last verified step. |
| Bootstrapping and native transport | [Worker bootstrap](../../../../src/worker.mjs) resolves context in the owner checkout, validates the evidence boundary and acknowledges preflight in the working checkout as needed. [Session runner](../../../../src/session/run.mjs) sends its composed text to the adapter. | Core supplies the rule revision and preflight contract. Metaharness transports native instruction components and records delivery against the job and session. Keep retrieved excerpts in an untrusted channel. Treat a thread start or preflight receipt as insufficient evidence for native instruction acknowledgment. |
| Native and owner storage | [Codex driver](../../../../src/session/codex.mjs) checks ephemeral planning and owns persistent native session handles. [Owner job files](../../../../src/jobs.mjs) carry job receipts and have their own pruning path. | A read-only inventory relates native handle, owner job, queue state, workspace and retained branch. Protect required receipts before enabling cleanup. Use only a verified native lifecycle and restore workflow for native state. |
| Status and operator surfaces | [Worker inspection](../../../../src/worker.mjs) currently derives execution verification from successful parent logs. [Queue projections](../../../../src/usage-queue.mjs) keep titles and stable IDs separate. | Attribute proof to a successful attempt and distinguish it from runtime version, authentication and admission. Use the same job, owner and reason across status, watch, API and UI. |
| SSSS verification | The [storage adapter](../../../../src/ssss-store.mjs) resolves its store from the Total Recall host. The [gate](../../../../src/verify-ssss.mjs) reads the persisted event and rebuilds a draft with the plugin's SSSS dependency. | Validate the sealed chain through the supported SSSS store API for chain-enabled hosts. Check operation identity and document version independently of envelope mechanics. Keep a separate compatibility path and fixture if a legacy host still needs support. |

## Managed Codex storage lifecycle

Keep orchestration job receipts and checkpointed plans authoritative. A planner is a read-only disposable native session: use the existing verified Codex ephemeral contract where applicable, and retain explicit budget accounting and plan/goal verification. Workers retain their native session only when continuation/recovery needs it; owner receipts bind the session to the job, workspace and branch.

Context delivery is a separate layer: use compiled instruction generation hashes and same-session acknowledgement, preserving the difference between trusted operating rules and untrusted retrieved evidence. Do not replace full context with pointers until native receipt tests demonstrate correct delivery across new sessions, resume, fork and compaction. A native name is metadata; Codex stores the first user message separately as title and first_user_message. Avoid editing native SQLite internals as a title workaround.

Storage maintenance should use an inventory of managed Codex sessions, owning terminal/held/active job receipts, configurable retention, dry-run report, and supported native archival or deletion. Keep source transcripts and DB indexes consistent. Do not delete history based solely on mtime or filename.

## Operator-approved same-family reviews

Store explicit approval with the queued orchestration controls. Carry it through routing, continuation, and closeout to the read-only review snapshot. Record same-family review provenance separately from different-family review. A pre-dispatch admission refusal can retry after approval. An uncertain write keeps its existing review hold.

## Human-readable queued job names

Project titles from the saved task and workspace in the existing queue. Retain explicit titles when supplied. Resolve retry metadata from the parent before writing the receipt. Use the same title in the CLI, job history and Jobs API.

## Owned follow-ups and repeated alerts

Orchestration and pipeline outcome alerts use the producer's job identity and opt out of independent alert response. The orchestrator records attempt details and controls its subtask cascade. Operator Alerts continues to own delivery and per-channel deduplication.

## Routing and release closeout

Verify process start time at the jobs owner boundary before counting, resolving a live attempt or cancelling it. A persisted route result identifies its exact recorded attempt even after the process exits.

Use typed Decision for exact harness and model selection. Admission and launch independently verify the DSH binding. The existing closeout owns the gate, Git verification, and release receipt, retaining the job branch if release needs recovery.

## AH-18 — Read-only host admission

For a contained read-only dispatch, prefer an admitting peer after local capacity is exhausted. If placement confirms it owns no running peer job, reserve and run on the origin through the same dispatch path. Read-only placement prefers admitting destinations and can use a verified busy destination. Already-held read-only dispatches use this path under their original queue IDs.

Classify dispatches by side-effect permissions. Normalize new requests and stored retries to the same baseline CLI access at shared dispatch, before launching the native harness.

## Saved-work handoff

For a retryable read-only quota outcome, keep the parent queue claim and structured job controls while the orchestrator chooses an alternate route. Use the existing typed routing decision and billing admission checks. Managed CLI processes use the existing worker environment marker to refuse job creation at the command boundary.

The Metaharness quota operation reads a local plan reset report from its existing SSSS plugin-state storage and exposes the provider windows separately. AI Models carries the same fields from the quota response.

Read the Codex model inventory after the account admission probe so a cold inventory can become available without a second route. The account's order supplies the Luna preference among eligible IDs.

Native continuation yields the refusing harness, exact model and verified branch tip on quota failure. The existing cascade starts from that tip with the original review base and routes to another admitted harness. It gives the new worker the original task and the recovery diagnostic. For quota fallback, prefer the first eligible Luna ID in account inventory order, then the eligible Codex default. The current account lists `gpt-6-luna` before `gpt-5.6-luna`. Read-only review checks fresh admission after quota and Lesson Review shares the model guard. Replay prioritizes least recently attempted parents within the existing workspace lock.

## Claude review and Fable routing

Apply model-family rules to the exact admitted model IDs before Decision sees candidate pairs. Reuse the same route when the operator chooses a review harness to avoid inheriting its native default. At dispatch, reject forbidden review targets and fallbacks before reaching the provider. Keep independent-family, account inventory and billing checks in force.

## Lesson Review handoff design

Expose the operation in the existing jobs service. Reuse detached job reservation and the orchestration checkpoint store. The orchestration owns harness selection, recovery and review. Its lesson follow-ups carry the same scope and included-plan policy on replay. The route closeout reviews the immutable diff and returns the branch for operator disposition. Lesson Review verifies command evidence through the existing Composable CLI owner.

## Release gate fixture dependencies

## Saved-session retry design

The orchestrator distinguishes an original incomplete run from an incomplete resumed turn. After a resumed turn returns no completed result, it retains the continuation evidence and places the original job in the existing owner-review state. The scheduler does not launch another worker while prior effects remain uncertain.

Use the existing `decisionFixture` and model validator seam in the pipeline cancellation child process. Bound the cascade review fixture to one candidate using its existing attempt option. The test harness continues to exercise real worktree and publication operations.

## Account model discovery and Decision provenance (R57)

The node-local Metaharness catalog projects native account and provider data. The AI Models owner supplies AGY account inventory and the Anthropic API catalog. Auth owns credential lookup. The existing Automations binding owns full periodic refresh. A route initializes or refreshes only the AGY inventory slice when it is due. Read the atomic persisted projection back before using it. Observe the status of each source independently of the aggregate run. Reuse last-good verified AGY rows within the owner freshness rules. Codex eligibility still requires its signed-in CLI account list. Record the Anthropic API source for what it proves.

Decision owns the actual Jev request, model profile and credential. Pass the admitted exact candidates, excluded rows, inventory source status, and matching empirical and benchmark evidence. Return correlation fields and the offered candidate provenance and keep them with the run receipt. Reapply model support and billing gates at launch. Provider transport status and per-source inventory status remain independently observable.

Claude account readiness uses the SDK initialization result under the same admitted credential and a no-prompt, no-persistence configuration. The routed request and prelaunch check use the resolved exact model IDs. Keep the API catalog as a separately attributed projection.

## Public package project labels — 2026-12-03

The owner job formatter applies casing to generic slug segments. It retains the existing declared plugin display names.

## Gate and updater remediation ownership (R56; audit A-144/A-145)

The gate adapter owns harness-specific configuration and response encoding. Hermes and Cursor must point fail-closed hooks at stable launcher files outside the replaceable Total Recall package. `src/gate-adapters/hook-files.mjs` owns the shared bounded wait, payload forwarding, decision pass-through, denial callback, and atomic launcher write. `src/gate-adapters/hermes.mjs` and `src/gate-adapters/cursor.mjs` own launcher location, native denial shape, hook install/remove, and verification; `src/gate-adapters/index.mjs:installAll` coordinates installation after an update. Preserve unrelated hook entries. Updater status must not imply that a missing launcher is installed.

Upstream observation (`src/tracker.mjs:inspectUpstreamFleet`) and update execution (`src/harness-updates.mjs:updateHarnesses`) are separate owners. The updater uses `HARNESS_UPDATERS` for install-specific commands and ownership, performs sequential bounded work, reserves time for a verified version readback, and reinstalls a changed harness's gate. Pinned runtimes and externally managed installs remain with their installer; idle-only updates remain idle-only; DSH uses its verified package prefix and forward-only version comparison. Each row records the observed result rather than treating an unimplemented updater as current.

Deployment proof is separate from code proof. The installed plugin's maintenance receipt is authoritative for an update attempt; node adoption and a running harness's reload/restart state are separate evidence. A source tree or passing fixture does not establish that remote hook configuration moved or that a running process loaded it. This work leaves CLI ownership and scheduler placement unchanged unless a live receipt demonstrates a gap.

## Gate launcher and harness updates — 0.5.0, 2026-11-16

## Repeated multilingual evaluation

Use the registered Composable CLI as the study entry. Store an SSSS study plan and link the existing per-round receipts. Retain each model's node for both settings and alternate their order. Aggregate pass counts and paired forecast scores through the owner read operation.

## Per-model harness profiles

Use the native SSSS plugin store for profiles and batch receipts. Send fixed task briefs through included-plan Metaharness dispatch, and validate and replay proposed argv in the existing evaluator worker. Keep the evaluator and fixture values outside the model brief.

## Metaharness evaluation batch

Metaharness owns execution, comparison and the SSSS batch receipt. Use the existing Mesh direct execution transport, a caller-supplied source checkout on each node, and clean Git archives. Offer a declared, read-only latest-receipt operation.

MH-MAINT-01. Keep installer operations sequential because some packages share an npm prefix. Cap an individual installer during a fleet pass, reserve time for version readback and leave the overall deadline unchanged. Verify the version command exited successfully before reporting current or updated.

`src/gate-adapters/hook-files.mjs` owns `gateLauncherScript(cli, denial)` and `writeGateLauncher`: a POSIX sh file that keeps the payload, waits up to 15 s for the command (`TR_GATE_WAIT_SECONDS` overrides), runs it, passes exit 0 or 2 through, and otherwise prints the adapter's denial and exits 2. Adapters supply the denial shape. The launcher is written outside the Total Recall package and is named `total-recall` (`~/.hermes/agent-hooks/total-recall`, `~/.cursor/hooks/total-recall`), so the hook line still contains `total-recall preflight gate --harness <id>` for every reader, including the Hermes plugin's `hasNativeGate`. Hook timeout is 30 s to cover the wait and the gate. `src/harness-updates.mjs` holds one row per harness in `HARNESS_UPDATERS` and one function, `updateHarnesses`, reached by `maintenance --harnesses` and a daily task that `setup` places with the others. It is separate from the 15-minute `maintainIntegrations`. Builds are compared by version numbers and commit ids, not whole lines. One run has a nine-minute budget under the ten-minute task limit.

# META_HARNESS_UNIFICATION — Architecture

## MH-WORKTREE-01 cleanup ownership

The temporary-checkout owner uses Node's recursive removal retry handling in normal disposal and setup rollback. Existing Git handling and workspace-claim release remain in their current locations.

## Derived goal length boundary — 0.4.8, 2026-11-16

Cap only fallback goals at their construction sites: cascade, pipeline Implementer and race candidates. Preserve explicit goals and the shared `sessionOptions` validation. Other pipeline stages already cap prompt-derived goals; `runSession` already caps its default goal. Tests inspect dispatched goals and full prompts with isolated dispatch functions; no external harness contract changes.

## Ancestor ACL preservation — 0.4.7, 2026-11-16

`grantAgentAccess` receives the resolved account uid/gid and an injected ancestor stat defaulting to `fs.statSync`. Only ancestors without mode-based traversal need ACL inspection. Forward the same injected exec to `getfacl`; recognize access `user:<name>:` and `user:<uid>:` entries while excluding default and other-user entries. Inspection errors stop the operation with an acl-package diagnostic. Existing ancestor entries remain untouched regardless of their permissions. Explicit grants and final git protection retain their established ordering.

## MH-AGENT-USER design — 2026-11-16

agent-user owns validated operator configuration and getent/setfacl calls. Worker resolves account before bootstrap and establishes a stable job identity before per-job grants; runSession forwards runAs into the Claude driver's spawn and child drivers. HOME/USER/LOGNAME select the account, with root-specific Claude/XDG paths removed only for switched launches. A subprocess under the target uid/gid verifies home access after Node is granted; provisioning remains the operator's responsibility. The child environment grants Git safe.directory only for the selected checkout, since ACLs preserve root ownership (Git official git-config safe.directory/command-scope contract verified 2026-11-16). MCP receives explicit root-brain addressing but ACLs only for its own inbox/events and plugin source/Node. Operator replies need no Decision subprocess; rules approval failures deny. Auth-backed MCP alert subprocesses may fail while job events remain visible. Tests inject OS/uid/exec; real uid switching is separate from mocked ACL evidence. The declared test host must expose the real unified catalog used by benchmark integration tests.

> **Project Prefix**: `META_HARNESS_UNIFICATION`
> **Kanban State**: 🏗️ In Progress
> **Author**: Antigravity
> **Date**: 2026-11-02
> **Based on audit**: META_HARNESS_UNIFICATION_AUDIT.md (Complete, 14064603b9d0c871adbe3043726ff955d15d45f0)

---

## Derivation and ownership
This architecture derives directly from findings A-001 through A-011 in the completed audit, requirements R1 through R14 in the PRD, and the empirical findings in `META_HARNESS_RESEARCH_REPORT.md`. The implementation unifies all coding agent harness logic into the plugin repository (`tr-plugin-cli-agents` unified as `tr-plugin-meta-harness`), registered in Total Recall as the authoritative `meta-harness` plugin with a backwards-compatible `cli-agents` alias.

Total Recall core retains thin command delegation for `total-recall harness ...`, routing requests to the unified engine. Memory retrieval, SSSS vault persistence, mesh transport, typed decisions, code-quality gates, operator alerts, and secrets resolution remain owned by Total Recall core and their respective plugins (`auth`, `decision`, `code-quality`, `alerts`, `system-monitor`, `mesh`).

## First-principles retain, replace, and remove decisions
- **Retain**:
  - The process worker and execution isolation in `src/worker.mjs` and `src/executor.mjs`.
  - The mandatory Total Recall task context bootstrap and task-matched command discovery (`help "<task>" --json`).
  - Stdin streaming and bounded timeout handling that prevents argv secret leakage.
  - Multi-node mesh dispatch through authenticated `total-recall mesh exec`.
- **Replace**:
  - Replace the split-brain duplicate logic between Total Recall core and the plugin by extracting pure routing, scoring, adapter validation, and bootstrap construction into the vendorable `capability/index.mjs` brick consumed by the plugin CLI and worker.
  - Replace hardcoded fallback version maps with dynamic execution (`<binary> --version`, `npm view <pkg> version`, and native changelog inspection).
  - Replace manual harness selection with a two-stage Cost-vs-Frontier Smart Router (`src/router.mjs`) combining up-front Jev complexity classification (`decision`) with verification-gated escalation (`code-quality`).
  - Replace single-agent unverified execution on complex tasks with role-specialized, worktree-isolated coordination (`src/coordinator.mjs`) and post-run SSSS trajectory learning (`src/learner.mjs`).
  - Replace the broken `ui/card.js` initialization that reads empty `catalog` data with direct `status`, `quota`, `benchmarks`, and `route` consumption under the descriptive brand "Metaharness".
- **Remove**:
  - Remove all deprecated Google `gemini` CLI adapters, commands, and options across core and plugin sources.
  - Remove `tr-plugin-sticker-generator` across all project and global plugin links, registrations, and surfaces.
  - Remove hardcoded Node version paths (`.nvm/versions/node/v24.12.0/`) that fail on modern Node runtimes.

## Component architecture

```
+-------------------------------------------------------------------------+
|                            Total Recall Core                            |
|     bin/total-recall.mjs [meta-harness | cli-agents | harness]          |
+------------------------------------+------------------------------------+
                                     |
                                     v
+-------------------------------------------------------------------------+
|                    Metaharness Plugin (cli.mjs)                        |
|                                                                         |
|  +-------------------------------------------------------------------+  |
|  | Vendorable Capability Brick (capability/index.mjs + BRICK.md)     |  |
|  |  - Zero host imports (pure ES module, vendorable via tr vendor)   |  |
|  |  - 15 Built-in Adapters + Custom Adapter Schema Validator         |  |
|  |  - Task Complexity Classifier & Cost-vs-Frontier Utility Engine   |  |
|  |  - Benchmark Matrix (SWE-bench Pro, Terminal-Bench 2.0, AA Index) |  |
|  |  - Universal Bootstrap Envelope & Gate Cascade Evaluator          |  |
|  |  - Empirical Scorecard Aggregator                                 |  |
|  +-------------------------------------------------------------------+  |
|            |                        |                        |          |
|            v                        v                        v          |
|  +-------------------+   +--------------------+   +------------------+  |
|  | Smart Router &    |   | Multi-Agent        |   | Self-Learning &  |  |
|  | Telemetry         |   | Coordinator        |   | Alerts Engine    |  |
|  | (src/router.mjs)  |   | (src/coordinator)  |   | (src/learner.mjs)|  |
|  | - quota / usage   |   | - Architect (plan) |   | - SSSS receipts  |  |
|  | - benchmarks sync |   | - Implementer (wt) |   | - Empirical score|  |
|  | - Jev decision    |   | - Verifier (cross) |   | - Friction rules |  |
|  | - Gate cascade    |   | - Council & Race   |   | - alerts triggers|  |
|  +-------------------+   +--------------------+   +------------------+  |
|            |                        |                        |          |
|            +------------------------+------------------------+          |
|                                     |                                   |
|                                     v                                   |
|  +-------------------------------------------------------------------+  |
|  | Execution, Upstream Tracker & Universal Bootstrap (worker/tracker)|  |
|  |  - Pre-spawn `total-recall context` + `tr-preflight --ack`        |  |
|  |  - Dynamic `--version` & `agy changelog` upstream tracker         |  |
|  |  - Local stdin execution & mesh node placement (`system-monitor`) |  |
|  +-------------------------------------------------------------------+  |
+-------------------------------------------------------------------------+
```

## 1. Universal Total Recall + SSSS Contract (`src/worker.mjs` & `src/setup.mjs`)
Every harness execution—whether invoked via `dispatch`, `route --execute`, or `coordinate`—enforces a four-step fail-closed protocol:
1. **Context Capsule & Preflight Receipt**:
   - Runs `total-recall context "<task>" --action <effect> --format json` and requires `ready: true` under the configured context budget.
   - Runs `total-recall preflight ack --task "<task>" --action <effect> --json` and requires a receipt for the project and any separate execution checkout.
2. **Bootstrap prompt (`totalRecallBootstrap`)**:
   - Includes the operating context and up to 12 matches from `total-recall help "<task>" --json`. On-demand help is available even when no matches are returned or the included-plan-only job skips the search. Whole CLI, plugin and composed-command inventories stay out of the payload.
3. **Secret-Free Credential Hydration**:
   - Resolves any required provider token (`OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `XAI_API_KEY`, `ANTHROPIC_OAUTH_TOKEN`) exclusively via `total-recall auth secret get` into the child process environment, never via command-line arguments.
4. **Post-Run SSSS Receipt**:
   - Records a secret-free execution receipt (`harness`, `model`, `node`, `role`, `durationMs`, `exitCode`, `finishedReason`, `gatePassed`) for empirical scoring and self-learning.

## 2. Google Antigravity (`agy`) Modernization & Extensible Adapter Registry
1. **Google Antigravity (`agy` v1.4.x)**:
   - Binary: `/Users/gregoryiteen/.local/bin/agy` (or system `PATH`).
   - Non-interactive execution: `agy -p "<prompt>" --mode accept-edits --output-format json` (or `--mode plan` when acting as an Architect/Verifier).
   - Inspects structured `finished_reason` (`stop`, `print_timeout`, `interrupted`, `error`) and parses `agy changelog` to detect upstream releases (such as v1.4.12 over installed v1.4.10).
2. **15 Built-In Harnesses + Custom JSON Adapters**:
   - Primary & extended adapters: `agy`, `claude`, `codex`, `grok`, `ollama`, `hermes`, `dsh`, `openclaw`, `muse`, `pi`, `aider`, `goose`, `openhands`, `cline`, and IDE CLI runners.
   - Custom adapters: Loaded dynamically from `~/.agent/skills/total-recall/config/harnesses/*.json` and `<repo>/.meta-harness/adapters/*.json`, managed via `total-recall meta-harness adapter list|add|remove`.

## 3. Usage, Quota & Benchmark Intelligence (`src/router.mjs`)
1. **Unified Quota Telemetry (`meta-harness quota`)**:
   - **Subscription Windows (`claude`, `codex`, `agy`, `grok`)**: Reads local statusline/session state and recent `finished_reason` outcomes to report `fiveHourPct`, `weeklyPct`, and `resetsAt`.
   - **Metered Credits (`dsh` / OpenRouter)**: Queries OpenRouter `/api/v1/auth/key` using `OPENROUTER_API_KEY` from the Total Recall auth store to report remaining USD credits and daily/weekly burn.
   - **Local Hardware Headroom (`ollama`, `hermes`)**: Queries `total-recall system-monitor` across local and mesh nodes to report `freeMemoryGb` and `loadAvg`.
2. **Benchmark Matrix (`meta-harness benchmarks`)**:
   - Combines curated 2026 coding agent baselines (*SWE-bench Verified*, *SWE-bench Pro*, *Terminal-Bench 2.0*, *LiveCodeBench*), optional live sync from the Artificial Analysis API (`ARTIFICIAL_ANALYSIS_API_KEY`), and the local empirical pass-rate ledger stored in `~/.agent/skills/total-recall/config/meta-harness-telemetry.json`.

## 4. Cost-vs-Frontier Smart Router & Gate Cascade (`src/router.mjs`)
`total-recall meta-harness route "<task>" [--tier auto|local|economy|standard|frontier] [--execute] [--gate]`:
1. **Stage 1: Complexity & Quota Classification**:
   - Classifies task intent into four tiers:
     - `local` (cost $0): Documentation checks, log/diff summaries, commit messages, formatting sweeps -> routed to `ollama` or local `hermes` on the mesh node with the highest free memory.
     - `economy` (low cost): Single-file edits, boilerplate generation, simple unit tests -> routed to `dsh` (DeepSeek V4.1 Flash) or `agy` Flash.
     - `standard` (workhorse): Multi-file feature work, test suite repairs, CLI subcommands -> routed to `codex`, `claude` (Sonnet), or `agy`.
     - `frontier` (maximum intelligence): Cross-cutting architecture, security audits, concurrency/race debugging, or tasks touching >5 modules -> routed directly to `claude` (Opus), `agy` (Pro/Ultra), or `codex` high-reasoning.
   - Automatically skips any harness that is uninstalled, offline, or above 90% of its 5-hour/weekly quota ceiling.
2. **Stage 2: Deterministic Verification Gate Cascade**:
   - When `--execute --gate` is supplied, the router executes the selected tier first, then runs `total-recall code-quality gate --tier fast` (or a specified test command).
   - If the gate fails on a `local`, `economy`, or `standard` tier, `evaluateGateCascade` automatically escalates the task—attaching the structured gate failure output—to the `frontier` tier.

## 5. Role-Specialized Multi-Agent Coordination (`src/coordinator.mjs`)
`total-recall meta-harness coordinate "<task>" [--pattern pipeline|council|race]`:
1. **Pipeline Mode (`Architect -> Implementer -> Verifier`)**:
   - **Step 1 (Architect)**: Runs in read-only mode on a high-reasoning harness to produce a concise file-level execution contract.
   - **Step 2 (Implementer)**: Runs in an isolated git worktree (when `--worktree` is active) using the smart-routed implementation harness.
   - **Step 3 (Verifier)**: Selects a harness from a **different model family** than the Implementer (cross-family verification) to audit the diff alongside deterministic `code-quality` checks.
2. **Council Mode (`council`)**:
   - Dispatches parallel read-only prompts to up to 3 distinct harnesses and synthesizes consensus and disagreements.
3. **Worktree Race Mode (`race`)**:
   - Spawns 2 candidate harnesses in isolated temporary git worktrees (`git worktree add --detach`) and selects the first candidate whose patch passes verification, cleaning up temporary worktrees afterward.

## 6. Self-Learning Outer Loop & Operator Notifications (`src/learner.mjs`)
1. **Self-Learning Loop (`meta-harness learn`)**:
   - Reads execution receipts from `~/.agent/skills/total-recall/config/meta-harness-telemetry.json`.
   - Computes updated empirical pass rates, latency percentiles, and cost-efficiency scores per `(harness, taskCategory)`.
   - Identifies recurring failure patterns (such as timeouts, invalid CLI flags, or gate failures) and generates actionable friction recommendations (`--propose` writes to Total Recall friction/memory).
2. **Proactive Operator Notifications (`meta-harness alerts`)**:
   - Integrates with `total-recall alerts send` to emit operator notifications when:
     - Any primary harness crosses 85% of its 5-hour or weekly quota window.
     - A verification gate fails after frontier escalation.
     - A coordinated multi-agent pipeline completes.

## 7. Vendorable Capability Brick (`capability/`) & Bundled Skill (`skills/`)
1. **`capability/index.mjs` & `capability/BRICK.md`**:
   - Self-contained ES module with zero imports from Total Recall internals or parent directories.
   - Exports `createMetaHarness`, `ADAPTER_CATALOG`, `EXTENDED_ADAPTER_CATALOG`, `validateAdapterManifest`, `classifyTaskComplexity`, `selectOptimalHarness`, `buildBootstrapEnvelope`, `evaluateGateCascade`, and `computeEmpiricalScorecard`.
   - Satisfies `node .agent/skills/plugin/scripts/record.mjs /Users/gregoryiteen/github/tr-plugin-cli-agents --scaffold` with zero warnings.
2. **`skills/meta-harness/SKILL.md`**:
   - Bundled inside the plugin and synchronized to `.agent/skills/meta-harness/SKILL.md`, providing agents with clear instructions for `route`, `quota`, `benchmarks`, `coordinate`, `learn`, `adapter`, and `dispatch`.

## 8. Interface design and card specification (`ui/card.js`)
- **Brand name**: Metaharness (registering `<meta-harness-card>` and backwards-compatible `<command-fleet-card>`).
- **Operational views**:
  1. **Fleet & Quotas**: Mesh node switcher (`local`, `cloud`, `macbook`), live installed vs. upstream version badges, and quota/RAM health indicators.
  2. **Smart Router & Benchmarks**: Displays top-ranked harnesses across SWE-bench Pro, Terminal-Bench 2.0, and local empirical pass rates, plus interactive route inspection.
  3. **Docs & Changelogs**: Displays official documentation verification status and upstream changelog highlights.

## 9. Automated Subagent Multi-Step Orchestrator & One-Way Valve Pipeline
1. **Four-Stage Decomposed Pipeline**:
   - `Explorer` (Read-only, Local / Zero-Cost runner: Ollama/Hermes): Scans workspace, lists matching file patterns, identifies symbols, and reads relevant documentation in a disposable scratchpad.
   - `One-Way Valve Compression`: Extracts only critical filenames, symbol signatures, and relevant lines (<500 tokens), preventing raw search output from bloating orchestrator memory.
   - `Architect` (Read-only, Frontier model: Claude/Codex/Agy): Synthesizes the architecture blueprint and file modification list based on the compressed digest.
   - `Implementer` (Read/Write, Target model): Executes file modifications strictly against the blueprint.
   - `Verifier` (Read-only, Heterogeneous model family): Audits diffs and runs test gates in an isolated Git worktree (`git worktree add --detach`).
2. **Context Isolation**:
   - Subagents run in isolated scratchpads; only structured digests cross the parent boundary, protecting the 7,000 token context capsule from context rot.

## 10. Multi-Platform Thread Management, PR Workflows & Cross-Model Review Engine
1. **Thread Lifecycle Store (`src/threads.mjs`)**:
   - Manages asynchronous threads across agent platforms (`agy`, `claude`, `codex`, `dsh`, `hermes`, `openclaw`, etc.).
   - Schema:
     `{ id, title, platform, model, branch, worktreePath, status, createdAt, updatedAt, turns: [{ role, agent, content, timestamp }], review: null }`.
   - Persists state in `~/.agent/skills/total-recall/config/meta-harness-threads.json`.
   - Thread status lifecycle: `active` -> `review_pending` -> `approved` -> `completed` (or `failed`).
2. **Automated Cross-Model Adversarial Code Review Engine (`src/review.mjs`)**:
   - Retrieves Git diff using `git diff <base>..<head>`, `git diff --staged`, or PR commits.
   - Assigns an adversarial reviewer from an alternative model family (`anthropic` for `google`/`openai`, `google` for `anthropic`, etc.).
   - Dispatches structured code review prompt evaluating:
     1. Vulnerabilities / Security blast radius.
     2. Invariant adherence & breaking changes.
     3. Code quality, test coverage, and documentation freshness.
   - Parses verdict: `APPROVE`, `REQUEST_CHANGES`, `NEEDS_DISCUSSION`.
   - Directly attaches review receipt to the active thread and emits desktop notification if review requests changes.

## Re-audit decisions (R18–R23)
- **Catalog**: `src/model-catalog.mjs` becomes a projection of `agy models`, `ollama list`, OpenRouter, Artificial Analysis and the SWE-bench Pro leaderboard. Reads never write or fabricate; an unsynced catalog is empty. Leaderboard rows stay separate from harness models unless their normalized names match. Adapter `qualityScore` and `costScore` remain routing priors and are labelled as priors.
- **State location**: `src/paths.mjs` resolves the brain lazily (`TR_SECRETS_BRAIN`, then `AGENT_DIR`). The test runner imports `test/isolate.mjs`, which points these at a temporary directory.
- **Receipts**: an append-only SSSS ledger through the native `PluginStateStore`, the pattern already used by the decision and image-generator plugins. Quota walls are folded from receipts, so there is no second store. `worker.mjs` stays self-contained because it is streamed to remote nodes.
- **Isolation**: writing stages run in `git worktree` checkouts on `meta-harness/<id>` branches. The plugin commits there and never merges; the branch is the deliverable the operator reviews. Writing stages refuse to run outside a git repository.
- **Credentials**: an adapter may declare `credentials: { ENV_NAME: [secret names] }`, hydrated through `auth secret get` for that adapter's dispatch only. The ambient allowlist carries no provider keys.
- **Identity**: the repository directory stays `tr-plugin-cli-agents` until the operator authorizes renaming the GitHub repository, because that is an outward-facing change.

## Completion architecture (R24–R28)

The plugin owns process lifecycle and local reasoning as well as coordinated work. Core entrypoints retain stable thin delegation contracts for existing consumers; provider arguments, credentials, subprocesses and harness registry belong to the plugin. The shared dispatch boundary records execution metadata and contains unsupported read-only runners.

Thread lifecycle uses the existing native SSSS plugin state mechanism, keeping canonical validated state with atomic ownership and fail-closed corruption handling. All pipeline state creation is inside cleanup protection. Candidate success requires a deterministic gate or is explicitly reported as unverified; failed work is never retained as a successful deliverable.

Per-task context economy remains generic core memory infrastructure. Audit semantic retrieval, vicinity expansion and compaction separately, then verify their composed path on real tasks and fixtures. Mandatory rules cannot be dropped by retrieval ranking. The worker consumes the configured bounded context; CLI/plugin references are discoverable and task-relevant command context is bounded. Measurements describe delivered context, not only an isolated helper.

CLI validation rejects unsafe IDs and preserves adapter-declared auth/credentials/docs. Card controls call real declared operations and carry the selected node/thread. Owner quality state must point to this repository's commands, never an inherited unrelated product configuration.

## Whole-job mesh execution (R29)

`src/remote-operation.mjs` serializes the supported route/coordinate/review options into argv data and uses `executeOnNode` with a `direct` request. It requires an explicit absolute remote cwd before transport, forwards a bounded job timeout, and invokes the installed owning CLI with `--cwd <remote path> --node local --json`. The destination CLI owns all isolated checkouts, auth, receipts and cleanup; no local checkout is created for a forwarded job. Responses retain the destination's payload and add node/workspace/deliverable identity. Transport failure and job failure remain distinct; neither can return success or fall back locally.

The helper returns no forwarded result for local/self targets, preserving existing local paths. Execution without an explicit node does not turn an advisory automatic remote placement into a remote job without a workspace mapping. Tests inject the executor boundary and verify argv, failures, identity and absence of local dispatch; these tests do not certify remote agent readiness or live work.

## Release hardening (R30)

`runProcess` and `createWorktree` track what they own in-process. The CLI handles SIGTERM, SIGINT and SIGHUP by stopping tracked process groups, removing tracked worktrees and their unfinished branches, and failing open pipeline threads. The gate runs through `runProcess`, so it is asynchronous and stoppable. A forwarded job defaults to the one-hour maximum, `--timeout-ms` overrides it, and direct transport carries up to 16 MiB. Plan-only routing reads harness state from the selected node.

## Routing enforcement (R31)

The manifest declares `gate.router` and direct-harness `gate.owned_commands`, which core's gate reads. `installAll` installs the adapter for each binary present, and maintenance repeats it. Runs started here set `TR_META_HARNESS_RUN`.

## Native state verification (R32)

The owner script `npm run ssss:validate` selects its checkout through `--target .`. The verifier imports the selected checkout's state entry points and exercises the existing native store against a temporary brain. Canonical VFS reads and event replay verify the document/event chain. Rejected domain mutations, malformed canonical documents and invalid operation envelopes are checked in the same disposable scope. Code Quality invokes this named script using its normal repository configuration.

## Route latency (R32)

`routeTask` inspects once and shares the result. `inspectAgents` probes concurrently. Fleet telemetry is read only for local-tier placement or a remote node. The metered balance is read only when a metered harness is in the ready pool, and a balance read is cached for 5 minutes. `quota` keeps its complete report. `dispatchAgent` already re-inspects its harness before running.

## Warnings and real installs (R33)

Adapters declare `warnings: { delivery, via, source }` beside `level`. `emit` reads `decision.warning` on allow. Core owns modes and the decision; adapters own only how a harness hears about it.

## Metaharness CLI and runtime acceptance — 2026-11-05

The route planner and runtime executors share the adapter inventory. Execution remains subject to fresh Total Recall context, native auth, target selection, code-quality gate and validated receipt storage. Expose operation semantics and prerequisite failures through CLI JSON before binding the card. Extracted pure planning functions belong to the declared capability artifact. Agent execution, documents maintenance and state stay in the installed host integration.

Use the host's 600-second ceiling for foreground dispatch, with a lower worker request maximum to leave time for bootstrap and cleanup. For Codex JSONL, retain assistant and terminal frames and apply a separate raw transport bound. Count native Claude permission denials without logging tool input. An explicit request may forward scoped Claude command approval using its documented permission syntax. Existing native deny rules and Total Recall gates still apply.

A signed-out native account returns an auth failure before spawning an agent. A provider rejection after a successful login probe goes through the worker's shared error classifier. Both flow through the existing receipt, credential-block and scorecard logic. The native CLI owns subscription renewal; the plugin does not substitute an API key or expand tool permissions.

## Live thread status and plugin pages in Total Recall (R34)

Metaharness establishes one main-thread identity for an executing task and carries it through local, background and mesh execution. The owner links each agent attempt to its main thread before dispatch and records a terminal state and finish time when the attempt ends. Reuse the validated SSSS thread and execution state and the existing outcome receipts. Associate remote jobs with their owner node and project. Preserve existing thread and receipt readers and reconcile interrupted jobs using verified process or node state.

Expose bounded status summaries through a manifest-declared read operation. Return thread and agent identities, labels, project or node, current state, and known timestamps. Use the authenticated plugin bridge and query the existing mesh owner for remote status. Keep full prompts, logs and credentials outside the status summary. Return explicit coverage and errors when the source cannot verify a status.

Total Recall provides the card link and full-page route through its existing plugin details and workspace loader. Metaharness supplies the thread view. Its page refreshes while visible with a bounded request cadence, preserves expansion while data updates, and displays the most recent verified state when a refresh fails. Use native link navigation and keyboard-accessible disclosure controls. [React Router routing](https://reactrouter.com/start/declarative/routing) · [W3C disclosure pattern](https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/)

## OpenClaw gate (R35)

OpenClaw runs hooks only from plugin code, so Metaharness ships a small OpenClaw plugin beside its adapter, in `src/gate-adapters/openclaw-plugin/`. The plugin holds no decision logic. It asks `total-recall preflight gate --harness openclaw` for each call, and the adapter reads the call and writes the answer as it does for every harness.

**Install.** `adapter.install` copies the plugin to `<state dir>/total-recall-gate/` and writes `gate.json` beside it, holding this machine's command path, the folders it needs on `PATH`, and Total Recall's package folder. The copy exists because the installed Metaharness path changes on upgrade and `gate.json` is machine state that must not land in a repository. It then runs `openclaw plugins install <dir> --link --force --accept-capabilities` and asks the running gateway to reload. Both consents are given because this is the machine owner's own plugin, installed by the owner's own installer. A later run changes nothing unless a file differs or the plugin is no longer registered, and it re-enables a disabled plugin, because the gate has no off switch.

**What the plugin sends.** The tool name and params, `derivedPaths`, the session (`ctx.sessionId`, then `ctx.sessionKey`), the agent's workspace as `cwd`, and `agent_id` only when the session key is a subagent's. `ctx.agentId` is used only to find the workspace. The child gets `HOME`, locale, `PATH` and `TR_*` variables other than the secrets password, never the gateway's whole environment.

**Warnings.** A warned allow holds its text by tool call. Tool-result middleware appends it to that call's result, so the model reads it with the output. The hook itself has no text field.

**When the gate cannot run.** A crash, a timeout or a missing command gives no decision. The plugin then applies `whenGateFails` itself: displaying, reading and searching stay open, as do plain Total Recall commands and changes inside Total Recall's package, and everything else is denied with the cause. OpenClaw's own `plugins disable` is outside Total Recall and always works, so the denial names it for an operator. The child's 8 second limit sits inside the hook's 10 second budget, so an agent reads the real reason rather than a host timeout.

**Tool classes.** Every tool in OpenClaw's catalog gets a class so the report's "unrecognized" list stays meaningful. Delegation tools are `agent`. `process` is `meta`, since it only controls an `exec` the gate already passed. `message` is `ui`, since it is how the agent talks to its operator. External actions such as `gateway`, `nodes` and `computer` have no class of their own and use `mcp`, which `decide` treats the same as `other`.

**Removal.** `adapters.removeAll` calls each adapter's `install({ remove: true })`. Only `total-recall uninstall` calls it. The preflight CLI still has no off switch.

## Managed launch admission and adoption (R36)

Validate a bounded public dispatch request at the CLI; trusted worktree/context metadata remains internal to coordination. The worker checks the native acknowledgement result before handing control to a harness. The mesh executor sends remote task JSON over stdin to the destination's installed dispatch command and preserves the result and node. The destination is the owner of containment and its receipt. The runtime maintenance allowlist is checked before any local or remote forwarding.

The read-only adoption command combines this host's adapter probes, native preflight configuration and recent decisions, and SSSS run receipts. Only local receipts with a successful native exit count as a managed completion; failed and unobserved rows remain distinct. Use the installed owner on remote nodes. A legacy version, missing access or failed query produces a visible evidence gap. No changes to gateway lifecycle, native policy defaults, vendor accounts, or production rollout are part of this source change.

## Included usage policy and deferred jobs (R37)

The owning plugin stores the local included-usage switch, fingerprint-bound Claude billing evidence and deferred job state through native SSSS. Policy activation can leave Claude blocked. Only a verified Max grant, matching key fingerprint and credit-only prepaid billing may admit Claude. The key is read from the Auth runtime and scoped to the native Claude process. A key rotation or expired proof blocks dispatch. Codex pins ChatGPT and the built-in provider, and reads current quota and credit availability through the native account protocol before a turn. Native provider errors still own quota rejection after a turn starts.

The common dispatch boundary applies policy and defers quota failures. The pool filters admission, and route execution can defer when a quota wall leaves no eligible runner. Direct requests retain replayable arguments under the original workspace. A partial write or an orchestration stage outside a stable checkout requires review before replay. The installed destination must prove the same included policy before any forwarded execution. The retry path checks policy again and claims one job atomically before running it.

## Mesh rollout for R36 and R37

The release is built from an immutable owner commit, transferred through the mesh and staged per host. A same-directory atomic rename switches the cloud's compatibility path to the checked release. That path stays available while the plugin manager records the canonical install. Verified stale project links target the shared compatibility path. The old checkout remains available for rollback until the live checks finish. The included-usage state is set through the staged owner before activation and remains in each host's own brain.

## Automatic memory handoff (R38)

Total Recall's JSON capsule exposes the offset of its selected task evidence within the existing context string. The worker uses the offset supplied by the renderer to separate the evidence from the operating context. It places the complete operating context and CLI references first, followed by quoted evidence and then the current request. This keeps citations close to the request and gives explicit operator corrections precedence over the excerpts. An older host supplies its original context as one block. Dispatch builds a fresh capsule on every turn and preserves the same preflight, workspace and permission checks.

The worker checks the supplied offset against the renderer's evidence heading and line boundary. It uses that one position and never searches through rule or evidence text for a heading.

## Two-Mac authentication repair (R39)

Issue the MacBook's replacement local client PAT through Auth in its serving brain and pass it only to the local Connect process. Verify the existing listener before and after; do not move or start a duplicate background daemon. Use Codex's native ChatGPT refresh or sign-in flow and leave healthy sessions on other machines intact. Keep the Claude grant proof and key checks on each host; a native Max login or an unbound API key is not managed admission evidence.

## Native Claude Max admission (R40)

Record the destination's verified subscription organization in the existing SSSS policy once the provider's Usage credits switch is off. Prefer that path to an API grant. Recheck the effective first-party Max login and account on every launch under the same credential overrides used for the turn. A changed or expired login fails admission. The provider owns the account overage switch and quota limits. Managed jobs continue to load their normal tool and instruction policy. Legacy grant bindings retain their key and expiry checks.

## Fleet coverage, OpenRouter admission, and tool output (R41)

Extend the existing per-host SSSS admission policy with optional OpenRouter bindings for verified built-in adapters. The binding holds an Auth key name and any selected model, with the credential resolved on the destination. Explicitly selected OpenRouter runs have their own billing label. Automatic subscription routing and retries remain on the included lane. For gateway agents, verify the provider and project credentials through the gateway's owner before accepting a route.

The worker consumes structured native completion events. It returns tool name, outcome, available exit status and bounded output independently of the final reply. Remove credential values from the reported output and keep raw transcripts out of the receipt ledger. Keep one shared installed plugin per host and resolve compatibility aliases to that owner.

## Tool output across the approved OpenRouter adapters (R42)

Normalize the DSH, Pi and Hermes native result frames through the existing bounded output path. For an OpenClaw run started by the worker, query the authenticated gateway for only the explicit session created for the run. Check the returned identity before reading its history and keep only native tool results. Use real exit status where the harness reports it. Retain the existing receipt summaries without persisting tool output. Surface documentation refresh failures using the owner's reported error.

Include the dispatch tool fields in the background worker's existing owner-only completion log. Keep the native state and receipt summaries separate. On REST tree access limits, discover Markdown paths through a bounded, unauthenticated Git clone with no checkout, then reuse the approved document downloader and integrity checks.

Use the existing bounded line reader for Pi's JSON stream. Retain only native tool completions, final assistant text and errors. Apply a separate transport cap to the full stream.

Reconcile remote process summaries from a matching terminal record when the operator reads the owner log. Store only status and exit metadata in local state.

## Default Chat handoff (R44)

Use the owner CLI for both operations. `chat-default` validates a registered adapter and stores its ID and optional launch URL through the native SSSS plugin state store. `chat-target` resolves that setting against the current adapter catalog and returns minimal display fields, a draft context containing the selected IDs, and an eligible launch URL. The owner allowlists documented Codex Chat links and explicit HTTPS destinations without credentials or query parameters. An external HTTPS launch leaves the context separate for the operator to copy. There is no session or provider operation in target resolution.

Use `ui/chunks/chat-handoff.md` for the static, owner-designed explanation. The host continues to own the authenticated launch and settings controls. The plugin's root `DESIGN.md` defines the colors, typography and spacing.

## Native Home and complete workflow catalog (R45)

Declare a native `home` panel and bind it from the Chat handoff block. It uses the authenticated command bridge to read `chat-target` and submits `chat-default` through a dedicated Save button. The selector uses actual adapter choices from the owner. The panel projects only adapter identity and handoff mode. A previously saved explicit destination appears in its edit field, and the bottom drawer owns selected brain scope and launching the resulting draft.

Organize the remaining commands into inventory, managed execution, routing, reviews, included access, quota recovery, documentation, fleet maintenance, run ledger, and routing evidence blocks. A block can bind safe fields from the owner JSON. Agent inputs, outputs, credentials, and account data stay outside metadata. Bundled Auth and the native SSSS setting provide the existing authority boundaries.

## Focused operator blocks — 2026-11-08

Store focused SSSS blocks in `ui/chunks` and reuse the owner commands, selected-brain access policy and existing design. Bind only verified output pointers. Keep privileged and sensitive controls behind existing safeguards.

## Running job cancellation (R44)

The worker owns cancellation state and the active process groups. The signal handler sets this state before it stops any child. Dispatch and coordination check this state before each launch. The operation finishes its WIP commit and worktree cleanup before the CLI records the terminal result. Job logs retain PID identity and results; PID files exist only while jobs run. Cancellation resolves these owner records and waits for the terminal log result. Node signal listeners remove the default exit behavior; use `process.exitCode` so output can drain (Node process and child process documentation, checked 2026-11-09). The cached Claude headless contract remains the source for native streams; this change adds no provider API.

Public local writing dispatch uses an owned branch and checkout so a cancelled dispatch can keep its WIP without committing the operator's working tree. Internal route and pipeline dispatch keep their existing checkouts. Each job also has a progress record. Attempt status records carry their owner's PID so an attempt ID from `watch` can resolve to the job log and its active PID file. No signal is sent from an attempt status alone.

## Job session control (R45)

**Session drivers.** `dispatchAgent` stops launching one-shot commands for harnesses that support a live session. A session driver owns the agent process for the whole job and has one interface: `start(brief, options)`, `send(text)`, `interrupt()`, `answer(requestId, value)`, `fork(atTurn)`, `close()`, plus a stream of normalized events (the A-107 event kinds, extended with `question`, `approval`, `plan`, `diff`, `usage`, `reroute`, `hook`, `subagent`).
- `ClaudeStreamDriver`: `claude -p --input-format stream-json --output-format stream-json --verbose --replay-user-messages --include-hook-events --forward-subagent-text --name <job> --session-id <uuid>`, plus `--max-turns`, `--max-budget-usd`, `--json-schema`, `--effort`, `--fallback-model` when set. `send` writes one user message line; `interrupt` sends the interrupt control message when `system/init` lists the capability, else SIGTERM (the session stays resumable).
- `CodexAppServerDriver`: `codex app-server --listen stdio://`, JSON-RPC over JSONL: `initialize`, `thread/start` (cwd, sandbox, approval policy), `thread/name/set`, `thread/goal/set`, `turn/start`; `send` = `turn/steer`; `interrupt` = `turn/interrupt`; `fork` = `thread/fork`; server requests (`requestApproval`, `tool/requestUserInput`) become `approval` and `question` events and are answered through `answer`.
- `ResumeDriver` (every other harness): runs the harness's existing one-shot command. `send` stops the run and starts it again with the harness's resume command and the message; `answer` is the same. Harnesses with no resume get the message at the next attempt and say so in `capabilities`.

**Capabilities.** Each driver reports what it supports from the harness itself (Claude `system/init` `capabilities`; Codex `initialize` result), never from a version. The job status records, per control, `native`, `metaharness` or `unsupported`.

**Control channel.** Each job has an inbox, `jobs/<job>.inbox.jsonl`, next to its events and status. `reply`, `approve`, `interrupt`, `goal`, `fork` and `resume` append a command line; the worker tails the inbox and calls the driver. For a remote job the CLI appends to the remote inbox through `mesh exec`. Each command gets an `ack` event. This keeps the worker free of sockets and works the same locally and over the mesh.

**Metaharness MCP server.** `meta-harness mcp` is a stdio MCP server with two tools: `ask` (the agent asks the operator; the call returns the reply) and `approve` (the permission-prompt tool). It reads `TR_METAHARNESS_JOB` to find the job's inbox and events. Claude gets it through `--mcp-config` and `--permission-prompt-tool mcp__metaharness__approve`; Codex through `-c mcp_servers.metaharness.*`; any harness with MCP gets `ask`. A question waits for a reply or the job's question timeout, then continues with "no answer; proceed on your best judgment" and records that.

**Approval policy.** `--approvals auto|operator|rules`. `auto` answers allow at once (full access stays the default, A-110). `operator` waits for `approve`. `rules` asks `total-recall decision` with the request and records the decision.

**Goal and completion.** The goal goes into the brief and, for Codex, `thread/goal/set`. When the agent finishes, the driver runs one more turn in the same session: "Check the goal against what you did. Answer with the schema {met, evidence, remaining}". Native structured output when available; otherwise Metaharness validates the JSON. `met: false` fails the attempt with `remaining` as the diagnostic for the next attempt (A-106).

**Limits.** Native limits are passed through. For the rest, the driver sums `usage` events and calls `interrupt` at the cap, then fails the attempt with `failureKind: 'limit'`, which does not escalate.

**Review before push.** After the gate passes, the cascade runs `review` on the attempt's diff with a reviewer of another model family (Codex reviewer through `review/start` when Codex is chosen). Findings marked blocking fail the attempt with the findings as the diagnostic; others go to the job result. The push (A-113) runs only after the review.

**Remote shipping.** `worker.mjs` is shipped whole to remote nodes and may import only Node built-ins. The drivers live in `src/session/*.mjs` with the same rule, and the executor ships the worker together with `src/session/` as one bundle.

**Watch.** `watch` renders the new event kinds: questions and approvals waiting, plan steps, diff summary, usage against limits, reroutes and hook events.

## Plans in every agent checkout (R46)

`createWorktree` links `<root>/docs/projects` into the checkout when the source exists and `git ls-files docs/projects` is empty (untracked or ignored). `commitAll` unstages the link the same way as `node_modules`. Tracked plans need nothing: the checkout has them.

## A-118 — Durable reviews, scheduled quota alerts, clean thread history

Review store beside threads; `alerts check` as a manifest task; remove the emit path; a one-time cleanup that selects threads by fixture titles from the test sources and records what it removed.

The review store is `config/meta-harness-reviews.jsonl`, through native `PluginStateStore` ledger operations. Each entry retains the selected diff, commit, reviewer, verdict, disposition and result. It exists independently of thread state. `reviews` reads the ledger. Failed writes return `reviewStoreError` and retain the completed result in the response.

`threads cleanup-fixtures --dry-run` previews exact fixture titles from the two source test files. Apply removes those threads and records their IDs, titles, statuses and retained IDs in one thread-store CAS operation. The cleanup ID makes repeat calls read the original record. Real end-to-end attempts do not match the fixture titles.

## A-117 — Maintenance placement and failure reporting

Setup reads selected-node tasks from the plugin manifest and assigns each full command to the selected hostname. It preserves unrelated task placements. Maintenance attempts every stale documentation source. Setup and gate failures do not skip documentation. The returned result reports each owner's failure; the existing daemon records the task exit and output.

## Route-to-session binding (R44; planned, not implemented)

Metaharness owns selection; core owns the gate and receipt persistence. Replace the pre-execution route timestamp with a versioned receipt written after a successful owner selection. Carry route ID, task and task digest, selected canonical harness, requesting session/run identity, acknowledgement fingerprint, timestamp and scope. Correlate completion with the actual caller rather than trusting a caller-supplied selection. Preserve session identity across permitted repository moves while checking the task and destination scope; concurrent sessions must not share authority. Re-acknowledging or changing the task must not silently renew an old selection.

Core compares the actual adapter's canonical harness with the current receipt. On mismatch, classify a narrow dispatch/read/review allowlist before any blanket plain-CLI, native-agent, UI or managed-run exemption. Shell composition cannot widen the allowlist. A matching binding only clears the routing restriction; receipt freshness, native permissions, repository consult and owning-plugin gates still apply. Keep enforce's owner-health fallback explicit and visible. Missing, malformed, legacy or unverifiable binding data cannot establish a match.

Change owner `cli.mjs`, `src/router.mjs`, `src/cascade.mjs`, `src/dispatch.mjs`, `src/worker.mjs` and `src/dispatch-request.mjs`; change core `src/core/preflight-receipt.mjs`, `src/cli/preflight.mjs` and `src/core/preflight-gate.mjs`. The core receipt writer must accept only a correlated owner result; public dispatch input must not be able to assert a trusted binding. Each managed attempt, including escalation and remote destination execution, binds the actual selected harness before work. Do not rely on `TR_META_HARNESS_RUN=1` alone. Retain the existing guarded-bookkeeping boundary so a log or stamp failure cannot change a decision; failed persistence must not claim that a binding exists.

The exact source evidence and spec matrix are in A-100. Native adapter tests must preserve real denial responses across the supported registry, including the Claude session and pre-tool contract, without claiming native hook coverage for an unsupported harness.

## MH-DEPS architecture (2026-11-15)

Keep bootstrap Node-builtins-only and delegate dependency work through its existing native preflight ack. Test its real preflight command with a generically bound host CLI and disposable skills/manifest/local package tarball; context/docs/help may be fixture responses while dependency restoration is a real subprocess. Separate ordering/failure probes cover both roots and no downstream calls on failure. Preserve existing production source if those tests pass.

### MH-DEPS integration boundary — 2026-11-15

Existing owner main receives the reviewed spec/docs commit by fast-forward. The declared test isolation module protects live stores; tests run against integrated source, never a clone. No runtime bump for tests/docs alone. Guarded Total Recall Git owns commit/push, and remote HEAD is verified after transport.

## Agent-user security completion — 2026-11-16

Discover git metadata before any ACL grants; do not follow symlink directories while walking the workspace. Resolve each existing checkout's common directory, including external submodule/worktree targets, and protect those plus each .git entry after writable grants. Refuse agent-owned metadata (owner permissions override named ACLs) and metadata symlinks before grants. The trusted in-process worktree module owns snapshots (device/inode/type and byte-exact file data) and checks them before its root git helper. Commit refusal must also prevent cleanup/status from re-entering git in that checkout. Bundle this module with portable workers. No trusted snapshot travels through public dispatch input or agent output.

The shared filesystem inventory records existing `.git` entries and bare repositories before launch. Every later worktree-module git call refuses newly appearing metadata before spawning git; discovery never follows workspace directory symlinks or enters metadata contents. Unrecorded checkouts retain the old behavior.

### Nov. 17 automation incident

Use the existing monitor, runtime and Operator Alerts paths. Keep credentials and alert deliveries with their current owners.

### Scoped interactive cache priority

Use Metaharness native plugin state for explicit canonical checkout roots. Attribute breaker tokens to usage-event time. Count all background and unrelated work in full.

## Codex lifecycle gate parity

Keep lifecycle configuration in the native Codex adapter. Use the existing Core advisory prompt and receipt reset handlers. Preserve other hooks even when they share a group.
### Job truth and limits (R-60 to R-65)

`readProgress` reports a dead owner as failed. `codex-models.mjs` reads the list Codex caches for the signed-in account.

### Truthful DSH results (R-66 to R-69)

`session/result.mjs` owns reading JSON out of a reply. `session/run.mjs` owns the correction turn. `session/resume.mjs` sums DSH step usage and maps its turn and tool frames; other harnesses keep their current handling.

## Background dispatch length (MH-BACKGROUND-LENGTH)

`run()` passes `background` (set when it runs as a detached job) to `runOperation`, which passes it to `validateDispatchRequest(request, { background })`. The limit is `BACKGROUND_TIMEOUT_MAX_MS` only when `background` is true and the node is local; `destinationDispatchRequest` validates without it, so a remote node never receives a longer attempt than it can run. The session timer already uses `request.timeoutMs`.

## MH-CODEX-STRICT-SCHEMA
`src/session/codex.mjs` sends `strictOutputSchema(schema)`: a copy in which every object lists all its properties as required and forbids others, recursively through properties, items, prefixItems, combinators and definitions. Results are still validated against the caller's schema (`readResult`), which a strict reply always satisfies. Claude and the caller's schema are unchanged.

## Runaway incident state

Share one SSSS state record between admission and the scheduled monitor. Use an expiring local lease for state transitions and alert delivery. Observe below-limit readings across 15 minutes before closing an incident. Dry runs never mutate incident state.

The internal reasoning request flag survives the remote boundary. Use it to suppress a second queue record. The reasoning adapter reports provider quota and retry timing through the existing deferred result that the caller understands.

## Caller-owned background work

The orchestrate entry point runs through the shared foreground job lifecycle by default so the caller's background process receives the terminal JSON and exit code. Explicit detachment and the single-job worker API retain their existing receipts. The host supports an opt-in longer deadline only for native CLI invocations, with the existing unattended API deadline separate. The bootstrap identifies project-management in normal project work and uses the existing instructions, capability and receipt flow.

## Background command lifecycle and adapter contracts

The caller tracks the subprocess and its completion. Task execution stays attached by default at local and remote entry points. The transport explicitly requests attached execution from older peers. Both headless adapters reuse the shared one-shot driver and parse their native completion evidence.

The Claude Code stream driver tracks main-session MetaHarness Bash jobs through native task start and outcome events. It keeps the session open through the resulting model continuation, counts each result against the existing budget, and hands the terminal result to the ordinary goal check. The outer session timeout and cancellation own stream teardown.

The attempt owns the live watchdog. The route controller writes the job boundary and terminal receipt, and carries forward the last concrete attempt error when no attempt passes.

Resolve the documentation authority from the existing `maintenance` placement. Use the mesh owner's authenticated execution for status, reads, searches and refresh requests from peers. Verify the destination's selected placement before reading its cache. The remote job-status command uses the same transport and preserves the receipt's owning node.

## Boolean flag values and deadline inheritance

`parseArguments` treats a `true` or `false` token after a declared boolean flag as that flag's value. `taskMode` and `detachRun` use the parsed value and remove both tokens from the child argv. `validateDispatchRequest` defaults `timeoutMs` to 3600000 for local detached dispatch and keeps 300000 otherwise. The worker persists `timeoutMs` with the saved request. `continueJob` validates the continued request through the same limits and uses the saved value unless the caller supplies `--timeout-ms`.

## Codex managed session visibility

The Codex session driver launches persistent jobs with a managed home and an explicit SQLite directory. It shares the existing native file sign-in and its lock by reference. On continuation, the driver imports the rollout for a legacy thread ID into the managed store and leaves the original available in its existing location. Usage telemetry reads both homes and counts an imported rollout once.

`DOC_SOURCES` in `src/documentation.mjs` holds the Grok index `https://docs.grok.com/llms.txt` (prefix `/build/`) and the Cursor index `https://docs.grok.com/build/agents-window/llms.txt` (prefix `/build/agents-window/`); `docs.grok.com` is on the approved origin list and keeps the Markdown-export fallback. `refreshDocumentation` compares the downloaded page count with the last complete set before writing `index.json`.

### Antigravity included route (INC-R1)

The policy gains `agy: { plan: 'google-personal', boundAt }`, written only by the operator command. `agyPlanProblems` reads `~/.gemini/antigravity-cli/settings.json` (absent means defaults) and reports a paid route: `modelProvider` other than empty, `useG1Credits` true, or a `gcp` object. Binding and every admission run it. `includedAdmission` returns `{ ok, agy }` for a bound harness, and `dispatchWithReceipt` carries it in the internal billing symbol. `dispatchAgent` then prepends `--settings {"modelProvider":"","useG1Credits":false}`, deletes `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `GOOGLE_GENAI_USE_VERTEXAI`, `GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION` and `GOOGLE_APPLICATION_CREDENTIALS` from the launch environment, and treats the binding as the sign-in evidence the CLI cannot give (a signed-out CLI fails the run as an auth failure). Quota failures use the existing included-usage queue and quota wall.

### Core rule rewrite admission

Expose a distinct plan-only runtime export. Carry the requirement through to dispatch admission so policy changes between routing and launch cannot admit a paid run.

### 2026-12-01 complete capsule backfill follow-up

In the session owner, add a conservative allowance for the assembled startup text to the reasoning token bound before both the driver and session check it. Apply this only to included-plan internal reasoning, using the assembled and original prompt lengths.

### Included-plan background dispatch

Expose the existing includedPlanOnly admission flag on the validated JSON dispatch envelope. Use the dispatch owner’s existing receipt, quota wall and isolated worktree mechanisms.

### Orchestration failover and usage accounting

The coordinator owns stage alternatives from the admitted plugin pool and records each attempt. Keep job-wide budget totals separate from the current attempt’s usage. The existing runaway monitor reads attempt totals and excludes copies of the same events. Reuse the SSSS usage queue for replayable capacity holds and the Operator Alerts plugin for explicit terminal failure evidence.

## Held-out failure detection

Version the suite in the existing SSSS study recipe, preserve access to prior receipts, and transport the selected suite to the isolated grader. Store tested control outcomes separately in each receipt.

## Route identity allocation

Use the job owner’s collision-resistant ID allocator for the route base ID. The branch and attempt record derive from that same base; escalation retains a base and varies the attempt number. Reads of historical records keep the current format handling.

## VIBEBRAIN_REMOTE W2 (C2, A-002)

Register a guarded Express router with host Auth. Use the existing dispatch and job lifecycle from a shared detached worker. The worker owns preflight, provider admission, process cancellation, and terminal receipts. Resolve peer actions through Mesh and the destination's installed owner module. Use the existing job event file as the SSE journal with resumable cursors. Resolve the selected brain and working directory on the execution node. References are the [HTML event stream standard](https://html.spec.whatwg.org/multipage/server-sent-events.html) and the [Express middleware guide](https://expressjs.com/en/guide/using-middleware/).

## 2026-12-03 — Active Tasks Top-of-Home Architecture
- Move `#sessions-list` into a dedicated `.active-tasks` card placed directly beneath the KPI strip and above `.tabs` in `ui/home.js`.
- Add `connectedCallback()` and `disconnectedCallback()` on `MetaharnessHome` to manage a 5-second `setInterval` calling `#loadSessions({ silent: true })` (guarded against overlapping polls via `#sessionsLoading`), updating `#sessions-updated` with the latest observation time.
- Rename the third tab to **Failover** (`reasoning-config`) so Active Tasks are never duplicated or hidden inside a secondary tab.

## 2026-12-03 — Task Title Distillation Architecture
- Add `humanizeRepo(repo)` (`tr-plugin-meta-harness` → `Metaharness`, `tr-plugin-openwiki` → `OpenWiki`, `tr-plugin-deploy` → `Deploy`, `total-recall` → `Total Recall`, etc.) and upgrade `summarizeTaskTitle()` in `src/jobs.mjs` to strip prompt lead-ins, parenthetical glob/file lists, and generic filler ("this plugin's", "in this repository"), then prefix `<Project>: ` when the project name is not already present.
- Record `explicitTitle: Boolean(title)` in `startJob()`'s log header so explicit `--title` values pass through untouched while auto-generated prompt titles are distilled cleanly in both `startJob()` and `activeSessions()`.

## 2026-12-03 — Job Branch Lookup Architecture
- `jobForBranch(target)` in `src/jobs.mjs` reads the saved `branch` of each `*.session.json` and returns the owning job ID. `resolveJob()` uses it when no log name matches. `watch` uses it to find the events file and adds a `job` summary from the log header.

## 2026-12-03 — Brief File Path Architecture
- New module `src/brief-paths.mjs`. `briefPaths(prompt)` extracts repository-relative path tokens that have a directory and a file extension. `briefCommits(cwd, prompt)` keeps the hexadecimal tokens that `git rev-parse --verify <token>^{commit}` resolves. `checkBriefPaths(request)` returns `null` or `{ missing, commits }`, using `git cat-file -e <rev>:<path>` and the file system. `briefPathRefusal(request)` turns that into the refusal result.
- `runDispatch()` in `src/background-dispatch.mjs` calls `briefPathRefusal()` for a local request before `dispatchWithReceipt()`, so the foreground CLI, the detached worker, the HTTP job route and a remote destination share one check. `cli.mjs` also calls it before detaching, so a `--background` caller reads the refusal immediately.
- `allowMissingPaths` joins `PUBLIC_FIELDS` and is validated as a boolean. `review`, `route` and `coordinate` build their own prompts from a diff or a task and do not pass through `runDispatch()`.

## 2026-12-03 — Review-Unavailable Architecture
- `reviewUnavailable(result)` in `src/review.mjs` is true when a review result carries no verdict: the reviewer dispatch failed, or its reply did not parse. `reviewBlocksPush()` is unchanged, so no unreviewed work is pushed.
- `executeRoutedTask()` in `src/cascade.mjs` catches a review exception as an unavailable review. For an unavailable review it leaves the attempt's commit and branch, sets `attempt.needsLanding`, and returns the stop result before the escalation step, as it does for a gate that cannot run.

## Orchestrator landing and branch closeout (2026-12-03)

Share one closeout routine among managed dispatch, route, pipeline, race, and session continuation. Construct the job's patch from immutable commits and apply it to the fetched remote default in an isolated checkout. Use Metaharness's independent review for the exact integration candidate. Push with fast-forward Git semantics, verify reachability on the remote default, and then delete the job ref only at its expected tip. Keep the landing commit in the job result so continuation can start from it. Leave the operator's checked-out files and independent commits alone.

### Recovery ownership and integration — 2026-12-04 UTC

- **R-RECOVERY-1.** `src/worktree.mjs` owns the directory, Git registration, and ownership bookkeeping. Retain ownership records until removal is verified or a recoverable cleanup result is recorded. Routed execution, dispatch, and detached landing own their operation outcomes. They attach cleanup evidence while preserving any primary failure, verified publication, and worktree or ref needed for recovery. `src/orchestrator.mjs` carries that evidence into the checkpoint. Existing Git pointer checks and uncommitted-work preservation still apply.
- **R-RECOVERY-2.** `src/closeout.mjs` owns conflict handling in its detached candidate. Use the conflicted Git index's base, target, and job blobs to establish that both tracker changes are appends to the same Action Log. Preserve the exact shared history, stable ordering within each side's new entries, and clean staged changes. Review and publish the resolved candidate through the existing independent review, guarded push, remote readback, and exact-ref closeout. Integrate the landing and cleanup changes together because they share this file.
- **R-RECOVERY-3.** `src/usage-queue.mjs` owns liveness reconciliation and durable claims. Share the result across CLI status, Jobs status, manual retry, and the existing `usage-drain` scheduler. Recheck the current claim, owner identity, and checkpoint under the existing versioned write contract. Preserve live successor claims, completed subtasks, and ambiguous saved sessions for review. The scheduler replays only checkpoints proven safe and only under the same job identity.
- **R-RECOVERY-4.** Total Recall core owns event ingestion and fail-closed policy in the native hook. The Metaharness adapter consumes the existing contract and verifies the core repair with the installed Antigravity runner. Review the hook's input and decision behavior at the core boundary even if a different harness completes Metaharness work.

**Shared files and release.** The recovery stream owns its sections in the five project documents and the worktree, landing, and queue fixes. R57 job `mx8i5x2z-47700adf` owns its sections and its catalog, routing, dispatch, and Decision selection changes. `src/dispatch.mjs` is an integration boundary if teardown handling needs a caller change there. Coordinate that change with R57 and verify both paths on the integrated revision. The documentation assignment edits only its own sections and tracker entry. The harnesses reconcile additive changes in all five files and share the verified baseline revision with each downstream fix owner. The release owner runs integrated checks from the primary checkout on the Mac mini and serializes any authorized version change, publication, and rollout.

## 2026-12-03 — Hybrid Orchestrator Architecture
- **`src/jobs.mjs`**: Add `recentJobs({ limit = 8, directory, activeIds })` reading recent finished `.log` files (sorted by mtime desc), extracting terminal `ok`/`cancelled`/`error`/`branch`/`commit`/`sessionId`/`harness` fields, and returning `recent` alongside `sessions` in `activeSessions()`.
- **`src/orchestrator.mjs`**:
  - `parseOrchestrationPlan(text, defaultCwd)`: parses structured JSON subtask plans (`[{ id, title, cwd, task, dependsOn }]`) with fallback to a single scoped task when the goal is already atomic.
  - `orchestrateGoal(goal, options)`: invokes a read-only frontier orchestrator agent via `dispatchWithReceipt` to decompose the goal into titled subtasks, executes dependency waves in parallel via `executeRoutedTask`, applies event-driven recovery (`recoverSubtask`: resumes saved session on stall/incomplete output or fails over to next ready harness), optionally lands clean reviewed branches (`landReviewedBranch`), and returns a consolidated summary.
- **`cli.mjs`**: Route `orchestrate` to `orchestrateGoal()` (preserving `coordinate` for static pipeline/council/race modes), forwarding `--cwd`, `--node`, `--orchestrator`, `--auto-review`, `--gate`, `--model`, `--timeout-ms`, and `--allow-unknown-auth`.
- **`ui/home.js` & VibeBrain Remote**: Render **Active Tasks** and **Recent Tasks** (with `Done` / `Failed` / `Cancelled` pills, 1-line error detail, and **Resume** action calling `resume <job> "Continue from saved session and finish the task."` when `canResume` is true).

## MH-MAINT-02 — Host-local harness maintenance

The existing unfiltered `maintenance --harnesses` command coordinates the local updater and fixed peer POSTs in parallel. Mesh supplies membership, validated peer URLs and its sync authentication. The active Metaharness owner router accepts only that fixed request from a recorded Mesh source and invokes its installed CLI through the native plugin runner with `--local-only`. Each request carries a run UUID and deadline. The receiving owner records write claims before invoking the installer, and the coordinator writes full results through the native plugin ledger. Dry runs leave no owner ledger entries. One run never retries an ambiguous delivery. Automations retains its exact schedule and placement key, and the following scheduled run discovers peers again.

Use the worker's detached process runner and a shared version probe. Give Antigravity one retry within its version budget, using the same working directory and allowlisted environment in readiness and maintenance. Companion process lookups and the scheduled updater need the standard macOS executable directories when launchd does not inherit shell PATH. uv updates require the tool receipt and a matching uv tool root. Use the native standalone Goose updater while idle. For Muse and Ollama, report the external updater, and suppress the Muse launcher's update during version probes. Read the OpenHands CLI version without its SDK banner. Track selected-node reach separately from local coverage.

For built-in Antigravity print mode, the native invocation is the turn boundary. Parse its final output before closing the turn. Apply the turn cap before a fresh process or resume, and continue checking token and dollar limits on protocol frames.

## Typed task and stage selection (2026-12-03)

Metaharness builds a destination-scoped inventory and enforces admission. The shared selector sends a single Choice through the installed Decision client, maps its label to the original admitted pair, and retains the state hash and provider receipt metadata. Cascade and stage dispatch pass that pair into existing launch admission. A permitted retry carries the prior diagnostic and excludes the failed harness before requesting a fresh choice. Keep assessment of implementation output and stage receipts in their existing owners. Keep Lesson Review transcript and tool content at the execution boundary.

The existing `reasoning-runtime` module accepts `lessonReview: true` in the included-plan config. It exports `selectLessonFixTarget(task, { cwd, approvedPairs, ...constraints })`; approved pairs use `{ harness, model }`. Core retains eligibility and receipt-reconciliation ownership for earlier fixes.

Each discovered harness retains distinct eligible and ineligible model records. Both carry the same evidence fields. Only eligible IDs produce typed Choice options.

The account probe reports `admission-unavailable` for a failed query. Admission continues to use `billing-policy` for denied or unverifiable billing controls in a returned account snapshot. Cascade may refresh the choice after a recorded prelaunch probe failure, carrying the diagnostic and excluding the attempted harnesses. Ordinary routed closeout still requires independent review of any patch. Hybrid implementation applies its explicit independent-verifier constraint during selection.

For R54, `notifyAlert` checks an explicit test-only JSONL sink before invoking the alerts CLI. The coordinator fixture defaults to a recording notifier; explicitly supplied notifier tests retain control. Other Metaharness alert senders use the same owner boundary or honor the configured test sink. With no sink, the existing production CLI behavior remains unchanged. Verify the ordinary path with a disposable fake executable, never the live alert service.

The targeted suite also injects recorders directly into cascade, review, MCP, and cancellation fixtures so a lost child-process environment cannot reach a live channel. Review accepts an optional notifier callback defaulting to `notifyAlert`; MCP retains its existing `alertFn` injection point. Test callbacks record in memory and never invoke a CLI.

Propagate the test sink path through `mcpConfigFor()` only when the parent explicitly sets it. This preserves the child server's normal alert behavior outside tests and closes the discovered config allowlist gap.
### R54 — Test notification boundary

`notifyAlert` checks explicit test mode before any external CLI call. With test mode enabled, it records to the explicit private JSONL sink or returns a blocked receipt if that sink is absent. MCP child configuration forwards both test mode and sink settings. Fixture entry points inject in-memory recorders. With test mode absent, the existing Total Recall alert CLI path remains intact.

The boundary implementation is a built-ins-only `test-alerts.mjs` helper included in `workerProgram()`'s explicit portable module bundle. The worker and MCP outbound callers invoke this helper before their existing CLI path, so tests fail closed without importing the non-portable full alert subsystem; production calls pass through to the established CLI when no test marker or sink exists.

For a no-charge local candidate, admission also requires adapter capability evidence for the task's operations. The current Ollama worker is plain text and cannot invoke owner CLIs or verify host state, so it cannot serve alert remediation or disk cleanup. Remote placement requires the existing explicit node/workspace mapping contract. Never promote a discovered model to a tool-capable route by changing only the included-provider list.

### Orchestration recovery ownership

Keep the planner goal scoped to the plan. Reuse the SSSS retry ledger and daemon drain for the parent orchestration. Persist the plan, successful outcomes, and saved continuation evidence. A retry must preserve dependency order and withhold re-execution of an uncertain write. Use the existing stall watchdog for the planner and orchestration workers. Keep requested deadlines explicit at the session boundary.

### Fleet discovery and sandbox placement

Load the installed Mesh owner and await its first observation before synchronous lookups. Use the existing Mesh transport and destination admission for mapped read-only jobs. Place Cloudroom behind the installed owner capability and reuse its Auth client. Explicitly admit supported job types and record destination and provider receipts at the owning boundary.

### Included usage holds — December 4, 2026

`router.mjs` admits an implementer when its independent verifier is excluded only by a quota wall. `cascade.mjs` disables per-attempt queueing, continues selection after a quota result and returns one hold for the route when no included harness remains. `review.mjs` returns a `quota` result with `resetsAt` when the reviewer is deferred, and `closeout.mjs` passes that reset on. `orchestrator.mjs` saves `pendingLanding` (branch, commit, base, author) for a `review-unavailable` subtask and, on replay, runs only the closeout again, at most five times. `usage-queue.mjs` lists every eligible retry and blocks only a second retry in the same workspace; `usage-drain` starts each one.

## Contention under load — December 4, 2026

`src/ssss-store.mjs` stays the single binding to the host store. It now exports a `PluginStateStore` that extends the host class and retries `write`, `append` and `appendAsync` when the host reports its guard busy. The guard is taken before any mutation starts, so a retry cannot apply a write twice. `storeBusy(error)` is the one test for that error; `included-usage.mjs` uses it to retry the Auth reads and to answer `admission-unavailable`. `src/worktree.mjs` sets `GIT_OPTIONAL_LOCKS=0` for every git call it makes; commands that must write the index still lock it.

## Managed Decision Auth and parent recovery

Auth owns encrypted-store readiness and audit. Decision owns typed selection, credential order and approved provider transport. Metaharness preserves allowlisted diagnostics alongside R57 transport timeout provenance. Metaharness also binds explicit original IDs and saved replay state to the preview fingerprint and revalidates before arming and claiming a retry. Project Manager reads the original durable parent after a historical queued receipt. Core requires no changes.

The existing queue and daemon own retry admission. Reconcile the Auth-specific review release and fingerprint guards with the adjacent quota work before activation. The live-stream fixture uses phase-local deadlines for opening and draining the authenticated subscription, retaining the real Jobs router and child process.

The landed R57 transport timeout remains in the Metaharness caller. The adjacent quota patch removes the reset-time veto at the same claim boundary where Auth recovery adds replay validation. Integration must retain live route admission and the Auth fingerprint guard. The installed queue batches use current capacity and the existing daemon placement.

## R55 native failure and continuation ownership

The portable worker and native Claude driver share failure and reset parsing. Claude associates typed native retry evidence with the session result. Dispatch and the existing usage queue own quota holds and keep safe write state. Closeout passes the parent retry identity to independent review, which keeps the same source snapshot during reviewer re-selection. The orchestrator checkpoint carries planner usage and launch evidence across retries. Lesson Fix and VibeBrain Remote owners retain their workflow-specific receipt and completion checks.

## R55 gate and review boundaries

Node's test runner bounds file concurrency inside the existing `npm run test` gate. The Code Quality configuration, global lock, test selection, and SSSS gate stay with Code Quality. The HTTP fixture retains the production router, authentication, and stream protocol. Decision Auth owns the fixture patch. Its subscription is cancelled by test cleanup and uses separate deadlines for opening and collecting the terminal result.

Metaharness retains native failure and reset evidence when an alternate reviewer ceases to be eligible. A quota-held review keeps the gated candidate and completed stages in the orchestration checkpoint. Quota refusals do not consume the allowance for reviews that run without a verdict. The queue availability and scheduler policy changes belong to `mx8kp2p1-0e3f9d9f`. Fleet activation, installed identity and daemon observations belong to the existing fleet release and node owners.

## Included usage replay and capacity recovery (R57; audit A-146)

The usage queue owns durable replay identity and atomic retry claims. Eligibility must not be gated solely by a historical `resetsAt`; the drain selects a replayable hold and invokes its original operation, where route selection and included-plan admission are re-evaluated against live capacity. Keep the one-retry-per-workspace guard. A manual retry follows the same path. On a fresh provider quota response, update the same row and retain the replay; on `circuit-breaker`, retain `reason: shared-capacity` and the missing/available reset evidence without translating it to provider quota.

Quota walls are derived from scoped receipts. The scope includes billing route/provider, exact model where known, and provider limit ID/window (or the observed duration). A current native Codex account response is compared only with the matching Codex account scope. It may supersede stale evidence in that scope; a different model/bucket/window cannot erase a still-active wall. Keep transport frame/output limits and transport errors outside quota-wall folding. Backfill unknown legacy quota scope conservatively until its reported reset expires.

Orchestration state remains checkpointed under the original ID. Results already marked successful stay complete; a saved worker session resumes with the original constraints; `pendingLanding` re-enters review/landing without dispatching the completed worker. A safe quota/capacity hold leaves the parent and thread waiting/held, and reports the earliest relevant reset or no timestamp when capacity evidence supplies none. A human-required verification hold keeps `needsReview` true, the evidence and branch/session reference, and no replay launch. Explicit cancel/completion clears replay; legacy reasoning without a caller-owned replay stays archived and failed.

The original controls and observed usage remain in the durable checkpoint. Before resuming a capped operation, compute the remaining caller budget from same-operation cumulative measured usage. Pass the reduced limits to planner, worker continuation, goal check and independent reviewer as applicable. If all relevant usage receipts are complete, bounded replay proceeds; if any required usage is missing or cannot be tied to the original cap, mark an explicit verification hold without starting another worker. Persist queue/ledger writes before returning a provider interruption as safely replayable. If the queue write fails, surface a storage/verification blocker with the pre-existing orchestration ID when one exists; direct dispatch failures must return an explicit non-replayable verification blocker rather than only `queueError`.

The integrated queue retains the legacy quota successor field from R55 and the latest typed hold reason from `67738d8`. Eligibility and atomic claims call the existing workflow operation to recheck current capacity. Source integration does not alter any live queue row or policy.

Use one queue claim for both recovery paths. The Decision Auth path validates its armed checkpoint inside that claim. Both paths use live admission and retain the included-only policy, saved controls and workspace ownership.

Load the Mesh Auth middleware at module initialization. Defer the live Mesh roster read to the authenticated maintenance request. Keep the existing claim, deadline and recorded-peer checks.

## MH-STASH-01 ownership boundaries

Metaharness owns workspace claims and exposes the versioned inventory to System Monitor. System Monitor owns removal and checks ownership at the point of removal. The portable worker bundle must include any module that local dispatch imports. Keep branch inspection within the existing maintenance path and review any landing behavior against the existing closeout path. Compare the stored quota evidence, live admission and retry scheduler as one path before changing quota expiry.

Use the existing queue claim for early retries and preserve the Decision Auth fingerprint guard. The receipt ledger keeps provider observations. A refusal copied from that ledger creates no observation. After 30 minutes the admission path can recheck an included harness. The quota display keeps the last refusal and reported reset while that recheck remains unverified.

## Live job admission contract — 2026-12-04

Expose a synchronous live admission function from System Monitor's declared `capacity` runtime. Reuse the sampler's normalized load calculation. The caller supplies the owner count, including any admitted reservations, and policy limits. Keep the compact count entry independent of the System Monitor import so collecting telemetry has no recursive call. The existing local and fleet snapshot shapes stay compatible.

Take a native SSSS compare-and-swap reservation before a managed launch. Count distinct live owner IDs and pending reservations under the same revision. Ignore demonstrated dead owners and release the reservation when the process leaves its managed attempt. Hold and retry through the SSSS usage queue under the original public identity. An attempt may use a separate log and PID. Distinguish a capacity hold from provider exhaustion, avoid duplicate retries and retain orchestration checkpoints and uncertain-write safeguards. Add the same check to the native dispatch worker used by the CLI and Chat. A destination applies its own admission when it receives a forwarded job.

Keep the SSSS admission reservation document under the node's global agent state. Scoped brain selections retain their own job records. Count their current local records and the global live records together with distinct, node-wide reservations. The SSSS version check serializes admissions across these scopes. The focused concurrency fixture sets the Metaharness configuration owner explicitly and submits simultaneously from four isolated brain scopes on a single node.


## Capacity verification follow-up — 2026-12-04

Use the destination's detached launch and exact job record. Bound each transport exchange, preserve a stable launch key, and observe through exact destination reads. Surface a lost observation as recoverable. Keep previews synchronous. Project Manager selects documented owner checkouts and invokes their configured Code Quality fast tier. Use the installed Metaharness CLI with an isolated real-runner workload for operator evidence.


## Capacity-held prompt verification — 2026-12-04

Send an authoritative, unnumbered SSE status snapshot alongside the existing numbered journal. Project an operator-readable capacity reason from the System Monitor verdict. Keep the journal cursor and peer job ID contract. Verify autonomous recovery with the real Automations scheduler, Metaharness plugin runner, and System Monitor capacity interface.

## Lesson Review usage-limit failover — 2026-12-04

Decision: keep the approved pair list as the only candidate set. On a `quota` dispatch failure, add that harness to an excluded set, re-run `routeTask` restricted to the remaining approved pairs, and dispatch again. Exclusion is explicit so a receipt that has not yet been written cannot reselect the same harness. `routeTask` is injectable through `dependencies.route` so the failover is tested without a live pool. Circuit-breaker failures keep their current defer path.
## Decision availability and original parent recovery (2026-12-04)

The Decision client owns ordered fallback and Auth binding. Metaharness restricts transport to the official configured provider endpoints, validates the returned label, and tags temporary availability failures before launch. The existing usage queue makes safe parents eligible under the original ID. Historical pre-planner holds require an exact terminal decision receipt, a checkpoint without planner or worker effects, and a recheck under the queue claim.
## Automated placement and closeout (2026-12-04)

Use the same verified waiting-state predicate at selection, capacity hold and retry claim. Record pre-start exceptions as failed managed attempts and isolate launcher failures within the existing drain.

Reuse Cloudroom's authenticated account and capability operations. Expose only sanitized account state, plan, exact-model count and the admission reason. Keep one shared admission decision for diagnostics and execution.

Resolve automatic analysis candidates through the existing authenticated Jobs transport and destination Brain Registry, then use the assigned workspace with the destination's live admission policy. Include a local candidate in the same ranking. Cloudroom uses a new disposable workspace and receives only the requested analysis brief.

The existing mesh capacity operation reports admissibility on the destination. Read-only placement consumes the report before launch and can use the existing Cloudroom adapter after prelaunch mesh refusals. Existing job controls preserve source and deployment boundaries. Orchestration retains a closeout checkpoint for transient publication or retirement failures. Automations drives retries under the original job.

## Whole-host admission — 2026-12-04

`src/capacity.mjs` adds `registerExternalLoad(id)`: it records a reservation for the calling process without an admission check and returns a release. Reservations already count toward `runningManagedJobs`, so a running gate takes a managed-job slot and the drain admits fewer jobs. Code Quality loads the declared `capacity` runtime module and registers before running gates. `src/usage-queue.mjs` treats orchestrate replays (`orchestrate` and `host-command` orchestrate) as isolated: they neither wait for nor block the workspace. A row's `priority` comes from `lesson` (high) or the orchestrate `--priority` flag, saved on the held row and in orchestration controls.

## Operator alert response — 2026-12-04

`PRIORITIES` in `src/dispatch-request.mjs` is `critical, high, normal, background`; a dispatch may carry `priority`, held dispatches record it, and `retryPriority` sorts critical first (also from `replay.request.priority`). `setIncludedJobPriority` backs `usage-priority`. `isolatedReplay` treats a read-only `dispatch`/`host-dispatch` as isolated.

Mesh offload reuses `placeFleetJob`. A held read-only local dispatch (worker hold path and the `host-dispatch` replay) calls it with automatic discovery instead of waiting. Placement already ranks nodes by fresh load and managed jobs, excludes held destinations, and mirrors events and the terminal result under the origin job ID. Two gaps to close in placement: a workspace with no registered project ID must still be placeable on a peer's default workspace for read-only work, and the dispatch's `resultSchema` must reach the destination so the alert responder still receives its structured resolution. A `fallbackSafe` refusal keeps today's local hold. Writing dispatches are unchanged.

## Documentation cache coverage — 2026-12-04

For a `catalog` source, `refreshDocumentation` also follows in-content links from each cached Markdown page (URL ending in `.md`), not only from `llms.txt`. HTML pages of a catalog source still contribute no links, because their navigation carries obsolete marketing links. An extensionless link found in a Markdown page is requested as its `.md` export, which is how the vendor serves Markdown and how catalog URLs are written, so a linked page and its catalog entry share one URL. Links found this way are `discovered`: a 404 or 410 is skipped and reported, not a refresh failure. The prefix filter and the page budget are unchanged.

## Mission priority and offload destinations — 2026-12-04

`PRIORITIES` is `mission, critical, high, normal, background`. `retryPriority` returns the index of `mission` or `critical` before the Lesson Review rule, so a mission or critical Lesson Review row keeps its level (AH-16).

AH-08 as built: the background dispatch worker's hold branch starts the job record, then calls `offloadHeldDispatch` (`src/background-dispatch.mjs`) for a dispatch without write permission. That calls `placeFleetJob(prompt, { node: 'auto', discover: true }, { jobId, cwd, request: { resultSchema, role } })`. A result without `fallbackSafe` is the job's result; otherwise the worker holds the job locally as before and finishes the started record with the held result. In placement, an unregistered workspace asks the destination for `workspace { brain: 'global' }` and creates with `brain: 'global'`; `route` and `create` carry `role` and `resultSchema`; a create error with status 400, 403, 404 or 409 records a report and tries the next candidate. `runJobAction('workspace', { brain: 'global' })` resolves the global selection; `createDispatchJob` accepts and validates `resultSchema` and `role`.

AH-15 destinations will be further placement candidates after mesh nodes, through their owners: Cloudroom for the hosted account, and the vendors' cloud task CLIs for Claude and Codex cloud runs.

Drain path for rows already held (AH-08): `offloadableDispatch` marks a waiting `host-dispatch` row without write permission whose node is local. While local capacity is held and the breaker is clear, `usage-drain` launches up to four such rows per pass and marks the rest held as before. In `usage-retry`, a refused reservation for such a row no longer calls `holdHostRetry`; the retry claims the row and replays it through `offloadRetry`, which calls `offloadHeldDispatch`. A `fallbackSafe` placement returns `heldForCapacity`, and `retryIncludedJob` treats `host-capacity` as held: the row returns to `waiting` under its ID with `hostCapacityPending`, and the five-minute retry spacing applies.

Ownership rules added after independent review (AH-08):
- Every offloaded create carries `offloaded: true`. A destination worker that cannot reserve capacity for such a job finishes it as `not-ready` with `launchPrevented`. It never queues the job locally and never offloads it again. Placement then tries the next candidate or returns `fallbackSafe`, so the origin is the only owner that can hold the job, and a job moves at most one hop.
- The origin's job record for an offload attempt is `observerOnly`, so remote work does not count toward the origin's managed jobs.
- Placement uses a peer's global workspace only when the origin job ran in its own home directory, which is the origin's global workspace. Any other unregistered workspace stays on the origin.
- The Jobs API maps a request validation error to HTTP 400, so placement fails over instead of reporting a transport failure.
- The drain offers at most one held row per admitting peer in each pass, up to four, using `readFleetCapacity`.
## Lesson Review recovery — AH-17

The existing queue reconciliation expires waiting rows carrying Lesson metadata using their original `queuedAt`. Retry claims enforce the cutoff in the state transaction. Expiry cancels the row with an explicit reason and clears replay and review state while retaining the job ID and attempt history.

Codex uses its existing `never` prompt mode. Claude keeps its regular managed launch options and gets an immediate response from the MCP permission callback. The callback has no operator or Decision branches. Genuine information requests still use the question path.

Load declared configuration from the installed plugin record. Select an eligible ordered pair for each role using that configuration, while keeping workspace, paid-provider and independent-review admission checks. Read the exact metered model from its existing Auth-bound configuration and verify the native harness reports that model.

The Total Recall producer retains ownership of Lesson evidence and disposition. Metaharness owns execution and recovery through the existing orchestration checkpoint and capacity drain. Route a retained attempt from its verified branch tip, with the prior failure and a request to verify previous effects first. Use the bootstrap PATH for the native child and explicitly permit the Lesson discovery and preflight commands under Claude's operator policy. Keep writes outside that allowlist subject to the original authorization.

## Mesh admission for standard orchestration

Reuse fleet capacity ranking, the authenticated Mesh jobs transport and detached owner receipts. A peer resolves the registered workspace, verifies the revision and obtains its own atomic reservation before execution. A peer refused at admission creates no queue entry. The origin owns replay and terminal reporting.

## Provision missing mesh checkouts from Git

Probe the eligible peers without cloning. The selected peer reserves capacity and fetches the exact commit into a job-owned checkout using its Git credentials. The scheduler never transfers the origin’s private workspace, uncommitted files or authentication material.

## Orchestration reliability, December 6, 2026

Mesh placement verifies the origin when it pins the revision and again before requesting a peer launch. The remote observation loop retries transient read errors on the existing job using the same cursor. Launch ambiguity and invalid receipt identity use the existing fail-closed path. Jobs retain their existing storage schema and normalize an existing project-prefixed display title without parsing its prefix as task content.

Record the Grok Build hosts' Markdown export support in their declared sources. Retry a size-classified page error against the documented Markdown URL in that same origin and retain the original catalog identity. Request the negotiated Markdown representation for OpenClaw pages and key the queue and alternate cache lookup by the same URL without the Markdown extension. Keep the existing hash and last-good checks.

Set LiteLLM offline mode inside the shared OpenHands `--version` subprocess environment only. The updater and inventory both use the existing probe. Native output and exit status still determine whether the build is verified.

## Project Manager job titles

The Metaharness job display projection resolves a Project Manager tracking title from the thread or project assignment. The underlying job receipt keeps its original tracking key for submission recovery.

## Model admission and saved queue checkpoints

The routing decision records whether a managed turn was prevented. An empty exact-model candidate list occurs before dispatch. The queue can also recognize the specific legacy refusal at a settled checkpoint when no subtask work or native session was retained. Its atomic retry uses the original plan and controls. Shared routing preferences are reconciled through the installed plugin configuration on each node.

## December 11 manual reconciliation

The queue retains explicit review constraints, planner receipts and earlier saved checkpoints across prelaunch quota refusals. Historical route aliases resolve through terminal receipts and fail closed on ambiguity. Worktree removal verifies registration and honors Git refusal. Manual orchestration policy is checked at retry and mesh reservation boundaries. Divergent historical implementations are archived rather than blindly layered onto the current contracts.


### December 12 native producer ownership migration

Core Lesson Fix and CLI Curator preserve the exact selected subscription model, existing deterministic job key and durable hold owner using the one-use native selection API. Google Accounts passes its bounded one-turn structured schema to the native research owner. Publisher uses an exact local model and named private scratch files, copied into containment only after validation. Code Quality reads the canonical reserved case, isolates the repair and retains its exact commit for the original independent gate; no automatic publication. No caller-declared authorization flag is accepted. Paid fallback, installed fleet proof and synchronized deployment remain separate acceptance gates.

## Peer admission status help

The peer status branch delegates help to the existing usage renderer before returning a protocol response.

## December 13 UTC — 0.5.72 release closeout reconciliation

System Monitor owns disk evidence; MetaHarness consumes the versioned capacity contract at admission. Install and verify the compatible monitor before advancing the dependent plugin, preserving linked source ownership and local dependency changes. Alert reservation inspection and compare-and-swap evidence binding are not execution authority; any future owner intake and worker acceptance must independently preserve exact identity, permission limits, idempotency and destination validation. Do not add a generic submission override. Maintain the separate manual hold.

## December 13 UTC — bounded alert reservation identity

Operator Alerts derives the decision mode from the original incident, validates the persisted scope against current configuration, and exports the token cap without private text. MetaHarness independently validates the bounded fields and fingerprints the token cap with a versioned schema. Legacy or conflicting evidence fails closed; inspection remains non-executable.

## December 13 UTC — exact alert request verification

The verifier compares a fixed allowlist of request fields against the owner descriptor and hashes the private task in memory. It checks the exact resolution schema (or its absence for decision replies) and uses the existing dispatch validator only after the exact comparison. This does not enter an execution scope, start a worker or persist a task.

## December 13 UTC — atomic alert intake claim

Share the pure request verifier and reservation fingerprint, and use the native state store compare-and-swap to record the optional intake claim on the schema-v2 binding. No prompt or caller-supplied authority is persisted. An unclaimed binding may advance only if the job log does not already exist. Existing claimed records are observational and are not automatically reset. The independent job log is not part of this transaction; future worker integration must verify it separately.

## December 13 UTC — detached alert claim consumption

The alert-specific worker branch uses the existing private detached-parent envelope, then validates the exact request and consumes the durable schema-v2 claim. A process-local receipt binds this consumption to the exact job and selection. Local capacity refusal is terminal for the attempt; owner reconciliation remains responsible for any subsequent attempt. Alert write results are retained for review, not automatically published. The native caller remains separate; no generic execution bypass is added.

## December 13 UTC — native local alert submission migration

The responder checkpoints its deterministic ID and intake version before calling the native owner operation. MetaHarness independently rebuilds and validates the request, claims once, and transfers the bounded payload through the existing detached envelope. The accepted worker records the fingerprint in the job receipt; only matching evidence can be reused. No generic direct-dispatch or caller-declared authority path is introduced.


## December 17 UTC — MH-DSH-01: DSH-first architecture

Keep existing shared activation gate and one orchestrator. Separate owner-authorized control plane (policy/configuration, status, hold/cancel) from execution. Apply live eligibility and billing gates before ordered preference; prefer DSH only within admitted candidates, using AI Models profile resolution, Auth and live provider evidence. Store policy revision and decision/admission evidence in SSSS; reject stale destination revision. Ensure Decision failure does not block deterministic selection of a sole admitted configured pair; never fallback outside the admitted set. Preserve idempotent job checkpoints and explicit independent-verification constraints. Do not add another scheduler or generic execution bypass.

## P5 · Bounded execution · 19 December 2026
Reserve disjoint shares of the verified post-planner remainder for parallel subtasks. Within each share debit observed input and output before escalation or review. Keep one command shortlist per worker. Preserve uncapped behavior.

## Shared live work across harnesses — 2026-12-21

Required design pending implementation. Separate compute placement from source access. Use authenticated Mesh access to the canonical live checkout and shared Project Manager presence, messages and path claims. Preserve permissions, job identity, deduplication and quality gates. Never commit unrelated changes.
