---
type: runtime
title: Execution Flow
description: Explains the control and dispatching mechanisms that drive the system's execution flow.
tags: [runtime, control, dispatch]
verified:
  - by: openwiki/0.7.3
    at: 2026-11-10T04:01:13.978Z
sources:
  - id: openwiki-source-cc40a5cf9f4dd4e6edd64fa3
    resource: repo://src/dispatch-request.mjs
generated: { by: "openwiki/0.7.3", at: "2026-11-10T04:01:13.978Z" }
---

# Execution Flow

The execution flow in the system is managed by the interaction between the `control` and `dispatch` modules. These modules handle the routing of requests, command processing, and job management.

## Control Module

The `control` module (`src/control.mjs`) is responsible for managing job commands and events. It provides functions to:
- Append events to job logs (`appendEvent`).
- Read waiting requests (`waitingRequests`).
- Normalize and validate job commands (`normalizeCommand`).
- Append commands to job inboxes (`appendCommand`).
- Tail and process commands from inboxes (`tailInbox`).

Key features of the `control` module include:
- **Job Command Processing**: Commands are validated and normalized before being appended to the job inbox.
- **Event Logging**: Events are logged with timestamps and can be acknowledged (`ack` events).
- **Remote Execution Support**: Commands can be executed on remote nodes if configured.

## Dispatch Module

The `dispatch` module (`src/dispatch.mjs`) handles the execution of agent runs. It provides functions to:
- Dispatch requests with receipt tracking (`dispatchWithReceipt`).
- Manage worktrees for isolated execution (`createWorktree`, `removeWorktree`).
- Classify failures (`classifyFailure`).
- Record run receipts (`recordRunReceipt`).

Key features of the `dispatch` module include:
- **Isolated Execution**: Requests can be executed in isolated worktrees to prevent side effects.
- **Usage Policy Enforcement**: The module enforces usage policies for billing and quotas.
- **Failure Classification**: Failures are classified to provide meaningful feedback.

## Interaction Between Modules

The `control` and `dispatch` modules interact as follows:
1. **Request Routing**: The `control` module routes incoming requests to the appropriate handlers.
2. **Command Processing**: The `dispatch` module processes the commands and executes the requests.
3. **Result Handling**: Results are recorded and receipts are generated for tracking.

### Mermaid Diagram

```mermaid
flowchart TD
    A[Incoming Request] --> B[Control Module]
    B --> C[Validate & Normalize Command]
    C --> D[Append to Job Inbox]
    D --> E[Dispatch Module]
    E --> F[Execute Request]
    F --> G[Record Result]
    G --> H[Generate Receipt]
    H --> I[Return Result]
```

## Key Functions

- **`appendCommand` (Control)**: Validates and appends a command to the job inbox.
- **`tailInbox` (Control)**: Tails the job inbox and processes commands.
- **`dispatchWithReceipt` (Dispatch)**: Dispatches a request and records the result.

This flow ensures that requests are processed efficiently, with proper isolation and tracking.
