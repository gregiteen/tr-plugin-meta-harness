# Agent user 0.4.6 verification

Source: assigned checkout at 5b4c73e, containing the exact cherry-picked trees of a6fbf19 and d7ca36a plus the previous security follow-up; scope compared with pre-feature base 12ec47c. No checkout commit, push or publication. Verification date: 2026-11-16 UTC, Mac mini, in-place execution.

## Declared gate

Command: `npm test`

```text
> tr-plugin-meta-harness@0.4.6 test
> node --import ./test/isolate.mjs --test test/*.test.mjs
tests 442
suites 0
pass 442
fail 0
cancelled 0
skipped 0
todo 0
exit 0
```

All suite handles are terminal. The inherited checkout first passed 432/432; integrated security suites passed 440/440 and 441/441 before the final new-metadata regression. The final 442-test suite runs after all source and documentation edits. Whitespace check: `total-recall git diff --check`, exit 0. Code-quality owner reports no configured extra gate (`value: null`). No provider calls were needed. The previously reported benchmark failures do not reproduce: the installed declared Total Recall 3.49.0 host supplies the unified catalog, and both affected tests pass without skips or replacement retrieval.

## Requirement evidence

- Account config: operator-only show/set/clear, exact name validation, getent uid/gid/home parsing and uid-0 refusal covered in `test/agent-user.test.mjs`. Config uses the native PluginStateStore under configDir's agent-user.json key, matching existing owner persistence conventions.
- OS boundary: injected Linux/root, Linux/non-root and other-platform cases. Missing user refuses with NOT_READY before launch. Probes retain their current root identity.
- ACL commands: mocked exec verifies ancestor execute-only grants, recursive rwX plus default writable ACLs, rX read grants, executable preservation, overlap precedence and acl-package diagnostics. Worker-level main and linked checkout cases verify the common directory and `<cwd>/.git` protections are applied after recursive cwd grants, before launch. Discovery covers existing nested repos, submodule-style external git directories and bare repositories without walking workspace symlinks. Metadata owned by the agent or containing symlinks is refused before grants, since a named ACL cannot restrict an inode's owner and recursive setfacl skips symlink targets. No chown or IS_SANDBOX bypass.
- Root Git boundary: before launch, trusted process memory records the type, device/inode identity and exact file bytes of `<cwd>/.git` and discovered metadata. Every worktree-module git call checks these records, requiring uid 0 and no symlink/replacement/content change. Tests cover directory replacement, changed ownership, symlinks, removals/creation, identical-content pointer replacement and byte changes that UTF-8 decoding would lose. A repeat record cannot bless tampering. Direct dispatch and cascade report security failure and preserve the checkout/branch; cascade stops without status, gate, review, push or escalation. Unrecorded runs retain their existing behavior, including the ordinary direct-dispatch commit-failure cleanup path. Portable workers include worktree.mjs so the dynamic import exists at the destination.
- New nested metadata: a shared filesystem-only inventory records existing `.git` entries and bare repositories. Later root git calls refuse newly created entries, including a new pointer in a previously uninitialized submodule directory. No git command is used for that post-run discovery. The final focused suite passed 61/61 with no failures or skips.
- Identity and authentication: worker hands runAs and account HOME/USER/LOGNAME to session runner; runner forwards them to driver; driver spawn, native forks and schema-changing continuations retain uid/gid. Root explicit Claude/XDG paths are removed only when switching identity. Existing Auth token tests prove binding/admission provenance and ambient credential stripping; non-root dispatch retains that admitted token.
- Home/Git: home access is checked by Node executing under the selected uid/gid, with a clear pre-launch error. Only this checkout receives child-process safe.directory trust; root ownership remains intact.
- MCP: stable job ID exists before grants, including direct sessions. Only this job's inbox/events are writable under the brain; plugin source and Node are readable/executable. No whole-brain or secret-store ACL. Operator approvals use inbox/events and do not call Decision. Rules approval's Decision subprocess cannot read root's brain/Auth and denies on failure. Auth-backed MCP alert delivery may fail; watch still exposes job requests. No real uid/ACL/provider run was performed; these boundaries are source/protocol/mock evidence.
- Packaging: plugin/package and both root lock versions are 0.4.6. No JSON reformat. The dev-only Total Recall host pin and its lock entry advance from 3.47.3 to 3.49.0 to supply the actual unified catalog required by existing benchmark integration tests. The benchmark scratch parent is now created independently.

## Changed files relative to 12ec47c

- Runtime and CLI: `cli.mjs`, `src/agent-user.mjs`, `src/worker.mjs`, `src/worktree.mjs`, `src/dispatch.mjs`, `src/cascade.mjs`, `src/executor.mjs`, `src/session/run.mjs`, `src/session/claude.mjs`.
- Manifests: `plugin.json`, `package.json`, `package-lock.json`.
- Tests: `test/agent-user.test.mjs`, `test/probe-session.mjs`, `test/router-benchmark.test.mjs`, `test/session-claude.test.mjs`, `test/session-dispatch.test.mjs`.
- Documentation: `README.md`, all five active `META_HARNESS_UNIFICATION_{AUDIT,PRD,ARCHITECTURE,DEVELOPMENT_PLAN,PROJECT_TRACKER}.md` documents, and this evidence record.

The generated `openwiki/architecture/execution-flow.md` matches pre-feature base 12ec47c exactly. It was not hand-edited in this continuation. Package, plugin and both root lock versions remain 0.4.6. All changes remain uncommitted for the parent harness; existing unmerged attempt branches were reported by `total-recall git unmerged` and were not merged, committed or pushed in this job.

## Official references checked

- Claude headless documentation, read through Metaharness docs-read: https://code.claude.com/docs/en/headless.md (cached check 2026-11-15, sha256 0cc0e5123cdbb554c09d3b4e182e01ee352d763900d7a858b8b2852e5b55e3a4).
- Node spawn uid/gid: https://nodejs.org/api/child_process.html.
- Linux setfacl X/traversal/default semantics: https://man7.org/linux/man-pages/man1/setfacl.1.html. Linux recursive grants ignore default ACL entries on non-directories: https://sources.debian.org/src/acl/2.3.2-2/tools/do_set.c.
- Git safe.directory and command-scope environment configuration: https://git-scm.com/docs/git-config.
