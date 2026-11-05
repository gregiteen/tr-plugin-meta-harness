---
type: guide
title: Quickstart
description: A comprehensive guide to getting started with OpenWiki, covering core concepts and navigation.
tags: [getting-started, guide]
verified:
  - by: openwiki/0.7.3
    at: 2026-11-04T21:31:25.685Z
sources:
  - id: openwiki-source-23775c3de52f3ab95a13cb8b
    resource: repo://README.md
generated: { by: "openwiki/0.7.3", at: "2026-11-04T21:31:25.685Z" }
---
# Quickstart

Welcome to OpenWiki! This guide will help you navigate and understand the core components of our knowledge management system.

## Getting Started

OpenWiki provides a unified interface for accessing and managing knowledge across multiple domains. The system is built around a plugin architecture that supports nine different adapters, each with its own specialized functionality.

### Key Components

- **Command Fleet**: Manages all nine adapters through a unified runtime interface
- **Total Recall CLI**: Provides command-line tools for agent discovery and execution
- **Documentation Management**: Handles official documentation with automated refresh cycles

### Basic Usage

To begin using OpenWiki, familiarize yourself with the core CLI commands:

```sh
total-recall cli-agents catalog --json
```

This command lists all available agents in the system.

```sh
total-recall cli-agents run-command --stdin --json < request.json
```

Use this command to execute operations through the plugin system.

## Documentation Management

OpenWiki maintains official documentation through automated processes:

- Contents are hashed and bounded
- Automatic refresh every 24 hours
- Failed pages remain visible as failures

For maintenance:
```sh
setup --node <recorded-node>
```

Selects maintenance placement without creating additional schedulers.

## Security and Permissions

OpenWiki implements strict command-effect admission controls through four permissions:

1. Read
2. Write
3. Send
4. Destructive

These controls are enforced before any command dispatch, ensuring secure operation.
