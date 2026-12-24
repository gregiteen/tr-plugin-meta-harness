## Pre-reactivation pilot readiness — December 18, 2026

Not open to general agent submission yet. Evidence reviewed: skill `skills/meta-harness/SKILL.md` v0.5.81 is loaded but the five project docs carried no pilot gate, and the skill still states old breaker defaults (15M tokens/hr, 5-minute alerts check) and a five-minute drain while live configuration is 1.5M/hr, `retryMaxAttempts` 5, `retryMaxQuotaHolds` 3 and `usage-drain` on `*/30`. Live config after activation: DSH-only routing all seven profiles, `manualOrchestrationOnly:false`, `maxManagedJobs:2`, `agy`/`claude`/`codex` disabled; Mac mini capacity admits, queue 0/0, active sessions 0; cloud node remains inactive and reports v0.5.79 vs Mac mini v0.5.81; two alerts (agy quota wall, metered at 100%) are suppressed. Prior audits stand: no failover for single DSH/OpenRouter route, capacity holds count toward quota holds, Mac mini daemon not loaded in launchd, `fleet-observe`/`reconcile` unplaced, MacBook unreachable. Recommendations and the pilot sequence are recorded in this project's PRD (`R-PILOT-01`–`04`), ARCHITECTURE and DEVELOPMENT_PLAN; they supersede the bare observation and are the gate for opening.

## MH-HOLD-01 — Shared submission hold (2026-12-17 UTC)

The canonical shared activation record on the Mac mini reports runtime_enabled: false and manualOrchestrationOnly: true. Generic project activation previously allowed a repository override; the manual mode flag did not deny an explicit manual request. A negative regression returned no submission-held reason before the fix. The owner now reads the canonical global brain activation record for every submission, independent of project/staged-runtime location and supplied configuration. Missing or malformed policy denies launch. Recheck at dispatch immediately before execution, detached parent/child admission, peer issuance/verification and queue creation/recovery apply. Fixture tests verify old peer permits denied, no added queue records, and existing cancellation remains possible. Final focused eight-suite run passed 70/70 (exit 0, 23.11 seconds), including recovery and drain-order suites. The first six-suite run passed 50/51; correcting the authority path to the canonical global brain fixed staged-runtime admission and the next six-suite run passed 52/52. MacBook and cloud shared-off requests timed out; no fleet enforcement or Auth-only reopening claim. No real Metaharness jobs launched.

## Token burn emergency & execution governance audit — December 14, 2026 (21:05 UTC)

**Incident:** On 2026-12-14 (20:34–21:05 UTC), emergency stop was triggered after weekly Codex subscription allowance reached **72% used** (43% of 5h window, 5 days left until 2026-12-19 reset) and Agy (Gemini Models) reached **89% used**, with **83 Metaharness jobs and 3.75M uncached+output tokens burned in a single hour** (64 jobs / 3,211,495 tokens on `macmini.mesh.ultrachat.app`; 19 jobs / 536,526 tokens on `cloud.mesh.ultrachat.app`). All daemons (`macmini`, `cloud`, `gregs-macbook-pro`), Project Manager background reconciliation (`total-recall project-manager stop`), active sessions, and all 32 waiting queue jobs (28 Mac mini + 4 Cloud) were stopped/cancelled.

| Finding | Current evidence | Remaining work |
| --- | --- | --- |
| A-DEC14-04 — Unbounded `usage-queue` duplicates & multi-repo batching | `usage-queue.mjs` performs zero deduplication on enqueue. `moogie_crm` had 3 identical `HANDOFF.md` jobs (violating existing rule `no-work-on-moogie-crm`), `festech.live` had 2, `portfolio-site` had 2 on Cloud + 1 running on Mac mini, and 3 stale `MH-HARNESS-05` batch jobs (4–5 plugins per job) remained queued even though all 13 `tr-plugin-*` repos were already built on `main`. Open chat tabs also continued submitting duplicate jobs even after daemons stopped. | Add `(workspace, normalizedTask)` deduplication on enqueue in `src/usage-queue.mjs`; enforce single-repo / single-objective scope rules in Total Recall and Metaharness; enforce blocked-workspace rejection (`moogie_crm`) in code. |
| A-DEC14-05 — Circuit breaker thresholds far too high & quota alerts suppressed | `DEFAULT_BREAKER_LIMITS` in `src/alerts.mjs` (`maxHourlyTokenBurn: 15_000_000`, `maxDispatchesPer15m: 40`, `maxInternalRunsPer15m: 15`) reported `tripped: false` despite 83 jobs and 3.75M tokens in 1 hour. Cloud's `agy (Gemini Models) is at 89%` alert returned `delivered: false` (`status: suppressed`). | Lower defaults in `src/alerts.mjs` (`maxHourlyTokenBurn: 1_500_000`, `maxDispatchesPer15m: 8`, `maxInternalRunsPer15m: 5`); do NOT enforce a 60% weekly hard-stop (per Greg's directive: `maxWeeklyUsagePercent: null`); never suppress `>=80%` quota alerts. |
| A-DEC14-06 — Cloud node blind to fleet quotas & stale subscription bindings | `quota --node cloud.mesh.ultrachat.app` reported `codex: { weeklyUsedPercent: null, quotaSource: "none", status: "ready" }` while Mac mini measured 72% weekly usage. Stale `claudePlan`/`claudeToken` remained bound even though Claude was cancelled weeks ago; `agy` slow startup (`63s–91s`) was misclassified as `needs_auth`. | Clear stale `claudePlan`/`claudeToken`; add `meta-harness harness enable\|disable\|list` (default: `agy` ON/primary, `codex` OFF, `claude` OFF); query OpenRouter + `agy`/`codex` balances live automatically; never classify `agy` startup timeout as `needs_auth`; broadcast Mac mini quota snapshot across Mesh. |
| A-DEC14-07 — Landing gate rejection discards completed worker runs instead of repairing | `mxnobap0-7c5c2824` ran 2,087s (35 min) on `total-recall`, passed `check:dist` and `check:package` in its worker worktree, then failed `memory-package` + `dist-freshness` in the fresh `/tmp/meta-harness-landing-*` cherry-pick worktree (missing untracked build outputs) and returned `failureKind: "gate", recoverable: false, strategy: "escalate"` instead of repairing or running the repo build in landing. | Repair landing gate handling in `src/closeout.mjs` / `src/orchestrator.mjs` so repairable gate failures (like stale/missing `dist`) trigger bounded worker/build repair instead of discarding a 35-minute run. |
| A-DEC14-08 — `cancel` leaves stuck jobs alive past 60s SIGTERM timeout | `total-recall meta-harness cancel mxnpoyx0-f0b7aa3e` timed out after 60s (`exit 1`) while PID `77453` stayed alive and had to be force-killed with `SIGKILL`, leaving lingering worktree `/private/var/folders/.../meta-harness-jczKJg`. | Escalate `SIGTERM` → `SIGKILL` on the job's process group after a bounded grace period (10s) in `src/control.mjs` / `src/termination.mjs` and clean up abandoned worktrees safely without losing commits. |
| A-DEC14-09 — Over-strict "everything through Metaharness" rules & unenforced Project Manager intake | `[chat-coordinator-steers-metaharness-until-done]` and `[metaharness-chooses-harness-and-model]` forced even 1-line fixes (`verify-harness-install.mjs:231`, removing `--remove-dead`, 0-byte `HANDOFF.md`) through full worktree + planner + worker + gate + reviewer pipelines (5x–20x token multiplier). Meanwhile, raw `orchestrate` calls bypassed `total-recall project-manager` and skipped `PROJECT_TRACKER.md` + Action Log updates. | Replace blanket rules with a tiered direct-vs-Metaharness policy (direct for small/in-context/single-file/landing tasks; Metaharness only for genuinely isolated/heavy single-repo work) and require Project Manager tracker + Action Log updates for all non-trivial changes. |
| A-DEC14-10 — Lingering worktrees & unmerged `meta-harness/*` branches | No commits were lost, but 2 lingering temp worktrees (`total-recall`, `portfolio-site` — 1.65 GB) and ~220 unmerged `meta-harness/*` branches across the fleet (`29` in `total-recall`, `2` in `portfolio-site` incl. `5cc2078b`, `4` in `gro-crm`, `1` in `tr-plugin-vibebrain-remote`, etc.) remain unmerged/unpruned. | Audited via `worktree-sweep` (0 lost commits, 0 duplicate checkouts); `5cc2078b` landed. Add automatic merged/superseded branch pruning, failed-branch retention caps, and a 5 GB worktree size alert (`MH-OPT-06`). |
| A-DEC14-11 — 1-of-3 harness collapse (`claude` & `agy` `needs_auth`) | Live `meta-harness quota --json` (22:53 UTC) shows `claude: needs_auth` (org disabled subscription access for Claude Code), `agy: needs_auth` (login required), leaving only `codex` (73% weekly, 44% 5h) in the included pool. `quota` itself took 26s probing 6 nodes and 14 blocked/uninstalled harnesses. | Gate daemon/PM resume on restoring ≥2 healthy harnesses; cache quota telemetry for 60s and skip `blocked`/`not_installed` harnesses unless `--all` (`MH-OPT-01`, `MH-OPT-04`). |
| A-DEC14-12 — Universal context capsule bloat (4,089 tokens identical across all actions) & stale policy entries | `total-recall rules audit --json` shows 209 rules, **43 stale** and **29 orphan** policy entries, and **47 active rules (4,089 tokens)** emitted identically on every action (`(none)`, `read`, `edit`, `test`, `build`, `publish`, `deploy`, etc.) because nearly all are `context:universal`. Combined with task evidence, every `tr-preflight` injects ~7,000 tokens (~30 KB) per session/worker. | Prune stale/orphan entries, action-scope universal rules to `<1,800` tokens for `read,edit,test`, and decouple operator `remember` rule activation from the included-plan LLM breaker (`MH-OPT-03`). |
| A-DEC14-13 — Preflight 19s latency, `CALLER_WINDOW_MS` 15s race & one-shot `fs.watch` | `total-recall/src/core/vault-cache.mjs` unconditionally starts recursive `fs.watch` on global + project vaults on every one-shot CLI call. `tr-preflight --ack` takes ~19s, exceeding `CALLER_WINDOW_MS = 15s` in `preflight-receipt.mjs`, causing caller notes to expire mid-flight; `DEFAULT_MAX_AGE_MS = 30m` forces redundant 7k-token re-acks. | Guard `fs.watch` behind `TR_LONG_LIVED=1`, bump `CALLER_WINDOW_MS` to `60s`, and extend `DEFAULT_MAX_AGE_MS` to `2h` (invalidating early on `rules_hash` / compaction / new task) (`MH-OPT-04`). |
| A-DEC14-14 — Hook gate false-positives, `env -C` caller mismatch & plugin runner `-C` timeout mismatch | `total-recall/src/core/preflight-gate.mjs` falsely denies sanctioned `total-recall git -C <repo> -c grep.fallbackToNoIndex=false grep ...` and quoted remote `total-recall mesh exec <node> "... | grep ..."`; `callerArguments()` slices `env -C <dir> total-recall context` from index 0 instead of skipping `env -C <dir>`, so `takeCaller()` never matches `env -C` acknowledgements; Rule 7 skill gate locks out unrelated `write_file`/`edit_file` calls. Plugin runner matches `argv[0]` only, so `total-recall git -C festech.live push` falls back to 30s timeout instead of `push`'s `600000ms`; `tr-plugin-deploy` timed out at `600000ms` during `portfolio-site` tests. | Fix `preflight-gate.mjs` `-C` git-grep, quoted `mesh exec`, `env -C` `callerArguments()` offset, and Rule 7 scoping; fix plugin runner subcommand timeout matching past leading flags, and bump deploy release timeout to `1200000ms` (`MH-OPT-05`). |
| A-DEC14-15 — No code-level 1-repo sizing guard, active/recent dedup, or `usage-retry` cap | `usage-queue.mjs` now coalesces held jobs, but `orchestrate` does not reject multi-repo batch briefs in code, does not deduplicate against running or recently completed (30m) jobs, and does not cap `usage-retry` attempts or fail fast before spawning when all eligible harnesses are `needs_auth`/over-cap. | Add code-level 1-repo guard (`--cross-repo` opt-in), active + 30m-recent dedup, max-2 retry cap, and zero-burn pre-spawn admission check (`MH-OPT-02`). |

## Per-harness plugin & integration audit — December 14, 2026

**Baseline:** `5bf5326` (`main`, 0.5.73). Only one `tr-plugin-meta-harness` checkout exists; stale remote branch `origin/codex/orchestrator-improvement-intake` (`a7d7f81d`, Dec 6, 84 commits behind `main`) was inspected and deleted. Uncommitted `src/pool.mjs` scopes version probing to policy-admissible harnesses so spawning all 15 CLIs does not starve `agy --version`.

| Finding | Current evidence | Remaining work |
| --- | --- | --- |
| A-DEC14-01 — Antigravity (`agy`) hook adapter failed open on `deny` and forced blocking dialogs on `update_focus`/`update_steps` | `src/gate-adapters/agy.mjs` exited `2` with an unknown `fix` key on `deny`; per `agy-customizations/docs/hooks.md`, user/workspace `PreToolUse` hooks fail open on non-zero exit codes and fail strict protojson on unknown keys. `parse()` also omitted `update_focus`/`update_steps`, classifying them as `other` (`readOnly: false`) and emitting `{"decision":"ask"}`. | Fixed in `src/gate-adapters/agy.mjs` (`exitCode: 0`, strict protojson `{decision, reason}`, `ui`/`meta`/`read`/`agent`/`mcp` tool classes) and verified live. Move into dedicated `tr-plugin-agy` plugin with `PreInvocation`/`PostToolUse` hooks and preferences/workflows. |
| A-DEC14-02 — Harness definitions are split across 3–4 locations | Every harness is duplicated across `total-recall/src/cli/connect.mjs`, `tr-plugin-meta-harness/src/worker.mjs`, `tr-plugin-meta-harness/src/gate-adapters/<id>.mjs`, and (for `dsh`, `hermes`, `openclaw`) their own `tr-plugin-*` repos. Users cannot save per-harness preferences or reusable workflows inside each harness's plugin. | Define a single Harness Plugin Contract (`manifest.harness.provider`), add dynamic plugin discovery in Metaharness and Total Recall, migrate `dsh`/`hermes`/`openclaw` into their own plugins, and build dedicated `tr-plugin-<harness>` plugins for every supported harness. |
| A-DEC14-03 — `maintenance.test.mjs` schedule drift after FinOps commit `01f68ac` | `test/maintenance.test.mjs:41` asserted `'*/5 * * * *'` while `plugin.json` throttled `usage-drain` to `'*/30 * * * *'`. | Fixed `test/maintenance.test.mjs:41` to match `'*/30 * * * *'`. |

## Current-state audit — December 12, 2026

**Audit status: Complete for source, project documents and read-only installation checks.** The baseline is clean owner commit `698c1bb837ca3504abcd052b5ac6e767bfa9c567` (0.5.69), also observed on `origin/main`. The five project documents contain milestone claims from several older releases. Apply those claims to the dated revision and host they describe. The local OpenWiki result was 203 commits behind its generation marker, so current source and test contracts govern this review.

| Finding | Current evidence | Remaining work |
| --- | --- | --- |
| A-DEC12-01 — Release and fleet differ | The npm registry returns 0.5.69. The generic release verifier found zero dependency-based consumers. Direct plugin reads show the Mac mini linked to 0.5.69, and both the MacBook and cloud Git installs at 0.5.63 with the same digest. A read-only `active-sessions` call succeeded on the MacBook with zero active sessions. The Mini and cloud refused it because Metaharness is inactive. Project Manager shows the Unification project on hold for automated dispatch, zero tracked runs in progress and cancelled parent `mx8mt7ud-a82b169d`. | Restore the exact-source gate, then verify each authorized Git-managed installation, activation setting and routing policy by node. The project hold and runtime activation are separate controls. |
| A-DEC12-02 — Submission provenance has gaps | [The CLI guard](../../../../cli.mjs) refuses its unmarked direct submission commands and retired operator override. [The submission module](../../../../src/submission-guard.mjs) still accepts caller-supplied cross-process claims, uses a process-wide active-run count as a fallback to async-local ownership and permits one named migration exception. [The authenticated Jobs service](../../../../src/jobs-service.mjs) keeps direct create and orchestration-placement paths. The create path checks manual mode, the worker marker and included-use restrictions before calling its launcher. | Inventory external callers and trusted peers. Bind admission to authenticated orchestrator-owned work at each boundary and verify that rejection occurs before queue, process or provider side effects. Treat the existing API contract and producer exception as migration dependencies. |
| A-DEC12-03 — Recovery primitives exist; owner follow-through is open | [The queue](../../../../src/usage-queue.mjs) preserves replay checkpoints and models terminal cases, retry eligibility and retained work. [Orchestration](../../../../src/orchestrator.mjs) and [closeout](../../../../src/closeout.mjs) distinguish repairable review/release holds, uncertain continuations and terminal failures. Fixtures cover review-only recovery, quota handoff and exact-candidate closeout. Operator alerts and durable job receipts exist. | Verify the submitting client can reliably observe each hold and terminal result under the same parent ID. Establish which gate failures can be repaired and which require an owner decision. Reconcile original IDs read-only before any action on retained work. |
| A-DEC12-04 — Disposable planning shipped in source; native context is still combined | [The planner](../../../../src/orchestrator.mjs) uses the original goal for context lookup and asks for an ephemeral Codex thread. [The driver](../../../../src/session/codex.mjs) requires native confirmation before starting a turn. [Worker bootstrap](../../../../src/worker.mjs) validates the evidence boundary and quotes retrieved excerpts, then [the session runner](../../../../src/session/run.mjs) sends the combined brief as one user turn. Checkout preflight receipts and native instruction delivery acknowledgments are separate evidence. | Prove native delivery and deduplication with installed transport, revisioned instructions, a concise user assignment and clearly untrusted retrieved evidence. Preserve full required material on unsupported or unconfirmed paths. |
| A-DEC12-05 — Receipt pruning and native retention address different stores | [Managed Codex storage](../../../../src/session/codex.mjs) separates persistent worker history. [The maintenance path](../../../../src/maintenance.mjs) calls [`pruneJobs`](../../../../src/jobs.mjs) for dated Metaharness job files. That pruning checks age and live PIDs and does not join queue, branch or native session ownership. The December 11 disk figures below are the historical baseline. | Define receipt protection first. Build a read-only ownership inventory with blocked reasons before any archival or compaction. Verify the supported native lifecycle and restore procedure on disposable data. |
| A-DEC12-06 — Successful-parent attribution can overstate harness readiness | [`verifiedHarnesses`](../../../../src/worker.mjs) collects harness names from the entire log and marks them verified when the parent reports success. A failed or refused attempt can therefore inherit another harness's success. The projection also requires an orchestration-shaped successful row. | Attribute verification to a successful terminal attempt with a matching harness/session identity. Cover direct successes, failover and planning-only or legacy logs whose evidence is insufficient. Recheck adoption and status consumers. |
| A-DEC12-07 — Backlog contains dated tasks and mixed evidence | Source already has task-based queue titles, receipt/PID start-time checks, worktree registration checks, remote observation recovery and mission/critical queue tiers. Existing fixtures prove specific branches, while historical entries still ask for implementation, release or live scenarios in the same checkbox. | Track source, fixture, package and live proof separately. Retain original parent IDs, blocked approvals and owner dependencies. Use the tracker crosswalk to deduplicate active work. |
| A-DEC12-08 — Current Mac mini gate fails | Run `feef8e4f-cd14-40b5-906a-9d5c1b7f2fa6` returned exit 2. Tests reported 851 passed, one failed and two skipped. The cancellation-prefix test saw exit 1 instead of 0, then passed both in isolation and in the full 12-test cancellation file. The SSSS check failed consistently on the normal host. Its comparison treats a committed schema-v2 event as identical to the schema-v1 draft from `createCanonicalEvent`. The check passed with the pinned development host selected explicitly. [Cancellation tests](../../../../test/cancellation.test.mjs) · [SSSS verifier](../../../../src/verify-ssss.mjs) | Verify sealed event chains through the supported SSSS store contract and retain semantic validation for all supported host versions. Capture the cancellation error result under the full suite and resolve or establish the environment trigger. Rerun both standard gates before fleet propagation. |

The previous full gate passed both `test` and `ssss-validate` at `f1afb353` (0.5.68), receipt `f3413aab-9209-4338-ac20-a7ba39542191`. The 0.5.69 change updates the SSSS dependency and the release version. Today's run was against `698c1bb`; the report flagged a dirty tree because this documentation review was underway and reported no changed tracked source files. No live job, deployment, queue replay, provider claim or native history mutation was performed.

**Gate repair follow-up (18:48 UTC):** Run `cec8e329-d7df-438d-ae26-52a2177092cd` passed both configured checks on the modified working tree: 853 passed, 0 failed, 2 skipped; SSSS validation exit 0. The cancellation fixture now uses a UUID instead of a truncated timestamp prefix, and the verifier checks persisted event chains through the store API rather than comparing a sealed record version to a draft. The report is explicitly dirty-source evidence; a clean candidate gate is still required. Add explicit legacy-event regression coverage before candidate verification.

**Clean candidate verification (18:54 UTC):** Both configured gates passed on `8e2c4a5` with clean source, 0 findings and receipt `e89b1a4b-5278-43e7-8bd9-eabbbe9106a9`. The legacy fixture verifies unsealed v1 events independently before checking v2 and tampering. A separate read-only guard probe reproduced unrelated-request admission during an active orchestration and acceptance of an unverified cross-process claim without any active orchestration. MH-ENTRY-01 remains open; no worker was launched or fleet installation changed.

**MH-ENTRY-01 local boundary design:** The process-wide counter grants authority to unrelated concurrent callers, and the shared symbol remains valid after its issuing run settles. Replace both with a unique execution-scoped marker, revoked on success or failure, and require an active matching async context for internal dispatch. Check CLI submission before any capacity reservation or job record even for continuation and detached-child paths. Cross-process flags and the HTTP/Mesh producer contract require independent migration; they must not be considered repaired by this change.

**MH-ENTRY-01A verified (19:09 UTC):** The local execution-scoped authorization and early CLI refusal passed both configured gates on clean `b8bc43e`, receipt `db8fdcea-022f-4805-9620-5c8750f08c97`, with zero findings. Authorized malformed internal operations still emit terminal error receipts; unauthorized operations do not reserve capacity or create job records. The detached and Mesh claim validation and producer migration remain open. Source inspection confirms Core Lesson Fix and CLI Curator still have direct-dispatch producers. Use the existing owner Auth and Mesh trust contracts for the next slice, without treating node identity as proof of orchestration ownership.

**MH-ENTRY-01B candidate:** Retired boolean and migration-producer declarations. Detached jobs require an active owner at the launcher and a parent/PID/request-bound inherited descriptor before the child touches capacity or receipts. Mesh CLI and service creation/placement require a short-lived HMAC proof bound to exact command/body/workspace/destination, known Mesh source and atomically consumed SSSS nonce; old peers are refused. The existing Auth-owned Mesh credential is reused, not exported. This is an application boundary within trusted operator principals, not protection from arbitrary code with their OS privileges; Mesh membership is shared trust. Skill Manager now calls a bounded read-only included-plan research owner API. Focused admission suite: 112/112; caller gap suite: 11/11. Full clean gate passed on `0c90b7c` (Code Quality `1741f8fc-ed05-49f1-8d6e-a4b0bbb26e1c`, zero findings). Skill Manager `f47e848` passed 87 tests and plugin validation. Both reachable peers have matching Mesh trust configuration but their installed 0.5.63 lacks protocol 1. Actual installed peer protocol execution, Core Lesson Fix and CLI Curator, Code Quality fleet repair, Google Accounts classification, Publisher migration, and publication remain open. No managed production worker was launched; the disabled project hold remains.

## Managed session storage audit — December 11, 2026

Baseline on Mac mini: managed Codex home 2.4 GiB; 792 rollout files (~1.5 GiB), thread history DB 648 MiB, state DB 82 MiB, logs database/journal 109 MiB. State DB: 795 threads, 791 named, mean native name 19 chars, mean title and first_user_message 51,656 chars, max 180,116, exact title/message equality 795/795. 760 task-context prefixed titles; 249 orchestration prompts; 485 temp-workspace threads. Dec 3/4: 509 rollouts. thread_items consumes 594.5 MiB. The maximum-length title also appears verbatim in its rollout.

Source at the December 11 baseline `0a93b3a`: the worker built context and request as one prompt, the session runner sent the initial user turn, the Codex driver supported ephemeral threads, and the planner had yet to request one. Commit `8f67592` enabled ephemeral Codex planning. Brief construction and owner job-file pruning still have the boundaries documented above. Native names were already concise in the measured sample. The observed duplication was in the stored title and initial user message.

Reconciliation before implementation: main 0a93b3a has no other registered Metaharness worktree. Core main 14d553e3 likewise initially had none. Five physical Codex checkouts inspected; three portfolio-site checkouts out of scope. The Metaharness rescue checkout b18ffd8 contains retained-handoff work and .orig copies, not this repair; 348d3ad title fix is in main. codex/metaharness-job-titles residual e286d80 changes reviewer/quota paths, not native title persistence. fix/route-session-ownership has older receipt matching than main. codex/rule-delivery-harnesses adds other harness gates, not this Codex storage fix. Core rescue/codex-core-release-publication-total-recall-20261206 (526d65db) has relevant incremental native Codex acknowledgement work; merge rehearsal found conflicts in preflight CLI, changelog and package versions. Reconcile and verify it first, preserving current core 3.52.24 and both dirty main checkouts. Existing user changes and branches remain intact.

## Orchestration reliability audit, December 6, 2026

Reviewed clean upstream `54895df35dbb5051e0fa619fb2814ce5d6f2f2a5` on the Mac mini. The scope covers standard mesh placement, observation of a destination-owned job, and the job title shown by the authenticated HTTP jobs API. The existing queue, source verification, receipt and event transports are the relevant entry points. This work is performed directly in the owner repository.

| ID | Severity | Evidence and impact | Disposition |
| --- | --- | --- | --- |
| A-158 | P1 | `src/mesh-orchestration.mjs` pins the origin HEAD but only checks the destination for uncommitted changes. It can place work while the origin contains edits absent from that commit, or after the origin changes during the capacity and workspace probes. | Require a clean, matching origin immediately before offering the job. Before any launch, leave the existing local admission path available. |
| A-159 | P1 | `src/remote-job.mjs` exits observation on the first failed read after a matching start receipt. A transient Mesh 503 or failed SSH read can leave the destination running while the origin returns a transport failure. | Retry only transient observation errors against the known job and preserve the remote owner and cursor. Report persistent failure with the existing reconnect details. |
| A-160 | P2 | On the clean baseline, `test/jobs-http.test.mjs` expected “Read the project” in the job title and got only the checkout name. `src/jobs.mjs` summarizes a stored project-prefixed title again and treats a long project prefix as the end of the action clause. | Make summary of a stored project-prefixed title idempotent. Reproduce with a fixed long project name in the HTTP fixture. |

The clean baseline ran 765 tests, with 761 passed, one failed and three skipped. The focused placement and remote operation suite passed all 15 existing tests. SSSS validation passed against the pinned host after the standalone checker required an explicit `TR_PACKAGE_ROOT`.

Live checks found Mac mini capacity held at about 1.01 load per core against the configured 0.85 threshold, then admitting at about 0.80. The original queued Portfolio Site receipt retained zero attempts while held. The cloud and MacBook have valid 0.5.57 installs with inactive home-scope activation. Both refused the live capacity command. The Chromebook was offline and the iPhone had no configured shell access. These fleet observations do not certify live provider execution, scheduled maintenance, or rollover on a new binary.

## Scheduled documentation maintenance

| ID | Severity | Evidence and impact | Disposition |
| --- | --- | --- | --- |
| A-161 | P1 | The Mac mini 02:00 MST daemon receipt failed after 181 seconds. Grok and Cursor fetch the Origin API page as 8,747,515 bytes of HTML, above the downloader's 8 MiB limit. The vendor's Markdown export returned 789,700 bytes. OpenClaw stopped at the 1,500-page limit while its official catalog contained 1,482 distinct URLs, including HTML and Markdown aliases. Linked Markdown pages can enqueue an already-listed HTML page again as a Markdown export. | Use the vendor-supported Markdown representation after an oversized HTML response. Deduplicate OpenClaw representations at enqueue while keeping old URLs readable. Keep the download and crawl limits. |

The same Mac mini automation inventory reported successful queue drain and alert checks. The separate harness update receipt `5d5de7b3-dc79-4c3e-8c9d-69978defe5a0` recorded a credential-related OpenClaw diagnostic, an OpenHands version probe exit 1, and 503s from both inactive peers. The receipt redacts credential details. Read-only verification and a release of the documentation fix do not establish successful upgrades for those binaries. [Grok Markdown export](https://docs.grok.com/build/agents-window/api/origin.md) · [OpenClaw official index](https://docs.openclaw.ai/llms.txt)

## OpenHands version probe

| ID | Severity | Evidence and impact | Disposition |
| --- | --- | --- | --- |
| A-162 | P2 | OpenHands 1.16.0 exited before reporting a version. The Mac mini's uv tool environment had 22 missing requirements. After reinstalling, the SDK still imported undeclared `authlib`, which was added through the uv tool owner's explicit dependency option. A native version probe then succeeded, but Metaharness's maintenance probe timed out twice. One sample with only LiteLLM's local model cost map took 28.147 s. One with LiteLLM's documented offline mode took 11.740 s on the same host and package. | Set offline mode for the OpenHands version subprocess. Keep the original timeout and native version validation. Verify that the setting does not reach other binaries or an OpenHands job. |

The installed tool dependencies passed `uv pip check` after repair. OpenClaw's scoped maintenance retry returned exit 0 and reported the same installed build before and after. A separate native availability check saw a newer upstream version, so the retry proves the maintenance path returned successfully without proving a native version upgrade. [LiteLLM offline mode](https://docs.litellm.ai/docs/proxy/outbound_requests) · [uv tool dependencies](https://docs.astral.sh/uv/concepts/tools/)

## Operator-approved same-family reviews

The Decision orchestration planned successfully with Codex and stopped before worker dispatch. The configured worker and reviewer profiles both contain Codex, while orchestration admission requires another family by default. The existing same-family flag relaxes worker admission but does not reach review during closeout or native continuation. A waiting job cannot change the flag through a text follow-up.

## Human-readable queued job names

The Mac mini showed retry titles `Mxabwh9x-b43fb801` and `Request-5eb13657549bec0ba8f78da7ba8f2dec` in active job receipts. The retry command used its positional parent ID as task text. Queue rows retained the original tasks and workspaces but exposed no dedicated title.

## Owned follow-ups and repeated alerts

On December 4, the Mac mini sent an orchestration outcome and later sent a separate responder escalation for the same run. Both orchestration and pipeline outcome senders requested an independent response. The cascade also sent a new message for each automatic harness handoff. A pipeline with a newly queued capacity hold sent a failure message before its original job could retry.

## Routing and release closeout — December 4, 2026

The live December 3 job `mx7mu8ag-c396d18b` was terminal in its receipt but running in the progress file. The old PID now belongs to a Claude desktop process started December 4 on the operator clock. The capacity counter checks PID existence and matching progress metadata without verifying ownership.

The unreleased 0.5.46 recovery path offered several OpenRouter-bound harnesses. The operator requires admitted plans first and allows `deepseek/deepseek-v4.1-flash` solely through DSH when those routes are unavailable. Normal write closeout only runs Code Quality when requested and stops after Git push, leaving package publication outside completion.

## AH-18 — Read-only host admission

The Mac mini returned a host-capacity hold at 1.61 load per core and four managed jobs. The current launcher attempts mesh placement for a saturated read-only dispatch, then creates a durable host hold if no peer takes it. The same fallback runs during a retry. Auto placement also excludes saturated destinations before checking their workspace and allowable harness.

Live replay records on December 4 at 5:14 PM Mountain showed 14 capacity holds with every tool permission disabled and 50 write-capable orchestration holds. The initial read-only predicate required read access, so it left those requests held. The operator directed that every managed job use the shared Total Recall brain and CLI tools. Fix the baseline in common dispatch so saved jobs do not inherit the old disabled setting.

## Saved-work quota fallback, December 4, 2026

All 14 legacy read-only requests obtained a retry in 0.5.45. The saved Codex quota result stopped the retries even though the AI Models account probe found $9.22 of OpenRouter credit and $20.86 of weekly key headroom. Included-only submissions must retain their billing scope. General read-only recovery needs an orchestrator decision across alternate admitted subscriptions and the authorized OpenRouter binding.

The installed Lesson Review profile stopped Codex at 80 percent, while the live provider showed the weekly window at exactly 80 percent and still admitted Codex. Clearing the stale global Lesson Review hold left 252 pending and zero active. The cloud queue is separate and reported zero pending. AI Models copied the percentages from Metaharness but dropped the provider reset timestamps and window data. The operator reported one OpenAI discretionary reset remaining. The Codex account probe does not report discretionary reset count.

A live fallback selection first saw no admitted model and succeeded on the next call with Codex Luna. Routing read the shared CLI model cache before Codex admission refreshed it. The account probe and model evidence need to be observed in that order for each route.

The live Mac mini reported Codex ready while Claude reported a quota wall. Original Hermes Card parent `mx8rsl0z-68919f09` still held a Claude session and branch. The replay path asks that same provider to resume and exits on a quota refusal. The orchestration does not offer the saved work to another admitted harness. The review fallback also uses the previous admission snapshot to decide whether to recheck, and the queue can select the same older parent ahead of unattempted siblings on every drain. Lesson Review supplies the role `Lesson Review`, which the shared model guard did not recognize. The authenticated Codex inventory labels `gpt-6-luna` fast and affordable and lists `gpt-6.2-sol` as the configured default. The current Antigravity route fails admission.

## Claude quota incident, December 4, 2026

Mac mini records show 17 Fable 5.2 sessions after the 02:40 Mountain reset. Six Project Manager jobs for Hermes Card explicitly selected Fable and accounted for 22,903,497 cache-read tokens. The recorded five-hour limit rejection was at 02:59 Mountain. Automatic routing offered Fable with other initial choices. The explicit Claude reviewer path omitted a model and inherited the client default. The independent review receipts show Opus 5.5. The Project Manager repository owns duplicate admission.

## Lesson Review orchestration handoff

Total Recall Core calls the detached dispatch path directly for lesson fixes. Metaharness has a durable orchestration queue and a keyed detached launcher, but its jobs service exposes neither a keyed orchestration submission nor a way to withhold publication for that caller. The routed closeout currently pushes approved edits by design. A completed dispatch for `all-projects-status` found an equivalent operation, and the composed command registry contained no new entry. Lesson Review needs a typed disposition and current registry readback to distinguish those outcomes.

## Release gate fixture failures

## Saved-session retry loop

The R57 activation job `mx8kymuq-36e2cbf6` and durable retry `mx8lrzi5-9a816cbc` resumed the same Antigravity session and got no completed result. The interrupted implementation is preserved at `05ffac4`. The saved continuation remains eligible even after the resumed turn returns the same terminal failure. Another launch can repeat work whose prior effects have not been verified.

The clean full gate at `52114368fa33fe2df15045129c75f05ee4db99ea` recorded 649 passes, one failure, one cancellation and one skip (`5f28ccdf-5ec0-4aa1-8dd5-1b696ce90563`). SSSS validation passed. The pipeline cancellation fixture stalled before its fake worker initialized, and the cascade review fixture timed out after the blocking review entered unrelated escalation routing. Both failures repeated in a serial two-case run. The pipeline fixture lacks the isolated Decision dependencies used by the coordinator suite. The cascade case intends to test one candidate and leaves additional selection enabled.

## Account model discovery and Decision provenance, December 4, 2026

- **A-146.** The assigned Mini checkout started clean at `52114368fa33fe2df15045129c75f05ee4db99ea`, matching local and remote default refs. The planner is scoped to plan production and preserves recoverable timeout, quota, and completed work as implemented in `81dc58e` and `6a7dae1`. All 10 owner orchestration tests passed in place. The prior job still says running, but PID 36042 is gone and the event stream ends after Claude's provider quota report and cancellation. The current checkout is the fresh worker attempt.
- **A-147.** Automatic routing reads the derived model projection without refreshing it. AGY has no discovery source on a cold route, and an old aggregate fetch timestamp cannot prove current AGY IDs. The prior installed catalog contains 20 AGY and 12 Codex rows with no Claude rows or failure recorded. The Mini's native AGY 1.5.23 and AI Models 0.4.3 each returned the same 20 exact IDs. Google's cached CLI reference and Choose a Model page document `agy models` as account inventory and `--model` as the exact native selection surface. Use the installed AI Models owner, which invokes the native list.
- **A-148.** `findBinary` joins an absolute `TOTAL_RECALL_BIN` to each PATH directory. The catalog reader silently skips the unresolved source. With the installed CLI, the Anthropic AI Models request completed in 3.5 seconds and returned 14 API rows. The 15-second outer catalog timeout can also preempt the owner's own bounded provider work, so report process and provider failures independently. Claude's cached model config documents plan, organization and CLI restrictions, and its SDK reference documents a model picker inventory. An Anthropic API catalog is distinct from that native plan inventory. OpenAI's cached app-server reference confirms that Codex model availability depends on the client and signed-in account.
- **A-149.** The installed Jev preview returned `gen-dec-1796360032-MyeWByCJw314FpkBXG2V` with 20 AGY and 12 Codex options. Claude is currently on a recorded quota wall through 08:10 UTC. The earlier 20/12/2 receipt is historical. The current route result lists pairs but omits their support provenance. Decision's configured transport has its own timeout and may time out after receiving headers. Keep this separate from model discovery and report it at the appropriate boundary.

- **A-150.** Claude Code 2.1.332 returned five picker rows through SDK initialization without a prompt and resolved them to four unique exact model IDs. The cached SDK `ModelInfo.resolvedModel` contract specifies the exact ID. This confirms an account picker can differ from the 14-row Anthropic API catalog. A disabled or credits-only picker row cannot establish included model support.

## Public package project labels — 2026-12-03

The Core shipped-path check flags a private repository alias embedded in `src/jobs.mjs` in Metaharness 0.5.32. The formatter already has a generic fallback for repository slugs.

## Two-fault scope revalidation — 2026-12-04 (A-144, A-145)

**A-144 — Fail-closed hook outage during package replacement (P1; source remediation present, rollout evidence incomplete).** The historical cloud incident is recorded below and in the 2026-11-16 tracker entries: `tr-update-3493` replaced the global `total-recall` command between 19:51:37Z and 19:52:12.8Z; direct Hermes and Cursor hook commands failed closed, and Hermes blocked four calls with only “command not found.” Current source inspection shows both adapters install an out-of-package launcher: `src/gate-adapters/hermes.mjs` (`hermesAdapter.install`, `verify`), `src/gate-adapters/cursor.mjs` (`cursorAdapter.install`, `verify`), and shared `src/gate-adapters/hook-files.mjs` (`gateLauncherScript`, `writeGateLauncher`). The launcher preserves the hook payload, waits at most 15 seconds by default, passes gate decisions through, and emits the adapter-specific denial when no decision arrives; both adapters use a 30-second hook timeout. `src/gate-adapters/index.mjs:installAll` provides the install path. Existing tests cover command availability, missing/crashing commands, return during the wait, migration, and cleanup (`test/gate-adapters.test.mjs`); historical tracker evidence records those tests passing. Current source does not prove that the cloud node has received this package or that a running Hermes process has reloaded its hook. Treat the implementation as present and the remote rollout as unverified.

**A-145 — Upstream observation mistaken for an updater (P1; source remediation present, fleet execution evidence incomplete).** The historical fault was that `src/tracker.mjs` compared versions for three harnesses and could report Hermes current without running an update; the cloud node had build `cc6b1f2` while stable `v0.23.1` was available. `src/tracker.mjs:inspectUpstreamFleet` remains observational status code. The current update owner is `src/harness-updates.mjs`: `HARNESS_UPDATERS` declares per-harness update ownership and `updateHarnesses` checks installed versions, applies supported updates, reads the version back, reinstalls a changed harness gate, and reports `not-present`, `managed`, `busy`, `not-run`, `unsupported`, `failed`, `current`, or `updated` outcomes. Its constraints include sequential installers, a bounded fleet budget with reserved readback time, idle-only updates where declared, forward-only DSH package updates, and leaving pinned `tr-harness-runtimes` installations to their owner. Historical tracker entries record focused and full-suite results, a Mini dry run, and an actual DSH update; they do not establish current cloud or fleet completion. No live update or remote install was run during this revalidation.

**Method and boundary.** Read the current source and focused test declarations in this checkout, checked the existing five project documents and their historical action log, and verified the current Git snapshot at `a00f3ac` with a clean worktree. This is source-level revalidation, not a new runtime test baseline. No source, package, plugin installation, remote harness, or gateway was changed. Follow-up work must first compare installed owner behavior and current receipts on the designated nodes; change source only if that evidence identifies an uncovered defect. Any such source change is limited to the gate launcher/adapter path and harness updater path named above, with its focused tests.

## Gate launcher and harness updates — 0.5.0, 2026-11-16

## Repeated multilingual evaluation

The existing predictive command runs one locale once and stores prospective Jev probabilities and real fixture outcomes. Prior results cannot establish a repeated or multilingual setting preference.

## Per-model harness profiles

The prior batch evaluates code behavior independently of inference. The held-out grader already seeds isolated queues and invokes the real CLI. The native included-plan dispatch supports a structured response and configurable reasoning effort.

## Metaharness evaluation batch

The benchmark uses the real Total Recall CLI and disposable transcript fixtures. The first pair is `a3e513c2` and `45cb9c73`, the published recovery change and its parent. Existing routing benchmarks measure retrieval and cannot verify Lesson Review.

MH-MAINT-01. The daily receipt shows ENOSPC from multiple updaters. The live retry with recovered free space let Cursor spend the remaining nine-minute budget on a download that reached only 3.9%. Five subsequent harnesses were not checked. Codex also reported current with no post-update version.

Audit Status: Complete. Two faults, both observed on the cloud node. (1) The Hermes and Cursor gate hooks named the Total Recall command directly and are fail-closed. `tr-update-3493` ran the global npm install at 19:51:37Z; the command was absent until 19:52:12.8Z and Hermes blocked four tool calls with its own text, "command not found". The gate never ran, so it could not say how to satisfy it. Every release reopens that window. (2) Nothing updated a harness. `src/tracker.mjs` compares versions for three harnesses, changes nothing and reports Hermes as current by construction; the node's Hermes sat at `cc6b1f2` (2026-10-19) with stable v0.23.1 waiting. Update commands were read from each installed binary's `--help`; DSH documents none and is an npm package; OpenClaw on the node is a pinned runtime under `tr-harness-runtimes`.

# META_HARNESS_UNIFICATION — Audit

## MH-WORKTREE-01 — Temporary checkout removal

Portfolio job `mx8jtew7-54434899` planned one subtask, then failed with `ENOTEMPTY` while removing a Metaharness temporary checkout. Its terminal receipt has no worker branch or commit. `src/worktree.mjs` removes these directories through three recursive `fs.rmSync` calls with zero retries. Node documents `ENOTEMPTY` as retryable in recursive removal. The existing focused isolation and ownership run passed five tests and skipped the opt-in System Monitor check. It does not cover transient directory removal.

## Derived goal length repair — 0.4.8, 2026-11-16

Audit Status: Complete. Inherited attempt 30a6630 caps task-derived goals in cascade and pipeline/race coordination, adds routed regressions, and changes only the four requested manifest version lines to 0.4.8. Explicit goals still pass unchanged to `sessionOptions`, which rejects excess length with `goal must have 1..4000 characters.` Remaining verification: coordinator regressions and the full declared npm test in this checkout. No provider integration changes are needed.

## Ancestor ACL regression audit — 0.4.7, 2026-11-16

The real Linux report identifies unconditional ancestor `u:agent:x` entries as narrowing `/tmp` (1777) and `/` (755). The inherited checkout already checks injected `stat` mode/uid/gid and has all four root version fields at 0.4.7. Its baseline full `npm test` passes 443/443. Review found that the existing named-entry helper ignores the injected command runner, swallows inspection failures and checks only a textual username. The test replaces that helper, so it cannot expose those gaps. Linux [getfacl](https://man7.org/linux/man-pages/man1/getfacl.1.html) and [ACL](https://man7.org/linux/man-pages/man5/acl.5.html) references confirm named entries and numeric qualifiers. Cached official Claude permissions reference was inspected through the owner CLI (checked 2026-11-15; sha256 3f504ff0e98e70ae6711065d3644ab30b0469664bf2a6b69c7bd4f81875f138e). No account, provider, installation or external checkout change is required.

## MH-AGENT-USER audit — 2026-11-16

Claude refuses bypassPermissions under Linux root. The inherited 0.4.6 attempt already adds account configuration, ACLs and uid/gid forwarding. Review found missing worker bundle modules, missing per-job grants when direct sessions generate their ID later, root Claude configuration environment inherited after HOME changes, and MCP code grants broader than needed. MCP operator approvals use only inbox/events; rules approvals call Decision with root's brain and cannot safely receive brain/secret access. Account provisioning remains an operator prerequisite.

Focused baseline: 17/19 tests pass; benchmark tests require unified capabilities absent from pinned Total Recall 3.47.3, and a fixture uses mkdtemp before creating its parent. Registry reports 3.49.0. Verify and pin a compatible published test host, keeping production version 0.4.6. Official Claude headless reference was read via docs-read (checked 2026-11-15, sha256 0cc0e5123cdbb554c09d3b4e182e01ee352d763900d7a858b8b2852e5b55e3a4); Node child_process and Linux setfacl manuals confirm spawn uid/gid and ACL traversal/inheritance contracts.

> **Project Prefix**: `META_HARNESS_UNIFICATION`
> **Kanban State**: 🏗️ In Progress
> **Author**: Antigravity
> **Date**: 2026-11-02
> **Audit Status**: Complete
> **Audited commit**: 14064603b9d0c871adbe3043726ff955d15d45f0

---

## Process note
Pre-audit exploration inspected Total Recall core harness commands, `tr-plugin-cli-agents` sources, `tr-plugin-sticker-generator`, Google Antigravity CLI documentation, and 2026 industry research on meta-harness systems (`META_HARNESS_RESEARCH_REPORT.md`). Baseline test suites and validation reports were captured directly from the environment and saved to `docs/projects/in-progress/META_HARNESS_UNIFICATION/evidence/`.

## 1. Scope and method
- **Request being audited for**:
  1. Retire and permanently remove `sticker-generator` across Total Recall (plugin installation links, scaffold references, and surface listings) in accordance with operator directive.
  2. Rename and unify `cli-agents` into the `meta-harness` plugin, reconciling Total Recall core harness facilities with the standalone plugin codebase.
  3. Eradicate deprecated Google `gemini` CLI adapters across core and plugin sources, replacing all Google agent execution with the official Antigravity CLI (`agy`).
  4. Implement automated upstream agent harness tracking for version detection, CLI contracts, changelogs, and official documentation updates across an all-inclusive, extensible adapter registry.
  5. Transfer unfinished items and evidence links from the superseded `CLI_AGENTS_CARD` project tracker before archival.
  6. Incorporate 2026 Metaharness innovations: unified usage/quota telemetry, live coding benchmark tracking, cost-vs-frontier smart routing with deterministic gate cascading, role-specialized multi-agent coordination with git worktree isolation, local agent mesh offloading, self-learning trajectory loops into SSSS proposals, proactive operator notifications, and a vendorable `capability/` brick with a bundled operational skill.
- **Repositories and paths in scope**:
  - `/Users/gregoryiteen/github/total-recall`:
    - `src/cli/harness.mjs`
    - `src/cli/brief.mjs`
    - `src/cli/agent.mjs`
    - `src/cli/startup.mjs`
    - `src/cli/preflight.mjs`
    - `src/core/meta-harness.mjs`
    - `src/core/meta-harness.spec.mjs`
    - `src/core/default-plugins.mjs`
    - `src/core/runtime.mjs`
    - `.agent/skills/meta-harness/SKILL.md`
    - `.agent/skills/total-recall/plugins/sticker-generator` (symlink)
    - `.agent/skills/total-recall/plugins/cli-agents` & `meta-harness` (symlinks)
  - `/Users/gregoryiteen/github/tr-plugin-cli-agents` (unified as `meta-harness`):
    - `plugin.json`
    - `package.json`
    - `cli.mjs`
    - `capability/index.mjs` & `capability/BRICK.md`
    - `skills/meta-harness/SKILL.md`
    - `src/worker.mjs`
    - `src/executor.mjs`
    - `src/documentation.mjs`
    - `src/tracker.mjs`
    - `src/router.mjs`
    - `src/coordinator.mjs`
    - `src/learner.mjs`
    - `src/runtime.mjs`
    - `src/setup.mjs`
    - `ui/card.js`
    - `ui/DESIGN.md`
    - `test/*.test.mjs`
  - `/Users/gregoryiteen/github/tr-plugin-sticker-generator` (retirement target).
- **Out of scope (and why)**:
  - Other standalone harness plugins (`tr-plugin-dsh`, `tr-plugin-hermes`, `tr-plugin-openclaw`): These plugins remain specialized satellite runtimes while `meta-harness` coordinates unified multi-agent dispatch, routing, documentation, and fleet oversight.
  - SSSS vault schema format changes: Schema structures remain stable; configuration and learning receipts follow standard SSSS envelopes.
- **How this audit was done**:
  - Full source file reads across `src/core/meta-harness.mjs`, `src/cli/harness.mjs`, `tr-plugin-cli-agents/src/`, and `tr-plugin-cli-agents/ui/`.
  - Executed tests via `npm --prefix /Users/gregoryiteen/github/tr-plugin-cli-agents test` and validation via `node .agent/skills/plugin/scripts/record.mjs`.
  - Executed live CLI inspection of Google Antigravity binary (`/Users/gregoryiteen/.local/bin/agy`) and reviewed `agy changelog` up to v1.4.12.
  - Conducted web and literature research on 2026 Metaharness architectures (Stanford Metaharness outer loop, RouteLLM, FrugalGPT cascading, SWE-bench Pro, Terminal-Bench 2.0, Artificial Analysis API, and rolling quota telemetry), documented in `META_HARNESS_RESEARCH_REPORT.md`.

## 2. Inventory
| Area | Path | Size | Authored / generated | Tracked in git |
|---|---|---|---|---|
| Total Recall Core Harness CLI | `src/cli/harness.mjs` | 4.3 KB | Authored | Yes |
| Total Recall Core Metaharness | `src/core/meta-harness.mjs` | 26.8 KB | Authored | Yes |
| Total Recall Brief Summary | `src/cli/brief.mjs` | 8.9 KB | Authored | Yes |
| CLI Agents Plugin Manifest | `tr-plugin-cli-agents/plugin.json` | 6.2 KB | Authored | Yes |
| CLI Agents Plugin Entrypoint | `tr-plugin-cli-agents/cli.mjs` | 8.8 KB | Authored | Yes |
| CLI Agents Worker & Dispatch | `tr-plugin-cli-agents/src/worker.mjs` | 13.9 KB | Authored | Yes |
| CLI Agents Documentation | `tr-plugin-cli-agents/src/documentation.mjs` | 12.1 KB | Authored | Yes |
| CLI Agents Card Interface | `tr-plugin-cli-agents/ui/card.js` | 19.3 KB | Authored | Yes |
| CLI Agents Design Document | `tr-plugin-cli-agents/ui/DESIGN.md` | 3.5 KB | Authored | Yes |
| Sticker Generator Plugin | `tr-plugin-sticker-generator/` | 14 files | Authored | Yes |
- **Entry points**: `bin/total-recall.mjs harness`, `tr-plugin-cli-agents/cli.mjs`.
- **Largest files**: `src/core/meta-harness.mjs` (753 lines), `tr-plugin-cli-agents/ui/card.js` (542 lines).
- **Tracked but should not be**: No unencrypted secret files or credentials detected.

## 3. Runtime surface
### Routes / commands
| Route or command | Method | Who can call it | File:line | Notes |
|---|---|---|---|---|
| `total-recall harness list` | CLI exec | Operator / Agent | `src/cli/harness.mjs:16` | Lists local harnesses with quotas and version updates |
| `total-recall harness usage` | CLI exec | Operator / Agent | `src/cli/harness.mjs:42` | Summarizes usage windows across models and providers |
| `total-recall harness dispatch` | CLI exec | Operator / Agent | `src/cli/harness.mjs:73` | Dispatches task to selected agent harness |
| `total-recall harness council` | CLI exec | Operator / Agent | `src/cli/harness.mjs:115` | Multi-agent consensus debate |
| `total-recall cli-agents status` | CLI exec | Operator / Agent | `cli.mjs:11` | Returns agent inventory, readiness, and docs summary |
| `total-recall cli-agents catalog` | CLI exec | Operator / Agent | `cli.mjs:17` | Returns adapter schemas and permission requirements |
| `total-recall cli-agents inspect` | CLI exec | Operator / Agent | `cli.mjs:29` | Inspects specific agent configuration on target node |
| `total-recall cli-agents dispatch` | CLI exec | Operator / Agent | `cli.mjs:69` | Runs task with strict Total Recall bootstrap context |
| `total-recall cli-agents docs-status` | CLI exec | Operator / Agent | `cli.mjs:113` | Audits documentation freshness and content hashes |
| `total-recall cli-agents docs-refresh` | CLI exec | Operator / Agent | `cli.mjs:118` | Refreshes official documentation caches |

### Scheduled jobs and background processes
- Total Recall daemon invokes maintenance tasks periodically.
- `tr-plugin-cli-agents` defines periodic task `"Audit CLI agent documentation and tool contracts"` running every 6 hours via `"docs-status"`.

### Environment variables
| Variable | Read at | Purpose | Source of value |
|---|---|---|---|
| `TR_SECRETS_BRAIN` | `src/core/meta-harness.mjs:23` | Secrets store location override | Shell environment |
| `DSH_PERMISSION_MODE` | Total Recall runtime | Full access permission setting | `~/.zshrc` |

## 4. Data and state
| State | Location | Format | Writer | Personal data? | Deployed / synced? |
|---|---|---|---|---|---|
| Documentation cache | `~/.agent/skills/total-recall/docs-cache/` | Markdown / JSON | `documentation.mjs` | No | Local host |
| Harness usage history | Memory vault / SSSS | JSON | `meta-harness.mjs` | No | Local vault |
| Harness catalog | Plugin manifest | JSON | Package author | No | Git tracked |

## 5. Integrations
| Service | Account / credential | Where the credential comes from | Used at |
|---|---|---|---|
| Anthropic Claude Code | Native OAuth / session | CLI internal credentials / Auth Store | `claude -p` execution & quota telemetry |
| OpenAI Codex | API key / token | Total Recall Auth Store | `codex exec` execution & session telemetry |
| Google Antigravity (`agy`) | Google Cloud / system keychain | Antigravity internal auth | `agy -p` execution & changelog inspection |
| xAI Grok Build | Native session / key | Total Recall Auth Store | `grok -p` execution |
| NousResearch Hermes | Local / gateway token | Total Recall Auth Store | `hermes chat` execution |
| OpenRouter / DSH | `OPENROUTER_API_KEY` | Total Recall Auth Store | Credit balance & model routing telemetry |
| Artificial Analysis API | `ARTIFICIAL_ANALYSIS_API_KEY` | Total Recall Auth Store | Live coding benchmark & cost-index sync |
| Total Recall Ecosystem Plugins | Internal CLI contract | `decision`, `code-quality`, `alerts`, `system-monitor`, `mesh` | Smart routing, verification gates, alerts, node placement |

## 6. Security and privacy
- **Authentication and authorization paths**:
  - `meta-harness` dispatches commands locally or across authenticated mesh nodes using `total-recall mesh exec`.
  - Effect permissions enforce `read` versus `write` policies before executing any agent subprocess.
- **Cookie and token handling**:
  - Transcripts must never log raw API tokens or authentication cookies.
  - Credential arguments are strictly prohibited on command argv lines; credentials pass through standard input or internal keychain resolvers.
- **Injection / traversal / SSRF risks**:
  - Prompt inputs pass via stdin streams or shell-escaped arguments to prevent shell command injection.
  - Documentation downloads restrict destination paths and refuse cross-origin HTTP redirects.
- **Secrets or PII in git or in deploys**:
  - No secret keys exist in git trees; tests run against mocked transports or local fixtures.

## 7. Standing-rule conflicts
| Rule (source) | Conflict found | Evidence | Finding |
|---|---|---|---|
| `[invariants-83fa2d67]` (Core contains memory and mesh only) | Core contains duplicate meta-harness implementation | `src/core/meta-harness.mjs` (753 lines) & `src/cli/harness.mjs` | A-001 |
| `[invariants-ca027436]` (Retire sticker-generator; unify cli-agents) | `sticker-generator` still installed; duplicate `cli-agents` and `harness` | Symlinks in `.agent/skills/total-recall/plugins/` | A-001, A-008 |
| `[anti-patterns-778528f0]` (Gemini CLI deprecated; use agy exclusively) | Core contains deprecated `gemini` adapter definitions | `src/core/meta-harness.mjs:52-60` | A-002 |
| `[cli-agents-total-recall-bootstrap]` (Enforce mandatory context bootstrap) | Core dispatch runs raw commands without Total Recall bootstrap | `src/core/meta-harness.mjs:286-430` | A-004 |
| `[invariants-297721bb]` & `[anti-patterns]` (No invented cyber brands) | Card UI contains invented brand `[FLEET//COMMAND]` | `tr-plugin-cli-agents/ui/DESIGN.md:14` | A-006 |
| `[invariants-02dd9223]` (Transfer unfinished work before archiving) | `CLI_AGENTS_CARD` tracker has unfinished Phase 5 items | `CLI_AGENTS_CARD_PROJECT_TRACKER.md:53-57` | A-007 |
| `[plugins-scaffold-or-direct]` (Plugins ship a vendorable brick) | `tr-plugin-cli-agents` lacks `capability/index.mjs` and `BRICK.md` | `record.mjs` warning: `no capability/ (direct-use plugin only)` | A-011 |

## 8. Quality baseline
- **Host and command**: Mac mini (Apple silicon, Darwin 25.1.0, Node.js v25.9.0).
  - Command: `npm --prefix /Users/gregoryiteen/github/tr-plugin-cli-agents test`
  - Command: `node .agent/skills/plugin/scripts/record.mjs /Users/gregoryiteen/github/tr-plugin-cli-agents`
  - Command: `node bin/total-recall.mjs rules verify`
- **Snapshot**: Working tree clean in `tr-plugin-cli-agents` at baseline; uncommitted preflight modifications active in `total-recall`.
- **Evidence provenance**: Executed directly by Antigravity on 2026-11-02T19:37:52Z; logs persisted in `docs/projects/in-progress/META_HARNESS_UNIFICATION/evidence/`.
- **Result**:
  - Unit tests: 16 passed, 0 failed, 16 total.
  - Record validator: 17 passed, 0 failed, 1 warning (`no capability/` scaffold directory).
  - Total Recall rules: verified OK (all capsules under token budget).
- **Every failure and its cause**: Zero unit test failures; 1 scaffold warning due to missing `capability/` directory.
- **Lint / type status**: Clean syntax; zero unresolved import errors.
- **Coverage gaps around touched files**: Core `src/core/meta-harness.mjs` has partial unit coverage in `meta-harness.spec.mjs`, and the plugin lacks unit coverage for smart routing, benchmark evaluation, role-specialized coordination, self-learning outer loops, and the `capability/` brick.

## 9. Debt and dead code
- Core `src/core/meta-harness.mjs` duplicates logic now owned by the plugin architecture.
- Core `src/core/meta-harness.mjs:473-486` contains hardcoded Node version paths (`.nvm/versions/node/v24.12.0/`) that fail on the current Node v25.9.0 runtime.
- Hardcoded fallback versions (`agy: '1.3.1'`, `ollama: '0.24.0'`, `hermes: '0.1.0'`) cause erroneous downgrade suggestions in `total-recall brief`.
- Deprecated `gemini` adapter code in core Metaharness represents dead code that causes confusion.
- Card UI in `tr-plugin-cli-agents/ui/card.js:45` queries `this.host.run('catalog')` and expects `res.agents`, but `catalog` returns `{ adapters, permissions }`, leaving `this.agents` unpopulated.

## 10. Deploy and operations
- **How it ships, to where, with which excludes**:
  - `meta-harness` ships as a standalone Total Recall plugin registered in `~/.agent/skills/total-recall/plugins/meta-harness`, vendorable into projects via `total-recall plugin vendor meta-harness`.
  - Total Recall CLI core routes `total-recall harness ...` commands directly to the `meta-harness` plugin implementation.
- **What a deploy can destroy**:
  - Removing `sticker-generator` removes symlinks and references; sticker generation assets are retired.
  - Renaming `cli-agents` to `meta-harness` requires alias redirection so existing automation calling `total-recall cli-agents` continues functioning without breakage.
- **Rollback**:
  - Git rollback restores prior manifests and symlinks if required.

## 11. Content and product fit
- `sticker-generator` is non-essential utility software that does not serve professional software engineering workflows.
- `meta-harness` is the central operational orchestration layer for AI software engineering across multiple models, local terminals, and remote mesh nodes.
- Replacing legacy Gemini CLI with official Antigravity CLI aligns Total Recall with current Google agent infrastructure.
- Adding benchmark-aware cost-vs-frontier routing, role specialization, local agent offloading, and self-learning loops elevates `meta-harness` beyond any single-vendor CLI runner.

## 12. Findings register
| ID | Severity | Finding | Evidence | Impact | Recommendation | Disposition |
|---|---|---|---|---|---|---|
| A-001 | P0-critical | Duplicate split-brain implementation between core `meta-harness.mjs` and standalone plugin | `src/core/meta-harness.mjs` vs `tr-plugin-cli-agents/src/worker.mjs` | Divergent behaviors, maintenance overhead, rule violation | Unify all harness functionality into `meta-harness` plugin and thin core commands | Fix in this project |
| A-002 | P1-high | Deprecated `gemini` CLI adapter remains in core meta-harness | `src/core/meta-harness.mjs:52-60` | Confusion, broken updates in `brief`, fails on retired endpoints | Eradicate `gemini` adapter and standardize on `agy` | Fix in this project |
| A-003 | P1-high | Hardcoded fallback versions and Node v24 path assumptions in core version resolution | `src/core/meta-harness.mjs:473-486,532-571` | Reports false downgrade notices in `total-recall brief` | Implement dynamic `--version` execution and changelog parsing | Fix in this project |
| A-004 | P1-high | Core `dispatchTask` bypasses Total Recall bootstrap context | `src/core/meta-harness.mjs:286-430` | Agents launch without memory context capsule | Enforce standard bootstrap across all dispatch flows | Fix in this project |
| A-005 | P1-high | Lack of automated upstream harness tracking and documentation drift | `documentation.mjs:26-31` | Outdated documentation links and stale flag support | Implement automatic version, changelog, and contract tracking | Fix in this project |
| A-006 | P2-medium | Card UI contains invented brand syntax and broken catalog data binding | `ui/DESIGN.md:14`, `ui/card.js:45-49` | Agents unrendered on catalog call; brand guideline violation | Adopt plain descriptive branding and fix data binding to call `status` | Fix in this project |
| A-007 | P2-medium | Unfinished Phase 5 items in superseded `CLI_AGENTS_CARD` project | `CLI_AGENTS_CARD_PROJECT_TRACKER.md:53-57` | Risk of lost testing requirements | Transfer tasks and evidence links into new project tracker | Fix in this project |
| A-008 | P1-high | `sticker-generator` remains installed in global and project plugin directories | Symlinks in `.agent/skills/total-recall/plugins/` | Clutters plugin catalog and command surfaces | Remove plugin installations and purge references | Fix in this project |
| A-009 | P1-high | No benchmark intelligence, unified quota/credit telemetry, or Cost-vs-Frontier Smart Router with verification-gated cascading | `tr-plugin-cli-agents/cli.mjs` lacks `quota`, `benchmarks`, and `route` commands | Operators must manually guess which model/harness to pick, risking quota exhaustion or overpaying for trivial tasks | Implement `quota`, `benchmarks`, and two-stage `route` (`decision` + `code-quality` gate cascade) | Fix in this project |
| A-010 | P1-high | No role-specialized multi-agent coordination (`Architect -> Implementer -> Verifier`), worktree isolation, local agent mesh placement, self-learning loop, or proactive alerts | `src/worker.mjs` only supports single-agent `dispatch` without worktree isolation or post-run learning | Single-agent confirmation bias, file collisions on parallel runs, uncaptured friction, and silent rate-limit stalls | Implement `coordinate`, `learn` (SSSS receipts & proposals), local mesh offloading, and `alerts` triggers | Fix in this project |
| A-011 | P1-high | Plugin lacks a host-free `capability/` brick (`capability/index.mjs` + `BRICK.md`) for scaffolding new projects and a bundled `skills/meta-harness/SKILL.md` | `record.mjs` warning (`no capability/`) and absence of `skills/meta-harness/` inside plugin repo | New projects cannot vendor `meta-harness` via `total-recall plugin vendor`, and agents lack a comprehensive skill for advanced routing/coordination | Author host-free `capability/index.mjs` + `BRICK.md` and comprehensive `skills/meta-harness/SKILL.md` | Fix in this project |
| A-012 | P1-high | Multi-step prompts lack automated decomposition into parallel explorer subagents, one-way valve context synthesis, and hierarchical dispatch | `coordinator.mjs` lacks Explorer/Researcher subagent phase; raw multi-step tasks bloat single context windows | Context rot, high token burn on mechanical file sweeps, lack of native modern subagent workflow | Implement automated subagent decomposition, Explorer subagent fan-out (local/zero-cost), and one-way valve synthesis | Fix in this project |
| A-013 | P0-critical | No unified thread management across integrated agent platforms, automated PR workflows, or cross-model code review | `meta-harness` lacks persistent multi-platform thread tracking, PR branch lifecycle integration, and cross-family code review | Fragmented agent sessions across Claude/Codex/Agy/Hermes, manual code reviews, self-confirmation bias on PRs, lack of radical day-to-day developer utility | Build cross-platform thread store (`src/threads.mjs`), PR worktree integration, and automated cross-model code review engine (`src/review.mjs`) | Fix in this project |

## 13. Impact on the requested change
| Requested change | Blocked / shaped / affected by | Findings |
|---|---|---|
| Retire `sticker-generator` | Requires uninstallation from project and global plugin stores | A-008 |
| Rename `cli-agents` to `meta-harness` | Requires package rename, symlink updates, and CLI alias support | A-001 |
| Unify core and plugin harness engines | Core `src/cli/harness.mjs` must delegate to `meta-harness` | A-001, A-004 |
| Eradicate `gemini` CLI | Remove from harness tables and documentation sources | A-002 |
| Upstream harness tracking | Add automated changelog, version, and contract inspection | A-003, A-005 |
| UI Card improvements | Fix data binding bug, align branding, and surface router/quota/benchmark views | A-006, A-007, A-009 |
| Smart Routing, Benchmarks & Quotas | Integrate `decision`, `code-quality`, and benchmark/quota telemetry | A-009 |
| Multi-Agent Coordination, Local Offloading, Self-Learning & Alerts | Build worktree-isolated pipelines, SSSS trajectory learning, and `alerts` hooks | A-010 |
| Vendorable Brick & Skill | Extract pure engine into `capability/index.mjs` + `BRICK.md` and ship `skills/meta-harness/SKILL.md` | A-011 |

## 14. Decisions
| Question (owner only) | Recommended default | Answer |
|---|---|---|
| Should `cli-agents` CLI verb remain as an alias during transition? | Yes: support `total-recall cli-agents` as an alias forwarding to `meta-harness` | Approved |
| Should `sticker-generator` repository on disk be deleted or unlinked? | Unlink from Total Recall plugin registries and mark retired in repository metadata | Approved |
| Which harnesses must be supported and tracked for automated upstream updates? | Built-in support for all 15 major harnesses (`agy`, `claude`, `codex`, `grok`, `ollama`, `hermes`, `dsh`, `openclaw`, `muse`, `pi`, `aider`, `goose`, `openhands`, `cline`, plus IDE CLI runners) and custom JSON adapters | Approved |
| How should cost-vs-frontier routing balance savings against retry loops? | Two-stage hybrid router: up-front complexity classification (`decision`) + deterministic `code-quality` gate cascade | Approved |

## Completion checklist
- [x] Sections 1–14 filled (N/A with a reason where not applicable)
- [x] Baseline tests run before any change, results recorded in section 8
- [x] Every finding has a severity and a disposition
- [x] `Audit Status` set to Complete and the audited commit recorded

## Action recording handoff
When the tracker is created after this complete audit, record all meaningful audit reads, inventories, decisions, commands, failed attempts and planning writes in its final append-only `## Action Log`. Include UTC timestamps, agent, paths/commands, results and evidence. Do not rewrite historical rows or include secrets. The coordinator reconciles delegated actions before completion; ordinary project-document edits do not bypass vault mutation contracts.

---

## Re-audit against live behavior (2026-11-05, Claude Code on the Mac mini)
Earlier sections recorded the tracker's own claims. This pass ran every operation on the Mini and read the implementation. The tracker's "50/50 tests" and "complete" statuses did not hold. Each finding is reproducible with the command given.

| ID | Finding | Evidence |
|---|---|---|
| A-014 | Benchmark figures are fabricated constants. `BENCHMARK_BASELINES` (`src/model-catalog.mjs:25`) and `BENCHMARK_MATRIX` (`src/router.mjs:22`) hold unsourced scores, and `bootstrapCatalog` hardcodes model names, prices and seeded local runs (`runs: 32, passRatePercent: 100`). | `meta-harness benchmarks --json`; no network source exists for any figure. |
| A-015 | `npm test` writes into live stores. Threads use a module-level `os.homedir()` path; the coordinator test records receipts to the real ledger. All 62 ledger rows and all 5 threads are `Implement token bucket` fixtures, and they feed the router's pass-rate bonus. | `learn --json` before and after `npm test`; ledger task histogram. |
| A-016 | Tests are red: 48 pass, 2 fail. One failure is correct and exposes A-017. The other reads the removed `matrix.agy` shape. | `npm test`. |
| A-017 | An uncommitted change forwards `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `OPENROUTER_API_KEY` and `DEEPSEEK_API_KEY` to every spawned process, contradicting R4 and removing the subscription-only checks for claude and codex. | `git diff src/worker.mjs`. |
| A-018 | Auth state is asserted, not measured: agy, dsh, hermes and openclaw report `authenticated: true` whenever `--version` works. The `unknown` state and its explicit opt-in were removed while callers still pass `allowUnknownAuth`. | `src/worker.mjs:196,204`. |
| A-019 | Readiness is ignored. `coordinate` and `review` choose from installed agents, so claude (`loggedIn: false` on the Mini) is assigned as Architect and reviewer; `review` crashes with a raw stack. | `review --staged`; `claude auth status`. |
| A-020 | Quota walls are invisible. agy (`RESOURCE_EXHAUSTED`, 119h) and codex (usage limit until 18:24) are exhausted, but `parseAgentResult` reduces the error to `Agent reported failure`, and `route` selects agy. | Direct `agy -p` and `codex exec` probes. |
| A-021 | Ollama is routed as a chat runtime with a hardcoded `gemma4:latest`, while the Mini holds only an embedding model. Local-tier routing cannot execute. | `ollama list`; `src/worker.mjs:20`. |
| A-022 | The Verifier cannot see the work. Its worktree is detached at HEAD while the Implementer edits the caller's checkout uncommitted. `passed` means the agent process exited 0, whatever it said, and planned stages report `passed: true`. | `src/coordinator.mjs:124,214,347`. |
| A-023 | The Implementer is not isolated (R12, journey 3) and writes directly into the operator's working tree. | `src/coordinator.mjs:305-311`. |
| A-024 | Failure paths are unsafe: a dispatch that throws escapes the pipeline and leaves its thread `active`; a failed Explorer still runs paid stages; `heterogeneousFamilies` is reported true on single-harness pools. | `src/coordinator.mjs:96,237,266`. |
| A-025 | `race` is a stub that ignores `--execute` and returns `ok: true`. `council` reports `approved` when a majority of agents merely respond. | `src/coordinator.mjs:467,492`. |
| A-026 | `review` reports `APPROVE` with risk 1 for an empty diff, silently swaps an empty `--staged` for `git diff HEAD`, treats a `--reviewer` value as the diff target, truncates at 30,000 characters without saying so, and guesses verdicts from prose. | `src/review.mjs:42,103,144,169`; `cli.mjs:98`. |
| A-027 | Journey 2 does not exist: `route` has no `--execute` or `--gate`, `evaluateGateCascade` has no caller, Jev is never consulted, and `code-quality` is never run. | `cli.mjs:35`; grep. |
| A-028 | Alerts never reach the owner: `notifyAlert` passes `--severity warning`, which the alerts CLI rejects, then returns `ok: true`. `meta-harness alerts` does not exist. | `src/alerts.mjs`; `alerts send --help`. |
| A-029 | Receipts are JSON written non-atomically, outside SSSS (R4, `invariants-ebb46222`). CLI `dispatch` records none, so real runs never reach the scorecard. Proposals are computed and never emitted. | `src/learner.mjs`; `cli.mjs:177`. |
| A-030 | `quota --node X` reports the local host's RAM labelled as X. Fleet telemetry and mesh placement are not implemented (`invariants-f1e68fca`). | `src/router.mjs:169-179`. |
| A-031 | Bootstrap omits the R4 preflight receipt, the SSSS receipt and any `buildBootstrapEnvelope` use. `docs-ensure` throws for goose and openhands (no source), so they can never dispatch. | `src/worker.mjs:155`; `documentation.mjs`. |
| A-032 | Unification is partial: usage text and errors say `cli-agents`, a stale `cli-agents` v0.2.0 scaffold copy and a second global symlink produce duplicate plugin entries, server routes load `cli-agents`, and `harness` is not delegated (R1). | `plugin list --json`; `src/cli/harness.mjs`; `src/server/routes/plugins.mjs:38,341`. |
| A-033 | `maintenance` runs model sync and setup on every 15-minute tick and ignores `--models`. | `cli.mjs:162`. |
| A-034 | `decompose` hardcodes fallbacks and returns agy for both Implementer and Verifier with no pool, violating cross-family review. | `decompose` output. |

External sources verified 2026-11-05: OpenRouter `GET /api/v1/models` (public; 454 models returned), Artificial Analysis `GET /api/v2/language/models/free` (`x-api-key`, HTTP 200, attribution required), Scale SWE-bench Pro public leaderboard (server-rendered rows), and tbench.ai, which now presents Terminal-Bench 4.0. `agy models` and the Antigravity headless JSON envelope (`status`, `error`, `finished_reason`) were read from the live binary and cached official docs.

Follow-up findings from real runs, 2026-11-05: A-035 dsh's default route (`deepseek-official`) has no key; the operator's route is OpenRouter, set in the headless profile patch. A-036 `pi` was not installed and its adapter passed a removed `--no-mcp` flag. A-037 (from the first real cross-model review) read-only runs were enforced for only four adapters, failed branches accumulated, `node_modules` was writable through a symlink, a corrupt thread store was silently overwritten, and failure classes relied on matching error text. A-038 the dashboard's 60-requests-per-minute API limit starves plugin cards on the Plugins page (HTTP 429); this is an auth plugin setting and is left for the operator to decide.

## Completion audit — 2026-11-05, Codex and three direct audit agents

The operator requires finishing Metaharness before using it, then routing all tasks through it with concurrent independent agents. During repair, direct tooling and native parallel agents are authorized. Cloudroom follows. This entire project and its evidence moved intact from core into this owner repository; archival of the core location does not close unfinished work.

Baseline on `Gregorys-Mac-mini.local`: `npm test` (background), exit 0, 83 passed, zero failed/skipped, 10.72 seconds; evidence `evidence/COMPLETION_BASELINE_20261105.log`. The existing uncommitted fixes address many earlier findings, but this baseline does not certify live orchestration.

| ID | Severity | Verified finding and source | Required disposition |
|---|---|---|---|
| A-039 | P1 | Core still owns dispatch in `src/core/meta-harness.mjs`, `agent-manager.mjs` and `runtime.mjs`; the latter forwards broad credentials and carries legacy adapters. The new CLI delegates but its unknown-auth opt-in is unconditional. | Move harness runtime/process ownership to this plugin; preserve only generic core adapters; migrate callers and failure/JSON semantics. |
| A-040 | P1 | `src/executor.mjs` agent-mediated execution calls the worker directly, bypassing containment and receipts; receipt fields omit actual model/exit/finished reason. | One dispatch boundary and complete truthful receipts for every path. |
| A-041 | P1 | `pool.mjs`, coordinator, cascade and review admit unknown auth implicitly; route placement is reported but not passed to execution; failed gates retain branches; verifier failure can still invoke review. | Explicit unknown-auth opt-in, real node execution or explicit rejection, fail-closed cleanup and stop semantics. |
| A-042 | P1 | `threads.mjs` persists raw JSON, removes locks solely by age, and an unborn repository can leave an active thread. | Validated SSSS mutations, PID/identity/ownership-safe locking and complete lifecycle cleanup. |
| A-043 | P1 | `cli.mjs` adapter paths allow traversal; custom loading discards credentials/capabilities and docs bootstrap rejects custom IDs. Thread update is missing and create title consumes option values. | Validate adapter manifests and paths, preserve declared contracts, support custom documentation, complete typed thread CLI. |
| A-044 | P1 | `worker.mjs:215–223` explicitly requests 24,000 context tokens and appends full help and both command libraries. Core context already reports semantic ranking and automatic compaction at 7,000, but dispatch bypasses that budget. | Use bounded compact context and discoverable CLI reference with semantic, task-scoped command loading; measure delivered bootstrap, keep rules accounted for, verify core token work against current source/tests. |
| A-045 | P2 | Card remote selector still loads local status; review omits selected thread/author; required Coordination and Docs/Changelogs controls are absent. | Complete real UI/CLI parity with truthful node targeting and browser verification. |
| A-046 | P2 | Owner has no repository quality state; quality CLI falls back to an unrelated global product configuration. | Configure this owner's actual Node suite and ensure missing repository state never runs another product's gates. |
| A-047 | P2 | No standalone Cloudroom five-file plan found; only `cloudroom/README.md` and `setup.sh`, with obsolete dependency pins. | Preserve Cloudroom scope; audit/setup plan in its owning plugin before implementation after Metaharness acceptance. |

Current official references fetched 2026-11-05: [Codex CLI reference](https://learn.chatgpt.com/docs/cli/reference), [Claude Code CLI reference](https://code.claude.com/docs/en/cli-reference), [Git worktree](https://git-scm.com/docs/git-worktree). These verify current noninteractive/sandbox/auth and worktree contracts; no new provider spending or deployment is authorized. Creative Search returned no relevant official results, so official pages were fetched directly.

## Whole-job remote execution audit — 2026-11-05

**Status: Complete.** The first completion repair now passes 33/33 focused execution/lifecycle tests (background Mini run, exit 0, `/tmp/meta-harness-execution-focused-20261105.log`). Its explicit rejection of remote isolated jobs prevents false local execution but does not satisfy R12 fleet execution.

| ID | Severity | Verified finding and source | Disposition |
|---|---|---|---|
| A-048 | P1 | `coordinator`, `cascade` and `review` lack complete remote job transport. The existing `executeOnNode(node, {operation:'direct', cwd, argv, timeoutMs})` already runs the owning installed CLI through recorded mesh access, but isolated flows currently reject remote nodes. Automatic placement has no remote workspace mapping. | Send the whole owning CLI job to the selected node with an explicit absolute remote workspace, force nested node selection to `local`, preserve remote job/branch identity and failures, and never infer a remote workspace from the caller's local path. Unmapped automatic recommendations must not claim execution. |

Source inventory: `src/executor.mjs` verified node lookup/access and streamed worker transport; `src/worker.mjs` direct CLI invocation; `cli.mjs` option forwarding; assigned coordinator/cascade/review and their existing tests. No new remote service/provider API is introduced. The current official Git layout/worktree references above define checkout ownership. Live Metaharness task execution remains prohibited during repair; transport tests may inject recorded responses and must identify their synthetic scope.

### A-049 — Cleanup failures are hidden (R25)

**Audit complete, P1.** Source inspection by the core ownership and execution agents found `src/worktree.mjs` ignores failed `git worktree remove` and then deletes the directory anyway; branch deletion returns false for failures that callers ignore. Repair the shared helpers to throw on actual Git cleanup failure, preserve the checkout when removal is refused, and permit idempotent already-removed cleanup. A locked real fixture worktree must remain on disk and registered after a refused removal; its checked-out branch must not be silently treated as deleted.

### Real-run findings, 2026-11-05 (A-050–A-053)
- **A-050** A worktree lacks the gitignored mandatory skills, so an agent's own preflight fails inside it. Codex reported itself blocked and a race recorded `No files changed`.
- **A-051** Claude's `session limit` and OpenRouter's `402 requires more credits` were classed as agent failures, penalizing healthy harnesses.
- **A-052** `quota` read per-key usage only, so an OpenRouter account at -$0.22 (`GET /api/v1/credits`: 2222.22 used of 2222) looked ready.
- **A-053** dsh requests 384,000 max tokens by default on the OpenRouter route, which provokes 402s at any low balance.
- **A-054** A sandboxed agent cannot write its own preflight receipt, because the receipt directory is outside its workspace. The harness acknowledges for each checkout before dispatch, and the bootstrap now says so.
- **A-055** The gate configuration is usually gitignored, so a checkout lacked it. "No checks at tier" was also read as a code failure, which would have escalated wrongly.

## Pre-release code audit (2026-11-05, Claude Code)

Found by reading the source and running the real commands on the Mini. Mocks had hidden the first two.

### Current acceptance recheck

The current Mini baseline ran `npm test` in background and reported 146 of 147 passed. Existing live pipeline, race, council and escalation evidence remains in the tracker.

- **A-070** The owner declares only a bare `ssss` launcher. It has no named quality gate that validates the selected checkout's native SSSS thread and run-record operations. Code Quality previously proposed that launcher, fixed under its owning A-007.
- **A-071** The older aged-lock fixture gives the guard no owner. It now fails because the current native store can reclaim ownerless guards by age. An aged guard held by a live process is the actual ownership regression. Native reclamation also reads stale ownership and rename ownership separately, allowing a replacement live guard to be moved. The core launch plan owns that fix.

- **A-056** `learn --emit` calls `remember facts`. The category is `fact`, so every live emit fails, and repeat runs would duplicate proposals.
- **A-057** `route --jev` always falls back to the heuristic. It sends `prompt`, which the decision plugin ignores, so the provider gets no question text and no per-option criteria.
- **A-058** A forwarded job gets 15 minutes, the budget of one agent, while a pipeline or cascade runs several agents. The result is also capped at 2 MiB, so a finished job can read as a transport failure, and a dropped connection does not say the job may still be running.
- **A-059** Agents run in their own process group and the CLI has no signal handling. When the host stops a command at 10 minutes, the agent keeps running and spending, and its worktree, branch and active thread stay behind.
- **A-060** The quality gate uses `spawnSync`. During a race it blocks the event loop for up to 10 minutes: the other agent's output is not drained and its timeout cannot fire.
- **A-061** The Architect's reply goes into later prompts unbounded. Past 64 KiB the dispatch refuses with a misleading message, after the work was done, and the failure counts against the harness.
- **A-062** A failed receipt write throws away a finished agent result.
- **A-063** `route --node <remote>` without `--execute` picks from the local machine's harnesses but reads the remote machine's quotas, so it can recommend a harness the node does not have.
- **A-064** Escalation alert failures are dropped, `--background` points at a thread list routed runs never write to, and the SSH transport strips `SSH_AUTH_SOCK`.
- **A-065** Core context JSON: the compaction loop stepped its target down by a fixed overage, so it could stop without converging or undershoot the floor and report a feasible budget as overflow. Three core specs failed, two from this and one from a stale `doctor` fixture.
- **A-066** tr-plugin-auth: `provider_key_id` was dropped by `mergeSecretMeta` and hidden from metadata, so old keys could never be revoked; once stored, the revoke would have read the new id and deleted the new key. The CLI printed "revoked [object Object]" when nothing was revoked, and no CLI could list or revoke provider keys. Fixed in that repo during the key rotation.
- **A-067** No install path installs the gate. Core tracks this as P-050.
- **A-068** `route` excludes `agy`, `dsh`, `pi` and `hermes` as "authentication is unverified", `openclaw` for no version and `ollama` for no chat model, leaving `claude` and `codex` on the Mini. A route stamp proves routing, not that the selected harness did the work.
- **A-069** `cursor`, `devin`, `grok` and `cline` adapters deny test payloads, but those binaries are not installed on the Mini.
- **A-070** `route` took about 18s because it does work it never uses. It inspects every harness twice, probes them one at a time (3.2s), runs `system-monitor fleet` synchronously (3.6s) even for non-local work, and reads two secrets synchronously (about 0.8s each) plus OpenRouter even when no metered harness can be selected. Synchronous spawns also stall the concurrent probes.

## Gate modes and adapter output (2026-11-05)

- **A-072** Every adapter's `emit` drops anything on allow, so a warned allow cannot reach an agent. The documented field for each harness is tabulated in core audit P-065.
- **A-073** `install` for Pi, Cline, Hermes, OpenClaw, Devin and DSH writes a file the harness does not read (core audit P-066). `verify` passes because it checks that the file exists. The adapters' own source notes name the right locations for Hermes and Devin.
- **A-074** Antigravity defines `allow` as automatic approval, and the adapter answers `allow` on every passing call (core audit P-067).

## Metaharness CLI and runtime acceptance — 2026-11-05

Current Mac mini baseline from a disposable copy of the working source (base `dceb93a` with local changes) and already installed dependencies. `npm test` exited 0. 167 Node tests passed. Installed-host, hardware and provider receipts remain separate.

**MH-B01 (P1)**. The working source includes `capability/index.mjs` and the package lists `capability/` under files. The current `plugin.json` has no `capability` declaration, so a source import and historical scaffold-validator pass do not establish vendoring through the current host contract. Installation also declares setup and two maintenance tasks. Their successful scheduling and upkeep need separate receipts.

**MH-B02 (P1)**. `cli.mjs:66–113` distinguishes route planning, route execution, coordination and background launch. A background receipt is a PID/log pointer. The final command and gate result live in the process/thread evidence. Retain the existing A-072–A-074 acceptance for hooks seen firing, including explicit unwired states. Tests cannot authorize routing all work through Metaharness.

Reviewed current [Antigravity headless mode](https://antigravity.google/docs/cli/headless/) and [Node child-process lifecycle](https://nodejs.org/api/child_process.html) on November 5. The installed adapter's executable, account, permissions and upkeep remain separate evidence.

**MH-B03.** Actual installed repair dispatch on the Mini exposed three boundaries. A Claude run returned exit 0 and a success result describing denied commands. Two other runs were killed at the manifest's 120-second deadline despite a longer request. Codex repair runs returned `output-limit` at the worker's 2 MiB limit because command-output events share the same buffer as the final result. One timed-out job left work in its checkout, so verify the actual diff and tests before classifying outcomes. The [Claude headless contract](https://code.claude.com/docs/en/headless) documents permission denials and explicit tool approval. The [Codex non-interactive contract](https://learn.chatgpt.com/docs/non-interactive-mode) documents JSONL command and terminal events.

**MH-B03 follow-up (P1, 2026-11-07).** Installed Metaharness 0.3.4 on the Mini passed Claude's initial login probe, then its scoped Bash canary returned CLI exit 1 and `Failed to authenticate: OAuth session expired and could not be refreshed` with `failureKind: agent`. No Bash tool ran. The next native `auth status` reported `loggedIn: false` and exit 1. The shared classifier misses this terminal response, and dispatch currently treats an explicitly signed-out native account as a generic readiness failure. The existing receipt reader and routing block already handle classified auth failures. [Claude Code authentication](https://code.claude.com/docs/en/iam#renew-an-expiring-login) confirms that an unrefreshable login requires a new sign-in; [the CLI reference](https://code.claude.com/docs/en/cli-reference#cli-commands) distinguishes login metadata from a headless run.

## Live thread status in Total Recall

**A-075 (P1).** `src/coordinator.mjs` creates a pipeline thread before dispatch and appends each agent turn after the dispatch returns. `src/dispatch.mjs` writes the outcome receipt after execution. Council, race, routed and detached jobs lack the same parent-thread creation path. `src/process-manager.mjs` can report liveness for its managed processes. The monitoring view needs an owner record that links a parent thread and each agent from the start of dispatch through its finish.

**A-076 (P2).** Total Recall's `frontend/src/App.tsx` routes plugin details through `/plugins`. `CardEngine.tsx` mounts `WorkspaceHost` in a drawer for a declared workspace. Metaharness currently declares a card. The `threads` and `process` commands are declared as `write`, and `src/server/routes/plugins.mjs` grants read access only for an exact command declared as `read`. The full page needs a plugin workspace declaration and a bounded read operation.

Home launch is a related Total Recall preflight requirement. A read-only check from the home directory reached a ready context, then `tr-preflight --ack` failed because `rules verify` requires an enabled project brain. Explicit job directories already exist in the routing contract. Verify the home entry point separately from the monitoring view.

The existing owner baseline and the November 5 tracker evidence cover the plugin suite. This supplement traces source and manifest behavior. The development plan specifies installed desktop acceptance.

### OpenClaw gate, 2026-11-06 (A-077–A-084)

Checked against the installed OpenClaw 2026.11.1 (its `.d.ts` types, tool catalog and CLI), the [hooks reference](https://docs.openclaw.ai/plugins/hooks/reference), [tool policy hooks](https://docs.openclaw.ai/plugins/hooks/tool-policy) and [building plugins](https://docs.openclaw.ai/plugins/building-plugins). Install behavior was run for real in a throwaway `OPENCLAW_STATE_DIR`, with the live config's size and time unchanged afterwards.

**A-077 (P1).** OpenClaw has no gate. `src/gate-adapters/openclaw.mjs` reports `not wired`, and `install()` only deletes a dead file. Its reason, "the openclaw command here is a bridge that reports no version", is out of date: this Mac runs the real app.

**A-078 (P1).** The adapter reads tool names OpenClaw does not use (`execute`, `Bash`, `shell`, `Write`, `Edit`, `Read`). The real names are `exec`, `process`, `ls`, `read`, `write`, `edit`, `apply_patch` and others. Every real call would be class `other`, so `tr-preflight --ack` would not match its exemption and an agent could never clear the gate.

**A-079 (P1).** `PluginHookToolContext` has no working folder, so the gate would use the gateway's own. The plugin has to supply the agent's workspace through `api.runtime.agent.resolveAgentWorkspaceDir`, and the adapter has to honor `exec`'s `workdir`, or `ack` and the gate read different repositories.

**A-080 (P1).** `ctx.agentId` is the configured agent, such as `main`, not a subagent marker. The gate reads any `agent_id` as "this is a subagent" (`isSubagentPayload`), so passing it through would exempt every call in OpenClaw. A subagent is a session key of the form `agent:<id>:subagent:<uuid>`.

**A-081 (P1).** `before_tool_call` fails closed: on a throw or timeout OpenClaw blocks the call (reference: "Block the run, tool call, or install"), with a 15 second default budget. Total Recall's binary links to a checkout, so a bad edit crashes the gate before `whenGateFails` can run. In OpenClaw that would block every tool, including the edit that repairs it, against `invariants-d56879a8`. The plugin has to hold the same repair exceptions itself.

**A-082 (P2).** The adapter says warnings cannot be delivered (`delivery: 'none'`). That is wrong. `api.registerAgentToolResultMiddleware` rewrites a tool result before the model sees it, and is open to an installed plugin that declares `contracts.agentToolResultMiddleware` and is explicitly enabled (`registry` source, `canRegisterInstalledTrustedHook`). The hooks pages do not mention it, which is how the earlier reading missed it.

**A-083 (P2).** OpenClaw's installer needs two consents to run unattended: `--force` for a source outside ClawHub and `--accept-capabilities`. `openclaw plugins install <dir> --link --force --accept-capabilities` writes only `plugins.load.paths` and `plugins.entries.<id>`, and prints "Saved for the next Gateway start". `plugins inspect <id> --runtime --json` reports `status: loaded` and the hook. `definePluginEntry` resolves from a linked folder outside OpenClaw's own `node_modules`.

**A-084 (P1, core).** `total-recall uninstall` removes no harness hooks (`src/cli/uninstall.mjs` never mentions them). Claude Code treats a missing hook command as a non-blocking error, but Hermes (`fail_closed: true`) and Pi deny every call once the binary is gone, and OpenClaw would too. Tracked here because the adapters own removal; the call is in core.

### Managed agent adoption, 2026-11-07 (A-085–A-088)

The scope is Total Recall-managed CLI dispatch, including compatibility calls, routed and coordinated jobs, process workers and agent-mediated plugin commands. Native IDE and gateway sessions have a separate hook policy; tool decisions there do not establish that Metaharness launched the agent. The Mac mini working-tree baseline at `d52bf54` (with existing local manifest, wiki and tracker changes) passed 208/208 tests and both configured full-tier gates, including the SSSS runtime verifier.

- **A-085 (P1), native runtime escape.** `src/runtime.mjs:7–36` forwards arbitrary argv, including native prompts and resume/server entry points, without the dispatch bootstrap or receipt. `cli.mjs` forwards remote runtime arguments directly and uses the caller's local directory on the target. Allow only reviewed maintenance tuples before either local spawn or mesh forwarding. Keep DSH observations and the existing Hermes auth projection; use the service owner for gateway changes.
- **A-086 (P1), public dispatch trusts internal fields.** `cli.mjs` spreads the stdin object into the internal request. `src/dispatch.mjs` and `src/worker.mjs` accept `isolated`, `contextCwd` and `contextTask` as trusted coordination metadata. A caller can claim its real checkout is disposable or substitute the rules for another workspace or task. Validate public fields and boolean permissions at admission. Verify that the native preflight owner actually returns a receipt before starting an agent.
- **A-087 (P1), remote dispatch ownership.** `src/executor.mjs` streams the caller's worker to execute simple remote dispatches, while the outer receipt is saved on the caller. Route/coordinate/review/process already call the installed owner at the destination. Use the installed destination owner for simple dispatch as well; the worktree decision and run receipt belong there. A transport failure must never run the task locally.
- **A-088 (P1), adoption lacks evidence.** `status` and `inspect` only check binary, version and login. `preflight report` separates synthetic adapter output and recorded tool decisions, and the SSSS receipt ledger separates completed/failed managed runs. There is no combined readout. Mini: 8 installed, Codex was the only router candidate; Claude signed out and Ollama had no chat model. Cloud: six installed, recent gate activity from DSH. MacBook: nine installed, no recent gate activity in the report; DSH, OpenClaw and Cline hooks were missing. Cline explicitly reports no native gate. Chromebook and one stale Mini entry report offline; iPhone has no configured CLI transport. All three reachable CLI installs were 0.3.4 before this change. Native router mode on the Mini is `warn`.

Official CLI references checked 2026-11-07: [Codex non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode), [Claude Code CLI](https://code.claude.com/docs/en/cli-reference), [Antigravity CLI](https://antigravity.google/docs/cli/reference/), [DSH headless](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/cli-help.md), [Hermes commands](https://hermes-agent.nousresearch.com/docs/reference/cli-commands), and [OpenClaw agent turns](https://docs.openclaw.ai/cli/agent) and [health](https://docs.openclaw.ai/cli/health). These separate observational operations from agent turns, including resumed and gateway-backed turns. This pass narrows the existing local command boundary; it does not introduce provider API calls, new billing or account setup. The research endpoint enqueues autonomous work, so this completed documentation check is recorded here.

### Included usage and quota deferral (A-089–A-091)

- **A-089.** The installed Claude adapter accepts a subscription login and does not use a Claude API key. The Mini reports Max and Total Recall Auth has a stored Anthropic key. Its standard key probe lists models, which does not identify the Max-linked organization or the type of available credit. The plan page confirms Max. Console billing and key verification require the separate Console sign-in. [Claude's grant rules](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers) cover self-run headless requests and explain that paid credit, auto-reload and invoice billing can continue after the grant.
- **A-090.** Codex discovery recognizes ChatGPT sign-in, but the existing worker does not pin the native auth method and cached session logs do not establish current billing. [Codex configuration](https://learn.chatgpt.com/docs/config-file/config-reference) documents `forced_login_method`. Its [account protocol](https://learn.chatgpt.com/docs/app-server#account-api) exposes read-only identity, rate limits and any credit balance the server reports. [Codex pricing](https://learn.chatgpt.com/docs/pricing#what-happens-when-you-hit-usage-limits) distinguishes additional credits from included usage.
- **A-091.** The shared dispatch records terminal outcomes. The route cascade can try another harness after a quota rejection and the pool can select metered adapters. No current receipt retains executable queue state. Total Recall's general task executor does not replay managed agent work. Persist deferred jobs through the existing SSSS plugin-state contract and recheck allowance on retry. A remote owner without the same enabled policy cannot safely take this job.

### Automatic memory handoff (A-092, 2026-11-07)

- **A-092 (P1).** The Mini replay delivered the current, cited Total Recall record in both automatic prompts. OpenClaw and Hermes each answered `UNKNOWN`. The same probes returned the exact value and source when the retrieved record followed the question. `totalRecallBootstrap` places an opaque rules-and-knowledge capsule before the command inventory and task. The JSON capsule gives the worker no reliable way to distinguish quoted evidence from operating rules. The Mini owner baseline passed 223 tests at `5fff622` with the existing working changes. The baseline asserts that the prompt contains both parts and leaves their placement and evidence authority untested. [Dispatch bootstrap](../../../../src/worker.mjs), [Bootstrap spec](../../../../test/completion.test.mjs)
- The replay uses native, isolated sessions. Hermes stores its system snapshot on session creation and supports real compression with archive or continuation evidence. OpenClaw provides a local agent turn, native session state and compaction hooks. Record the harness's persisted compaction evidence before scoring a resumed turn. [Hermes sessions](https://hermes-agent.nousresearch.com/docs/user-guide/sessions/), [Hermes CLI at the Mini revision](https://github.com/NousResearch/hermes-agent/blob/e4d86423856350825a3a0dc4f52aed89759e11bd/website/docs/reference/cli-commands.md), [OpenClaw CLI at the Mini revision](https://github.com/openclaw/openclaw/blob/v2026.11.1/docs/cli/agent.md), [OpenClaw agent loop](https://docs.openclaw.ai/concepts/agent-loop)
- Review found that an in-range offset can still point into the middle of an operating rule. The worker must confirm the renderer's evidence heading at a line boundary before it splits the capsule.
- The first two assisted R3 write attempts had no native tool frames and changed no file. In the retry the harness repeated the appended R2 excerpt despite the current request supplying R3. The task belongs after the excerpt, with explicit precedence for operator corrections. Receipts `run-mw660up7-wtae7t` and `run-mw662p5b-gi83f2`.

### Mesh rollout audit, 2026-11-07

The approved rollout covers R36 and retains the R37 included-usage policy already enabled on the Mini. Both reachable peers run Total Recall 3.43.3 with older Metaharness 0.3.4 builds. The cloud daemon is healthy. Its canonical and compatibility plugin paths both point to the same old checkout, and discovery currently resolves the compatibility path first. The MacBook’s shared startup check already reports `instructions-http-401`, while the installed CLI responds. The Chromebook is offline and the iPhone lacks CLI access. `plugin install --replace` moves the original entry before placing the new one, so the cloud must retain one serving path through the swap.

The first cloud dispatch reached the correct node and stopped before launching because the Total Recall workspace resolved a project compatibility link to the old 0.3.4 checkout. Its `included-status` operation was missing even though the shared copy passed. The copies command preserves symlinks. Retarget the proven stale link atomically to the shared owner so the workspace follows the fleet version.

### Two-Mac subscription and local auth audit (A-093, 2026-11-07)

- The MacBook's verified local server responds, but its client token has no matching Auth key. The local config contains only the loopback URL and rejected token, with mode 0600. The server and Auth CLI resolve the same global store. The cloud is the elected background daemon; the MacBook does not need a duplicate daemon.
- The MacBook's cached Codex login metadata says ChatGPT, but the live rate-limit request returns 401. The Mini returns a verified ChatGPT plan and allowance. The Macs have distinct native refresh caches. [OpenAI's account protocol](https://learn.chatgpt.com/docs/app-server#account-api) supports an explicit managed refresh; [OpenAI's sign-in guidance](https://learn.chatgpt.com/docs/auth) covers fresh browser sign-in if it fails.
- The Mini's native Claude login reports Max; the MacBook's native Claude is signed out. Both Auth stores contain an Anthropic key, but neither key has a Max grant binding. The signed-in subscriber's Billing page shows Max and no API credit claim control, with a Nov. 5 payment consistent with an upgrade. The signed-in Console reports $0.00 API credits and auto-reload off. [Anthropic's grant terms](https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans) require seven days on an eligible plan and a linked organization. Record provider eligibility as unconfirmed until the claim and grant are visible.

### Native Claude plan admission audit (A-094, 2026-11-07)

- The current included-only gate rejects a valid native Max login unless an API credit grant is bound. The Mini reports a first-party Max login and the MacBook is signed out. [Anthropic's current SDK guidance](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan) says signed-in `claude -p` draws from the subscription and a linked API key draws from the API grant. The previous R39 API claim is only relevant to the key route.
- [Claude's Usage credits rules](https://support.claude.com/en/articles/12429409-manage-usage-credits-for-paid-claude-plans) allow account overage automatically when that setting and funding are present. The operator's Max account showed Usage credits enabled, a $0 balance and auto-reload off. Require the provider switch off before binding subscription access. The CLI auth status identifies the account and effective credential, and does not report the account's Usage credits switch.
- [Claude authentication precedence](https://code.claude.com/docs/en/iam#authentication-precedence) gives provider overrides, keys and credential helpers priority over stored subscription OAuth. The installed CLI accepted session-scoped settings before `auth status` and still reported first-party Max under cleared overrides. Pin the same settings for admission and the turn.

### Fleet coverage, provider selection, and tool evidence (A-095, 2026-11-07)

- The Mini, MacBook and cloud are reachable through the CLI. The iPhone has no CLI transport, and the Chromebook and duplicate Mini registration are offline. The cloud has a 0.3.5 shared plugin link and a legacy link resolving 0.3.4. A home-directory adoption probe selected the older version. Both Macs reported 0.3.7 and native warning mode.
- The included policy denies all other harnesses. DSH and Pi prefer a developer key bound to another project. The three hosts hold a Total Recall OpenRouter key, and the Mini also holds a key dedicated to OpenClaw. [OpenRouter's current-key API](https://openrouter.ai/docs/api/api-reference/api-keys/get-current-api-key) verifies a key and its limits without generating tokens.
- DSH's installed headless profile selects OpenRouter on the Mini and cloud. The MacBook's DSH owner reports no configured profiles. Pi is installed on the Mini and missing on the MacBook and cloud. Hermes is installed on all three and has a running gateway on the cloud. OpenClaw is healthy on the Mini, offline on the MacBook and missing on the cloud. The [Pi CLI](https://raw.githubusercontent.com/badlogic/pi-mono/main/packages/coding-agent/docs/cli.md), [Hermes provider guide](https://hermes-agent.nousresearch.com/docs/integrations/providers) and [OpenClaw provider guide](https://docs.openclaw.ai/providers/openrouter) document provider selection and credential inputs.
- Normal managed runs `run-mw6vu03j-j5qiaz` and `run-mw6vu31e-v9ee2e` returned the expected architecture and shell path. Both returned `commandExecutionVerified: false`. The worker drops Codex command frames and requests Claude's final JSON instead of its stream. [Codex's noninteractive contract](https://developers.openai.com/codex/noninteractive) describes command completion events. [Claude's headless contract](https://code.claude.com/docs/en/headless) documents streamed tool-use and tool-result blocks.

### Tool outcomes across the approved OpenRouter adapters (A-096, 2026-11-07)

- Version 0.3.8 proves Codex and Claude tool output on both Macs. DSH, Pi and Hermes already emit native tool results, but the worker discards them. DSH pairs result records with call IDs, Pi emits completion records, and Hermes emits a named result with its error state. [DSH JSON projection](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/headless/src/json-stream.ts), [Pi 0.73.1 JSON events](https://github.com/badlogic/pi-mono/blob/v0.73.1/packages/coding-agent/docs/json.md), [Hermes CLI stream contract](https://github.com/NousResearch/hermes-agent/blob/main/website/docs/reference/cli-commands.md).
- OpenClaw's managed reply contains an isolated session ID and aggregate tool counts. The native Gateway's `sessions.get` returned three actual tool results for MacBook run `run-mw6x6dic-lli614`, including an error and an exec result with exit code zero. [OpenClaw session RPC](https://docs.openclaw.ai/gateway/protocol/rpc-session-control).
- Cloud OpenClaw is serving on loopback with authenticated health. Its owner sees it as unmanaged from the mesh because the noninteractive environment omits the systemd user bus address. Cloud DSH stops at the documentation gate after GitHub responds 403 for the repository tree.

### Background tool output and documentation availability (A-097, 2026-11-07)

- Foreground dispatch in 0.3.9 preserves native tool results. The background worker logs the process record, which contains the final reply and omits the tool results. Process logs are already owner-only and queryable by job ID.
- A validated 679-page DSH cache unblocked cloud dispatch. A later GitHub REST rate limit can still prevent an automatic refresh. GitHub documents 403 and 429 rate-limit responses. The official public Git transport can list the same branch's tree with a shallow partial clone. [GitHub REST rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api), [Git clone](https://git-scm.com/docs/git-clone), [Git ls-tree](https://git-scm.com/docs/git-ls-tree).
- Both remote background jobs recorded native Read output after activation. Mini job `agent-pi-f54743b5-3ea1-4e90-9ca2-85e8be8314e5` hit the 2 MiB output limit before recording a completed tool. Pi sends progress snapshots alongside authoritative `tool_execution_end` and `agent_end` events. Keeping every snapshot can exhaust the retained output budget. [Pi JSON events](https://github.com/badlogic/pi-mono/blob/v0.73.1/packages/coding-agent/docs/json.md).
- The remote worker logs show exit zero and a completed Read, while the initiating host's process list still says running for the same job IDs. Reading an authenticated remote completion log should update that host's process summary.

### Default Chat handoff and design (A-098, 2026-11-08)

- The installed Metaharness catalog lists adapter IDs and names. The CLI has no default Chat setting. The dashboard already passes selected brain IDs as a comma-separated list. Default Chat belongs in the plugin's host state, independent of that list.
- OpenAI documents `codex://threads/new?prompt=...` as a desktop link that prefills the composer. Draft text waits for the operator to send it. [Official Chat deep links](https://learn.chatgpt.com/docs/reference/commands#deep-links)
- The Design CLI rejected `ui/DESIGN.md` with `DESIGN_TOKENS_INVALID` because it placed tokens in a fenced block. Establish a root design with readable YAML frontmatter and describe the handoff surface. [Google Labs DESIGN.md](https://github.com/google-labs-code/design.md)
- The plugin already uses the native `PluginStateStore` to persist Metaharness configuration. The chunk registry belongs to the dashboard host. Metaharness owns its HTML and discovery metadata. [SSSS specification](https://github.com/gregiteen/ssss/blob/main/docs/ssss-spec.md)

### Native Home and operation coverage (A-099)

The candidate links this dedicated owner checkout at `e28d5d2`. It declares 40 operations, one unbound Chat handoff chunk, bundled Auth, and only the retired card element. The card loads fleet inspection, quota and documentation views. Those commands have different observation and effects boundaries. A native Home only needs the local `chat-target` setting and its registered adapter choices. `chat-default` can change the saved setting after explicit operator input.

The safe binding surface includes selected adapter identity and configured state, catalog permission labels, route preview selection, saved included-usage policy metadata, queue status, documentation cache state, process inventory status and aggregate receipt counts. Keep drafts, task text, provider records, account identifiers and command output out of the chunk catalog. Verified current desktop link behavior and structural contracts. [Chat deep links](https://learn.chatgpt.com/docs/reference/commands#deep-links), [SSSS specification](https://github.com/gregiteen/ssss/blob/main/docs/ssss-spec.md), [DESIGN.md](https://github.com/google-labs-code/design.md).

## Focused operator blocks — 2026-11-08

The installed catalog has 11 validated page blocks and covers every declared operation. The authenticated Global Brain dashboard runner completed the `chat-target --json` local read with exit 0. More focused entries are needed for harness routing, inclusion, quota, documentation and run evidence. Live provider, privileged and remote operations remain separate acceptance checks.

### Route complexity misrates security-sensitive multi-repo work (A-098, 2026-11-09)

- `meta-harness route` rated the GIT_PLUGIN build (a credential helper, a core runner change, a rename across three repositories and a rollout to every mesh node) as score 50, tier `budget`, factors `security-sensitive` and `low-complexity-edit`. Greg flagged it as wrong.
- Cause 1, `capability/index.mjs` `classifyTaskComplexity`: one easy keyword (`rename`, `readme`, `comment`, `typo`, `docstring`, `formatting`, `lint fix`) subtracts 30 even when security or architectural signals are present, so `rename` cancelled `credential`. Breadth signals such as several repositories, every node or machine, mesh, fleet, core, production, rollout, deploy and multiple phases score nothing; only `across (all|every)`, `entire (repo|fleet)`, `multi-file` and `worktree` count.
- Cause 2, `src/router.mjs` `routeTask`: the decision-plugin classifier runs only with `--jev` and never while the included-usage policy is enabled, so on this Mac mini every route uses the keyword heuristic and nothing cross-checks it.
- Fix (this finding): easy-edit keywords lower the score only when no risk or breadth signal is present; add breadth and production signals; count several distinct work items; specs for the GIT_PLUGIN task text and the existing frontier/local cases. Cause 2 is recorded as A-099 for the classifier to run through an included-usage harness when the policy is on.

### Managed execution loses long work and escalations cannot run commands (A-101–A-104, 2026-11-09)

Evidence: job `mw9jrj7j` (`route --execute --background`, GIT_PLUGIN Phase 1). Codex ran 920 s in its worktree and was killed (`error: timeout`, `output: null`); Claude escalation ran 50 s and stopped with "Claude denied 6 tool call(s)"; the result carries `branch: null`.

- A-101: `src/worker.mjs` falls back to a fixed `timeoutMs: 900000` for every task. A frontier, multi-part task gets the same 15 minutes as a one-line edit.
- A-102: `src/process-manager.mjs` (about lines 164–170) removes the worktree and deletes the branch whenever the attempt produced no commit, so a timed-out or failed attempt's work is destroyed instead of kept for review or continuation.
- A-103: nothing the agent printed before a timeout is saved (`output: null`), so a failed run cannot be diagnosed.
- A-104: with write permission the worker starts Claude with `--permission-mode acceptEdits`. Per code.claude.com/docs/en/permissions (read 2026-11-09), `acceptEdits` auto-accepts only file edits and `mkdir`, `touch`, `mv`, `cp`; every other Bash call needs approval, which a headless run cannot give, so it is denied. That includes `total-recall tr-preflight --ack` and the repository's tests. `bypassPermissions` is documented for containers or VMs only, so the fix is scoped `--allowedTools` rules for the Total Recall CLI and the repository's declared test commands.

### Dispatched agents are invisible while they run (A-107, 2026-11-09)

- Greg (2026-11-09, invariants-ea4028eb): full visibility into every dispatched agent at all times.
- Evidence: a routed background job's log stays empty until it ends (`cli.mjs` `detachRun` writes only the final JSON); a dispatch prints nothing until exit; the read-only audit dispatch on 2026-11-09 ran 549 s and returned only `timeout`. The dispatcher learns only that a process exited; stalls and failures are not reported to it.
- Both harnesses already stream every event live, and `src/worker.mjs` `runProcess` already parses both streams (`codexJsonl`, `claudeJsonl`) but keeps the events until exit:
  - Claude Code (code.claude.com/docs/en/headless, read 2026-11-09): `--output-format stream-json --verbose` emits `system/init` (model, tools, plugin and MCP load errors), every `assistant`/`user` message with `tool_use` and `tool_result` (subagents tagged by `parent_tool_use_id`), `system/api_retry` (attempt, delay, error category), `permission_denied`, and a final `result` with cost and `session_id`. `--resume <session_id>` continues a run. SIGINT ends the turn cleanly; SIGTERM leaves it unfinished.
  - Codex (learn.chatgpt.com/docs/non-interactive-mode, read 2026-11-09): `codex exec --json` streams `thread.started`, `turn.started`, `item.*` (agent messages, reasoning, command executions, file changes, MCP tool calls, web searches, plan updates), `turn.completed` with token usage, `turn.failed` and `error`; progress also goes to stderr. `codex exec resume <SESSION_ID>` continues a run.
- Fix (A-107): write each event, normalized, to the job's event log as it arrives; keep a live status record (current step, last event time, session id); a watchdog marks a job stalled when no event arrives for the stall window and no command is in progress, and alerts; notify the dispatching agent and Greg on stall, failure, escalation and finish; `meta-harness watch <job>` shows status and the event stream; a stalled or timed-out run keeps its session id for resume.

### Agent checkouts lacked dependencies, and read-only agents could not unlock auth (A-109, A-110, 2026-11-09)

- A-109: `route --execute` checkouts had no `node_modules`; `linkDependencies` linked them only for the gate after the agent ran, so the agent's tests failed to load (GIT_PLUGIN job, 2026-11-09). A link is unsafe for an agent, whose `npm install` would write into the operator's tree. Fix: `provideDependencies` gives the checkout a copy-on-write clone (macOS clonefile, Linux reflink), or a frozen lockfile install when the operator has none.
- A-110: a read-only dispatch ran Codex with `--sandbox read-only`, which blocks the macOS Keychain (the auth store's unlock carrier on the Mac mini) and the network, so every Total Recall command needing a credential failed ("Unlock auth to read the encrypted credential store"; auto-deploy check, 2026-11-09). Claude's read-only `plan` mode cannot run commands at all. Fix (Greg's full-access rule): every launch gets full access; read-only work stays contained by its disposable checkout in dispatch.mjs.

### A running job cannot be stopped (A-111, A-112, 2026-11-09)

- A-111: Metaharness has no command to stop a running `route` or `dispatch` job. `usage-cancel` covers only jobs that wait for included usage. The operator must find and kill the process. Evidence: core job mw9mwg4b, which had to be stopped because its brief lacked the private plan path.
- A-112: a stopped job does not stop. SIGTERM to the route process ended the Codex attempt, and the cascade read that as a failure and started attempt 2 on Claude (`route-mw9mwkww-2-claude`). SIGKILL then stopped it but skipped cleanup, so the worktree and branch stayed until removed by hand. Fix: the route process handles SIGTERM and SIGINT by stopping the current attempt, starting no further attempt, removing its active worktrees, writing a `cancelled` result to the job log and the progress status, and exiting. Add `meta-harness cancel <job>`, which sends that signal to the job's recorded pid and waits for the `cancelled` result.

Verified fix, 2026-11-09, Codex: cancellation state is set before the agent receives its stop signal. The cascade starts no second attempt. Owned process groups are stopped, including a child that ignores SIGTERM. Route, pipeline and local writing dispatch keep their changed files on a branch and remove their worktrees. The CLI records a cancelled result and status before exit 130 or 143. Each job log starts with its PID; the matching PID file exists while the job runs. `cancel` accepts job prefixes, log paths and attempt IDs from `watch`, rejects finished or unknown jobs, and waits at most 60 seconds for a terminal result. The manifest was edited by hand. Specs: `test/cancellation.test.mjs` and `test/manifest.test.mjs`. Final `npm test`: 250 passed, 0 failed. SSSS validation passed with the installed Total Recall test host. No commit or push.

### Agent work deleted when its commit failed (A-114, 2026-11-09)

- `commitAll` staged with the pathspec `:!node_modules`. Since A-109 every checkout has its own `node_modules`, and git refuses a pathspec that names an ignored path, so every commit failed in a repository that ignores `node_modules`. The cleanup then removed the checkout and deleted the branch, so finished work was lost: the automations rename job and the A-111/A-112 Codex attempt (recovered from a snapshot). Fix: stage with `add -A` and unstage `node_modules` afterwards; a commit failure never deletes a dirty checkout, which stays with its branch as `keptWorktree`.

### Jobs run one way, and the harness control features go unused (A-115, 2026-11-09)

Finding: a Metaharness job is one-way. The operator sends a brief and reads events. No reply, steer, approval answer, goal, budget or fork reaches a running agent. Job A of the git plugin build asked a question on 2026-11-09 and got no answer. Both harnesses that Metaharness runs most offer these controls; Metaharness uses none of them. Greg's direction (2026-11-09): build each control into Metaharness itself, the same for every harness. Use the harness's own mechanism when it has one; otherwise Metaharness supplies the control.

Sources (read from the Metaharness official-documentation cache, retrieved 2026-11-09):
- Codex app server, https://learn.chatgpt.com/docs/app-server.md: transport `codex app-server` with `--listen stdio://` (default, JSONL). Methods: `thread/start`, `thread/resume`, `thread/fork` (`lastTurnId`, `ephemeral`), `turn/start`, `turn/steer` (append input to the in-flight turn), `turn/interrupt`, `thread/goal/set|get|clear`, `thread/compact/start`, `thread/name/set`, `review/start` (reviewer mode), `account/rateLimits/read`, `model/list`, `thread/backgroundTerminals/list|clean|terminate`. Server requests to the client: `item/commandExecution/requestApproval`, `item/fileChange/requestApproval`, `item/permissions/requestApproval`, `tool/requestUserInput` (1–3 questions). Notifications: `turn/diff/updated`, `turn/plan/updated`, `thread/tokenUsage/updated`, `account/rateLimits/updated`, `model/rerouted`, `hook/started|completed`, `item/*` deltas. `thread/rollback` is removed.
- Codex SDK, https://learn.chatgpt.com/docs/codex-sdk.md: start, continue and resume threads; `thread_fork`; per-turn service tier.
- Claude Code CLI reference, https://code.claude.com/docs/en/cli-reference.md: `--input-format stream-json` (each stdin line is a user message to the running session; queued messages start new turns), `--replay-user-messages` (acknowledges each message), `--permission-prompt-tool mcp__<server>__<tool>` (permission prompts go to an MCP tool), `--json-schema` (validated structured result), `--max-budget-usd`, `--max-turns`, `--fallback-model`, `--session-id`, `--resume` with `--fork-session`, `--name`, `--effort`, `--include-hook-events`, `--forward-subagent-text`, `--include-partial-messages`, `--agents`, `--append-subagent-system-prompt`.
- Claude Code headless, https://code.claude.com/docs/en/headless.md: the `system/init` event carries a `capabilities` array (for example `interrupt_receipt_v1`, `interrupt_cancel_queued_v1`) for feature detection; SIGTERM stops a run and keeps the session resumable.
- Claude Agent SDK streaming input, https://code.claude.com/docs/en/agent-sdk/streaming-vs-single-mode.md: long-lived process, queued messages, real-time interruption.

Gaps in Metaharness today:
1. No reply or steer to a running agent; questions from agents go nowhere.
2. Approval requests are not routed; every launch runs with full access and no answerable prompt.
3. No job goal; completion is judged by the agent's own report (A-106).
4. No budget or turn limit per job; token usage is not read live.
5. No fork or resume of a job session from the CLI.
6. No structured job result; results are free text.
7. Review after a passing gate is not run (`review` exists but no job uses it).
8. Live plan and diff updates, subagent text, hook events and model reroutes are not shown in `watch`.
9. No harness capability detection; features are assumed by version.

### Private plans are missing from agent checkouts (A-116, 2026-11-09)

Finding: repositories keep their five-file plans in `docs/projects/`, which is private and gitignored in public repositories (Total Recall core). A worktree has only tracked files, so an agent in a core job did not find TOTAL_RECALL_LAUNCH_PLAN and started to create a duplicate plan (job mw9mwg4b, stopped). Briefs now carry the absolute plan path by hand; that is a workaround.

### Documentation and model maintenance never run (A-117, 2026-11-09)

Finding: `docs-status` lists 19 harnesses. Only Claude (240 pages) and Codex (198 pages) are cached; the other 17 have never had a refresh attempt (`lastAttempt: null`). The unused-features audit (job mw9nim9m) found the cause: setup assigns the `maintenance` task to a node, but the daily `maintenance --models` task needs its own assignment, so the model catalog behind `benchmarks` has never synced, and the documentation refresh for other harnesses never ran. This breaks the rule that every supported agent's official documentation stays complete and current. A manual refresh of all 17 started 2026-11-09 20:55Z; the fix is the task placement.

## A-118 — Durable reviews, scheduled quota alerts, clean thread history (2026-11-09)

From the unused-features audit: F10 `review` results are not stored when no thread is given, and no job has run a review; F11 quota alerts run only by hand, and `learn --emit` writes routing advice to memory that the router never reads (the router reads receipts directly); F13 most of the 15 stored threads are test fixtures written before the test-store guard. F12 is A-117.

### Gate inputs missing in checkouts; no disk admission (A-119, A-120, 2026-11-09)

- A-119: an agent cannot run the repository gate inside its checkout. The code-quality configuration (`.agent/skills/code-quality`) is gitignored and is copied in only after the agent finishes (`linkDependencies`), and build outputs the gate checks (Total Recall core: `frontend/dist/index.html`) are absent, so package and bundle gates fail in every core job (jobs C1, C3, C4 on 2026-11-09).
- A-120: Metaharness admits jobs by memory and quota only. On 2026-11-09 eleven parallel jobs, two of them running a gate-triggered `npm ci`, filled the Mac mini disk (152 MB free); every running job then failed tests with ENOSPC. The system-monitor cleanup freed 17 GB.

### Live check findings: job context size and review policy (A-121, A-122, 2026-11-09)

- A-121: the S10 live check (job mw9r7x7u, one file, one question) used 802,617 input tokens on Codex. Each job loads the whole Total Recall bootstrap and instruction capsule, and Codex re-sends the turn context at every step. With Codex at 88% of its included usage this is a real cost. Fix direction: a job brief carries only the task-relevant capsule (on-demand compile, ODC) and the agent reads the rest on demand.
- A-122: the cross-family review blocked a correct result. Codex asked the question through the MCP `ask` tool, received the reply "galaxy" through `reply`, wrote answer.txt and passed its goal check; the Claude reviewer then asked for proof of the process it could not see and returned REQUEST_CHANGES, and `reviewBlocksPush` blocked on any verdict other than APPROVE, against PRD R45.8 (only blocking findings stop the push). Fixed 2026-11-09: block only on a failed or unreadable review or a critical/blocking finding; the reviewer receives job evidence (questions, replies, goal check, gate) and must mark unverifiable claims as non-blocking.

### Included usage burned by waiting and by stale quota (A-124, A-125, 2026-11-09)

Greg's Codex plan ran out on 2026-11-09 (reset 2026-11-15). Measured on the S10 live check (job mw9r7x7u): the first model call used 33,423 input tokens and every later call about 52,000. While the MCP `ask` call was open (21:09:53 to 21:11:45), Codex made eight more model calls with no output, about 416,000 input tokens, only to wait for the operator. Waiting for a human answer cost more than the task.
- A-125: a question must cost nothing while it waits. Fixed: the MCP `ask` records the question and returns at once, telling the agent to end its turn; the session runner holds the session with no model calls and starts the next turn with the answer. Native questions (Codex `tool/requestUserInput`) still block, because the harness itself pauses without model calls.
- A-121 (cause refined): the job bootstrap wrote the complete CLI help, plugin library and composed-command library (about 550 KB; `composable-cli library` repeats the plugin catalog because it is the combined view of plugin operations and composed commands, by design) to a file for the agent. Fixed: the bootstrap gives the top 12 matches from the semantic CLI index for the task, plus how to search for more. The old rule that every dispatch carries complete inventories is replaced (Greg, 2026-11-09: semantic command search is preferred).
- A-124: routing kept selecting Codex at its limit. A launch refused for quota by the included-usage check queued the job but wrote no quota receipt, so `activeQuotaWalls` saw no wall and the router reported Codex "ready". Fixed: a quota-refused launch records a quota receipt with its reset time; routing then marks the harness exhausted and selects another included harness.

### A-100 — A route is not bound to the executing session (P1, 2026-11-09)

**Operator report.** Greg directed this repair after a Claude Code session ignored routing warnings, performed routed work itself, and made a raw commit owned by git-sentinel. This incident is operator evidence; this pass did not replay the commit. Implementation is reserved for the next routed task.

**Verified source.** In Total Recall core, `src/cli/preflight.mjs:400–453` supplies the current harness to `judge`, but tests routing only through `lastRoutedMs >= ackedAt`. It calls `markRouted` when the pre-tool gate allows a command matching the router, before that command executes. The receipt writer, `src/core/preflight-receipt.mjs:320–328`, stores only a timestamp. A failed route can therefore leave the same stamp as a successful selection. In this owner, `cli.mjs:121–128` returns `src/router.mjs:255–303`'s selected harness and task without binding that result to the caller. Core `src/core/preflight-gate.mjs:302–316` accepts the routing boolean and never compares the executing harness with the selected harness. Its broad plain-Total-Recall and native-agent exemptions, and the `TR_META_HARNESS_RUN`/delegation shortcuts in core `judge`, must not bypass the new comparison. This confirms and narrows A-068.

**Required result (R44).** Write a structured route receipt only after successful selection. Record the selected canonical harness and task, route identity, requesting session/run identity, acknowledgement/version, time and execution scope. A session with a different harness must be denied working tools and told to dispatch the selected harness. Only dispatch, read and review operations remain available to that session; a general CLI, native-agent or MCP tool exemption must not permit it to continue implementation. A matching, current binding permits work subject to the existing preflight, ownership and permission checks. A matching session still cannot use raw `git commit` when git-sentinel owns it. Keep enforce's warning fallback only while the owner fails its health check, and make that condition visible.

**Exact implementation surfaces for the next routed task.** Metaharness: `cli.mjs` (publish the successful route result), `src/router.mjs` (selection/task identity), `src/cascade.mjs` (bind each selected or escalated attempt), `src/dispatch.mjs` (carry the owner-issued binding to the actual dispatch), `src/worker.mjs` (managed-run handoff), and `src/dispatch-request.mjs` (reject caller-supplied trusted binding fields). Total Recall core: `src/core/preflight-receipt.mjs` (replace the timestamp-only `markRouted` writer/readers with a versioned binding), `src/cli/preflight.mjs` (correlate the caller, consume the successful owner result, remove pre-execution stamping, and pass canonical harness/binding to the gate), and `src/core/preflight-gate.mjs` (compare identities and apply a bounded dispatch/read/review allowlist before broad exemptions). Keep the writer in core and selection in the plugin; do not introduce repository paths into either contract. Managed dispatch and destination execution must establish their own verified binding; an environment boolean alone is insufficient.

**Specs to add, not results of this pass.** Extend owner `test/router.test.mjs`, `test/cascade.test.mjs`, `test/dispatch-admission.test.mjs`, `test/completion.test.mjs` and `test/gate-adapters.test.mjs`; extend core `src/core/preflight-receipt.spec.mjs`, `src/core/preflight-gate.spec.mjs` and `src/cli/preflight.spec.mjs`. Prove selected `codex`/current `claude` denies Edit, Write, working shell, mutating plugin/MCP/UI and generic native-agent execution; prove selected/current `codex` allows working tools under otherwise valid checks, and repeat the inverse pairing. Prove mismatch allows only the explicit dispatch/read/review paths, with chained commands and mutating review options denied. Cover failed/empty routes, legacy timestamp stamps, stale/wrong-task bindings, session isolation, canonical aliases, missing identity, managed and remote handoff, escalation, owner-health fallback and bookkeeping write failure. An allowed route invocation alone must never authorize work. Preserve git-sentinel's raw-commit denial in both pairings. Exercise real native denial output as well as the pure decision.

**Documentation contract checked.** The owner's `docs-search`/`docs-read` commands returned the cached [Claude hooks reference](https://code.claude.com/docs/en/hooks.md), checked at `2026-11-09T17:56:23.302Z`, SHA-256 `302eb7b421958a10745425535de466903450dc2f4ee601ab182d54e1f747fa56`. Applicable sections describe the native session identifier and pre-tool denial. A current official-documentation web search also confirmed the denial contract. This is planning evidence, not proof of a newly installed gate. No provider or adapter integration was changed.

**Operational repair limits in this sandbox.** Mini `total-recall preflight mode` read back routing and all 15 listed owning-plugin gates as `enforce`. Both global memory writes failed with `EPERM` acquiring a canonical vault intent lock; readback still shows the old warning-default rule and no new anti-pattern. Mesh help, inventory, and all six requested peer set/read calls exited 1 while loading local configuration with `Unlock auth to read the encrypted credential store`, before node resolution or remote execution. Neither peer's settings were changed or verified. R44 and its Action Log retain the exact pending work. No self-SSH, source implementation, commit, push, or external-repository file write occurred.

## MH-DEPS — Bootstrap reuse audit (2026-11-15)

Audit Status: Complete. `src/worker.mjs` totalRecallBootstrap invokes context then preflight ack for contextCwd and, if distinct, cwd, then docs and semantic help. Core `src/cli/preflight.mjs` ack already awaits shared ensureDependencies for edit/test and exits nonzero on failure. No redundant direct dependency import is warranted. Mini background baseline for the dispatch-bootstrap test passed 1/1, exit 0 (`/tmp/mh-readiness-baseline.log`); current probe tests do not prove real npm recovery or both-root ordering. Cached official sandbox reference read through docs-read (https://learn.chatgpt.com/docs/sandboxing.md, checked 2026-11-15), and npm install documentation checked online. Unrelated owner dirty package/OpenWiki work is preserved. No core source changes authorized here.

### MH-DEPS owner integration audit — 2026-11-15

Parent reviewed c506a65 and authorized actual owner-main integration and declared npm test. Main fast-forwarded b73a5f8 to c506a65 preserving unrelated package/OpenWiki/session-controls dirt. Changes are tests/docs only: retain runtime 0.4.5. No repository push skill or pre-push hook is present; the discovered shared push skill explicitly routes ordinary feature commits to normal guarded Git workflow. Core release procedures do not apply to this owner test/doc push.

## Agent-user security completion — 2026-11-16

The assigned checkout already contains exact cherry-picked trees of a6fbf19 and d7ca36a, plus the previous security follow-up. Baseline declared `npm test` passes 432/432 here, exit 0; the two reported benchmark failures do not reproduce with this checkout's installed 3.49.0 host. Remaining source gaps: recursive workspace grants cover nested git metadata; file snapshots compare decoded text without identity; cascade calls git status after a refused commit; direct dispatch deletes a refused checkout; the portable worker omits worktree.mjs. Complete these within this checkout, retain 0.4.6, and leave all commits/publication to the parent harness.

Final audit also identified newly created nested metadata (including a previously uninitialized submodule) as untrusted before root git inspects it. The filesystem inventory must reject additions after an agent-user run without invoking git to discover them. README's inherited claim that common metadata is writable must be corrected in its owning source.

### Nov. 17 automation incident

The immediate breaker and scheduled usage scanner use different delivery identities for the same incident. Share one event ID per 15-minute window, expose it in the breaker result for AI Models, and preserve enforcement and independent quota notices.

### Scoped interactive cache priority

One interactive project session crossed 49.85M tokens, including 49.34M cache reads. The original breaker attributed usage to session start and therefore stopped tracking a still-active session after its first hour.

## Codex lifecycle gate parity

Owner base b37254d. The gate adapter fixture suite passed 32/32 on the Mac. The Codex owner only installs PreToolUse. Current Codex documents UserPromptSubmit context on stdout and SessionStart sources compact and clear. Core already provides advisory prompt delivery and receipt/capsule invalidation, but current Codex installation does not call them. Local installed-hook trust remains an operator action. [Codex lifecycle contract](https://learn.chatgpt.com/docs/hooks)
### Job truth and limits (2026-11-25)

- **A-130.** The hourly token breaker counts cache reads of sessions the operator is using. One desktop conversation (41M cache reads, 0.7M fresh tokens in an hour) blocked every dispatch. 0.5.6 exempts only hand-listed projects and was not released.
- **A-131.** A job whose process was killed keeps the status `running`.
- **A-132.** `route --execute` and `coordinate --execute` run inside the host's 10-minute command limit unless `--background` is remembered; a killed run loses its result.
- **A-133.** A dispatch without write permission runs in a disposable checkout and says so only at the end.
- **A-134.** Codex runs its configured default model unchecked. The model check reads the API catalog, so a model the ChatGPT account does not have passes.
- **A-135.** No routed, branch-writing run can be given to a chosen harness. Included-usage routing excludes DSH by policy (no fallback to paid use), and that stays.

### Truthful DSH results (2026-11-25)

Evidence: job `mwvtag2e-91a49ac3`, event log `route-mwvtag4u-1-dsh.events.jsonl`, and DSH's own `dsh-headless` JSON stream source.

- **A-136.** The goal check takes only bare JSON. DSH answered `"met": true` in a fenced JSON block after one sentence, so finished, tested work read `failed: The final message must be JSON.` A result schema gets one correction turn; the goal check gets none.
- **A-137.** DSH reports usage per step (`status`, `phase: step_end`). The driver keeps the last report. The job's 61 reports total 241,293 input and 30,306 output tokens; it recorded 2,067 and 2,303. Token caps and breakers therefore undercount DSH.
- **A-138.** DSH ends a turn with `status`, `phase: turn_end` and starts tools with `tool_call`. The driver knows neither, so `--max-turns` is not enforced for DSH and its step starts are missing.
- **A-139.** A goal check with `met: true` and any `remaining` entry fails, so a note about work outside the task fails the task.
- **A-140.** 0.5.7 regression. The Codex model check excludes Codex over its default model even when the caller named another one: two lesson reviews configured for `gpt-6-luna` were dead-lettered at 08:06Z. It also trusts `models_cache.json` whichever Codex client wrote it; Codex Desktop 0.171 and the CLI 0.164 overwrite that file with different lists. The CLI was too old for the default model (0 of 7 runs), not the account (Desktop 13 of 13).
- **A-141.** A dispatch is refused when the rules of a project need more than the default context budget (`budget-overflow`: 7,068 of 7,000 tokens, 428 rules in total-recall). 41 of 64 failed lesson reviews died this way. The refusal shows the first 300 characters of log output, so the reason is hidden.
- **A-142.** On 2026-11-25T08:53Z core's publish gate stripped the real `~/.dsh` gate and emptied `cordis.patch.yml` while a DSH job ran; DSH then refused to start ("must be a top-level YAML array"). `dshHomes` compares the install home with `os.homedir()`, which follows `$HOME`, so a sandboxed `$HOME` passes, the process scan finds the live job's `DSH_HOME`, and the uninstall removes what the install added. Removing the only row writes an empty file.
- **A-143.** The DSH 0.2.2-rc.1 npm package (installed 2026-11-16) no longer carries `dsh-hooks-claude-code`, so `findBridge` finds nothing for `~/.dsh` and DSH runs there with no gate. `preflight install --harness dsh` reports it; nothing alerted.

## Background dispatch length (MH-BACKGROUND-LENGTH) — 2026-11-29

`validateDispatchRequest` refused any `timeoutMs` above 540000 even for `dispatch --background`, whose detached child is not under the plugin host's 10-minute foreground limit (`cli.mjs` `detachRun`). A wiki generation or other long job therefore could not run as a dispatch at all; the only longer path was `route --execute`, which picks its own harness, escalates and pushes branches. Found while moving OpenWiki generation onto Metaharness (OpenWiki REFRESH-STALL-01).

## Codex goal check refused by strict schemas (MH-CODEX-STRICT-SCHEMA) — 2026-11-29

The first real OpenWiki job (`mx28pt16-5a2549ca`, codex gpt-6.2-sol, 453 s, included usage) did its work and then failed at the goal-check turn: `400 invalid_json_schema … 'required' is required to be supplied and to be an array including every key in properties. Missing 'notes'.` The Codex driver passed `GOAL_SCHEMA` (and any caller `resultSchema`) to `turn/start` as `outputSchema`; Codex sends it to OpenAI as a strict structured-output schema, which requires every property in `required` and `additionalProperties: false`. Every Codex dispatch with a goal check failed this way.

## 2026-11-30 circuit-breaker notification audit

The Mac mini recorded 45 runaway alerts in 24 hours. The guard throws for background work above the limit. Both the periodic monitor and dispatch admission send alerts using the current 15-minute wall-clock bucket. The latest audited threshold breach was 17.25 million tokens per hour. Skill Manager's repeated research drove the largest measured jobs.

The November 30 included-usage queue contained 111 non-replayable Lesson Review calls across 40 distinct transcript texts and one replayable routed request. All reported the November 14 reset and zero retry attempts. The background reasoning path produced waiting records without replay data; the installed queue retry correctly rejects those records.

## Caller-owned background work

The Metaharness CLI detaches orchestration by default and returns startup success as soon as it has a PID. A harness that starts this command as a native background task receives that startup result and loses the worker's eventual exit status. The existing attached path has a ten-minute plugin host ceiling even for noninteractive CLI commands. The shared worker bootstrap issues Total Recall receipts for all adapters but does not explicitly direct project work to the installed project-management skill.

## Caller background and CLI compatibility audit

- The Mini reports Cline 3.0.74 and OpenHands CLI 1.16.0. Cline's current reference documents a positional prompt, JSON Lines, and a terminal `run_result`. The installed OpenHands rejects `run`. Upstream documents `--headless --json --task` for the legacy CLI and recommends Agent Canvas for maintained interactive use.
- The catalog and one-shot driver each carried the outdated launch forms. Treating raw stdout as a reply let incidental output count as success.
- Direct `route --execute` and `coordinate --execute` returned detached receipts by default. A calling harness's background function would report that receipt as completion. Remote forwarding also needs to work while an installed peer still defaults to detach.
- Verified references: [Cline CLI](https://docs.cline.bot/cli/cli-reference), [OpenHands CLI](https://docs.openhands.dev/openhands/usage/cli/command-reference), [OpenHands SDK](https://docs.openhands.dev/sdk/guides/hello-world).

### Claude Code managed session completion

On November 30, the live Claude Code probe `mx3vnq99-b1b85f05` started the native Bash background job `bu1lbnfpq`. The driver treated the first turn result as the end of work, then changed schemas for the goal check and closed the still-active Claude process. The resumed session received `stopped` without the command's terminal exit status. The earlier isolated test used standalone Claude print mode, which kept the session alive for notification delivery. The official SDK exposes separate task and result events in the same stream. [Claude Code background tasks](https://code.claude.com/docs/en/headless#background-tasks-at-exit) · [Agent SDK task notification](https://code.claude.com/docs/en/agent-sdk/typescript#sdktasknotificationmessage)

The route controller for `mx3v6y27-0cb009ad` started its own watchdog on the same status file that records the active attempt. The route controller saw no direct model events and marked the job stalled while Codex was still streaming events. The final route receipt reported only `No attempt passed.` despite a specific goal-check failure on the attempt.

### Main brain documentation and job visibility

On November 30 the Mini's selected maintenance job succeeded, and its documentation status counted 19 fresh collections. The MacBook and cloud each counted zero. The job writes only into its node's derived cache, and callers resolve their own local path. All six directed links between the three reachable nodes verified. The operator selected the Mini's global brain as the main fleet view, while the cloud remained the production daemon leader.

The first remote authority check loaded the full mesh runtime on the Mini over SSH. That import tried to unlock the interactive credential store before reading public documentation. The corrected check reads only local identity through the mesh owner's Tailscale CLI adapter. A MacBook-to-Mini source probe verified the selected authority and fresh Claude documentation over SSH.

## Flag values, job deadlines and resume (2026-12-01)

Found by Claude Code (Opus 5.5) while running a portfolio-site job.
- `parseArguments` (`cli.mjs:35-51`) skips values only for `VALUE_FLAGS`. `--background true` therefore leaves `true` as a positional, and `detachRun` (`cli.mjs:110`) removes only `--background`. `resume <job> "<text>" --background true` fails with "resume requires a job and quoted text." in either argument order. Dispatch hides the same defect because it never checks positionals.
- A dispatch with no `timeoutMs` gets 300000 ms (`src/dispatch-request.mjs:36`), including a local detached dispatch whose limit is 5400000 ms. Live job `mx3xa01b-ff23bd1d` (Codex, PCP-127) was interrupted at 5 minutes mid-implementation with "Session timeout."
- The saved job request omits `timeoutMs` (`worker.mjs:832-833`). `continueJob` bypasses `validateDispatchRequest`, so resume and fork fall back to `run.mjs`'s 900000 ms and cannot set a deadline.
- `dispatch --help` does not say that the task arrives as stdin JSON `{agent, cwd, prompt}` with `--stdin`.

## Codex managed session visibility

The Codex desktop list returned thread `01a22f4a-5108-7d51-bf21-2cc932d9c134`, which `meta-harness watch mx41fcky-96e486bc` identifies as a finished managed job. The session driver uses the interactive Codex home. The installed `codex app-server --help` has no session-source switch, and the upstream `threadSource` field is an analytics label. Codex documents separate homes and databases for durable worker sessions.

## Grok and Cursor documentation moved — 0.5.23, 2026-12-01

Audit Status: Complete. `docs-status` showed Cursor and Grok stale since 2026-11-30 with `Unapproved official documentation origin: docs.grok.com`. Live checks on 2026-12-01: `docs.x.ai/llms.txt` answers 301 to `docs.grok.com/llms.txt`; `cursor.com/llms.txt`, `cursor.com/docs` and `cursor.com/docs/llms.txt` answer 308 to `docs.grok.com` (the last to `/build/agents-window/llms.txt`). The refresher correctly refused the unapproved origin and kept the last good pages. Second fault: once the origin was approved, the Cursor refresh followed its index to the Grok catalog, found no page under the old prefix, and saved 1 page over 417 as a success. Nothing guarded against a collapse.

## Antigravity has not run under the included-usage policy — 0.5.25, 2026-12-01

Audit Status: Complete. A dispatch to `agy` on the Mini returned `failureKind: billing-policy`, "This harness is outside the included usage policy", with `launchPrevented: true`. `INCLUDED_AGENTS` in `src/included-usage.mjs` is `['claude', 'codex']`, and `dispatchAgent` in `src/worker.mjs` accepts an included route only for those two. No command binds a Google plan. `adoption` shows Antigravity's last managed attempt on 2026-11-05 (`failureKind: quota`) and no completed run. The operator pays for Google AI Ultra and has a standing rule to route simple coding to Antigravity; routing skipped it without saying why.

Official CLI reference (cached copy read 2026-12-01, `https://antigravity.google/docs/cli/reference`, "Configuration keys (settings.json)"): `modelProvider` defaults to `""` and `"gemini"` "sends model requests directly to the Gemini API with the key in GEMINI_API_KEY"; `useG1Credits` defaults to false and "uses your AI credits for model requests after your plan's quota runs out"; `gcp` is "saved by the Use a Google Cloud project sign-in". `--settings` applies "settings for this session only, never saved". On the Mini `~/.gemini/antigravity-cli/settings.json` does not exist, so every key is at its default. The CLI has no documented non-generating account or plan probe, so the plan tier cannot be read; which billing route a run can take can be fixed.

The cached Antigravity pages are stored as raw HTML, so `docs-search` excerpts are mostly page scaffolding.

### Core rule rewrite admission

The general background reasoning entry point can use a metered binding or an unenforced policy. Core rule rewrites require a mode that refuses both at local dispatch.

### 2026-12-01 complete capsule backfill follow-up

Two live Core rule backfills failed with Metaharness `failureKind: limit`. The included-plan receipts recorded 65,491 and 67,994 tokens against a 64,000-token job ceiling. The full startup capsule consumes budget before the reasoning payload. The Codex quota receipt was ready at 60% weekly usage. The cached official App Server reference and current OpenAI App Server documentation confirm native turn and usage reporting.

### Included-plan background dispatch

The Core lesson-fix executor used an attached route and a 120-second deadline. The detached dispatch path already returns job receipts, but its public request validator rejects the included-plan-only switch that the native admission code supports.

### 2026-12-01 orchestration failover and usage accounting

The home-network orchestration selected three admitted provider families, then stopped on the shared token breaker before its Explorer launched. The final status read “Failed: unknown.” Two unlogged Antigravity attempts contributed 8,568,175 and 5,271,862 tokens from cumulative parent-job snapshots. Their local terminal usage was 116,004 and 117,946. The shared monitor compared the wrong amounts to its limit. The pipeline also returns after a provider quota or admission failure without trying the alternatives it already discovered.

## Held-out failure detection

The first multilingual run reached a ceiling of 96 passing outcomes. Failure detection requires independently observed positive and negative outcomes. Retain the original study configuration and label any deliberately flawed control responses separately from model output.

## Wave 1 route identity collision

VibeBrain Remote W3 and W5 have distinct top-level receipts but shared `route-mx5evp6j-1-codex` across repositories. The cascade uses a timestamp alone for branch and attempt file names. W5 overwrote stored session ownership while W3 was still reporting progress into the same record.

## VIBEBRAIN_REMOTE W2 (C2, A-002)

The VIBEBRAIN_REMOTE audit finding A-002 identifies the missing HTTP job surface. This checkout has no router declaration. `cli.mjs` detaches dispatch, `src/dispatch.mjs` owns admission and receipts, and `src/jobs.mjs`, `src/worker.mjs`, and `src/control.mjs` own the job log, progress and inbox. The old mesh dispatch adapter invokes the peer CLI. The host loads `runtime.routers` and supplies Auth middleware. Preserve owner records and expose a native peer operation for HTTP. The Mac mini baseline failed the existing skill-version assertion because the manifest is 0.5.30 and the skill is 0.5.29. Audit status for W2 is complete.

## 2026-12-03 — Shipped job guidance

Audit Status: Complete. The skill told readers to rerun a lost job, allowed fenced structured replies, and described the velocity breaker as part of ordinary dispatch. The README still described full command inventories at startup. `src/session-jobs.mjs` uses saved workspace and session data. A loss synthesized by `readProgressStatus` does not supply the terminal log result that CLI continuation checks, so recovery can require the owning harness's native resume or fork. `src/session/result.mjs` validates native structured data or parses bare JSON, with a one-fence fallback. `src/dispatch.mjs` gates internal reasoning only, while `cli.mjs` also checks the breaker before scheduled pipeline retries. `src/worker.mjs` requires ready task context and a preflight receipt, injects at most 12 semantic command matches and always provides on-demand discovery. Included-plan-only runs skip semantic command search.

`src/cascade.mjs` can still open a fresh provider session during automatic escalation after a timed-out attempt, carrying committed work and diagnostics into the new attempt. That path shares worktree history and does not perform native session continuation. This patch updates guidance and package metadata only.

## 2026-12-03 — Active Tasks Top-of-Home & Auto-Refresh Audit
- **Finding**: In `ui/home.js`, Active Managed Sessions lived inside the third tab (`Failover & Runs`) and only refreshed on manual clicks. Operators opening Metaharness Home in VibeBrain Remote (440 px) could not immediately see live running Metaharness tasks without switching tabs and clicking Refresh.
- **Root Cause**: `sessions-list` was placed inside `[data-panel="reasoning"]` with no lifecycle polling timer (`connectedCallback` / `disconnectedCallback`).

## 2026-12-03 — Orchestrator Task Title Quality Audit
- **Finding**: Live `active-sessions` output for 7 concurrent Codex jobs showed raw truncated prompt first lines (e.g., 6 identical `"Rewrite this plugin's shipped skill (skills/*/SKILL.md and its references)…"` strings across 6 different plugins) instead of crisp, distinct human-readable titles.
- **Root Cause**: `summarizeTaskTitle()` only sliced the first sentence of the prompt without removing prompt boilerplate/parenthetical paths or prefixing the humanized project/plugin name.

## 2026-12-03 — Job Branch Lookup Audit
- **Finding**: `watch 02ef54ae-05e0-4a4d-a812-d0c2b659209a` returned `No job log matches`, so a leftover `meta-harness/dispatch-<uuid>` branch could not be traced to its job.
- **Root Cause**: `dispatchWithReceipt()` names the branch with a fresh `randomUUID()` unrelated to the job ID. `resolveJob()` and `watch` match job file names only. The branch is recorded only inside `<job>.session.json` (`branch`) and the terminal log result.

## 2026-12-03 — Brief File Path Audit
- **Finding**: Review dispatches failed their goal check because the brief named source files that do not exist at the candidate commit. Session evidence: "src/cli/plugin/from-skill.mjs does not exist at f10fb225, so it could not be reviewed." Checked in the total-recall repository: `git ls-tree -r f10fb225 -- src/cli/plugin` lists 29 files and none is `from-skill.mjs`; `git log --all -- src/cli/plugin/from-skill.mjs` is empty. The file never existed, so the brief invented the name.
- **Root Cause**: `validateDispatchRequest()` (`src/dispatch-request.mjs`) checks only the shape of the prompt, and `dispatchWithReceipt()` refuses a launch only for breaker, model, billing and workspace reasons. Nothing compares the file paths a brief names with the workspace or the commit the brief names. The agent starts, spends a full run, and the goal check fails at the end.
- **Scope**: P1. A read-only dispatch cannot create a file, so every repository path its brief names must already exist. A writing dispatch may name files it will create and is out of scope.

## 2026-12-03 — Review-Unavailable Escalation Audit
- **Finding**: Route jobs mx78jltr, mx78jmgq, mx78jn4h, mx78jnvx and mx78jonz ended `failed` with `Agent returned no completed result.` although Codex had finished, passed its goal check and had its work committed on `meta-harness/route-<id>-1-codex`. Each route then escalated to agy, which left a second branch at the same commit. Neither branch was landed.
- **Evidence**: The terminal result of mx78jltr records attempt 1 with `commit: 2b6fd869…`, `goalCheck.met: true`, `review: { ok: false, reviewer: "agy", error: "Agent returned no completed result.", failureKind: "agent" }` and `failureKind: "review"`. Attempt 2 (agy, `escalatedFrom: codex`) has no commit and the same error.
- **Root Cause**: `reviewBlocksPush()` returns true when the reviewer could not run. `executeRoutedTask()` in `src/cascade.mjs` then marks the author's attempt failed and escalates, exactly as it does for a blocking finding. A reviewer that gave no verdict says nothing about the work. An exception from the review (for example, no independent reviewer is ready) takes the same path through the `catch`. The escalation continues from the committed work, changes nothing, and keeps its branch because it has a session.
- **Not the cause**: The error text comes from the one-shot driver (`src/session/resume.mjs`) when agy exits 0 with no reply. A one-word agy dispatch on 2026-12-03T12:20Z succeeded, so agy is not down. Why agy gave five empty replies at 07:35Z under five concurrent jobs is not established.

## Orchestrator landing and branch closeout (2026-12-03)

`dispatchWithReceipt` commits edits before removing the job checkout. Routed jobs review the diff and push a job branch. Pipeline, race, and continuation jobs can return a commit without publishing the accepted changes. Core treats a successful Metaharness receipt as completion. The Total Recall checkout reported 23 unmerged local branches, with 21 from Metaharness. The list contains duplicated attempts, job artifacts, and fixes that landed under different commits. The missing ownership is the transition from an accepted job commit to the verified remote default branch and job-ref cleanup.

### Closeout, dead-owner recovery, and Antigravity hook incidents — 2026-12-04 UTC

The assigned checkout started clean at `96a2764e35755d67393669c8b49262746eb5371e`. OpenWiki supplied the execution-flow map. Current source, saved Git history, and Metaharness receipts establish the incident baseline below. This documentation pass ran no functional suites. The development plan records the fresh reproduction and acceptance checks for the owners.

**Cancelled handoff.** Orchestration `mx8i8dj3-084efef8` ended at 05:01:09Z with a quota result and no accepted t1 commit. Its first worker's saved commit `0a864101a49706f2c872782223fdf2b63776e36d` contains five documentation changes based on `52114368fa33fe2df15045129c75f05ee4db99ea`. That commit is absent from the assigned base. The goal check found that the three downstream fixes could not yet demonstrate access to the landed baseline. The Antigravity continuation produced the A-149 receipt. t2 through t5 were skipped. This baseline brings the saved findings forward against the current source.

| Finding | Evidence and impact | Owner |
| --- | --- | --- |
| A-146 (P1) — Worktree cleanup can erase an attempt outcome | `meta-harness watch mx8g0aup-0bba5bae` records t1 “Land PCP-115 Audit Plan” failing at 03:52Z with `ENOTEMPTY` on scratch directory `meta-harness-jlUrac`. The parent recorded `failureKind: agent`, null branch and commit, and a non-retryable review hold. t2–t4 were skipped. `src/worktree.mjs:29–36,104–113` can throw during recursive removal. Teardown in `src/cascade.mjs:163–189` and `src/closeout.mjs:121–126` can replace the outcome from a `finally` block. `src/orchestrator.mjs:430–447` maps an escaped exception to a generic failure with an empty attempt list. The receipt establishes the error and the lost result fields. The exact throw site, whether a commit existed, and any process still writing to the directory remain unverified. | Metaharness owns scratch worktrees and the routed, dispatch, and closeout callers that preserve their attempt results. |
| A-147 (P1) — Concurrent Action Log appends block landing | `mx8f5b7p-66723421` t1 passed its worker goal check and saved `5cbb75b90068d3c956c9f9e1ccb9db81eba9bea7` on `meta-harness/route-mx8f7mtz-00f0e58f-1-codex`. Closeout applied the other four PCP project files and reported a tracker conflict at 03:43Z. The handoff identifies concurrent appends as the case to reproduce. The truncated receipt does not include the three tracker versions. `src/closeout.mjs:80–107` requires the three-way apply to succeed before reviewing the candidate. Existing `test/closeout.test.mjs` covers standard review, remote movement, and already-landed patches. | Metaharness owns guarded landing. Portfolio Site owns PCP-115 and its document content. |
| A-148 (P1) — A stale owner claim can mask an interrupted orchestration | The saved handoff observed `mx8fz0v7-98d0c0eb` (PID 89239) and `mx8h52zq-e7788884` (PID 36042) as running after the owner processes had exited. Both now read as queued, with `ownerPid: null`, `reason: lost`, `needsReview: true`, and `canRetry: false`. This confirms the current hold, while the earlier observation records the stale-state window. At this base, `src/usage-queue.mjs:63–95,126–145` reconciles abandonment through retry eligibility, and `cli.mjs:615–624` and `src/jobs-service.mjs:81–88` prefer the stored state in job views. Public receipts cannot establish whether a private checkpoint is safe to replay or whether a successor already owns the work. | Metaharness owns queue claims, job status projections, checkpoints, and same-ID recovery through the existing scheduler. |
| A-149 (P1) — Antigravity PreToolUse fails to read gate input | The cancelled job's Antigravity t1 attempt records five blocked tool calls, including a plain `pwd` and a skill-file read. `jsonhook__total-recall-preflight_PreToolUse_0_0` exited 2 with `TR-PREFLIGHT gate could not read its input: EAGAIN: resource temporarily unavailable, read`. The worker reported no reads or writes from those calls. The cached [official Antigravity hook contract](https://antigravity.google/docs/hooks), read through `meta-harness docs-read` and checked on the Mac mini at 01:48Z, specifies JSON on stdin and JSON on stdout. The receipt confirms the read failure. The descriptor state and cause still require reproduction at the gate. | Total Recall core owns the preflight stdin reader and native hook contract. Metaharness records the escalation and can verify a managed Antigravity run after a core fix. |

**Concurrent AGY/Jev work.** `mx8i5x2z-47700adf` was running on `meta-harness/route-mx8i8x85-4d351b43-1-codex` at 05:06Z. Its owner confirmed that R57 edits the five shared project documents and owns catalog, admission, routing, dispatch, Decision selection, and focused tests. The worker reported maintenance readback of 20 AGY, 12 Codex, and 14 Anthropic API rows. Genuine Jev selection and an included-plan Antigravity execution remained open at that snapshot. The worker subsequently reported investigating managed Decision Auth. `mx8fwf8g-f86f3e76` separately stopped during `auth_unavailable` before producing subtasks. These observations set the ownership boundary for this work. Coordination reply `1d01a801-ede8-4bbb-bb94-84cb58170a40` was acknowledged at 05:06:43Z. The worktrees carry distinct sections and tracker appends for the harnesses to preserve at landing.

## 2026-12-03 — Hybrid Orchestrator & Recent Tasks Audit
- **Finding 1 (No Agent-Led Orchestrator)**: `cli.mjs` aliased `orchestrate` directly to `coordinateTask()` (static 4-stage pipeline), with no agent-driven goal decomposition into parallel titled subtasks and no automatic failure-recovery or reviewed-branch landing supervisor.
- **Finding 2 (Silent Job Disappearance)**: `activeSessions()` returned only live `.pid` runs; completed, failed, and cancelled jobs vanished from Metaharness Home and VibeBrain Remote with no one-click Resume path for failed runs.

## 2026-12-03 — Harness readiness and automatic update coverage (MH-MAINT-02)

- Pipeline `mx82315k-1cd5f119` completed the Architect, then Antigravity readiness failed before launch. Earlier `mx78jltr-8f59a8a3` reached the driver and returned no completed response, a distinct failure. The installed Mini binary is `~/.local/bin/agy`, an x86_64 Mach-O running on arm64, version 1.5.23. Shell, detached Node and the daemon's `/usr/bin:/bin:/usr/sbin:/sbin` environment resolve the same executable. Inventory calls detached `--version` with an 8-second limit and inherited probe environment and directory. Maintenance uses a 15-second limit, its allowlisted environment and the home directory. Under the daemon environment, those probes completed with exit 0 in 1,658 ms and 205 ms respectively. Operator observed a targeted failure followed by a successful ten-row dry run. Neither historical error retained process evidence, so the exact intermittent trigger is unknown.
- Automations receipt `plugin-tasks:2a901318f4c384c6899e`, slot 03:30 Mountain, recorded December 3 at 10:32:33Z, exit 1 after 40,160 ms. Claude 2.1.331 → 2.1.332, Grok 1.0.98 → 1.0.100 and Cursor 2026.12.02-5c6ebdc → 2026.12.02-8b70b6c updated and reinstalled their gates. Codex, Antigravity, Hermes, Pi, Cline and DSH were current. No configured harness was skipped. OpenClaw 2026.12.1 (6a27c35) refused another update because recovery for `eccc6f45-cd55-48f0-a418-b2c1a9f54e3c` was unfinished and its lease was missing. The December 2 daemon log records interruption during activation. The later dry run did not invoke OpenClaw's updater or verify recovery.
- The task is selected on the Mini. The MacBook and cloud report unplaced declarations with no run receipts. Offline mesh entries have no observed coverage. The existing Automations scheduler filters selected tasks to one host before launch, and the updater discovers and mutates only local installations. Fleet coverage needs destination-local execution of this same owner. In the existing scheduler, per-node placement is available for tasks that may run on each eligible daemon. If placement must stay centralized, the selected task needs explicit authenticated Mesh delivery to each eligible destination and durable per-node outcomes.
- Five installed inventory adapters had no maintenance row. Muse uses Meta's launcher and its own periodic update, verified in the cached Muse install documentation and installed launcher. Aider 0.86.2 and OpenHands CLI 1.16.0 use uv, verified through executable targets and installed receipts. The cached Aider installation page and Astral uv guide establish the tool package and upgrade contract. Cached Goose installation docs and local help confirm `goose update` for the standalone 1.57.0 CLI. Ollama 0.40.19 resolves to the installed macOS app with Squirrel.framework, and Ollama's official macOS docs assign its update to the app. OpenHands' official installation page documents `uv tool upgrade openhands --python 3.12`; those OpenHands and Ollama pages were fetched upstream because their owner caches were empty.
- Cached Antigravity CLI reference confirms headless `--print`, `--output-format`, `--mode`, `--settings` and `agy update`. The installed binary accepts `--version` and `agy update --help`. Preserve the existing signed-in personal plan admission.

### MH-MAINT-02 — Antigravity one-turn smoke, 21:32Z

Job `mx82lxdq-3ed3f33f` passed readiness and included-plan admission, started native session `45f7d5df-fa02-428e-8b8e-617ba7411c77` and reported 16,276 input and 82 output tokens. The one-shot driver returned a turn-limit error and no response. The driver checks the cap at equality when it parses a terminal frame or counts the process on close, before extracting its response. The cached CLI reference says `--print` with JSON runs one prompt. The bootstrap runs before starting its native process. The first prompt must fit the one-turn allowance, and any second native launch or resume must still be refused. Use the internal reasoning dispatch shape for the next smoke because an ordinary Metaharness dispatch also requires a separate goal-check turn.

### MH-MAINT-02 — Authenticated fleet delivery, 2026-12-03

Audit Status: Complete for this source change. Base `693f6a4` includes local maintenance `a8f8f03` and the automatic Decision policy. The installed Automations receipt `plugin-tasks:2a901318f4c384c6899e` confirms selected-node placement on the Mini, `30 3 * * *`, and one attempt. Live `mesh nodes` at 21:57Z reports the Cloud and MacBook online and the Chromebook offline. The stale vault-only Mini alias is distinct from the live membership record. OpenClaw 2026.12.1 refused another update because transaction `eccc6f45-cd55-48f0-a418-b2c1a9f54e3c` had unfinished recovery and its lease store could no longer prove the update processes were gone. The installed launcher resolves to the native OpenClaw package under `~/.openclaw/tools`. Native `openclaw update repair` owns the recovery, as documented in the [OpenClaw update CLI](https://docs.openclaw.ai/cli/update). The Bridge reports gateway status. Recovery and gateway actions are outside this change.

Source contracts verified locally. Mesh `src/core/mesh.mjs:951` implements `execMeshCommand` with SSH, also used by Automations inventory and generic Mesh dispatch. Mesh `src/core/mesh-auth.mjs` and `src/core/plugin-peers.mjs` define the non-SSH sync bearer, source-address guard and mesh peer URL. Total Recall `src/core/plugin-runtime.mjs` mounts active owner routers and `src/core/plugin-runner.mjs` launches declared operations with a child deadline. The generic `/api/plugins/:id/run` route accepts dashboard/PAT scopes, separate from the Mesh sync credential. No existing non-SSH Mesh write ingress runs this updater. Automations `scheduler.mjs` retains placement by exact command, limits the task to ten minutes and truncates output in its event. Full fleet receipts need Metaharness-owned storage.

## Typed task and stage selection (2026-12-03)

Audit Status: Complete for the approved blueprint in Metaharness job `mx82315k-1cd5f119`. The Architect finished, then the Implementer launch failed with `not-ready`. On owner base `e1afd9200c8a41de8240d869f000f2f819b5a967`, automatic route ranks harnesses locally, may leave the model unset, and checks allowance only after ranking. Cascade uses a second static ranking. Hybrid stages and independent review still select harnesses separately. The public benchmark projection keeps only the first row per model, while the cached catalog retains the leaderboard rows. The installed Decision client exports `requestConfiguredDecision` and supports typed Choice criteria and configured Auth. Its current default profile has a Jev primary and an OpenAI fallback. This integration uses the configured primary only until a secondary target is approved for this policy. Codex's cached official docs identify the account model list, and Antigravity's cached CLI reference specifies the exact identifier reported by `agy models`.

Sources: [Codex documentation](https://learn.chatgpt.com/docs/llms-full.txt), [Antigravity CLI reference](https://antigravity.google/docs/cli/reference), [OpenRouter Decision schema](https://openrouter.ai/docs/guides/features/decisions-schema).

The operator confirmed that Core also calls the included-plan wrapper for other reasoning. That wrapper requires explicit `lessonReview: true` before it may send a Decision request for a Lesson Review. The operator also requested a named selection-only interface for Core's remaining Lesson Fix bindings.

Operator review found that benchmark evidence was limited to the rows admitted as choices. Cached listings and measured run evidence can still describe a harness or model excluded by current billing, scope or readiness.

Fleet receipt `mx832c5x-2eaa82b8` ended with `Codex account read timed out.` and `billing-policy` before recording a branch. The operator reports that the route had selected Codex and Antigravity was another included candidate. The Codex query catch classified transport failures as billing denials. Cascade treats a billing denial as terminal.

## Test alert isolation — 2026-12-04

Operator reported real desktop and Telegram delivery from synthetic pipeline fixtures in a full suite. The coordinator defaults to `notifyAlert`; the test fixture supplies fake decisions and workers but omits `notify`. The shared test preloader sets a missing-binary fallback, but Git fixtures may later replace `TOTAL_RECALL_BIN` with the installed owner CLI. The targeted fix must isolate alert delivery independently of that mutable binary and record synthetic events locally. A separate boundary regression must clear the sink and prove that the normal production path still passes the request to its configured CLI; that test uses a disposable fake CLI only. No live notifier test or broad suite will run.

The first clean-base targeted attempt still recorded three new OS/Telegram receipt pairs while exercising seven suites. Exact attribution to individual tests is not proven; the active paths include cancellation, cascade escalation, review-change, and MCP notices. Therefore the final targeted rerun must invoke only suites whose fixtures inject a local recorder at every alert-producing boundary. The test preloader sink remains defense in depth. The cancellation readiness timeout on base `07f3ec7` is unrelated and is not part of this patch.

Confirmed bypass: `mcpConfigFor()` forwarded `TOTAL_RECALL_BIN` but omitted `TR_META_HARNESS_ALERT_TEST_SINK`, so child MCP servers could send live notices even when the test process had a sink. Cascade and review test helpers also had no local notifier injection. Propagate the explicit sink into MCP child configuration and inject recording notifiers in those fixture helpers; assert the propagated key at the configuration boundary.

Additional operator evidence identifies `test/cascade.test.mjs`, `test/routing-decision.test.mjs`, `test/router.test.mjs`, and `test/dispatch-admission.test.mjs` as another synthetic alert source: job `mx8aiy4c-b370d694` produced five OS/Telegram pairs from 01:20:01–01:20:30Z and additional pairs from 01:23:44–01:23:57Z. The job is stopped and not being resumed. The test boundary must fail closed when `TR_META_HARNESS_TEST_MODE=1` but the sink is missing, including in child MCP environment; production behavior remains unchanged without that marker. The normal notifier path will be exercised only through a disposable fake CLI.

During final caller-path review, found a remaining bypass in `createMcpTools`: its callback selected the raw alerts CLI whenever the sink path was absent, ignoring the forwarded test-mode marker. Route that path through `notifyAlert` whenever either test mode or a sink is present, and add a regression at the MCP outbound callback boundary with a forbidden CLI stub.

The PR's independent review identified that importing `alerts.mjs` into `worker.mjs` and `mcp-server.mjs` breaks the portable `workerProgram()` bundle: its explicit file list omits `alerts.mjs`, and that module has a larger dependency graph. Keep the test-mode alert boundary in a small built-ins-only module included in the portable bundle; production alerting in worker and MCP code retains its existing CLI behavior when test mode is absent.

## Local Ollama capacity is not an executable alert fallback — 2026-12-04

Live `inspect` verified a chat model on `portfolio-site` (`qwen3.5:2b-q4_K_M`) and on Greg's MacBook (`qwen2.5:0.5b`); the Mini reports no chat model. Both available Ollama rows have `executionVerified:false`. In `src/worker.mjs`, Ollama is a plain-text adapter: it launches `ollama run <model>` and parses text, with no CLI/plugin tool loop. The Alert remediation prompt requires verified owner reads, live host sampling, an authorized cleanup operation and post-cleanup verification, which this adapter cannot execute. `src/pool.mjs:localExecutionNode` also refuses remote automatic placement without explicit node and absolute workspace. Thus no current Ollama route is safe for this tool-using workflow; keep it outside included subscription admission and do not bypass the remote workspace boundary.

Finding classification: verified capability gap, not an allowed fallback in this incident response. A harmless live Ollama launch was not attempted because the current worker cannot fulfill even the harmless workspace-bound task contract and the controlling integration job forbids a nested route. Reassess only after the owner has a real tool-capable adapter and verified workspace mapping.

### Orchestration recovery incident — December 3, 2026

Three Mac mini orchestration receipts ended in goal failure or timeout, and the incident investigation `mx8coyvs-f5c6b246` timed out in planning. The planner inherited the work goal, while the orchestrator returned immediately on planner failure. Cloud Claude dispatches `mx82buet-9fb9160b` and `mx7mepgf-631cbf6c` reported session limits as generic agent errors. The running quota drain only selected coordinated pipelines. The planner's three-minute limit and fallback session timer were still present on the release candidate. The Mac mini fast gate passed SSSS validation. The cloud remains on commit `07f3ec7`.

### Included usage must never fail a job — December 4, 2026

Greg's requirement: a job must never fail because included usage is exhausted. Evidence from the Mac mini: orchestrations `mx8d7s0x-311f6adf`, `mx8dd9jt-583ff8b3`, `mx8dgoo5-d08c2cf7` and `mx8dkwiy-0273ee1f` ended with `failureKind: quota` while Codex reported 50 percent weekly usage. Findings in the code at `a00f3ac`:

1. `src/router.mjs` counts only a harness with eligible models as an independent verifier. A quota wall on Claude therefore removes the only verifier, Codex is excluded as an implementer, no candidate remains and the route is deferred. One exhausted harness stops all write work.
2. `src/cascade.mjs` stops a route on the first quota result when it runs under an orchestration, and a route that queued itself never tries another included harness.
3. `src/closeout.mjs` reports a review that could not run as `review-unavailable`, and `src/orchestrator.mjs` records that subtask as not recoverable. Orchestration `mx8f25a9-c3367cf1` stopped for review this way after a state-lock timeout, with its work committed on a branch.
4. `src/usage-queue.mjs` blocks every waiting job while one retry runs, and `usage-drain` starts one job per pass. `mx8dkwiy-0273ee1f` stayed waiting after its 03:10Z reset.
5. A held orchestration prints `ok:false` with the provider error and raises the "need attention" alert, so callers read a hold as a failure.
6. The planner returns on a quota result without trying another included harness in the same pass.

## Contention under load — December 4, 2026

Measured on the Mac mini at 04:25Z to 04:31Z with six orchestrations running: load average 55 to 73, memory about 95% used.

1. The host state guard waits five seconds at most (`total-recall/src/core/plugin-state-store.mjs`). A write that loses that wait throws "Plugin state mutation is busy; timed out waiting for the guard". No Metaharness store retries it, so a review ledger row, a queue update or a receipt is lost on one busy moment.
2. `includedAdmission` in `src/included-usage.mjs` reads the Claude token through Auth and labels every error `auth`. The guard timeout in job `mx8f25a9-c3367cf1` was reported as an authentication failure of the reviewer for this reason.
3. `total-recall context` took 2 minutes 35 seconds at load 73. Host preflight allows it 60 seconds (`total-recall/src/core/preflight-receipt.mjs`, `runSelf`), and prints "context exit=?". Four acknowledgements in a row failed this way. An agent session whose preflight fails runs no tools, which is how the manual Claude review of `818762a` ended. Owner: Total Recall core.
4. `src/worktree.mjs` runs `git status` in the operator's checkout with optional locks on, so a background status takes `.git/index.lock`. An empty stale `index.lock` appeared twice in this checkout (20:55 and 21:14 MST) with no git process alive. The cause is not proven; git's documentation tells background tools to set `GIT_OPTIONAL_LOCKS=0`.
5. Metaharness starts every submitted orchestration at once. Nothing admits work by machine load, and findings 1, 3 and 4 follow from that. Not changed here: it needs its own design.
6. `test/model-selection.test.mjs:63` and `test/session-codex.test.mjs:480` failed in the full run at load 43; whether they fail on a quiet machine is to be checked.

## Managed Decision Auth recovery and Jobs HTTP gate

**A-D01.** Metaharness recorded orchestration `mx8ivbbr-6c3e1d48` as cancelled. Its worker checkpoint is `b96a5026381eeb1e6e6962838be9d8492c4b3f74`. The recovered [verification record](evidence/decision-auth-verification-2026-12-04.md) documents the native pre-provider failures, the configured Jev HTTP 200 response, and the focused checks. The provider success used candidate source overrides. Installed Mini Auth and Project Manager are linked to their owner checkouts, Decision is installed from `aeba0069`, and Metaharness is linked to a checkout with concurrent changes.

**A-D02.** The current remote Metaharness default is `6bbb3a0b5677de7f57f509c0625796f9199cd94a` and includes `88e01b7`. It adds routing transport timeout provenance in the same module as the recovered Auth diagnostics. Both changes are needed. Adjacent quota job `mx8kp2p1-0e3f9d9f` is working on retry eligibility and orchestration in another assigned checkout. Its work needs reconciliation at integration. The Auth, Decision and Project Manager patches apply cleanly at their verified remote defaults. The assigned checkout is the only writable source target for this recovery.

**A-D03.** The [05:50:52 UTC snapshot](evidence/decision-auth-recovery-preview-2026-12-04.json) pins the first 76 incident rows, from `mx8fm4e0-56d9e117` through `mx8ign7i-7ff2c054`. The current installed queue reports the same two cancelled IDs and all 74 selected IDs waiting with zero attempts and review required. The other 33 historical eligible rows are outside the authorized set.

**A-D04.** Full gate `d3d0fb92-e32f-457f-862b-6aa8b9fbfadb` on clean `88e01b7` passed SSSS validation, passed 652 tests and skipped one. The raw test output shows the live-stream case failed after 18.7 seconds with Fetch's timer abort. The unchanged isolated fixture also passed in 14.7 and 16.4 seconds and reached the 20-second outer limit under load. In the timed trace, the stream opened with HTTP 200 in 1.4 seconds. The six authenticated requests before replay returned their expected statuses and individually took 1.6 to 3.4 seconds. The Fetch signal aged through all six requests while the fixture awaited cancellation. The outer timer cut off replay. The local transport does not use the remote eight-second follow wait. The fixture with phase-local deadlines completed in 36.865 seconds under load and preserved the full assertion sequence.

The cached official Codex CLI and app-server references describe native continuation and completion. The Decision owner reference and [official Decisions request schema](https://openrouter.ai/docs/api/api-reference/alphadecisions/submit-a-decisions-request) confirm the approved transport. The [Node AbortSignal reference](https://nodejs.org/api/globals.html#static-method-abortsignaltimeoutdelay) defines when the deadline starts.

A-D03 readback at 06:11:51 UTC and candidate preview at 06:13:11 UTC agree on all 76 current states. The candidate preview classified 74 as eligible and two as cancelled. The installed recovery command was unavailable. The prior successful provider receipt is in the owner ledger and used candidate sources. [Per-ID readback, owner trees and release commands](evidence/decision-auth-recovery-handoff-2026-12-04.md)

## R55 native Claude continuation audit — 2026-12-04

At 05:29 UTC the assigned checkout, local `main`, `origin/main`, and GitHub's `refs/heads/main` resolved to `88e01b7fe5878b103e43ff464e27f11ff09b4d3e`. R55 base `6a7dae1` is its ancestor. The retained merge `6eea4be` has first parent `2f2a02f` and second parent `53a597f`. The two R55 base trees match outside project docs. The second-parent source and test delta applies cleanly at `88e01b7`. Main has concurrent closeout changes and later project entries. The retained documentation patch does not apply, so the current project records are extended in place.

The current native Claude session reports terminal errors without carrying provider retry classification through to dispatch. The cached Claude headless reference documents the `system/api_retry` stream frame and its `error_status`, `error`, and `session_id` fields. The Cloud originals retained native sessions and have no recorded write branch. Each still needs owner-side successor, reset, workspace, and write-state verification before recovery. The current reviewer returns on a dispatch quota failure, and planner failover can misstate launch status or reuse an explicit job cap. R55's existing route, hold, and saved closeout paths already own continuation.

## R55 full-gate continuation — 2026-12-04

The original orchestration `mx8jjjsj-b9ad2899` was cancelled by SIGTERM. Its owner record preserves session `01a23f86-7f44-7671-97f0-4bff29dd784a` and branch `meta-harness/route-mx8jlkhb-de4ab181-1-codex` at `112eb31f5cc6a0aa508891a3cb56c53ca42b262c`. The cancelled row exposes its continuation and reports `canRetry: false`. The authorized continuation `mx8ksc5t-dab6be90` is active. Remote `main` advanced from `88e01b7` to `6bbb3a0b5677de7f57f509c0625796f9199cd94a` with the separate R57 integration.

The retained attempt passed fast gate `63f9c4e8-cf05-46b0-bdc2-362632f60c11`. Full receipt `f76ad413-8311-4efb-b2d0-ba5d272841bc` reported exit 2 on a dirty source tree based on `88e01b7`: 648 passes, 10 failures, two cancellations, one skip, and a passing SSSS check. Its serial reruns show six passes in the driver/cascade group and five passes plus an SSE timeout in the other group. The same SSE test timed out in isolation at 21.49 seconds and passed with stage tracing at 16.75 seconds. The original report checkout was removed. The prior job journal retains its receipt, failure output, and partial reruns. Independently, clean-main Code Quality receipt `d3d0fb92-e32f-457f-862b-6aa8b9fbfadb` records 652 passes, the Decision boundary skip, the same SSE case failing from a Fetch abort, and SSSS exit 0.

The old fixture uses a 15-second AbortSignal for both opening and consuming the live SSE response. Sequential authenticated controls run while the stream stays open. The prior passing trace saw headers at 2.834 seconds, cancellation at 9.887 seconds, and later replay/control checks through 16.937 seconds. The Mac mini reported load averages 56.7, 88.3, and 101.4 across 10 cores at 06:06 UTC. The clean `88e01b7` in-place Node suite with two concurrent files passed 653 of 654 with one configured skip, exit 0. The original SSE case took 18.134 seconds. The bounded run and the original full-gate receipt establish a load-sensitive baseline. The Decision Auth owner `mx8kt7wt-4af9008d` fixes the shared fixture and verified the case in 36.865 seconds while loaded, with the assertion set intact.

The retained reviewer re-selection can lose a native quota reset if the alternative disappears during admission. The orchestration also counts repeated reviewer quota refusals against the same allowance as launched reviews that produce no verdict. The configured 08:10 UTC reset remains in the fleet and VibeBrain Remote owner queues. Codex included allowance was observed at 73 percent. The local Claude quota command supplied no measured usage, and R57 received an independent Claude review at 06:04 UTC. R55 still requires its own verdict on the exact gated source.

Cloud observed usage-drain at 06:10 UTC. The Mini drain's last recorded execution remains the 22:05 Mountain slot with exit 124 despite its running daemon. Service changes remain with the authorized rollout and must follow gate and review evidence.

## Included usage replay and terminal failure audit — 2026-12-04 (A-146)

**Audit Status: Complete for the usage replay defect.** Audited the current `tr-plugin-meta-harness` checkout and the live owner CLI state before source changes. `total-recall meta-harness usage-queue` showed eight referenced orchestration holds and one additional current hold, all stored under their original IDs with `reason: quota`, `resetsAt: 2026-12-04T08:10:00.000Z`, and `needsReview: false`. The affected `mx8jfqgf-dfe2c978` record retains its branch, commit and saved Codex session in the orchestration checkpoint; its terminal receipt shows its completed VibeBrain subtask's goal check was unmet only because landing/deployment verification remained, then the parent received a quota hold. Replays must keep that exact ID and checkpoint, and completed subtasks must not be dispatched again. The live included-usage probe at 06:03:58Z read Codex at 73% in a 10,080-minute account window. This is current capacity evidence, not a 100% quota result. The earlier user-supplied live `usage-drain` result `shared-capacity` is a velocity-breaker hold, not provider quota; the queue correctly stores this as `reason: shared-capacity` when the result is `circuit-breaker`.

Source findings:

- `src/usage-queue.mjs:132-142,190-200` filters on the stored future `resetsAt` both when selecting eligible jobs and when claiming a manual retry. It therefore does not re-check today's admitted route until the old reset, even if another included harness now has capacity. The scheduled drain delegates to the same eligibility selection. The current eight held records therefore did not requeue before 08:10; one newer record has the same failure mode.
- `src/orchestrator.mjs:323-342` tries alternate included planners after quota, and its execution path preserves successful outcomes and saved continuations. However `:516-551` marks any thread with a held recoverable subtask `failed` and selects the latest pending reset with `.sort().at(-1)`, delaying the parent even when the earliest route could run. The execution-stage route, goal-check and independent-review paths must be followed as one checkpointed workflow. A completed write that only awaits review must stay on the pending-landing path so retry reviews/lands without rerunning the worker.
- `src/included-usage.mjs:321-332` applies the latest stored per-harness quota wall before `readCodexAllowance`. A fresh Codex account read can show allowance while an old receipt wall still blocks it. `src/learner.mjs:68-84` folds every quota/success receipt by harness only, so it cannot distinguish provider, exact model, quota bucket/window or an unrelated successful run. The repair must scope walls and clear/override only with fresh evidence for the same scope; a different bucket cannot erase a still-valid wall.
- `src/orchestrator.mjs:287-289` marks all replay nonrecoverable when a caller supplied any explicit token, turn or dollar cap and a launch occurred, including a definite provider quota refusal. Resumed saved attempts also need the caller's constraints. Replay may retain a cap only when cumulative measured usage proves remaining allowance; when the evidence is insufficient, preserve a visible verification hold instead of silently dropping the cap or failing to leave a durable record.
- `src/dispatch.mjs:129-139` catches direct usage-queue persistence errors and returns only `queueError` on the quota result. That does not make a durable replay. Orchestration has already created a durable parent record, but checkpoint/final write failures need to remain discoverable as an explicit verification blocker. Transport protocol/frame failures are classified as `transport` in the session adapters; they are distinct from provider quota and must not acquire quota walls or wait for a provider reset. The worker's broad text classifier and explicit frame/token-cap paths need regression coverage at these boundaries.
- Legacy internal reasoning records have no replay request. `archiveUnreplayableReasoning` archives those records and marks them failed, while `retryIncludedJob` refuses rows needing review or lacking replay. Explicit cancellation sets `replay: null`; completion also clears replay. Keep both terminal classes non-replayable. The originating reasoning workflow, rather than usage-drain, owns any future reasoning retry.

**Audit scope/evidence.** Read current `usage-queue.mjs`, `orchestrator.mjs`, `included-usage.mjs`, `learner.mjs`, `dispatch.mjs`, `reasoning.mjs`, worker/session classification paths and focused test declarations; queried the owning `usage-queue`, `watch mx8jfqgf-dfe2c978`, and included-usage CLI. The Codex transport correction at `a00f3ac` is reported by the operator as present on `origin/main`, with all 29 `session-codex` tests passing on the Mac mini; this is distinct from provider quota evidence. No test/gate was run in this checkout. No production job was retried or cancelled during this audit.

**Disposition.** Implement the retry/admission, scope-aware quota-wall, held-orchestration status/reset, constrained-replay and durable-storage failure handling with focused regressions. Preserve the shared-capacity circuit breaker. Do not replay explicitly cancelled/completed jobs, expired legacy reasoning, or uncertain writes without verification.

The scheduler owner `mx8kp2p1-0e3f9d9f` retained its queue and thread repair at `67738d8fb3990d0de9250d716c000dbb4a82fc32`. Its latest owner record reports a quota hold until 09:40 UTC. The saved change replaces the reset-only eligibility and claim condition with the existing live-admission retry path. Its changes overlap R55 only at surrounding queue and test context. The held row remains the source of the original operation and constraints.

The default branch advanced to `4ba11cb` before the R55 check completed. The two revisions overlap in the CLI and queue. The clean `e2a1aa9` Mac mini full-gate receipt `c252a5fb-9207-4d44-90df-19ffbd77ac90` passes both configured checks. The combined revision still requires its own gate and review.

Full gate `c743c2bf-72d1-4e93-b573-5fdeee22a243` on `8d4a185` reports three failures with the same missing fleet route. `7f17abf` made `hostModule('mesh')` wait for a live roster. The maintenance router calls it during module import, which prevents registration when live Mesh status is unavailable.

## Fleet discovery and sandbox placement

- Cold Metaharness commands reported every registered node offline, including the Mini itself. The Mesh CLI reported the Mini, MacBook and droplet online. Direct Mesh execution on the MacBook and droplet succeeded. The cloud job `mx8le0jd-5c6fb9ee` failed before provider launch with “The requested MetaHarness node is unavailable.”
- The Mesh owner awaits `ensureMeshStatus()` before synchronous reads. Metaharness imports its getters through a compatibility module and reads without that refresh. The fleet listing, remote execution and peer controls share that dependency.
- The live-status fix initially made the maintenance HTTP router depend on live Mesh at module import. On the isolated test host, the router did not mount. Load its Mesh owner without probing and await discovery only for authenticated maintenance requests.
- The orchestrator defaults to local execution. It has no configured peer workspaces or admission for offloaded work. Existing route execution creates an implementer branch and can run local builds and gates wherever the routed job runs.
- Cloudroom Core responds to ready, capability and session reads. The installed plugin owns authenticated session creation, prompts, events and close. A configured Core or advertised model alone does not prove subscription eligibility or isolation from the host checkout. The environment supports direct workspaces as documented in the [Cloudroom Core setup](https://github.com/davidondrej/cloudroom/blob/main/core/docs/setup.md).

## MH-STASH-01 intake

- Stash `62a1dce7937f10ef5174597e24d488c3357d27c7` contains 19 paths, including two untracked files, and starts from `88e01b7`. Intake compared it with local `391881f` and verified remote `main` at `486f62f`.
- Automatic branch sweeping already landed in `88e01b7`. The stash adds branch inspection and a manual landing path. The saved landing path pushes and deletes refs, so it must be checked against the existing closeout, test, review and authorization contract before reuse.
- System Monitor's checkout cleanup loads `workspaceOwnership` and `beginWorkspaceRemoval` from the installed Metaharness owner. The Metaharness source on `main` lacks that module. The stash supplies it and adds claims to worktree creation, dependency provisioning and dispatch. This is source evidence. Installed compatibility and the cleanup race still need verification.
- The stash suppresses refusals that echo an existing quota wall and proposes early rechecks. The history ending at `e3ee53a` has separate planner and retry accounting. Compare the two paths with the current queue before deciding where an early check belongs.
- The prepared integration at `8269a22` combines the Decision Auth recovery guard with early queue admission, native quota recovery and measured planner caps. It contains the fleet source through `486f62f`. A merge preview against the intake commit confined conflicts to the private Architecture, Development Plan and Tracker. The older `d530076` candidate also conflicted with fleet source.

## Host capacity admission continuation — 2026-12-04

The saved Metaharness revision `9ea67c9` verified the status command and compact count on the Mini. Its verdict reads periodic telemetry, and job starts can proceed independently of that verdict. System Monitor's live load and saturation math sits in the CLI, while its declared capacity runtime exposes caches. A cached count cannot close the interval between a job's admission and its PID registration.

Disk recovery job `mx8i5h9q-2efec04f` received coordination request `a4678c2d-2d18-4860-91b6-8e862d2abba6`, reported 117 passing tests and released its gate window. The job is now terminal. Its current System Monitor edits are still present, including the prior tracker entries. Project Manager's current plans show Metaharness marked on hold and System Monitor with seven unresolved attempts. Review the existing receipts before running one check at a time on the Mac mini.

The first complete concurrency evidence must use a node-wide reservation store. `configDir()` follows the active `TR_SECRETS_BRAIN`, so it can select a different state document when a plugin invocation carries a scoped brain. The clean full gate `39e8c2e9-705d-4c96-ab90-45749ec35215` also exposed a fixture error. Its inherited Code Quality plugin identity made the Metaharness configuration loader ignore the test override of one job. The four arrivals used the actual default of four. The raw receipt identifies the extra arrivals through the exclusive winner marker.


## Capacity verification follow-up — 2026-12-04

Audit Status: Complete for the capacity acceptance follow-up. In `src/remote-operation.mjs` and `src/executor.mjs`, executing remote operations wait for a final reply within an SSH deadline. The destination can outlive a failed transport, but the caller has no reliable receipt. Project Manager can inspect the project but cannot coordinate direct verification. The Jobs HTTP receipt proves a hold but leaves the operator's interactive Chat presentation unverified.


## Capacity-held prompt verification — 2026-12-04

Audit Status: Complete for final capacity acceptance. The Jobs service returns capacity hold information on creation and GET. The original journal stays fixed through a replay and the SSE response only projects that journal plus a terminal result, so an open client can miss the queued-to-running transition. The installed Automations receipt at 14:12:11Z confirms the configured Mac mini task ran, but does not tie that slot to a specific capacity replay.

## Lesson Review usage-limit failover — 2026-12-04

Finding: a background Lesson Review stopped on a 5-hour included-usage limit ("You've hit your 5-hour limit · resets 2:40am (America/Denver)") before producing analysis. `runApprovedLessonReview` in `src/reasoning.mjs` routes once, dispatches once, and on a `quota` failure calls `defer` with the reset time. Every other approved exact harness and model in the operator's reasoning configuration is ignored, so the review waits for the reset although ready included-usage harnesses exist. Source: `src/reasoning.mjs` (`runApprovedLessonReview`), with `routeTask` in `src/router.mjs`. Verified by reading the code; the reset-wait behaviour is the defer branch. Not yet verified: whether `routeTask` re-selects a harness whose quota receipt is not yet written, which is why failover must exclude the failed harness explicitly. Dispatch result shape used: `failureKind: 'quota'`, `error`, `resetsAt`. A `circuit-breaker` failure is global and still defers without failover.
## Decision availability and original parent recovery (2026-12-04)

The installed Mini quota status shows Codex ready with measured included allowance and Claude ready. A route in the iiiii-holdco workspace admitted exact models on both. The original CTO parent `mx8g07e5-e034dc0c` remained queued with a Decision availability error before a planner launched. The configured `decision/default` profile had a primary and an Auth-backed fallback. Metaharness passed an explicit provider and disabled fallback, which reduced the profile to the primary. Its planner classified Decision unavailability as requiring review. The daemon therefore omitted otherwise safe original jobs.

The full gate also caught a prelaunch brief-path failure when a real abbreviated Git commit contained only digits. The parser discarded the token before asking Git to resolve it and validated against only one end of the range.
## Automated placement and closeout (2026-12-04)

The 11:50 Mini usage-drain slot failed when a detached retry exited before writing its PID receipt. Early admission failures could leave an empty reserved log. The capacity-hold transition also rejected verified pre-planner recoveries that the queue had already deemed retryable.

Cloudroom returned a Claude usage limit during the live automatic placement check, with one closed attempt and no Codex attempt. The capability catalog's Codex auth flag proves that the API supports login. Account response evidence is needed before changing admission.

Automatic analysis currently requires repeated workspace mappings. The Brain Registry has stable project IDs and verified local paths that can identify the same registered checkout on another trusted node. The cloud daemon listed the System Monitor fleet refresh task as unplaced.

Metaharness applies the origin host reservation before checking explicit mesh and Cloudroom placement. The peer selector compares job counts and has no destination load check. A Cloudroom startup exception refers to an undeclared variable and can hide its cleanup. Closeout holds an immutable branch when a reviewer is unavailable. Publication races and cleanup failures lack comparable durable retry handling.

## Whole-host admission — 2026-12-04

At 20:23Z the Mac mini held every Metaharness job at 1.10 load per core against the 0.85 limit while Metaharness counted only 1 managed job of 4. A Code Quality full gate (PID 90393, `check.mjs --tier full`) had run for 33 minutes outside Metaharness accounting; the 15-minute load reached 13.6 on 10 cores. The capacity queue held 73 `host-capacity` rows, the oldest from 13:06Z.

- **AH-01.** Admission counts only Metaharness jobs and reservations (`src/capacity.mjs` `currentIds`). Gates and other heavy commands are invisible, so Metaharness reacts after saturation instead of reserving room.
- **AH-02.** `eligibleRetries` (`src/usage-queue.mjs`) allows one retry per workspace. A running orchestration parent in `total-recall` (`mx8tiwjz-fd5c1ff4`) blocked the two Lesson Review jobs `request-487c5adf…` and `mx9f8abo-6d85666e` even when capacity admitted. Orchestration workers run in their own worktrees, so the rule is only needed for jobs that edit the workspace in place.
- **AH-03.** The queue has no priority. Retries run oldest attempt first, so Lesson Review repairs wait behind bulk Project Manager submissions.
- **AH-04.** 41 waiting rows carry `needsReview` and never retry automatically. They need an owner decision; this pass reports them and does not change them.
- **AH-06.** Repair jobs from System Monitor alerts had no model policy. The responder called `route` without a role, so Metaharness offered every eligible pair (live 2026-12-04: Decision fallback picked Codex `gpt-6-luna`). Greg's requirement: every job that comes from the System Monitor runs only on Claude Opus or Codex `gpt-6.2-sol`. `route` took no `--role`, and the dispatch request had no `role` field.

## Operator alert response — 2026-12-04

Live reads on Gregorys-Mac-mini.local between 20:39Z and 21:16Z, at Greg's report that the same alerts kept arriving with no follow-up.

- **AH-05.** The alert responder dispatched a job for each failure alert, but every job (`request-539676cc…`, `request-2c1fb3df…`, `request-c50c3deb…`, `request-b3851799…`) was held for `load-per-core-limit` at 1.18–1.72 load per core against 0.85. Held dispatches carried no priority, so they sat behind normal work. Closed by AH-05 (critical priority).
- **AH-07.** A waiting job's priority could not be changed after it was queued, and all four alert jobs share the workspace `/Users/gregoryiteen/github`. `eligibleRetries` allowed one non-isolated retry per workspace, so only one alert job could lead the drain even though each read-only dispatch runs in a disposable checkout. Closed in 0.5.39.
- **AH-08.** A held dispatch never leaves the saturated origin. `src/background-dispatch-worker.mjs` calls `reserveCapacity` and, on a hold, queues locally. `placeFleetJob` (`src/fleet-placement.mjs`) is used only by `orchestrate --read-only`. At 21:14:37Z `capacity-status --all` reported the MacBook at 0.48 load per core with 0 jobs and the cloud node at 0.80 with 0 jobs, both `admit`, while the Mac mini held at its managed-job limit. Agent-closable.
- **AH-09.** Cloudroom admission at 21:15:22Z: Claude connected on the Max plan with 11 exact models; Codex `account-not-connected`. Cloudroom fallback therefore cannot place Codex work. External operator gate: the Codex sign-in on Cloudroom is Greg's.
- **AH-10.** The Mac mini load is not Metaharness work alone. Samples at 21:13Z showed bursts of `plugin-runner-child` processes and `plugin refresh --global` spawned by the Total Recall daemon (`daemon-loop.mjs`, PID 926) at about 50% CPU each, a second session's full Metaharness test suite, the OpenClaw gateway (`--max-old-space-size=8192`), WindowServer and Screen Sharing. No owner command reduces load: System Monitor only measures it. Agent-closable at the owners of the recurring tasks; to be traced through `automations activity`.
- **AH-11.** The full suite fails `test/internal-reasoning.test.mjs:151` (expects `claude`, gets `codex`) with and without this work, on `main` at `ed4c6c7` and `7e156e1`. Agent-closable.
- **AH-12.** `release all tr-plugin-meta-harness` for 0.5.38 reported one propagation failure in another registered repository. The package itself verified on npm. Not yet identified. Agent-closable.
- **AH-13.** Operator alerts arrive from the Hermes Telegram bot because Operator Alerts sends Telegram through `TELEGRAM_BOT_TOKEN`, the Hermes bot's token. Delivery works; the sender identity is Greg's decision (Operator Alerts owner).
- **AH-09 correction (21:30Z).** The Codex login on Cloudroom is not a separate operator sign-in. Greg: "THE MESH OWNS AUTH AND ALL THE SECRETS"; the mesh nodes are one machine. The Codex login belongs in mesh Auth and reaches every node, including the Cloudroom agent account, through an Auth login projection. Owner: tr-plugin-auth (AUTH_CARD), with Cloudroom consuming it. No longer an operator gate.
- **AH-14.** The official documentation cache misses pages that cached pages link to. Live 21:28Z: `docs-read --agent codex --url https://learn.chatgpt.com/docs/auth/ci-cd-auth.md` answered "Official document is not cached", although the cached `auth.md` links to it, and `docs-status` reported Codex `complete` and `fresh` with 205 pages. Cause: `refreshDocumentation` (`src/documentation.mjs`) follows links only from the `llms.txt` catalog for a `catalog` source, and the vendor's catalog omits the page. Agent-closable.

## Mission priority and offload destinations — 2026-12-04

- **AH-16.** Greg's work in this Chat thread waited behind operator alerts and a backlog of 127 held jobs. The queue had no level above `critical`. Greg: "THIS IS MISSION CRITICAL WORK HERE ... BEFORE THE FUCKIGN ALERTS", and "NOT AL JOBS IN THE CHAT ARE". So the new level is not a blanket Chat priority. It is for work Greg names mission-critical. Lesson Review jobs were also low in the order; Lesson Review rows were moved to `critical` by hand at 21:40Z. Agent-closable.
- **AH-15.** Offload destinations stop at mesh nodes and the open-source Cloudroom sandbox. Greg also wants the hosted Cloudroom account and his cloud runs on both Claude and Codex as destinations ("MAKE SURE WE ARE USING CLOUDROOM ACCOUNT TOO", "MY CLOUD RUNS ON BOTH CLAUDE AND CODEX"). Official sources: Claude Code on the web (`claude-code-on-the-web.md`) and Codex cloud tasks (`cloud.md`, `developer-commands.md#cli-codex-cloud`). These run against a GitHub repository in a vendor environment, not a local checkout, so they suit read-only analysis and branch-producing work that lands through review. Not implemented. Agent-closable after the hosted Cloudroom account parity work in orchestration `mx9i0o55-0c99eff7`.
- **AH-08 finding (21:40Z).** Placement refused any workspace with no registered project ID, the Jobs API create dropped `resultSchema` and `role`, and an explicit destination refusal (HTTP 400/403/404/409) stopped failover even though nothing started.

## Mac mini load sources — 2026-12-04 (AH-10)

- **AH-10 finding (22:14Z).** Live, Gregorys-Mac-mini.local: load average 23.9 on 10 cores, while capacity reported one managed job and held every new job (`load-per-core-limit`).
  - The top consumer was the orchestrate process for `mx9gydsc-eef04638`: 95% CPU for 71 minutes. `sample` showed nearly all of its time in libuv timer callbacks.
  - Its job events file was 6.6 MB and growing, because every Codex delta is mirrored into it.
  - Cause: `tailInbox` (`src/control.mjs`) polls every 50 ms, and each tick reads and JSON-parses the whole events file to collect acks, then the whole inbox. Three watchers run in the orchestrate process during a session: driver, deferred and MCP. The Codex MCP child runs a fourth.
  - CPU cost grows linearly with the job's history, which makes a long job a host-wide load source. Agent-closable.
- **AH-12 root cause (22:10Z).** Peers stay on old Metaharness versions because core `total-recall-brain` 3.52.20 marks every default plugin `package` and never checks a git install against its remote. Owner: Total Recall core. Submitted as mission job `mx9ji3ql-fcf252a7`.
- **AH-13 false landing failure (22:30Z).** AI Models job `mx9gydsc-eef04638` met its goal: its worker pushed `359ec48` to `main` and two verification commits followed. Closeout still reported `failureKind: landing` with "Applying the job to the remote default branch failed".
  - Cause: `closeOutJob` (`src/closeout.mjs`) treats a job as landed only when its whole patch reverse-applies on the remote tip. It never asks whether the job commit is already in the remote history. Later commits that edit the same files make the reverse check fail, and `apply --3way` then conflicts with the job's own changes.
  - Fix: a job whose commit is an ancestor of the remote tip is already landed. Closeout records proof and cleans up without applying, reviewing or pushing again. Agent-closable.
- **AH-14 follow-ups refused for held jobs (22:33Z).** `meta-harness reply` on held orchestrations `mx9gnrbj-4d3d5de8` and `mx9goltw-bc090943` returned "Job ... has finished." `appendCommand` (`src/control.mjs`) refuses any job with a `result`, and a capacity or goal hold writes a held result while the queue entry stays open. Chat must send follow-ups to the same job, so a held job needs a durable follow-up that the resumed run receives. Fixed: `addQueuedFollowUp` stores reply and goal text on the waiting orchestration row (at most 20), and the retry gives them to the planner, every unfinished subtask and every continuation through `withFollowUps`.
## Lesson Review recovery — 2026-12-04

- **AH-17.** Jobs `request-31bf5e5e` and `request-487c5adf` reached Claude with task context. The durable goal receipts show CLI approval timeouts and preflight failures. The Lesson worker sets `operator` approval; the Claude driver removes its default permission mode in that case. Bootstrap records a directory receipt, but the worker is told never to refresh it. Dispatch also discovers the CLI using a broader PATH than the child inherits.
- `request-1c80631b` failed Decision credential audit before worker launch. Its saved subtask records `launchPrevented: true` and `auth_audit_unavailable`. `mx8nhyux` is a general orchestration about Lesson Review and Automations, with a retained branch/session and an empty resume, rather than an internal Lesson submission.
- The orchestration excludes Lesson jobs from native continuation. The queue currently requires a person after an unfinished goal or empty continuation, even when a recorded checkpoint permits recovery.

## Lesson Review queue expiry — 2026-12-05

An internal Lesson follow-up remained replayable hours after submission. The operator requested a queue reset and automatic expiry. Four pending Lesson-related jobs were cancelled in place. The drain imposes a retry interval but has no maximum age for Lesson follow-ups, and manual retry checks no age.

The approval alert was generated by the Lesson worker's explicit `operator` policy. Managed sessions, including retries, carried that setting into the native drivers and MCP. `rules` also added a model decision to tool use. The native harnesses already support automatic operation with their configured hooks in place. [Claude Code permissions](https://code.claude.com/docs/en/agent-sdk/permissions) and [Codex App Server](https://learn.chatgpt.com/docs/app-server) describe the existing controls.

## Operator-owned configuration

The published package contains executable model preferences for repair, review, quota recovery and metered fallback. These choices must come from the installed plugin record. The npm package inventory contains no saved configuration files.

## Mesh admission for standard orchestration

The mission job `mxb011dr-0f7a8f97` stopped at the Mini’s local reservation, although fleet capacity reported an admitting MacBook. The standard CLI and host retry path reach the queue without checking peers. An idle node alone cannot run this particular job. Neither the MacBook nor the cloud node has the registered portfolio workspace.

## Provision missing mesh checkouts from Git

The 0.5.51 placement probe rejected the MacBook and cloud node because neither had a registered checkout. It never looked at the source repository’s Git origin or tried to fetch the requested commit.

## Project Manager job titles

The active Metaharness feed returned Project Manager tracking UUIDs in the title field for running and queued retries. Project Manager uses that exact raw value to recover an interrupted submission. The orchestration queue retains its assignment and may also retain its generated thread title.

## Live peer failover and saved model admission — 2026-12-06

The MacBook and cloud returned live Metaharness capacity after activation. Their installed routing profiles matched. The Mini had a Codex-only worker and review policy, leaving the first subtask of `mxblp3re-2c29916f` without a different model family. Restoring the existing fleet policy on the Mini admitted exact Claude and Codex models. The stored first subtask reports the exact empty-candidate refusal, with no branch, commit, saved continuation, or pending landing. The router omitted its prelaunch flag, so the queue requires review despite a completed planner and no started subtask.

Live read-only probe `mxbopaai-7f49781f` reached the MacBook and opened Claude session `ee1314ea-c357-40ba-a3f8-078eefe0b8d0`. The provider sent `oauth_org_not_allowed` with zero tokens and the terminal wrapper recorded a generic agent failure. The installed failover loop already retries a settled authentication refusal. The driver now preserves the typed native rejection for that terminal result, and successful peer placement retains earlier refusals in its receipt.

Cloud probe `mxbos5ul-2f754615` uncovered an invalid Git marker inside the root home directory's Hermes cache during workspace protection. Further probes use the dedicated workspace owned by the existing `metaharness` agent user. The routing and credential probes did not detect Claude's organization refusal before the first actual turn. The Portfolio Site retry's first native Codex session confirms that model selection advanced after the Claude refusal.

Metaharness 0.5.60 passed the clean Mac mini test and SSSS gates at `ae3b41b3db610d0caf13ddaa7914160413e719bf`. npm's publish receipt confirmed the package after 20 checks. An independent tarball download produced the registry SHA-512. All three enrolled installations read back the same Git-managed digest and active policy. The broad dependency propagation step returned two missing temporary brain roots, `/private/tmp/vbr-brain-a` and `/private/tmp/vbr-brain-b`. The Metaharness consumer report contains zero dependency-based consumers. The installed fleet uses Git-managed plugin sources.

Production smoke `mxbp6u6x-5f2ae435` moved from MacBook to cloud after the first provider refusal and returned to the MacBook after the same refusal on cloud. The terminal Codex receipt independently returned `metaharness-failover-ok` under the same orchestration ID. Claude's subscription organization rejected native turns on both peers. The failover implementation carries the settled admission refusals and retains Decision's exact-model and included-usage checks.

The independent cloud run `mxbpc6aw-f41175df` returned `cloud-failover-ok` when the MacBook's probe workspace was unavailable. The origin selected Codex `gpt-6-luna`, while destination `mxbpcqoy-f7994666` reported `gpt-6.1-terra`. The peer job API's selection object identifies the brain, so the earlier dispatch only forwarded the model as an adapter option. Codex's app server receives an exact model only when the session request carries `exactModel`. This is a destination handoff defect exposed by the two-way live check.

Metaharness 0.5.61 binds the approved model to the native session request for included-use read-only peer dispatches and rejects a substitute in the returned receipt. Tests cover both the native handoff and compatibility with older peers. The clean Mac mini gates passed, and all three active installations match the Git release. The post-release cloud probe reached routing but had no eligible model because of the verified provider account restrictions recorded in the tracker. The earlier cloud response proves that it executed the task and exposes why its exact-model verification remains open.

## December 11 manual reconciliation

The December 11 manual reconciliation restored 77 original refs into an independent verification repository. Divergent branches include older overlapping implementations and unresolved experiments; they must remain recoverable, not be represented as fully merged. Native non-Codex gate adapters depend on missing Core callbacks; exact planner effort, live model inventory, alternative retained-handoff publication, and intake/performance extensions require separate integration. An unsupported Core paid-fallback field and legacy direct Lesson Fix submission remain outside this release. No provider jobs were launched.


### December 12 native producer ownership migration

Core Lesson Fix and CLI Curator preserve the exact selected subscription model, existing deterministic job key and durable hold owner using the one-use native selection API. Google Accounts passes its bounded one-turn structured schema to the native research owner. Publisher uses an exact local model and named private scratch files, copied into containment only after validation. Code Quality reads the canonical reserved case, isolates the repair and retains its exact commit for the original independent gate; no automatic publication. No caller-declared authorization flag is accepted. Paid fallback, installed fleet proof and synchronized deployment remain separate acceptance gates.

### A-DEC12-06 source verification checkpoint

Native execution verification and adoption now use successful non-voided local receipts with explicit zero exit, exclude planner/route/gate-only records and never infer execution from parent success or ambiguous legacy logs. New dispatch receipts retain the available session and job IDs; coordinator and routed attempt projections preserve node, exit and session evidence. Focused fixtures passed 82/82 and final updated subset 45/45. Actual installed fleet proof and clean full-gate verification remain open. Project Manager confirmed disabled dispatch with zero running, waiting or dispatching jobs; the operator requires the hold to remain in place.

### A-DEC12-03 HTTP recovery delivery checkpoint

Read-only audit confirmed three original Portfolio Site quota parents are still waiting in the durable queue under the disabled execution policy; the historical parked parent `mxdoqu12-baae58bd` is cancelled in the canonical queue. The old terminal log is a historical hold, not current execution truth. HTTP Jobs now follows an ordinary quota hold's exact queue ID in its initial receipt, checks the retry log's parent identity before exposing its result, preserves the original caller ID through cancellation and terminal streaming, and projects a single orchestration's structured deliverable. The isolated recovery/HTTP/host/terminal suite passed 19/19. CLI observation parity and installed fleet delivery still require verification. Full gate at `9de9aa8` passed 870/872 (two skipped) and SSSS, but the receipt marked dirty source due to concurrent manual changes. Keep execution disabled.

### CLI recovery parity checkpoint

CLI watch, cancel and controls now consume the same durable owner snapshot as the HTTP Jobs API. A held outcome remains explicitly nonterminal for existing Mesh callers, and exact-ID terminal watch returns current recovery evidence instead of the historical hold log. Twenty-seven focused tests passed, including CLI/HTTP structured result equality and original caller cancellation. No live execution or activation; full clean release gate still required.

### MH-STORAGE-06 read-only inventory checkpoint (December 12)

The dedicated storage-inventory command joins the canonical local receipt ledger, job/session metadata, exact queue rows and retained subtask sessions; classifies managed Codex rollouts without inspecting their message content, and compares both compressed and uncompressed interactive history. Mixed operation/harness metadata is ambiguous, not proof of a native owner. On the Mac mini 792 files totalled 1,646,300,364 bytes; all remain protected, including one overlapping interactive ID. Three focused tests passed. This command never archives, restores, deletes, or launches work. Other native providers and a verified archive/restore contract are outstanding. The 76 original Decision Auth parents were separately reconciled: 76 cancelled, zero missing and zero eligible; 74 changed since the saved readback.

### Native archive/restore and shared-store audit checkpoint

Installed Codex 0.174.0 generated schema confirms native archive, unarchive, thread read and archived list. A disposable local HTTP fixture with an isolated HOME and no inherited auth performed one synthetic turn and archived/restored the thread under the exact ID. The rollout hash and turns were identical; archive/restore made no fixture-model calls. Repeat with `node test/probe-native-archive.mjs`. This is protocol verification only; no archival of real history is authorized.

Read-only shared-directory observations on the Mini: Claude projects 3,269 files / 2,259,148,890 bytes; 1,363 filename identities matched saved job/session evidence (744,060,428 bytes), not exclusive ownership. DSH sessions 3,908 files / 105,106,541 bytes, no exact matches against observed UUID evidence. Pi sessions 6 files / 1,196,309 bytes, no matches. Hermes session directory empty; other stores and state databases were not covered. All shared-store files remain protected, including interactive and unidentified records.

The full clean gate at `dbb3b54` run `899eedb9-e3c9-462e-981a-8b6ae4302e79` passed 877 tests and SSSS, skipped two and failed Home coverage for the new command. The replacement includes a browser-safe aggregate-only storage view, exact details restricted to CLI, and no write controls. Ten focused tests passed and headless Chrome rendered the view at 390 and 1024px, with an invalid response rejected. Full re-gate remains required.

### Release candidate regression repair

The 0.5.70 version-only candidate 3f5ed48 failed its clean gate (294ffab4-682b-4ef3-90a3-866c4bb2511e) on the real OpenClaw integration: the fixture inserted a stub node on PATH, so an env-node executable could return no version. Removed only that fixture stub for the native integration and preserved actual installation, runtime inspection and removal assertions. Also moved the Lesson Fix manual-only refusal ahead of routing and rejected managed-worker selection. Focused 55/55 tests passed, including real OpenClaw 2026.12.10 with unchanged live config. No production dispatch or activation. Previous clean source 8e8fde1 had 878 passes, 2 skips and SSSS pass and was pushed; 0.5.70 still needs its own clean gate.

### Exact terminal recovery receipt reconciliation

A queue update can settle before its CLI worker writes the terminal log. The shared observer now validates the exact usage-retry operation, parent ID and compatible outcome; while the exact receipt writer is live, caller state remains nonterminal and finalizing, controls refuse and reconnect emits no terminal frame. The observer rereads the log after losing the PID marker, because the worker appends before removing it. Missing, mismatched or unrelated receipts fail closed with review required, not synthetic success. Cancelled queue rows never adopt a prior payload; an exact linked quota owner is fetched without mapping the entire queue and the native background observer uses the same receipt logic. Direct legacy rows without an attempt ID retain their historical queue summaries. Focused 34/34 tests passed. npm 0.5.70 subsequently returned the matching published SHA-512 integrity hash; both peer installer commands timed out after installation, but independently verified 139-file content and inactive state remain valid. No real jobs launched.

### Reserved gate repair revision pin

Model admission can await external checks after the initial reserved repair read. The native background owner now passes the exact canonical revision and an owner revalidation callback into the contained dispatch engine. The engine requires a local retained write workspace, verifies the reservation and source HEAD before creating the worktree, pins its base explicitly, then revalidates owner, source and isolated HEAD before the worker call. A refusal after isolation does not commit or sweep unrelated work; unexpected dirty source or moved isolated HEAD is retained for review. Twenty-nine focused tests passed, including a base changed during admission, a revoked reservation after isolation and an exact successful fixture without publication. Real provider acceptance remains unverified while held.

### Publisher detached input lifetime

The Publisher caller removes its original scratch in a finally block even if bounded observation times out. Metaharness now copies only validated, bounded named files into a distinct private temporary snapshot before starting the detached worker. The authenticated detached payload binds its exact snapshot path, model, local read-only permissions and no quota replay; the worker releases its own snapshot after recording the terminal result. A caller may dispose only an explicitly pre-launch-refused unowned copy. Ambiguous ownership is preserved, not blindly removed. Test coverage includes simulated timeout and caller deletion, rejection of original scratch disposal, and a real isolated detached owner that refuses disabled included billing and removes only the transferred copy without a provider turn. The prior repair pin passed the clean full gate with 885 passing, 2 skipped, SSSS passing, and was pushed.

### Journal replay integrity

A partial append previously caused CLI watch to discard all recent events. A malformed complete row could abort HTTP replay before the final result. The CLI now keeps complete records and marks incomplete evidence; SSE advances only at complete line boundaries, emits explicit warnings for invalid complete records, and reports an incomplete terminal tail while delivering the authoritative result at its existing terminal cursor. The fixture covers partial-write completion, corruption followed by valid activity, and exact terminal reconnect. Twenty-eight focused tests passed. Prior Publisher containment passed its clean full gate (888 passing, 2 skipped, SSSS passing) and was pushed; a read-only local snapshot scan found none abandoned.

### Legacy terminal journal and storage ownership follow-up

The clean e4e58a9 gate found one legacy quota recovery regression: valid completed journals may omit the final newline. CLI progress now accepts a valid final record only on terminal status, while genuinely corrupt or incomplete evidence refuses legacy quota recovery. Live partial rows remain uncommitted. Session inventory now protects direct queue owners, exact retry-parent relationships, retained checkpoint sessions, retained result evidence and duplicate IDs across active and archived native files; archive-verification candidates require exact matching terminal receipt IDs. The minimal queue projection omits replay prompts and workspace details. Combined 35/35 tests and the expanded five-test inventory suite passed. The actual CLI returned 792 managed files (1,646,300,364 bytes), no archive candidates, and archiveAuthorized:false. All sessions remain protected. The candidate 0.5.71 includes the post-0.5.70 verified source improvements plus this correction; exact release gate and package/fleet readbacks remain required.

### Consolidated 0.5.71 release

Exact revision 96e0ef8 passed full clean gate b3e8d7eb-8a87-4511-9b54-1c534a90660e with 891 passing, two skipped and zero findings. The 139-file audited tarball was accepted for npm publication; GitHub main was verified. Independent readbacks of the inactive Git installations on MacBook and cloud matched the linked Mini source across every release file (aggregate SHA-256 51c20eb7dbd8937ed4f9c2cc2f5735869054aeadc9c705dfa190a0a45414b398). Registry availability and final remote installer completion receipts remain separate checks. No activation or production job was authorized.

### 0.5.71 publication and installed read-only acceptance

The npm registry returned the exact audited SHA-512 for 0.5.71. Both installer transport commands timed out after their verified installations; the independent byte and inactive-policy readbacks stand. Exact release queue and jobs modules were inspected on all three nodes without activation. All 24 sampled recent job titles were nonempty and distinct from their IDs; 23 had repository fields, not necessarily verified repo identities. All four waiting records had original exact receipts. The MacBook auth-held parent request-3538121bb100cb1f24649552afea5a8f has no retry authority, zero attempts, and a request-shaped repo field. It remains protected for owner review. Active display was not exercised because all nodes are inactive. Parallel application-inference source changes were preserved.

### Application inference detached acceptance and MacBook hold

Preserved concurrent owner-routed application inference commit ec75c6e. Focused application, Publisher and reasoning tests passed 21/21. An additional real detached worker fixture proves private input cleanup after an isolated billing refusal, with no provider execution; all three application tests passed. The exact MacBook authentication parent is not eligible under the Decision Auth recovery policy (different failure, planning checkpoint, zero attempts); the preview was read-only and no queue row changed. Full clean gate required before publishing the new source.

### Application snapshot bounds and truthful workspace labels

The exact f862240 application integration passed the clean full gate (894 pass, zero fail, two skips, SSSS pass), run 77c0afe5-ed34-4da7-88ba-a9c439275bb2, and GitHub readback matched. Private evidence copying is now allocation-bounded by the checked file size, verifies file owner and stable metadata, and rejects hard links, symlinks and oversized input. Job display excludes known detached request IDs and generated private workspace names from repository labels, using a real queued label when present. Thirty-two focused tests passed in an isolated Git fixture and main checkout. The initial archive-only fixture lacked Git metadata and was corrected before its passing run. A-120 remains open: current disk headroom was 22 GiB and provisionDependencies can fall back to full frozen installation without a disk floor. No activation or queue mutation occurred.

## Peer admission status help

Total Recall’s isolated release audit found that `peer-admission-status --help` returns the protocol JSON instead of help. Its early dispatcher branch bypasses the normal help handler.

## December 13 UTC — 0.5.72 release closeout reconciliation

The exact MetaHarness revision `a4eb4df5906f01c9052281ee90bc021ed59a6d88` passed both configured full gates (test and ssss-validate), clean source, exit 0, zero blocking findings, receipt `85453785-9d1a-4241-8bbc-396a0c934b66`, completed 06:31:47 UTC. This supersedes the earlier failed dirty-candidate receipt `21ede28a-f655-48ea-ac35-1b92f593549a`. System Monitor 1.8.8 revision `3ca5c49a16becb79c5b78384e4565f9d1af12cb2` passed its two configured full gates (plugin-compliance and test), clean source, exit 0, zero blocking findings, receipt `a8cc0dd3-798b-41c9-9d45-8f72390368fd`, completed 06:33:28 UTC. The package and cloud installer outcomes are reported separately by the release operator; neither is established by these receipts.

Source review confirms `src/alert-response-owner.mjs` validates and binds reservation identity, but the sibling Operator Alerts checkout still calls the retired direct dispatch interface in `responder-run.mjs`. The binding is inspection evidence only and does not prove execution, destination verification or producer migration. That owner checkout has concurrent uncommitted changes. The scoped Project Manager status reports one project on hold and a cancelled parent. No activation or mutation of historical jobs was performed.

## December 13 UTC — bounded alert reservation identity

The persisted decision-reply token limit is present in the legacy dispatch request but absent from the native reservation descriptor and its fingerprint. The owner does not currently validate that decision_reply matches the incident or that the decision-specific turn/token limits survive reservation inspection. This is a source contract defect, not an observed live execution.

## December 13 UTC — exact alert request verification

The native alert reservation binds an owner and task digest but has no independent verifier for the complete proposed dispatch payload. In particular, schema, permissions, transport, and extra request options must not be inferred from the presence of a reservation.

## December 13 UTC — atomic alert intake claim

The existing owner request verifier and binding operation independently read owner state. Combining their outputs without a shared verified snapshot can bind different evidence than the request that was checked. An existing binding is observation evidence and cannot by itself distinguish the first claimant from later callers.

## December 13 UTC — detached alert claim consumption

The generic detached dispatch worker checks its inherited parent envelope but does not consume the alert-specific claim or revalidate owner scope. Generic capacity handling can offload or queue the request without destination-specific alert evidence.

## December 13 UTC — native local alert submission migration

The responder still invokes retired direct dispatch after saving its deterministic attempt. The existing generic launch-reuse result alone cannot establish that a preexisting job belongs to the alert. A missing receipt after an uncertain launch must not trigger a new attempt.


## December 17 UTC — MH-DSH-01: DSH-first recovery audit

Operator requests DSH (called DAH in the request) as primary; AGY, Claude and Codex are out of usage. Source manifest 0.5.80 has ordered routingProfiles, shared activation denial, exact pair selection and bounded retries. Installed configuration and harness list commands refuse while inactive. Prior primary-AGY global directive is stale; attempted replacement saved as draft rule-review-7e81b0e65152fcef because review requires inactive Metaharness. DSH health returned ok:true, headless; both configured profiles use OpenRouter DeepSeek V4.1 Flash, but catalogueSize=0 and preference=null. No paid inference or balance check performed. Prior tracker reports fleet held and queues empty; not freshly verified. Release gates and fleet parity remain open. No activation or job launch.

## P5 · Bounded execution · 19 December 2026
Audit Status: Complete for this local path. Worker bootstrap runs another help search after obtaining capsule hints. Planner recovery tracks usage but forwards the original limit to each worker. Review and escalation can reuse the original allowance.

## Shared live work across harnesses — 2026-12-21

The mesh orchestration path requires an exact clean registered revision before peer discovery. Dispatch creates scratch worktrees. These checks exclude remote agents from live shared work. The workspace gate also rejected CLI reads of the five documents as evidence.
