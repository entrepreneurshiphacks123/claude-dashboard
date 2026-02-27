# Rendered View Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Replace xterm.js raw terminal with a structured HTML block renderer that parses Claude Code's JSON streaming output into readable, copyable blocks.

**Architecture:** Backend replaces node-pty with `child_process.spawn` running `claude -p --input-format stream-json --output-format stream-json`. Frontend replaces xterm.js with a custom block renderer that maps JSON events to typed HTML blocks (code, diffs, tool results) with copy buttons, collapsible sections, and a chat input bar.

**Tech Stack:** Vanilla JS, CSS, child_process, WebSocket, highlight.js (CDN), marked.js (CDN)

**Design doc:** `docs/plans/2026-02-27-rendered-view-design.md` — read this first for full visual specs and color values.

---

## Task 1: Verify JSON Streaming (Spike)

**Files:**
- Create: `test-stream.sh` (temporary, delete after)

**Step 1: Test single-prompt JSON output**

```bash
echo '{"type":"user","message":{"role":"user","content":"Say hello in one sentence"},"session_id":"test","parent_tool_use_id":null}' | \
  claude -p --input-format stream-json --output-format stream-json --verbose 2>/dev/null | head -20
```

Run this from the project root. Inspect the NDJSON output. Verify you see events with types: `system` (init), `stream_event` (content deltas), `assistant` (complete message), `result` (final).

**Step 2: Record the event schema**

Save 2-3 lines of actual output to `docs/plans/stream-json-sample.jsonl` for reference during implementation. Note the exact field names in each event type — the design doc has the expected schema but real output may differ slightly.

**Step 3: Test multi-turn input**

```bash
# In one terminal, start a persistent process:
claude -p --input-format stream-json --output-format stream-json --verbose

# Paste this line to stdin:
{"type":"user","message":{"role":"user","content":"What is 2+2?"},"session_id":"test","parent_tool_use_id":null}

# Wait for response, then paste another:
{"type":"user","message":{"role":"user","content":"Now multiply that by 3"},"session_id":"test","parent_tool_use_id":null}
```

Verify: Second response references the first (proves conversation memory works).

**Step 4: Clean up**

Delete `test-stream.sh` if created. Keep `docs/plans/stream-json-sample.jsonl`.

**Step 5: Commit**

```bash
git add docs/plans/stream-json-sample.jsonl
git commit -m "docs: capture stream-json sample output for implementation reference"
```

---

## Task 2: Backend — Replace node-pty with child_process

**Files:**
- Modify: `server.js` (full rewrite of session management)
- Modify: `package.json` (remove node-pty dependency)

**Step 1: Rewrite server.js session spawning**

Replace the `node-pty` import and session creation with `child_process.spawn`. The key changes:

```js
// Remove: const pty = require('node-pty');
// Add:
const { spawn } = require('child_process');

// In the 'create' message handler, replace pty.spawn() with:
const child = spawn(claudePath, [
  '-p',
  '--input-format', 'stream-json',
  '--output-format', 'stream-json',
  '--include-partial-messages',
  '--verbose',
], {
  cwd,
  env: {
    ...process.env,
    PATH: `${os.homedir()}/.local/bin:${process.env.PATH}`,
  },
  stdio: ['pipe', 'pipe', 'pipe'],
});
```

**Step 2: Replace session data model**

The session object changes from `{ shell, ws, id }` to:

```js
const session = {
  child,      // child_process instance
  ws,         // WebSocket connection
  id,         // session ID
  buffer: '', // NDJSON line buffer for stdout
  sessionId: null, // Claude's session_id from init event
};
```

**Step 3: Replace shell.onData with stdout line parsing**

```js
child.stdout.on('data', (chunk) => {
  session.buffer += chunk.toString();
  // Split on newlines — each line is one JSON event
  const lines = session.buffer.split('\n');
  session.buffer = lines.pop(); // Keep incomplete last line in buffer

  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const event = JSON.parse(line);

      // Capture session_id from init event
      if (event.type === 'system' && event.subtype === 'init') {
        session.sessionId = event.session_id;
      }

      // Forward structured event to frontend
      ws.send(JSON.stringify({
        type: 'event',
        id,
        event,
      }));
    } catch (e) {
      // Non-JSON line (stderr leak or debug output) — ignore
    }
  }
});

child.stderr.on('data', (chunk) => {
  // Forward stderr as a separate message type for debugging
  try {
    ws.send(JSON.stringify({
      type: 'stderr',
      id,
      data: chunk.toString(),
    }));
  } catch (e) {}
});
```

**Step 4: Replace shell.onExit**

```js
child.on('exit', (code) => {
  try {
    ws.send(JSON.stringify({ type: 'exit', id, exitCode: code }));
  } catch (e) {}
  sessions.delete(id);
});
```

**Step 5: Replace 'input' handler with JSON message writing**

The frontend now sends structured user messages instead of raw keystrokes:

```js
case 'input': {
  const session = sessions.get(msg.id);
  if (session) {
    // Write NDJSON user message to stdin
    const userMsg = JSON.stringify({
      type: 'user',
      message: { role: 'user', content: msg.text },
      session_id: session.sessionId || 'default',
      parent_tool_use_id: null,
    });
    session.child.stdin.write(userMsg + '\n');
  }
  break;
}
```

**Step 6: Remove 'resize' handler**

No longer needed — we're not running a pseudo-terminal. Delete the `case 'resize'` block entirely.

**Step 7: Update 'close' handler**

```js
case 'close': {
  const session = sessions.get(msg.id);
  if (session) {
    session.child.kill('SIGTERM');
    // Give it 2s to exit gracefully, then force kill
    setTimeout(() => {
      try { session.child.kill('SIGKILL'); } catch (_) {}
    }, 2000);
    sessions.delete(msg.id);
  }
  break;
}
```

**Step 8: Update cleanup on WebSocket disconnect**

Replace `session.shell.kill()` with `session.child.kill('SIGTERM')`.

**Step 9: Remove node-pty from package.json**

```bash
npm uninstall node-pty
```

Also remove the `postinstall` script from package.json (it was for node-pty's spawn-helper).

**Step 10: Verify backend compiles and starts**

```bash
node server.js
```

Expected: Server starts on port 3333 without errors. It won't render anything useful in the browser yet (frontend still expects xterm.js), but the WebSocket server should accept connections.

**Step 11: Commit**

```bash
git add server.js package.json package-lock.json
git commit -m "feat: replace node-pty with child_process JSON streaming backend"
```

---

## Task 3: Frontend — HTML Structure

**Files:**
- Modify: `public/index.html`

**Step 1: Replace xterm.js CDN with highlight.js + marked.js**

Remove these lines:
```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/xterm@5.3.0/css/xterm.css">
...
<script src="https://cdn.jsdelivr.net/npm/xterm@5.3.0/lib/xterm.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/xterm-addon-fit@0.8.0/lib/xterm-addon-fit.min.js"></script>
```

Add these before `</head>`:
```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/highlightjs/cdn-release@11.9.0/build/styles/github-dark.min.css">
<script src="https://cdn.jsdelivr.net/gh/highlightjs/cdn-release@11.9.0/build/highlight.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/marked@12.0.0/marked.min.js"></script>
```

**Step 2: Add block-renderer.js script**

Before the closing `</body>`, after `app.js`:
```html
<script src="block-renderer.js"></script>
<script src="app.js"></script>
```

Note: block-renderer.js loads BEFORE app.js since app.js depends on it.

**Step 3: Commit**

```bash
git add public/index.html
git commit -m "feat: swap xterm.js CDN for highlight.js and marked.js"
```

---

## Task 4: Frontend — Block Renderer Class

**Files:**
- Create: `public/block-renderer.js`

**Step 1: Create the BlockRenderer class**

This is the core rendering engine. It receives JSON events and appends HTML blocks to a container.

```js
/* ──────────────────────────────────────────
   Block Renderer — Renders JSON stream events as HTML blocks
   ────────────────────────────────────────── */

class BlockRenderer {
  constructor(container, options = {}) {
    this.container = container;
    this.blocks = [];
    this.currentAssistantBlock = null;
    this.currentToolUse = null; // tracks tool_use being built from stream events
    this.filesTouched = new Map(); // path → {action, blockId}
    this.onStatusChange = options.onStatusChange || (() => {});
    this.onFilesTouchedChange = options.onFilesTouchedChange || (() => {});
    this.autoScroll = true;
    this.messageHistory = [];
    this.streamBuffer = ''; // accumulates streamed text deltas
  }

  /* ── Event dispatcher ─────────────────── */

  handleEvent(event) {
    switch (event.type) {
      case 'system':
        this.handleSystem(event);
        break;
      case 'stream_event':
        this.handleStreamEvent(event);
        break;
      case 'assistant':
        this.handleAssistant(event);
        break;
      case 'user':
        this.handleUser(event);
        break;
      case 'tool_progress':
        this.handleToolProgress(event);
        break;
      case 'tool_use_summary':
        this.handleToolUseSummary(event);
        break;
      case 'result':
        this.handleResult(event);
        break;
    }
  }

  /* ── System events ───────────────────── */

  handleSystem(event) {
    if (event.subtype === 'init') {
      // Store session metadata, don't render a block
      this.sessionId = event.session_id;
      this.model = event.model;
      this.onStatusChange('running');
    }
  }

  /* ── Stream events (partial messages) ── */

  handleStreamEvent(event) {
    const raw = event.event;
    if (!raw) return;

    switch (raw.type) {
      case 'content_block_start': {
        const block = raw.content_block;
        if (block.type === 'text') {
          // Start a new assistant text block
          this.currentAssistantBlock = this.addBlock('assistant', { text: '' });
          this.streamBuffer = '';
          this.onStatusChange('running');
        } else if (block.type === 'tool_use') {
          // Start tracking a tool use
          this.currentToolUse = {
            id: block.id,
            name: block.name,
            inputJson: '',
          };
        }
        break;
      }

      case 'content_block_delta': {
        const delta = raw.delta;
        if (delta.type === 'text_delta' && this.currentAssistantBlock) {
          // Append text to current assistant block
          this.streamBuffer += delta.text;
          this.updateAssistantBlock(this.currentAssistantBlock, this.streamBuffer);
        } else if (delta.type === 'input_json_delta' && this.currentToolUse) {
          this.currentToolUse.inputJson += delta.partial_json;
        }
        break;
      }

      case 'content_block_stop': {
        if (this.currentToolUse) {
          // Tool use is complete — render it
          let input = {};
          try { input = JSON.parse(this.currentToolUse.inputJson); } catch (_) {}
          this.renderToolUse(this.currentToolUse.name, this.currentToolUse.id, input);
          this.currentToolUse = null;
        }
        if (this.currentAssistantBlock) {
          // Finalize: render markdown
          this.finalizeAssistantBlock(this.currentAssistantBlock, this.streamBuffer);
          this.currentAssistantBlock = null;
          this.streamBuffer = '';
        }
        break;
      }

      case 'message_delta': {
        // Message-level updates (stop_reason, usage)
        if (raw.delta?.stop_reason === 'end_turn') {
          this.onStatusChange('needs-input');
        }
        break;
      }
    }
  }

  /* ── Complete assistant message ────────── */

  handleAssistant(event) {
    // Complete assistant message — content blocks are already rendered
    // via stream events. This is a confirmation/finalization event.
    // Parse any tool results that may be embedded
    const msg = event.message;
    if (!msg || !msg.content) return;

    for (const block of msg.content) {
      if (block.type === 'tool_result') {
        this.renderToolResult(block);
      }
    }
  }

  /* ── User message ─────────────────────── */

  handleUser(event) {
    if (event.isSynthetic) return; // Skip synthetic messages

    const msg = event.message;
    let text = '';
    if (typeof msg.content === 'string') {
      text = msg.content;
    } else if (Array.isArray(msg.content)) {
      text = msg.content
        .filter(b => b.type === 'text')
        .map(b => b.text)
        .join('\n');
    }

    if (text && event.tool_use_result === undefined) {
      this.addBlock('user', { text });
    } else if (event.tool_use_result !== undefined) {
      // This is a tool result message
      this.renderToolResultFromUser(event);
    }
  }

  /* ── Tool progress ────────────────────── */

  handleToolProgress(event) {
    this.updateProgress(event.tool_name, event.elapsed_time_seconds);
  }

  handleToolUseSummary(event) {
    // Update summary on existing tool block if present
  }

  /* ── Result ───────────────────────────── */

  handleResult(event) {
    if (event.subtype === 'success') {
      this.onStatusChange('idle');
    } else {
      this.onStatusChange('exited');
      this.addBlock('error', { text: event.errors?.join('\n') || 'Session ended with error' });
    }
  }

  /* ── Block creation ───────────────────── */

  addBlock(type, data) {
    const blockId = `block-${this.blocks.length}`;
    const el = document.createElement('div');
    el.className = `block block-${type}`;
    el.id = blockId;
    el.dataset.timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    this.blocks.push({ id: blockId, type, data, el });
    this.container.appendChild(el);

    this.renderBlock(el, type, data);
    this.scrollToBottom();

    return { id: blockId, el, data };
  }

  renderBlock(el, type, data) {
    switch (type) {
      case 'user':
        el.innerHTML = `
          <div class="block-header">
            <span class="block-label">You</span>
            <span class="block-timestamp">${el.dataset.timestamp}</span>
          </div>
          <div class="block-content">${this.escapeHtml(data.text)}</div>
        `;
        break;

      case 'assistant':
        el.innerHTML = `
          <div class="block-header">
            <span class="block-label">Claude</span>
            <button class="copy-btn" title="Copy">📋</button>
            <span class="block-timestamp">${el.dataset.timestamp}</span>
          </div>
          <div class="block-content assistant-text"></div>
        `;
        this.setupCopyButton(el, () => data.text);
        break;

      case 'code':
        this.renderCodeBlock(el, data);
        break;

      case 'file-read':
        this.renderFileReadBlock(el, data);
        break;

      case 'file-edit':
        this.renderFileEditBlock(el, data);
        break;

      case 'bash':
        this.renderBashBlock(el, data);
        break;

      case 'grep':
        this.renderGrepBlock(el, data);
        break;

      case 'progress':
        el.innerHTML = `
          <span class="progress-spinner">⟳</span>
          <span class="progress-text">${this.escapeHtml(data.text)}</span>
          <span class="progress-time">${data.elapsed ? `(${data.elapsed.toFixed(1)}s)` : ''}</span>
        `;
        break;

      case 'error':
        el.innerHTML = `
          <div class="block-header"><span class="block-label error-label">Error</span></div>
          <div class="block-content error-text">${this.escapeHtml(data.text)}</div>
        `;
        break;
    }
  }

  /* ── Specific block renderers ────────── */

  renderCodeBlock(el, data) {
    const lang = data.language || '';
    const highlighted = lang
      ? hljs.highlight(data.code, { language: lang, ignoreIllegals: true }).value
      : hljs.highlightAuto(data.code).value;

    const lines = data.code.split('\n');
    const lineNums = lines.map((_, i) => `<span class="line-num">${i + 1}</span>`).join('\n');

    el.innerHTML = `
      <div class="block-header">
        <span class="block-label">${lang || 'code'}</span>
        <button class="copy-btn" title="Copy code">📋</button>
      </div>
      <div class="code-wrapper">
        <pre class="line-numbers">${lineNums}</pre>
        <pre class="code-content"><code class="hljs">${highlighted}</code></pre>
      </div>
    `;
    this.setupCopyButton(el, () => data.code);
  }

  renderFileReadBlock(el, data) {
    const lineCount = data.content.split('\n').length;
    const previewLines = 5;
    const preview = data.content.split('\n').slice(0, previewLines).join('\n');
    const isLong = lineCount > previewLines;
    const lang = this.detectLanguage(data.path);

    const highlighted = lang
      ? hljs.highlight(preview, { language: lang, ignoreIllegals: true }).value
      : this.escapeHtml(preview);

    el.innerHTML = `
      <div class="block-header">
        <span class="block-label">Read: ${this.escapeHtml(data.path)}</span>
        <span class="block-meta">(${lineCount} lines)</span>
        <button class="copy-btn" title="Copy file content">📋</button>
        ${isLong ? '<button class="collapse-btn" title="Expand">▼</button>' : ''}
      </div>
      <div class="code-wrapper">
        <pre class="code-content"><code class="hljs">${highlighted}</code></pre>
      </div>
      ${isLong ? `<div class="collapse-hint">▼ ${lineCount - previewLines} more lines</div>` : ''}
    `;

    el.classList.add('collapsed');
    this.setupCopyButton(el, () => data.content);
    this.trackFile(data.path, 'read', el.id);

    if (isLong) {
      const fullHighlighted = lang
        ? hljs.highlight(data.content, { language: lang, ignoreIllegals: true }).value
        : this.escapeHtml(data.content);

      this.setupCollapse(el, highlighted, fullHighlighted);
    }
  }

  renderFileEditBlock(el, data) {
    // data.old_string, data.new_string, data.path
    const diffHtml = this.renderDiff(data.old_string || '', data.new_string || '');

    el.innerHTML = `
      <div class="block-header">
        <span class="block-label">Edit: ${this.escapeHtml(data.path)}</span>
        <button class="copy-btn" title="Copy new content">📋</button>
      </div>
      <div class="diff-content">${diffHtml}</div>
    `;

    this.setupCopyButton(el, () => data.new_string || '');
    this.trackFile(data.path, 'edit', el.id);
  }

  renderBashBlock(el, data) {
    el.innerHTML = `
      <div class="block-header">
        <span class="block-label">Bash</span>
        <button class="copy-btn" title="Copy command">📋</button>
      </div>
      <div class="bash-command">$ ${this.escapeHtml(data.command)}</div>
      <div class="bash-output-container">
        <div class="bash-output"></div>
      </div>
    `;
    this.setupCopyButton(el, () => data.command);
  }

  renderGrepBlock(el, data) {
    el.innerHTML = `
      <div class="block-header">
        <span class="block-label">Grep: "${this.escapeHtml(data.pattern)}"</span>
        <button class="copy-btn" title="Copy results">📋</button>
        <button class="collapse-btn" title="Expand">▼</button>
      </div>
      <div class="code-wrapper">
        <pre class="code-content"><code>${this.escapeHtml(data.content || '')}</code></pre>
      </div>
    `;
    el.classList.add('collapsed');
    this.setupCopyButton(el, () => data.content || '');
  }

  /* ── Tool use → block routing ─────────── */

  renderToolUse(name, id, input) {
    switch (name) {
      case 'Read':
        // Will be populated when tool result arrives
        this.pendingToolUse = { name, id, input };
        this.addBlock('progress', { text: `Reading ${input.file_path || 'file'}...` });
        break;
      case 'Edit':
        this.pendingToolUse = { name, id, input };
        this.addBlock('progress', { text: `Editing ${input.file_path || 'file'}...` });
        break;
      case 'Write':
        this.pendingToolUse = { name, id, input };
        this.addBlock('progress', { text: `Writing ${input.file_path || 'file'}...` });
        break;
      case 'Bash':
        this.pendingToolUse = { name, id, input };
        this.addBlock('bash', { command: input.command || '' });
        break;
      case 'Grep':
        this.pendingToolUse = { name, id, input };
        this.addBlock('progress', { text: `Searching for "${input.pattern || ''}"...` });
        break;
      case 'Glob':
        this.pendingToolUse = { name, id, input };
        this.addBlock('progress', { text: `Finding files matching ${input.pattern || ''}...` });
        break;
      default:
        this.pendingToolUse = { name, id, input };
        this.addBlock('progress', { text: `Running ${name}...` });
        break;
    }
  }

  renderToolResultFromUser(event) {
    // Tool results come as user messages with tool_use_result
    const result = event.tool_use_result;
    const pending = this.pendingToolUse;
    if (!pending) return;

    // Remove the progress block
    this.removeLastProgress();

    const content = typeof result === 'string' ? result :
                    (result?.content || JSON.stringify(result));

    switch (pending.name) {
      case 'Read':
        this.addBlock('file-read', {
          path: pending.input.file_path || 'unknown',
          content: content,
        });
        break;
      case 'Edit':
        this.addBlock('file-edit', {
          path: pending.input.file_path || 'unknown',
          old_string: pending.input.old_string || '',
          new_string: pending.input.new_string || '',
        });
        break;
      case 'Write':
        this.addBlock('file-edit', {
          path: pending.input.file_path || 'unknown',
          old_string: '',
          new_string: pending.input.content || content,
        });
        this.trackFile(pending.input.file_path, 'create', null);
        break;
      case 'Bash':
        this.updateBashOutput(content);
        break;
      case 'Grep':
        this.addBlock('grep', {
          pattern: pending.input.pattern || '',
          content: content,
        });
        break;
      default:
        this.addBlock('code', { code: content, language: '' });
        break;
    }

    this.pendingToolUse = null;
  }

  /* ── Assistant text streaming ──────────── */

  updateAssistantBlock(block, text) {
    const contentEl = block.el.querySelector('.assistant-text');
    if (contentEl) {
      // During streaming, show raw text (fast). Markdown on finalize.
      contentEl.textContent = text;
    }
    this.scrollToBottom();
  }

  finalizeAssistantBlock(block, text) {
    const contentEl = block.el.querySelector('.assistant-text');
    if (contentEl) {
      // Render markdown
      contentEl.innerHTML = marked.parse(text, { breaks: true });
      // Highlight any code blocks inside
      contentEl.querySelectorAll('pre code').forEach(el => hljs.highlightElement(el));
    }
    block.data.text = text;
  }

  /* ── Helper methods ───────────────────── */

  renderDiff(oldStr, newStr) {
    const oldLines = oldStr.split('\n');
    const newLines = newStr.split('\n');
    let html = '';

    for (const line of oldLines) {
      html += `<div class="diff-line diff-removed"><span class="diff-marker">-</span>${this.escapeHtml(line)}</div>`;
    }
    for (const line of newLines) {
      html += `<div class="diff-line diff-added"><span class="diff-marker">+</span>${this.escapeHtml(line)}</div>`;
    }
    return html;
  }

  setupCopyButton(el, getContent) {
    const btn = el.querySelector('.copy-btn');
    if (!btn) return;
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        await navigator.clipboard.writeText(getContent());
        btn.textContent = '✓';
        setTimeout(() => { btn.textContent = '📋'; }, 1500);
      } catch (err) {
        console.warn('[copy] failed:', err);
      }
    });
  }

  setupCollapse(el, previewHtml, fullHtml) {
    const btn = el.querySelector('.collapse-btn');
    const codeEl = el.querySelector('.code-content code');
    const hint = el.querySelector('.collapse-hint');
    let expanded = false;

    const toggle = () => {
      expanded = !expanded;
      el.classList.toggle('collapsed', !expanded);
      codeEl.innerHTML = expanded ? fullHtml : previewHtml;
      if (btn) btn.textContent = expanded ? '▲' : '▼';
      if (hint) hint.style.display = expanded ? 'none' : '';
    };

    if (btn) btn.addEventListener('click', (e) => { e.stopPropagation(); toggle(); });
    if (hint) hint.addEventListener('click', toggle);
  }

  updateProgress(toolName, elapsed) {
    const progressBlocks = this.container.querySelectorAll('.block-progress');
    const last = progressBlocks[progressBlocks.length - 1];
    if (last) {
      const timeEl = last.querySelector('.progress-time');
      if (timeEl) timeEl.textContent = `(${elapsed.toFixed(1)}s)`;
    }
  }

  removeLastProgress() {
    const progressBlocks = this.container.querySelectorAll('.block-progress');
    const last = progressBlocks[progressBlocks.length - 1];
    if (last) last.remove();
  }

  updateBashOutput(output) {
    // Find the last bash block and update its output
    const bashBlocks = this.container.querySelectorAll('.block-bash');
    const last = bashBlocks[bashBlocks.length - 1];
    if (last) {
      const outputEl = last.querySelector('.bash-output');
      if (outputEl) {
        outputEl.textContent = output;
        // Auto-collapse if > 10 lines
        const lines = output.split('\n').length;
        if (lines > 10) {
          last.classList.add('collapsed');
          const container = last.querySelector('.bash-output-container');
          if (container && !container.querySelector('.collapse-hint')) {
            const hint = document.createElement('div');
            hint.className = 'collapse-hint';
            hint.textContent = `▼ ${lines - 5} more lines`;
            hint.addEventListener('click', () => {
              last.classList.toggle('collapsed');
              hint.textContent = last.classList.contains('collapsed')
                ? `▼ ${lines - 5} more lines` : '▲ Collapse';
            });
            container.appendChild(hint);
          }
        }
      }
    }
  }

  trackFile(path, action, blockId) {
    if (!path) return;
    const existing = this.filesTouched.get(path);
    // Upgrade action: read < edit < create
    const priority = { read: 0, edit: 1, create: 2 };
    if (!existing || priority[action] > priority[existing.action]) {
      this.filesTouched.set(path, { action, blockId });
    }
    this.onFilesTouchedChange(this.filesTouched);
  }

  scrollToBottom() {
    if (!this.autoScroll) return;
    requestAnimationFrame(() => {
      this.container.scrollTop = this.container.scrollHeight;
    });
  }

  detectLanguage(filePath) {
    if (!filePath) return '';
    const ext = filePath.split('.').pop().toLowerCase();
    const map = {
      js: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript',
      py: 'python', rb: 'ruby', go: 'go', rs: 'rust', java: 'java',
      css: 'css', html: 'html', json: 'json', md: 'markdown',
      sh: 'bash', bash: 'bash', zsh: 'bash', yml: 'yaml', yaml: 'yaml',
      sql: 'sql', xml: 'xml', toml: 'toml', swift: 'swift',
    };
    return map[ext] || '';
  }

  escapeHtml(str) {
    if (!str) return '';
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
              .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /* ── Session export ───────────────────── */

  exportMarkdown() {
    let md = '';
    for (const block of this.blocks) {
      switch (block.type) {
        case 'user':
          md += `**You:** ${block.data.text}\n\n`;
          break;
        case 'assistant':
          md += `**Claude:** ${block.data.text}\n\n`;
          break;
        case 'code':
          md += `\`\`\`${block.data.language || ''}\n${block.data.code}\n\`\`\`\n\n`;
          break;
        case 'file-read':
          md += `**Read: ${block.data.path}**\n\`\`\`\n${block.data.content}\n\`\`\`\n\n`;
          break;
        case 'file-edit':
          md += `**Edit: ${block.data.path}**\n\`\`\`diff\n- ${(block.data.old_string || '').replace(/\n/g, '\n- ')}\n+ ${(block.data.new_string || '').replace(/\n/g, '\n+ ')}\n\`\`\`\n\n`;
          break;
        case 'bash':
          md += `**Bash:** \`${block.data.command}\`\n\n`;
          break;
      }
    }
    return md;
  }
}
```

**Step 2: Verify file loads without errors**

Open `http://localhost:3333` in a browser, check console for syntax errors.

**Step 3: Commit**

```bash
git add public/block-renderer.js
git commit -m "feat: add BlockRenderer class for JSON event rendering"
```

---

## Task 5: Frontend — CSS for Blocks

**Files:**
- Modify: `public/style.css`

**Step 1: Replace terminal-specific CSS with block styles**

Remove all `.tile-body .xterm` CSS rules. Add the full block styling system. The design doc (`docs/plans/2026-02-27-rendered-view-design.md`) has the exact color values in the "Visual Design" section.

Key CSS additions:

- Update `:root` variables for new colors (`--bg: #0a0a12`, `--block-bg: #12141f`, `--block-border: #1e2030`, etc.)
- `.block` base styles (padding, margin, border-radius, border)
- `.block-user` (user message background)
- `.block-assistant` (assistant text styling, 14px/1.5 line-height)
- `.block-code` / `.code-wrapper` (code block with line numbers)
- `.block-file-read` / `.block-file-edit` (file blocks)
- `.block-bash` (bash command + output)
- `.block-grep` (grep results)
- `.block-progress` (spinner animation)
- `.block-error` (error styling)
- `.diff-line`, `.diff-added`, `.diff-removed` (diff colors)
- `.copy-btn` (copy button hover/active states)
- `.collapse-btn`, `.collapse-hint` (collapsible controls)
- `.collapsed` state (max-height with overflow hidden)
- `.block-header` (flex row with label, meta, buttons, timestamp)
- `.tile-body` rewrite (scrollable overflow-y, flex column)
- `.tile-input` (chat input bar at bottom of tile)
- `.tile-input textarea` (auto-expanding textarea)
- `.tile-input .send-btn` (send button)
- `.files-strip` (horizontal file pill bar below header)
- `.file-pill` (individual file tag with color coding)
- `.scroll-to-bottom` (floating jump-to-bottom pill)
- `.search-bar` (Cmd+F search overlay)

Full CSS is extensive (~300 lines of new rules). Implement the colors and spacing exactly per the design doc tables. Key principles:

- 16px gap between blocks
- 12px padding inside blocks
- 6px border-radius
- 14px / 1.5 for text, 13px / 1.4 for code
- Code font: `'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace`
- Text font: `-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`

**Step 2: Verify blocks render with correct styling**

Temporarily add test blocks in the browser console:
```js
const r = new BlockRenderer(document.getElementById('grid'));
r.addBlock('user', { text: 'Hello' });
r.addBlock('assistant', { text: 'Hi there!' });
r.addBlock('code', { code: 'console.log("test")', language: 'javascript' });
```

Expected: Blocks appear with dark theme, correct spacing, syntax highlighting.

**Step 3: Commit**

```bash
git add public/style.css
git commit -m "feat: add complete block rendering CSS with dark mode"
```

---

## Task 6: Frontend — Rewrite app.js Tile Creation

**Files:**
- Modify: `public/app.js`

This is the largest task. The tile creation changes from xterm.js to BlockRenderer.

**Step 1: Remove xterm.js references from createTile**

In `createTile()`, remove:
- `const term = new Terminal({...})` and all terminal config
- `const fitAddon = new FitAddon.FitAddon()`
- `term.loadAddon(fitAddon)` and `term.open(bodyEl)`
- All `fitAddon` references
- The `ResizeObserver` that calls `fitAddon.fit()`

**Step 2: Replace with BlockRenderer + chat input**

The tile body HTML changes to:

```js
el.innerHTML = `
  <div class="tile-header" draggable="true">
    <span class="tile-number">${num}</span>
    <span class="tile-title">Session ${num}</span>
    <span class="tile-status-badge connecting">connecting</span>
    <button class="tile-close">&times;</button>
  </div>
  <div class="files-strip"></div>
  <div class="tile-body">
    <div class="block-container"></div>
    <div class="scroll-to-bottom" style="display:none">↓ Jump to latest</div>
  </div>
  <div class="tile-input">
    <textarea placeholder="Type a message..." rows="1"></textarea>
    <button class="send-btn" title="Send (Enter)">↑</button>
  </div>
`;
```

**Step 3: Create BlockRenderer for each tile**

```js
const blockContainer = el.querySelector('.block-container');
const renderer = new BlockRenderer(blockContainer, {
  onStatusChange: (status) => this.setTileStatus(tile, status),
  onFilesTouchedChange: (files) => this.updateFilesStrip(tile, files),
});
```

**Step 4: Update tile data model**

Replace `term`, `fitAddon`, `bodyEl` with `renderer`, `blockContainer`, `inputEl`:

```js
const tile = {
  id: tileId,
  num,
  el,
  renderer,         // replaces term + fitAddon
  blockContainer,
  inputEl: el.querySelector('.tile-input textarea'),
  sessionId: null,
  status: 'connecting',
  lastOutputTime: 0,
  statusTimer: null,
  resizeObserver: null,
  messageHistory: [],
  historyIndex: -1,
  // Grid position (keep existing)
  gridRow: 1, gridCol: 1, rowSpan: 1, colSpan: 1,
};
```

**Step 5: Wire chat input**

```js
const textarea = tile.inputEl;
const sendBtn = el.querySelector('.send-btn');

const sendMessage = () => {
  const text = textarea.value.trim();
  if (!text || tile.status === 'running') return;

  // Add to history
  tile.messageHistory.push(text);
  tile.historyIndex = tile.messageHistory.length;

  // Send to server
  if (this.ws.readyState === WebSocket.OPEN) {
    this.ws.send(JSON.stringify({
      type: 'input',
      id: tile.sessionId,
      text,
    }));
  }

  // Show user message block
  tile.renderer.addBlock('user', { text });

  // Clear input
  textarea.value = '';
  textarea.style.height = 'auto';
  this.setTileStatus(tile, 'running');
};

textarea.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
  // Up arrow for history
  if (e.key === 'ArrowUp' && textarea.selectionStart === 0) {
    if (tile.historyIndex > 0) {
      tile.historyIndex--;
      textarea.value = tile.messageHistory[tile.historyIndex];
    }
  }
});

sendBtn.addEventListener('click', sendMessage);

// Auto-expand textarea
textarea.addEventListener('input', () => {
  textarea.style.height = 'auto';
  textarea.style.height = Math.min(textarea.scrollHeight, 120) + 'px';
});
```

**Step 6: Update handleMessage to use BlockRenderer**

In `handleMessage()`, change `case 'output'` to `case 'event'`:

```js
case 'event':
  this.onEvent(msg.id, msg.event);
  break;
```

Add `onEvent()`:

```js
onEvent(sessionId, event) {
  const tile = this.findTileBySession(sessionId);
  if (!tile) return;

  tile.lastOutputTime = Date.now();
  tile.renderer.handleEvent(event);

  // Debounced status check (same as before)
  if (tile.statusTimer) clearTimeout(tile.statusTimer);
  tile.statusTimer = setTimeout(() => {
    if (tile.status === 'running') {
      this.setTileStatus(tile, 'needs-input');
    }
  }, 2000);
}
```

**Step 7: Remove terminal input handler**

Remove `term.onData()` callback — replaced by chat input above.

**Step 8: Remove all fitAddon/terminal resize logic**

- Remove `refitAllTerminals()` method
- Remove resize observer setup in `createTile()`
- Remove terminal resize messages in `setupColResizeHandle` / `setupRowResizeHandle`
- Remove `term.focus()` in `setActive()` — replace with `tile.inputEl.focus()`

**Step 9: Update session creation message**

Remove `cols`/`rows` from the create message (no longer needed):

```js
this.ws.send(JSON.stringify({
  type: 'create',
  tempId: tileId,
}));
```

Send immediately on WS open (no need to wait for layout to determine dimensions).

**Step 10: Update closeTile**

Replace `tile.term.dispose()` with cleanup of BlockRenderer if needed.

**Step 11: Update voice input to use chat input**

In `setupVoiceInput()`, replace the `this.ws.send` for typed text with:

```js
// Instead of sending raw terminal input, trigger the chat send
const textarea = tile.inputEl;
textarea.value = text;
// Trigger the send
const sendEvent = new KeyboardEvent('keydown', { key: 'Enter' });
// Actually just call sendMessage directly by dispatching through the tile
this.sendToTile(tile, text);
```

Add helper:
```js
sendToTile(tile, text) {
  if (!tile || tile.status === 'running') return;
  tile.messageHistory.push(text);
  tile.historyIndex = tile.messageHistory.length;

  if (tile.sessionId && this.ws.readyState === WebSocket.OPEN) {
    this.ws.send(JSON.stringify({
      type: 'input',
      id: tile.sessionId,
      text,
    }));
  }

  tile.renderer.addBlock('user', { text });
  this.setTileStatus(tile, 'running');
}
```

**Step 12: Verify end-to-end**

```bash
npm start
```

Expected: App launches. First tile shows connecting state. Chat input at bottom. Type a message, hit Enter. Claude responds with structured blocks.

**Step 13: Commit**

```bash
git add public/app.js
git commit -m "feat: replace xterm.js with block renderer and chat input"
```

---

## Task 7: Files Touched Strip

**Files:**
- Modify: `public/app.js` (add updateFilesStrip method)

**Step 1: Implement updateFilesStrip**

```js
updateFilesStrip(tile, filesTouched) {
  const strip = tile.el.querySelector('.files-strip');
  if (!strip) return;

  strip.innerHTML = '';
  for (const [path, info] of filesTouched) {
    const pill = document.createElement('span');
    pill.className = `file-pill file-${info.action}`;
    pill.textContent = path.split('/').pop(); // Show just filename
    pill.title = path; // Full path on hover

    // Click to scroll to that block
    if (info.blockId) {
      pill.addEventListener('click', () => {
        const block = document.getElementById(info.blockId);
        if (block) block.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }

    strip.appendChild(pill);
  }
}
```

**Step 2: Verify**

Create a session, ask Claude to read/edit files. File pills should appear below the header.

**Step 3: Commit**

```bash
git add public/app.js
git commit -m "feat: add files touched strip with color-coded pills"
```

---

## Task 8: Smart Auto-Scroll

**Files:**
- Modify: `public/app.js`
- Modify: `public/block-renderer.js`

**Step 1: Add scroll detection to tile body**

In `setupTileEvents()`, add:

```js
const scrollContainer = tile.el.querySelector('.tile-body');
const jumpBtn = tile.el.querySelector('.scroll-to-bottom');

scrollContainer.addEventListener('scroll', () => {
  const atBottom = scrollContainer.scrollHeight - scrollContainer.scrollTop - scrollContainer.clientHeight < 50;
  tile.renderer.autoScroll = atBottom;
  jumpBtn.style.display = atBottom ? 'none' : '';
});

jumpBtn.addEventListener('click', () => {
  tile.renderer.autoScroll = true;
  scrollContainer.scrollTop = scrollContainer.scrollHeight;
  jumpBtn.style.display = 'none';
});
```

**Step 2: Verify**

Scroll up during output → "Jump to latest" pill appears. Click it → scrolls back down.

**Step 3: Commit**

```bash
git add public/app.js public/block-renderer.js
git commit -m "feat: smart auto-scroll with jump-to-bottom button"
```

---

## Task 9: Block Search

**Files:**
- Modify: `public/app.js`
- Modify: `public/index.html` (add search bar HTML)

**Step 1: Add search bar HTML to tile template**

In `createTile()` tile HTML, add after `.tile-header`:

```html
<div class="search-bar" style="display:none">
  <input type="text" class="search-input" placeholder="Search blocks...">
  <span class="search-count"></span>
  <button class="search-prev">↑</button>
  <button class="search-next">↓</button>
  <button class="search-close">✕</button>
</div>
```

**Step 2: Implement search logic**

Add to `setupTileEvents()`:

```js
// Cmd+F search (within tile)
tile.el.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'f') {
    e.preventDefault();
    e.stopPropagation();
    const searchBar = tile.el.querySelector('.search-bar');
    searchBar.style.display = '';
    searchBar.querySelector('.search-input').focus();
  }
});
```

Then implement the search-input handler that:
1. On input change, searches all `.block-content`, `.code-content`, `.bash-output`, `.diff-content` text
2. Wraps matches in `<mark>` tags
3. Tracks match count and current index
4. Up/down buttons navigate between matches
5. Esc closes search bar and removes highlights

**Step 3: Verify**

Type Cmd+F in a tile with content. Type a search term. Matches highlight yellow. Navigate with arrows.

**Step 4: Commit**

```bash
git add public/app.js
git commit -m "feat: add Cmd+F block search within tiles"
```

---

## Task 10: Session Export

**Files:**
- Modify: `public/app.js`
- Modify: `public/index.html` (add export button to toolbar)

**Step 1: Add export button to toolbar**

In `index.html`, add to `.toolbar-right` before the settings button:

```html
<button id="export-btn" title="Export active session as markdown">
  <span class="export-icon">↗</span>
</button>
```

**Step 2: Wire export button**

In the constructor, add:

```js
document.getElementById('export-btn').addEventListener('click', () => {
  if (!this.activeTileId) return;
  const tile = this.tiles.get(this.activeTileId);
  if (!tile) return;

  const md = tile.renderer.exportMarkdown();
  navigator.clipboard.writeText(md).then(() => {
    const btn = document.getElementById('export-btn');
    btn.querySelector('.export-icon').textContent = '✓';
    setTimeout(() => { btn.querySelector('.export-icon').textContent = '↗'; }, 1500);
  });
});
```

**Step 3: Verify**

Run a session, click export button. Paste into a text editor. Should be valid markdown.

**Step 4: Commit**

```bash
git add public/app.js public/index.html
git commit -m "feat: add session export to markdown button"
```

---

## Task 11: Polish and Integration Testing

**Files:**
- All files — bug fixes and visual polish

**Step 1: Full integration test**

1. `npm start`
2. App opens with one tile, chat input visible
3. Type "What files are in this directory?" → Enter
4. Verify: User message block appears, Claude responds with structured blocks
5. File reads show as collapsible blocks with syntax highlighting
6. Copy buttons work on all blocks
7. Create second tile (Cmd+N), verify grid layout works
8. Close tile (Cmd+W), verify cleanup
9. Test voice input sends to chat
10. Test keyboard shortcuts (Tab to switch, Cmd+1-9)
11. Test files-touched strip updates
12. Test auto-scroll behavior
13. Test Cmd+F search
14. Test session export

**Step 2: Fix any issues found**

Address bugs found during testing. Common issues to watch for:
- JSON parsing errors from unexpected event formats
- Streaming text blocks not finalizing correctly
- Copy button on blocks that haven't received content yet
- Status detection timing with new event model
- Layout issues with block overflow in smaller tiles

**Step 3: Final commit**

```bash
git add -A
git commit -m "fix: integration testing polish and bug fixes"
```

---

## Summary

11 tasks, building bottom-up:

| Task | What | Files |
|------|------|-------|
| 1 | Verify JSON streaming works | test only |
| 2 | Backend: child_process + JSON I/O | server.js, package.json |
| 3 | HTML: swap CDNs | index.html |
| 4 | Block Renderer class | block-renderer.js (new) |
| 5 | CSS for all blocks | style.css |
| 6 | Rewrite app.js tile creation | app.js (major) |
| 7 | Files touched strip | app.js |
| 8 | Smart auto-scroll | app.js, block-renderer.js |
| 9 | Block search (Cmd+F) | app.js |
| 10 | Session export | app.js, index.html |
| 11 | Integration testing + polish | all |

**Permission handling note:** For v1, we use `--allowedTools` to auto-approve common tools (Read, Edit, Write, Bash, Grep, Glob). The permission-prompt-tool MCP integration (approve/deny buttons in UI) is deferred to v2 since it requires building a custom MCP server.
