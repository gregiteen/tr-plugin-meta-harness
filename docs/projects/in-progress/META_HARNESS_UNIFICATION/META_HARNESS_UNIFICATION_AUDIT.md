# META_HARNESS_UNIFICATION — Audit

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
  6. Incorporate 2026 meta-harness innovations: unified usage/quota telemetry, live coding benchmark tracking, cost-vs-frontier smart routing with deterministic gate cascading, role-specialized multi-agent coordination with git worktree isolation, local agent mesh offloading, self-learning trajectory loops into SSSS proposals, proactive operator notifications, and a vendorable `capability/` brick with a bundled operational skill.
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
  - Conducted web and literature research on 2026 meta-harness architectures (Stanford Meta-Harness outer loop, RouteLLM, FrugalGPT cascading, SWE-bench Pro, Terminal-Bench 2.0, Artificial Analysis API, and rolling quota telemetry), documented in `META_HARNESS_RESEARCH_REPORT.md`.

## 2. Inventory
| Area | Path | Size | Authored / generated | Tracked in git |
|---|---|---|---|---|
| Total Recall Core Harness CLI | `src/cli/harness.mjs` | 4.3 KB | Authored | Yes |
| Total Recall Core Meta-Harness | `src/core/meta-harness.mjs` | 26.8 KB | Authored | Yes |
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
- Deprecated `gemini` adapter code in core meta-harness represents dead code that causes confusion.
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

The operator requires finishing Meta Harness before using it, then routing all tasks through it with concurrent independent agents. During repair, direct tooling and native parallel agents are authorized. Cloudroom follows. This entire project and its evidence moved intact from core into this owner repository; archival of the core location does not close unfinished work.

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
| A-047 | P2 | No standalone Cloudroom five-file plan found; only `cloudroom/README.md` and `setup.sh`, with obsolete dependency pins. | Preserve Cloudroom scope; audit/setup plan in its owning plugin before implementation after Meta Harness acceptance. |

Current official references fetched 2026-11-05: [Codex CLI reference](https://learn.chatgpt.com/docs/cli/reference), [Claude Code CLI reference](https://code.claude.com/docs/en/cli-reference), [Git worktree](https://git-scm.com/docs/git-worktree). These verify current noninteractive/sandbox/auth and worktree contracts; no new provider spending or deployment is authorized. Creative Search returned no relevant official results, so official pages were fetched directly.

## Whole-job remote execution audit — 2026-11-05

**Status: Complete.** The first completion repair now passes 33/33 focused execution/lifecycle tests (background Mini run, exit 0, `/tmp/meta-harness-execution-focused-20261105.log`). Its explicit rejection of remote isolated jobs prevents false local execution but does not satisfy R12 fleet execution.

| ID | Severity | Verified finding and source | Disposition |
|---|---|---|---|
| A-048 | P1 | `coordinator`, `cascade` and `review` lack complete remote job transport. The existing `executeOnNode(node, {operation:'direct', cwd, argv, timeoutMs})` already runs the owning installed CLI through recorded mesh access, but isolated flows currently reject remote nodes. Automatic placement has no remote workspace mapping. | Send the whole owning CLI job to the selected node with an explicit absolute remote workspace, force nested node selection to `local`, preserve remote job/branch identity and failures, and never infer a remote workspace from the caller's local path. Unmapped automatic recommendations must not claim execution. |

Source inventory: `src/executor.mjs` verified node lookup/access and streamed worker transport; `src/worker.mjs` direct CLI invocation; `cli.mjs` option forwarding; assigned coordinator/cascade/review and their existing tests. No new remote service/provider API is introduced. The current official Git layout/worktree references above define checkout ownership. Live Meta Harness task execution remains prohibited during repair; transport tests may inject recorded responses and must identify their synthetic scope.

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
