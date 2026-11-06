---
type: architecture-component  
title: Gate Adapters
description: Adapters that mediate interactions between the system and external services through standardized hooks and gates
tags: [adapters, hooks, gates, security]
verified:
  - by: openwiki/0.7.3
    at: 2026-11-05T08:30:17.822Z
---

# Gate Adapters

Gate Adapters are integration components that standardize communication between OpenWiki and external services through controlled entry points called 'gates'. They enforce security policies and validate requests before execution.

## Key Responsibilities

- **Access Control**: Validate and enforce permissions for actions
- **Hook Management**: Handle lifecycle events through standardized hooks 
- **Policy Enforcement**: Apply consistent security and validation rules
- **Failure Handling**: Manage denied requests gracefully

## Implementation Details

Gate adapters follow a consistent pattern:
1. Parse incoming requests into a normalized format
2. Apply policies through decision gates  
3. Emit standardized responses
4. Provide installation and verification utilities

### Supported Adapters

#### AGY Adapter
- Identifier: `agy`
- Level: `enforced`
- Handles: PreToolUse hooks
- Source: [Antigravity CLI](https://antigravity.google/docs/hooks?tab=cli)
- Key Features:
  - Blocks denied actions with exit code 2
  - Scans readable paths using regex patterns
  - Enforces tool-specific limits

#### Claude Adapter  
- Identifier: `claude`  
- Level: `enforced`
- Handles: PreToolUse and UserPromptSubmit hooks  
- Source: [Claude Code Docs](https://docs.anthropic.com/en/docs/agents-and-tools/claude-code/overview)
- Key Features:
  - Implements ENFORCE-R1 for UserPromptSubmit
  - Uses permissionDecision JSON format
  - Manages hook configuration in settings.json

## Core Methods

All gate adapters implement these methods:

### parse(input)
Normalizes adapter-specific input into:
- Event type
- Tool category
- Operation details
- Context information

### emit(decision, event)  
Generates adapter-specific output based on the gate decision. Formats include:
- JSON responses
- Exit codes
- Hook-specific output structures

### run({ stdin, decideWith })
Main execution pipeline:
1. Parses input
2. Requests gate decision
3. Emits formatted output

## Installation and Verification

Gate adapters provide utilities for:
- Setting up hooks in target systems
- Removing existing integrations 
- Verifying proper installation
- Testing enforcement behavior

Example installation:
```javascript
agyAdapter.install({ home: '/user/home', dryRun: true });
```

## Security Controls

Gate adapters enforce four core permissions:

1. **Read**: Access to read operations
2. **Write**: Access to modification operations  
3. **Send**: Access to network operations
4. **Destructive**: Access to delete/remove operations

These controls are applied before any command dispatch.
