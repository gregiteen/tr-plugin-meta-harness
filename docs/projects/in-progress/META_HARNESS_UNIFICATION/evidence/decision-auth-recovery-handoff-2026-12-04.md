# Decision Auth recovery handoff

## Candidate source

The assigned worker branch is `meta-harness/route-mx8kvan6-f176f88e-1-codex`. Its base is Metaharness remote main `6bbb3a0b5677de7f57f509c0625796f9199cd94a`, which contains `88e01b7`. The cancelled checkpoint is `b96a5026381eeb1e6e6962838be9d8492c4b3f74`. The four patches and the original evidence are byte-identical to that checkpoint. [Original verification and SHA-256 digests](decision-auth-verification-2026-12-04.md)

| Owner | Verified default base | Reproducible candidate tree |
| --- | --- | --- |
| Auth | `85652c91dbeddf1f6569d20ff9dbb4c58ce0e60e` | `be8597f9f166c68c1bc4052c7a793411f22f49cc` |
| Decision | `aeba006920c19705efe91106b556f714c4891bd4` | `8ad6e6844feb1be09b0c89d97b352e4680667743` |
| Metaharness | `6bbb3a0b5677de7f57f509c0625796f9199cd94a` | `e54d9726d5a56850a01978d32f3e6466fd095b86` for source, tests and shipped skill |
| Project Manager | `2584b31450eb8034b9c2ead81754bb6c2e7a98ad` | `5cf110c4a9fd86af75f885186b034358b36da085` |

Each sibling patch applied to its exact base in a temporary index and object store inside the assigned checkout. The three resulting tree IDs identify the exact candidate contents. They are reproducible from the original patches and bases. The Metaharness tree includes the recovered source, the Jobs HTTP fixture repair and the new command documentation. It excludes the project documents and evidence. The harness owns commit creation.

Preserve R57's provider timeout classification and account-discovery evidence. The active quota job `mx8kp2p1-0e3f9d9f` has separate edits in `cli.mjs`, `src/orchestrator.mjs` and `src/usage-queue.mjs`. It removes the parent reset-time admission veto and updates held-thread status and retry reasons. Reconcile its reset guard removal beside the Auth-specific checkpoint revalidation. Keep both the earlier quota admission retry and the recovery fingerprint check. The other concurrent primary edits remained intact.

## Mini verification

| Check | Result |
| --- | --- |
| Clean baseline `88e01b7`, full gate `d3d0fb92-e32f-457f-862b-6aa8b9fbfadb` | SSSS passed. 652 tests passed, one skipped and the Jobs HTTP live-stream test timed out. |
| Isolated live-stream fixture, after repair | 1 pass, exit 0, 36.865 seconds under load. Resulting Git blob `fc829ed4d8972d4f139fc1fd390bbc61da0d9f7e`. Full-index binary test diff SHA-256 `edb32e2a629ac168f7570da433524dfd825436eac2fd69e485aaa746676aa4b0`. |
| Jobs HTTP, Auth recovery, routing, orchestration, included usage and cascade | 58 passed, one environment-gated Decision boundary test skipped, exit 0. All seven Jobs HTTP tests passed. The fixed SSE case took 14.217 seconds in this pass. |
| Routing with the installed Decision owner client and isolated transport fixture | 4 passed, zero skipped, exit 0. This includes the boundary case skipped above. |
| Manifest and shipped skill | 5 passed, exit 0. |
| Installed host SSSS validation and `total-recall git diff --check` | Both passed. |

The SSE test keeps the real host authenticator, child worker, event journal, controls and terminal replay. The test owns subscription cleanup. Opening the stream and consuming its terminal response have separate deadlines, and each control retains its existing deadline. R55 received the exact patch identity and focused result through Metaharness reply `c921919d-5722-4924-96d3-38100fc36d0d`.

The prior candidate provider run `run-mx8k7445-uu25x0` is present in the owner run ledger. It succeeded with exit 0, observed `gpt-6-luna`, and binds Jev Decision `gen-dec-1796363029-QM7RGR4kxc7V52zqcQFu` to state SHA-256 `6d05042c9f92fed50cdc4b6b78d42b4f82b87d6d65e3d05a65dda6438114d5bd`. The native probe used candidate source overrides. The installed Mini still reports `Unknown operation: usage-auth-preview`. Installed provider and planner verification for this integrated change remains pending activation.

## Exact cohort readback

The first 76 incident rows in the [05:50:52 UTC snapshot](decision-auth-recovery-preview-2026-12-04.json) run from `mx8fm4e0-56d9e117` through `mx8ign7i-7ff2c054`. [Installed queue readback at 06:11:51 UTC](decision-auth-recovery-readback-2026-12-04.json) confirms all 74 approved IDs waiting with review required and zero attempts. Both excluded IDs, `mx8fm4e0-56d9e117` and `mx8fuh03-284617d8`, remain cancelled. The [candidate Metaharness preview through the installed native runner](decision-auth-recovery-candidate-preview-2026-12-04.json) independently found 74 eligible and two cancelled at 06:13:11 UTC. The eligible-only preview found zero exclusions. No parents were rearmed.

## Activation on the Mini

The parent integrates and records the reviewed owner commits in the order below. Use separately prepared clean checkouts of those exact commits for the release paths. The approved full gate and later cloud installation belong to the coordinating Chat. The shared Mini activation can proceed after the owner revisions and release gate are verified. The plugin installer copies the checked sources and retains the previous installation.

```sh
total-recall plugin install "$AUTH_RELEASE_CHECKOUT" --replace
total-recall plugin install "$DECISION_RELEASE_CHECKOUT" --replace
total-recall plugin install "$METAHARNESS_RELEASE_CHECKOUT" --replace
total-recall plugin install "$PROJECT_MANAGER_RELEASE_CHECKOUT" --replace

total-recall plugin info auth --json
total-recall plugin info decision --json
total-recall plugin info meta-harness --json
total-recall plugin info project-manager --json
total-recall meta-harness orchestrate "Return a valid one-task plan for a read-only inspection of the Metaharness README. Plan only." --cwd "$METAHARNESS_RELEASE_CHECKOUT" --json
```

Record the installed plugin hashes alongside the release commits. Verify `ok:true`, `executed:false`, `plannerParsed:true`, the validated plan, and the planner's configured Decision ID, state hash and run receipt. Confirm the receipt ties the chosen pair to an included native run. Keep the provider selection unpinned.

## Installed exact-ID rearm

Set `RECOVERY_SNAPSHOT` to the path of the recovered 05:50:52 UTC JSON above. Pin the list before examining current capacity. An exact-ID preview for the full cohort accounts for both cancellations. An eligible-only preview establishes that all intended IDs are still candidates for recovery.

```sh
COHORT_IDS=$(jq -er '
  if .recordedAt != "2026-12-04T05:50:52Z" then error("unexpected snapshot") else . end
  | [.rows[] | select(.incident == true)][:76]
  | if length == 76 and .[0].id == "mx8fm4e0-56d9e117" and .[-1].id == "mx8ign7i-7ff2c054"
    then map(.id) | join(",") else error("unexpected cohort") end
' "$RECOVERY_SNAPSHOT")
ELIGIBLE_IDS=$(jq -er '
  [.rows[] | select(.incident == true)][:76]
  | if (map(select(.decision != "eligible") | .id) | sort) == ["mx8fm4e0-56d9e117","mx8fuh03-284617d8"]
    then map(select(.decision == "eligible") | .id) else error("unexpected exclusions") end
  | if length == 74 then join(",") else error("unexpected eligible count") end
' "$RECOVERY_SNAPSHOT")

total-recall meta-harness usage-auth-preview --ids "$COHORT_IDS" --json
total-recall meta-harness usage-auth-preview --ids "$ELIGIBLE_IDS" --json
total-recall meta-harness included-status --json
total-recall meta-harness quota --json
total-recall meta-harness active-sessions --json
total-recall meta-harness usage-queue --json
```

Use current Mini load, admitted included usage and active workspace claims to choose a batch. The worker's capacity read showed eight active Metaharness sessions and later a one-minute load average of 53 on 10 cores. Claude was quota-exhausted, Codex was ready, and AGY was unverified in the quota view. That snapshot does not establish release capacity. Start with one selected parent after capacity is verified. Let the normal daemon claim it, then read its original ID and reassess capacity before selecting the next batch. Set `BATCH_IDS` to current pending IDs from `ELIGIBLE_IDS` only. Capture each installed rearm receipt.

```sh
jq -en --arg all "$ELIGIBLE_IDS" --arg batch "$BATCH_IDS" '
  ($all | split(",")) as $approved | ($batch | split(",")) as $selected
  | ($selected | length) > 0
    and ($selected | unique | length) == ($selected | length)
    and all($selected[]; . as $id | $approved | index($id) != null)
' &&
BATCH_FINGERPRINT=$(
  total-recall meta-harness usage-auth-preview --ids "$BATCH_IDS" --json |
  jq -er 'select(.ok and .counts.excluded == 0 and .counts.eligible == (.rows | length)) | .fingerprint | select(type == "string" and length == 64)'
) &&
total-recall meta-harness usage-auth-rearm --ids "$BATCH_IDS" --fingerprint "$BATCH_FINGERPRINT" --json
```

Proceed only when the membership check and fingerprint lookup exit successfully. After each apply, verify that every returned armed ID belongs to the batch. The daemon uses the original durable ID and the queue's compare-and-write claim. If readback shows a changed checkpoint, a stopped claim or a new review requirement, inspect that parent before proceeding.

When all batches have been handled, record the status for every original ID. Preserve each rearm receipt alongside the final read because a completed parent may have already cleared its replay.

```sh
total-recall meta-harness usage-queue --json |
  jq --arg ids "$COHORT_IDS" '
    (.jobs | INDEX(.id)) as $queue
    | [$ids | split(",")[] | . as $id
       | $queue[$id] as $parent
       | {id:$id,status:($parent.status // "missing"),attempts:$parent.attempts,needsReview:$parent.needsReview}]
  '
```
