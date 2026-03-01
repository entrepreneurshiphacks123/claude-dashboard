# Dashboard v3 UX Overhaul — Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Fix four critical UX issues — always-on input with stop/interrupt, block formatting tightness, knowledge graph visualizer, and Whisper-based speech recognition.

**Architecture:** Four independent workstreams touching `server.js` (interrupt + whisper handlers), `app.js` (input logic + speech fallback), `block-renderer.js` (callback enrichment + formatting), `style.css` (spacing + new elements), and `visualizer.js` (full rewrite to knowledge graph).

**Tech Stack:** Node.js, Express, WebSocket, Three.js, OpenAI Whisper API, vanilla JS

**Design doc:** `docs/plans/2026-02-28-dashboard-v3-design.md`

---

## Task 1: Always-On Input — Remove Running Guard

**Files:**
- Modify: `public/app.js:178-190`

**Step 1: Remove the status guard from sendMessage**

In `public/app.js`, the `sendMessage` closure inside `createTile()`. Change:

```js
const sendMessage = () => {
  const text = textarea.value.trim();
  if (!text || tile.status === 'running') return;
```

To:

```js
const sendMessage = () => {
  const text = textarea.value.trim();
  if (!text) return;
```

This single-line change allows sending messages at any time, regardless of session state. The stream-json protocol accepts user messages while Claude is running — they act as interrupts/redirects.

**Step 2: Don't force status to 'running' on every send**

Same function, line ~189. Currently:
```js
this.setTileStatus(tile, 'running');
```

Change to only set running if not already running (avoid resetting visual state mid-stream):
```js
if (tile.status !== 'running') this.setTileStatus(tile, 'running');
```

**Step 3: Verify and commit**

Open dashboard, start a session, send a message. While Claude is responding, type and send another message. Confirm it sends and Claude processes it.

```bash
cd /Users/steveellis/Documents/claude-dashboard
git add public/app.js
git commit -m "fix: allow sending messages while Claude is running"
```

---

## Task 2: Stop Button — Server + Frontend

**Files:**
- Modify: `server.js:149-160` (add interrupt handler)
- Modify: `public/app.js:112-135` (add stop button to tile HTML)
- Modify: `public/app.js:174-210` (wire stop button)
- Modify: `public/style.css` (stop button styles)

**Step 1: Add interrupt handler to server**

In `server.js`, add a new case inside the `switch (msg.type)` block, after the `input` case (around line 160):

```js
case 'interrupt': {
  const session = sessions.get(msg.id);
  if (session) {
    session.child.kill('SIGINT');
    console.log(`Session ${msg.id} interrupted`);
  }
  break;
}
```

**Step 2: Add stop button to tile HTML**

In `public/app.js`, inside `createTile()`, modify the `.tile-input` section of the innerHTML template (around line 131-134):

```html
<div class="tile-input">
  <textarea placeholder="Type a message..." rows="1"></textarea>
  <button class="stop-btn" title="Stop (Esc)" style="display:none">&#9632;</button>
  <button class="send-btn" title="Send (Enter)">&uarr;</button>
</div>
```

**Step 3: Wire stop button and toggle visibility**

After the `sendBtn.addEventListener('click', sendMessage)` line (around line 205), add:

```js
const stopBtn = el.querySelector('.stop-btn');
stopBtn.addEventListener('click', () => {
  if (tile.sessionId && this.ws.readyState === WebSocket.OPEN) {
    this.ws.send(JSON.stringify({ type: 'interrupt', id: tile.sessionId }));
  }
});
```

**Step 4: Toggle stop/send visibility on status change**

In `setTileStatus()` method (around line 444), after updating the badge, add stop button toggle logic:

```js
// Toggle stop button visibility
const stopBtn = tile.el.querySelector('.stop-btn');
const sendBtn = tile.el.querySelector('.send-btn');
if (stopBtn && sendBtn) {
  if (status === 'running') {
    stopBtn.style.display = '';
  } else {
    stopBtn.style.display = 'none';
  }
}
```

**Step 5: Add Escape key shortcut for stop**

In the textarea keydown handler (around line 192), add before the existing handlers:

```js
if (e.key === 'Escape' && tile.status === 'running') {
  e.preventDefault();
  if (tile.sessionId && this.ws.readyState === WebSocket.OPEN) {
    this.ws.send(JSON.stringify({ type: 'interrupt', id: tile.sessionId }));
  }
  return;
}
```

**Step 6: Add stop button CSS**

In `public/style.css`, after the `.send-btn:hover` rule (around line 1358), add:

```css
.stop-btn {
  background: rgba(248, 81, 73, 0.15);
  border: 1px solid rgba(248, 81, 73, 0.3);
  color: var(--red);
  font-size: 10px;
  width: 32px;
  height: 32px;
  border-radius: 6px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all 0.15s;
  flex-shrink: 0;
}

.stop-btn:hover {
  background: rgba(248, 81, 73, 0.3);
  border-color: var(--red);
}
```

**Step 7: Test and commit**

Start a session, give Claude a long task. Click stop — Claude should halt. Press Escape while Claude is running — same result. Send a message while Claude is running — acts as redirect.

```bash
git add server.js public/app.js public/style.css
git commit -m "feat: add stop button and interrupt support"
```

---

## Task 3: Block Formatting Tightening

**Files:**
- Modify: `public/style.css`

**Step 1: Tighten block spacing**

Find and replace these values in `public/style.css`:

```css
/* Block base — line ~816 */
.block {
  margin-bottom: 6px;      /* was 8px */
  padding: 6px 10px;       /* was 8px 12px */
  border-radius: 6px;
  border: 1px solid var(--block-border);
  background: var(--block-bg);
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  font-size: 14px;
  line-height: 1.35;
  color: var(--text);
}
```

**Step 2: Tighten assistant text typography**

```css
/* Assistant text — update existing rules */
.block-assistant .assistant-text p {
  margin-bottom: 3px;      /* was 4px */
}

.block-assistant .assistant-text ul,
.block-assistant .assistant-text ol {
  padding-left: 20px;      /* was 24px */
  margin-bottom: 3px;      /* was 4px */
}

.block-assistant .assistant-text li {
  margin-bottom: 0;        /* was 1px */
}

.block-assistant .assistant-text h1,
.block-assistant .assistant-text h2,
.block-assistant .assistant-text h3,
.block-assistant .assistant-text h4 {
  margin: 3px 0 1px;       /* was 4px 0 2px */
  line-height: 1.25;
}

.block-assistant .assistant-text code {
  background: var(--code-bg);
  padding: 1px 4px;        /* was 2px 6px */
  border-radius: 3px;
  font-family: 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace;
  font-size: 13px;
}

.block-assistant .assistant-text pre {
  background: var(--code-bg);
  padding: 6px;            /* was 8px */
  border-radius: 4px;
  overflow-x: auto;
  margin: 4px 0;           /* was 8px 0 */
}

.block-assistant .assistant-text blockquote {
  border-left: 3px solid var(--tile-border);
  padding: 4px 10px;       /* was 6px 12px */
  margin: 4px 0;           /* was 8px 0 */
  color: var(--text);
  background: rgba(255, 255, 255, 0.02);
  border-radius: 0 4px 4px 0;
}
```

**Step 3: Make compact blocks visible**

Currently collapsed blocks are invisible (transparent bg/border). Add a left-border indicator:

```css
/* Compact blocks — update existing rule ~line 1168 */
.block.compact {
  margin-bottom: 3px;      /* was 4px */
  padding: 0;
  background: transparent;
  border-color: transparent;
  border-left: 2px solid var(--text-dim);
  border-radius: 0;
}

.block.compact.block-file-read { border-left-color: var(--blue); }
.block.compact.block-grep { border-left-color: var(--yellow); }
.block.compact.block-code { border-left-color: var(--green); }
.block.compact.block-file-edit { border-left-color: var(--blue); }
```

**Step 4: Tighten tool block internals**

```css
/* Code/file/bash/grep block headers — existing rules */
.block-code .block-header,
.block-file-read .block-header,
.block-file-edit .block-header,
.block-bash .block-header,
.block-grep .block-header {
  padding: 5px 10px;       /* was 8px 12px */
  margin-bottom: 0;
  border-bottom: 1px solid var(--block-border);
}

/* Bash command/output */
.bash-command {
  padding: 5px 10px;       /* was 8px 12px */
}

.bash-output {
  padding: 5px 10px;       /* was 8px 12px */
}

/* Diff lines */
.diff-line {
  padding: 0 10px;         /* was 1px 12px */
}

/* Code content */
.code-content {
  padding: 6px;            /* was 8px */
}

/* Line numbers */
.line-numbers {
  padding: 6px 0;          /* was 8px 0 */
}
```

**Step 5: Commit**

```bash
git add public/style.css
git commit -m "fix: tighten block spacing and make compact blocks visible"
```

---

## Task 4: Enrich Block Renderer Callbacks

**Files:**
- Modify: `public/block-renderer.js:14-16` (constructor callbacks)
- Modify: `public/block-renderer.js:376-402` (renderToolUse)
- Modify: `public/block-renderer.js:404-466` (renderToolResultFromUser)

**Step 1: Update callback signatures in constructor**

Change the callback defaults to accept richer data:

```js
this.onToolUse = options.onToolUse || (() => {});      // (toolName, input) — add input param
this.onToolResult = options.onToolResult || (() => {}); // (success, toolName, input) — add toolName, input
```

No change to the actual defaults — they're no-ops. The change is in the call sites.

**Step 2: Pass input to onToolUse**

In `renderToolUse()` (line 376), the callback is fired at `content_block_start` in `handleStreamEvent` (line 79):

```js
// In handleStreamEvent, content_block_start, tool_use branch (line 73-79):
} else if (block.type === 'tool_use') {
  this.currentToolUse = {
    id: block.id,
    name: block.name,
    inputJson: '',
  };
  this.onToolUse(block.name);  // ← this fires too early, no input yet
}
```

Move the `onToolUse` call to `renderToolUse()` where we have the parsed input:

```js
renderToolUse(name, id, input) {
  this.onToolUse(name, input);  // ← fire here with full input
  // ... rest of switch statement
}
```

And remove the call from `handleStreamEvent` line 79.

**Step 3: Pass toolName and input to onToolResult**

In `renderToolResultFromUser()` (around line 429), change:

```js
this.onToolResult(!event.is_error);
```

To:

```js
this.onToolResult(!event.is_error, pending.name, pending.input);
```

**Step 4: Update app.js callback wiring**

In `public/app.js`, in the `createTile()` method (around line 141-146), update the callbacks:

```js
const renderer = new BlockRenderer(blockContainer, {
  onStatusChange: (status) => this.setTileStatus(tile, status),
  onFilesTouchedChange: (files) => this.updateFilesStrip(tile, files),
  onToolUse: (toolName, input) => {
    if (this.visualizer) this.visualizer.onToolUse(tileId, toolName, input);
  },
  onTextDelta: (length) => {
    if (this.visualizer) this.visualizer.onTextDelta(tileId, length);
  },
  onToolResult: (success, toolName, input) => {
    if (this.visualizer) this.visualizer.onToolResult(tileId, success, toolName, input);
  },
});
```

**Step 5: Commit**

```bash
git add public/block-renderer.js public/app.js
git commit -m "feat: enrich tool callbacks with input data for visualizer"
```

---

## Task 5: Knowledge Graph Visualizer — Core

**Files:**
- Rewrite: `public/visualizer.js` (full replacement)

This is the largest task. The new `KnowledgeGraph` class replaces `NeuralVisualizer`.

**Step 1: Write the KnowledgeGraph class skeleton**

Replace the entire contents of `public/visualizer.js` with:

```js
/* ──────────────────────────────────────────
   Knowledge Graph Visualizer
   Force-directed graph showing files, tools, and connections
   ────────────────────────────────────────── */

// ═══════════════════════════════════════
//  CONSTANTS
// ═══════════════════════════════════════

const NODE_COLORS = {
  session: '#00ccff',
  read: '#58a6ff',
  edit: '#3fb950',
  write: '#3fb950',
  search: '#d29922',
  command: '#bc8cff',
  generic: '#8b949e',
};

const NODE_SIZES = {
  session: 50,
  read: 20,
  edit: 25,
  write: 25,
  search: 18,
  command: 18,
  generic: 15,
};

function makeGlowTexture(size = 256) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size/2, size/2, 0, size/2, size/2, size/2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.15, 'rgba(255,255,255,0.8)');
  g.addColorStop(0.4, 'rgba(255,255,255,0.3)');
  g.addColorStop(0.7, 'rgba(255,255,255,0.08)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

const GLOW_TEX = makeGlowTexture(256);

// ═══════════════════════════════════════
//  GRAPH NODE
// ═══════════════════════════════════════

class GraphNode {
  constructor(scene, id, type, label) {
    this.scene = scene;
    this.id = id;
    this.type = type;
    this.label = label;
    this.colorHex = NODE_COLORS[type] || NODE_COLORS.generic;
    this.color = new THREE.Color(this.colorHex);
    this.baseSize = NODE_SIZES[type] || NODE_SIZES.generic;
    this.interactions = 1;
    this.lastActive = Date.now();
    this.energy = 1.0;

    // Physics
    this.pos = new THREE.Vector3(
      (Math.random() - 0.5) * 200,
      (Math.random() - 0.5) * 120,
      (Math.random() - 0.5) * 100
    );
    this.vel = new THREE.Vector3();
    this.pinned = type === 'session';

    // Visual — glow sprite
    this.mat = new THREE.SpriteMaterial({
      map: GLOW_TEX, color: this.color, transparent: true, opacity: 0.7,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.sprite = new THREE.Sprite(this.mat);
    this.sprite.scale.set(this.baseSize, this.baseSize, 1);
    this.sprite.position.copy(this.pos);
    scene.add(this.sprite);

    // Label — canvas texture
    this.labelSprite = this.createLabel(label);
    scene.add(this.labelSprite);
  }

  createLabel(text) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const displayText = text.length > 22 ? text.slice(0, 20) + '…' : text;
    ctx.font = '24px -apple-system, sans-serif';
    const metrics = ctx.measureText(displayText);
    canvas.width = Math.ceil(metrics.width) + 16;
    canvas.height = 36;
    ctx.font = '24px -apple-system, sans-serif';
    ctx.fillStyle = this.colorHex;
    ctx.globalAlpha = 0.8;
    ctx.textBaseline = 'middle';
    ctx.fillText(displayText, 8, 18);

    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    const mat = new THREE.SpriteMaterial({
      map: tex, transparent: true, opacity: 0.6, depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(canvas.width * 0.2, canvas.height * 0.2, 1);
    return sprite;
  }

  pulse() {
    this.energy = 1.0;
    this.lastActive = Date.now();
    this.interactions++;
  }

  update(time) {
    // Decay energy
    const age = (Date.now() - this.lastActive) / 1000;
    this.energy = Math.max(0.15, 1.0 - age * 0.08);

    // Size based on interactions and energy
    const sizeBoost = Math.min(this.interactions * 2, 20);
    const pulse = 1 + Math.sin(time * 0.003) * 0.05 * this.energy;
    const size = (this.baseSize + sizeBoost) * pulse;
    this.sprite.scale.set(size, size, 1);
    this.mat.opacity = 0.3 + this.energy * 0.5;

    // Position
    this.sprite.position.copy(this.pos);
    this.labelSprite.position.set(this.pos.x, this.pos.y - size * 0.4 - 5, this.pos.z);
    this.labelSprite.material.opacity = Math.min(0.7, this.energy * 0.8);
  }

  destroy() {
    this.mat.dispose();
    this.labelSprite.material.map.dispose();
    this.labelSprite.material.dispose();
    this.scene.remove(this.sprite);
    this.scene.remove(this.labelSprite);
  }
}

// ═══════════════════════════════════════
//  GRAPH EDGE
// ═══════════════════════════════════════

class GraphEdge {
  constructor(scene, source, target) {
    this.scene = scene;
    this.source = source;
    this.target = target;
    this.strength = 1;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([0,0,0, 0,0,0], 3));
    const color = new THREE.Color().lerpColors(source.color, target.color, 0.5);
    this.mat = new THREE.LineBasicMaterial({
      color, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending,
    });
    this.line = new THREE.Line(geo, this.mat);
    scene.add(this.line);
  }

  update() {
    const positions = this.line.geometry.attributes.position.array;
    positions[0] = this.source.pos.x;
    positions[1] = this.source.pos.y;
    positions[2] = this.source.pos.z;
    positions[3] = this.target.pos.x;
    positions[4] = this.target.pos.y;
    positions[5] = this.target.pos.z;
    this.line.geometry.attributes.position.needsUpdate = true;

    const energy = Math.max(this.source.energy, this.target.energy);
    this.mat.opacity = 0.08 + energy * 0.3;
  }

  destroy() {
    this.line.geometry.dispose();
    this.mat.dispose();
    this.scene.remove(this.line);
  }
}

// ═══════════════════════════════════════
//  AMBIENT DUST
// ═══════════════════════════════════════

class DustField {
  constructor(scene) {
    this.scene = scene;
    const count = 600;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos[i*3] = (Math.random() - 0.5) * 800;
      pos[i*3+1] = (Math.random() - 0.5) * 500;
      pos[i*3+2] = (Math.random() - 0.5) * 800;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.mat = new THREE.PointsMaterial({
      color: 0x3366aa, size: 1, transparent: true, opacity: 0.15,
      blending: THREE.AdditiveBlending, sizeAttenuation: true, depthWrite: false,
    });
    this.points = new THREE.Points(geo, this.mat);
    scene.add(this.points);
  }

  update() { this.points.rotation.y += 0.00003; }

  dispose() {
    this.points.geometry.dispose();
    this.mat.dispose();
    this.scene.remove(this.points);
  }
}

// ═══════════════════════════════════════
//  KNOWLEDGE GRAPH (orchestrator)
// ═══════════════════════════════════════

class NeuralVisualizer {
  constructor(container) {
    this.container = container;
    this.nodes = new Map();      // nodeId → GraphNode
    this.edges = [];             // GraphEdge[]
    this.edgeSet = new Set();    // "sourceId→targetId" dedup
    this.sessionNodes = new Map(); // tileId → session GraphNode
    this.lastToolNode = new Map(); // tileId → last tool node id (for chaining edges)
    this.welcomeDismissed = false;

    this.initScene();
    this.dust = new DustField(this.scene);

    this.animate = this.animate.bind(this);
    requestAnimationFrame(this.animate);
    setTimeout(() => this.dismissWelcome(), 4000);
  }

  initScene() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x020308, 0.0006);

    this.camera = new THREE.PerspectiveCamera(50, w / h, 1, 3000);
    this.camera.position.set(0, 10, 200);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setClearColor(0x020308, 1);

    const canvas = this.renderer.domElement;
    canvas.id = 'vis-canvas';
    this.container.prepend(canvas);

    this._onResize = () => {
      const cw = this.container.clientWidth;
      const ch = this.container.clientHeight;
      this.camera.aspect = cw / ch;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(cw, ch);
    };
    addEventListener('resize', this._onResize);

    // Camera orbit
    this.camTheta = 0;
    this.camPhi = Math.PI * 0.47;
    this.camDist = 200;
    this.dragging = false;
    this.dragStart = { x: 0, y: 0 };
    this.dragTheta = 0;
    this.dragPhi = 0;

    canvas.addEventListener('mousedown', e => {
      this.dragging = true;
      this.dragStart = { x: e.clientX, y: e.clientY };
      this.dragTheta = this.camTheta;
      this.dragPhi = this.camPhi;
    });
    addEventListener('mousemove', e => {
      if (!this.dragging) return;
      this.camTheta = this.dragTheta + (e.clientX - this.dragStart.x) * 0.005;
      this.camPhi = Math.max(0.2, Math.min(Math.PI - 0.2,
        this.dragPhi - (e.clientY - this.dragStart.y) * 0.005));
    });
    addEventListener('mouseup', () => { this.dragging = false; });
    canvas.addEventListener('wheel', e => {
      this.camDist = Math.max(80, Math.min(500, this.camDist + e.deltaY * 0.5));
    });
  }

  // ── Public API (same interface as old NeuralVisualizer) ──

  addRegion(tileId) {
    const nodeId = `session-${tileId}`;
    const node = new GraphNode(this.scene, nodeId, 'session', `Session`);
    node.pos.set(0, 0, 0);
    node.pinned = true;
    this.nodes.set(nodeId, node);
    this.sessionNodes.set(tileId, node);
    this.updateHUD();
  }

  removeRegion(tileId) {
    const sessionNode = this.sessionNodes.get(tileId);
    if (!sessionNode) return;

    // Remove all nodes and edges connected to this session
    const toRemove = [];
    for (const [id, node] of this.nodes) {
      if (id.startsWith(`session-${tileId}`) || id.startsWith(`${tileId}-`)) {
        toRemove.push(id);
      }
    }
    toRemove.forEach(id => {
      const node = this.nodes.get(id);
      if (node) node.destroy();
      this.nodes.delete(id);
    });

    this.edges = this.edges.filter(e => {
      const keep = !toRemove.includes(e.source.id) && !toRemove.includes(e.target.id);
      if (!keep) e.destroy();
      return keep;
    });
    this.edgeSet = new Set(this.edges.map(e => `${e.source.id}→${e.target.id}`));

    this.sessionNodes.delete(tileId);
    this.lastToolNode.delete(tileId);
    this.updateHUD();
  }

  setRegionState(tileId, status) {
    const node = this.sessionNodes.get(tileId);
    if (!node) return;
    if (status === 'running') node.pulse();
  }

  dismissWelcome() {
    if (this.welcomeDismissed) return;
    this.welcomeDismissed = true;
    const el = document.getElementById('vis-welcome');
    if (el) el.classList.add('hidden');
  }

  setWaveMode() {} // backward compat no-op

  // ── Event handlers (called from block renderer via app.js) ──

  onToolUse(tileId, toolName, input) {
    const sessionNode = this.sessionNodes.get(tileId);
    if (!sessionNode) return;

    let nodeId, nodeType, label;

    if (['Read', 'Edit', 'Write'].includes(toolName)) {
      const path = input?.file_path || 'unknown';
      const basename = path.split('/').pop();
      nodeId = `${tileId}-file-${path}`;
      nodeType = toolName === 'Read' ? 'read' : 'edit';
      label = basename;
    } else if (['Grep', 'Glob'].includes(toolName)) {
      const pattern = input?.pattern || '?';
      nodeId = `${tileId}-search-${pattern}`;
      nodeType = 'search';
      label = pattern.length > 20 ? pattern.slice(0, 18) + '…' : pattern;
    } else if (toolName === 'Bash') {
      const cmd = (input?.command || '').split(' ').slice(0, 3).join(' ');
      nodeId = `${tileId}-cmd-${cmd}`;
      nodeType = 'command';
      label = cmd.length > 20 ? cmd.slice(0, 18) + '…' : cmd;
    } else {
      nodeId = `${tileId}-tool-${toolName}-${Date.now()}`;
      nodeType = 'generic';
      label = toolName;
    }

    // Create or update node
    let node = this.nodes.get(nodeId);
    if (!node) {
      node = new GraphNode(this.scene, nodeId, nodeType, label);
      // Position near session node with jitter
      node.pos.set(
        sessionNode.pos.x + (Math.random() - 0.5) * 120,
        sessionNode.pos.y + (Math.random() - 0.5) * 80,
        sessionNode.pos.z + (Math.random() - 0.5) * 60
      );
      this.nodes.set(nodeId, node);
    }
    node.pulse();

    // Edge: session → this node
    this.ensureEdge(sessionNode, node);

    // Edge: previous tool → this tool (chain)
    const prevNodeId = this.lastToolNode.get(tileId);
    if (prevNodeId && prevNodeId !== nodeId) {
      const prevNode = this.nodes.get(prevNodeId);
      if (prevNode) this.ensureEdge(prevNode, node);
    }
    this.lastToolNode.set(tileId, nodeId);

    this.updateHUD();
  }

  onTextDelta(tileId, length) {
    const node = this.sessionNodes.get(tileId);
    if (node) node.energy = Math.min(1, node.energy + 0.02);
  }

  onToolResult(tileId, success, toolName, input) {
    // Pulse the relevant node
    const lastId = this.lastToolNode.get(tileId);
    if (lastId) {
      const node = this.nodes.get(lastId);
      if (node) node.pulse();
    }
  }

  // ── Internal ──

  ensureEdge(source, target) {
    const key = `${source.id}→${target.id}`;
    const reverseKey = `${target.id}→${source.id}`;
    if (this.edgeSet.has(key) || this.edgeSet.has(reverseKey)) {
      // Strengthen existing edge
      const existing = this.edges.find(e =>
        (e.source === source && e.target === target) ||
        (e.source === target && e.target === source)
      );
      if (existing) existing.strength++;
      return;
    }
    const edge = new GraphEdge(this.scene, source, target);
    this.edges.push(edge);
    this.edgeSet.add(key);
  }

  // Force-directed layout
  applyForces() {
    const nodes = [...this.nodes.values()];
    const repulsion = 800;
    const attraction = 0.003;
    const damping = 0.92;

    // Repulsion between all nodes
    for (let i = 0; i < nodes.length; i++) {
      if (nodes[i].pinned) continue;
      for (let j = i + 1; j < nodes.length; j++) {
        const dx = nodes[i].pos.x - nodes[j].pos.x;
        const dy = nodes[i].pos.y - nodes[j].pos.y;
        const dz = nodes[i].pos.z - nodes[j].pos.z;
        const distSq = dx * dx + dy * dy + dz * dz + 1;
        const force = repulsion / distSq;
        const fx = dx * force;
        const fy = dy * force;
        const fz = dz * force;
        if (!nodes[i].pinned) { nodes[i].vel.x += fx; nodes[i].vel.y += fy; nodes[i].vel.z += fz; }
        if (!nodes[j].pinned) { nodes[j].vel.x -= fx; nodes[j].vel.y -= fy; nodes[j].vel.z -= fz; }
      }
    }

    // Attraction along edges
    for (const edge of this.edges) {
      const dx = edge.target.pos.x - edge.source.pos.x;
      const dy = edge.target.pos.y - edge.source.pos.y;
      const dz = edge.target.pos.z - edge.source.pos.z;
      const fx = dx * attraction;
      const fy = dy * attraction;
      const fz = dz * attraction;
      if (!edge.source.pinned) { edge.source.vel.x += fx; edge.source.vel.y += fy; edge.source.vel.z += fz; }
      if (!edge.target.pinned) { edge.target.vel.x -= fx; edge.target.vel.y -= fy; edge.target.vel.z -= fz; }
    }

    // Apply velocity and damping
    for (const node of nodes) {
      if (node.pinned) continue;
      node.vel.multiplyScalar(damping);
      // Clamp velocity
      const maxV = 3;
      node.vel.clampLength(0, maxV);
      node.pos.add(node.vel);
    }
  }

  updateHUD() {
    const nEl = document.getElementById('vis-neurons');
    const sEl = document.getElementById('vis-synapses');
    if (nEl) nEl.textContent = this.nodes.size;
    if (sEl) sEl.textContent = this.edges.length;
  }

  animate(time) {
    requestAnimationFrame(this.animate);

    // Camera orbit
    if (!this.dragging) this.camTheta += 0.0002;
    this.camera.position.set(
      Math.sin(this.camTheta) * Math.sin(this.camPhi) * this.camDist,
      Math.cos(this.camPhi) * this.camDist * 0.5,
      Math.cos(this.camTheta) * Math.sin(this.camPhi) * this.camDist,
    );
    this.camera.lookAt(0, 0, 0);

    // Physics
    this.applyForces();

    // Update nodes
    for (const node of this.nodes.values()) {
      node.update(time);
    }

    // Update edges
    for (const edge of this.edges) {
      edge.update();
    }

    // Dust
    this.dust.update();

    this.renderer.render(this.scene, this.camera);
  }
}
```

**Step 2: Update HUD labels in index.html**

In `public/index.html`, change the HUD labels to match the graph metaphor. Replace the HUD section (lines 54-68):

```html
<!-- HUD -->
<div class="vis-hud vis-hud-left">
  <div class="vis-hud-label">Knowledge Graph</div>
  <div class="vis-hud-row">
    <span class="vis-hud-label">Nodes</span>
    <span class="vis-hud-value" id="vis-neurons">0</span>
  </div>
  <div class="vis-hud-row">
    <span class="vis-hud-label">Edges</span>
    <span class="vis-hud-value" id="vis-synapses">0</span>
  </div>
</div>
```

Remove the state dot/label, vis-tags, and vis-meter — they don't apply to the graph view:
- Delete the `<div class="vis-tags" id="vis-tags"></div>` line
- Delete the vis-meter div
- Remove the mode toggle (no modes in v3)

**Step 3: Test and commit**

Start the dashboard. Create a session. Send Claude a task that involves reading files, searching, editing. Watch the graph populate with nodes for each file/search/command, edges forming between them.

```bash
git add public/visualizer.js public/index.html
git commit -m "feat: replace orb visualizer with knowledge graph"
```

---

## Task 6: Whisper Speech Recognition

**Files:**
- Modify: `server.js` (add transcribe handler)
- Modify: `public/app.js` (MediaRecorder + Whisper fallback)

**Step 1: Add Whisper transcribe handler to server**

In `server.js`, add at the top (after the existing requires):

```js
const fs = require('fs');
const { writeFileSync, unlinkSync } = fs;
const { randomUUID } = require('crypto');
```

Add a new case in the `switch (msg.type)` block (after the `interrupt` case):

```js
case 'transcribe': {
  // msg.audio is base64 WAV data
  const audioBuffer = Buffer.from(msg.audio, 'base64');
  const tmpPath = path.join(os.tmpdir(), `whisper-${randomUUID()}.wav`);
  writeFileSync(tmpPath, audioBuffer);

  let apiKey;
  try {
    apiKey = fs.readFileSync(path.join(os.homedir(), '.env.openai'), 'utf8')
      .split('\n').find(l => l.startsWith('OPENAI_API_KEY='))
      ?.split('=')[1]?.trim();
  } catch (_) {}

  if (!apiKey) {
    ws.send(JSON.stringify({ type: 'transcript', text: '', error: 'No OpenAI API key found in ~/.env.openai' }));
    try { unlinkSync(tmpPath); } catch (_) {}
    break;
  }

  const { execSync } = require('child_process');
  try {
    const result = execSync(`curl -s https://api.openai.com/v1/audio/transcriptions \
      -H "Authorization: Bearer ${apiKey}" \
      -F "file=@${tmpPath}" \
      -F "model=whisper-1"`, { encoding: 'utf8', timeout: 30000 });
    const parsed = JSON.parse(result);
    ws.send(JSON.stringify({ type: 'transcript', text: parsed.text || '' }));
  } catch (err) {
    ws.send(JSON.stringify({ type: 'transcript', text: '', error: err.message }));
  }
  try { unlinkSync(tmpPath); } catch (_) {}
  break;
}
```

**Step 2: Add transcript handler to frontend message router**

In `public/app.js`, in `handleMessage()` (around line 83-98), add a new case:

```js
case 'transcript':
  this.onTranscript(msg.text, msg.error);
  break;
```

**Step 3: Add onTranscript method to dashboard**

Add after the `showMicToast` method:

```js
onTranscript(text, error) {
  if (error) {
    this.showMicToast(error);
    this.finishListening();
    return;
  }
  if (text) {
    this._dictationText += (this._dictationText ? ' ' : '') + text;
    this.insertDictation(this._dictationText);
  }
}
```

**Step 4: Replace speech recognition with Whisper fallback**

In `setupVoiceInput()`, change the initialization to detect the environment:

```js
setupVoiceInput() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const micBtn = document.getElementById('mic-btn');
  const toast = document.getElementById('transcript-toast');
  const toastText = toast.querySelector('.toast-text');
  const toastLabel = toast.querySelector('.toast-label');

  // Detect which speech backend to use
  this.speechBackend = 'none';
  if (SpeechRecognition) {
    // Test if it actually works (Electron fails on start())
    try {
      const test = new SpeechRecognition();
      test.abort();
      this.speechBackend = 'webspeech';
    } catch (_) {}
  }
  // Always prefer Whisper if we have WebSocket (more reliable)
  if (this.ws) {
    this.speechBackend = 'whisper';
  }

  if (this.speechBackend === 'none') {
    micBtn.style.display = 'none';
    return;
  }

  this.isListening = false;
  this._dictationText = '';
  this._lastResultIndex = 0;
  this.mediaRecorder = null;
  this.audioChunks = [];

  micBtn.addEventListener('click', () => {
    if (this.isListening) {
      this.stopListening();
    } else {
      this.startListening();
    }
  });

  if (this.speechBackend === 'webspeech') {
    this.setupWebSpeech(SpeechRecognition, toastText, toastLabel);
  }
}
```

Move the existing `this.recognition` setup into a new `setupWebSpeech()` method (extract from the existing code).

**Step 5: Add Whisper recording to startListening/stopListening**

Modify `startListening()`:

```js
async startListening() {
  if (!this.activeTileId) {
    this.showMicToast('Select a session first');
    return;
  }

  this.isListening = true;
  this._dictationText = '';
  document.getElementById('mic-btn').classList.add('listening');
  const toast = document.getElementById('transcript-toast');
  toast.querySelector('.toast-label').textContent = 'dictating';
  toast.querySelector('.toast-text').textContent = 'speak now...';
  toast.classList.add('visible');

  if (this.speechBackend === 'whisper') {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.mediaRecorder = new MediaRecorder(stream, { mimeType: 'audio/webm' });
      this.audioChunks = [];
      this.mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) this.audioChunks.push(e.data);
      };
      this.mediaRecorder.onstop = async () => {
        stream.getTracks().forEach(t => t.stop());
        if (this.audioChunks.length === 0) return;
        const blob = new Blob(this.audioChunks, { type: 'audio/webm' });
        const reader = new FileReader();
        reader.onload = () => {
          const base64 = reader.result.split(',')[1];
          if (this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify({ type: 'transcribe', audio: base64 }));
          }
        };
        reader.readAsDataURL(blob);
        toast.querySelector('.toast-text').textContent = 'transcribing...';
      };
      this.mediaRecorder.start();
    } catch (err) {
      this.showMicToast('Mic permission denied');
      this.finishListening();
    }
  } else {
    // Web Speech API path (existing code)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach(t => t.stop());
    } catch {
      this.showMicToast('Mic permission denied');
      this.isListening = false;
      document.getElementById('mic-btn').classList.remove('listening');
      return;
    }
    this._lastResultIndex = 0;
    try { this.recognition.start(); } catch (err) {
      this.showMicToast('Could not start voice input');
      this.finishListening();
    }
  }
}
```

Modify `stopListening()`:

```js
stopListening() {
  this.isListening = false;
  if (this.speechBackend === 'whisper' && this.mediaRecorder?.state === 'recording') {
    this.mediaRecorder.stop();
  } else if (this.recognition) {
    this.recognition.stop();
  }
}
```

**Step 6: Test and commit**

In Electron: click mic, speak, click mic to stop. Verify transcription appears in textarea. In Chrome browser mode: verify Web Speech API still works as fallback.

```bash
git add server.js public/app.js
git commit -m "feat: add Whisper speech recognition with Web Speech fallback"
```

---

## Task 7: Clean Up Old Visualizer CSS

**Files:**
- Modify: `public/style.css`

**Step 1: Remove mode toggle and vis-meter CSS**

Delete these CSS rules that no longer apply:
- `.vis-mode-toggle` block
- `.vis-mode-btn` block (and hover/active variants)
- `.vis-tags` block
- `.vis-tag` block
- `.vis-tag-dot` block
- `.vis-meter` block
- `.vis-meter-track` block
- `.vis-meter-fill` block

**Step 2: Commit**

```bash
git add public/style.css
git commit -m "chore: remove unused visualizer CSS"
```

---

## Execution Order

| # | Task | Est. |
|---|------|------|
| 1 | Remove running guard | 2 min |
| 2 | Stop button + interrupt | 10 min |
| 3 | Block formatting | 8 min |
| 4 | Enrich callbacks | 5 min |
| 5 | Knowledge graph visualizer | 15 min |
| 6 | Whisper speech recognition | 12 min |
| 7 | Clean up old CSS | 3 min |

Tasks 1-3 are independent and can run in parallel. Task 4 must complete before Task 5. Task 6 is independent. Task 7 depends on Task 5.
