/* ──────────────────────────────────────────
   Neural Cortex Visualizer
   4D neural network rendered as a Three.js background
   Driven by dashboard session activity
   ────────────────────────────────────────── */

// ═══════════════════════════════════════
//  STATE DEFINITIONS
// ═══════════════════════════════════════
const VIS_STATES = {
  idle:       { intensity: 0.12, speed: 0.15, glow: 0.2,  fireRate: 0.002, neuronCap: 250,  synapseDist: 60,  wDrift: 0.0003, coreScale: 1.0 },
  thinking:   { intensity: 0.40, speed: 0.40, glow: 0.5,  fireRate: 0.008, neuronCap: 400,  synapseDist: 75,  wDrift: 0.0008, coreScale: 1.15 },
  processing: { intensity: 0.72, speed: 0.80, glow: 0.8,  fireRate: 0.020, neuronCap: 600,  synapseDist: 90,  wDrift: 0.0018, coreScale: 1.35 },
  eureka:     { intensity: 1.00, speed: 1.40, glow: 1.0,  fireRate: 0.040, neuronCap: 900,  synapseDist: 110, wDrift: 0.0035, coreScale: 1.6  }
};

const VIS_PALETTES = [
  { name: 'Cortex',     color: null, hex: '#4db3ff' },
  { name: 'Limbic',     color: null, hex: '#b366ff' },
  { name: 'Cerebellum', color: null, hex: '#ff8c4d' },
  { name: 'Thalamus',   color: null, hex: '#4dffb3' },
  { name: 'Amygdala',   color: null, hex: '#ff4d8c' },
  { name: 'Hippocampus',color: null, hex: '#ffd940' },
];

const STATE_PRIORITY = { idle: 0, thinking: 1, processing: 2, eureka: 3 };

// Map dashboard tile status → visualizer state
const STATUS_TO_VIS = {
  connecting: 'thinking',
  running: 'processing',
  'needs-input': 'idle',
  idle: 'idle',
  exited: 'idle',
};

// ═══════════════════════════════════════
//  4D MATH
// ═══════════════════════════════════════
let wPhase = 0;

function project4Dto3D(x, y, z, w) {
  const cosW = Math.cos(wPhase);
  const sinW = Math.sin(wPhase);
  const z2 = z * cosW - w * sinW;
  const w2 = z * sinW + w * cosW;
  const scale = 2.0 / (2.0 + w2 * 0.3);
  return { x: x * scale, y: y * scale, z: z2 * scale, w4: w2, scale };
}

function visLerp(a, b, t) { return a + (b - a) * t; }

// ═══════════════════════════════════════
//  NEURON
// ═══════════════════════════════════════
class Neuron {
  constructor(hub, isCore = false) {
    this.hub = hub;
    this.isCore = isCore;
    const spread = isCore ? 15 : 140;
    this.x4 = (Math.random() - 0.5) * spread;
    this.y4 = (Math.random() - 0.5) * spread;
    this.z4 = (Math.random() - 0.5) * spread;
    this.w4 = (Math.random() - 0.5) * spread * 0.8;
    this.vx = (Math.random() - 0.5) * 0.1;
    this.vy = (Math.random() - 0.5) * 0.1;
    this.vz = (Math.random() - 0.5) * 0.1;
    this.vw = (Math.random() - 0.5) * 0.08;
    this.orbitAngle = Math.random() * Math.PI * 2;
    this.orbitTilt = (Math.random() - 0.5) * Math.PI;
    this.orbitRadius = isCore ? 5 + Math.random() * 10 : 30 + Math.random() * 120;
    this.orbitSpeed = (Math.random() - 0.5) * 0.006;
    this.age = 0;
    this.maxLife = isCore ? Infinity : 400 + Math.random() * 800;
    this.life = 1;
    this.pulsePhase = Math.random() * Math.PI * 2;
    this.mesh = null;
    this.glowMesh = null;
    this.projected = { x: 0, y: 0, z: 0, w4: 0, scale: 1 };
  }

  init() {
    const geo = new THREE.SphereGeometry(0.5, 4, 4);
    const mat = new THREE.MeshBasicMaterial({
      color: this.hub.palette.color, transparent: true, opacity: 0.8
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.hub.group.add(this.mesh);

    const spriteMat = new THREE.SpriteMaterial({
      color: this.hub.palette.color, transparent: true, opacity: 0.15,
      blending: THREE.AdditiveBlending
    });
    this.glowMesh = new THREE.Sprite(spriteMat);
    this.glowMesh.scale.set(6, 6, 1);
    this.hub.group.add(this.glowMesh);
  }

  update(time, params) {
    this.age++;
    if (!this.isCore) {
      this.life = Math.max(0, 1 - this.age / this.maxLife);
      if (this.life <= 0) return false;
    }
    this.orbitAngle += this.orbitSpeed * params.speed;
    const tx = Math.cos(this.orbitAngle) * Math.cos(this.orbitTilt) * this.orbitRadius;
    const ty = Math.sin(this.orbitAngle) * this.orbitRadius;
    const tz = Math.cos(this.orbitAngle) * Math.sin(this.orbitTilt) * this.orbitRadius * 0.6;
    const tw = Math.sin(this.orbitAngle * 0.7) * this.orbitRadius * 0.4;
    this.vx += (tx - this.x4) * 0.001 * params.speed;
    this.vy += (ty - this.y4) * 0.001 * params.speed;
    this.vz += (tz - this.z4) * 0.001 * params.speed;
    this.vw += (tw - this.w4) * 0.001 * params.speed;
    const turb = params.intensity * 0.04;
    this.vx += (Math.random() - 0.5) * turb;
    this.vy += (Math.random() - 0.5) * turb;
    this.vz += (Math.random() - 0.5) * turb;
    this.vw += (Math.random() - 0.5) * turb * 0.7;
    this.vx *= 0.97; this.vy *= 0.97; this.vz *= 0.97; this.vw *= 0.97;
    this.x4 += this.vx; this.y4 += this.vy; this.z4 += this.vz; this.w4 += this.vw;
    this.projected = project4Dto3D(this.x4, this.y4, this.z4, this.w4);

    if (this.mesh) {
      this.mesh.position.set(this.projected.x, this.projected.y, this.projected.z);
      const pulse = Math.sin(time * 0.003 * params.speed + this.pulsePhase) * 0.3 + 0.7;
      const s = (0.3 + this.projected.scale * 0.4) * (this.isCore ? 1.5 : 1) * pulse;
      this.mesh.scale.setScalar(s);
      this.mesh.material.opacity = this.life * (0.5 + params.glow * 0.5) * this.projected.scale;
      this.glowMesh.position.copy(this.mesh.position);
      const glowSize = (3 + params.intensity * 10) * this.projected.scale * pulse;
      this.glowMesh.scale.set(glowSize, glowSize, 1);
      this.glowMesh.material.opacity = this.life * params.glow * 0.12 * this.projected.scale;
    }
    return true;
  }

  destroy() {
    if (this.mesh) {
      this.hub.group.remove(this.mesh);
      this.hub.group.remove(this.glowMesh);
      this.mesh.geometry.dispose();
      this.mesh.material.dispose();
      this.glowMesh.material.dispose();
    }
  }
}

// ═══════════════════════════════════════
//  SYNAPSE FIRE
// ═══════════════════════════════════════
class SynapseFire {
  constructor(hub, from, to, params) {
    this.hub = hub;
    this.from = from;
    this.to = to;
    this.t = 0;
    this.speed = 0.006 + Math.random() * 0.012;
    const mat = new THREE.SpriteMaterial({
      color: hub.palette.color, transparent: true, opacity: 0.6,
      blending: THREE.AdditiveBlending
    });
    this.sprite = new THREE.Sprite(mat);
    this.sprite.scale.set(2, 2, 1);
    hub.group.add(this.sprite);
  }

  update(params) {
    this.t += this.speed * params.speed * 1.5;
    if (this.t >= 1) return false;
    const alpha = Math.sin(this.t * Math.PI);
    const fp = this.from.projected, tp = this.to.projected;
    this.sprite.position.set(
      fp.x + (tp.x - fp.x) * this.t,
      fp.y + (tp.y - fp.y) * this.t,
      fp.z + (tp.z - fp.z) * this.t
    );
    const s = (1.5 + params.intensity * 3) * alpha;
    this.sprite.scale.set(s, s, 1);
    this.sprite.material.opacity = alpha * (0.3 + params.glow * 0.5);
    return true;
  }

  destroy() {
    this.hub.group.remove(this.sprite);
    this.sprite.material.dispose();
  }
}

// ═══════════════════════════════════════
//  BRAIN HUB (region)
// ═══════════════════════════════════════
class BrainHub {
  constructor(scene, position, paletteIdx) {
    this.scene = scene;
    this.palette = VIS_PALETTES[paletteIdx % VIS_PALETTES.length];
    this.paletteIdx = paletteIdx;
    this.group = new THREE.Group();
    this.group.position.copy(position);
    this.targetPos = position.clone();
    scene.add(this.group);
    this.neurons = [];
    this.fires = [];
    this.synapseLines = null;

    // Core glow
    const coreMat = new THREE.MeshBasicMaterial({
      color: this.palette.color, transparent: true, opacity: 0.04,
      blending: THREE.AdditiveBlending
    });
    this.coreMesh = new THREE.Mesh(new THREE.SphereGeometry(8, 16, 16), coreMat);
    this.group.add(this.coreMesh);

    // Aura
    const auraMat = new THREE.SpriteMaterial({
      color: this.palette.color, transparent: true, opacity: 0.06,
      blending: THREE.AdditiveBlending
    });
    this.aura = new THREE.Sprite(auraMat);
    this.aura.scale.set(80, 80, 1);
    this.group.add(this.aura);

    // Rings
    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(45, 46, 64),
      new THREE.MeshBasicMaterial({ color: this.palette.color, transparent: true, opacity: 0.05, side: THREE.DoubleSide, blending: THREE.AdditiveBlending })
    );
    this.group.add(this.ring);
    this.ring2 = new THREE.Mesh(
      new THREE.RingGeometry(65, 66, 64),
      new THREE.MeshBasicMaterial({ color: this.palette.color, transparent: true, opacity: 0.03, side: THREE.DoubleSide, blending: THREE.AdditiveBlending })
    );
    this.ring2.rotation.x = Math.PI * 0.4;
    this.ring2.rotation.y = Math.PI * 0.2;
    this.group.add(this.ring2);

    // Synapse line material
    this.synapseMat = new THREE.LineBasicMaterial({
      color: this.palette.color, transparent: true, opacity: 0.06,
      blending: THREE.AdditiveBlending
    });

    // Initial neurons
    for (let i = 0; i < 5; i++) {
      const n = new Neuron(this, true);
      n.init();
      this.neurons.push(n);
    }
    for (let i = 0; i < 200; i++) {
      const n = new Neuron(this);
      n.init();
      this.neurons.push(n);
    }
  }

  update(time, params) {
    this.group.position.lerp(this.targetPos, 0.02);

    // Core breathing
    const breath = Math.sin(time * 0.0015 + this.paletteIdx * 2) * 0.3 + 1;
    this.coreMesh.scale.setScalar(params.coreScale * breath);
    this.coreMesh.material.opacity = 0.03 + params.glow * 0.06;
    this.aura.scale.setScalar(60 + params.intensity * 60);
    this.aura.material.opacity = 0.04 + params.intensity * 0.08;

    // Rings rotate
    this.ring.rotation.z += 0.001 * params.speed;
    this.ring.rotation.x += 0.0005 * params.speed;
    this.ring.material.opacity = 0.03 + params.glow * 0.05;
    this.ring2.rotation.z -= 0.0007 * params.speed;
    this.ring2.material.opacity = 0.02 + params.glow * 0.04;

    // Spawn neurons
    const cap = Math.floor(params.neuronCap);
    if (this.neurons.length < cap && Math.random() < params.fireRate * 3) {
      const n = new Neuron(this);
      n.init();
      this.neurons.push(n);
    }

    // Update neurons
    const dead = [];
    this.neurons = this.neurons.filter(n => {
      if (n.update(time, params)) return true;
      dead.push(n);
      return false;
    });
    dead.forEach(n => n.destroy());

    // Synapse lines
    if (this.synapseLines) {
      this.group.remove(this.synapseLines);
      this.synapseLines.geometry.dispose();
      this.synapseLines = null;
    }
    const linePoints = [];
    let synCount = 0;
    const dist2 = params.synapseDist * params.synapseDist;
    for (let i = 0; i < this.neurons.length; i++) {
      const a = this.neurons[i];
      for (let j = i + 1; j < this.neurons.length; j++) {
        const b = this.neurons[j];
        const dx = a.projected.x - b.projected.x;
        const dy = a.projected.y - b.projected.y;
        const dz = a.projected.z - b.projected.z;
        if (dx*dx + dy*dy + dz*dz < dist2) {
          linePoints.push(
            new THREE.Vector3(a.projected.x, a.projected.y, a.projected.z),
            new THREE.Vector3(b.projected.x, b.projected.y, b.projected.z)
          );
          synCount++;
          if (Math.random() < params.fireRate * 0.15 && this.fires.length < 80) {
            this.fires.push(new SynapseFire(this, a, b, params));
          }
          if (synCount > 3000) break;
        }
      }
      if (synCount > 3000) break;
    }

    if (linePoints.length > 0) {
      this.synapseMat.opacity = 0.02 + params.intensity * 0.3;
      this.synapseLines = new THREE.LineSegments(
        new THREE.BufferGeometry().setFromPoints(linePoints),
        this.synapseMat
      );
      this.group.add(this.synapseLines);
    }

    // Update fires
    const deadFires = [];
    this.fires = this.fires.filter(f => {
      if (f.update(params)) return true;
      deadFires.push(f);
      return false;
    });
    deadFires.forEach(f => f.destroy());

    return { neurons: this.neurons.length, synapses: synCount };
  }

  destroy() {
    // Clean up all neurons and fires
    this.neurons.forEach(n => n.destroy());
    this.fires.forEach(f => f.destroy());
    if (this.synapseLines) {
      this.group.remove(this.synapseLines);
      this.synapseLines.geometry.dispose();
    }
    this.scene.remove(this.group);
  }
}

// ═══════════════════════════════════════
//  NEURAL VISUALIZER (main class)
// ═══════════════════════════════════════
class NeuralVisualizer {
  constructor(container) {
    this.container = container;

    // Initialize Three.js color objects for palettes
    VIS_PALETTES[0].color = new THREE.Color(0.3, 0.7, 1.0);
    VIS_PALETTES[1].color = new THREE.Color(0.7, 0.4, 1.0);
    VIS_PALETTES[2].color = new THREE.Color(1.0, 0.55, 0.3);
    VIS_PALETTES[3].color = new THREE.Color(0.3, 1.0, 0.7);
    VIS_PALETTES[4].color = new THREE.Color(1.0, 0.3, 0.55);
    VIS_PALETTES[5].color = new THREE.Color(1.0, 0.85, 0.25);

    this.regions = new Map(); // tileId → { hub, state }
    this.hubs = [];
    this.paletteCounter = 0;
    this.frame = 0;

    // State params (lerped)
    this.params = { ...VIS_STATES.idle, linkAlpha: VIS_STATES.idle.intensity };
    this.target = { ...VIS_STATES.idle, linkAlpha: VIS_STATES.idle.intensity };
    this.currentState = 'idle';

    // Conduit state
    this.conduitLines = null;
    this.conduitMat = null;
    this.conduitParticles = [];

    // Welcome sequence timer
    this.welcomeDismissed = false;

    this.initScene();
    this.initDust();
    this.initCamera();
    this.animate = this.animate.bind(this);
    requestAnimationFrame(this.animate);

    // Auto-dismiss welcome after 4s
    setTimeout(() => this.dismissWelcome(), 4000);
  }

  initScene() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x020308, 0.0008);

    this.camera = new THREE.PerspectiveCamera(60, w / h, 1, 5000);
    this.camera.position.set(0, 0, 500);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setClearColor(0x020308, 1);

    // Insert canvas into container
    const canvas = this.renderer.domElement;
    canvas.id = 'vis-canvas';
    this.container.prepend(canvas);

    // Conduit material
    this.conduitMat = new THREE.LineBasicMaterial({
      color: 0x4488cc, transparent: true, opacity: 0.04,
      blending: THREE.AdditiveBlending
    });

    // Resize handler — uses container dimensions
    this._onResize = () => {
      const cw = this.container.clientWidth;
      const ch = this.container.clientHeight;
      this.camera.aspect = cw / ch;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(cw, ch);
    };
    addEventListener('resize', this._onResize);

    // Camera drag
    this.camTheta = 0;
    this.camPhi = Math.PI * 0.45;
    this.camDist = 500;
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
      this.camDist = Math.max(200, Math.min(1200, this.camDist + e.deltaY * 0.5));
    });

    // Click to stimulate
    canvas.addEventListener('click', e => {
      if (Math.abs(e.clientX - this.dragStart.x) > 5 || Math.abs(e.clientY - this.dragStart.y) > 5) return;
      this.stimulate();
    });
  }

  initDust() {
    const count = 2000;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos[i*3]   = (Math.random() - 0.5) * 2500;
      pos[i*3+1] = (Math.random() - 0.5) * 2500;
      pos[i*3+2] = (Math.random() - 0.5) * 2500;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.dustMat = new THREE.PointsMaterial({
      color: 0x445566, size: 0.8, transparent: true, opacity: 0.3,
      blending: THREE.AdditiveBlending, sizeAttenuation: true
    });
    this.dustField = new THREE.Points(geo, this.dustMat);
    this.scene.add(this.dustField);
  }

  initCamera() {
    // Defaults set in initScene
  }

  // ── Public API ────────────────────────

  addRegion(tileId) {
    if (this.regions.has(tileId)) return;
    if (this.hubs.length >= 6) return;

    const positions = this.getHubPositions(this.hubs.length + 1);
    const hub = new BrainHub(this.scene, positions[positions.length - 1], this.paletteCounter);
    this.paletteCounter++;
    this.hubs.push(hub);
    this.regions.set(tileId, { hub, state: 'idle' });
    this.repositionHubs();
    this.updateTags();
  }

  removeRegion(tileId) {
    const region = this.regions.get(tileId);
    if (!region) return;
    const idx = this.hubs.indexOf(region.hub);
    if (idx !== -1) {
      this.hubs.splice(idx, 1);
      region.hub.destroy();
    }
    this.regions.delete(tileId);
    this.repositionHubs();
    this.updateTags();
    this.resolveGlobalState();
  }

  setRegionState(tileId, dashboardStatus) {
    const region = this.regions.get(tileId);
    if (!region) return;
    region.state = STATUS_TO_VIS[dashboardStatus] || 'idle';
    this.resolveGlobalState();
  }

  stimulate(tileId) {
    let hub;
    if (tileId) {
      const region = this.regions.get(tileId);
      if (region) hub = region.hub;
    }
    if (!hub && this.hubs.length > 0) {
      hub = this.hubs[Math.floor(Math.random() * this.hubs.length)];
    }
    if (!hub) return;
    for (let i = 0; i < 30; i++) {
      const n = new Neuron(hub);
      n.orbitRadius = 20 + Math.random() * 60;
      n.maxLife = 100 + Math.random() * 200;
      n.init();
      hub.neurons.push(n);
    }
  }

  getStats() {
    return { neurons: this._totalN, synapses: this._totalS, regions: this.hubs.length };
  }

  dismissWelcome() {
    if (this.welcomeDismissed) return;
    this.welcomeDismissed = true;
    const el = document.getElementById('vis-welcome');
    if (el) {
      el.classList.add('hidden');
    }
  }

  // ── Internal ──────────────────────────

  resolveGlobalState() {
    let maxPriority = 0;
    let maxState = 'idle';
    for (const [, region] of this.regions) {
      const p = STATE_PRIORITY[region.state] || 0;
      if (p > maxPriority) {
        maxPriority = p;
        maxState = region.state;
      }
    }
    if (maxState !== this.currentState) {
      this.currentState = maxState;
      const base = VIS_STATES[maxState];
      this.target = { ...base, linkAlpha: base.intensity };
    }
    this.updateStateHUD();
  }

  getHubPositions(count) {
    const spread = 320;
    const positions = [];
    if (count === 1) {
      positions.push(new THREE.Vector3(0, 0, 0));
    } else if (count === 2) {
      positions.push(new THREE.Vector3(-spread, 0, 0));
      positions.push(new THREE.Vector3(spread, 0, 0));
    } else if (count === 3) {
      positions.push(new THREE.Vector3(0, spread * 0.6, -spread * 0.3));
      positions.push(new THREE.Vector3(-spread * 0.9, -spread * 0.4, spread * 0.2));
      positions.push(new THREE.Vector3(spread * 0.9, -spread * 0.4, spread * 0.2));
    } else if (count === 4) {
      positions.push(new THREE.Vector3(0, spread * 0.8, 0));
      positions.push(new THREE.Vector3(-spread * 0.8, -spread * 0.4, -spread * 0.5));
      positions.push(new THREE.Vector3(spread * 0.8, -spread * 0.4, -spread * 0.5));
      positions.push(new THREE.Vector3(0, -spread * 0.4, spread * 0.8));
    } else {
      for (let i = 0; i < count; i++) {
        const phi = Math.acos(1 - 2 * (i + 0.5) / count);
        const theta = Math.PI * (1 + Math.sqrt(5)) * i;
        positions.push(new THREE.Vector3(
          Math.sin(phi) * Math.cos(theta) * spread,
          Math.sin(phi) * Math.sin(theta) * spread,
          Math.cos(phi) * spread * 0.7
        ));
      }
    }
    return positions;
  }

  repositionHubs() {
    const positions = this.getHubPositions(this.hubs.length);
    this.hubs.forEach((h, i) => {
      if (positions[i]) h.targetPos.copy(positions[i]);
    });
  }

  updateConduits(time) {
    if (this.conduitLines) {
      this.scene.remove(this.conduitLines);
      this.conduitLines.geometry.dispose();
      this.conduitLines = null;
    }
    this.conduitParticles.forEach(p => { this.scene.remove(p); p.material.dispose(); });
    this.conduitParticles = [];

    if (this.hubs.length < 2) return;

    const points = [];
    const p = this.params;
    for (let i = 0; i < this.hubs.length; i++) {
      for (let j = i + 1; j < this.hubs.length; j++) {
        const a = this.hubs[i].group.position;
        const b = this.hubs[j].group.position;
        const segs = 20;
        for (let s = 0; s < segs; s++) {
          const t1 = s / segs, t2 = (s + 1) / segs;
          const wave1 = Math.sin(time * 0.002 + t1 * 6) * (5 + p.intensity * 15);
          const wave2 = Math.sin(time * 0.002 + t2 * 6) * (5 + p.intensity * 15);
          const up1 = Math.cos(time * 0.0015 + t1 * 4) * wave1;
          const up2 = Math.cos(time * 0.0015 + t2 * 4) * wave2;
          points.push(
            new THREE.Vector3(a.x + (b.x - a.x) * t1 + wave1 * 0.3, a.y + (b.y - a.y) * t1 + up1, a.z + (b.z - a.z) * t1 + wave1 * 0.5),
            new THREE.Vector3(a.x + (b.x - a.x) * t2 + wave2 * 0.3, a.y + (b.y - a.y) * t2 + up2, a.z + (b.z - a.z) * t2 + wave2 * 0.5)
          );
        }

        // Data packets
        const pktCount = Math.floor(p.intensity * 6);
        for (let pk = 0; pk < pktCount; pk++) {
          const t = ((time * 0.0003 * (1 + p.speed) + pk / pktCount) % 1);
          const wave = Math.sin(time * 0.002 + t * 6) * (5 + p.intensity * 15);
          const up = Math.cos(time * 0.0015 + t * 4) * wave;
          const cA = this.hubs[i].palette.color, cB = this.hubs[j].palette.color;
          const blended = new THREE.Color().lerpColors(cA, cB, t);
          const mat = new THREE.SpriteMaterial({
            color: blended, transparent: true,
            opacity: 0.3 + p.intensity * 0.4,
            blending: THREE.AdditiveBlending
          });
          const sprite = new THREE.Sprite(mat);
          sprite.position.set(
            a.x + (b.x - a.x) * t + wave * 0.3,
            a.y + (b.y - a.y) * t + up,
            a.z + (b.z - a.z) * t + wave * 0.5
          );
          const sz = 1 + p.intensity * 2;
          sprite.scale.set(sz, sz, 1);
          this.scene.add(sprite);
          this.conduitParticles.push(sprite);
        }
      }
    }

    if (points.length > 0) {
      this.conduitMat.opacity = 0.02 + p.intensity * 0.05;
      this.conduitLines = new THREE.LineSegments(
        new THREE.BufferGeometry().setFromPoints(points),
        this.conduitMat
      );
      this.scene.add(this.conduitLines);
    }
  }

  lerpParams() {
    for (const k in this.params) {
      this.params[k] = visLerp(this.params[k], this.target[k], 0.03);
    }
  }

  updateTags() {
    const el = document.getElementById('vis-tags');
    if (!el) return;
    el.innerHTML = '';
    this.hubs.forEach(h => {
      const tag = document.createElement('span');
      tag.className = 'vis-tag';
      tag.style.borderColor = h.palette.hex + '55';
      tag.style.color = h.palette.hex;
      tag.style.background = h.palette.hex + '0a';
      tag.innerHTML = `<span class="vis-tag-dot" style="background:${h.palette.hex}"></span>${h.palette.name}`;
      el.appendChild(tag);
    });
  }

  updateStateHUD() {
    const label = document.getElementById('vis-state');
    const dot = document.getElementById('vis-dot');
    if (!label) return;
    label.textContent = this.currentState.toUpperCase();
    const colors = { idle: '#4a9edc', thinking: '#64c8ff', processing: '#8c78ff', eureka: '#ffc850' };
    if (dot) {
      dot.style.color = colors[this.currentState];
      dot.style.background = colors[this.currentState];
    }
  }

  updateHUD() {
    const nEl = document.getElementById('vis-neurons');
    const sEl = document.getElementById('vis-synapses');
    if (nEl) nEl.textContent = this._totalN || 0;
    if (sEl) sEl.textContent = this._totalS || 0;

    // Load meter
    const fill = document.getElementById('vis-meter-fill');
    if (fill) {
      const load = Math.min(1, this.params.intensity * (0.6 + this.hubs.length * 0.25));
      const pct = Math.round(load * 100);
      fill.style.height = pct + '%';
      let r, g, b;
      if (load < 0.3) { r = 60; g = 140 + load * 350; b = 220; }
      else if (load < 0.6) { const t = (load-0.3)/0.3; r = 60+t*180; g = 250; b = 220-t*140; }
      else { const t = (load-0.6)/0.4; r = 240+t*15; g = 250-t*150; b = 80-t*40; }
      fill.style.background = `linear-gradient(to top, rgba(${r},${g},${b},0.25), rgba(${r},${g},${b},0.7))`;
      fill.style.boxShadow = `0 0 ${6+load*16}px rgba(${r},${g},${b},${0.15+load*0.4})`;
    }
  }

  animate(time) {
    requestAnimationFrame(this.animate);
    this.frame++;
    this.lerpParams();

    // 4D W-axis rotation
    wPhase += this.params.wDrift;

    // Camera orbit
    if (!this.dragging) this.camTheta += 0.0006 * (1 + this.params.speed * 0.3);
    this.camera.position.set(
      Math.sin(this.camTheta) * Math.sin(this.camPhi) * this.camDist,
      Math.cos(this.camPhi) * this.camDist,
      Math.cos(this.camTheta) * Math.sin(this.camPhi) * this.camDist
    );
    this.camera.lookAt(0, 0, 0);

    // Dust drift
    this.dustField.rotation.y += 0.00005;
    this.dustField.rotation.x += 0.00002;
    this.dustMat.opacity = 0.15 + this.params.intensity * 0.2;

    // Update hubs
    let totalN = 0, totalS = 0;
    this.hubs.forEach(h => {
      const stats = h.update(time, this.params);
      totalN += stats.neurons;
      totalS += stats.synapses;
    });
    this._totalN = totalN;
    this._totalS = totalS;

    this.updateConduits(time);
    this.renderer.render(this.scene, this.camera);

    // HUD update every 8 frames
    if (this.frame % 8 === 0) {
      this.updateHUD();
    }
  }
}
