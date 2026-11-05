# Meta-Harness Systems: 2026 Research Report & Architectural Recommendations

> **Project Prefix**: `META_HARNESS_UNIFICATION`
> **Author**: Antigravity
> **Date**: 2026-11-02
> **Scope**: Industry research, empirical benchmark synthesis, economic routing models, multi-agent coordination, self-learning outer loops, and Total Recall + SSSS integration for `tr-plugin-meta-harness`.

---

## 1. Executive Summary: The 2026 Harness Shift

In 2026, software engineering benchmarks demonstrate a decisive shift: **the harness surrounding a foundation model now accounts for as much variance in task success and up to a 17x variance in cost-per-completed-task as the underlying model weights**.

Recent academic and industry research—including *"Code as Agent Harness: Scaling Post-Training with Execution Feedback"* (arXiv:2605.18747), the Stanford/MIT *Meta-Harness* framework, and the *Artificial Analysis Coding Agent Index*—proves three fundamental truths:
1. **Context Hygiene Beats Raw Model Scale**: Identical frontier models vary by up to 22 percentage points on *SWE-bench Pro* and *Terminal-Bench 2.0* depending on how the harness curates repository context, enforces preflight instructions, bounds shell outputs, and recovers from tool errors.
2. **Naive Cheap-Model Routing Fails on Software Engineering ("The Correction Penalty")**: Routing multi-file engineering tasks to cheap models without deterministic verification triggers retry loops that burn 2x–4x more tokens than a single pass by a frontier model. Cost optimization requires **Up-Front Task Complexity Classification (`total-recall decision`) paired with Deterministic Gate Cascading (`total-recall code-quality`)**.
3. **Single-Harness Lock-In Creates Quota Walls and Blind Spots**: Subscription harnesses enforce rolling 5-hour and 7-day quota ceilings, while metered harnesses vary wildly in tool-calling efficiency. No standalone CLI harness (`claude`, `codex`, `agy`, `dsh`, `hermes`, `grok`, `ollama`) can inspect another harness's quota, route around rate limits across a multi-machine mesh, enforce cross-harness memory invariants, or run heterogeneous adversarial verification.

By unifying `meta-harness` with **Total Recall** and **SSSS**, Total Recall provides capabilities that no standalone harness can achieve alone:
- **Universal Total Recall + SSSS Enforcement (`tr-preflight`)**: Every dispatched agent—regardless of vendor—receives a verified `ready:true` rule capsule, SSSS operation contract, plugin CLI catalog, and composable command surface before executing a single tool call.
- **Live Quota, Credit & Rate-Limit Telemetry**: Unified monitoring of rolling 5-hour and 7-day subscription windows, metered API credit balances (`OpenRouter`/`DSH`), and local zero-cost hardware headroom (`system-monitor` across the mesh).
- **Benchmark-Driven Cost vs. Frontier Smart Router (`meta-harness route`)**: Combines live *SWE-bench Verified/Pro*, *Terminal-Bench*, and *Artificial Analysis* intelligence with local empirical pass rates and Jev typed decisions (`total-recall decision`) to select the optimal `(harness, model, node)` tuple.
- **Verification-Gated Escalation Cascade**: Runs lower-cost or mid-tier agents inside isolated git worktrees, executes `total-recall code-quality` gates automatically, and escalates to a frontier model with the structured failure diagnostic only when verification fails.
- **Role-Specialized Multi-Agent Pipelines & Adversarial Councils (`meta-harness coordinate`)**: Orchestrates heterogeneous `Architect -> Implementer -> Verifier` pipelines across distinct model families so no model grades its own homework.
- **Zero-Cost Local Agent Offloading**: Routes continuous background sweeps, documentation audits, commit triage, and test-failure classification to local `ollama`, `hermes`, or `dsh` instances on whichever mesh node has free memory.
- **Self-Learning Outer Loop (`meta-harness learn`)**: Implements the Stanford *Meta-Harness* outer-loop paradigm by inspecting execution transcripts, exit reasons (`finished_reason`), and gate failures to update empirical harness scorecards and emit SSSS memory proposals (`total-recall proposals`).
- **Proactive Operator Notifications (`total-recall alerts`)**: Dispatches real-time alerts via OS notifications, `phone-companion`, or SMS when quotas cross 85%, when a cascade escalates, or when an autonomous pipeline reaches a human approval gate.
- **Vendorable Capability Brick (`capability/index.mjs` + `BRICK.md`) & Bundled Skill (`skills/meta-harness/SKILL.md`)**: Ships a zero-dependency, host-free orchestration brick that new projects can vendor via `total-recall plugin vendor meta-harness`, alongside a dedicated operational skill.

---

## 2. Empirical Research Findings across Core Pillars

### 2.1 Usage, Quota & Telemetry Monitoring
Modern coding harnesses operate under three distinct economic models that must be normalized into a single telemetry schema:
1. **Rolling Window Subscription Quotas (`claude`, `codex`, `agy`, `grok`)**:
   - **Claude Code**: Exposes rolling 5-hour (`rate_limits.five_hour.used_percentage`, `resets_at`) and 7-day (`rate_limits.seven_day.used_percentage`, `resets_at`) windows, plus session cost (`cost.total_cost_usd`) and context utilization (`context_window.used_percentage`).
   - **OpenAI Codex CLI**: Tracks 5-hour burst allocations and weekly plan allowances via local session state (`~/.codex/auth.json` and session logs).
   - **Google Antigravity (`agy` v1.4.x)**: Emits structured JSON (`--output-format json` / `stream-json`) containing token counts, latency, and `finished_reason` (`stop`, `print_timeout`, `interrupted`, `error`, `quota_exceeded`).
2. **Metered Token / Credit Pools (`dsh` / OpenRouter, API keys)**:
   - Queries `/api/v1/auth/key` (`limit_remaining`, `usage_daily`, `usage_weekly`) using credentials resolved exclusively through `total-recall auth secret`.
3. **Zero-Marginal-Cost Local Inference (`ollama`, local `hermes`, Apple Silicon MLX, or server GPUs)**:
   - Constrained by host unified memory and GPU/CPU load rather than dollar quotas. Dynamically queries `total-recall system-monitor` across any recorded mesh nodes (phones, laptops, workstations, or server clusters) to verify free RAM before launching a local model.

**Recommendation**: Implement `total-recall meta-harness quota` (and `usage`) returning a unified `QuotaSnapshot` for every harness: `{ harness, billingModel, fiveHourPct, weeklyPct, resetsAt, creditsRemainingUsd, avgTaskCostUsd, localRamFreeGb, status: 'optimal' | 'throttled' | 'exhausted' }`.

---

### 2.2 Model Selection & Live Benchmark Intelligence
Relying on static model marketing leads to suboptimal routing. In 2026, four benchmarks separate real software engineering capability from chat leaderboard inflation:
- **SWE-bench Verified & SWE-bench Pro**: Evaluates multi-file repository bug fixing and feature implementation with unit test verification.
- **Terminal-Bench 2.0**: Evaluates CLI command synthesis, shell debugging, environment recovery, and systems administration—the exact workload of terminal harnesses.
- **LiveCodeBench (Contamination-Free)**: Evaluates algorithmic synthesis on problems published after model training cutoffs.
- **Artificial Analysis Coding Intelligence & Value Index**: Tracks intelligence-per-dollar, output tokens-per-second, and time-to-first-token via API (`ARTIFICIAL_ANALYSIS_API_KEY`, already present in the Total Recall global secrets store).

Crucially, external benchmarks must be blended with **Local Empirical Performance**: how well each `(harness, model)` pair actually passes `total-recall code-quality` gates inside Greg's repositories.

**Recommendation**: Implement `total-recall meta-harness benchmarks [refresh|matrix|rank]` combining:
1. **External Benchmark Snapshots** (synced from Artificial Analysis API + curated SWE-bench Pro / Terminal-Bench 2.0 tables).
2. **Local Empirical Ledger** (stored as SSSS events recording first-pass gate success rate, median duration, and token cost per task category).

---

### 2.3 Maximizing Cost Effectiveness vs. Frontier Intelligence
Research on *RouteLLM* (LMSYS) and *FrugalGPT* (Stanford), adapted for multi-step coding agents, proves that a **Two-Stage Hybrid Router** achieves 50%–75% cost reduction without sacrificing frontier quality:

```
+-------------------------------------------------------------------------+
| Stage 1: Up-Front Intent & Complexity Router (Jev / decision plugin)    |
|   Inputs: Task Prompt + Touched File Count + Action Type + Live Quotas  |
+-------------------+-------------------------+---------------------------+
                    |                         |
       +------------+------------+            +-------------+
       | Tier 1: Local / Economy |            | Tier 2: Standard Workhorse|
       | (Sweep, docs, lint fix, |            | (Feature, unit test,      |
       |  commit msg, summary)   |            |  single-module bugfix)    |
       | -> ollama / dsh-flash   |            | -> codex / agy / sonnet   |
       +------------+------------+            +------+--------------------+
                    |                                |
                    +----------------+---------------+
                                     |
                                     v
+-------------------------------------------------------------------------+
| Stage 2: Deterministic Verification Gate (code-quality / test runner)   |
|   Executes inside isolated worktree before accepting agent edits        |
+-------------------+-----------------------------------------------------+
                    |
          Gate Pass?+-- YES --> Commit / Present Verified Result (Save $$$)
                    |
                    +-- NO ---> Escalate with Structured Failure Diagnostic
                                     |
                                     v
                    +-------------------------------------+
                    | Tier 3: Frontier Escalation         |
                    | (Multi-file architecture, security, |
                    |  race conditions, or Tier 1/2 fail) |
                    | -> claude-opus / agy-pro / codex-hi |
                    +-------------------------------------+
```

- **Why this avoids the Correction Penalty**: High-complexity tasks (`architecture`, `security`, `migration`, or touching >5 core modules) bypass Tier 1/2 entirely and route directly to Tier 3 Frontier intelligence on pass 1. Low- and medium-complexity tasks run on Tier 1 or Tier 2 first, guarded by a strict single-turn token/time budget and a deterministic `code-quality` check.

**Recommendation**: Implement `total-recall meta-harness route "<task>" [--tier auto|local|economy|standard|frontier] [--execute] [--gate]` powered by `total-recall decision` and `total-recall code-quality`.

---

### 2.4 Agent Coordination, Specialization & Worktree Isolation
Single-agent loops suffer from **Confirmation Bias**: the model that writes a subtle bug rarely catches that same bug during self-review. Furthermore, running multiple CLI agents concurrently in the same working directory causes file lock collisions and dirty-tree corruption.

Modern meta-harness orchestration solves both problems through **Role Specialization** and **Git Worktree Isolation**:
1. **Specialized Agent Roles**:
   - **Architect / Planner (`role: architect`)**: Read-only permission mode (`--mode plan` or read-only tools). Synthesizes the Total Recall context capsule, inspects files, and emits a structured implementation contract.
   - **Implementer (`role: implementer`)**: Executes code edits inside an isolated git worktree (`git worktree add`) on the most cost-effective capable harness (`codex`, `claude`, `agy`, `dsh`).
   - **Verifier / Auditor (`role: verifier`)**: Dispatched on a **different model family** from the Implementer (e.g., if Claude implemented, Codex or Antigravity verifies) alongside deterministic `total-recall code-quality` and `total-recall git-sentinel` checks.
2. **Parallel Race & Council Modes**:
   - **Council Mode (`meta-harness council`)**: Parallel read-only architectural or debugging diagnosis across 3 distinct harnesses (`claude`, `codex`, `agy`), synthesized via `total-recall decision`.
   - **Worktree Race Mode (`meta-harness coordinate --mode race`)**: For tricky bugs, dispatches two harnesses in separate temporary worktrees simultaneously and selects the first patch that passes the unit test suite and `code-quality` gate.

**Recommendation**: Implement `total-recall meta-harness coordinate "<task>" --pattern pipeline|council|race` with automatic worktree lifecycle management and cross-family verification.

---

### 2.5 Local Agents & Mesh-Aware Compute Placement
A user's mesh may span any heterogeneous topology: mobile endpoints (e.g. Android devices), local desktop workstations, laptops, edge nodes, and cloud instances.
- Routine engineering maintenance—such as checking documentation drift, summarizing git diffs, scanning logs for friction, classifying test failures, or drafting commit summaries—should consume **zero paid API quota**.
- By combining `total-recall system-monitor` and `total-recall mesh`, `meta-harness` dynamically queries live memory and CPU load across any enrolled mesh nodes without hardcoding specific hostnames or topologies, dispatching `ollama`, `hermes`, or local `dsh` jobs to whichever node has the highest memory headroom.

**Recommendation**: Add `--prefer-local` and `--node auto` placement to `meta-harness dispatch` and `route`, automatically selecting local inference for background maintenance and low-complexity tasks when host memory is available.

---

### 2.6 Self-Learning Outer Loop (Stanford Meta-Harness Paradigm)
In the Stanford *Meta-Harness* architecture, an outer loop treats the harness itself—its prompt templates, tool flags, context budgets, and routing weights—as mutable code optimized by execution feedback.
In Total Recall, we have the ideal persistence layer for this outer loop: **the SSSS Memory Vault and Optimizer Proposals (`total-recall proposals`)**.

After every dispatched task or coordinated pipeline, `meta-harness` records a compact, secret-free SSSS execution receipt:
- Harness ID, model, node, task category, duration, exit code, `finished_reason`, and whether the post-run `code-quality` gate passed on attempt 1.
- When `meta-harness learn` runs (automatically after failures or on daemon maintenance):
  1. **Empirical Weight Update**: Adjusts the local empirical pass rate and cost score for that `(harness, model, taskCategory)` tuple so the router immediately learns which harness excels at which repo task.
  2. **Friction & Rule Extraction**: If an agent failed due to a recurring CLI flag error, environment mismatch, or repo invariant violation, `meta-harness learn` synthesizes a structured SSSS proposal (`total-recall proposals` / `total-recall friction`) so every future harness inherits the lesson on its next `total-recall context` call.

---

### 2.7 Notifications & Operator Alerts
Long-running multi-agent pipelines, background maintenance, or quota exhaustion events require immediate operator visibility without forcing Greg to watch a terminal.

**Recommendation**: Wire `meta-harness` directly into `total-recall alerts` (`tr-plugin-operator-alerts`) and `total-recall phone-companion` with configurable triggers (`meta-harness alerts`):
- **Quota Threshold Warning**: Fires when any primary harness (`claude`, `codex`, `agy`) crosses 85% of its 5-hour or weekly window, reporting which fallback harness the router has activated.
- **Cascade Escalation / Gate Failure**: Fires when Tier 1/2 fails verification and escalates, or when Tier 3 Frontier also fails a gate and requires operator intervention.
- **Pipeline Completion**: Sends a concise completion digest (files changed, test results, cost, duration) when an asynchronous background dispatch or pipeline finishes.

---

## 3. Universal Total Recall + SSSS Integration for Every Harness

A core requirement is that **every harness—built-in or user-added—uses Total Recall and SSSS for instructions, rules, CLI discovery, and memory**. Standalone harnesses normally operate as isolated silos; `meta-harness` transforms them into unified citizens of Total Recall through a four-layer contract:

```
+-------------------------------------------------------------------------+
| Layer 1: Pre-Spawn Deterministic Context & Preflight Receipt            |
|   - Runs `total-recall context "<task>" --action <effect>`              |
|   - Verifies `ready:true` (automatically scales budget or halts on err) |
|   - Issues `total-recall tr-preflight --ack` receipt for hook gate      |
+-------------------------------------------------------------------------+
                                    |
                                    v
+-------------------------------------------------------------------------+
| Layer 2: Universal Harness Bootstrap Envelope (Injected via Stdin/Arg)  |
|   - Active SSSS Rules & Invariants Capsule                              |
|   - Installed Plugin CLI Namespace Matrix (`plugin library --json`)     |
|   - Composable Commands Catalog (`composable-cli library --json`)       |
|   - Role Contract (Architect / Implementer / Verifier)                  |
+-------------------------------------------------------------------------+
                                    |
                                    v
+-------------------------------------------------------------------------+
| Layer 3: Secure Credential & Environment Hydration                      |
|   - Resolves required tokens exclusively via `total-recall auth secret` |
|   - Injects `TR_SECRETS_BRAIN` and `TR_HARNESS_ID` into child env       |
|   - Enforces zero credentials in argv or transcript logs                |
+-------------------------------------------------------------------------+
                                    |
                                    v
+-------------------------------------------------------------------------+
| Layer 4: Post-Run SSSS Event Envelope & Self-Learning Receipt           |
|   - Validates output against `code-quality` gate (when requested)       |
|   - Emits validated SSSS operation/event envelope to vault              |
|   - Feeds `meta-harness learn` to update empirical routing weights      |
+-------------------------------------------------------------------------+
```

Additionally, `total-recall meta-harness setup --all` automatically wires client instruction surfaces (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`) and preflight hooks across all installed harnesses so even interactive sessions started directly by the user inherit Total Recall rules and SSSS capabilities.

---

## 4. Shipping a Scaffolder Brick (`capability/`) and Bundled Skill (`skills/`)

To comply with the Total Recall plugin standard (`[plugins-scaffold-or-direct]` and `.agent/skills/plugin/references/scaffold.md`) and resolve the `record.mjs --scaffold` check with zero warnings:

### 4.1 The Vendorable Capability Brick (`capability/index.mjs` + `capability/BRICK.md`)
When a developer creates a new project with `total-recall new <app> --with meta-harness` or runs `total-recall plugin vendor meta-harness`, Total Recall copies `capability/` into `<app>/src/capabilities/meta-harness/`.
- **Host-Free Guarantee**: `capability/index.mjs` has **zero imports** from `total-recall`, `~/.agent`, or `../../`. Credentials, adapter overrides, benchmark tables, and clock/spawn hooks pass in as explicit options (`createMetaHarness(options)`).
- **Exported Pure Capabilities**:
  - `ADAPTER_CATALOG`: Canonical built-in definitions for all 15 harnesses (`agy`, `claude`, `codex`, `grok`, `ollama`, `hermes`, `dsh`, `openclaw`, `muse`, `pi`, `aider`, `goose`, `openhands`, `cline`, plus IDE CLI runners) and custom adapter schema validator (`validateAdapterManifest`).
  - `classifyTaskComplexity(task, context)`: Deterministic + pluggable classifier scoring task complexity (`trivial`, `standard`, `frontier`) and required capabilities (`read`, `write`, `test`, `architecture`).
  - `selectOptimalHarness({ task, adapters, quotas, benchmarks, policy })`: Pure cost-vs-frontier routing engine that calculates expected utility and returns the primary choice plus ordered escalation fallbacks.
  - `buildBootstrapEnvelope({ task, role, contextCapsule, pluginCatalog, composableCatalog })`: Constructs the exact Total Recall / SSSS instruction prompt envelope for any harness.
  - `evaluateGateCascade({ attemptResult, gateReport, cascadePolicy })`: Determines whether an agent run succeeded, should escalate to the next tier with a failure diagnostic, or must halt and alert the operator.
  - `computeEmpiricalScorecard(events)`: Aggregates execution history into per-harness pass rates, latency percentiles, and cost efficiency metrics.
- **Single Source of Truth**: Both `cli.mjs` and `src/*.mjs` inside the plugin import their routing, scoring, and envelope logic directly from `./capability/index.mjs`.

### 4.2 Bundled Operational Skill (`skills/meta-harness/SKILL.md`)
The plugin ships with `skills/meta-harness/SKILL.md` (and syncs to `.agent/skills/meta-harness/SKILL.md`), teaching every agent:
1. When and how to run `total-recall meta-harness route "<task>"` before spawning subagents.
2. How to inspect live 5-hour/weekly quotas (`meta-harness quota`) and benchmarks (`meta-harness benchmarks`) to avoid rate-limit walls.
3. How to run specialized `Architect -> Implementer -> Verifier` pipelines (`meta-harness coordinate`) and adversarial councils (`meta-harness council`).
4. How to register custom harnesses (`meta-harness adapter add`) and trigger post-run self-learning (`meta-harness learn`).

---

## 5. Summary of New CLI Subcommands & Card Screens

### 5.1 Augmented CLI Surface (`total-recall meta-harness <cmd>`)
| Subcommand | Effect | Purpose |
|---|---|---|
| `status` / `nodes` / `inspect` | `read` | Fleet readiness, installed vs. upstream versions, mesh node presence |
| `catalog` / `adapter [list\|add\|remove]` | `read`/`write` | Inspect all 15+ built-in adapters or add/remove user JSON adapters |
| `quota` (alias `usage`) | `read` | Live 5h/weekly subscription windows, OpenRouter credits, and local RAM headroom |
| `benchmarks [matrix\|refresh\|rank]` | `read`/`write` | SWE-bench Pro, Terminal-Bench 2.0, Artificial Analysis & local empirical pass rates |
| `route "<task>"` | `read`/`write` | Cost-vs-frontier smart router with optional `--execute` and `--gate` cascade |
| `dispatch` | `write` | Execute task on a specific harness with mandatory Total Recall + SSSS bootstrap |
| `coordinate "<task>"` | `write` | Run `Architect -> Implementer -> Verifier` pipeline, `council`, or worktree `race` |
| `learn` | `write` | Analyze execution transcripts & gate outcomes; update empirical weights & SSSS proposals |
| `alerts [status\|test\|configure]` | `read`/`write` | Configure and test quota, cascade, and completion notifications via `alerts` plugin |
| `upstream` / `changelog` | `read` | Live upstream version checks and changelog extraction (including `agy changelog`) |
| `docs-status` / `docs-refresh` / `setup` | `read`/`write` | Maintain official documentation caches and wire Total Recall surfaces into harnesses |

### 5.2 Bespoke Card Interface (`<meta-harness-card>`)
The card face (`ui/card.js`) exposes four focused operational screens controlled by the operator:
1. **Fleet & Quotas**: Real-time node switcher (`local`, `cloud`, `macbook`), installed vs. upstream version badges, and 5h/weekly quota bars with local RAM headroom.
2. **Smart Router & Benchmarks**: Interactive task complexity & cost-vs-frontier router preview alongside SWE-bench / Terminal-Bench / empirical pass-rate rankings.
3. **Pipelines & Coordination**: Live status of `Architect -> Implementer -> Verifier` runs, council consensus results, and escalation cascade receipts.
4. **Docs, Changelogs & Learning**: Official documentation freshness hashes, live `agy` / harness changelog viewer, and self-learning friction proposals.
