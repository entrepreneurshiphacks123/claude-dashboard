# Claude Dashboard v2 — Rendered View Design

**Date:** 2026-02-27
**Status:** Approved

## Overview

Replace the raw xterm.js terminal with a structured, rendered block view. Each Claude Code session displays as a scrollable feed of typed blocks (messages, code, diffs, tool results) with copy buttons, syntax highlighting, and collapsible sections. Chat input bar at the bottom of each tile.

## Architecture

### Backend (server.js)

Replace `node-pty` with `child_process.spawn`. Each session runs one long-lived `claude` process:

```bash
claude -p \
  --input-format stream-json \
  --output-format stream-json \
  --include-partial-messages \
  --verbose
```

- **stdin**: NDJSON user messages (`{"type":"user","message":{"role":"user","content":"..."},"session_id":"...","parent_tool_use_id":null}`)
- **stdout**: NDJSON events (system init, assistant messages, tool calls, tool results, progress, result)
- **Permission handling**: Use `--permission-prompt-tool` with a custom MCP tool built into the server. When Claude needs tool approval, the MCP tool forwards the request to the frontend via WebSocket. Frontend shows approve/deny buttons. Response goes back through the MCP tool.

### Frontend (app.js, index.html, style.css)

Replace xterm.js with a custom block renderer:
- Scrollable container of typed blocks
- Chat input bar at bottom
- Files-touched strip below header
- Block-level copy buttons
- Search overlay

### What stays the same

- Express + WebSocket server pattern
- Electron shell with native menu
- Multi-tile grid with drag/resize/reorder
- Status indicators (running/needs-input/idle/exited)
- Footer indicators, keyboard shortcuts
- Voice input (mic)
- Settings modal (mic config)
- Layout persistence (localStorage)
- Dark mode

---

## Block Types

### User Message
Your prompt. Distinct background color, left-aligned.
```
╭─ You ─────────────────────────────────╮
│ Fix the broken import in src/app.js   │
╰───────────────────────────────────────╯
```

### Assistant Text
Claude's response, streamed token-by-token. Markdown rendered (bold, lists, inline code, links).
```
╭─ Claude ──────────────────────────────╮
│ I'll read the file and fix the import │
│ statement. Let me check what's there. │
╰───────────────────────────────────────╯
```

### Code Block
Syntax highlighted (highlight.js), language badge, line numbers, copy button.
```
╭─ javascript ──────────────────[📋]────╮
│  1 │ import React from 'react';       │
│  2 │ import { useState } from 'react';│
│  3 │                                  │
│  4 │ export default function App() {  │
│  5 │   const [count, setCount] = ...  │
╰───────────────────────────────────────╯
```

### File Read
Collapsed by default. Shows path + line count. Expand for full content with syntax highlighting.
```
╭─ Read: src/utils/auth.js (142 lines) ─[📋][▼]─╮
│  1 │ import jwt from 'jsonwebtoken';            │
│  2 │ import { config } from '../config';        │
│     ▼ 139 more lines                            │
╰─────────────────────────────────────────────────╯
```

### File Edit (Diff)
Always expanded. Unified diff with red/green highlighting. Copy button copies new version.
```
╭─ Edit: src/utils/auth.js ──────────────[📋]────╮
│  12 │   const db = require('./db');              │
│  13 │ - const secret = 'hardcoded-secret';       │
│  13 │ + const secret = process.env.JWT_SECRET;   │
│  14 │   const expiry = '24h';                    │
╰─────────────────────────────────────────────────╯
```

### Bash Command
Shows command, collapsed output if > 10 lines. Two copy targets: command or output.
```
╭─ Bash ─────────────────────────────────[📋]────╮
│ $ npm test                                      │
├─────────────────────────────────────────────────┤
│ PASS src/auth.test.js                           │
│ PASS src/db.test.js                             │
│ Tests: 12 passed, 12 total                      │
╰─────────────────────────────────────────────────╯
```

### Grep/Search Results
Collapsed by default. Shows file count.
```
╭─ Grep: "JWT_SECRET" (4 files) ────────[📋][▼]──╮
│ src/auth.js:13      const secret = ...           │
│ src/config.js:5     JWT_SECRET: process.env...   │
│   ▼ 2 more files                                 │
╰─────────────────────────────────────────────────╯
```

### Permission Request
Inline approval when Claude needs permission. Replaces/overlays input bar.
```
╭─ Permission Required ──────────────────────────╮
│ Claude wants to run:                           │
│ ┌────────────────────────────────────────────┐ │
│ │ rm -rf node_modules && npm install         │ │
│ └────────────────────────────────────────────┘ │
│                                                │
│      [✓ Allow]    [✗ Deny]    [✓ Always]      │
╰────────────────────────────────────────────────╯
```

### Progress/Status
Subtle inline indicators, not full blocks.
```
  ⟳ Reading files...  (2.3s)
```

---

## Input Bar

Fixed at bottom of each tile:
- Auto-expanding textarea (1-5 lines)
- Enter sends, Shift+Enter for newline
- Up arrow recalls last message
- Disabled with "Claude is working..." while running
- Re-enabled when Claude finishes or hits permission prompt

---

## Files Touched Strip

Horizontal strip below tile header:
```
╭─ [1] Session 1 ──── RUNNING ──── ✕ ─╮
│ src/app.js  src/auth.js  package.json │
├──────────────────────────────────────┤
```
- Each file is a color-coded pill: green=created, blue=edited, gray=read
- Click pill → scroll to most recent edit block for that file
- Updates real-time as Claude touches files

---

## Smart Auto-Scroll

- Auto-scroll to bottom while Claude streams output
- Stop auto-scroll when user scrolls up manually
- Floating "↓ Jump to latest" pill appears
- Click pill or send new message to re-enable

---

## Copy System

Every copyable block gets a `[📋]` button in its header:
- **Code blocks**: Copy raw code (no line numbers)
- **Diffs**: Copy new version (post-edit content)
- **File reads**: Copy full file content
- **Bash**: Two targets — command or output
- **Assistant text**: Copy full text response
- **Full session export**: Toolbar button exports entire conversation as markdown

Visual: Click → "✓ Copied" flash → revert. Clipboard API.

---

## Block Search

`Cmd+F` within a tile opens search bar at top:
- Searches across all block content
- Yellow highlight on matches
- Up/down arrows to navigate
- "3 of 12 matches" counter
- Esc to close

---

## Visual Design

### Colors (Dark Mode)

| Element | Color |
|---------|-------|
| Background | `#0a0a12` |
| Block surface | `#12141f` |
| Block border | `#1e2030` |
| User message bg | `#1a1d2e` |
| Assistant text | `#e0e6f0` |
| Code bg | `#0d0f1a` |
| Diff added bg | `#1a3a2a` |
| Diff added text | `#3fb950` |
| Diff removed bg | `#3a1a1a` |
| Diff removed text | `#f85149` |
| Copy button | `#484f58` → `#58a6ff` hover |
| Tool header | `#8b949e` |
| Timestamps | `#3a3f4b` |
| Active tile border | `#58a6ff` glow |
| Needs-input tile | `#f85149` pulse |

### Typography

| Element | Size | Weight | Family |
|---------|------|--------|--------|
| Assistant text | 14px / 1.5 | 400 | System sans-serif |
| Code blocks | 13px / 1.4 | 400 | SF Mono, JetBrains Mono |
| Tool headers | 11px / 1 | 700 | System sans-serif, uppercase |
| Timestamps | 10px / 1 | 400 | System sans-serif |
| User message | 14px / 1.5 | 500 | System sans-serif |

### Spacing

- 16px between blocks
- 12px padding inside blocks
- 8px padding for code content
- 6px border-radius on blocks

---

## Permission Handling

Use `--permission-prompt-tool` with a custom MCP server:

1. Server creates a simple MCP tool called `dashboard_approve`
2. Pass `--permission-prompt-tool dashboard_approve` when spawning `claude`
3. When Claude needs approval, it calls this MCP tool
4. MCP tool sends a WebSocket message to frontend: `{type: "permission_request", tool: "Bash", input: "rm -rf..."}`
5. Frontend shows approve/deny buttons
6. User clicks → response sent back via WebSocket → MCP tool returns result to Claude
7. "Always" option adds tool to a per-session allow list

---

## JSON Event → Block Mapping

| JSON Event Type | Block Rendered |
|-----------------|----------------|
| `system` (init) | Hidden (store metadata) |
| `stream_event` (content_block_delta, text) | Append to current Assistant Text block |
| `stream_event` (content_block_start, tool_use) | Start new Tool Use block |
| `assistant` (complete) | Finalize Assistant Text block |
| `user` | User Message block |
| `tool_progress` | Progress indicator |
| `tool_use_summary` | Update tool block header |
| `system` (status) | Progress indicator |
| `result` | Session end indicator |

Tool use content blocks in assistant messages contain `name` and `input`:
- `name: "Read"` → File Read block
- `name: "Edit"` → File Edit (Diff) block
- `name: "Bash"` → Bash Command block
- `name: "Grep"` → Grep Results block
- `name: "Write"` → File Write block (similar to Edit)
- `name: "Glob"` → File Search block
- Other tools → Generic Tool Result block

---

## Out of Scope (Future)

- Syntax highlighting language auto-detection (use highlight.js auto mode for now)
- Collaborative sessions (multi-user)
- Session persistence beyond localStorage
- Custom themes/color schemes
- Block pinning/bookmarking
