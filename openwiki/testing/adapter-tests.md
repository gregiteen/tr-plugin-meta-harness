---
type: testing strategy
title: Adapter Tests
description: Tests for Total Recall's native preflight adapters
tags: [testing, adapters, gates]
verified:
  - by: openwiki/0.7.3
    at: 2026-11-05T08:30:17.822Z
---

## Overview

Adapter tests verify how a specific harness, such as Claude, Codex or DSH, interacts with the Total Recall gate. They cover parsing, responses and installation of hooks.

## Key Responsibilities

1. **Parsing Harness-Specific Input**:
   Each adapter must correctly parse input from its harness into a standardized format for the gate.
   Example: The DSH adapter extracts shell commands from events like `PreToolUse` and `PostToolUse`.

2. **Emitting Gate Decisions**:
   Adapters emit gate decisions (`allow`, `deny`, `warn`) in a format the harness understands.
   Example: The Cursor adapter emits decisions as JSON responses with `exitCode` and `stdout`.

3. **Installation and Verification**:
   Adapters manage the installation of preflight hooks in the harness and verify their correctness.
   Example: The OpenClaw adapter writes a plugin and registers it via the CLI.

## Test Scope

### Unit Tests

Unit tests focus on individual adapter functions, such as parsing and emitting decisions:
- **Parsing Tests**: Verify that harness-specific inputs (e.g., shell commands, file paths) are correctly parsed.
- **Emission Tests**: Ensure that gate decisions are emitted in the expected format.

### Integration Tests

Integration tests validate the end-to-end interaction between adapters and harnesses:
- **Installation Tests**: Confirm that hooks are installed correctly and can be verified.
- **Execution Tests**: Simulate tool calls and verify the gate's response (e.g., blocking unauthorized commands).

## Representative Tests

### `gate-adapters.test.mjs`

This file tests the core functionality of all adapters:
- Parsing inputs from various harnesses (e.g., Claude, Codex, DSH).
- Emitting decisions (`allow`, `deny`, `warn`) in the expected format.
- Installing and verifying hooks across different configurations.

### `openclaw-gate.test.mjs`

This file focuses on the OpenClaw adapter:
- Registering a preflight gate plugin via the OpenClaw CLI.
- Handling tool calls and delivering warnings through middleware.
- Ensuring the gate can repair itself when it fails.

### `verify-ssss.test.mjs`

This file verifies the SSSS gate's integration:
- Rejecting unauthorized targets even when invoked from a valid owner.
- Ensuring the gate operates within the expected environment.

## References

- [Gate Adapters Source Code](repo://src/gate-adapters/index.mjs)
- [OpenClaw Plugin Implementation](repo://src/gate-adapters/openclaw-plugin/gate-client.js)
