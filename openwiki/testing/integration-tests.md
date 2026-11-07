---
type: Testing Strategy
title: Integration Tests
description: End-to-end test suite that validates core systems and workflows work together as expected
tags: [testing, integration]
verified:
  - by: openwiki/0.7.3
    at: 2026-11-05T08:30:17.822Z
---

## Overview

The Integration Tests validate the entire pipeline from task planning through execution and verification across multiple components. The tests ensure:

- Core systems like the Coordinator, Executor, and Worker integrate correctly
- Dispatch and documentation handling work together
- End-to-end behavior matches expectations with diverse model families

The test suite covers both happy path scenarios and error cases to verify robustness.

## Key Test Areas

### Coordinator Pipeline

Tests validate the Coordinator's ability to:
- Plan and execute Explorer → Architect → Implementer → Verifier stages across distinct model families [test/coordinator.test.mjs#L13-L25]
- Handle heterogeneous model verification
- Manage Git workflows properly with isolation and cleanup [test/coordinator.test.mjs#L47-L67]
- Detect and handle failures like no-op implementations and quota limits [test/coordinator.test.mjs#L119-L153]

### Executor Functionality

Executor tests verify:
- Adapters enforce permissions and handle credentials securely [test/executor.test.mjs#L65-L96]
- Authentication state is properly managed and verified [test/executor.test.mjs#L110-L138]
- Read-only mode and isolation constraints work as expected [test/executor.test.mjs#L147-L163]

### Documentation Handling

Integration tests for the documentation system validate:
- Official docs are downloaded, validated and made searchable [test/integration.test.mjs#L28-L54]
- Redirect attempts are blocked and partial downloads remain visible in the report
- Search matches relevant pages rather than exact phrases [test/integration.test.mjs#L135-L150]

## Running the Tests

The integration test suite can be executed via:

```bash
node test/integration.test.mjs
node test/coordinator.test.mjs
node test/executor.test.mjs
```

Tests are also automatically run in CI/CD pipelines.
