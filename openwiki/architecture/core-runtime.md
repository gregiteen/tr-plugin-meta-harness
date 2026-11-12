---
type: architecture
title: Core Runtime System
description: Provides the foundational runtime environment for executing tasks across different model providers and adapters
tags: [runtime, architecture, execution]
verified:
  - by: openwiki/0.7.3
    at: 2026-11-12T20:58:37.365Z
sources:
  - id: openwiki-source-3ce6cb399dbe6bef7e264466
    resource: repo://src/runtime.mjs
  - id: openwiki-source-4b1d60460418598f214ff70e
    resource: repo://src/threads.mjs
  - id: openwiki-source-9a308a03c9966b6f59a4ce82
    resource: repo://src/worker.mjs
generated: { by: "openwiki/0.7.3", at: "2026-11-05T08:30:17.822Z" }
---

The Core Runtime System serves as the foundation for executing tasks across different model providers and adapters. It manages the lifecycle of tasks, handles authentication and permissions, and provides a unified interface for interacting with various AI systems.

## Components

### Runtime Management
The runtime management system (`runtime.mjs`) handles:

- Validation of runtime operations
- Execution of maintenance commands  
- Environment management for different adapters

Key functions:
- `validateRuntimeOperation()` - Ensures operations follow security and operational constraints
- `manageRuntime()` - Executes validated runtime commands

```javascript
export function validateRuntimeOperation(agent, args = []) {
  if (typeof agent !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(agent)) throw new Error('Invalid agent adapter');
  // Additional validation checks...
}
```

### Thread Management
The thread management system (`threads.mjs`) handles:

- Thread state persistence
- Thread lifecycle operations
- Turn management within threads

Key components:
- `PluginStateStore` - Manages thread state storage
- Validation functions ensure thread data integrity

Example thread structure:
```javascript
{
  id: "thread-123",
  title: "Code Review", 
  status: "active",
  turns: [
    {role: "agent", content: "Hello", timestamp: "2024-01-01T00:00:00Z"}
  ]
}
```

### Worker System
The worker system (`worker.mjs`) manages:

- Adapter discovery and configuration
- Task dispatch  
- Process execution
- Authentication and credential management

Key features:
- Supports multiple adapters (Claude, Codex, Hermes, etc.)
- Handles authentication probes
- Manages process execution and timeouts

Example adapter configuration:
```javascript
{
  id: 'claude',
  name: 'Claude Code',
  binary: 'claude', 
  args: ['--output-format', 'json'],
  input: 'stdin'
}
```

The Core Runtime System provides a robust foundation for executing AI-powered tasks while maintaining security constraints and operational integrity across different model providers and adapters.
