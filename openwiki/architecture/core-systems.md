---
type: architecture
title: Core Systems
description: How Meta Harness coordinates and dispatches agent work
tags: [architecture, core]
verified:
  - by: openwiki/0.7.3
    at: 2026-11-05T08:30:17.822Z
---

# Core Systems

Meta Harness plans agent work, dispatches tasks and records outcomes through Total Recall.

## Coordinator

`coordinateTask()` plans or executes a pipeline, council or race. Execution stages use the shared dispatch boundary.

Evidence: repo://src/coordinator.mjs

## Executor

`executeOnNode()` resolves a recorded mesh target. Remote dispatch runs through the installed plugin on the destination. `executeCommand()` checks the declared effect before invoking a Total Recall plugin operation directly or asking an agent to run it.

Evidence: repo://src/executor.mjs

## Runtime

`manageRuntime()` runs explicitly supported diagnostics and maintenance. Tasks enter through dispatch, which checks the account, assembles Total Recall context, obtains a preflight receipt and records the outcome.

Evidence: repo://src/runtime.mjs
