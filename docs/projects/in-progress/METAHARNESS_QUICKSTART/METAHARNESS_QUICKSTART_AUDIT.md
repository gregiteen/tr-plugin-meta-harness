# METAHARNESS_QUICKSTART — Audit

> **Project Prefix**: `METAHARNESS_QUICKSTART`
> **Kanban State**: 🏗️ In Progress
> **Author**: Codex
> **Date**: 2026-11-21
> **Audit Status**: Complete
> **Audited commit**: b37254d

---

## Process note

Audited the current working tree and the installed CLI help before editing the owner README. Existing repository changes remain separate.

## 1. Scope and method

Owner README, plugin manifest, command dispatch, and the quick-start paths below. Runtime changes, remote routes, credential storage and publishing are outside scope.

## 2. Inventory

`README.md` is the authored entry point. `plugin.json` declares the namespace and CLI capabilities. `cli.mjs` implements or delegates them. The generated OpenWiki tree is outside this change.

## 3. Runtime surface

`total-recall meta-harness --help` is installed help. `total-recall meta-harness catalog --json` is the checked first workflow. Background jobs and live adapters are outside this documentation change.

## 4. Data and state

Catalog entries describe adapters. Local binaries, authentication, quotas, and a completed run are separate evidence. Dispatch or route with `--execute` can create worktrees, invoke metered coding agents, and affect the destination repository.

## 5. Integrations

Run `total-recall meta-harness router-benchmark --json` from a Total Recall source checkout, or use `--core-root /path/to/total-recall` when running from another repository. Read the retrieval metrics, labels and readiness scenarios in the result. Omit `--save` to avoid creating a report record. This benchmark does not execute an agent or call a provider.

## 6. Security and privacy

The screenshot presents selected local CLI output. Provider inputs, private paths, and credentials are excluded from capture. The Decision walkthrough uses a synthetic Markdown file.

## 7. Standing-rule conflicts

The repository instructions call for managed gates and full edit/test acknowledgement. The local-only boundary excludes dependency auto-provisioning and remote gates. The context capsule reported ready through the local Total Recall CLI.

## 8. Quality baseline

Connected Mac, installed Total Recall 3.50.3. `total-recall meta-harness --help` exited 0 before edits. `total-recall meta-harness catalog --json` exited 0. Read supported adapter IDs and the available permission categories from the catalog. Full runtime suites, lint and vendor acceptance are outside the documentation check. See [Local CLI screenshot](quickstart.png).

## 9. Debt and dead code

The owner README needed a discoverable workflow with an expected result and clear effects. Runtime debt is outside this change.

## 10. Deploy and operations

Local documentation review only. Rollback consists of reverting the scoped README insertion and removing this new project folder after review.

## 11. Content and product fit

Check candidate retrieval and routing on the local checkout.

## 12. Findings register

| ID | Severity | Finding | Evidence | Impact | Disposition |
| --- | --- | --- | --- | --- | --- |
| A-001 | P1-high | First workflow lacked a single entry point and an expected result | Existing README and installed help | Operator cannot easily distinguish discovery from execution | Add the README quick start and local evidence |

## 13. Impact on the requested change

A-001 is addressed in the README and shared locally for review. The outcome covers documentation and the observed first workflow.

## 14. Decisions

Keep the existing README as the entry point. Keep executable examples scoped to the installed namespace. Reserve live verification for separate authorization.

## Completion checklist

- [x] Sections 1–14 recorded at the depth of the documentation change
- [x] Local CLI baseline recorded before editing
- [x] Finding assigned a disposition
- [x] Audit marked Complete
