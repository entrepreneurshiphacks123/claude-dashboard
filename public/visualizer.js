/* ──────────────────────────────────────────
   Knowledge Graph Visualizer
   Calm, semantic force-directed graph
   Shows files, searches, commands as nodes
   ────────────────────────────────────────── */

// ═══════════════════════════════════════
//  CONSTANTS
// ═══════════════════════════════════════

const NODE_TYPES = {
  session: { color: [200, 210, 225], baseRadius: 10, label: 'Session' },
  file:    { color: [100, 150, 200], baseRadius: 5,  label: 'File' },
  search:  { color: [190, 155, 80],  baseRadius: 4,  label: 'Search' },
  command: { color: [150, 115, 180], baseRadius: 4,  label: 'Command' },
};

const STATUS_TO_STATE = {
  connecting: 'thinking',
  running: 'processing',
  'needs-input': 'idle',
  'needs-permission': 'idle',
  idle: 'idle',
  exited: 'idle',
};

// ═══════════════════════════════════════
//  KNOWLEDGE GRAPH VISUALIZER
// ═══════════════════════════════════════

class NeuralVisualizer {
  constructor(container) {
    this.container = container;
    this.nodes = new Map();       // id → node
    this.edges = [];              // { source, target, lastActive }
    this.regions = new Map();     // tileId → { state }
    this.currentState = 'idle';
    this.welcomeDismissed = false;

    // Stats for HUD
    this.stats = {
      tokenChars: 0,
      toolCalls: 0,
      filesTouched: new Set(),
    };

    // Create canvas
    this.canvas = document.createElement('canvas');
    this.canvas.id = 'vis-canvas';
    this.ctx = this.canvas.getContext('2d');
    container.prepend(this.canvas);

    this._onResize = () => this._resize();
    this._resize();
    addEventListener('resize', this._onResize);

    // Animation
    this._raf = null;
    this._dirty = false;
    this._burstFrames = 0;
    this._lastIdleRender = 0;
    this._idleTimer = null;
    this._animate = this._animate.bind(this);
    this._scheduleFrame();

    // Auto-dismiss welcome
    setTimeout(() => this.dismissWelcome(), 4000);
  }

  // ── Canvas sizing ──────────────────────

  _resize() {
    const dpr = Math.min(devicePixelRatio, 2);
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.canvas.width = w * dpr;
    this.canvas.height = h * dpr;
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.dpr = dpr;
    this.w = w;
    this.h = h;
  }

  // ── Public API (same as old NeuralVisualizer) ──

  addRegion(tileId) {
    if (this.regions.has(tileId)) return;
    this.regions.set(tileId, { state: 'idle' });

    // Create session hub node
    const nodeId = `session:${tileId}`;
    const count = this.regions.size;
    this._ensureNode(nodeId, 'session', `Session ${count}`, tileId);
    this._touchNode(nodeId);
    this._markDirty();
  }

  removeRegion(tileId) {
    if (!this.regions.has(tileId)) return;
    this.regions.delete(tileId);
    this._removeNodesForTile(tileId);
    this._resolveGlobalState();
    this._markDirty();
  }

  setRegionState(tileId, dashboardStatus) {
    const region = this.regions.get(tileId);
    if (!region) return;
    region.state = STATUS_TO_STATE[dashboardStatus] || 'idle';
    this._resolveGlobalState();
    this._markDirty();
  }

  stimulate(tileId) {
    const nodeId = tileId ? `session:${tileId}` : null;
    if (nodeId && this.nodes.has(nodeId)) {
      this._touchNode(nodeId);
      this._markDirty();
    }
  }

  dismissWelcome() {
    if (this.welcomeDismissed) return;
    this.welcomeDismissed = true;
    const el = document.getElementById('vis-welcome');
    if (el) el.classList.add('hidden');
  }

  setWaveMode() {} // No-op backward compat

  getStats() {
    return {
      neurons: this.nodes.size,
      synapses: this.edges.length,
      regions: this.regions.size,
    };
  }

  // ── Event callbacks (called from app.js) ──

  onToolUse(tileId, toolName, input) {
    this.stats.toolCalls++;
    const sessionNodeId = `session:${tileId}`;
    if (!this.nodes.has(sessionNodeId)) return;

    if (['Read', 'Edit', 'Write'].includes(toolName)) {
      const path = input?.file_path || 'unknown';
      const basename = path.split('/').pop();
      const nodeId = `file:${path}`;
      this._ensureNode(nodeId, 'file', basename, tileId);
      this._ensureEdge(sessionNodeId, nodeId);
      this._touchNode(nodeId);
      this.stats.filesTouched.add(basename);

    } else if (['Grep', 'Glob'].includes(toolName)) {
      const pattern = input?.pattern || input?.glob || toolName;
      const short = pattern.length > 24 ? pattern.slice(0, 22) + '..' : pattern;
      const nodeId = `search:${pattern.slice(0, 60)}`;
      this._ensureNode(nodeId, 'search', short, tileId);
      this._ensureEdge(sessionNodeId, nodeId);
      this._touchNode(nodeId);

    } else if (toolName === 'Bash') {
      const cmd = (input?.command || 'bash').split('\n')[0].slice(0, 40);
      const short = cmd.length > 24 ? cmd.slice(0, 22) + '..' : cmd;
      const nodeId = `cmd:${cmd.slice(0, 60)}`;
      this._ensureNode(nodeId, 'command', short, tileId);
      this._ensureEdge(sessionNodeId, nodeId);
      this._touchNode(nodeId);

    } else {
      // MCP or other tools
      let label = toolName;
      if (toolName.startsWith('mcp__')) {
        const parts = toolName.split('__');
        label = parts[parts.length - 1].replace(/_/g, ' ');
      }
      if (label.length > 24) label = label.slice(0, 22) + '..';
      const nodeId = `cmd:${toolName}`;
      this._ensureNode(nodeId, 'command', label, tileId);
      this._ensureEdge(sessionNodeId, nodeId);
      this._touchNode(nodeId);
    }
    this._markDirty();
  }

  onTextDelta(tileId, length) {
    this.stats.tokenChars += length;
    // Subtle: touch the session node to keep it glowing during output
    const sessionNodeId = `session:${tileId}`;
    const node = this.nodes.get(sessionNodeId);
    if (node) node.lastActive = Date.now();

    // Minimal burst for text deltas (frequent, low-impact)
    this._burstFrames = Math.max(this._burstFrames, 5);
    if (this._idleTimer) {
      clearTimeout(this._idleTimer);
      this._idleTimer = null;
    }
    this._scheduleFrame();
  }

  onToolResult(tileId, success, toolName, input) {
    // Brief brightness bump on the session node
    const sessionNodeId = `session:${tileId}`;
    this._touchNode(sessionNodeId);

    // Also link search results to files if Grep/Glob returned file matches
    // (This creates cross-references in the graph)
    if (['Read', 'Edit', 'Write'].includes(toolName) && input?.file_path) {
      const fileNodeId = `file:${input.file_path}`;
      if (this.nodes.has(fileNodeId)) {
        const node = this.nodes.get(fileNodeId);
        node.success = success;
        this._touchNode(fileNodeId);
      }
    }
    this._markDirty();
  }

  // ── Node/edge management ──────────────

  _ensureNode(id, type, label, tileId) {
    if (this.nodes.has(id)) return this.nodes.get(id);

    // Position near the session node or center
    const sessionNode = this.nodes.get(`session:${tileId}`);
    const cx = sessionNode ? sessionNode.x : this.w / 2;
    const cy = sessionNode ? sessionNode.y : this.h / 2;
    const angle = Math.random() * Math.PI * 2;
    const dist = 30 + Math.random() * 40;

    const node = {
      id,
      type,
      label,
      tileId,
      x: cx + Math.cos(angle) * dist,
      y: cy + Math.sin(angle) * dist,
      vx: 0,
      vy: 0,
      interactions: 0,
      lastActive: Date.now(),
      success: null,
    };
    this.nodes.set(id, node);
    return node;
  }

  _ensureEdge(sourceId, targetId) {
    // Check if edge already exists
    const exists = this.edges.some(e =>
      (e.source === sourceId && e.target === targetId) ||
      (e.source === targetId && e.target === sourceId)
    );
    if (exists) {
      // Update lastActive on existing edge
      const edge = this.edges.find(e =>
        (e.source === sourceId && e.target === targetId) ||
        (e.source === targetId && e.target === sourceId)
      );
      if (edge) edge.lastActive = Date.now();
      return;
    }
    this.edges.push({ source: sourceId, target: targetId, lastActive: Date.now() });
  }

  _touchNode(id) {
    const node = this.nodes.get(id);
    if (!node) return;
    node.interactions++;
    node.lastActive = Date.now();
  }

  _removeNodesForTile(tileId) {
    const toRemove = [];
    for (const [id, node] of this.nodes) {
      if (node.tileId === tileId) toRemove.push(id);
    }
    for (const id of toRemove) {
      this.nodes.delete(id);
    }
    // Remove orphaned edges
    this.edges = this.edges.filter(e =>
      this.nodes.has(e.source) && this.nodes.has(e.target)
    );
  }

  _resolveGlobalState() {
    const priority = { idle: 0, thinking: 1, processing: 2, eureka: 3 };
    let maxP = 0;
    let maxState = 'idle';
    for (const [, region] of this.regions) {
      const p = priority[region.state] || 0;
      if (p > maxP) { maxP = p; maxState = region.state; }
    }
    this.currentState = maxState;
  }

  // ── Force simulation ──────────────────

  _runForces() {
    const nodes = [...this.nodes.values()];
    if (nodes.length < 2) return;

    const k = 70; // ideal edge length
    const gravity = 0.008;
    const damping = 0.88;
    const cx = this.w / 2;
    const cy = this.h / 2;

    // Repulsion between all node pairs
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i];
        const b = nodes[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy));
        const force = (k * k) / (dist * dist) * 0.5;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        a.vx -= fx;
        a.vy -= fy;
        b.vx += fx;
        b.vy += fy;
      }
    }

    // Attraction along edges
    for (const edge of this.edges) {
      const a = this.nodes.get(edge.source);
      const b = this.nodes.get(edge.target);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy));
      const force = (dist - k) * 0.003;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      a.vx += fx;
      a.vy += fy;
      b.vx -= fx;
      b.vy -= fy;
    }

    // Center gravity + apply
    for (const node of nodes) {
      const grav = node.type === 'session' ? gravity * 3 : gravity;
      node.vx += (cx - node.x) * grav;
      node.vy += (cy - node.y) * grav;
      node.vx *= damping;
      node.vy *= damping;
      node.x += node.vx;
      node.y += node.vy;

      // Boundary padding
      const pad = 24;
      node.x = Math.max(pad, Math.min(this.w - pad, node.x));
      node.y = Math.max(pad, Math.min(this.h - pad, node.y));
    }
  }

  // ── Rendering ─────────────────────────

  _draw() {
    const ctx = this.ctx;
    const dpr = this.dpr;
    const now = Date.now();

    ctx.save();
    ctx.scale(dpr, dpr);

    // Clear
    ctx.fillStyle = '#020308';
    ctx.fillRect(0, 0, this.w, this.h);

    // Draw edges
    for (const edge of this.edges) {
      const a = this.nodes.get(edge.source);
      const b = this.nodes.get(edge.target);
      if (!a || !b) continue;

      const age = (now - edge.lastActive) / 1000;
      const opacity = Math.max(0.03, 0.15 - age * 0.02);

      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = `rgba(80, 120, 160, ${opacity})`;
      ctx.lineWidth = 0.5;
      ctx.stroke();
    }

    // Draw nodes
    for (const node of this.nodes.values()) {
      const typeInfo = NODE_TYPES[node.type];
      const age = (now - node.lastActive) / 1000;
      const activity = Math.max(0, 1 - age / 6); // fade over 6 seconds

      // Radius: base + log(interactions)
      const radius = typeInfo.baseRadius + Math.min(6, Math.log2(node.interactions + 1) * 1.5);

      // Color: interpolate from active to dim
      const [r, g, b] = typeInfo.color;
      const activeOpacity = 0.15 + activity * 0.65;
      const dimOpacity = 0.12;
      const nodeOpacity = Math.max(dimOpacity, activeOpacity);

      // Subtle glow for recently active nodes
      if (activity > 0.2) {
        const glowRadius = radius + 3 + activity * 6;
        const grd = ctx.createRadialGradient(node.x, node.y, radius * 0.5, node.x, node.y, glowRadius);
        grd.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${activity * 0.08})`);
        grd.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
        ctx.beginPath();
        ctx.arc(node.x, node.y, glowRadius, 0, Math.PI * 2);
        ctx.fillStyle = grd;
        ctx.fill();
      }

      // Node body
      ctx.beginPath();
      ctx.arc(node.x, node.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${nodeOpacity})`;
      ctx.fill();

      // Label for active or frequently used nodes
      if (node.interactions > 1 || activity > 0.4) {
        ctx.font = `${9}px -apple-system, "SF Pro Text", system-ui, sans-serif`;
        const labelOpacity = Math.max(0.2, Math.min(0.55, activity * 0.5 + 0.15));
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${labelOpacity})`;
        ctx.textAlign = 'center';
        ctx.fillText(node.label, node.x, node.y + radius + 11);
      }
    }

    // HUD
    this._drawHUD(ctx, now);

    ctx.restore();
  }

  _drawHUD(ctx, now) {
    const x = 12;
    let y = this.h - 10;

    ctx.font = '10px "Share Tech Mono", monospace';
    ctx.textAlign = 'left';

    // Files
    const fileCount = this.stats.filesTouched.size;
    ctx.fillStyle = `rgba(100, 150, 200, ${fileCount > 0 ? 0.45 : 0.2})`;
    ctx.fillText(`FILES  ${fileCount}`, x, y);
    y -= 15;

    // Tools
    ctx.fillStyle = `rgba(150, 115, 180, ${this.stats.toolCalls > 0 ? 0.45 : 0.2})`;
    ctx.fillText(`TOOLS  ${this.stats.toolCalls}`, x, y);
    y -= 15;

    // Tokens (rough estimate: ~4 chars per token)
    const tokenK = (this.stats.tokenChars / 4 / 1000).toFixed(1);
    ctx.fillStyle = `rgba(200, 210, 225, ${this.stats.tokenChars > 0 ? 0.45 : 0.2})`;
    ctx.fillText(`TOKENS ~${tokenK}k`, x, y);
    y -= 15;

    // State indicator
    const stateColors = {
      idle: [60, 180, 80],
      thinking: [80, 155, 240],
      processing: [80, 155, 240],
      eureka: [220, 220, 255],
    };
    const [sr, sg, sb] = stateColors[this.currentState] || [100, 100, 100];
    const stateOpacity = this.currentState === 'idle' ? 0.3 : 0.55;
    ctx.fillStyle = `rgba(${sr}, ${sg}, ${sb}, ${stateOpacity})`;
    ctx.fillText(this.currentState.toUpperCase(), x, y);

    // Small dot before state
    ctx.beginPath();
    ctx.arc(x - 6, y - 3, 2, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${sr}, ${sg}, ${sb}, ${stateOpacity + 0.15})`;
    ctx.fill();

    // Node/edge count (top-right, very subtle)
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(100, 120, 140, 0.2)';
    ctx.fillText(`${this.nodes.size} nodes  ${this.edges.length} edges`, this.w - 12, 18);
  }

  // ── Animation loop ────────────────────

  _animate(now) {
    this._raf = null;

    if (this._burstFrames > 0) {
      this._runForces();
      this._draw();
      this._burstFrames--;
      this._scheduleFrame();
    } else {
      if (!now || now - this._lastIdleRender > 2000) {
        this._draw();
        this._lastIdleRender = now || Date.now();
      }
      this._idleTimer = setTimeout(() => this._scheduleFrame(), 2000);
    }
  }

  _scheduleFrame() {
    if (!this._raf) {
      this._raf = requestAnimationFrame(this._animate);
    }
  }

  _markDirty() {
    this._burstFrames = 60;
    if (this._idleTimer) {
      clearTimeout(this._idleTimer);
      this._idleTimer = null;
    }
    this._scheduleFrame();
  }
}
