/* ──────────────────────────────────────────
   Neural Cortex Visualizer v4
   Soft glowing orbs — one per conversation
   Energy trails between hubs, particle clouds
   ────────────────────────────────────────── */

// ═══════════════════════════════════════
//  CONSTANTS
// ═══════════════════════════════════════

const VIS_STATES = {
  idle:       { intensity: 0.25, speed: 0.3,  glow: 0.4,  fireRate: 0.005, coreScale: 1.0 },
  thinking:   { intensity: 0.45, speed: 0.5,  glow: 0.55, fireRate: 0.010, coreScale: 1.15 },
  processing: { intensity: 0.75, speed: 0.9,  glow: 0.8,  fireRate: 0.025, coreScale: 1.35 },
  eureka:     { intensity: 1.00, speed: 1.5,  glow: 1.0,  fireRate: 0.045, coreScale: 1.6 },
};

const STATE_PRIORITY = { idle: 0, thinking: 1, processing: 2, eureka: 3 };

const STATUS_TO_VIS = {
  connecting: 'thinking',
  running: 'processing',
  'needs-input': 'idle',
  idle: 'idle',
  exited: 'idle',
};

const HUB_COLORS = [
  '#00ccff', '#00aaff', '#00eeff', '#3399ff', '#00ddbb', '#55bbff',
];

function visLerp(a, b, t) { return a + (b - a) * t; }

// ── Shared radial gradient textures ──
// Creates a soft circle that fades from center to edge

function makeGlowTexture(size = 256) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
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

function makePointTexture(size = 64) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.3, 'rgba(255,255,255,0.6)');
  g.addColorStop(0.6, 'rgba(255,255,255,0.15)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

// Create textures once, reuse everywhere
const GLOW_TEX = makeGlowTexture(256);
const POINT_TEX = makePointTexture(64);

// ═══════════════════════════════════════
//  GLOW ORB — Soft pulsing sphere of light per conversation
// ═══════════════════════════════════════

class GlowOrb {
  constructor(scene, position, colorHex, index) {
    this.scene = scene;
    this.color = new THREE.Color(colorHex);
    this.hex = colorHex;
    this.index = index;
    this.targetPos = position.clone();
    this.group = new THREE.Group();
    this.group.position.copy(position);
    scene.add(this.group);

    // ── Core glow — big, soft, bright ──
    this.coreMat = new THREE.SpriteMaterial({
      map: GLOW_TEX, color: this.color, transparent: true, opacity: 0.5,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.core = new THREE.Sprite(this.coreMat);
    this.core.scale.set(110, 110, 1);
    this.group.add(this.core);

    // ── Mid aura — softer ring ──
    const midColor = new THREE.Color(colorHex).lerp(new THREE.Color(0xffffff), 0.25);
    this.midMat = new THREE.SpriteMaterial({
      map: GLOW_TEX, color: midColor, transparent: true, opacity: 0.3,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.mid = new THREE.Sprite(this.midMat);
    this.mid.scale.set(220, 220, 1);
    this.group.add(this.mid);

    // ── Outer aura — very large, visible glow ──
    this.auraMat = new THREE.SpriteMaterial({
      map: GLOW_TEX, color: this.color, transparent: true, opacity: 0.12,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.aura = new THREE.Sprite(this.auraMat);
    this.aura.scale.set(360, 360, 1);
    this.group.add(this.aura);

    // ── Particle cloud — drifting points around the orb ──
    this.cloudCount = 120;
    const cloudPos = new Float32Array(this.cloudCount * 3);
    this.cloudVelocities = new Float32Array(this.cloudCount * 3);
    this.cloudPhases = new Float32Array(this.cloudCount);
    for (let i = 0; i < this.cloudCount; i++) {
      // Distribute in a sphere around center
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const r = 25 + Math.random() * 70;
      cloudPos[i * 3] = Math.sin(phi) * Math.cos(theta) * r;
      cloudPos[i * 3 + 1] = Math.sin(phi) * Math.sin(theta) * r;
      cloudPos[i * 3 + 2] = Math.cos(phi) * r;
      this.cloudVelocities[i * 3] = (Math.random() - 0.5) * 0.08;
      this.cloudVelocities[i * 3 + 1] = (Math.random() - 0.5) * 0.08;
      this.cloudVelocities[i * 3 + 2] = (Math.random() - 0.5) * 0.08;
      this.cloudPhases[i] = Math.random() * Math.PI * 2;
    }
    const cloudGeo = new THREE.BufferGeometry();
    cloudGeo.setAttribute('position', new THREE.BufferAttribute(cloudPos, 3));
    this.cloudMat = new THREE.PointsMaterial({
      map: POINT_TEX, color: this.color, size: 2, transparent: true, opacity: 0.5,
      blending: THREE.AdditiveBlending, sizeAttenuation: true, depthWrite: false,
    });
    this.cloud = new THREE.Points(cloudGeo, this.cloudMat);
    this.group.add(this.cloud);

    // ── Breathing phase offset ──
    this.breatheOffset = index * 1.3;
  }

  update(time, params) {
    // Drift toward target position
    this.group.position.lerp(this.targetPos, 0.02);

    // ── Layered pulse: slow breath + quick heartbeat ──
    const breath = Math.sin(time * 0.0015 * params.speed + this.breatheOffset) * 0.3 + 0.7;
    const heartbeat = Math.pow(Math.sin(time * 0.004 * params.speed + this.breatheOffset), 2) * 0.15;
    const pulse = breath + heartbeat;

    // ── Core — big and bright ──
    const coreSize = (95 + params.intensity * 55) * params.coreScale * pulse;
    this.core.scale.set(coreSize, coreSize, 1);
    this.coreMat.opacity = 0.55 + params.glow * 0.35 + heartbeat * 0.2;

    // ── Mid aura ──
    const midSize = coreSize * 2.3;
    this.mid.scale.set(midSize, midSize, 1);
    this.midMat.opacity = 0.2 + params.glow * 0.25 + heartbeat * 0.1;

    // ── Outer aura — slow swell ──
    const outerPulse = Math.sin(time * 0.0008 + this.breatheOffset * 2) * 0.15 + 0.85;
    const auraSize = (300 + params.intensity * 140) * outerPulse;
    this.aura.scale.set(auraSize, auraSize, 1);
    this.auraMat.opacity = 0.07 + params.intensity * 0.1 + heartbeat * 0.04;

    // ── Particle cloud — organic drift ──
    const cloudArr = this.cloud.geometry.attributes.position.array;
    for (let i = 0; i < this.cloudCount; i++) {
      const phase = this.cloudPhases[i];
      const turb = 0.02 + params.intensity * 0.06;

      // Add slight turbulence
      this.cloudVelocities[i * 3] += (Math.random() - 0.5) * turb;
      this.cloudVelocities[i * 3 + 1] += (Math.random() - 0.5) * turb;
      this.cloudVelocities[i * 3 + 2] += (Math.random() - 0.5) * turb;

      // Move particles
      cloudArr[i * 3] += this.cloudVelocities[i * 3] * params.speed;
      cloudArr[i * 3 + 1] += this.cloudVelocities[i * 3 + 1] * params.speed;
      cloudArr[i * 3 + 2] += this.cloudVelocities[i * 3 + 2] * params.speed;

      // Pull back toward orb center (keep them orbiting)
      const dist = Math.sqrt(cloudArr[i*3]**2 + cloudArr[i*3+1]**2 + cloudArr[i*3+2]**2);
      const targetR = 30 + Math.sin(time * 0.001 + phase) * 20;
      const pull = (dist - targetR) * 0.002;
      if (dist > 0) {
        this.cloudVelocities[i * 3] -= (cloudArr[i * 3] / dist) * pull;
        this.cloudVelocities[i * 3 + 1] -= (cloudArr[i * 3 + 1] / dist) * pull;
        this.cloudVelocities[i * 3 + 2] -= (cloudArr[i * 3 + 2] / dist) * pull;
      }

      // Damping
      this.cloudVelocities[i * 3] *= 0.97;
      this.cloudVelocities[i * 3 + 1] *= 0.97;
      this.cloudVelocities[i * 3 + 2] *= 0.97;
    }
    this.cloud.geometry.attributes.position.needsUpdate = true;
    this.cloudMat.opacity = 0.5 + params.glow * 0.5;
    this.cloudMat.size = 4 + params.intensity * 4.5;

    return this.cloudCount;
  }

  destroy() {
    this.coreMat.dispose();
    this.midMat.dispose();
    this.auraMat.dispose();
    this.cloud.geometry.dispose();
    this.cloudMat.dispose();
    this.scene.remove(this.group);
  }
}

// ═══════════════════════════════════════
//  ENERGY CONDUIT — Flowing particles between two orbs
// ═══════════════════════════════════════

class EnergyConduit {
  constructor(scene, orbA, orbB) {
    this.scene = scene;
    this.orbA = orbA;
    this.orbB = orbB;
    this.particles = [];
    this.maxParticles = 20;

    // Blended color
    this.color = new THREE.Color().lerpColors(orbA.color, orbB.color, 0.5);
  }

  fire(intensity) {
    const count = Math.floor(2 + intensity * 6);
    for (let i = 0; i < count && this.particles.length < this.maxParticles; i++) {
      const mat = new THREE.SpriteMaterial({
        map: GLOW_TEX, color: this.color, transparent: true, opacity: 0.7,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.scale.set(3, 3, 1);
      const aPos = this.orbA.group.position;
      sprite.position.copy(aPos);
      sprite.userData = {
        t: 0,
        speed: 0.008 + Math.random() * 0.015,
        wobbleX: (Math.random() - 0.5) * 25,
        wobbleY: (Math.random() - 0.5) * 25,
        reverse: Math.random() < 0.3, // some flow backward
      };
      this.scene.add(sprite);
      this.particles.push(sprite);
    }
  }

  update(time, params) {
    const aPos = this.orbA.group.position;
    const bPos = this.orbB.group.position;

    const dead = [];
    this.particles.forEach(p => {
      p.userData.t += p.userData.speed * (1 + params.speed);
      let t = p.userData.t;
      if (t >= 1) { dead.push(p); return; }

      if (p.userData.reverse) t = 1 - t;
      const wobble = Math.sin(t * Math.PI * 2.5 + time * 0.004) * (1 - Math.abs(t - 0.5) * 2);
      p.position.set(
        aPos.x + (bPos.x - aPos.x) * t + wobble * p.userData.wobbleX * 0.3,
        aPos.y + (bPos.y - aPos.y) * t + wobble * p.userData.wobbleY,
        aPos.z + (bPos.z - aPos.z) * t + wobble * p.userData.wobbleX * 0.5,
      );

      const alpha = Math.sin(p.userData.t * Math.PI); // use raw t for fade
      p.material.opacity = alpha * (0.3 + params.glow * 0.4);
      const sz = (2 + params.intensity * 2.5) * (0.5 + alpha * 0.5);
      p.scale.set(sz, sz, 1);
    });
    dead.forEach(p => {
      this.scene.remove(p);
      p.material.dispose();
      this.particles.splice(this.particles.indexOf(p), 1);
    });
  }

  destroy() {
    this.particles.forEach(p => { this.scene.remove(p); p.material.dispose(); });
  }
}

// ═══════════════════════════════════════
//  AMBIENT DUST
// ═══════════════════════════════════════

class DustField {
  constructor(scene) {
    this.scene = scene;
    const count = 1000;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 1000;
      pos[i * 3 + 1] = (Math.random() - 0.5) * 600;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 1000;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.mat = new THREE.PointsMaterial({
      map: POINT_TEX, color: 0x3366aa, size: 1.2, transparent: true, opacity: 0.2,
      blending: THREE.AdditiveBlending, sizeAttenuation: true, depthWrite: false,
    });
    this.points = new THREE.Points(geo, this.mat);
    scene.add(this.points);
  }

  update(time, params) {
    this.points.rotation.y += 0.00003;
    this.mat.opacity = 0.12 + params.intensity * 0.18;
  }

  dispose() {
    this.points.geometry.dispose();
    this.mat.dispose();
    this.scene.remove(this.points);
  }
}

// ═══════════════════════════════════════
//  SPARK BURST
// ═══════════════════════════════════════

class SparkPool {
  constructor(scene) {
    this.scene = scene;
    this.sparks = [];
    this.pool = [];
  }

  burst(position, count, color) {
    for (let i = 0; i < count; i++) {
      let spark;
      if (this.pool.length > 0) {
        spark = this.pool.pop();
        spark.sprite.material.color.copy(color || new THREE.Color(0x00ddff));
      } else {
        const mat = new THREE.SpriteMaterial({
          map: GLOW_TEX, color: color || 0x00ddff, transparent: true, opacity: 0.8,
          blending: THREE.AdditiveBlending, depthWrite: false,
        });
        spark = { sprite: new THREE.Sprite(mat) };
        this.scene.add(spark.sprite);
      }
      spark.sprite.position.copy(position);
      spark.sprite.visible = true;
      spark.vx = (Math.random() - 0.5) * 3.5;
      spark.vy = (Math.random() - 0.5) * 3.5;
      spark.vz = (Math.random() - 0.5) * 3.5;
      spark.age = 0;
      spark.maxAge = 25 + Math.random() * 35;
      spark.sprite.scale.set(2.5, 2.5, 1);
      this.sparks.push(spark);
    }
  }

  update() {
    const dead = [];
    this.sparks.forEach(s => {
      s.age++;
      const life = 1 - s.age / s.maxAge;
      if (life <= 0) { dead.push(s); return; }
      s.sprite.position.x += s.vx;
      s.sprite.position.y += s.vy;
      s.sprite.position.z += s.vz;
      s.vx *= 0.95; s.vy *= 0.95; s.vz *= 0.95;
      s.sprite.material.opacity = life * 0.7;
      s.sprite.scale.setScalar(2 * life + 0.5);
    });
    dead.forEach(s => {
      s.sprite.visible = false;
      this.sparks.splice(this.sparks.indexOf(s), 1);
      this.pool.push(s);
    });
  }

  dispose() {
    [...this.sparks, ...this.pool].forEach(s => {
      s.sprite.material.dispose();
      this.scene.remove(s.sprite);
    });
  }
}

// ═══════════════════════════════════════
//  NEURAL VISUALIZER (orchestrator)
// ═══════════════════════════════════════

class NeuralVisualizer {
  constructor(container) {
    this.container = container;
    this.regions = new Map();   // tileId → { orb, state }
    this.orbs = [];             // GlowOrb[]
    this.conduits = [];         // EnergyConduit[]
    this.paletteCounter = 0;
    this.frame = 0;
    this._totalN = 0;
    this._totalS = 0;

    this.params = { ...VIS_STATES.idle };
    this.target = { ...VIS_STATES.idle };
    this.currentState = 'idle';
    this._eventEnergy = 0;
    this.welcomeDismissed = false;

    this.initScene();
    this.dust = new DustField(this.scene);
    this.sparks = new SparkPool(this.scene);

    this.animate = this.animate.bind(this);
    requestAnimationFrame(this.animate);

    setTimeout(() => this.dismissWelcome(), 4000);
  }

  initScene() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x020308, 0.0004);

    this.camera = new THREE.PerspectiveCamera(55, w / h, 1, 3000);
    this.camera.position.set(0, 8, 100);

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

    // Camera
    this.camTheta = 0;
    this.camPhi = Math.PI * 0.47;
    this.camDist = 100;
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
      this.camDist = Math.max(50, Math.min(300, this.camDist + e.deltaY * 0.5));
    });
    canvas.addEventListener('click', e => {
      if (Math.abs(e.clientX - this.dragStart.x) > 5 || Math.abs(e.clientY - this.dragStart.y) > 5) return;
      this.stimulate();
    });
  }

  // ── Public API ────────────────────────

  addRegion(tileId) {
    if (this.regions.has(tileId)) return;
    if (this.orbs.length >= 6) return;

    const positions = this.getOrbPositions(this.orbs.length + 1);
    const colorHex = HUB_COLORS[this.paletteCounter % HUB_COLORS.length];
    this.paletteCounter++;

    const orb = new GlowOrb(this.scene, positions[positions.length - 1], colorHex, this.orbs.length);
    this.orbs.push(orb);
    this.regions.set(tileId, { orb, state: 'idle' });
    this.repositionOrbs();
    this.rebuildConduits();
    this.updateTags();
  }

  removeRegion(tileId) {
    const region = this.regions.get(tileId);
    if (!region) return;
    const idx = this.orbs.indexOf(region.orb);
    if (idx !== -1) {
      this.orbs.splice(idx, 1);
      region.orb.destroy();
    }
    this.regions.delete(tileId);
    this.repositionOrbs();
    this.rebuildConduits();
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
    let orb;
    if (tileId) {
      const region = this.regions.get(tileId);
      if (region) orb = region.orb;
    }
    if (!orb && this.orbs.length > 0) {
      orb = this.orbs[Math.floor(Math.random() * this.orbs.length)];
    }
    if (!orb) return;

    this.sparks.burst(orb.group.position, 18, orb.color);
    this._eventEnergy = Math.min(1, this._eventEnergy + 0.3);

    // Fire conduits connected to this orb
    this.conduits.forEach(c => {
      if (c.orbA === orb || c.orbB === orb) c.fire(this.params.intensity);
    });
  }

  getStats() {
    return { neurons: this._totalN, synapses: this._totalS, regions: this.orbs.length };
  }

  dismissWelcome() {
    if (this.welcomeDismissed) return;
    this.welcomeDismissed = true;
    const el = document.getElementById('vis-welcome');
    if (el) el.classList.add('hidden');
  }

  setWaveMode() {} // No-op for backward compat

  // ── Event-driven reactivity ──────────

  onToolUse(tileId, toolName) {
    const region = this.regions.get(tileId);
    if (!region) return;
    this.sparks.burst(region.orb.group.position, 15, region.orb.color);
    this.conduits.forEach(c => {
      if (c.orbA === region.orb || c.orbB === region.orb) c.fire(0.7);
    });
    this._eventEnergy = Math.min(1, this._eventEnergy + 0.25);
  }

  onTextDelta(tileId, length) {
    this._eventEnergy = Math.min(1, this._eventEnergy + 0.04);
    if (Math.random() < 0.08) {
      const region = this.regions.get(tileId);
      if (region) {
        this.conduits.forEach(c => {
          if (c.orbA === region.orb || c.orbB === region.orb) c.fire(0.3);
        });
      }
    }
  }

  onToolResult(tileId, success) {
    const region = this.regions.get(tileId);
    if (!region) return;
    const color = success ? new THREE.Color(0x00ff88) : new THREE.Color(0xff4444);
    this.sparks.burst(region.orb.group.position, 25, color);
    this.conduits.forEach(c => {
      if (c.orbA === region.orb || c.orbB === region.orb) c.fire(0.9);
    });
    this._eventEnergy = Math.min(1, this._eventEnergy + 0.35);
  }

  // ── Internal ──────────────────────────

  getOrbPositions(count) {
    const spread = 90;
    const positions = [];
    if (count === 1) {
      positions.push(new THREE.Vector3(0, 0, 0));
    } else if (count === 2) {
      positions.push(new THREE.Vector3(-spread * 0.7, 0, 0));
      positions.push(new THREE.Vector3(spread * 0.7, 0, 0));
    } else if (count === 3) {
      // Horizontal row — fits the wide, short viewport
      positions.push(new THREE.Vector3(-spread, 0, 0));
      positions.push(new THREE.Vector3(0, 0, -spread * 0.15));
      positions.push(new THREE.Vector3(spread, 0, 0));
    } else {
      // Evenly spaced horizontal row with slight depth stagger
      const totalWidth = spread * 2.2;
      for (let i = 0; i < count; i++) {
        const t = count === 1 ? 0 : (i / (count - 1)) - 0.5; // -0.5 to 0.5
        const x = t * totalWidth;
        const z = Math.sin(i * 1.8) * spread * 0.15; // slight depth stagger
        const y = Math.cos(i * 2.1) * spread * 0.08; // tiny vertical wobble
        positions.push(new THREE.Vector3(x, y, z));
      }
    }
    return positions;
  }

  repositionOrbs() {
    const positions = this.getOrbPositions(this.orbs.length);
    this.orbs.forEach((o, i) => {
      if (positions[i]) o.targetPos.copy(positions[i]);
    });
  }

  rebuildConduits() {
    this.conduits.forEach(c => c.destroy());
    this.conduits = [];
    for (let i = 0; i < this.orbs.length; i++) {
      for (let j = i + 1; j < this.orbs.length; j++) {
        this.conduits.push(new EnergyConduit(this.scene, this.orbs[i], this.orbs[j]));
      }
    }
  }

  resolveGlobalState() {
    let maxPriority = 0;
    let maxState = 'idle';
    for (const [, region] of this.regions) {
      const p = STATE_PRIORITY[region.state] || 0;
      if (p > maxPriority) { maxPriority = p; maxState = region.state; }
    }
    if (maxState !== this.currentState) {
      this.currentState = maxState;
      this.target = { ...VIS_STATES[maxState] };
    }
    this.updateStateHUD();
  }

  lerpParams() {
    const boost = this._eventEnergy * 0.3;
    for (const k in this.params) {
      let t = this.target[k];
      if (k === 'intensity') t = Math.min(1, t + boost);
      if (k === 'speed') t = Math.min(2, t + boost * 0.5);
      this.params[k] = visLerp(this.params[k], t, 0.03);
    }
    this._eventEnergy *= 0.97;
  }

  updateTags() {
    const el = document.getElementById('vis-tags');
    if (!el) return;
    el.innerHTML = '';
    this.orbs.forEach((o, i) => {
      const tag = document.createElement('span');
      tag.className = 'vis-tag';
      tag.style.borderColor = o.hex + '55';
      tag.style.color = o.hex;
      tag.style.background = o.hex + '0a';
      tag.innerHTML = `<span class="vis-tag-dot" style="background:${o.hex}"></span>Hub ${i + 1}`;
      el.appendChild(tag);
    });
  }

  updateStateHUD() {
    const label = document.getElementById('vis-state');
    const dot = document.getElementById('vis-dot');
    if (!label) return;
    label.textContent = this.currentState.toUpperCase();
    const colors = { idle: '#00b4ff', thinking: '#00d4ff', processing: '#00ffff', eureka: '#ffffff' };
    if (dot) {
      dot.style.color = colors[this.currentState];
      dot.style.background = colors[this.currentState];
    }
  }

  updateHUD() {
    const nEl = document.getElementById('vis-neurons');
    const sEl = document.getElementById('vis-synapses');
    if (nEl) nEl.textContent = this._totalN;
    if (sEl) sEl.textContent = this.conduits.length;

    const fill = document.getElementById('vis-meter-fill');
    if (fill) {
      const load = Math.min(1, this.params.intensity * (0.6 + this.orbs.length * 0.25));
      const pct = Math.round(load * 100);
      fill.style.height = pct + '%';
      let r, g, b;
      if (load < 0.4) {
        r = 0; g = Math.floor(140 + load * 280); b = 255;
      } else if (load < 0.7) {
        const t = (load - 0.4) / 0.3;
        r = 0; g = Math.floor(252 + t * 3); b = Math.floor(255 - t * 55);
      } else {
        const t = (load - 0.7) / 0.3;
        r = Math.floor(t * 200); g = 255; b = Math.floor(200 + t * 55);
      }
      fill.style.background = `linear-gradient(to top, rgba(${r},${g},${b},0.25), rgba(${r},${g},${b},0.7))`;
      fill.style.boxShadow = `0 0 ${6 + load * 16}px rgba(${r},${g},${b},${0.15 + load * 0.4})`;
    }
  }

  animate(time) {
    requestAnimationFrame(this.animate);
    this.frame++;
    this.lerpParams();

    // Camera — slow orbit
    if (!this.dragging) this.camTheta += 0.0003 * (1 + this.params.speed * 0.3);
    this.camera.position.set(
      Math.sin(this.camTheta) * Math.sin(this.camPhi) * this.camDist,
      Math.cos(this.camPhi) * this.camDist * 0.5,
      Math.cos(this.camTheta) * Math.sin(this.camPhi) * this.camDist,
    );
    this.camera.lookAt(0, 0, 0);

    // Update orbs
    let totalN = 0;
    this.orbs.forEach(o => { totalN += o.update(time, this.params); });
    this._totalN = totalN;

    // Update conduits
    this.conduits.forEach(c => c.update(time, this.params));

    // Ambient conduit fires
    if (this.conduits.length > 0 && Math.random() < this.params.fireRate * 0.8) {
      const c = this.conduits[Math.floor(Math.random() * this.conduits.length)];
      c.fire(this.params.intensity * 0.4);
    }

    // Dust + sparks
    this.dust.update(time, this.params);
    this.sparks.update();

    this.renderer.render(this.scene, this.camera);

    if (this.frame % 8 === 0) this.updateHUD();
  }
}
