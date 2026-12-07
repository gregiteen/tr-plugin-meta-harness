# Metaharness Job Failure Audit — 2026-12

**Snapshot:** 2026-12-07T21:05Z · **Store:** `~/.agent/skills/total-recall/config/meta-harness/jobs`
**Mode:** read-only. No job was cancelled, resumed, retried, restarted or mutated. The only writes are this file and `/tmp/mh-audit/**`.

**Method.** Every `<id>.log` receipt was read as first line (job record) + tail (terminal result), never slurped in bulk; companion `<id>.status.json` was read for the retained native session id. Restart links were reconstructed with the exact semantics of `src/jobs.mjs` `readJob()` and `jobSuccessors()`, then cross-checked against the live included-usage queue read through the read-only CLI (`total-recall meta-harness usage-queue --json`). Raw generated data lives in `/tmp/mh-audit/` (see §7).

**Live-store caveat.** The store is being written while it is read. During this audit the log count moved from 5,753 to 5,754 and one job's verdict changed from "unfinished" to "failed" as its result was appended. Every count below is stamped to the snapshot time; re-running the scripts will drift by a few.

---

## 1. Answer in brief

**5,232 job receipts failed (484 succeeded, 38 have no terminal receipt).** That headline number is misleading on its own, and the audit shows why:

| Bucket | Receipts | What it actually means |
|---|---|---|
| `launchPrevented: true` | **1,546** | The harness never started. Admission/quota/capacity refusals — no work was attempted. |
| Held or queued after a failure | **1,959** | The receipt is a *hold*: `held:true`, `queued:true`, often with the literal message `Held, not failed: … resumes automatically.` Many are holds placed after a genuine execution failure. |
| Ran and failed | **1,727** | No hold marker: the harness ran and returned a failed result. |

So **3,505 of 5,232 "failures" (67%) carry a hold or launch-prevention marker** rather than a plain execution failure — 1,546 of them provably never launched — and only **1,727 are outright execution failures**.

**Restart question.** Reconstructing restart links the honest way produced:

| Classification | Receipts |
|---|---|
| Recovered (a successor finished `ok:true`) | **55** |
| Retried, still no success | **742** |
| **Never restarted (dead failure)** | **4,432** |
| Unknown (no `startedAt`/session to link on) | **41** |

That table uses the successor graph alone. Adding the live-queue terminal state (§4.1) raises the dead-failure count to **5,074** terminal receipts — 49% of them cancelled rather than exhausted. Both definitions are given in full in §4.4.

**The single largest story is a restart storm.** 2,842 failed `usage-retry` receipts came from only **535 distinct origins** in the four days Dec 4–7. One origin produced **189** retry receipts over ~27 hours; 60 origins produced ≥10; 9 produced ≥50. Only **16 of 535 origins (3.0%) ever completed**. The storm did not end in success — it ended in bulk cancellation: **102 queue rows were cancelled in the single minute 2026-12-06T01:04**, ~164 across 01:01–01:07. **The dead failures are dominated by cancellation, not by exhaustion of retries.**

---

## 2. Census and time bounds

Counts as of 2026-12-07T21:05Z, 5,754 log receipts (57.9 MB). "Failed" is the inclusive reading (a terminal `ok:false` anywhere in the receipt); the strict `readJob()` reading, which never treats line 0 as the result, is shown alongside because 3 legacy receipts store their result on line 0.

| Window | ok | failed | no terminal receipt |
|---|---|---|---|
| **All time** (since 2026-11-09) | 484 | **5,232** | 38 |
| **Last 7 days** | 337 | **4,929** | 33 |
| **Last 24 hours** | 12 | **1,208** | 2 |

Strict `readJob()` reading, all time: 483 ok / 5,230 failed / 41 no receipt.

**Failure is recent and accelerating:** 4,929 of 5,232 all-time failures (94%) happened in the last 7 days and 1,208 (23%) in the last 24 hours. Success did not scale with it — 337 successes in 7 days against 4,929 failures is a **14.6 : 1 failure-to-success ratio** for the current week.

**Reconciliation with the earlier scan.** An earlier census of the same store read 5,753 receipts as 484 ok / 5,230 failed / 39 unfinished. The only job-level difference is `mxdqzuow-91c88e0a` (usage-retry, `failureKind: goal`), which was still unfinished when that scan ran and had written its `ok:false` result by the time of this audit. The 5,754th receipt is a job created after that scan. No other divergence exists: a job-by-job comparison of all 5,753 rows found exactly that one difference.

### Failure kinds (all time)

| failureKind | count | | failureKind | count |
|---|---|---|---|---|
| quota | 989 | | review-unavailable | 74 |
| host-capacity | 719 | | landing | 66 |
| unspecified | 592 | | cancelled | 63 |
| limit | 575 | | execution | 50 |
| goal | 509 | | billing-policy | 21 |
| agent | 432 | | auth | 17 |
| circuit-breaker | 354 | | interrupted | 16 |
| retained-attempt-check | 172 | | admission-unavailable | 14 |
| not-ready | 162 | | continuation-needs-review | 13 |
| decision | 153 | | lost | 11 |
| gate | 120 | | workspace | 11 |
| process | 89 | | retained-attempt-unavailable 4 · model 2 · review 2 · brief 1 · peer-admission 1 | |

### By operation

`usage-retry` 2,842 · `dispatch` 1,366 · `orchestrate` 603 · `route` 279 · `resume` 80 · `coordinate` 55 · `review` 3 · `fork` 1 · unclassified 3.

---

## 3. Failure groups and their real causes

Quoted text below is copied verbatim from the receipt's `result.error`, with only secrets redacted and home paths shortened to `~`.

### 3.1 Mechanical holds — the harness never started (1,546 receipts with `launchPrevented: true`)

| Kind | Receipts | Real cause | Launched? |
|---|---|---|---|
| host-capacity | 719 | Host admission refusal (`managed-job-limit`, `load-per-core-limit`). **All 719 carry `launchPrevented: true`.** | Never ran |
| quota | 989 (387 `launchPrevented`; 579 held/queued after a failure; 23 ran and failed) | Included-usage exhaustion or a quota wall awaiting reset. | Mostly never ran |
| circuit-breaker | 354 (350 `launchPrevented`) | Token-burn / run-rate governor tripped. | Never ran |
| not-ready | 162 (36 `launchPrevented`) | No admitted harness+model pair for the task. | Mixed |
| billing-policy / admission-unavailable / auth / workspace / brief / model / peer-admission | 66 combined | Policy or configuration refusals before any launch. | Never ran |

Direct evidence:

- `mx8yrqg6-871ad5b6` — orchestrate, portfolio-site, 2026-12-04T12:32Z — `failureKind: host-capacity`, `held:true`, `queued:true`, `launchPrevented:true`:
  > `Job mx8yrqg6-871ad5b6 is held for host capacity (managed-job-limit). It will retry automatically when capacity is available.`
- `mwvsmldp-0330af80` — dispatch, 2026-11-25T07:19Z — `failureKind: circuit-breaker`, `launchPrevented:true`:
  > `Metaharness circuit breaker tripped: 1h token burn (15,764,234) exceeded limit (15,000,000)`
- quota, 640 of 989 receipts share one shape: `This harness is waiting for included usage.` (277 more: `The included usage allowance is exhausted.`; the remainder: per-harness walls such as `Codex has reached an included usage limit.`)

**These are admission controls, not defects.** They are recorded as `ok:false` receipts, which is why the raw failure count overstates trouble: a capacity hold and a crashed agent are indistinguishable in a naive count.

### 3.2 Policy stops — ran until a cap (575 receipts)

`limit` is 575 receipts, 573 of them with no hold marker at all — the harness ran and was stopped by a configured ceiling.

- `mx3m01lr-6575740c` — dispatch, 2026-11-30T18:36Z — `failureKind: limit`:
  > `Job token limit reached.`
- `mwk1795f-a225299f` — dispatch, 2026-11-17T01:46Z — `failureKind: limit`:
  > `Job turn limit reached.`

554 of 575 are `Job token limit reached.`; 15 are `Job turn limit reached.`; 3 are transport output limits. A further 2 receipts record the guard rails themselves failing: `The harness did not report cost, so the USD cap cannot be enforced.`

### 3.3 Ran and failed — genuine execution failures

| Kind | Receipts | Cause | Representative exact text |
|---|---|---|---|
| agent | 432 | Agent produced no completed result, or the runtime rejected the turn. | `Agent returned no completed result.` (321 of 432) |
| goal | 509 | Goal check returned `met:false` or lacked evidence — the work was judged incomplete. | `The goal check needs evidence and no remaining work.` ; per-job `remaining` lists |
| process | 89 | Session timeout. **All 89 are exactly this string.** | `Session timeout.` |
| gate | 120 | Repository quality gate did not pass during closeout. | code-quality report payloads, e.g. `A check is already running (machine-wide lock, pid 12804, state=alive…)` |
| retained-attempt-check | 172 | Saved session returned no completed result; work was retained for inspection. | `The saved session returned no completed result. Recover from the retained attempt and verify its prior effects.` |
| review-unavailable / landing | 74 / 66 | Review or landing could not proceed (often quota-deferred review). | `Code Quality changed the release checkout.` |
| execution | 50 | Uncaught exception in the retry/replay path. | `Plugin state version conflict; reload before retrying` (276 overall receipts share this shape) |
| interrupted / lost / cancelled | 90 combined | Operator stop or process death. | `Cancelled by SIGTERM.` · `The orchestration process stopped before completion.` |

Notable specific agent failures beyond "no completed result":

- `mwv82zq2-ece2ef8a` — dispatch, 2026-11-24T21:44Z:
  > `{"type":"error","status":400,"error":{"type":"invalid_request_error","message":"The 'gpt-6.2-sol' model is not supported when using Codex with a ChatGPT account.","code":"model_not_found","subreason":"model_not_in_accessible_catalog"}}`
- 26 receipts share: `Your organization has disabled Claude subscription access for Claude Code · Use an Anthropic API key instead, or ask your admin to enable access` (surfaced as `agent`, not `auth`).
- 21 receipts share: `failed to submit turn input: ActiveTurnOutputSchemaMismatch`

### 3.4 Infrastructure and integration faults

- **decision (153)** — 110 receipts: `The configured Decision selection request failed (auth_unavailable).`; 33: `(profile_unavailable)`; 3: `(auth_carrier_unavailable)`. Confirmed on the raw receipt `mx8bz7ue-6a0d5219` (route, portfolio-site-release-r11, 2026-12-04T01:54Z). This is the router's dependency being unreachable, not the agent failing.
- **not-ready (162)** — dominant text `No admitted harness has an exact runnable model for this task.` (95 receipts), plus read-only-mode refusals (`Hermes has no read-only mode, so a read-only run must use a disposable checkout`).
- **auth (17)** — expired/absent credentials, e.g. Claude key change requiring rebind.

### 3.5 `unspecified` (592) and legacy receipts

592 failed receipts carry **no `failureKind` field at all** — the classifier never ran on them. Their dominant shapes are:

- 276 × `Plugin state version conflict; reload before retrying`
- 61 × `orchestrate requires a task description` · 54 × `route requires a task description`
- 105 orphan `usage-retry` receipts from 2026-12-04 03:40–07:58 with a fully unclassified result: `Review the prior attempt and resubmit this task from its original workspace.`

These are the least trustworthy bucket in the store: the failure reason is missing rather than unknown-to-me, and it is the second-largest mechanical group after quota.

---

## 4. Restart analysis

### 4.1 Two different link models (this matters)

`jobSuccessors()` links a job to later receipts through `parentJob`, `result.parentJob`, or a retained native `session_id` in `<id>.status.json`. Applied to the store, that graph is **flat for retry receipts**: a `usage-retry` receipt records `queueId` (the origin's queue-row id) and shares it with every sibling attempt, so attempt *N* never points at attempt *N+1*. Receipt-to-receipt linkage exists only for `resume`/`fork`/native-session continuations.

The authoritative restart state for a retried origin is therefore the live queue row — its `status`, `attempts`, `canRetry` and `nextRetryAt`. Both readings are reported below rather than blended.

### 4.2 Receipt-level classification (successor graph, `jobSuccessors` semantics)

| Classification | Receipts (all non-ok) |
|---|---|
| recovered | 55 |
| retried-then-failed | 742 |
| never-restarted | 4,432 |
| unknown | 41 |

Restricting to the 2,390 non-retry failed receipts, where the graph is meaningful: **55 recovered · 423 retried-then-failed · 1,909 never restarted · 3 unknown**.

### 4.3 The `usage-retry` mass — a restart storm, not a retry policy working

2,863 `usage-retry` receipts exist in total: **2,842 failed, 20 succeeded, 1 unfinished.** They collapse into **535 distinct origins**, and every single retry receipt is dated between **2026-12-04T02:51Z and 2026-12-07T21:03Z** — the entire storm is four days old.

| Origin queue state | Origins | Receipts |
|---|---|---|
| cancelled (terminal, `canRetry:false`) | 286 | 2,345 |
| failed (terminal, `canRetry:false`) | 122 | 293 |
| completed (chain succeeded) | 16 | 91 |
| waiting (still live) | 6 | 9 |
| no live queue row (receipt-parent / orphan) | 105 | 105 |

**Shape:** max depth **189 receipts from one origin**; median 2; mean 5.31; 60 origins ≥10 receipts; 9 origins ≥50.

| Origin | Receipts | Queue `attempts` | Final state | Repo | Window |
|---|---|---|---|---|---|
| `request-5eb13657549bec0ba8f78da7ba8f2dec` | 189 | 186 | cancelled | github | Dec 4 21:59 → Dec 6 00:56 (1.12 d) |
| `mx9kdnbs-1666f17d` | 80 | 70 | cancelled | total-recall | Dec 5 01:56 → Dec 6 00:39 |
| `mx9t2dwn-c503a8fd` | 69 | 69 | cancelled | total-recall | Dec 5 02:56 → Dec 6 00:39 |
| `mxcfxqbj-fef8bf37` | 64 | 55 | cancelled | festech.live | Dec 6 23:11 → Dec 7 15:57 |
| `mxci25zh-b3653271` | 60 | 54 | cancelled | total-recall | Dec 7 00:02 → Dec 7 15:57 |
| `mxci8mhq-51466c5f` | 55 | 46 | cancelled | portfolio-site | Dec 7 00:21 → Dec 7 15:52 |

Mechanically, the loop is: a held job is dispatched → the attempt is itself held (`held:true`, `queued:true`, message `Held, not failed: job … resumes automatically`) → the hold is written as an `ok:false` receipt → the queue re-arms → repeat. **1,898 of the 2,842 failed retry receipts are `held:true`** (1,899 across all 2,863 retry receipts, including the 20 that succeeded). The origin `request-5eb13657…` was itself a `dispatch` job held for `load-per-core-limit`:

> `Job request-5eb13657549bec0ba8f78da7ba8f2dec is held for host capacity (load-per-core-limit). It will retry automatically when capacity is available.`

**Only 16 of 535 origins (3.0%) ever reached `completed`.** The storm was ended administratively, not by success: queue rows cluster at **2026-12-06T01:04 with 102 cancellations in one minute** (19 at 01:01, 17 at 01:03, 26 at 01:07 — ~164 rows in seven minutes), with a second burst of 28 at 2026-12-07T16:22.

### 4.4 Dead failures — never restarted

Two definitions are in play and must not be blended:

- **Successor graph only** (`jobSuccessors` semantics, §4.2): **4,432** never-restarted receipts.
- **Terminal-state test across both link models** (origin queue row `failed`/`cancelled` with no replay, or no successor at all while nothing is pending): **5,074** terminal dead receipts. The difference is retry receipts whose own successor graph is flat but whose origin queue row is terminal — exactly the case §4.1 warns about.

The 5,074 terminal dead receipts break down as follows. (Excluded from the table: 104 receipts whose chain later `completed`, 35 with a succeeded successor, 15 pending retry, and 4 held with no queue row — 158 receipts that are not terminal. 5,074 + 158 = 5,232.)

| Terminal reason | Receipts | Dominant operations |
|---|---|---|
| Origin queue row `cancelled` | 2,476 | usage-retry 1,937 · orchestrate 480 · route 36 · dispatch 22 |
| No successor at all | 2,236 | dispatch 1,238 · usage-retry 620 · route 159 · orchestrate 104 · coordinate 55 |
| Origin queue row `failed` | 312 | usage-retry 190 · dispatch 66 · route 54 |
| Retried, then terminal | 50 | dispatch 18 · route 15 · resume 14 |

**Cancellation, not retry exhaustion, is the dominant terminal mechanism: 2,476 of 5,074 (49%).**

Newest unrecovered failures with repo and title (`restartClass: never-restarted`, operation ≠ usage-retry):

| Started (UTC) | Job | Op | Repo | Kind | Exact error |
|---|---|---|---|---|---|
| 2026-12-07T20:52:56 | `mxdqyovh-6cd857d4` | route | portfolio-site | not-ready | `DSH headless must select the model and provider in its approved OpenRouter binding.` |
| 2026-12-07T20:38:50 | `mxdqgjyy-30425a6f` | route | portfolio-site | not-ready | `DSH headless must select the model and provider in its approved OpenRouter binding.` |
| 2026-12-07T19:47:21 | `mxdomcsq-c52775bd` | orchestrate | portfolio-site | not-ready | `No admitted harness has an exact runnable model for this task.` |
| 2026-12-07T19:39:46 | `mxdocl7y-07568d97` | orchestrate | portfolio-site | cancelled | `Cancelled by SIGTERM.` |
| 2026-12-07T19:14:59 | `mxdngq1r-708edf47` | orchestrate | portfolio-site | not-ready | `No admitted harness has an exact runnable model for this task.` |
| 2026-12-07T19:01:40 | `mxdmzm29-e03db80c` | dispatch | portfolio-site | quota | `This harness is waiting for included usage.` |
| 2026-12-07T18:25:39 | `mxdlpa3r-85a7c9be` | orchestrate | portfolio-site | agent | `Agent step failed` |
| 2026-12-07T18:10:38 | `mxdl5yl6-4232d061` | orchestrate | portfolio-site | agent | `Agent returned no completed result.` |
| 2026-12-07T18:09:05 | `mxdl3yzb-2864fe16` | orchestrate | festech.live | agent | `Agent returned no completed result.` |
| 2026-12-07T18:06:38 | `mxdl0tt5-38b1290b` | dispatch | portfolio-site | quota | `This harness is waiting for included usage.` |

The newest dead failures are concentrated in **portfolio-site** and are dominated by two causes: `not-ready` (no admitted harness+model) and quota holds.

### 4.5 Still alive right now (not dead)

Six queue origins are `waiting`; three are replayable and will retry on their own:

| Origin | Repo | Attempts | canRetry | nextRetryAt | Last error |
|---|---|---|---|---|---|
| `mxdotvxc-d7fa7efc` | portfolio-site | 2 | **true** | 2026-12-07T21:16:31Z | `The saved session does not match the orchestration attempt.` |
| `mxdqy9ed-aef20ce0` | tr-plugin-cloudroom | 1 | **true** | 2026-12-07T21:09:04Z | goal-check remaining list (fabricated dsh-pin fact) |
| `mxdpgyce-63974d45` | portfolio-site | 0 | **true** | 2026-12-07T21:01:38Z | goal-check remaining list (submission guard) |
| `mxdmkc8v-865e1266` · `mxdoqu12-baae58bd` · `mxdosls4-c9452c4c` | portfolio-site | 1–2 | false | see queue | quality-gate failures |

Live queue totals: **733 rows — 527 cancelled, 166 failed, 33 completed, 7 waiting.**

---

## 5. What I could not determine

Stated plainly rather than rounded up:

1. **Operator vs automatic cancellation.** 527 queue rows are `cancelled` with `replay:null` and `canRetry:false`. Only 32 record `Cancelled by SIGTERM.`; the rest retain their original hold reason. The receipts carry no per-row cancellation audit trail. The timestamp clustering (102 rows in one minute) is strong evidence of bulk administrative action, but I cannot attribute each individual row to operator action versus automatic expiry from the store alone.
2. **For the 1,959 "hold-after-failure" receipts**, `held`/`queued` cannot by itself distinguish "never started" from "ran, failed, then held for retry". Only `launchPrevented:true` is definitive, and I counted that separately (1,546). `goal`, `agent`, `retained-attempt-check`, `gate` and `landing` holds are almost certainly post-failure holds.
3. **624 failed retry receipts have no live queue row.** 519 name a `parentJob` that is a receipt rather than a queue row; 105 are true orphans (Dec 4, 03:40–07:58) whose result is only `Review the prior attempt and resubmit this task from its original workspace.` Their origins were pruned or never queued, so their restart state is genuinely unknown.
4. **41 receipts have no `startedAt`**, so `jobSuccessors()` cannot evaluate time ordering for them and they are classified `unknown`.
5. **Raw counts drift.** The store is live; the same audit run minutes later returns slightly different totals. Differences versus the earlier scan are fully explained, but no count here should be treated as stable to the unit.
6. I read every receipt's record line and terminal result, not every line of every log; a failure cause recorded only in intermediate progress lines would not appear here.

---

## 6. Evidence appendix

All quotes verified by reading the raw `<id>.log` directly (never inferred from a summary):

| Job | Operation / repo | Kind | Exact text |
|---|---|---|---|
| `mx8yrqg6-871ad5b6` | orchestrate / portfolio-site | host-capacity | `Job mx8yrqg6-871ad5b6 is held for host capacity (managed-job-limit). It will retry automatically when capacity is available.` |
| `mwvsmldp-0330af80` | dispatch | circuit-breaker | `Metaharness circuit breaker tripped: 1h token burn (15,764,234) exceeded limit (15,000,000)` |
| `mx3m01lr-6575740c` | dispatch | limit | `Job token limit reached.` |
| `mwk1795f-a225299f` | dispatch | limit | `Job turn limit reached.` |
| `mwgyse3i-7fc48229` | dispatch | process | `Session timeout.` |
| `mxcfahx7-80382d94` | orchestrate / portfolio-site | retained-attempt-check | `The saved session returned no completed result. Recover from the retained attempt and verify its prior effects.` + `Held, not failed: job mxcfahx7-80382d94 resumes automatically.` |
| `mx8bz7ue-6a0d5219` | route / portfolio-site-release-r11 | decision | `The configured Decision selection request failed (auth_unavailable).` |
| `mx8fqxqa-77b34274` | usage-retry / tr-plugin-operator-alerts | unspecified | `Review the prior attempt and resubmit this task from its original workspace.` |
| `request-5eb13657549bec0ba8f78da7ba8f2dec` | dispatch / github | host-capacity | `Job request-5eb13657549bec0ba8f78da7ba8f2dec is held for host capacity (load-per-core-limit). It will retry automatically when capacity is available.` (origin of the 189-receipt chain) |
| `mwv82zq2-ece2ef8a` | dispatch | agent | `{"type":"error","status":400,…"The 'gpt-6.2-sol' model is not supported when using Codex with a ChatGPT account."…}` |

Redactions applied: API keys, GitHub tokens, AWS keys and JWTs are replaced with `[redacted-*]`; `/Users/gregoryiteen` is shortened to `~`. No secret appears in this report or in `/tmp/mh-audit/`.

---

## 7. Reproducibility

Read-only scripts and raw output, all under `/tmp/mh-audit/`:

| File | Purpose |
|---|---|
| `census.mjs` → `census.json`, `classification.json`, `chains.json` | Full store census; `readJob()`-parity record/result parsing; successor index |
| `parse-queue.mjs` → `queue.json` | Live queue payload from `usage-queue --json` (`usage-queue-cli.raw`) |
| `crosstab.mjs` → `crosstabs.json` | Restart class × operation / kind / queue state |
| `forensics-restart-model.mjs` → `forensics-restart-model.json` | Corrected two-model restart classification |
| `forensics-chains.mjs` → `forensics-chains.json` | Retry-origin resolution, depth histogram, success rate |
| `forensics-queue-diagnosis.mjs` | Queue status × reason, orphan resolution |
| `forensics-launch-split.mjs` | never-launched / hold-after-failure / ran-and-failed split |
| `forensics-cancel-cluster.mjs` | Cancellation timestamp clustering |
| `forensics-quote.mjs` | Raw receipt printer used for every quote |
| `forensics-reconcile.mjs` | Job-by-job reconciliation with the earlier scan |

Re-run with `node /tmp/mh-audit/census.mjs` etc. No script writes to the job store.
