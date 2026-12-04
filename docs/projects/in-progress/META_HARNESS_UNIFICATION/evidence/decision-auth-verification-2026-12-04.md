# Managed Decision Auth and original-parent recovery

## Candidate revisions and installation order

The source patches reproduce the tested job-checkout deltas. Each patch passed the reverse-application check against its owning worktree. The harness-only commit instruction leaves each candidate commit ID pending.

| Owner | Candidate base | Source patch SHA-256 | Focused result |
| --- | --- | --- | --- |
| Auth | `85652c91dbeddf1f6569d20ff9dbb4c58ce0e60e` | `c69b565df7a1aed72f636a92aa10cbee541df23be109ff9b661f1e3daeb5837a` | 29/29 |
| Decision | `aeba006920c19705efe91106b556f714c4891bd4` | `f4a97ca50523b8bee0d238e4ad24db8da01f81b9cca9e8948179a93e7e0ff44f` | 19/19 |
| Metaharness | `96a2764e35755d67393669c8b49262746eb5371e` | `d9f8622be88484ada599fe33ae2d4f9aa04fb83ec933f74bb69279ae07399178` | 50/51 in the first five-file run, then 6/6 in the corrected recovery and Decision boundary run |
| Project Manager | `2584b31450eb8034b9c2ead81754bb6c2e7a98ad` | `5c3471646ef6522e7f1cb1e06754925b03be4e7235306fd0ab48123348418a3b` | 1/1 |

Candidate patches are [Auth](decision-auth-auth.patch), [Decision](decision-auth-decision.patch), [Metaharness source](decision-auth-meta-harness.patch), and [Project Manager](decision-auth-project-manager.patch).

Auth preserves the carrier repair from `ffb6610` and `85652c9`. It adds typed native readiness and audit failures for consumers requiring a ready encrypted store. Decision opts into that contract and preserves the configured credential order, exact lookup and provider endpoint. Metaharness validates fixed pre-provider diagnostics and retains them on parent receipts. Its recovery operation binds the approved parent IDs and full replay state to a preview fingerprint, revalidates during the queue compare-and-write and before the retry claim, and uses the existing scheduler. Project Manager reads the durable original parent after a queued attempt so a historical log cannot mask a running or finished same-ID retry. Core is unchanged.

R57 `mx8jj0i8-a14f9024` received the shared-file and default-SHA notice. Reconcile the five project documents after R57, then assemble pinned Auth, Decision, Metaharness and Project Manager candidates in that dependency order. The only code intersection with `53a597f..6eea4be` is the saved-outcome guard and subtask result in `src/orchestrator.mjs`. This candidate does not touch `src/review.mjs` or the native Claude continuation.

## Native managed planning

The standalone Decision smoke passed. Project Manager assignment `mx8hn6sv-f08afd60` admitted 32 pairs and recorded a state hash before `auth_unavailable` without selecting a planner. The same route's admission evidence recorded the native encrypted-store unlock exception. The old Decision client catches the exception before provider transport and discards its type. The managed carrier-unavailable reproduction captured a native `Error` at `store_unlock` with zero provider calls. A newer desktop assignment, `mx8jqxqd-27ccfa15`, still emitted the old wrapper after the separate Auth carrier retries landed. The underlying cause of that newer failure was not recorded.

The probes used the native Project Manager client, host plugin runner and detached Metaharness entry, with candidate Auth and Decision sources selected only for the probe. Each failure fixture used an isolated Auth store. The normal probe used the configured host Auth store and a read-only planning brief.

| Probe | Native result | Provider and planner |
| --- | --- | --- |
| `mx8k3jw1-6a4e0165` | `auth_store_locked` at `store_unlock` | 0 provider calls and no planner launch |
| `mx8k43xe-605a21e8` | `auth_store_uninitialized` at `store_read` | 0 provider calls and no planner launch |
| `mx8k4w8b-6430396d` | `credential_missing` at `credential_lookup`, after opening a store with an unrelated credential | 0 provider calls and no planner launch |
| `mx8k5fxo-9af6dc96` | OpenRouter Jev returned HTTP 200. Decision `gen-dec-1796363029-QM7RGR4kxc7V52zqcQFu` selected Codex `gpt-6-luna`. | Receipt `run-mx8k7445-uu25x0` confirms local included usage, observed `gpt-6-luna`, exit 0 and one read-only plan. |

The first probe loader remapped the dependency tree along with owner source and failed at `auth_runtime` resolving YAML. Restricting the remap to owner source paths corrected the probe. All four subsequent probes exited as expected. The production package installation was not replaced.

Focused Auth cases also covered unreadable and undecryptable stores, audit failure, and a Keychain helper failure distinct from a missing item. Decision tests retained configured profile order, credential fallback and the approved endpoint boundary. Project Manager's regression covers running, completed, waiting, cancelled, failed and missing durable status. Its candidate read the live same-ID parent `mx8ioww3-a03c0cd4` as running while the installed reader returned the historical needs-attention result.

## Read-only recovery snapshot

The [05:50:52 UTC preview](decision-auth-recovery-preview-2026-12-04.json) captured 172 parents, including 145 waiting, 140 marked needsReview, and 137 with both states. There were 109 exact legacy Decision Auth matches. Of those, 107 waiting parents had verified pre-provider, pre-planner receipts and a usable saved planning checkpoint. The same-route native admission exception corroborates store unlock for 63. The legacy wrapper hid the native cause for 44. The other 65 rows were excluded, comprising 63 different failures and two cancelled predecessors. No parent was armed.

Two independent processes attempted the same re-arm. One updated the original durable row, the other reported it already armed, and a repeat caused no write. Concurrent retry calls produced one claim and one rejection. The checks also covered a cancelled or changed preview, a change to the task after approval, preservation of controls and explicit limits on an untouched planning checkpoint, refusal of an uncertain spent cap, and preservation of completed outcomes and pending-review work in a saved plan. The first expanded run exposed a fixture that left its first claim running, so the workspace guard masked the intended changed-task assertion. The fixture now finishes the first claim through the owner. The corrected focused rerun exited 0 with all six cases passing.

## Cancelled disk-pressure predecessors

`mx8fm4e0-56d9e117` and `mx8fuh03-284617d8` remain cancelled and have no replay payload or saved queue checkpoint. The second record retains planner receipt `run-mx8fwjh4-bkxa3d`, three recorded waves and five terminal subtask records. The remaining saved plan summary makes the dependency stops visible. Neither original ID has a safe resume point under its current cancellation and checkpoint state.

| Subtask | Original parent outcome | Existing work checked |
| --- | --- | --- |
| t1, record the incident plan | Decision Auth refusal, with no branch or commit | System Monitor has separate A-318 Audit and Tracker work. The original parent saved no successful t1 outcome. |
| t2, close the reclaim gap | Skipped after t1 | System Monitor's current cleanup source, regressions and tracker show separate automatic-target and ownership-guard work. No t2 success or landed commit is attached to this parent. |
| t3, restore timely sampling | Skipped after t1 | The owner inventory records sampling at 22:00 local and no capacity-refresh run. No completed Automations work is attached to t3. |
| t4, recover safe headroom | Skipped after t1 | The System Monitor tracker records separate cleanup work and unresolved ownership verification. The original t4 has no branch, commit or success receipt. |
| t5, verify recovery | Skipped after t2 | Focused checks in the System Monitor tracker concern separate work. This parent has no t5 or end-to-end success receipt. |

The intermediate same-title parent `mx8fz0v7-98d0c0eb` is held for review after an interrupted worker. The active repair successor is `mx8i5h9q-2efec04f`, “Recover Mac mini disk repair”. Metaharness watch and process PID 11283 both showed it running. Preserve both cancellations and follow the active successor.

## Release and recovery gate

The separately approved clean release check on `88e01b7` passed SSSS validation and 652 tests, skipped one and failed the Jobs HTTP stream test on a timeout, as reported by the operator. Fleet `mx8iywmm-7adc12cf` owns release coordination. Cloud activation, merge, production re-arm and additional full suites remain gated.

After immutable harness-assigned candidate commits exist and the release gate permits it, independently verify the installed native planning path on the approved provider. Re-read the exact-ID preview, usage policy, quota, active sessions and existing queue claims on the target node. Select only original IDs explicitly approved for a capacity-safe batch, with a fresh preview fingerprint from the queue owner. This pre-install evidence does not approve a production batch or reopen either cancelled predecessor.
