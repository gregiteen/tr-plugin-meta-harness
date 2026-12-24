## Pre-reactivation pilot gate — December 18, 2026

Greg requires a tested, fine-tuned Metaharness before it is open to every agent. Follow the per-job caps and pilot requirements below when the hold is lifted.

| Requirement | Acceptance |
| --- | --- |
| R-PILOT-01 — Pilot before open | Keep Metaharness closed to general agent submissions until several supervised jobs pass: at least one read-only smoke job and one small write job on `portfolio-site` using DSH `deepseek/deepseek-v4.1-flash-1214`, each within the default turn/token budget, with completed receipts, exact gate evidence and no leftover worktrees or branches. A failed pilot job blocks opening until root cause and retry are verified. |
| R-PILOT-02 — Job size sweet spot | Each orchestrate brief is one repo, one coherent objective, one expected diff or outcome; the effective task-size guard rejects or asks the orchestrator to split unbounded/multi-phase briefs, and pilot jobs carry explicit `--max-turns` and/or `--max-tokens` limits. Record actual turn/token usage per job. |
| R-PILOT-03 — Monitoring before open | The weekly `learn` scorecard, `usage-queue`, capacity verdicts and OpenRouter credit/wall state are recorded so pilot regressions are visible. Two suppressed alerts (`agy` wall, metered credit) and the 30-minute drain cadence are fixed before general release. |
| R-PILOT-04 — Context and skill accuracy | The loaded `skills/meta-harness/SKILL.md` is updated whenever behavior or defaults change (breaker thresholds, drain cadence, job limits), and a dispatcher supplies concise, relevant context without the full command inventory. Verify by reading the actual `context --skill meta-harness` output on the target node. |

## MH-HOLD-01 — Explicit operator hold

The shared disable record must deny all new manual and automatic submissions, including retry, re-arm, detached launches and old peer permits. Invalid or unavailable owner policy must fail closed. A project override or staged runtime must not reopen the shared hold. Preserve existing queued records, permit supported status/cancellation without launch, and require explicit authorized operator action before reopening. Verify every reachable execution node and current installed version; offline/unverified nodes must not be treated as admitted. Auth-only reopening and independently verified fleet policy convergence remain separate acceptance requirements.

## Token burn safeguards & execution governance requirements — December 14, 2026

These requirements follow [the December 14 token burn audit](META_HARNESS_UNIFICATION_AUDIT.md#token-burn-emergency--execution-governance-audit--december-14-2026-2105-utc) and Greg's explicit operator directives.

| Requirement | Acceptance |
| --- | --- |
| R-DEC14-04 — Tiered Direct vs. Metaharness execution policy | Total Recall rules explicitly allow agents with loaded context to execute small, focused, single-repo fixes, doc cleanups, config edits, and retained-branch landings directly (with full Project Manager + verification compliance). Metaharness is reserved for genuinely heavy, isolated, or background work, capped at **1 repo / 1 bounded objective per job** (no multi-repo 4–5 plugin batches). |
| R-DEC14-05 — Enforced Project Manager intake & doc updates | All non-trivial changes (direct or Metaharness) resolve their owning Project Manager project first and update its `PROJECT_TRACKER.md` + Action Log (and `AUDIT`/`PRD`/`ARCHITECTURE`/`DEVELOPMENT_PLAN` when scope/design changes). |
| R-DEC14-06 — Enqueue deduplication & blocked-workspace enforcement | `usage-queue.mjs` rejects or coalesces duplicate active/waiting jobs for the same `(workspace, normalized task)` instead of stacking copies, and refuses blocked workspaces (such as `moogie_crm`) before enqueueing or launching. |
| R-DEC14-07 — Tight circuit breaker, live balances & un-suppressed alerts | `DEFAULT_BREAKER_LIMITS` enforce `maxHourlyTokenBurn <= 1_500_000`, `maxDispatchesPer15m <= 8`, `maxInternalRunsPer15m <= 5`. No 60% weekly hard-stop (`maxWeeklyUsagePercent: null`). Quota alerts `>= 80%` are never silently suppressed. Provider balances (OpenRouter credits, `agy`/`codex` quotas) are queried live automatically with zero hardcoded amounts. |
| R-DEC14-08 — Reliable `cancel` SIGKILL escalation & zero orphaned jobs/worktrees | `meta-harness cancel <job>` sends `SIGTERM`, waits a bounded grace period (<= 10s), and escalates to `SIGKILL` on the process group. Incomplete tasks commit WIP, resume/repair on branch until verified and merged to `main`, and always remove worktrees on exit; dead-PID zombie jobs are automatically reconciled. |
| R-DEC14-09 — Repairable landing gate handling & zero lost work | Repairable landing gate failures (e.g. missing gitignored build outputs or fixable lint/test issues) trigger bounded repair instead of discarding 30+ minute runs as unrecoverable. All retained worktrees and `meta-harness/*` branches are audited so valuable commits (`5cc2078b`, etc.) are landed before any branch/worktree cleanup. |
| R-DEC14-10 — Harness enable/disable CLI, live subscription truth & fleet quota sync | Provide `total-recall meta-harness harness enable\|disable\|list` backed by SSSS (default: `agy` ON/primary Google AI Ultra, `codex` OFF ChatGPT Plus, `claude` OFF/unsubscribed with stale `claudePlan`/`claudeToken` cleared). Never classify `agy` startup timeouts as `needs_auth`. Mac mini publishes measured quota snapshots across Mesh. |
| R-DEC14-11 — Pre-submit instant-return dedup, bounded discrete tasks & retry cap | Top of `orchestrate` checks active/waiting/30m-recent jobs and immediately returns the existing job ID (`deduplicated: true`) on match. `assertBoundedDiscreteTask()` rejects ≥2 unrelated repos without `--peer-workspaces` and rejects unbounded/multi-phase prompts. `usage-retry` is capped at 2 attempts and fails fast pre-spawn if no enabled harness is ready. |
| R-DEC14-12 — Action-scoped context capsule & non-blocking rule activation | Prune stale/orphan policy entries and scope universal rules by action so `read,edit,test` capsules drop from 4,089 tokens to `<1,800` tokens. Operator-explicit `total-recall remember` with `--supersedes` or local check activates cleanly even when the included-plan LLM breaker is tripped. |
| R-DEC14-13 — Fast one-shot CLI, race-free preflight & cached quota | One-shot CLI calls never start recursive `fs.watch` watchers; `CALLER_WINDOW_MS` (`60s`) outlives capsule generation; `DEFAULT_MAX_AGE_MS` (`2h`) eliminates redundant 30m re-acks when unchanged; `meta-harness quota` caches snapshots (`60s`) and skips `blocked`/`not_installed` probes unless `--all`. |
| R-DEC14-14 — Zero hook false-positives & accurate plugin runner timeouts | `preflight-gate.mjs` allows `total-recall git -C <repo> -c grep.fallbackToNoIndex=false grep ...`, quoted `total-recall mesh exec <node> "..."`, and `env -C <dir>` caller acknowledgements; Rule 7 skill gate scopes to skill-owned commands; plugin runner matches subcommand `timeout_ms` past leading flags (e.g. `-C <repo> push`) and `tr-plugin-deploy` release timeout is `1200000ms`. |
| R-DEC14-15 — Per-harness plugin sole ownership, core purge & zero leftover worktrees | Each `tr-plugin-<harness>` stores its own enabled/status/plan/quota in SSSS and is called exclusively via `src/harness-providers.mjs`; publish & install all harness plugins across the fleet, then delete all legacy built-in harness code from `total-recall` core and `tr-plugin-meta-harness`. Auto-prune merged/superseded branches and keep zero leftover worktrees. |

## Per-harness plugin requirements — December 14, 2026

These requirements follow [the December 14 audit](META_HARNESS_UNIFICATION_AUDIT.md#per-harness-plugin--integration-audit--december-14-2026) and Greg's architectural decision (`per-harness-plugins-architecture`).

| Requirement | Acceptance |
| --- | --- |
| R-DEC14-01 — One plugin per supported harness | Every supported harness has its own `tr-plugin-<harness>` plugin (starting with existing `dsh`/`hermes`/`openclaw` and Tier 1 `agy`/`claude`/`codex`, then Tier 2 & Tier 3 harnesses) so users can enable/disable harnesses cleanly and save harness-specific preferences, profiles, rules, and reusable workflows in SSSS plugin state. |
| R-DEC14-02 — Single Harness Plugin Contract | Each harness plugin exports one provider module (`manifest.harness.provider`) supplying its `gateAdapter`, `executionAdapter`, `connectSurface`, `docSource`, and `preferences`/`workflows` operations. Metaharness and Total Recall (`connect`, `preflight`) discover installed harness plugins dynamically, with built-ins as fallback during migration. |
| R-DEC14-03 — Verified official-doc hook & CLI conformance | Every harness plugin's hook adapter, tool classifications, exit codes, and strict JSON output schemas match its current cached official documentation and pass live or synthetic verification (zero fail-open `deny` bugs, zero unintended blocking dialogs). |

## Current release and recovery requirements — December 12, 2026

These requirements follow [the current-state audit](META_HARNESS_UNIFICATION_AUDIT.md#current-state-audit--december-12-2026). The scope is the Metaharness owner plugin and the contracts it shares with Core, Mesh and its callers. The operator's automated-dispatch hold stays in force during direct maintenance.

| Requirement | Acceptance |
| --- | --- |
| R-DEC12-01 — Verify releases by revision and node | Record the owner commit and passing configured gates, published version and package identity, then each approved node's installed source, digest, activation and policy. Record unreachable hosts and outstanding authorization. A linked checkout and an npm package each establish only their respective release step. |
| R-DEC12-02 — Require attributable orchestration admission | Allow authorized operator submissions through orchestration and bind child and peer work to verified ownership of the intended job, node and operation. An unrelated request, unverified claim or replay cannot create a reservation or launch a worker. Specify and test each supported Jobs API caller and temporary migration exception before removing compatibility. |
| R-DEC12-03 — Give callers a reliable recovery outcome | Keep the parent ID, completed subtasks, branch/commit, usage limits and review policy through recovery. A hold has a reason, owner and re-evaluation trigger, or records the operator decision needed. The submitting client can retrieve the reason and eventual terminal outcome after reconnecting. A stale receipt or uncertain write cannot cause duplicate work or publication. |
| R-DEC12-04 — Deliver instructions by native trust boundary | On a verified native transport, send the task separately from trusted operating rules and quoted evidence. Acknowledge the exact delivered instruction revision before relying on reuse. Resume, fork, compaction or changed authority must re-establish delivery when the prior proof no longer applies. Keep the full required capsule on any path lacking that proof. Track task, rule and evidence bytes for equivalent cases. |
| R-DEC12-05 — Protect recoverable history | Start with a read-only inventory that joins managed native sessions, owner receipts, queue and retained branches. Interactive, active, held, recoverable and unknown-ownership records are ineligible for cleanup. Report logical sizes and observed disk use separately. Require a demonstrated restore and explicit approval before destructive retention. |
| R-DEC12-06 — Attribute execution proof to the harness that ran | A verified execution status has a successful native attempt for that exact harness. Cover a direct success, a failed/refused provider followed by a successful alternate, and a receipt missing the identity needed to prove execution. Expose the last evidence separately from current admission or authentication. |
| R-DEC12-07 — Keep operational acceptance actionable | Show queued work by its task name and stable ID, current priority and actual hold reason. Repeat release and adoption checks on current approved installations. Close old checkboxes with matching evidence or link them to the owner, decision and acceptance still pending. |
| R-DEC12-08 — Make the gate validate the supported host contract | The default Mac mini gate verifies the actual sealed SSSS event chain plus the event's operation, subject and resulting document hash. Verify supported legacy events independently. Cancellation retains work and returns the matching terminal receipt under full-suite conditions. Record both passing gate exits on the reviewed release revision before fleet propagation. |

## Managed session storage and instruction efficiency — requirements

- Disposable Codex orchestration planning must not create durable resumable threads, while planner results, receipts, routing decisions, explicit usage limits and goal validation remain durable and verified.
- Persist native sessions only when required for actual execution, review, or safe continuation; never resume unrelated jobs in a shared thread. Maintain owner/branch identity.
- Separate concise user assignment, trusted operating rules and retrieved evidence using verified native delivery; unchanged rules should not be resent in the same session. Never mark a receipt acknowledged before delivery, and never promote retrieved evidence to privileged instructions. Preserve all mandatory rules and demand retrieval when applicable.
- Add owner-aware storage measurement and dry-run retention for managed native history; never touch interactive history, active work, held/recoverable jobs or databases without a supported consistency/backup procedure.
- Report actual native session counts, sizes and token use. Report bytes reclaimed only after approved cleanup. Tests must prove no regression to routing, approval, verification or budget handling.

## Operator-approved same-family reviews

Permit a separate same-family review when the operator explicitly approves it. Keep the current review verdict, exact diff, usage, model, and release gate requirements. Give a waiting orchestration the same approval without replacing its ID or discarding saved progress.

## Human-readable queued job names

Display a concise, redacted task title when a managed job enters the queue. Use that same title and project for retries. Existing jobs with saved task text need readable names as soon as the updated runtime reads them.

## Owned follow-ups and repeated alerts

The orchestrator owns recovery of its jobs. Record automatic handoffs and capacity holds in the job history. Send one operator notification per job outcome when applicable. Give the operator the original job reference for any required decision.

## Routing and release closeout

Count only an active job whose process started in the recorded job's time window. Keep read-only admission independent of host load. Resolve old route attempts through exact owner receipts before acting on them.

Prefer admitted subscription harnesses. For permitted metered recovery, use DSH with its configured OpenRouter DeepSeek V4.1 Flash model. Successful coding runs with changes automatically run full Code Quality on the landing candidate, push the approved result, and verify the applicable release.

## AH-18 — Read-only host admission

Read-only dispatches and explicit read-only placement may use any eligible execution node even when the measured host is full. Continue to verify workspace, enforce read-only permissions, and apply the existing included-usage and authentication requirements. Keep host capacity holds for jobs authorized to write, send or perform destructive operations.

Every managed dispatch has the shared Total Recall context and CLI as its baseline. Older requests with read access disabled inherit that baseline on retry. Permissions for side effects remain tied to the work the job is authorized to perform.

## Continue work across usage limits

The orchestrator owns retry selection and records admitted alternates, selected model, billing mode and why each fallback was declined. Managed workers keep the normal tool and hook environment, and the worker CLI refuses nested Metaharness job submission.

Show provider reset timestamps and timestamped operator-reported discretionary reset counts in Metaharness and AI Models. Keep the report informational. It never spends a reset or affects admission.

Use the exact Codex inventory available after the account admission probe in the same routing pass.

On a quota refusal, continue the same job on an authenticated, billing-approved harness and a model verified for that harness. Prefer the affordable included Codex model for work carried forward from Claude when it is eligible. Choose an exact model from the new harness's inventory and honor the approved Lesson Review pairs. Preserve the original job, branch ancestry, completed work and independent review. Recheck actual admission before holding any parent and give waiting siblings a turn without overlapping workspace ownership.

## Claude model selection

Prefer Haiku for Claude reviews. Allow Opus when an eligible Haiku model is unavailable or the caller explicitly requests Opus. Exclude Fable from reviews and verifier stages on all harnesses. Outside review, allow an explicit Fable choice and reserve automatic Fable selection for a fallback after a different model was attempted.

## Lesson Review handoff requirements

Accept one included-plan orchestration per stable request key. Preserve the receipt through capacity holds and daemon restarts. Scope the task to its recorded repository, require operator approvals and withhold publication. Report whether a command was registered or an equivalent already existed. Preserve reviewed changes for authorized closeout.

## Release gate fixture requirements

## Saved-session retry requirements

Stop automatic replay of a saved session when its resumed turn returns no completed result. Retain the failed attempt, branch and checkpoint and make the reason visible in the original job. Keep valid resumptions and quota holds eligible for their normal recovery paths.

The pipeline cancellation test must exercise the real cancellation, WIP retention and checkout cleanup path with deterministic harness admission and Decision selection. The cascade review test must verify gate and review order, blocked publication and successful publication for its single candidate. Both cases must complete without consulting live harness capacity or provider credentials.

## Account model discovery and Decision provenance (R57, A-146–A-150)

Cold and stale local routing must discover the exact AGY IDs through the AI Models owner's native account inventory. Required support evidence must be usable at routing and before launch. Persist and verify the refreshed rows and their source status. A failed refresh must preserve the last verified rows and original timestamp, with the latest failure visible. Use the AI Models owner's one-hour freshness and seven-day maximum for verified AGY model evidence. Exclude expired, missing and unproven IDs. Preserve local account, billing and independent review constraints, and keep selection unpinned.

Scheduled maintenance must report source-level success and failures, including a missing executable, provider refusal, timeout or unusable output. An absolute runner executable is checked directly. The genuine Decision request and correlated receipt must show the exact eligible pairs and support provenance. Supplemental prices and benchmarks cannot establish model support.

Claude automatic selection and launch must use the native active-account picker’s resolved exact IDs. Keep the broader provider catalog informational. Never offer a model solely on a historical run, alias, or API catalog.

## Public package project labels — 2026-12-03

Job labels must display ordinary repository slugs and uppercase common acronyms without baking private project names into the package.

## Two-fault remediation revalidation (R56, 2026-12-04; audit A-144, A-145)

### R56 — Keep fail-closed gates usable during updates and make update outcomes truthful

- Hermes and Cursor fail-closed hooks must invoke a launcher that remains available while an update replaces the `total-recall` executable. The launcher must preserve the incoming payload, pass a real gate decision through unchanged, and return a clear harness-native denial when it cannot obtain a decision within its bounded wait. Install and verification must detect a missing launcher and preserve unrelated hooks.
- Harness maintenance must be separate from upstream status reporting. `src/tracker.mjs` may report versions; `src/harness-updates.mjs` owns update execution. For each installed harness, report the observed pre-update version and outcome. Report `updated` only after a successful version readback confirms the changed build; a failed or missing readback must not be called current or updated.
- Keep per-harness ownership constraints visible in the outcome: sequential bounded installers with reserved readback time; skip or report busy installations when updating in-use files is unsafe; leave pinned runtimes and externally managed installs to their owners; update DSH only through its verified npm package prefix and never downgrade; and report unsupported or absent installations explicitly.
- Verify rollout from the installed plugin and each selected reachable node, including gate adoption after updates. A source-level implementation, passing fixtures, dry run, or historical receipt alone does not prove current fleet deployment. Preserve per-node and per-harness receipts and identify offline, denied, unsupported, timed-out, and failed outcomes separately.
- Existing source already contains the launcher and update owner described in audit A-144/A-145. Audit current installed behavior and receipts first; change source only for a verified gap, within those owner paths and their focused tests.

## Gate launcher and harness updates acceptance — 0.5.0, 2026-11-16

## Repeated multilingual evaluation

Run the same pinned four held-out cases in each configured locale, with matched repeats for each model and setting. Score only predictions paired with observed results. Report accuracy ties and missing runs.

## Per-model harness profiles

Register versioned SSSS profiles per harness and model. Compare two effective reasoning-effort variants on exactly the four existing verification cases. Mark incomplete coverage and equal scores explicitly.

## Metaharness evaluation batch

Run the same public CLI contracts and recovery cases for both pinned revisions. Provide separate verification cases on a different eligible Mesh node. Retain case evidence, source commits and infrastructure failures.

MH-MAINT-01. A routine fleet pass must give later harnesses time to run. A successful update requires successful version readback. Preserve the longer deadline when the operator explicitly isolates one harness.

A fail-closed harness hook must never leave an agent with "command not found". While the Total Recall command is missing or exits without a decision, the Hermes and Cursor hooks wait for it and otherwise answer in the harness's own denial shape, saying that an update is the usual cause and to repeat the call. A real decision (exit 0 or 2) passes through unchanged. Existing direct entries move on the next install; other hooks are kept; removal leaves no launcher behind. Every installed harness is kept on its own latest release by a daily task, with that harness's own update command. Hermes is updated only when its own check reports a release waiting. A harness whose update rewrites loaded files waits while a copy runs. DSH never moves backward. A pinned runtime is left to its installer. A changed harness has its gate reinstalled, and a missing gate is a failure. Each row reports before, after and status.

# META_HARNESS_UNIFICATION — Product Requirements

## MH-WORKTREE-01 requirements

Retry transient filesystem errors while removing a Metaharness-created checkout. If removal still fails, return a failure and release the workspace claim. Leave branch retention and recovery decisions with the existing job lifecycle.

## Derived goal length acceptance — 0.4.8, 2026-11-16

A 5,000-character task without an explicit goal dispatches with exactly `task.slice(0, 4000)` in routed and coordinator implementation paths. Keep the complete task in the prompt. Explicit goals longer than 4,000 characters retain the existing refusal. Preserve 0.4.8 with only the requested four version-line edits; full `npm test` must pass with counts reported. Work only here; no commit, push or publication.

## Ancestor ACL regression acceptance — 0.4.7, 2026-11-16

Skip execute-only ancestor entries when other execute, matching account gid/group execute, or account ownership/owner execute already permits traversal. Preserve every existing named entry for this user, including numeric uid output and entries without execute; failed ACL inspection must not authorize overwriting it. Add execute only for otherwise closed ancestors such as 700 `/root`. Verify injected-stat coverage in `test/agent-user.test.mjs`, preserve 0.4.7 in package/plugin and both root lockfile fields without reformatting, and report the full plain `npm test` counts. Work only here; no commit, push or publication.

## MH-AGENT-USER acceptance — 2026-11-16

On Linux root, launch Claude with bypassPermissions as the operator-configured non-root account, retaining its Auth subscription token. Refuse unset/invalid/root accounts before launch. Grant checkout/common-git write access, bootstrap/code read access and ancestor traversal with setfacl, never chown. Grant only the current MCP job inbox/events under the brain. Keep rules approvals fail-closed when Decision cannot read root's brain. Support direct generated job IDs, session continuations and forks. Provide agent-user show/set/clear with operator-only mutation and valid composable manifest arguments. Deliver 0.4.6 and a green declared npm test with exact counts; no commit, push, publication or external checkout changes.

> **Project Prefix**: `META_HARNESS_UNIFICATION`
> **Kanban State**: 🏗️ In Progress
> **Author**: Antigravity
> **Date**: 2026-11-02
> **Based on audit**: META_HARNESS_UNIFICATION_AUDIT.md (Complete, 14064603b9d0c871adbe3043726ff955d15d45f0)

---

## Problem and outcome
Total Recall previously suffered from split-brain architecture across coding agent harnesses: a legacy core implementation (`src/core/meta-harness.mjs` and `src/cli/harness.mjs`) duplicated and conflicted with the standalone plugin (`tr-plugin-cli-agents`). The core implementation contained deprecated Google `gemini` CLI invocations, used hardcoded fallback version strings that generated misleading downgrade notifications in `total-recall brief`, and bypassed required Total Recall memory context capsules during task dispatch. Simultaneously, the non-essential `sticker-generator` plugin occupied maintenance surface without engineering utility.

Beyond resolving split-brain architecture, standalone CLI harnesses in 2026 operate as isolated silos: they cannot inspect cross-vendor rate limits, combine live coding benchmarks with cost-vs-frontier task routing, isolate multi-agent pipelines inside git worktrees, offload background maintenance to zero-cost local inference across the mesh, or continuously self-optimize from execution feedback.

The outcome of this project is a single, authoritative `meta-harness` plugin that unifies all multi-agent orchestration, enforces universal Total Recall + SSSS bootstrap context and preflight receipts across every harness, permanently retires `sticker-generator`, replaces legacy Gemini CLI invocations with Google's official Antigravity CLI (`agy`), tracks upstream harness versions and changelogs automatically, and delivers five next-generation meta-harness capabilities:
1. **Unified Usage, Quota & Benchmark Intelligence (`quota`, `benchmarks`)**
2. **Cost-vs-Frontier Smart Router with Deterministic Gate Cascading (`route`)**
3. **Role-Specialized Multi-Agent Coordination & Local Agent Mesh Offloading (`coordinate`)**
4. **Self-Learning Trajectory Outer Loop & Proactive Operator Notifications (`learn`, `alerts`)**
5. **Vendorable Host-Free Capability Brick (`capability/index.mjs` + `BRICK.md`) & Bundled Skill (`skills/meta-harness/SKILL.md`)**

## Requirements and acceptance
| Requirement | Audit basis | Acceptance |
|---|---|---|
| R1 Authoritative meta-harness architecture | A-001 | Unify coding agent harness dispatch, quotas, and status reporting into the `meta-harness` plugin. Thin Total Recall core commands (`total-recall harness`) to delegate to the unified plugin implementation without split-brain logic. |
| R2 Google agent modernization | A-002 | Eradicate deprecated `gemini` CLI definitions and adapters across all repositories. Standardize Google agent execution on the native Antigravity CLI binary (`agy`) with modern non-interactive invocation (`agy -p "<prompt>" --mode accept-edits`). |
| R3 Dynamic version and runtime resolution | A-003 | Replace hardcoded version strings and fragile path assumptions with dynamic binary execution and changelog parsing. `total-recall brief` and `meta-harness status` report actual installed and latest upstream versions without false downgrade notices. |
| R4 Universal Total Recall + SSSS bootstrap & preflight enforcement | A-004 | Every dispatched or coordinated agent run—across all built-in and custom harnesses—must inject a verified Total Recall context capsule (`ready:true`), issue a `tr-preflight --ack` receipt, include plugin and composable-cli catalogs, hydrate secrets exclusively via `total-recall auth secret`, and emit a validated SSSS event receipt after execution. |
| R5 Automated upstream harness tracking | A-005 | Implement automated tracking for upstream harness versions, official documentation updates, and CLI contract flags via periodic daemon checks. Track changelogs (such as `agy changelog`) and official documentation origins. |
| R6 Clean card interface and data binding | A-006 | Author a compliant bespoke card face under the descriptive brand name "Metaharness". Fix the data binding defect in card initialization so `this.agents` populates from `status` instead of empty `catalog` data, and expose Fleet/Quotas, Smart Router/Benchmarks, Coordination, and Docs/Changelogs screens. |
| R7 Archive superseded tracker and preserve work | A-007 | Transfer all unfinished Phase 5 inspection tasks and baseline verification records from `CLI_AGENTS_CARD_PROJECT_TRACKER.md` into this project tracker before archiving the legacy project folder with an explicit successor pointer. |
| R8 Clean retirement of sticker-generator | A-008 | Remove `sticker-generator` from Total Recall project and global plugin directories, clean scaffold and surface references, and ensure all surface rebuilds verify cleanly without orphan entries. |
| R9 All-inclusive harnesses & easy user extensibility | A-001, A-005 | Provide built-in adapters for all 15 major coding agent harnesses (`agy`, `claude`, `codex`, `grok`, `ollama`, `hermes`, `dsh`, `openclaw`, `muse`, `pi`, `aider`, `goose`, `openhands`, `cline`, plus IDE CLI runners). Provide declarative custom adapter loading via `config/harnesses/*.json` and `total-recall meta-harness adapter list\|add\|remove`. |
| R10 Unified Usage, Quota & Benchmark Intelligence | A-009 | Provide `total-recall meta-harness quota` (5-hour rolling windows, 7-day weekly ceilings, OpenRouter/DSH metered credit balances, and mesh node free RAM via `system-monitor`) and `total-recall meta-harness benchmarks` (combining SWE-bench Pro, Terminal-Bench 2.0, Artificial Analysis API metrics, and local empirical pass rates). |
| R11 Cost-vs-Frontier Smart Router & Gate Cascade | A-009 | Provide `total-recall meta-harness route "<task>"` combining up-front complexity classification (`total-recall decision`) with a verification-gated escalation cascade (`total-recall code-quality`). Route low-complexity sweeps to local/economy tiers, standard implementation to workhorse tiers, and high-complexity architecture or gate-failed runs to frontier tiers. |
| R12 Role-Specialized Multi-Agent Coordination & Local Offloading | A-010 | Provide `total-recall meta-harness coordinate "<task>"` supporting `pipeline` (`Architect -> Implementer -> Verifier` across distinct model families so no model grades its own work), `council` (parallel read-only consensus), and `race` (parallel isolated git worktrees), plus automatic local agent placement on mesh nodes with available RAM. |
| R13 Self-Learning Outer Loop & Operator Notifications | A-010 | Provide `total-recall meta-harness learn` to analyze post-run execution receipts, `finished_reason` codes, and gate outcomes, updating empirical harness scorecards and emitting SSSS memory/friction proposals. Wire `total-recall alerts` (`meta-harness alerts`) to notify the operator on quota walls (>85%), cascade escalations, or pipeline completion. |
| R14 Vendorable Capability Brick & Bundled Skill | A-011 | Ship a zero-dependency, host-free `capability/index.mjs` and `capability/BRICK.md` so `total-recall plugin vendor meta-harness` scaffolds the routing, benchmark, and coordination engine into any project (`record.mjs --scaffold` passes with 0 warnings). Ship `skills/meta-harness/SKILL.md` synced to `.agent/skills/meta-harness/SKILL.md`. |

## User journeys
1. **Fleet, Quotas & Upstream Tracking**: An engineer runs `total-recall meta-harness status` or `quota`, or opens the Metaharness card face on the dashboard. The system displays all 15+ supported harnesses across local and remote mesh nodes, exact installed versus upstream versions, changelog highlights (such as `agy` v1.4.12), 5-hour/7-day subscription windows, metered OpenRouter credits, and free unified memory across the mesh.
2. **Smart Cost-vs-Frontier Routing with Gate Cascade**: Before starting a task, the engineer or parent agent runs `total-recall meta-harness route "<task>" --execute --gate`. The router classifies complexity via Jev (`decision`), checks live quotas and empirical SWE-bench/Terminal-Bench scores, and selects the most cost-effective capable `(harness, model, node)` tuple. If the post-run `code-quality` gate fails, the router automatically escalates to a frontier harness with the structured failure diagnostic.
3. **Heterogeneous Multi-Agent Coordination**: For a critical feature, the engineer runs `total-recall meta-harness coordinate "<task>" --pattern pipeline`. A frontier Architect synthesizes the plan in read-only mode, a fast Implementer writes the code inside an isolated git worktree, and an independent Verifier from a different model family audits the diff alongside `code-quality` before merge.
4. **Self-Learning & Scaffolding**: After execution, `meta-harness learn` records the SSSS execution receipt, updates empirical pass rates, and proposes new SSSS rules when recurring friction is detected. When starting a new application, `total-recall plugin vendor meta-harness` copies the self-contained `capability/` brick directly into the target project.

## Scope and boundaries
- **In scope**:
  - Full retirement and unlinking of `sticker-generator`.
  - Renaming and package update of `tr-plugin-cli-agents` to `meta-harness` (with backwards-compatible `cli-agents` CLI alias).
  - Modernizing Google adapter to `agy` v1.4.x contract and purging `gemini` CLI definitions.
  - All-inclusive 15-harness built-in registry plus declarative/CLI custom adapter management (`adapter list|add|remove`).
  - Automated upstream version, changelog, and documentation tracking (`upstream`, `changelog`, `docs-status`, `docs-refresh`).
  - Usage/quota telemetry (`quota`), benchmark matrix (`benchmarks`), Cost-vs-Frontier Smart Router (`route`), role-specialized coordination (`coordinate`), self-learning loop (`learn`), and operator alerts (`alerts`).
  - Automated Subagent Multi-Step Orchestration (`decompose`, `orchestrate`, `coordinate --subagents` with Explorer subagent, one-way valve context synthesis, and worktree-isolated verification).
  - Host-free `capability/index.mjs` + `capability/BRICK.md` and `skills/meta-harness/SKILL.md`.
- **Out of scope**:
  - Authoring new satellite runtimes for specialized models (delegated to existing plugins such as `tr-plugin-dsh` and `tr-plugin-hermes`).
  - Cloud server deployments or Git pushes (gated on explicit operator instruction).

## Requirements

### R15: Automated Subagent Multi-Step Orchestration & One-Way Valve Pipeline
- The system must provide deterministic task decomposition (`decomposeTask`) that breaks complex prompts into 4 discrete roles: `Explorer` (read-only codebase sweep), `Architect` (modular design), `Implementer` (scoped code authoring), and `Verifier` (adversarial audit).
- The `Explorer` role must prefer local/zero-cost runtimes (`ollama`, `hermes`) or fast budget models to sweep files without burning frontier subscription quotas.
- The pipeline must implement a `synthesizeOneWayValve` compressor that distills raw file listings, greps, and AST findings into a structured context digest (<500 tokens) before passing to subsequent tiers, preventing context rot and capsule budget exhaustion.
- The orchestrator must support live execution (`--execute`) and worktree-isolated verification across heterogeneous model families.
- The capability must be exported in `capability/index.mjs` and exposed in `cli.mjs` (`decompose`, `orchestrate`).

### R16: Cross-Platform Thread Lifecycle Management (`threads`)
- The system must provide unified thread persistence and lifecycle management across all integrated agent platforms (`claude`, `codex`, `agy`, `dsh`, `hermes`, `openclaw`, etc.).
- Store threads in canonical configuration (`~/.agent/skills/total-recall/config/meta-harness-threads.json`) with metadata: `id`, `title`, `platform`, `model`, `branch`, `worktreePath`, `status` (`active`, `review_pending`, `approved`, `completed`, `failed`), `turns`, and `summary`.
- CLI operations must support `threads list`, `threads show <id>`, `threads create`, `threads update`, and `threads close`.

### R17: Cross-Model Automated Code Review & PR Workflow Engine (`review`)
- The system must provide an automated adversarial code review engine that inspects Git diffs (staged, branch vs main, or PR commits).
- Automatically selects an independent reviewer harness from a different model family than the author (e.g. Anthropic Claude reviews Google Antigravity or OpenAI Codex code).
- Evaluates diffs for security vulnerabilities, architectural regressions, anti-patterns, and test coverage gaps.
- Returns structured verdicts: `verdict` (`APPROVE`, `REQUEST_CHANGES`, `NEEDS_DISCUSSION`), `riskScore` (1–10), and structured `findings` (file, severity, comment, suggestedFix).
- Review results attach directly to the associated thread and are displayed in both the CLI and bespoke card UI.

## Completion and dependencies
All seventeen requirements (R1–R17) must be implemented and verified against automated unit test suites, `record.mjs --scaffold` checks (zero errors and zero warnings), and visual layout inspections across 360px, 768px, and 1280px viewports before project completion.

## Requirements from the 2026-11-05 re-audit
| Requirement | Audit basis | Acceptance |
|---|---|---|
| R18 Sourced data only | A-014, A-015 | No benchmark, price or run count exists in source. Every figure carries its source and fetch time; an unavailable source yields null and an explicit error. Tests cannot reach live stores, and fixture rows are purged. |
| R19 Measured readiness and quota walls | A-017–A-021, A-030 | Auth is `true`, `false` or `unknown`, from real probes. API keys reach only the adapter that declares them. Quota failures are recorded with reset times, and routing and pools exclude walled or signed-out harnesses. Ollama counts only with a chat model. `quota --node` reports that node or fails. |
| R20 Trustworthy pipeline | A-022–A-025, A-034 | The Implementer works on its own branch in a worktree; the Verifier inspects that commit and passes only on an explicit PASS; any failure stops the run and closes the thread; single-family pools refuse execution unless explicitly allowed; `race` and `council` execute for real and count votes. |
| R21 Trustworthy review | A-026 | Empty diffs return `NO_DIFF`, never approval. Target selection is exact, truncation is reported, and unparseable output is `NEEDS_DISCUSSION` with `parsed: false`. |
| R22 Gate cascade and learning loop | A-027–A-029, A-031 | `route --execute --gate` runs isolated work, runs `code-quality`, and escalates with the diagnostic. `--jev` uses the decision plugin. Every dispatch writes an SSSS receipt. `learn --emit` and `alerts check` reach their owners and report failure honestly. |
| R23 One plugin identity | A-032, A-033 | One `meta-harness` entry with a `cli-agents` alias, no stale copy, `harness` delegating to the plugin, server routes on the new id, and `maintenance` and `maintenance --models` doing separate work. |

## Completion acceptance (A-039–A-047)

- **R24 Complete ownership and receipts:** Core reasoning/process/harness APIs delegate through this plugin, with no duplicate adapter/credential/spawn engine. Every agent-mediated command records actual model, exit and finish metadata; unknown authentication needs explicit opt-in. Preserve generic core memory, JSON and binary utilities.
- **R25 Concurrency and failure integrity:** Thread mutations use validated SSSS operations and safe ownership locks. Failed verification stops review; all early failures close threads and remove failed branches. Selected mesh nodes reach execution or fail explicitly. A race cannot claim verified success without a passing gate.
- **R26 Extensible and safe CLI:** Reject traversal/invalid adapter declarations; preserve credential/auth/documentation contracts. Implement typed thread updates and exact option parsing.
- **R27 Task context economy:** Verify the actual per-task assembly pipeline: semantic retrieval, relevant vicinity expansion and compaction, preserving required instructions and useful provenance within the configured budget. Every dispatch requires ready Total Recall task context. Supply task-matched command suggestions and on-demand discovery. Keep whole CLI, plugin and composed-command inventories out of the dispatch payload.

**2026-12-03 job guidance acceptance.** Direct stopped or lost jobs to native continuation of their saved sessions. Require bare valid JSON with the requested keys for structured replies. Describe fenced input as reader tolerance. Limit velocity enforcement to autonomous runaway spend and scheduled background retry admission. Preserve ordinary dispatch. Ship these corrections in the existing guidance and keep package, plugin and skill versions aligned.
- **R28 Complete acceptance surfaces:** Real selected-node fleet, thread-bound review, Coordination and Docs/Changelogs controls; browser checks at three required widths; actual owner test/gate configuration; truthful remaining limitations. Cloudroom remains the next implementation after this foundation, with a source-based plan first.

Repair work uses direct tooling and authorized native parallel agents. Metaharness is not used to perform tasks until completion verification; no push, publication, deployment or provider spending is authorized by this project.

### R29 Whole-job remote execution (A-048)

An explicit remote node plus absolute `--cwd` runs the complete route, coordination or review job on that node through the existing mesh executor. Worktree creation, credentials, context, receipts and branch commits belong to the selected node. The returned result identifies its node/workspace and remote branch/commit. Missing/relative workspace, unavailable transport, malformed output, and a failed remote job fail clearly without local agent dispatch. Nested CLI invocation uses `--node local` to prevent forwarding loops. Automatic placement without a configured workspace mapping remains a nonexecuted recommendation and must never infer the caller's local path.

### R30 Release hardening (A-056–A-066)

Every operation works against the real owner it calls. A stopped run leaves no agent, worktree, branch or open thread behind. A gate never blocks a concurrent agent. Whole-job budgets cover the whole job. A finished result survives a failed receipt, and a bookkeeping failure is reported instead of being charged to the harness.

### R31 Every task in every harness (A-067–A-069)

The gate and adapters ship with this plugin. Every harness routes every task through it. Direct harness runs and native subagents go through it. Routing has real candidates: an excluded harness is authenticated or reported with the reason.

### R32 Native state gate (A-070, A-071)

The named SSSS validation gate receives the actual Metaharness checkout and exercises its native thread and run receipt operations in disposable state. It verifies persisted record types and canonical mutation event evidence. A malformed document, invalid operation and incorrect target must fail explicitly. An aged guard with a live owner must remain untouched. Production data and provider execution are outside this gate.

### R32 Routing is fast (A-070)

Planning a route on the local machine takes under 1s when no metered harness is selectable. It reads only what the decision uses. Executing a route still checks the selected harness fresh. Native subagents are always allowed in every harness.

### R33 Warnings and real installs (A-072–A-074)

Each adapter delivers a warned allow through its documented field and declares whether it can. `install` writes what the harness loads, and `verify` does not count a written file as proof. Routing is a warning by default (core ENFORCE-G8) and native subagents are never gated.

## Metaharness CLI and runtime acceptance — 2026-11-05

**MH-R1 (MH-B01/MH-B02).** Prove the selected installed package handles planning, actual dispatch and an isolated multi-step run with a real final gate receipt. Show distinct failure for unavailable auth, unsupported placement, timeout and failed gates. A successful planning response or launch receipt leaves execution status pending.

**MH-R2.** Verify hosted and host-free distribution separately. Require the declared capability payload and independent import for a brick claim. Prove a scheduled maintenance run and a real hook callback for each supported path before advancing fleet routing or card readiness.

**MH-R3 (MH-B03).** Native permission denials fail dispatch and surface as a distinct receipt. Keep an explicit, bounded foreground timeout. Native command output must not consume the final result budget. Preserve terminal errors and distinguish completed agent responses from verified task effects.

**MH-R3a.** A native login probe that reports signed out or a headless request rejected because the subscription login expired must fail as `auth` without recording an attributable agent failure. Document subscription reauthorization and verify scoped tool execution after a valid login.

### R34 Live thread status in Total Recall (A-075, A-076)

- Metaharness owns orchestration and reports the state of its main threads and agents. Total Recall displays that state in the Metaharness plugin page.
- Show the main thread and its live status. Expand it to see each agent, its current task and active status. Keep finished agents beneath the same thread with their outcome and finish time. The main thread has its own status through final verification.
- Each plugin card offers an **Open plugin** action that opens a full page in Total Recall. The page displays that plugin's details and its own workspace when supplied.
- Show a verified status across supported nodes. If the current status cannot be checked, show the last verified update and the reason it could not be refreshed.

### R35 OpenClaw gate (A-077–A-084)

OpenClaw is gated by the same decision as every other harness, and nobody edits it by hand.

- `init`, `update` and `preflight install` install the gate, as they do for every harness. A machine with no real OpenClaw app reports that and changes nothing.
- A real OpenClaw agent is denied until it acknowledges, can acknowledge from its own tools, and then works. Its session, its workspace and its subagents are read correctly, and `ctx.agentId` never exempts a call.
- Subagents are never gated by the session rule, as in every harness.
- A warned allow reaches the model in that tool's result.
- When the gate cannot run, work stays denied and repair stays open: reading, plain Total Recall commands and changes inside Total Recall's package. The denial says what failed and how an operator recovers.
- The gateway's keys never reach the gate's process.
- `total-recall uninstall` removes the gate from every harness, so no fail-closed hook outlives Total Recall.
- No vault file changes. OpenClaw's config changes only through OpenClaw's own CLI.

Acceptance is a real agent turn through the running gateway, with the decisions read from the gate log.

### R36 Managed launch admission and fleet adoption (A-085–A-088)

Every managed task uses the shared dispatch boundary, fresh context and a verified preflight receipt. Runtime maintenance cannot launch prompts or sessions. Public dispatch cannot provide internal context or containment flags. Remote dispatch uses the installed destination plugin and records its outcome there. Provide a read-only adoption report for the selected machine or recorded fleet. Show installation and login, hook configuration and observed decisions, the last managed attempt and most recent completed run as separate signals. Make missing hooks, absent receipts, older installs, and unreachable nodes visible. A historical completion is not evidence of current login, enforced native routing or completed task work.

### R37 Included usage only (A-089–A-091)

With the operator's policy enabled, Claude may use only the Auth key bound to verified Max credits with no paid billing path. Codex uses the signed-in ChatGPT account and the native allowance readout. Exclude paid and unverified routes, including an optional metered classifier. Keep quota-blocked work in a durable queue, report reset evidence when available, and expose a guarded retry. Preserve the selected provider and stop on quota before escalation. A queue receipt is distinct from successful execution. An unverified Claude key cannot start a run.

### R38 Cited memory on managed turns (A-092)

Every managed turn with matching Total Recall memory receives the selected excerpts beside the request, with their original source citations. A newer, applicable revision remains available on a resumed or compacted session. Excerpts are quoted evidence. The active request, operating rules and validated preflight control tool authority. Keep the complete rule capsule and inventories available, and preserve dispatch from older hosts whose capsules have only the original context field.

Reject an invalid evidence offset before dispatch. An offset within an operating rule must never reclassify that rule as quoted material.

The current request can supply a new correction. Preserve its precedence over older quoted evidence and verify the resulting native write before scoring the handoff.

### Approved rollout for R36 and R37

Reachable CLI nodes must serve the same verified release, return adoption data, and refuse managed launches outside included usage. Verify the cloud daemon stays available. Record nodes that cannot be reached and distinguish adoption receipts from configured native hooks.

### R39 Plan-backed readiness on both Macs (A-093)

Restore the MacBook's local instructions access and live ChatGPT plan access. Verify a bounded managed Codex run and destination receipt on both Macs. Verify the Max grant and eligible Auth key before attempting managed Claude on either Mac. Keep quota deferral and the no-paid-fallback policy in effect, and distinguish provider eligibility, native sign-in, and managed execution in the result.

### R40 Native Claude Max admission (A-094)

Allow the verified native Max login for managed Claude without an API grant. A key remains eligible only after included-grant verification. Require the account's Usage credits to be off, check the effective signed-in account on the execution host, and queue at included limits. Prove the Mini and MacBook independently.

### R41 Fleet coverage, OpenRouter admission, and tool output (A-095)

Install and verify compatible harnesses on the active CLI mesh hosts. Record installation, credential readiness, managed execution and gateway health separately. Use the operator's approved Auth OpenRouter bindings for explicitly selected OpenRouter harnesses. Keep subscription routing and quota deferral separate. Show the outcome and bounded output of native tools in the standard managed run result, including failed tools, and preserve destination-owned receipts.

### R42 Tool output across the approved OpenRouter adapters (A-096)

Return verified tool results for DSH, Pi, Hermes and OpenClaw in the same managed result as Codex and Claude. Identify tool errors and known denials separately from a successful tool. Show an evidence error if the OpenClaw transcript cannot be read. Make cloud bootstrap failures actionable and repair the owner's gateway health detection from the mesh.

### R43 Background tool output and documentation availability (A-097)

Expose the same bounded tool results through managed background logs. Use public Git tree discovery when GitHub's REST tree is denied, throttled or truncated. Keep the documentation freshness and hash requirements.

Retain Pi's native tool completions and authoritative final reply under the existing output budget during foreground and background runs.

Update the initiating host's process status when a remote log confirms that the same managed job has finished.

### R44 Default Chat handoff (A-098)

Let the operator choose one registered harness as the default for Chat. The choice applies to every brain selection. Return the current selection as copyable context, with a prefilled native draft when the adapter supports it. Opening a draft requires the operator to select the link.

Ship an owner-authored Chat handoff HTML chunk whose searchable frontmatter and root design can be discovered by Total Recall.

### R45 Native Home and complete workflow catalog (A-099)

- Give Metaharness a native Home showing the saved Chat default and a control to select or update it. Preserve the bottom drawer's native launch and copy controls.
- Retire the card and expose independent owner blocks covering all 40 operations grouped by workflow.
- Use actual scalar or public metadata bindings where a safe read or disposable receipt proves them. Keep managed execution and quota decisions behind their owner commands.
- Loading the Home must only read the local Chat setting and adapter choices. Dashboard authentication continues through Auth.

## Focused operator blocks — 2026-11-08

Cover routine operator workflows with owner-authored blocks, including harness routing, inclusion, quota, documentation and run evidence. Each block must identify actual operations or output fields and explain the operator's next step.

### R44 Running job cancellation (A-111, A-112)

Route, coordinate and dispatch must stop on SIGTERM or SIGINT. Stop the agent process tree. Do not start another attempt or stage. Keep changed work in a WIP commit and report its branch. Remove active worktrees. Record `ok: false` and `cancelled: true` in the job log and set progress to `cancelled`. Exit 143 for SIGTERM or 130 for SIGINT. Each background job records its PID on the first log line and in `jobs/<id>.pid`. `meta-harness cancel <job>` resolves a job prefix, sends SIGTERM and waits at most 60 seconds for the cancelled result. Unknown and finished jobs return errors.

### R45 Job session control, the same for every harness (A-115)

Metaharness owns each job's session. Every control below works through `total-recall meta-harness` for any harness. Metaharness uses the harness's own mechanism when the harness has one and supplies the control itself when it does not. `capabilities` on each job says which path each control takes.

1. **Reply and steer.** `reply <job> "<text>"` delivers a message to the running agent. Native: Codex `turn/steer`; Claude a stream-json user message. Otherwise: stop the turn and resume the session with the message. The message is acknowledged in the job events.
2. **Agent questions.** Every agent gets the Metaharness `ask` tool (MCP). Native questions (Codex `tool/requestUserInput`) map to the same path. A question appears as a `question` event in `watch` and as an operator alert. `reply` answers it.
3. **Approvals.** Approval requests (Codex `requestApproval`; Claude `--permission-prompt-tool`) go to the job's approval policy: `auto` (default, keeps full access per A-110), `operator` (wait for `approve <job> <id> allow|deny`), or `rules` (a Total Recall decision). Each request and answer is in the job events.
4. **Goal.** `--goal "<text>"` on route, coordinate and dispatch. Metaharness gives the goal to the agent (Codex `thread/goal/set`; otherwise in the brief) and checks it at the end against the result; a job is done only when its goal check passes (closes A-106).
5. **Limits.** `--max-turns`, `--max-budget-usd`, `--max-tokens` per job. Native where offered (Claude `--max-turns`, `--max-budget-usd`); otherwise Metaharness reads token usage live (Codex `thread/tokenUsage/updated`, Claude `result.usage`) and interrupts at the cap. Usage is in the job status.
6. **Interrupt, fork and resume.** `interrupt <job>` stops the current turn and keeps the session. `fork <job> [--at <turn>]` starts a new job from the session history (Codex `thread/fork`; Claude `--resume --fork-session`). `resume <job> "<text>"` continues a finished job's session on its branch.
7. **Structured result.** `--result-schema <file>` makes the job return validated JSON (Claude `--json-schema`; otherwise Metaharness validates the final message and asks the agent to correct it once).
8. **Review.** After a gate passes, Metaharness runs a review by another model family (`review`, or Codex `review/start` when Codex is the reviewer) before the push. Findings go to the job result; blocking findings stop the push.
9. **Live view.** `watch` shows plan updates, diff summaries, subagent text, hook events, model reroutes, rate-limit and token usage, questions and approvals, besides the current events.
10. **Capabilities.** At start, Metaharness reads what the harness supports (Claude `system/init` `capabilities`; Codex `initialize`) and records it on the job. No feature is assumed from a version string.
11. **Names and effort.** Each session is named after its job (`--name`, `thread/name/set`). The routed tier sets the effort (Claude `--effort`; Codex reasoning effort).

### R46 Plans in every agent checkout (A-116)

When `docs/projects` exists in the operator's checkout and is not tracked, each agent checkout gets a link to it at the same path, so the agent reads and updates the one real plan. The link is never committed. A brief never needs an absolute plan path.

## A-118 — Durable reviews, scheduled quota alerts, clean thread history

Every review result is stored with commit, diff, reviewer, verdict and disposition. Quota alerts run as a scheduled Metaharness task. `learn --emit` is removed. Fixture threads are deleted; the one real end-to-end verification thread is kept.

### R44 Enforced ownership and route-to-session binding (A-100)

Greg's 2026-11-09 directive sets routing and owning-plugin gates to enforce on every node, falling back to a warning only while the owner fails its health check. A gate warning requires action and immediate reporting to Greg.

The successful route receipt must record the selected canonical harness and task and bind them to the requesting session/run. Deny working tools to a session whose harness differs from the selection; allow only dispatch, read and review operations so that session can dispatch the selected harness. A matching session may work after all other checks pass. A route invocation, failed selection, timestamp-only stamp or unverified managed-run marker cannot establish that binding. Preserve plugin ownership enforcement, including git-sentinel's denial of raw commits. Apply the same contract across supported harnesses and destination-owned mesh execution.

This task produces the plan and operational evidence only. Implement and verify A-100 in the next routed task; do not treat the plan as an installed fix.

## MH-DEPS requirements (2026-11-15)

Prove bootstrap awaits existing preflight dependency readiness before returning task text, acknowledges context and execution roots in order, and refuses continuation on dependency failure before docs/help. Use a real disposable npm fixture with missing node_modules and run its installed dependency after the actual core preflight path. No bootstrap source change unless this trace reveals a gap; no new project, subagents, full gates or publication.

### MH-DEPS integration acceptance — 2026-11-15

Land c506a65 on actual main, run declared npm test in place/background on the Mini, record actual results and push through the guarded Git owner. Keep runtime 0.4.5 and unrelated dirty work. No core checker/source, deployment or publication.

## Agent-user security completion — 2026-11-16

All existing git metadata reachable through a writable checkout, including nested repositories and submodule pointers/targets, receives final read-only protect ACLs. Record root and discovered metadata identity and exact pointer bytes before launch; refuse root git on tampering, preserve the checkout and report the refusal. Keep runs without an agent user unchanged. No generated OpenWiki edits, version bump, checkout commit, push or publication. The declared full npm test must pass with exact counts recorded.

Refuse newly created nested metadata before root git can inspect it, including metadata introduced into an initially uninitialized submodule directory. Inventory through filesystem reads alone.

### Nov. 17 automation incident

The scheduled check or alert path must represent the configured runtime and avoid duplicate notices. Existing failure detection must still surface genuine failures.

### Scoped interactive cache priority

The operator can prioritize a checkout by exempting its interactive cache reads from the token-velocity threshold. Preserve all token reporting, session-count limits, fresh-token enforcement, and budgets.

## Codex lifecycle gate parity

Install Codex prompt and session lifecycle hooks so the existing Core gate invalidates the right acknowledgement on new work and compaction or clear.
### R-60 to R-65 (A-130 to A-135)

R-60 The breaker counts background work only, as 0.5.6 already does; released, not rebuilt. The limits are unchanged. R-61 A job with a dead process reads as failed. R-62 Executing route and coordinate detach by default; `--wait` keeps them inline. R-63 A dispatch states before it starts whether edits are kept. R-64 Codex models are checked against the signed-in account's own list, and a default it lacks excludes Codex with the reason. R-65 `route --execute --agent <id>` runs one chosen harness on its branch, never escalates to another, and keeps every billing admission check.

### R-66 to R-69 (A-136 to A-139)

R-66 A reply whose only JSON value is in one fenced block, with or without prose, is read as that value; prose without JSON, or more than one JSON block, stays invalid. The goal check gets one correction turn, as a result schema does. R-67 DSH usage is summed across steps and checked against the caps after every step. Cached input is not counted, as DSH reports it separately. R-68 DSH turn ends count as turns and `tool_call` starts a step. R-69 The goal check asks for unfinished work of this goal in `remaining`, and for anything else in an optional `notes` list, which never fails a job. A non-empty `remaining` still fails it.

R-70 (A-140) Reasoning checks the model it will run. The account list counts only when the installed Codex CLI version wrote it; otherwise there is no verdict. The refusal names the CLI version, since updating the CLI may be the fix.

R-71 (A-141) A refused bootstrap shows the report's reason and figures, or the last error text, never log lines. Core owns the budget itself (it grows to fit the rules).

R-72 (A-142) Running processes are read only when the install home is the account's own home from the user database, not `$HOME`. Removing the last row of a DSH patch deletes the file.

## Background dispatch length (MH-BACKGROUND-LENGTH)

A local `dispatch --background` accepts `timeoutMs` up to 5400000 (90 minutes, the longest route tier). Foreground dispatch and dispatch to another node keep 540000, because that node runs the attempt as its own foreground dispatch.

## Runaway incident requirement

Keep immediate containment and one immediate operator notification per active runaway incident. Retry failed notification delivery using the same identity. Allow a fresh notification after verified, sustained recovery and a subsequent breach.

Return a typed quota hold to the durable owner of internal reasoning and preserve the quota-wall receipt. Persist replayable user jobs through the existing included-usage queue and its safety checks.

## Caller-owned background work

Use the calling harness's native background execution function for project orchestration. The command must remain pending through the final result and preserve the exit status. Apply this contract equally to every calling harness. Keep explicit autonomous detachment for existing integrations that consume a job ID. Managed workers doing project work use Total Recall and the owning workspace's project-management skill.

## Caller background and CLI compatibility requirements

Use documented prompt and output contracts for Cline and OpenHands. A task execution exposes a terminal result and exit status to the command owner, including when launched through a harness background function. Explicit detachment remains available to automation callers that consume job receipts.

A managed Claude Code session remains alive for a MetaHarness command it started with the native background function. The command's native completion reaches the same session before MetaHarness starts its goal check. Cancellation and the enclosing job deadline still apply.

Job status reflects the active attempt and carries the concrete terminal failure when all attempts fail. A missing owner process still reports a lost job.

Maintain one authoritative official documentation cache at the selected MetaHarness maintenance brain. A caller on any node reads that source. The operator must be able to query a remote MetaHarness job receipt from the Mini without relocating a project brain.

## Flag values and job deadlines

Boolean flags accept an explicit `true` or `false` value, and `--background false` stays attached. Resume and fork work with `--background` in any argument position. A local detached dispatch without `timeoutMs` runs for 60 minutes. Resume and fork inherit the saved job's deadline and accept `timeoutMs` up to the same limits as dispatch. Dispatch help states the stdin JSON request.

## Codex managed session visibility

Persistent managed Codex sessions stay out of the interactive chat list while retaining their history for Metaharness resume and fork. Existing managed history remains readable, and one-shot reasoning remains ephemeral.

- **DOC-R1 (0.5.23).** Grok and Cursor documentation is read from `docs.grok.com`. A refresh that returns under a quarter of the last complete page set (when that set had 20 or more pages) fails and keeps the last set.

- **INC-R1 (0.5.25).** Antigravity runs under the included-usage policy on the operator's personal Google plan after an explicit operator binding (`included-bind-agy`). A bound run cannot bill the Gemini API, paid AI credits or a Google Cloud project: the launch forces `modelProvider` empty and `useG1Credits` false for the session and removes Google API-key and Cloud variables from its environment, and admission refuses while the saved CLI settings select a paid route.
- **INC-R2.** A harness the policy refuses is named with its reason in route output, and `adoption` reports a bound subscription harness with no completed run in 14 days.

### Core rule rewrite admission

Expose plan-only background reasoning for Core. Respect the configured harness order and usage threshold. Refuse metered bindings and API keys even when the general reasoning path allows them.

### 2026-12-01 complete capsule backfill follow-up

Included-plan reasoning must account for the complete startup capsule when bounding a one-turn job. Preserve subscription admission, measured usage, and the existing velocity guards.

### Included-plan background dispatch

Allow explicit included-plan-only background dispatch. Enforce the same switch when retrying a saved dispatch and refuse destinations the local contract cannot verify.

### Orchestration failover and usage accounting

Try another admitted provider when the current provider cannot finish its stage. Preserve model compatibility, worktree ownership and independent verification. Use each attempt’s own usage for the shared runaway monitor. If all eligible providers are temporarily unavailable, retain the task for retry where it can safely resume. Report the stage, provider and cause on failure and surface delivery errors.

## Held-out failure detection

Extend the existing suite with held-out CLI parsing and Lesson Review replay tests in English and Spanish. Keep the same models, effort levels and repeats. Forecast each response before grading and record all benchmark interactions.

## Route identity

Parallel routes started in the same millisecond must get different durable branch and attempt identifiers. Existing saved job identifiers must remain readable.

## VIBEBRAIN_REMOTE W2 (C2, A-002)

C2 (A-002) requires scoped job creation, listing, detail, progress, reply, approval and cancellation. Accept prompt, node, brain, agent, model and cwd as specified by C2. Every stream frame has a job ID, sequence and timestamp. Refuse missing scopes, invalid jobs or inputs, inaccessible nodes and paid dispatch. Keep the CLI admission, metering and quota behavior.

## 2026-12-03 — Active Tasks Top-of-Home & Auto-Refresh Requirements
- **REQ-HOME-ACTIVE-TOP**: Pin the **Active Tasks** panel directly at the top of Metaharness Home (above the tabs) so every running Metaharness task is visible immediately upon opening Home, displaying its human-readable title, harness, repo, status, start time, and Cancel action.
- **REQ-HOME-AUTO-REFRESH**: Automatically poll `active-sessions` every 5 seconds while the Home element is connected to the DOM (without blocking other tabs or losing form state), show a live last-updated timestamp, and clean up the timer on `disconnectedCallback()`.

## 2026-12-03 — Crisp Orchestrator Task Title Requirements
- **REQ-JOB-TITLE-DISTILL**: Every Metaharness job without an explicit `--title` must synthesize a short, scannable, human-readable title (`<Project>: <Concise Action>`, <= 60 chars) by stripping prompt boilerplate, parenthetical file paths, and filler phrases, and prefixing the humanized repo/plugin name when absent.
- **REQ-JOB-TITLE-RETROACTIVE**: `activeSessions()` must apply the same title distillation to already-running jobs whose log header does not carry `explicitTitle: true`.

## 2026-12-03 — Job Branch Lookup Requirements
- **REQ-JOB-BRANCH-LOOKUP**: `watch`, `cancel`, `fork` and `resume` must accept a dispatch, fork or route branch name, or the UUID in it, and resolve the owning job. `watch` must return the job ID, title, operation, repository, branch and finished state while the job record is retained.

## 2026-12-03 — Brief File Path Requirements
- **REQ-BRIEF-PATHS**: Before a local read-only `dispatch` launches, Metaharness reads every repository-relative file path named in the brief. When the brief names commits, each path must exist at a named commit or at its first parent (a reviewed deletion). When it names no commit, each path must exist in the workspace or at `HEAD`. A missing path refuses the launch with `failureKind: "brief"`, `launchPrevented: true` and the list `missingPaths`; no agent starts and no usage is spent.
- **REQ-BRIEF-PATHS-SCOPE**: The check skips a writing dispatch, internal reasoning, a workspace that is not a Git repository, absolute paths, paths outside the repository, URLs and glob patterns. A remote dispatch is checked on its destination node, where the workspace is.
- **REQ-BRIEF-PATHS-OVERRIDE**: The request field `allowMissingPaths: true` skips the check for a brief that names a file meant to be absent. The refusal message names this field.

## 2026-12-03 — Review-Unavailable Requirements
- **REQ-REVIEW-UNAVAILABLE-NO-ESCALATION**: When a routed attempt finished, passed its goal check and any gate, and was committed, but the review gave no verdict (the reviewer failed, returned nothing readable, or none could run), the route must not escalate and must not blame the author. It must stop, keep one branch, push nothing, and return `failureKind: "review-unavailable"`, `needsLanding: true`, the branch and the commit, with an error that names the branch and says the work is unreviewed. Blocking review findings still escalate.

## Orchestrator landing and branch closeout (2026-12-03)

The orchestrator owns the review and landing of completed write jobs. A successful job with changes requires approval of the exact proposed landing commit, a verified push to the repository's remote default branch, and removal of its temporary branch. A successful job with no changes removes its empty branch. A failed review, push, or cleanup returns an explicit recoverable result. Continue to support saved sessions after branch deletion.

### Closeout and interruption recovery — 2026-12-04 UTC

- **R-RECOVERY-1 (A-146) — Preserve worktree and result state.** Recover from transient removal errors with bounded retries, then verify both the filesystem and Git registration. Repeated cleanup after removal must succeed harmlessly. An unresolved cleanup failure must carry the retained path or registration, the original outcome and classification, and all available branch, commit, session, review, and remote landing evidence. Resume cleanup after a verified publication without repeating the write. Preserve uncertain or uncommitted writes and maintain existing Git pointer and symlink protections.
- **R-RECOVERY-2 (A-147) — Preserve concurrent tracker history.** When Git's base and both sides prove a conflict consists only of additions to the same Action Log, retain the shared history and both append sequences in the candidate, along with other cleanly applied changes. Retrying the same append must preserve each entry exactly once. Tracker rewrites, deletions, ambiguous edits, and unrelated conflicts require a recoverable landing refusal. Review the exact integration commit, honor a veto or a moved default branch, verify the remote result, and remove only the expected job refs.
- **R-RECOVERY-3 (A-148) — Report and recover an interrupted claim.** `watch`, `usage-queue`, and Jobs status must agree about a dead owner without waiting for a scheduler pass. Preserve completed outcomes and resume a demonstrably safe checkpoint once under the original job ID, with reset, cooldown, and workspace exclusion intact. Hold uncertain writes or missing checkpoints for review. Preserve a live or newly acquired claim and prevent concurrent observers and schedulers from replaying the same work twice.
- **R-RECOVERY-4 (A-149) — Preserve fail-closed Antigravity hook decisions.** Total Recall core must consume a complete event from the host's JSON stdin contract even when the input arrives in stages or temporarily cannot be read. Valid input must produce the normal policy decision. Incomplete, malformed, unreadable, and policy-denied events must still fail closed with a meaningful result. Accept only with a core reproduction and a real managed Antigravity session that records both a permitted tool action and an enforced denial. Metaharness owns the integration check. Core owns the repair.

The five-file baseline is the dependency for the three Metaharness fixes. Orchestration `mx8i5x2z-47700adf` retains AGY/Jev catalog, routing, and Decision selection ownership under R57. Preserve both project histories and apply any package changes through a single authorized release owner using the integrated, reviewed source.

## 2026-12-03 — Hybrid Orchestrator & Recent Tasks Requirements
- **REQ-ORCH-HYBRID**: Keep deterministic `route` / `dispatch` as the zero-latency spine, and upgrade `orchestrate` into a Hybrid Orchestrator (`src/orchestrator.mjs`) that uses an actual frontier agent to decompose high-level goals into titled, scoped subtasks (`[{ title, cwd, task, dependsOn }]`), executes independent waves in parallel via `executeRoutedTask`, and returns one consolidated outcome.
- **REQ-ORCH-RECOVERY**: Add event-driven failure recovery (`recoverFailedJob` / automatic retry-or-resume inside orchestrated waves): when a subtask stalls or fails with a saved `sessionId`, resume the saved session (`continueJob`) per `invariants-13b086f9` rather than restarting from scratch; when a harness hits quota or exits without a session, fail over to the next ready harness and report a concise root-cause summary if recovery fails.
- **REQ-ORCH-LAND**: Add safe reviewed-branch landing (`landReviewedBranch`) that verifies a clean target working tree and zero blocking cross-model review findings before merging, reporting exact conflicts without mutating dirty checkouts.
- **REQ-RECENT-TASKS**: Extend `activeSessions()` with `recent` (bounded recent completed/failed/cancelled jobs including `title`, `repo`, `harness`, `status`, `branch`, `error`, `canResume`, `finishedAt`) and surface Recent Tasks with one-click Resume in both Metaharness Home and VibeBrain Remote.

## MH-MAINT-02 — Readiness and update coverage

The existing selected-node daily task must check all supported local installations and request the same local maintenance pass once from each eligible Mesh peer. A run must report offline, denied, unsupported, timed-out and failed delivery separately, with another attempt at the next eligible daily run. Preserve each observed harness outcome, including busy and externally managed. Provide a read-only fleet preview and a way to retrieve the last scheduled fleet receipt. Preserve targeted host-local maintenance and forbid recursive dispatch. OpenClaw recovery is diagnostic only for this task.

Use consistent, bounded Antigravity version evidence in inventory, dispatch and local maintenance. Preserve the failure reason without leaking environment or command output. Report every built-in inventory adapter in local maintenance. Use the verified owner for each install, keep busy and pinned installs untouched, and explicitly report installations maintained outside the updater. Keep dry run free of installer execution. Report the observed node scope and the existing Automations change required for fleet coverage.

The built-in Antigravity print driver must deliver its completed first response under a one-turn cap and refuse another native invocation after that allowance is used. Preserve the token, dollar and timeout limits and the other drivers' turn semantics.

## Typed task and stage selection (2026-12-03)

Use one typed choice of harness and exact model on automatic paths. Offer only admitted pairs and include every discovered harness, exclusions, applicable benchmark rows with provenance, observed run rates and counts, measured usage and reset details, and known pricing or plan. Represent missing evidence explicitly. Retain the operator's explicit override and included usage holds. Run the selected pair unchanged or report a typed failure. For approved Lesson Review, send only the review goal, type and measured size as task context.

Generic included-plan reasoning retains its configured route. Lesson Review opts in with `lessonReview: true`. Lesson Fix accepts the remaining approved harness/model pairs after Core's receipt checks and returns the standard route outcome without launching an agent.

Send available observational model, price and benchmark evidence for excluded harnesses and models, with the reason each is ineligible.

A candidate whose allowance probe fails stays excluded. A fresh typed choice is permitted within the same route only before any worker launch and under the original billing constraints. Operator billing denials remain terminal.

### REQ-TEST-ALERT-ISOLATION (R54)
Synthetic coordinator and hardening tests must record alert events in an isolated sink and never deliver them to operator channels. The sink must remain effective when fixtures change the Total Recall executable. A separate fake-CLI test must prove that, without the sink, the production notifier still forwards title, severity, and event identity to the configured alerts command.

Apply fixture-level recording notifiers to every selected synthetic test path that can alert, including escalation, review-change, MCP, and cancellation fixtures. Production routing stays unchanged outside the explicit sink and notifier injection seams.
### R54 — Isolate synthetic test notifications

All synthetic coordinator, cascade, routing, review, MCP and dispatch-admission fixtures must record notifications locally. In test mode, an absent sink is a hard delivery block at the outbound notifier boundary, including spawned MCP processes. Preserve normal production alert routing when test mode is absent and prove it using a disposable CLI sink.

### No-charge local capacity and tool use — 2026-12-04

An installed local model is a candidate only for workloads its adapter can execute safely. Do not admit plain-text Ollama for a task requiring repository tools, plugin operations, host verification or cleanup. Do not infer remote workspace paths; remote execution requires a verified explicit mapping. Metered provider admission and included usage rules remain unchanged.

### Orchestration recovery ownership

An accepted orchestration owns recovery through verified completion. A failed planning attempt keeps the job recoverable. Provider session limits retain reset evidence. Quota holds preserve completed steps and resume under the original job identity. A write that cannot be resumed safely requires recorded evidence and an explicit operator decision. Keep active orchestration steps running without a default wall-clock deadline. Honor a deadline the operator supplies and report stalls through the existing watchdog.

### Included usage holds — December 4, 2026

- A quota result on one included harness moves the work to another admitted included harness. A job is held only when no included harness has allowance.
- A harness at a reported quota wall still counts as the future independent verifier, so the other family can do the work now. The finished branch waits for review and lands after the reset.
- A hold keeps the original job ID, reports `held: true` with its reset time, raises no failure alert and resumes through the existing `usage-drain` placement.
- Every eligible held job starts after its reset; only jobs in the same workspace wait for one another.
- No job moves from a subscription to metered or paid use.

## Contention under load — December 4, 2026

- R-LOAD-1: a busy state guard never loses a Metaharness record. Every plugin store write retries a guard timeout for a bounded time before it fails.
- R-LOAD-2: a busy store during admission is reported as `admission-unavailable`, never as `auth`.
- R-LOAD-3: background git reads in the operator's checkout take no optional lock.
- R-LOAD-4: the deferred reviewer path has its own test.
- Out of scope, recorded for its owner: the 60 second context limit in host preflight, and admission of new orchestrations by machine load.

## Managed Decision Auth recovery requirements

Keep the configured Decision target and credential order. Report fixed pre-provider diagnostics on the native parent receipt. Project Manager reports the durable original parent state after a queued attempt.

Rearm only the 74 exact IDs selected from the first 76 incident rows in the saved snapshot. Preserve their IDs, replay checkpoints, controls and completed work. Preserve both recorded cancellations and require a fresh preview and installed provider/planner evidence before releasing any capacity-safe batch. Verify every original ID after the operation.

The Jobs HTTP live-stream fixture must preserve real host authentication, auth scopes, event order and cursor assertions, controls, cancellation and terminal replay. Bound each operation and let the live subscription span the intervening control operations.

Focused verification covers the authenticated stream assertions and original-ID recovery in isolated state. The production acceptance still requires the installed planner receipt, batch receipts and final original-ID readback. [Recovery handoff](evidence/decision-auth-recovery-handoff-2026-12-04.md)

## R55 native Claude retry and historical outcomes

- Carry a typed native rate-limit failure and canonical reset into the original job's quota path. A recovered retry clears transient failure evidence. Successful assistant text never creates quota evidence.
- Reselect an admitted independent reviewer after automatic reviewer quota, preserve the reviewed snapshot and original retry identity, and keep explicit reviewer selection binding. Preserve completed work while review is held.
- Preserve planner launch evidence and cumulative measured caps across failover and durable replay. Stop capped retries when the remaining allowance cannot be proved.
- Verify the exact installed release and continuity on the Mac mini and Cloud. Reconcile both historical Cloud quota jobs, both Lesson Fix requests, and the VibeBrain Remote continuation against saved state and terminal successor evidence.

## R55 gate and recovery acceptance

- Execute every configured gate on the finalized clean Mac mini revision. Bound Node file concurrency while retaining the complete test glob and all assertions. Resolve the installed Decision client for the boundary case so it executes.
- Use the Decision Auth owner's exact SSE patch. Give stream opening, terminal readback, and worker waits separate deadlines and tie the stream to test cleanup. Verify status, activity, authorizations, cancellation, and replay through the existing HTTP entry point.
- Preserve native quota evidence and the exact pending candidate when reviewer eligibility changes. Keep the independent verdict requirement and preserve the durable review hold through capacity refusals without counting those refusals as completed reviews.
- Verify one coordinated release on the Mac mini and Cloud using the exact landed and running source identities. Require observed scheduler execution and a terminal owner-linked receipt per original job.

## Included usage replay and capacity recovery requirements (R57; audit A-146)

### R57 — Retry safe work on current admitted capacity, retain limits, and expose unresolved blockers

- A quota-held job remains attached to its original queue/orchestration ID and is reconsidered when any policy-approved included route can safely continue. A stored provider reset is evidence for its matching quota scope, not a global ban on retry. `usage-drain` and `usage-retry` must recheck current admission through the owning workflow before launch.
- Replays preserve completed subtasks and successful goal checks, resume only saved continuations, and review or land a completed branch without rerunning its worker. Explicitly cancelled and completed jobs, legacy internal reasoning without a replay request, and uncertain writes remain non-replayable until a person verifies/resubmits them.
- Provider quota evidence is scoped to its provider, model and limit window/bucket. Fresh admission may supersede an expired or same-scope stale wall only. Evidence from a different model or bucket must not clear a still-valid provider wall. Transport/frame/output caps, transport failures, shared-capacity circuit-breaker holds, authentication and billing-policy refusals remain distinct failure classes; only true provider quota creates a provider reset wall.
- An orchestration containing safely recoverable quota holds reports `held`/waiting, retains its durable checkpoint and original thread identity, and exposes a useful retry time derived from the earliest relevant blocker. A capacity hold with no provider reset does not invent one. A hold is not recorded as a failed thread or sent as a failure alert.
- Caller-provided token, turn and dollar limits remain attached to retries and saved-session continuations. A capped replay can launch only when measured cumulative usage proves the remaining allowance. When cumulative usage is incomplete or cannot be attributed, the workflow retains its record with a concrete verification hold and starts no unbounded attempt.
- A provider interruption must leave a durable replay record, or return a concrete verification/storage blocker that points to the original attempt. Queue write failures must never be swallowed as ordinary quota results. An already-created orchestration record remains recoverable if finalization fails.
- The original eight holds reported at 08:10 UTC and the additional hold observed in the live queue are verified through their original IDs; tests use fixtures and do not replay those production records. The completed Codex transport correction at `a00f3ac` remains distinct from provider quota repair.

The shared release must include the saved scheduler owner's live-admission patch. A stored provider reset must not defer a job whose original operation can run on a currently admitted route. Keep the included-only admission check, atomic claim, saved candidate and session, and terminal protections.

The release must retain Decision Auth preview and rearm alongside exact-ID native quota recovery and successor lookup. Every armed Decision Auth retry must still validate its saved fingerprint and checkpoint.

The authenticated maintenance route must mount at server startup. A valid request must check current Mesh identity and peer admission before it claims or runs maintenance. Unavailable Mesh status returns HTTP 503.

### Fleet discovery and sandbox placement

Fleet status and peer admission must use live Mesh evidence on the first command. Route explicitly read-only jobs to eligible mapped peers. Keep development, builds, tests and quality gates on the Mini. Preserve the actual execution target in the result. Offer Cloudroom as a separate sandbox target, with explicit workspace, contained capabilities, acknowledged completion and cleanup.

### MH-STASH-01 acceptance

Protect the checkout and its dependency source while managed setup or execution owns either path. Verify that System Monitor can read the ownership and respects it at cleanup time. Retain automatic job-branch sweeping and require the existing review, test and authorization checks for landing. Keep a repeated refusal from extending an old quota wall. Verify that any early recheck preserves the original job and its usage limits. Account for all 19 stash paths before retiring the saved copy.

Recheck settled original jobs through current admission. Preserve completed stages, planner caps and Decision Auth replay validation. Keep stale provider observations visible as unverified until a fresh check or execution establishes current capacity.

## Live job admission — 2026-12-04

Metaharness must gate each executing orchestration, route, coordination, dispatch and queue retry with the same configurable normalized-load and managed-job limits on each node. System Monitor supplies the live metrics, physical saturation and admission verdict in process. A hold preserves replay data, an ID and a reason, and reports the same ID to the operator. Recovery admits a held job once. Previously queued jobs and active work survive the transition. Active execution uses existing stall detection and explicit operator budgets.


## Capacity verification follow-up — 2026-12-04

Executing remote work must register its durable node and ID before waiting, preserve destination admission and stall detection, and keep explicit execution limits. Transport disruption must expose a recovery reference. Project Manager must execute scoped focused checks sequentially. Verify and show the hold reason and unchanged public ID in the operator's interactive Chat.


## Capacity-held prompt verification — 2026-12-04

The interactive prompt must show the hold reason and keep the original public ID through running and completion. A scheduled slot must start the persisted request after host capacity recovers without a direct drain command.

## Lesson Review usage-limit failover — 2026-12-04

A Lesson Review that hits a harness quota or 5-hour limit must fail over immediately to the next approved exact harness and model that has included usage, in the operator's configured order. It defers to the earliest reset only when no approved pair remains ready. Circuit-breaker deferrals and the operator's approval rules do not change. The review then runs to completion and returns its output.
## Decision availability and original parent recovery (2026-12-04)

Try the configured approved Decision profile targets in order. Accept only an exact pair admitted from the current destination inventory. A temporary selection failure before any new work preserves the original parent for automatic recovery. Keep jobs with uncertain prior effects, invalid selections or an unproven explicit limit under review.
## Automated placement and closeout (2026-12-04)

An early detached retry failure must leave an exact terminal receipt, and one failed launch must leave the remaining eligible jobs runnable.

Show each Cloudroom harness's exact subscription admission verdict through Metaharness capacity status. Continue through every eligible included plan after a confirmed quota refusal.

An automatic read-only job should use suitable registered checkouts across the mesh without the caller supplying peer paths. Only the exact project identity may be used for discovery. When suitable mesh capacity is unavailable, a dedicated Cloudroom analysis workspace may take the brief.

Consider current destination load and verified model availability for eligible work. Route to the next safe destination when an admission attempt is refused, including the configured Cloudroom workspace. Continue publication and cleanup for the exact reviewed job branch through the existing scheduler. Persist the outcome of each step.

## Whole-host admission — 2026-12-04

Metaharness manages all heavy work on a node so the host never saturates. Code Quality gates register with Metaharness admission for their whole run and count as managed jobs. Isolated orchestrations retry in parallel across one workspace; in-place jobs keep one retry per workspace. The queue drains by priority: Lesson Review and `--priority high` first, normal next, `--priority background` (Project Manager bulk work) last, oldest attempt first within a priority.

## Operator alert response — 2026-12-04

Operator alert responses are priority 1 (Greg, 2026-12-04, saved as the global rule `alerts-front-of-metaharness-queue`). They drain ahead of all other queued work, an operator can raise a waiting job's priority, and read-only responses in one workspace do not wait on each other (AH-05, AH-07).

Metaharness never runs held work on a saturated host when another node can take it. A held read-only dispatch goes to the least-loaded mesh node whose live capacity admits it, then to Cloudroom when no mesh node can. The job keeps its original ID and terminal receipt, and the origin mirrors the destination's events (AH-08). Work with write permission still runs only on its owning checkout.

The recurring load on each node is reduced at the owner of each scheduled task, so capacity holds are rare and clear automatically (AH-10). Pre-existing test and release-propagation failures are fixed at their source (AH-11, AH-12). Every change is pushed and released in the same pass (global rule `always-push-and-release-never-local-commits`).

## Documentation cache coverage — 2026-12-04

The documentation cache holds every official page that the vendor's catalog lists and every official page that a cached Markdown page links to under the same documentation prefix. A harness question answered from the cache must not fall through to the web because the vendor's catalog left a linked page out (AH-14).

## Mission priority and offload destinations — 2026-12-04

Work that Greg names mission-critical drains first, ahead of operator alerts (`--priority mission`). Not every Chat job is mission work. Operator alert responses drain next (`critical`), then Lesson Review and `high`, then normal, then `background` (AH-16).

A held read-only dispatch keeps its result contract and model role on the destination. Work from a workspace with no registered project runs from the destination's global brain workspace. A destination that refuses the job passes it to the next admitted node (AH-08).

Offload destinations include the hosted Cloudroom account and Greg's Claude and Codex cloud runs, each admitted only on included subscription usage (AH-15).
## Lesson Review recovery — AH-17

An internal Lesson follow-up still waiting six hours after submission expires. The job history identifies expiry as the reason. Active attempts may finish. Other queue work follows its existing lifetime policy.

Managed jobs proceed with automatic tool approval. Legacy queued settings cannot introduce an interactive approval or delegate it to a model. Tool hooks and the worker submission guard still apply.

An unconfigured installation has no automatic routing selections. The operator arranges exact model pairs in each plugin routing profile. Metaharness can only choose an admitted pair from that profile. Account identity stays in Auth. The Lesson queue age is editable in plugin configuration.

Unattended Lesson follow-ups must receive their project instructions, find Total Recall in their execution environment, and be able to check and refresh preflight and use the approved discovery commands. Preserve applicable hook and operator authorization for other operations. Continue an unfinished Lesson goal on the original job, retry a transient Decision refusal that prevented launch, and check retained attempts before repeating work after a missing result. Keep verified completed stages and distinguish verified terminal failure from a hold. Recover recorded jobs without deleting the prior attempts.

## Mesh admission for standard orchestration

When local admission refuses a portable orchestration before launch, offer it to the least-loaded eligible peer. Keep explicit node affinity and the existing job ID. Require an exact enabled project registration and matching source revision. Continue after a confirmed prelaunch refusal and preserve the peer receipt when ownership is uncertain. Hold locally when the fleet cannot take the work.

## Provision missing mesh checkouts from Git

When a peer lacks the checkout for a portable orchestration, provision an isolated copy from the source checkout’s Git origin at the exact requested commit. Keep explicit node affinity, disabled destinations, admission checks and recovery evidence.

## Orchestration reliability, December 6, 2026

A portable orchestration may use a peer only when the origin still matches its clean committed input. A temporary read failure after peer admission should recover automatically under the exact destination job ID. Persistent disconnection exposes the owning node and receipt for recovery. Status and job listings retain the action in project-prefixed task titles.

Scheduled documentation maintenance must keep serving verified last-good pages when a provider fails. If the documented Grok Build Markdown export fits the existing response limit, cache it under the listed page URL. OpenClaw HTML and Markdown representations of the same page consume one catalog slot.

The OpenHands inventory and maintenance probe must read a native version within the version check budget. A metadata read must avoid LiteLLM catalog refreshes and leave normal OpenHands task execution settings separate.

## Project Manager job titles

Show a descriptive thread or assignment title for Project Manager jobs in active, queued, recent and detail views. Preserve lookup by the original tracking key, including for jobs already in progress.

## Peer and model-admission recovery

An admitted peer must be able to run a read-only job when the other peer cannot take it. Record the placement and terminal receipt. A saved orchestration blocked before its first subtask starts must be able to recheck eligible exact models under the original parent ID and saved plan. Retain the job's independent verifier, workspace, and billing requirements.

## December 11 manual reconciliation

Release 0.5.68 must preserve retained work and original plan identity, fail closed on uncertain route ownership and worktree removal, and require explicit approval for same-family review. Manual-only mode must reject automatic retries and mesh placement before claiming work. Preserve all old branch and stash objects in independently verified archives; do not silently enable paid fallback or dormant automation.


### December 12 native producer ownership migration

Core Lesson Fix and CLI Curator preserve the exact selected subscription model, existing deterministic job key and durable hold owner using the one-use native selection API. Google Accounts passes its bounded one-turn structured schema to the native research owner. Publisher uses an exact local model and named private scratch files, copied into containment only after validation. Code Quality reads the canonical reserved case, isolates the repair and retains its exact commit for the original independent gate; no automatic publication. No caller-declared authorization flag is accepted. Paid fallback, installed fleet proof and synchronized deployment remain separate acceptance gates.

## Peer admission status help

`peer-admission-status` must show usage for either help flag and continue returning the existing protocol JSON for a status request.

## December 13 UTC — 0.5.72 release closeout reconciliation

Acceptance distinguishes source gates, packaged bytes, publication, installation and authorized runtime behavior. The clean 0.5.72 gate and the System Monitor 1.8.8 prerequisite gate have passed. MH-INTAKE-01 still requires a supported owner-bound Operator Alerts contract without direct-dispatch bypass, duplicate launch or disclosure of private alert content. MH-OPS-01 requires verified compatible installed versions and digests per intended node, with existing linked checkout changes preserved. No checklist closure or activation follows solely from a green gate.

## December 13 UTC — bounded alert reservation identity

Preserve the decision-reply response mode, eight-turn ceiling and bounded 96,000-token cap in the owner descriptor and immutable binding. Reject inconsistent incident mode, malformed or unexpected token limits, and invalid reservation fields before persistence. Existing v1 evidence must not be treated as v2 evidence or overwritten automatically.

## December 13 UTC — exact alert request verification

Validate an exact local candidate request against verified owner evidence before any later intake or worker handoff. Reject changed task, agent, model, workspace, limits, permissions, result schema, or unexpected options. Return only sanitized observation evidence and preserve the manual hold.

## December 13 UTC — atomic alert intake claim

Compare the complete local request and persist the one-time intake claim using the same verified owner snapshot. Concurrent identical claims must have exactly one first claimant; subsequent calls return observation-only evidence. Changed requests, existing unclaimed jobs, corrupt evidence, storage failure and manual hold must refuse. An intake claim alone must never authorize execution.

## December 13 UTC — detached alert claim consumption

A local alert worker must verify the exact inherited payload and current owner against the stored claim before capacity admission. Consume the claim once with compare-and-swap; deny stale, changed, missing or already consumed claims. Preserve manual hold, included-plan-only billing and the exact model. No automatic offload, queue replay or publication through this initial local contract.

## December 13 UTC — native local alert submission migration

Replace the retired local submission with the native jobs-service owner API. Pass only the exact incident/attempt/harness identity; resolve task and controls from the owner record. Require an exact selected model, reject remote owners until destination verification exists, match the job receipt to the claim fingerprint, and hold uncertain launches for review. Preserve manual-only mode, local included usage and retained write review.


## December 17 UTC — MH-DSH-01: DSH-first routing acceptance

- Prefer admitted DSH for default, repair and planning; select exact allowed models through AI Models and Auth, never hardcode model IDs or account balances. AGY, Claude and Codex excluded while quota/subscription policy prevents use. Other harnesses are not automatically admitted by this change.
- Allow authorized configuration/status changes while held through an owner-controlled non-executing path; separate policy edits from activation. The hold must still deny every launch including queue retry, detached and peer paths.
- Require fresh OpenRouter balance, model availability, explicit cost limits and atomic reservation before live admission. Missing evidence fails closed. Preserve independent review policy; same-family review requires explicit per-job authorization and deterministic gates are not equivalent to independent model review.
- Reconcile exact policy and version across mesh nodes, verify no queued job auto-replays, and require explicit operator approval before activation.

## P5 · Bounded execution · 19 December 2026
One token allowance spans planning, workers, retries and reviews. Refuse further launches when reported usage is missing or exhausted. Never weaken the submission hold or re-enable dispatch.

## Shared live work across harnesses — 2026-12-21

Submit a task from any directory without a target repository. An available agent discovers the relevant projects after launch. All harnesses work on the same live files, coordinate by messages and file claims, and preserve other edits. This supersedes Mini-only write placement and isolated worktrees or sandboxes. Mini saturation alone must never hold a job.
