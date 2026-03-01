# Permission UI Design — Hook + HTTP Callback

**Date:** 2026-03-01
**Status:** Approved

## Problem

Claude Code's stream-json mode doesn't emit permission request events in the output stream. When a session needs permission to run a tool (e.g., a Bash deploy command), the request is silently rejected or blocks indefinitely. The dashboard has no UI to display or respond to permission prompts.

## Solution

Use Claude Code's PermissionRequest hook mechanism as a bridge. A hook script intercepts permission requests, POSTs them to the dashboard server via HTTP, the server forwards them to the frontend via WebSocket, the frontend renders an interactive permission block, and the user's decision flows back through the same chain.

## Architecture

```
Claude CLI Session
    ↓ (PermissionRequest hook fires)
permission-handler.js (hook script)
    ↓ POST /api/permission {sessionId, toolName, toolInput, message}
Dashboard Server (server.js)
    ↓ WebSocket: {type: "permission_request", id, toolName, toolInput, message, requestId}
Dashboard Frontend (block-renderer.js + app.js)
    ↓ Renders permission block with Allow/Deny buttons
    ↓ User clicks
    ↓ WebSocket: {type: "permission_response", requestId, decision: "allow"|"deny"}
Dashboard Server
    ↓ Resolves pending HTTP response
permission-handler.js
    ↓ Outputs decision JSON on stdout
Claude CLI Session (continues or stops)
```

## Components

### 1. Hook Script (`.claude/hooks/permission-handler.js`)

- Reads JSON from stdin (PermissionRequest event)
- Extracts `tool_name`, `tool_input`, `message`, `session_id`
- POSTs to `http://localhost:3333/api/permission`
- Waits for HTTP response (up to 5 min timeout)
- Outputs hook response JSON on stdout:
  ```json
  {
    "hookSpecificOutput": {
      "hookEventName": "PermissionRequest",
      "decision": {
        "behavior": "allow"
      }
    }
  }
  ```

### 2. Server Endpoint (`server.js`)

- New `POST /api/permission` Express route with JSON body parsing
- `pendingPermissions` Map keyed by `requestId` storing `{res, sessionId, timer}`
- Generates unique `requestId` per permission request
- Matches `session_id` from hook to the correct WebSocket client/session
- Forwards as WebSocket event: `{type: "permission_request", id, toolName, toolInput, message, requestId}`
- New WebSocket message handler for `permission_response` — resolves pending HTTP response
- 5-minute timeout auto-denies and cleans up if user doesn't respond
- Cleanup on session close / WebSocket disconnect

### 3. Frontend — BlockRenderer (`block-renderer.js`)

- New event type in `handleEvent()`: `permission_request`
- New block type `permission` with:
  - Amber/yellow left border (distinct from error/assistant blocks)
  - "Permission Required" header with shield icon
  - Tool name + formatted details (command for Bash, file path for Read/Write/Edit)
  - Two buttons: Allow (green) and Deny (red)
- After decision: buttons replaced with outcome text ("Allowed" / "Denied"), block muted
- Stores `requestId` in block's dataset for response routing

### 4. Frontend — ClaudeDashboard (`app.js`)

- `handleMessage()` routes `permission_request` to `onPermissionRequest()`
- `onPermissionRequest()` finds the tile by session ID, calls `renderer.handleEvent()`
- New `sendPermissionResponse(requestId, decision)` method sends WebSocket message
- Tile status set to `needs-permission` during pending permission (amber badge)
- Status reverts to `running` after decision

### 5. Hook Configuration (`.claude/settings.local.json`)

Add to existing settings:
```json
{
  "hooks": {
    "PermissionRequest": [{
      "type": "command",
      "command": "node .claude/hooks/permission-handler.js"
    }]
  }
}
```

### 6. CSS (`style.css`)

- `.block-permission` styles: amber left border, distinct background
- `.permission-actions` button styles: green allow, red deny
- `.permission-resolved` muted state after decision
- `.tile-status-badge.needs-permission` amber badge
- `.status-needs-permission` tile border color

## Session Matching

The hook receives `session_id` in its stdin JSON. The server tracks `session.sessionId` (captured from the `init` event in the stream). The hook POSTs `session_id`, the server iterates sessions to find the matching one and forwards the WebSocket event to the correct client.

## Timeout Behavior

- Hook script: 5-minute HTTP request timeout
- Server: 5-minute timer per pending permission, auto-denies on expiry
- Frontend: no timeout (server handles it)

## Error Handling

- Hook can't reach server: outputs deny decision, logs error
- WebSocket disconnects during pending permission: server auto-denies all pending for that client
- Session exits during pending permission: server cleans up pending permissions for that session
