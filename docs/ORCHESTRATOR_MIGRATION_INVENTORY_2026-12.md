# Orchestrator migration inventory (2026-12)

## Current boundary update — December 12, 2026

### Native producer migration — December 12, 19:52 UTC

The active direct CLI producers identified in the December 12 audit have now been replaced in source: Core Lesson Fix and CLI Curator use a one-use, workspace/model-bound native selection and keep their deterministic IDs; Google Accounts uses the bounded included-plan research owner and passes its structured schema; Publisher uses the exact local subscription read owner and safely copies only bounded, named input files into a disposable containment checkout; Code Quality uses its persisted reservation owner and verifies an exact retained commit in its reserved worktree, without automatic publication. Skill Manager migrated in the preceding slice. Host-held native maintenance follows the original queue owner, including terminal attempt receipts. The proposed Core paid-fallback flag was unsupported by the dispatch schema and remains a separate billing-policy change; these migrations enforce included-only usage. The native owner APIs are trusted installed-plugin interfaces, not public authorization flags. Source-level tests passed; installed end-to-end smoke, full clean gates, synchronized releases and fleet activation are still open.


The prior bare issued-context and migration-pending declarations below are historical; they no longer grant authority.
The current candidate scopes local ownership, passes detached request identity on an inherited parent channel, and verifies
Mesh requests against the existing Auth-owned Mesh trust credential, exact destination and request, short expiry, and
a single-use SSSS nonce. The new bounded research owner API preserves the Skill Manager's included-only, read-only,
one-turn contract; its caller is migrated in source. HTTP jobs:write intake and Mesh placement/create are separately
authorized owner paths; the remaining legacy producer inventory still needs owner migration and verified deployment.
A shared Mesh credential establishes trusted fleet membership, not protection from malicious code with operator privileges.
Do not roll out to peers without verified protocol support and trust configuration.

Status: **release gate**. Source change that introduces this inventory: `src/submission-guard.mjs`
and the refusal wired through `cli.mjs`, `src/dispatch.mjs`, `src/queue`/`src/orchestrator.mjs`
(task-2, `tr-plugin-meta-harness`).

The orchestrator is now the only job entry point. `route --execute`, `coordinate --execute`,
`dispatch`, `resume`, `fork` and `usage-retry` are refused with `failureKind: submission-bypass`
outside an orchestration. Every call site below calls one of those refused arms from its own
process, with no orchestrator context. **Landing the guard before these owners migrate breaks
them.** They either submit one orchestration brief, or the orchestrator issues them the named
orchestrator context (`--orchestrator-issued` / `TR_META_HARNESS_ORCHESTRATOR_ISSUED=1`) because
they are themselves orchestrator-owned.

The `--operator-direct` flag and `TR_METAHARNESS_OPERATOR_DIRECT=1` were retired on 2026-12-08
(Greg: the orchestrator is the single entry point and no one else submits). They no longer admit
a submission; the two spellings stay recognised only so the refusal can name them. The remaining
named channel is the reviewed `TR_METAHARNESS_MIGRATION_PENDING` producer row, which records
`submission: "migration-pending"` with the producer id in the receipt.

## Migration blockers — resolved (2026-12-07, second pass)

Prodmig migrated 1 of 10 producers (openwiki and its scaffold copy, 104/104 tests). The other
seven were blocked on two missing `orchestrate` capabilities. Both are now in place and tested.

| Capability | Before | Now |
| --- | --- | --- |
| Per-job structured result | `--result-schema` reached `sessionOptions` but never a subtask; entries carried no `structured` | `orchestrate` passes the job `resultSchema` into every subtask worker (`src/orchestrator.mjs` route options) and each `subtasks[]` entry reports `structured` |
| Caller-reserved job ID | `--background-key` was documented and declared for `dispatch` only | It already worked for any detached command through `detachRun`; now proven by test, declared in `plugin.json` for `orchestrate`, and documented in `README.md` and the skill |

Consumer shape contract, so no consumer repeats prodmig's unwrap mistake:

- `route --execute` reports `branch`, `commit`, `harness`, `attempts` and `structured` at the top level.
- `orchestrate` reports the same names inside every `subtasks[]` entry, and a one-subtask plan also mirrors
  them at the top level. A multi-subtask plan has no top-level `commit`; read the subtask.
- Each entry now also carries `harness` and a projected `attempts` list (harness, model, observedModel,
  receiptId, ok, branch, commit, failureKind, resetsAt, durationMs, sessionId, progressFile). Attempt free
  text stays in that attempt's job log, so the durable queue row stays bounded.

Consumer audit (read-only):

| Consumer | Reads | Verdict |
| --- | --- | --- |
| `tr-plugin-project-manager` `metaharness.mjs:43,56,138-142`, `closure.mjs:92-99` | `subtasks[]` | Correct; no top-level unwrap assumption |
| `tr-plugin-openwiki` `src/jobs.mjs:199-206` | `subtasks[0]`, then `harness \|\| author`, `attempts`, `landing.attempts` | Correct unwrap; now receives `harness` and `attempts`, which it previously had to fall back from |
| `tr-plugin-automations` `adapters.mjs:56,125` | queue/job records (`operation`, `role`) | Not affected; does not read the result shape |
| `tr-plugin-meta-harness` `src/usage-queue.mjs`, `cli.mjs:1117` (`watch`) | `orchestrationResult`, `subtasks[]` | Correct |
| Scaffold copies of this plugin (`total-recall/scaffold`, `total-recall-release-publish/scaffold`) | older `orchestrator.mjs` | Not affected until a release re-syncs the scaffold; the re-sync must carry these changes |

Reported, not fixed (outside this repository's write scope): `tr-plugin-cloudroom/cli.mjs:367`
still prints `2. Run \`total-recall meta-harness route "<task>" --json\` and follow the route.`,
which now advertises a planning read as the submission path. Its owner must change it to
`total-recall project-manager run` or `total-recall meta-harness orchestrate "<task>" --execute --json`.

## Machine-readable inventory

```json
{
  "generated": "2026-12-07",
  "owner_repo": "tr-plugin-meta-harness",
  "release_gate": true,
  "refused_arms": ["route --execute", "coordinate --execute", "dispatch", "resume", "fork", "usage-retry"],
  "migration_choices": {
    "orchestrate": "Submit the work as one brief with `total-recall meta-harness orchestrate \"<task>\" --execute --json`, or through `total-recall project-manager run`.",
    "issued-context": "An orchestrator-owned parent issues `--orchestrator-issued` (or `TR_META_HARNESS_ORCHESTRATOR_ISSUED=1`) to the child; the child records `submission: \"orchestrator-issued\"` in its job receipt."
  },
  "producers": [
    {
      "id": "operator-alerts-responder",
      "repo": "/Users/gregoryiteen/github/tr-plugin-operator-alerts",
      "file": "responder-run.mjs",
      "line": 168,
      "call_site": "harness(['dispatch', '--stdin', '--background'], JSON.stringify(dispatchRequest(...)))",
      "effective_command": "total-recall meta-harness dispatch --stdin --background",
      "builds_argv_at": "responder-run.mjs:116 (['meta-harness', ...args])",
      "evidence": "responder.spec.mjs:160 asserts the exact argv",
      "why": "Autonomous operator-alert responses. Rule alerts-front-of-metaharness-queue requires --priority critical.",
      "required_change": "orchestrate",
      "notes": "Submit one orchestration brief with --priority critical, or have the alert owner run under orchestrator-issued context. Keep the critical priority."
    },
    {
      "id": "core-lesson-fix",
      "repo": "/Users/gregoryiteen/github/total-recall",
      "file": "src/core/task-executors.mjs",
      "line": 465,
      "call_site": "spawn(process.execPath, [bin, 'meta-harness', 'dispatch', '--stdin', '--background', '--json'], { env: process.env })",
      "effective_command": "total-recall meta-harness dispatch --stdin --background --json",
      "why": "Lesson Fix executor inside Lesson Review. It already selects the harness and model through Metaharness selection.",
      "required_change": "orchestrate",
      "notes": "Lesson Fix must submit the fix as an orchestration brief, or Lesson Review must own orchestrator-issued context. Do not pin a harness or model."
    },
    {
      "id": "release-publish-core-lesson-fix-mirror",
      "repo": "/Users/gregoryiteen/github/total-recall-release-publish",
      "file": "src/core/task-executors.mjs",
      "line": 440,
      "call_site": "spawn(process.execPath, [bin, 'meta-harness', 'dispatch', '--stdin', '--background', '--json'], ...)",
      "effective_command": "total-recall meta-harness dispatch --stdin --background --json",
      "why": "Release mirror of the same Lesson Fix executor.",
      "required_change": "orchestrate",
      "notes": "Fix the live core first, then re-sync this release mirror."
    },
    {
      "id": "code-quality-fleet-repair",
      "repo": "/Users/gregoryiteen/github/tr-plugin-code-quality",
      "file": "core/fleet-repair.mjs",
      "line": 120,
      "call_site": "trJson(['meta-harness', 'dispatch', '--stdin', '--background', '--max-turns', '20', ...])",
      "effective_command": "total-recall meta-harness dispatch --stdin --background --max-turns 20",
      "why": "Runs fleet repairs for the repository's quality gate.",
      "required_change": "orchestrate",
      "notes": "One orchestration brief per repair objective. If the fleet repair runs inside an orchestrator-owned maintenance route, issue it the orchestrator context instead."
    },
    {
      "id": "google-accounts-job-mail",
      "repo": "/Users/gregoryiteen/github/tr-plugin-google-accounts",
      "file": "src/job-mail-decision.mjs",
      "line": 88,
      "call_site": "run([...(viaNode ? [binary] : []), 'meta-harness', 'dispatch', '--stdin', '--cwd', cwd, '--result-schema', schemaPath, '--json'])",
      "effective_command": "total-recall meta-harness dispatch --stdin --cwd <cwd> --result-schema <file> --json",
      "why": "Classifies recent mail through Metaharness for the Jobs watch.",
      "required_change": "orchestrate",
      "notes": "Carry the result schema into the orchestration brief; orchestrate accepts --result-schema."
    },
    {
      "id": "openwiki-wiki-jobs",
      "repo": "/Users/gregoryiteen/github/tr-plugin-openwiki",
      "file": "src/jobs.mjs",
      "line": 88,
      "call_site": "run(['meta-harness', 'route', prompt, '--execute', '--background', '--cwd', project.root, '--timeout-ms', String(timeoutMs), ...])",
      "effective_command": "total-recall meta-harness route <prompt> --execute --background --cwd <root> --timeout-ms <ms>",
      "why": "Background OpenWiki generation and refresh jobs.",
      "required_change": "orchestrate",
      "notes": "Submit the wiki task as an orchestration brief; keep the per-job timeout in the brief."
    },
    {
      "id": "skill-manager-gap-fix",
      "repo": "/Users/gregoryiteen/github/tr-plugin-skill-manager",
      "file": "cli.mjs",
      "line": 343,
      "call_site": "run(process.execPath, [bin, 'meta-harness', 'dispatch', '--stdin', '--json'], ...)",
      "effective_command": "total-recall meta-harness dispatch --stdin --json",
      "why": "Files a skill gap fix through Metaharness.",
      "required_change": "orchestrate",
      "notes": "Submit the gap fix as an orchestration brief."
    },
    {
      "id": "portfolio-site-publisher",
      "repo": "/Users/gregoryiteen/github/portfolio-site",
      "file": "scripts/publisher/models.mjs",
      "line": 30,
      "call_site": "spawn(binary, ['meta-harness', 'dispatch', '--stdin', '--max-turns', String(maxTurns), '--model', model, ...])",
      "effective_command": "total-recall meta-harness dispatch --stdin --max-turns <n> --model <model>",
      "why": "Publisher model runs for the portfolio site.",
      "required_change": "orchestrate",
      "notes": "This call pins a model, which the standing rule forbids for coding jobs. Decide with the owner: application runtime work resolves its harness and model from ai-models profiles and bypasses Metaharness; coding jobs submit an orchestration brief with no pin."
    },
    {
      "id": "scaffold-openwiki-mirror",
      "repo": "/Users/gregoryiteen/github/total-recall",
      "file": "scaffold/.agent/skills/total-recall/plugins/openwiki/src/jobs.mjs",
      "line": 88,
      "call_site": "run(['meta-harness', 'route', prompt, '--execute', '--background', ...])",
      "effective_command": "total-recall meta-harness route <prompt> --execute --background",
      "why": "Shipped scaffold copy of the OpenWiki wiki-job producer.",
      "required_change": "orchestrate",
      "notes": "Fix the plugin source, then re-sync the scaffold so installed nodes receive the change."
    },
    {
      "id": "scaffold-code-quality-mirror",
      "repo": "/Users/gregoryiteen/github/total-recall",
      "file": "scaffold/.agent/skills/total-recall/plugins/code-quality/core/fleet-repair.mjs",
      "line": 120,
      "call_site": "trJson(['meta-harness', 'dispatch', '--stdin', '--background', '--max-turns', '20', ...])",
      "effective_command": "total-recall meta-harness dispatch --stdin --background --max-turns 20",
      "why": "Shipped scaffold copy of the Code Quality fleet-repair producer.",
      "required_change": "orchestrate",
      "notes": "Fix the plugin source, then re-sync the scaffold."
    }
  ],
  "already_compliant": [
    {
      "id": "project-manager-entry",
      "repo": "/Users/gregoryiteen/github/tr-plugin-project-manager",
      "file": "metaharness.mjs",
      "line": 71,
      "evidence": "Throws 'Project Manager does not run meta-harness <subcommand>; the orchestrator owns dispatch.' and loads the plugin's background-dispatch module for tracking only.",
      "notes": "Project Manager is the sanctioned entry; it submits the brief to the orchestrator."
    },
    {
      "id": "tr-plugin-meta-harness-internal",
      "repo": "/Users/gregoryiteen/github/tr-plugin-meta-harness",
      "file": "src/submission-guard.mjs",
      "line": 1,
      "evidence": "The orchestrator context, cascade, coordinator, review, session-jobs, usage-queue replay, executor, process-manager, compat-harness and reasoning paths all hold the in-process marker.",
      "notes": "No change needed; this is the implementation that refuses the other arms."
    }
  ],
  "documentation_only": [
    {
      "id": "cloudroom-route-hint",
      "repo": "/Users/gregoryiteen/github/tr-plugin-cloudroom",
      "file": "cli.mjs",
      "line": 367,
      "text": "2. Run `total-recall meta-harness route \"<task>\" --json` and follow the route.",
      "required_change": "orchestrate",
      "notes": "Text only; no dispatch API call. It should name `orchestrate` (or `total-recall project-manager run`) as the submission path."
    },
    {
      "id": "image-generator-ui-string",
      "repo": "/Users/gregoryiteen/github/tr-plugin-image-generator",
      "file": "test/home.test.mjs",
      "line": 21,
      "text": "'total-recall meta-harness dispatch'",
      "required_change": "orchestrate",
      "notes": "Assertion on a Home string; update with its owner."
    }
  ]
}
```

## Migration status (task-5, 2026-12-07)

Owner: `prodmig`. Every row below was confirmed by reading the call site, not by trusting this inventory.
The `required_change: orchestrate` verdict holds for every producer, but `orchestrate` cannot yet carry
several of them. Those stay un-migrated and are listed with the exact missing capability, because
migrating them onto today's `orchestrate` would silently drop their result, not their work.

### Migrated

| Producer | File:line now | Command now used | Test | Result |
| --- | --- | --- | --- | --- |
| `openwiki-wiki-jobs` | `tr-plugin-openwiki/src/jobs.mjs:90` | `meta-harness orchestrate <prompt> --execute --background --cwd <root> --timeout-ms <ms> [--max-tokens <n>] --json` | `npm test` in `tr-plugin-openwiki` | 104/104 pass, incl. 2 changed + 1 new test |
| `scaffold-openwiki-mirror` | `total-recall/scaffold/.agent/skills/total-recall/plugins/openwiki/src/jobs.mjs:90` | same | `npm run sync:scaffold-plugins -- --plugin openwiki --check` | code files byte-identical to plugin source; both pin entries match |

`openwiki` needed more than an argv swap. `collectJob` reads the finished job's `commit`, `branch` and
`harness`, which `route --execute` reported at the top level and `orchestrate` reports inside
`subtasks[0]`. Without the unwrap (`src/jobs.mjs:199` `orchestrationAttempt`), a successful wiki job
would have been collected as "refreshed" with no pages accepted — silent work loss, not a crash.
`total-recall`'s scaffold lock was updated for exactly the two changed files. Its remaining drift
(`openwiki/package-lock.json`, pinned `total-recall-brain` 3.52.22 vs local 3.52.24) pre-dates this
task and was deliberately left alone.

### Blocked — correct path is `orchestrate`, capability missing

`orchestrate` accepts `--cwd`, `--result-schema`, `--result-schema-json`, `--max-turns`, `--max-tokens`,
`--max-budget-usd`, `--timeout-ms`, `--priority`, `--node`, `--background`, `--goal`. It does not accept
`--stdin`, `--agent`, `--model`, `--role`, `--permissions`, `--background-key`, or `--approvals`.
Two shape facts block most migrations:

1. **No per-job structured result.** `--result-schema-json` reaches `sessionOptions` (`cli.mjs:425`) but
   `runOrchestration` builds `limits` from `LIMIT_FIELDS = ['maxBudgetUsd','maxTokens','maxTurns']`
   (`src/orchestrator.mjs:42,510`), so no schema reaches the subtask dispatch (`:696-713`) and subtask
   entries (`:865-896`) carry no `structured` field. Only the special `options.lesson` path reads
   `runResult.structured` (`:833`).
2. **No synchronous single-shot mode.** `orchestrate` always routes through a planner and returns after
   the orchestration; `--background` is the only detached arm and `--stdin` is refused.

| Producer | File:line | Exact blocker |
| --- | --- | --- |
| `operator-alerts-responder` | `tr-plugin-operator-alerts/responder-run.mjs:168` | Needs the job's `structured` `RESOLUTION_SCHEMA` result (`responder-reconcile.mjs:41-50` turns a missing result into a non-terminal record) and a reserved `backgroundKey`. `orchestrate` supplies neither. Priority `critical` IS supported via `--priority`. |
| `core-lesson-fix` | `total-recall/src/core/task-executors.mjs:465` | Awaits `job === jobFor(harness)` — a deterministic reserved job id. `orchestrate` has no `--background-key`/id reservation, so the id cannot be reserved before launch. It also validates a Metaharness-selected harness against `approvedPairs`, which `orchestrate`'s own selection cannot satisfy. |
| `release-publish-core-lesson-fix-mirror` | `total-recall-release-publish/src/core/task-executors.mjs:440` | Same as `core-lesson-fix`; re-sync only after the live core is fixed. |
| `code-quality-fleet-repair` | `tr-plugin-code-quality/core/fleet-repair.mjs:120` | Pins `agent: 'codex'` (forbidden by `metaharness-chooses-harness-and-model`), and needs the dispatch reply's `job` id for its `dispatched` state. |
| `google-accounts-job-mail` | `tr-plugin-google-accounts/src/job-mail-decision.mjs:88` | Foreground classifier: one synchronous call returning `result.structured.decisions` (`:97`), read-only, `maxTurns: 1`. `orchestrate` is async and multi-step. |
| `skill-manager-gap-fix` | `tr-plugin-skill-manager/cli.mjs:343` | Needs a synchronous structured answer with `internalReasoning: true`, `maxTurns: 1`, `maxTokens: 320000` (`gap.spec.mjs:31-32`). `orchestrate` cannot express `internalReasoning` and is async. |
| `scaffold-code-quality-mirror` | `total-recall/scaffold/.agent/skills/total-recall/plugins/code-quality/core/fleet-repair.mjs` | Blocked with its source plugin; re-sync after that migrates. |

### Out of scope — not a guard violation

| Producer | File:line | Why |
| --- | --- | --- |
| `portfolio-site-publisher` | `portfolio-site/scripts/publisher/models.mjs:30` | Rule `metaharness-chooses-harness-and-model` says application runtime work bypasses Metaharness: each use resolves harness and model from `ai-models` profiles. The established (non-guard) `dispatch --stdin --max-turns --model` shape is the deliberate app-runtime path, not a coding-job submission. Migrating it to `orchestrate` would break the profile contract and the standing rule. This inventory row needs its owner's decision, not a mechanical swap. |
| `image-generator-ui-string` | `tr-plugin-image-generator/test/home.test.mjs:21` | String assertion only, no dispatch. Belongs with its owner. |

### Documentation-only follow-up

`tr-plugin-cloudroom/cli.mjs:367` still tells the reader to run `meta-harness route "<task>" --json`.
No API call, but it should name `orchestrate` (or `total-recall project-manager run`).

## Abandoned-work evidence (read-only, 2026-12-07)

Rule `no-side-copies-of-repositories` requires a job branch to be landed or reported, then removed.
Measured in this checkout with the git plugin, no writes:

| Command | Result |
| --- | --- |
| `total-recall git branch --list 'meta-harness/route-*'` | 11 local branches |
| `total-recall git branch --list 'meta-harness/*'` | 19 local branches |
| `total-recall git branch -a --list 'remotes/origin/meta-harness/*'` | 0 remote-tracking branches |
| `total-recall git merge-base --is-ancestor <branch> HEAD` for each | 18 of 19 are not ancestors of HEAD |
| `total-recall git merge-base --is-ancestor 59ccc1e8 HEAD` | exit 1, so the discarded guard commit is unmerged |

The newest entry is `meta-harness/route-mxdpixk1-79969c92-1-dsh` at
`59ccc1e83e391fac380a37dad92c542c138cbdd0`, committed 2026-12-07 13:56 as
`meta-harness: unfinished attempt by dsh`. That commit is the work this task salvaged: the goal check
evaluated the owning repository at its base commit instead of the job commit, marked the attempt failed, and
the cascade `finally` path committed the attempt as WIP on a branch nobody landed.
`meta-harness/route-mxdp5lbq-ffce2fd8-1-dsh` carries the unrelated auth-wall work that is still present in the
working tree, so it is active work, not an abandoned copy.

No branch was deleted or moved. Deleting or landing these is a landing decision, not this task's.

## Wall-clock session timeout evidence (out of scope, recorded)

Rule `preferences-3aa55968` forbids arbitrary wall-clock session timeouts on Metaharness jobs. The audit found
89 receipts whose whole failure reason is `Session timeout.` That exact string is produced at
`src/session/run.mjs:195`:

```js
if (request.timeoutMs > 0) timer = setTimeout(() => stop('process', 'Session timeout.'), request.timeoutMs);
```

`request.timeoutMs` is a caller-supplied bound (`--timeout-ms`, or the foreground dispatch default), and managed
background dispatch has no implicit deadline. So the kill is explicit, not arbitrary, but it is still a
wall-clock kill rather than stall detection. This task does not change that path. A follow-up owner can replace
it for jobs that carry no explicit bound with the existing progress stall/watchdog signal, and keep the
explicit bound when a caller names one.

## Release-gate statement

1. Do not release the guard to an installed node while any `producers` entry above still calls a
   refused arm. Each one fails closed with `failureKind: submission-bypass` and exits non-zero.
2. Operator alert responses and Lesson Fix are the highest-risk entries: they are autonomous, so
   their failure is visible only as a refusal in their own logs.
3. The orchestrator-issued context is not implicit. A producer that is orchestrator-owned must be
   handed the context by the orchestrator and must record it. A producer that is not
   orchestrator-owned submits one orchestration brief.
4. Re-check this inventory after each owner migration: run the producer's own suite and one real
   path, then delete its row here.

### Migration-pending admission (2026-12-08, interim)

The guard was released to the installed node before the `producers` rows migrated, and on 2026-12-08 it
refused `skill-manager-gap-fix` in the live plugin — exactly the failure item 1 above forbids. The interim
repair admits a producer only when it declares itself by name and only for its own arm:

- The declaration is `TR_METAHARNESS_MIGRATION_PENDING=<producer id>`. The id must appear in the reviewed
  `MIGRATION_PENDING_PRODUCERS` table in `src/submission-guard.mjs`, and the invocation must be that
  producer's own arm.
- The job receipt records `submission: "migration-pending"` with `migrationPending: <producer id>`, and the
  guard prints one JSON announcement on stderr. Nothing else is admitted by this channel.
- An undeclared id, a declared producer calling another arm, and no declaration at all all keep the
  orchestrator requirement.

`skill-manager-gap-fix` remains listed below as migration-pending, and it now declares itself from
`tr-plugin-skill-manager` `dispatchGap`. Its real unblock is the follow-up capability in the next section:
`orchestrate` must carry a per-job `resultSchema` into each subtask and expose the subtask's `structured`
result, and it must be able to express a synchronous `internalReasoning` single-shot. Delete the table row
only after the producer submits through `orchestrate` and its own suite plus one real path pass.

### Remaining release gate, stated exactly (task-5, 2026-12-07)

The guard may land on an installed node only when every `producers` entry either submits through
`orchestrate` or no longer calls a refused arm. As of this task:

- **1 of 10 migrated** (`openwiki-wiki-jobs`, plus its scaffold mirror).
- **7 of 10 blocked** on a missing `orchestrate` capability, not on producer code. Two capability
  additions clear six of them:
  1. `orchestrate` must carry a per-job `resultSchema` into each subtask and expose the subtask's
     `structured` result in `subtasks[]` (unblocks `operator-alerts-responder`,
     `google-accounts-job-mail`, `skill-manager-gap-fix`, and the `lesson` path generally).
  2. `orchestrate --background` must accept a caller-reserved job id (a `--background-key`
     equivalent) and return it as `job` (unblocks `core-lesson-fix` and its release mirror).
  `code-quality-fleet-repair` additionally requires dropping its `agent: 'codex'` pin, which is its
  owner's rule-compliant decision, not a harness change.
- **1 of 10 out of scope** (`portfolio-site-publisher`): app-runtime work that bypasses Metaharness
  by rule; its row needs its owner's decision, not a mechanical swap.

Both capability additions belong to `tr-plugin-meta-harness` (`cli.mjs` CLI surface plus
`src/orchestrator.mjs` subtask plumbing). They are additive: neither weakens
`src/submission-guard.mjs`, and neither introduces an operator escape hatch for producers. They were
reported to the Lead rather than implemented here, because this task's write scope covers the
producers and the guard owner (`mh-guard`) owns that surface.

Until those land, do not release the guard. `operator-alerts-responder` and `core-lesson-fix` remain
the highest-risk rows: both are autonomous, so a `submission-bypass` refusal appears only in their own
logs.

## December 12 verification checkpoint

The migrated source owners are committed locally: Core `89b5713e`, Google Accounts `d6a0b96`, Publisher `1c148b0`, Code Quality `c9a60bc`, Metaharness `f2c0ff2`; Core scaffold `480b7d8c` synchronizes the Code Quality owner release files and lock with zero drift. Caller tests: Core 24/24 targeted, Google Accounts 26/26, Publisher 51/51, Code Quality 103/103. The Metaharness full gate was interrupted by the host-load safety monitor (563 passes, 24 cancellations, zero assertion failures; SSSS passes). Gate receipt `a5b960b1-3c56-47a2-88ba-1b7448adb729` is not a release approval. Other pre-existing commits and dirty work were preserved. Paid fallback is explicitly outside this included-plan migration. Complete full gate and installed contract verification before coordinated publication or activation.

## December 12 late source recheck

Operator Alerts responder-run.mjs:168 still invokes the refused direct dispatch arm indirectly through jobRunner. Preserve deterministic reserved IDs, critical priority, structured result, verified owner and node, ambiguous launch handling and bounded retries in the owner migration; no new bypass. Cloudroom cli.mjs:367 still advertises route planning as guidance. These are confirmed source findings, not live failure observations. Targeted literal scan of seven owners was not exhaustive and missed the indirect call. Selected mocked intake and storage/recovery checks passed 10/10; coordinated owner migration and installed acceptance remain open.

## Operator Alerts owner interface — reviewed implementation contract

Existing interfaces are not drop-in replacements: submitBoundedResearch forces one read-only included-plan turn; submitSelectedMaintenance is local, process-bound, write-only maintenance and rejects priority/schema/limits; submitGateRepair is Code Quality reservation-specific; createDispatchJob lacks deterministic key, critical priority and owner write scope. The dispatch validator itself supports these fields. Reuse the native launch machinery only behind a narrowly scoped owner intake, not a new general dispatch override.

Proposed sequence (not implemented): destination-local owner resolves the exact persisted incident and pending attempt, independently verifies registered workspace and pressure/permission constraints, derives critical priority and role, retains configured limits and resolution schema, enforces included-plan policy and manual hold before routing, obtains an admitted exact pair, and binds the deterministic job key to the canonical owner/request identity. Revalidate the binding at detached admission. A repeated identical request observes the original job; a different request with the same key must refuse. launchDetachedJob currently returns reused on log EEXIST without comparing request identity at that layer, so owner-specific binding and atomic reservation must be verified, not assumed. Preserve ambiguous-launch observation and confirmed-failure retry ownership; no duplicate launches. Remote destination compatibility must use verified Mesh admission and fail closed when unsupported. Do not expose private alert text in argv or expand permissions, bypass holds, or authorize sends/deployments by this migration.

Acceptance matrix: manual hold before route/reserve; invalid/stale owner; read-only pressure response; permission escalation refusal; exact repair-profile selection; critical ordering; structured result and limit preservation; same key/same identity versus different identity; concurrent duplicate; held job and ambiguous receipt; destination mismatch and old peer refusal; terminal receipt and bounded retry. Use injected launch, isolated synthetic state and mock transport first. Actual owner integration and installed acceptance remain open.

Cloudroom source correction (December 13 UTC): corrected the stale route guidance and exact-prefix migration in the existing Cloudroom checkout. Focused CLI tests 4/4 and complete owner tests 24/24 passed, exit 0 (PIDs 11755 and 11803); diff check passed. Cloudroom five-file project documentation updated. Installed prompt acceptance and generated wiki refresh remain open; Operator Alerts migration remains separate. No live session, dispatch or deployment.

December 13 UTC: bounded decision-reply mode, turn and token limit are now validated by the native owner and bound by MetaHarness schema-v2 evidence. Legacy bindings refuse without replacement. Eight focused tests passed (PID 12977). The owner launch and detached worker integration remain open.


Exact-request source verification (December 13 UTC): MetaHarness checks the complete local payload against current owner evidence, including the bounded task digest, exact model, workspace, permission booleans, fixed response schema and limits. Operator Alerts builds the matching request from one persisted snapshot and current owner configuration. Focused MetaHarness 8/8 passed (PID 14037); owner 2/2 passed (PID 14367); direct synthetic cross-plugin probe accepted 2 exact requests and refused 4 tampered requests (PID 14556). No live task, queue mutation, remote execution or activation. The helper does not enter an execution scope. Actual replacement of legacy dispatch and detached consumption remain open.


Action log (December 13 UTC): combined exact request verification and schema-v2 reservation fingerprint persistence using one owner snapshot. Added a one-time compare-and-swap intake claim; identical later claims return observation-only evidence, tampered requests, invalid claim records and existing unclaimed jobs refuse, and the manual hold is checked again before persistence. Focused suite 12/12 passed, zero failures (PID 17100), including three simultaneous calls against the isolated native store with exactly one first claimant and two observational receipts. Earlier 11/11 run PID 16950. Git diff --check passed. The claim is not launch authority and does not atomically reserve the separate job log. Detached-worker consumption and actual caller migration remain open. No real alerts, jobs, deployments or activation.


Action log (December 13 UTC): replaced the local responder retired direct-dispatch call with the native jobs-service owner operation, passing identity only. MetaHarness rebuilds the bounded request, verifies current owner evidence and consumes a one-time claim in the existing detached-worker boundary. Exact receipt fingerprint is required for reuse. Uncertain native submissions retain the original ID; missing or postlaunch-uncertain receipts are held for review rather than replayed. Remote owners explicitly refuse until destination verification is implemented. Local execution is included-plan-only, no generic offload/queue replay; automatic write closeout is disabled for this path. Source tests: 46/46 MetaHarness admission/owner regressions and one cross-plugin fixture passed (PID 20318); 31/31 Operator Alerts responder tests passed (PID 19920). The cross-plugin fixture used the real owner builder and native store with an injected launch; actual detached provider execution and installed acceptance are not established. No production launch, activation or deployment.
