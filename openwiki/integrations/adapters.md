---
type: integration
title: Adapters
description: Dispatch adapters and native preflight adapters in Meta Harness
tags: [integration, architecture]
verified:
  - by: openwiki/0.7.3
    at: 2026-11-05T08:30:17.822Z
---

## Overview

Dispatch adapters in `src/worker.mjs` define the binary, task input and login probe for each runner. Custom adapter declarations are validated before use. The worker obtains context and preflight before starting a task, then checks the runner's output and exit status.

Native preflight adapters in `src/gate-adapters/` handle hook payloads, responses and installation for supported harnesses. A configured hook and a synthetic deny test do not prove that the harness called the hook in a live session. `total-recall meta-harness adoption --json` reports hook activity separately from managed run receipts.

[View adapter tests](../testing/adapter-tests.md)
