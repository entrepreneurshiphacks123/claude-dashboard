# Permission UI Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add interactive permission approval/denial UI to the Claude Dashboard so headless sessions can request and receive tool permissions through the browser interface.

**Architecture:** A Node.js hook script intercepts PermissionRequest events from Claude Code sessions, POSTs them to the dashboard server via HTTP, the server forwards them to the frontend via WebSocket, the frontend renders an interactive permission block with Allow/Deny buttons, and the user's decision flows back through the chain.

**Tech Stack:** Node.js (hook script + Express endpoint), WebSocket (existing), vanilla JS (frontend)

---

### Task 1: Hook Script

**Files:**
- Create: `.claude/hooks/permission-handler.js`

**Step 1: Create the hook script**

```js
#!/usr/bin/env node
// Permission handler hook — bridges Claude Code PermissionRequest events
// to the dashboard server via HTTP for interactive user approval.

const http = require('http');

const DASHBOARD_PORT = process.env.DASHBOARD_PORT || 3333;
const TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes

function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => { data += chunk; });
    process.stdin.on('end', () => resolve(data));
  });
}

function postPermission(payload) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = http.request({
      hostname: '127.0.0.1',
      port: DASHBOARD_PORT,
      path: '/api/permission',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
      timeout: TIMEOUT_MS,
    }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch {
          reject(new Error('Invalid JSON response from dashboard'));
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Dashboard request timed out'));
    });
    req.write(body);
    req.end();
  });
}

async function main() {
  let input;
  try {
    const raw = await readStdin();
    input = JSON.parse(raw);
  } catch {
    // Can't parse input — deny by default
    console.log(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PermissionRequest',
        decision: { behavior: 'deny', message: 'Hook failed to parse input' },
      },
    }));
    return;
  }

  try {
    const result = await postPermission({
      session_id: input.session_id,
      tool_name: input.tool_name,
      tool_input: input.tool_input,
      message: input.message,
    });

    console.log(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PermissionRequest',
        decision: {
          behavior: result.behavior || 'deny',
          updatedInput: result.updatedInput || {},
        },
      },
    }));
  } catch (err) {
    // Dashboard unreachable or timed out — deny
    console.log(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PermissionRequest',
        decision: { behavior: 'deny', message: `Dashboard unreachable: ${err.message}` },
      },
    }));
  }
}

main();
```

**Step 2: Commit**

```bash
git add .claude/hooks/permission-handler.js
git commit -m "feat: add permission handler hook script"
```

---

### Task 2: Server Endpoint

**Files:**
- Modify: `server.js`

**Step 1: Add JSON body parsing and permission endpoint**

Add after `app.use(express.static(...))` (line 15):

```js
app.use(express.json());

// Pending permission requests: requestId → {res, sessionId, timer}
const pendingPermissions = new Map();
let permissionCounter = 0;

app.post('/api/permission', (req, res) => {
  const { session_id, tool_name, tool_input, message } = req.body;
  permissionCounter++;
  const requestId = `perm-${permissionCounter}`;

  // Find the WebSocket client that owns this session
  let targetWs = null;
  let targetSessionId = null;
  for (const [id, session] of sessions) {
    if (session.sessionId === session_id || id === session_id) {
      targetWs = session.ws;
      targetSessionId = id;
      break;
    }
  }

  if (!targetWs || targetWs.readyState !== 1) {
    return res.json({ behavior: 'deny', message: 'No active dashboard session found' });
  }

  // 5-minute timeout auto-deny
  const timer = setTimeout(() => {
    if (pendingPermissions.has(requestId)) {
      pendingPermissions.delete(requestId);
      res.json({ behavior: 'deny', message: 'Permission request timed out' });
    }
  }, 5 * 60 * 1000);

  pendingPermissions.set(requestId, { res, sessionId: targetSessionId, timer });

  // Forward to frontend
  try {
    targetWs.send(JSON.stringify({
      type: 'permission_request',
      id: targetSessionId,
      requestId,
      toolName: tool_name,
      toolInput: tool_input,
      message,
    }));
  } catch {
    clearTimeout(timer);
    pendingPermissions.delete(requestId);
    res.json({ behavior: 'deny', message: 'Failed to reach dashboard frontend' });
  }
});
```

**Step 2: Add permission_response WebSocket handler**

Inside the `ws.on('message', ...)` switch statement (after the `close` case around line 222), add:

```js
case 'permission_response': {
  const pending = pendingPermissions.get(msg.requestId);
  if (pending) {
    clearTimeout(pending.timer);
    pendingPermissions.delete(msg.requestId);
    pending.res.json({ behavior: msg.decision });
  }
  break;
}
```

**Step 3: Clean up pending permissions on disconnect**

Inside the `ws.on('close', ...)` handler (around line 226), add before the `for` loop:

```js
// Auto-deny any pending permissions for this client
for (const [requestId, pending] of pendingPermissions) {
  if ([...sessions.entries()].some(([, s]) => s.ws === ws && pending.sessionId === s.id)) {
    clearTimeout(pending.timer);
    pendingPermissions.delete(requestId);
    try { pending.res.json({ behavior: 'deny', message: 'Client disconnected' }); } catch {}
  }
}
```

**Step 4: Commit**

```bash
git add server.js
git commit -m "feat: add permission request HTTP endpoint and WebSocket relay"
```

---

### Task 3: Frontend — BlockRenderer Permission Block

**Files:**
- Modify: `public/block-renderer.js`

**Step 1: Add permission_request to handleEvent switch**

In `handleEvent()` method (around line 24), add a new case after `tool_use_summary`:

```js
case 'permission_request':
  this.handlePermissionRequest(event);
  break;
```

**Step 2: Add handlePermissionRequest method**

Add after the `handleResult()` method (around line 193):

```js
/* ── Permission request ──────────────── */

handlePermissionRequest(event) {
  const block = this.addBlock('permission', {
    requestId: event.requestId,
    toolName: event.toolName,
    toolInput: event.toolInput,
    message: event.message,
  });
  this.onStatusChange('needs-permission');
}
```

**Step 3: Add permission block rendering in renderBlock**

In the `renderBlock()` switch (around line 214), add a new case before `default`:

```js
case 'permission':
  this.renderPermissionBlock(el, data);
  break;
```

**Step 4: Add renderPermissionBlock method**

Add after `renderGrepBlock()` (around line 395):

```js
renderPermissionBlock(el, data) {
  // Format tool details for display
  let detail = '';
  if (data.toolName === 'Bash' && data.toolInput?.command) {
    detail = `<div class="permission-command">$ ${this.escapeHtml(data.toolInput.command)}</div>`;
  } else if (data.toolInput?.file_path) {
    detail = `<div class="permission-path">${this.escapeHtml(data.toolInput.file_path)}</div>`;
  }

  el.innerHTML = `
    <div class="block-header">
      <span class="block-label permission-label">&#x1F6E1; Permission Required</span>
      <span class="block-timestamp">${el.dataset.timestamp}</span>
    </div>
    <div class="permission-body">
      <div class="permission-tool">${this.escapeHtml(data.toolName)}</div>
      ${detail}
      ${data.message ? `<div class="permission-message">${this.escapeHtml(data.message)}</div>` : ''}
      <div class="permission-actions">
        <button class="permission-btn permission-allow">Allow</button>
        <button class="permission-btn permission-deny">Deny</button>
      </div>
    </div>
  `;

  el.dataset.requestId = data.requestId;

  const allowBtn = el.querySelector('.permission-allow');
  const denyBtn = el.querySelector('.permission-deny');

  allowBtn.addEventListener('click', () => {
    this.resolvePermission(el, data.requestId, 'allow');
  });

  denyBtn.addEventListener('click', () => {
    this.resolvePermission(el, data.requestId, 'deny');
  });
}

resolvePermission(el, requestId, decision) {
  // Update block UI to show resolved state
  const actions = el.querySelector('.permission-actions');
  const allowed = decision === 'allow';
  actions.innerHTML = `<span class="permission-resolved ${decision}">${allowed ? 'Allowed' : 'Denied'}</span>`;
  el.classList.add('permission-resolved-block');
  if (allowed) {
    el.classList.add('permission-allowed');
  } else {
    el.classList.add('permission-denied');
  }

  // Notify parent (app.js will send WebSocket message)
  this.onPermissionResponse(requestId, decision);
  this.onStatusChange('running');
}
```

**Step 5: Add onPermissionResponse callback to constructor**

In the `constructor()` (around line 6), add after `this.onToolResult`:

```js
this.onPermissionResponse = options.onPermissionResponse || (() => {});
```

**Step 6: Commit**

```bash
git add public/block-renderer.js
git commit -m "feat: add permission request block rendering with allow/deny buttons"
```

---

### Task 4: Frontend — App.js Integration

**Files:**
- Modify: `public/app.js`

**Step 1: Add permission_request to handleMessage**

In `handleMessage()` switch (around line 84), add a new case after `transcript`:

```js
case 'permission_request':
  this.onPermissionRequest(msg);
  break;
```

**Step 2: Add onPermissionRequest method**

Add after the `onError()` method (around line 455):

```js
onPermissionRequest(msg) {
  const tile = this.findTileBySession(msg.id);
  if (!tile) return;

  // Route as an event to the block renderer
  tile.renderer.handleEvent({
    type: 'permission_request',
    requestId: msg.requestId,
    toolName: msg.toolName,
    toolInput: msg.toolInput,
    message: msg.message,
  });
}
```

**Step 3: Wire onPermissionResponse callback in createTile**

In `createTile()`, where the `BlockRenderer` is instantiated (around line 145), add after `onToolResult`:

```js
onPermissionResponse: (requestId, decision) => {
  if (this.ws.readyState === WebSocket.OPEN) {
    this.ws.send(JSON.stringify({
      type: 'permission_response',
      requestId,
      decision,
    }));
  }
},
```

**Step 4: Add needs-permission to status labels**

In `setTileStatus()`, add to the labels object (around line 483):

```js
'needs-permission': 'permission',
```

**Step 5: Commit**

```bash
git add public/app.js
git commit -m "feat: wire permission request/response through dashboard WebSocket"
```

---

### Task 5: CSS Styles

**Files:**
- Modify: `public/style.css`

**Step 1: Add permission block styles**

Add before the `/* ── Empty state */` section (around line 1439):

```css
/* ── Permission block ────────────────── */

.block-permission {
  background: rgba(210, 153, 34, 0.06);
  border-color: rgba(210, 153, 34, 0.3);
  border-left: 3px solid var(--yellow);
  animation: permission-pulse 2s ease-in-out infinite;
}

.block-permission.permission-resolved-block {
  animation: none;
  opacity: 0.6;
}

.block-permission.permission-allowed {
  border-left-color: var(--green);
  background: rgba(63, 185, 80, 0.04);
}

.block-permission.permission-denied {
  border-left-color: var(--red);
  background: rgba(248, 81, 73, 0.04);
}

@keyframes permission-pulse {
  0%, 100% { box-shadow: 0 0 0 0 rgba(210, 153, 34, 0); }
  50% { box-shadow: 0 0 12px rgba(210, 153, 34, 0.15); }
}

.permission-label {
  color: var(--yellow) !important;
}

.permission-body {
  padding: 4px 0;
}

.permission-tool {
  font-size: 12px;
  font-weight: 700;
  color: var(--text);
  margin-bottom: 4px;
}

.permission-command {
  font-family: 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace;
  font-size: 13px;
  background: var(--code-bg);
  padding: 6px 10px;
  border-radius: 4px;
  color: var(--yellow);
  margin-bottom: 6px;
  white-space: pre-wrap;
  word-wrap: break-word;
}

.permission-path {
  font-family: 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace;
  font-size: 12px;
  color: var(--blue);
  margin-bottom: 6px;
}

.permission-message {
  font-size: 12px;
  color: var(--text-dim);
  margin-bottom: 8px;
}

.permission-actions {
  display: flex;
  gap: 8px;
}

.permission-btn {
  padding: 5px 16px;
  border-radius: 5px;
  font-family: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  transition: all 0.15s;
  border: 1px solid;
}

.permission-allow {
  background: rgba(63, 185, 80, 0.15);
  border-color: rgba(63, 185, 80, 0.4);
  color: var(--green);
}

.permission-allow:hover {
  background: rgba(63, 185, 80, 0.3);
  border-color: var(--green);
}

.permission-deny {
  background: rgba(248, 81, 73, 0.1);
  border-color: rgba(248, 81, 73, 0.3);
  color: var(--red);
}

.permission-deny:hover {
  background: rgba(248, 81, 73, 0.25);
  border-color: var(--red);
}

.permission-resolved {
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  padding: 4px 12px;
  border-radius: 4px;
}

.permission-resolved.allow {
  color: var(--green);
  background: rgba(63, 185, 80, 0.1);
}

.permission-resolved.deny {
  color: var(--red);
  background: rgba(248, 81, 73, 0.1);
}
```

**Step 2: Add needs-permission tile status styles**

Add after the `.tile.status-exited` rule (around line 605):

```css
.tile.status-needs-permission {
  border-color: var(--yellow);
}

.tile.status-needs-permission:not(.active) {
  animation: pulse-yellow 2s ease-in-out infinite;
}

@keyframes pulse-yellow {
  0%, 100% { box-shadow: 0 0 0 1px var(--yellow), 0 0 24px rgba(210, 153, 34, 0.2); }
  50% { box-shadow: 0 0 0 1px var(--yellow), 0 0 48px rgba(210, 153, 34, 0.4); }
}

.tile-status-badge.needs-permission {
  background: rgba(210, 153, 34, 0.15);
  color: var(--yellow);
}

.agent-indicator.needs-permission {
  color: var(--yellow);
  background: rgba(210, 153, 34, 0.1);
}

.agent-indicator.needs-permission .indicator-progress {
  animation: progress-pulse 0.8s ease-in-out infinite;
  background: var(--yellow);
  width: 100%;
}
```

**Step 3: Add needs-permission to status-* class removal list**

In `app.js` `setTileStatus()`, the `classList.remove()` call needs `'status-needs-permission'` added to its list.

**Step 4: Commit**

```bash
git add public/style.css public/app.js
git commit -m "feat: add permission block and needs-permission status CSS"
```

---

### Task 6: Hook Configuration

**Files:**
- Modify: `.claude/settings.local.json`

**Step 1: Add PermissionRequest hook to settings**

Update the settings file to include the hooks configuration alongside existing permissions:

```json
{
  "permissions": {
    "allow": [
      "Bash(node:*)",
      "mcp__plugin_playwright_playwright__browser_take_screenshot",
      "mcp__plugin_playwright_playwright__browser_close",
      "Bash(pkill:*)",
      "mcp__plugin_playwright_playwright__browser_navigate",
      "mcp__plugin_playwright_playwright__browser_console_messages",
      "Bash(gh pr:*)"
    ]
  },
  "hooks": {
    "PermissionRequest": [
      {
        "type": "command",
        "command": "node .claude/hooks/permission-handler.js",
        "timeout": 310000
      }
    ]
  }
}
```

Note: Hook timeout is 310s (slightly longer than the 300s HTTP timeout in the hook script, so the hook responds before Claude Code kills it).

**Step 2: Commit**

```bash
git add .claude/settings.local.json
git commit -m "feat: configure PermissionRequest hook in settings"
```

---

### Task 7: Manual Test

**Step 1: Start the dashboard**

```bash
cd /Users/steveellis/Documents/claude-dashboard
node server.js
```

**Step 2: Open in browser**

Navigate to `http://localhost:3333`, create a session.

**Step 3: Trigger a permission request**

In the session, ask Claude to run a command that isn't in the allow list (e.g., `ls /tmp` or any command not matching `node:*`, `pkill:*`, or `gh pr:*`).

**Step 4: Verify**

- Permission block appears in the tile with amber border
- Tile status badge shows "permission" in yellow
- Tile border pulses yellow
- Allow button sends approval and Claude continues
- Deny button sends rejection and Claude reports the denial
- Block fades to resolved state after decision

**Step 5: Final commit**

```bash
git add -A
git commit -m "feat: complete permission UI system"
```
