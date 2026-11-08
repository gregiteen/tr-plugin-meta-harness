---
name: Metaharness
description: A clear handoff from Total Recall's brain selection to the operator's chosen Chat harness.
colors:
  canvas: '#0c1427'
  surface: '#1e293b'
  text: '#f1f5f9'
  muted: '#94a3b8'
  signal: '#38bdf8'
  primary: '#3b82f6'
  line: '#334155'
  success: '#10b981'
  warning: '#f59e0b'
  danger: '#ef4444'
typography:
  title:
    fontFamily: system-ui, sans-serif
    fontSize: 18px
    fontWeight: 650
    lineHeight: 1.2
  body:
    fontFamily: system-ui, sans-serif
    fontSize: 14px
    lineHeight: 1.5
  label:
    fontFamily: ui-monospace, monospace
    fontSize: 11px
    fontWeight: 600
    letterSpacing: 0.08em
rounded:
  frame: 8px
spacing:
  inset: 16px
  row: 12px
components:
  chat-handoff:
    backgroundColor: '{colors.canvas}'
    textColor: '{colors.text}'
    typography: '{typography.body}'
    rounded: '{rounded.frame}'
    padding: '{spacing.inset}'
---

## Overview

Metaharness works like a dispatch board. Readers should understand the selected
harness, the brain scope and the next action from a quick scan.

## Colors

Use the deep navy {colors.canvas} under pale {colors.text}. Reserve blue
{colors.signal} for the route between the brain selection and its destination.
Use status colors for verified outcomes from the host.

## Typography

Use the quiet, compact {typography.label} for handoff stages. Use
{typography.title} for the section heading and {typography.body} for instructions.

## Layout

Give the heading and route a full-width row at narrow drawer sizes. Stack route
stages when their labels would wrap. In a wider drawer, use one route line.

## Components

The Chat handoff chunk explains the route. The dashboard supplies the current
selection and the launch controls. When the destination accepts a draft, the
operator sees that draft in the destination composer before sending it.

## Motion

Keep the handoff marker static. Use the dashboard's normal focus and hover states
for actions.

## Do's and Don'ts

Show the route in reading order. Keep operational state sourced from Metaharness.
Avoid decorative status lights, modeled activity counts and remote fonts.
