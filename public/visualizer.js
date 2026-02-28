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
    const idx = this.sessionNodes.size;
    node.pos.set(idx * 100 - (this.sessionNodes.size > 0 ? 50 : 0), 0, 0);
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
    for (const [id] of this.nodes) {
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
