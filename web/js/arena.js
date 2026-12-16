/* One 3D arena. Everything drawn here comes from the engine: the seeded obstacles and
   targets, the surveyed-cell bitmap, the link graph, wind and vehicle attitude. */
import {DECAL, Decals, FatLines, ROTORS, SPRITE, Sprites, airframe, createGround, elevation, rotorMaterial} from './gl.js';
import {F, STRIDE, between, current, timeline} from './timeline.js';
import {calm, clamp, state} from './store.js';

const CELLS = 80, HALF = 200, MAX = 50, TRAIL = 16, SPLIT = 3;
const CAP_GCS = 50;
const smooth = k => k * k * (3 - 2 * k);
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

export const view = {
  mode: 'auto', linked: true, leader: null, hover: null,
  layers: {grid: true, trails: true, links: true, heatmap: true, labels: true, coverage: true, targets: true, footprints: true, wind: true, margins: true},
  quality: 'auto', ratioCap: 1.5
};

export class Arena {
  constructor(canvas, name, {onPick, onHover, onGrab}) {
    this.canvas = canvas; this.name = name; this.world = null; this.visible = true;
    this.renderer = new THREE.WebGLRenderer({canvas, antialias: true, alpha: true, powerPreference: 'high-performance'});
    this.renderer.setClearColor(0, 0);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.5, 3000);
    this.camera.position.set(70, 62, 96);
    this.controls = new THREE.OrbitControls(this.camera, canvas);
    Object.assign(this.controls, {enableDamping: true, dampingFactor: 0.08, minDistance: 14, maxDistance: 900, maxPolarAngle: Math.PI / 2.08, autoRotateSpeed: 0.45});
    this.controls.target.set(0, 8, 0);
    this.controls.addEventListener('start', () => { view.leader = this; this.tween = null; if (view.mode === 'auto') onGrab(); });

    this.ground = createGround(CELLS);
    this.decals = new Decals(220);
    this.trails = new FatLines(MAX * TRAIL * SPLIT, {order: 3});
    this.live = new FatLines(1800, {order: 4});
    this.sprites = new Sprites(260);
    this.scene.add(this.ground.mesh, this.decals.mesh, this.trails.mesh, this.live.mesh, this.sprites.mesh);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x55605c, 0.95);
    this.sun = new THREE.DirectionalLight(0xffffff, 0.75);
    this.sun.position.set(-120, 190, 90);
    this.scene.add(this.hemi, this.sun);
    this._towers(); this._station();

    this.cover = new Uint8Array(CELLS * CELLS); this.fresh = new Float32Array(CELLS * CELLS);
    this.shown = new Float32Array(CELLS * CELLS); this.visits = new Float32Array(CELLS * CELLS);
    this.cellsMoving = true;
    this.pos = new Float32Array(MAX * 3); this.ids = new Int16Array(MAX); this.count = 0;
    this.yaws = new Float32Array(MAX); this.falls = new Float32Array(MAX);
    this.screen = new Float32Array(MAX * 3);
    this.spin = 0; this.reveal = 0; this.tween = null; this.frame = null; this.scale = 1; this.held = 0;
    this.streaks = Array.from({length: 70}, () => this._streak(Math.random()));
    this.tmp = {m: new THREE.Matrix4(), r: new THREE.Matrix4(), q: new THREE.Quaternion(), p: new THREE.Vector3(), s: new THREE.Vector3(),
      v: new THREE.Vector3(), e: [0, 0, 0], tilt: new THREE.Quaternion(), roll: new THREE.Quaternion(), yaw: new THREE.Quaternion(), c: new THREE.Color()};
    this.axis = {x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1)};

    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    new IntersectionObserver(entries => { this.visible = entries[entries.length - 1].isIntersecting; }).observe(canvas);
    this._pointer(onPick, onHover);
  }

  _towers() {
    const geometry = new THREE.CylinderGeometry(1, 1, 1, 28, 1);
    geometry.translate(0, 0.5, 0);
    this.towerMaterial = new THREE.ShaderMaterial({
      uniforms: {uBase: {value: new THREE.Color()}, uBand: {value: new THREE.Color()}, uInk: {value: new THREE.Color()}},
      extensions: {derivatives: true},
      vertexShader: `
        varying float vUp, vH; varying vec3 vN;
        void main() {
          vH = length(instanceMatrix[1].xyz); vUp = position.y * vH;
          vN = normalize(normal);
          gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 uBase, uBand, uInk;
        varying float vUp, vH; varying vec3 vN;
        void main() {
          float lit = 0.62 + 0.38 * dot(normalize(vN), normalize(vec3(-0.55, 0.6, 0.45)));
          float top = step(0.9, vN.y);
          vec3 col = uBase * lit * mix(0.55, 1.0, smoothstep(0.0, 14.0, vUp));
          float seam = abs(fract(vUp / 5.0 - 0.5) - 0.5) * 5.0;
          col = mix(col, uInk, (1.0 - smoothstep(0.0, fwidth(vUp) * 1.2 + 0.04, seam)) * 0.16 * (1.0 - top));
          float under = vH - vUp;
          float band = step(1.2, under) * step(under, 3.6) + step(6.0, under) * step(under, 8.4);
          col = mix(col, uBand * lit, band * 0.8 * (1.0 - top));
          col = mix(col, uInk, top * 0.12);
          gl_FragColor = vec4(col, 1.0);
        }`
    });
    this.towers = new THREE.InstancedMesh(geometry, this.towerMaterial, 24);
    this.towers.frustumCulled = false; this.towers.count = 0;
    this.scene.add(this.towers);
    this.obstacles = [];
  }

  _station() {
    this.station = new THREE.Group();
    this.stationMaterials = [new THREE.MeshLambertMaterial({color: 0x888888}), new THREE.MeshLambertMaterial({color: 0xcccccc, side: THREE.DoubleSide})];
    const add = (geometry, material, x, y, z, parent = this.station) => {
      const mesh = new THREE.Mesh(geometry, this.stationMaterials[material]);
      mesh.position.set(x, y, z); parent.add(mesh); return mesh;
    };
    const base = elevation(0, 0);
    add(new THREE.BoxGeometry(5, 2.2, 3.4), 0, 0, base + 1.1, 0);
    add(new THREE.CylinderGeometry(0.16, 0.24, 8, 8), 0, 0, base + 6, 0);
    this.dish = new THREE.Group(); this.dish.position.set(0, base + 10, 0);
    const bowl = add(new THREE.SphereGeometry(1.9, 18, 8, 0, Math.PI * 2, 0, Math.PI / 3), 1, 1.1, 0, 0, this.dish);
    bowl.rotation.z = Math.PI / 2;
    this.station.add(this.dish);
    this.scene.add(this.station);
  }

  setTheme(css, light) {
    const read = name => new THREE.Color(css.getPropertyValue(name).trim());
    const colors = this.colors = {
      accent: read(this.name === 'baseline' ? '--a' : '--b'), ink: read('--scene-ink'), critical: read('--critical'),
      shell: read('--scene-shell'), shadow: new THREE.Color(light ? 0x1c2624 : 0x000000)
    };
    this.light = light;
    const ground = this.ground.uniforms, tower = this.towerMaterial.uniforms, stone = read('--scene-tower');
    ground.uLow.value.copy(read('--scene-low')); ground.uHigh.value.copy(read('--scene-high'));
    ground.uInk.value.copy(colors.ink); ground.uAccent.value.copy(colors.accent); ground.uInkAmount.value = light ? 1.15 : 0.85;
    tower.uBase.value.copy(stone); tower.uBand.value.copy(read('--caution')).lerp(stone, 0.45); tower.uInk.value.copy(colors.ink);
    this.stationMaterials[0].color.copy(stone); this.stationMaterials[1].color.copy(colors.shell);
    this.hemi.intensity = light ? 0.95 : 0.9; this.sun.intensity = light ? 0.55 : 0.75;

    if (this.bodies) {
      this.scene.remove(this.bodies, this.rotors);
      this.bodies.geometry.dispose(); this.bodies.material.dispose();
      this.rotors.geometry.dispose(); this.rotors.material.map.dispose(); this.rotors.material.dispose();
    }
    this.bodies = new THREE.InstancedMesh(airframe(colors.accent, colors.shell), new THREE.MeshLambertMaterial({vertexColors: true}), MAX);
    const disc = new THREE.CircleGeometry(0.86, 22); disc.rotateX(-Math.PI / 2);
    this.rotors = new THREE.InstancedMesh(disc, rotorMaterial(light ? 0x2a3432 : 0xe6efec), MAX * 4);
    /* Colours first: the buffer is sized from the instance count, which is then reset. */
    for (let i = 0; i < MAX; i++) this.bodies.setColorAt(i, new THREE.Color(1, 1, 1));
    for (const mesh of [this.bodies, this.rotors]) { mesh.frustumCulled = false; mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.count = 0; }
    this.rotors.renderOrder = 5;
    this.scene.add(this.bodies, this.rotors);
    this.paintLabels(css);
    this.cellsMoving = true;
  }
  paintLabels(css = getComputedStyle(document.documentElement)) {
    this.sprites.paintAtlas(css.getPropertyValue('--text').trim(), css.getPropertyValue('--scene-halo').trim(), {[CAP_GCS]: 'GCS'});
  }

  /* Load a generated world. `animate` sweeps the terrain outwards from the station. */
  setWorld(world, animate) {
    this.world = world;
    this.obstacles = (world.obstacles || []).slice(0, 24).map(o => ({x: +o.x, y: +o.y, r: +o.r, h: +o.h, d: Math.hypot(o.x, o.y)}));
    this.towers.count = this.obstacles.length;
    this.grown = -1;
    if (animate) this.reveal = calm() ? 900 : 0;
    else if (!this.reveal) this.reveal = 900;
  }

  resetMission() {
    this.cover.fill(0); this.fresh.fill(0); this.visits.fill(0); this.cellsMoving = true;
    this.trails.begin(); this.trails.end();
  }

  /* Called when the displayed sample changes. */
  onSample({sample, index, jumped}) {
    const side = sample[this.name];
    if (jumped) {
      this.visits.fill(0);
      for (let i = 0; i <= index; i++) this._visit(timeline.samples[i][this.name]);
    } else this._visit(side);
    this._decode(side.cover, !jumped);
    this._rebuildTrails(index);
    this.cellsMoving = true;
  }
  _visit(side) {
    for (let i = 0; i < side.n; i++) {
      const o = i * STRIDE;
      if (!(side.U[o + F.FLAGS] & 1)) continue;
      const cx = Math.floor((side.U[o + F.X] + HALF) / 5), cy = Math.floor((side.U[o + F.Y] + HALF) / 5);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const x = cx + dx, y = cy + dy;
        if (x >= 0 && y >= 0 && x < CELLS && y < CELLS) this.visits[y * CELLS + x] += dx || dy ? 0.35 : 1;
      }
    }
  }
  _decode(text, flash) {
    if (!text) { this.cover.fill(0); return; }
    const bytes = atob(text);
    for (let i = 0; i < this.cover.length; i++) {
      const bit = (bytes.charCodeAt(i >> 3) >> (i & 7)) & 1;
      if (bit && !this.cover[i] && flash) this.fresh[i] = 1;
      this.cover[i] = bit;
    }
  }
  _rebuildTrails(index) {
    const from = Math.max(0, index - TRAIL), {samples} = timeline, p = [0, 0, 0], q = [0, 0, 0];
    const lines = this.trails, color = this.colors.accent, total = index - from;
    lines.begin();
    for (let s = from; s < index; s++) {
      const A = samples[s][this.name], B = samples[s + 1][this.name], dt = samples[s + 1].t - samples[s].t;
      for (let i = 0; i < Math.min(A.n, B.n, MAX); i++) {
        const o = i * STRIDE;
        if (!(B.U[o + F.FLAGS] & 1)) continue;
        between(A.U, B.U, o, o, 0, dt, p);
        for (let k = 1; k <= SPLIT; k++) {
          between(A.U, B.U, o, o, k / SPLIT, dt, q);
          const a0 = (s - from + (k - 1) / SPLIT) / total, a1 = (s - from + k / SPLIT) / total;
          lines.add(p[0], p[2], -p[1], q[0], q[2], -q[1], color, a0 * a0 * 0.7, a1 * a1 * 0.7, 1.6);
          p[0] = q[0]; p[1] = q[1]; p[2] = q[2];
        }
      }
    }
    lines.end();
  }

  /* ── Camera ─────────────────────────────────────────────────────────────────── */
  moveTo(mode, seconds = 1.1) {
    const d = 455 * Math.max(1, 1.18 / this.camera.aspect);
    const to = new THREE.Vector3(), target = new THREE.Vector3(0, mode === 'near' ? 8 : 0, 0);
    if (mode === 'near') to.set(70, 62, 96);
    else if (mode === 'topdown') to.set(0, d * 1.2, 0.5);
    else if (mode === 'iso') to.set(0.62, 0.5, 0.62).normalize().multiplyScalar(d * 1.06);
    else to.set(0.5, 0.52, 0.7).normalize().multiplyScalar(d * 0.98);
    to.add(target);
    if (calm() || !seconds) { this.camera.position.copy(to); this.controls.target.copy(target); this.tween = null; return; }
    this.tween = {from: this.camera.position.clone(), to, fromTarget: this.controls.target.clone(), toTarget: target, k: 0, seconds};
  }
  followStart() {
    const i = this._slot(state.selected);
    if (i < 0) return;
    const p = this._vec(i), offset = this.camera.position.clone().sub(this.controls.target);
    offset.y = Math.max(offset.y, 12);
    const to = p.clone().add(offset.normalize().multiplyScalar(30));
    this.tween = calm() ? null : {from: this.camera.position.clone(), to, fromTarget: this.controls.target.clone(), toTarget: p.clone(), k: 0, seconds: 0.9};
    if (!this.tween) { this.camera.position.copy(to); this.controls.target.copy(p); }
    this.followed = p;
  }
  _slot(id) {
    if (id === null || id === undefined) return -1;
    if (this.ids[id] === id && id < this.count) return id;
    for (let i = 0; i < this.count; i++) if (this.ids[i] === id) return i;
    return -1;
  }
  _vec(i) { return new THREE.Vector3(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]); }

  /* Keep both swarms comfortably in view: one shared framing, eased, drifting slowly. */
  _autoFrame(dt, other) {
    const {camera, controls} = this, still = calm();
    if (this.name === 'tuned' && other?.frame && other.visible && other.width) {
      this.frame = other.frame;
      camera.position.copy(other.camera.position); controls.target.copy(other.controls.target); controls.update();
      return;
    }
    const groups = [this, other].filter(a => a?.count), all = [];
    for (const arena of groups) for (let i = 0; i < arena.count; i++) if (arena.falls[i] < 0) all.push(arena.pos[i * 3], arena.pos[i * 3 + 2]);
    let x = 0, z = 0, reach = 24;
    if (all.length) {
      for (let i = 0; i < all.length; i += 2) { x += all[i]; z += all[i + 1]; }
      x = x / (all.length / 2) * 0.8; z = z / (all.length / 2) * 0.8;
      const spread = [];
      for (let i = 0; i < all.length; i += 2) spread.push(Math.hypot(all[i] - x, all[i + 1] - z));
      spread.sort((a, b) => a - b);
      reach = spread[Math.floor((spread.length - 1) * 0.93)];
    }
    const want = {x, z, d: clamp((reach + 14) * 2.35 * Math.max(1, 1.15 / camera.aspect), 118, 470)};
    if (!this.frame) {
      const offset = camera.position.clone().sub(controls.target);
      this.frame = {x: controls.target.x, z: controls.target.z, d: offset.length(), angle: Math.atan2(offset.z, offset.x), tilt: Math.asin(clamp(offset.y / Math.max(1, offset.length()), -1, 1))};
    }
    const f = this.frame, ease = still ? 1 : 1 - Math.exp(-dt * 0.55);
    f.x += (want.x - f.x) * ease; f.z += (want.z - f.z) * ease; f.d += (want.d - f.d) * ease;
    f.tilt += ((0.5 + clamp((f.d - 120) / 900, 0, 0.16)) - f.tilt) * ease;
    if (!still && !(state.paused && timeline.following)) f.angle += dt * 0.018;
    controls.target.set(f.x, 8, f.z);
    camera.position.set(f.x + Math.cos(f.angle) * Math.cos(f.tilt) * f.d, 8 + Math.sin(f.tilt) * f.d, f.z + Math.sin(f.angle) * Math.cos(f.tilt) * f.d);
    controls.update();
  }

  _steer(dt, other) {
    const {camera, controls} = this;
    const slot = this._slot(state.selected), riding = slot >= 0 && (view.mode === 'follow' || view.mode === 'onboard');
    controls.enabled = !(riding && view.mode === 'onboard');
    if (view.mode === 'auto') { this._autoFrame(dt, other); return; }
    this.frame = null;
    controls.autoRotate = view.mode === 'cinematic' && !this.tween && !calm();
    if (riding && view.mode === 'onboard') {
      const p = this._vec(slot), yaw = this.yaws[slot], forward = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
      const eye = p.clone().addScaledVector(forward, -6 * this.scale).add(new THREE.Vector3(0, 2.6 * this.scale, 0));
      const aim = p.clone().addScaledVector(forward, 34).add(new THREE.Vector3(0, -9, 0));
      const ease = calm() ? 1 : 1 - Math.exp(-dt * 5);
      camera.position.lerp(eye, ease); controls.target.lerp(aim, ease);
      camera.lookAt(controls.target);
      this.followed = null;
      return;
    }
    if (this.tween) {
      const tween = this.tween;
      tween.k = Math.min(1, tween.k + dt / tween.seconds);
      if (riding && this.followed) {
        const p = this._vec(slot);
        tween.to.add(p.clone().sub(this.followed)); tween.toTarget.copy(p); this.followed = p;
      }
      const k = smooth(tween.k);
      camera.position.lerpVectors(tween.from, tween.to, k); controls.target.lerpVectors(tween.fromTarget, tween.toTarget, k);
      if (tween.k >= 1) this.tween = null;
    } else if (riding) {
      const p = this._vec(slot);
      if (this.followed) camera.position.add(p.clone().sub(this.followed));
      controls.target.copy(p); this.followed = p;
    }
    if (view.linked && other && view.leader === other) {
      if (!riding) { camera.position.copy(other.camera.position); controls.target.copy(other.controls.target); this.tween = null; }
      else if (other._slot(state.selected) >= 0) camera.position.copy(controls.target).add(other.camera.position).sub(other.controls.target);
    }
    controls.update();
  }

  /* ── Frame ──────────────────────────────────────────────────────────────────── */
  render(dt, now, other) {
    if (!this.visible || !this.world || !this.bodies || !this.width) return;
    if (this.reveal < 900) this.reveal += dt * (140 + this.reveal * 1.5);
    const layers = view.layers, ground = this.ground.uniforms;
    ground.uReveal.value = this.reveal; ground.uGrid.value = +layers.grid; ground.uHeat.value = +layers.heatmap;
    ground.uCover.value = +layers.coverage; ground.uRange.value = +layers.links;

    const sample = current(), next = sample ? timeline.samples[timeline.index + 1] : null;
    this._vehicles(sample, next, dt, now);
    this._steer(dt, other);
    this._cells(dt);
    this._scenery(sample);
    this._lines(sample, next, dt, now);
    this._sprites(sample, now);
    if (!calm()) this.dish.rotation.y += dt * 0.5;
    this.renderer.render(this.scene, this.camera);
  }

  _grow(d, over = 130) { return clamp((this.reveal - d) / over, 0, 1); }

  _vehicles(sample, next, dt, now) {
    const {m, r, q, p, s, e, tilt, roll, yaw, c} = this.tmp, fleet = sample ? sample[this.name] : null;
    const launch = this.world.uavs || [];
    const n = this.count = Math.min(MAX, fleet ? fleet.n : launch.length);
    /* Aircraft are drawn larger than life so they stay readable from far away. */
    const distance = this.camera.position.distanceTo(this.controls.target);
    const scale = this.scale = clamp(distance * 0.0115, 0.75, 5) * Math.min(1, Math.sqrt(22 / Math.max(1, n)));
    if (!calm()) this.spin = (this.spin + dt * (state.paused && timeline.following ? 4 : 24)) % (Math.PI * 2);
    const span = next ? next.t - sample.t : 0, k = next ? clamp((timeline.cursor - sample.t) / span, 0, 1) : 0;
    const other = next ? next[this.name] : null;

    for (let i = 0; i < n; i++) {
      let heading, pitch = 0, bank = 0, fall = -1;
      if (fleet) {
        const o = i * STRIDE, U = fleet.U, alive = U[o + F.FLAGS] & 1;
        this.ids[i] = U[o]; heading = U[o + F.YAW]; pitch = U[o + F.PITCH]; bank = U[o + F.ROLL];
        e[0] = U[o + F.X]; e[1] = U[o + F.Y]; e[2] = U[o + F.Z];
        if (alive && other && i < other.n) {
          if (other.U[o + F.FLAGS] & 1) {
            between(U, other.U, o, o, k, span, e);
            heading += wrap(other.U[o + F.YAW] - heading) * k;
            pitch += (other.U[o + F.PITCH] - pitch) * k; bank += (other.U[o + F.ROLL] - bank) * k;
          } else for (let j = 0; j < 3; j++) e[j] += (other.U[o + 1 + j] - e[j]) * k;
        }
        if (!alive) {
          /* The engine freezes a failed vehicle in place; the display lets it drop. */
          fall = Math.max(0, timeline.cursor - (timeline.deaths[this.name].get(U[o]) ?? 0));
          const floor = elevation(e[0], e[1]) + 0.5 * scale, drop = e[2] - 4.9 * fall * fall;
          const airborne = Math.min(fall, Math.sqrt(Math.max(0, e[2] - floor) / 4.9));
          pitch = airborne * 2.6; bank = airborne * 1.7; heading += airborne * 4;
          if (drop <= floor) { pitch = 0.35; bank = -0.25; }
          e[2] = Math.max(floor, drop);
        }
      } else {
        const l = launch[i], bob = calm() ? 0 : Math.sin(now * 1.3 + i * 1.7) * 0.35;
        this.ids[i] = l.id; heading = l.yaw; e[0] = l.x; e[1] = l.y; e[2] = l.z + bob;
      }
      this.yaws[i] = heading; this.falls[i] = fall;
      const x = e[0], y = e[2], z = -e[1];
      this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
      yaw.setFromAxisAngle(this.axis.y, heading); tilt.setFromAxisAngle(this.axis.z, -pitch); roll.setFromAxisAngle(this.axis.x, bank);
      q.copy(tilt).multiply(roll).multiply(yaw);
      const size = scale * (state.selected === this.ids[i] ? 1.18 : 1);
      m.compose(p.set(x, y, z), q, s.set(size, size, size));
      this.bodies.setMatrixAt(i, m);
      this.bodies.setColorAt(i, c.setScalar(fall >= 0 ? 0.34 : 1));
      for (let j = 0; j < 4; j++) {
        const [rx, rz, way] = ROTORS[j];
        if (fall > 0.5) r.makeScale(0, 0, 0);
        else { r.makeRotationY((this.spin + i * 0.7) * way); r.setPosition(rx, 0.31, rz); }
        this.rotors.setMatrixAt(i * 4 + j, r.premultiply(m));
      }
    }
    this.bodies.count = n; this.rotors.count = n * 4;
    this.bodies.instanceMatrix.needsUpdate = this.rotors.instanceMatrix.needsUpdate = this.bodies.instanceColor.needsUpdate = true;
  }

  _cells(dt) {
    if (!this.cellsMoving) return;
    const data = this.ground.data, ease = calm() ? 1 : 1 - Math.exp(-dt * 5), decay = calm() ? 0 : Math.exp(-dt * 1.1);
    let moving = false;
    for (let i = 0; i < this.cover.length; i++) {
      const gap = this.cover[i] - this.shown[i];
      if (Math.abs(gap) > 0.004) { this.shown[i] += gap * ease; moving = true; } else this.shown[i] = this.cover[i];
      if (this.fresh[i] > 0.01) { this.fresh[i] *= decay; moving = true; } else this.fresh[i] = 0;
      const j = i * 4;
      data[j] = this.shown[i] * 255; data[j + 1] = Math.min(1, this.visits[i] / 14) * 255; data[j + 2] = this.fresh[i] * 255; data[j + 3] = 255;
    }
    this.ground.texture.needsUpdate = true;
    this.cellsMoving = moving;
  }

  _targets(fleet) {
    if (fleet) return fleet.pois;
    return (this.world.pois || []).map(p => ({...p, done: false, progress: 0}));
  }
  /* Events from the last `seconds`, so effects replay correctly when scrubbing. */
  _recent(seconds) {
    const found = [];
    for (let i = timeline.events.length - 1; i >= 0 && found.length < 26; i--) {
      const event = timeline.events[i];
      if (event.t < timeline.cursor - seconds - 1) break;
      if (event.arena === this.name && event.t <= timeline.cursor && event.t >= timeline.cursor - seconds) found.push(event);
    }
    return found;
  }

  _scenery(sample) {
    const {decals, colors: C} = this, {m, p, q, s} = this.tmp, layers = view.layers, fleet = sample?.[this.name];
    if (this.grown !== this.reveal) {
      q.identity();
      this.obstacles.forEach((o, i) => {
        const height = Math.max(0.01, (o.h + 1.5) * smooth(this._grow(o.d)));
        this.towers.setMatrixAt(i, m.compose(p.set(o.x, elevation(o.x, o.y) - 1.5, -o.y), q, s.set(o.r, height, o.r)));
      });
      this.towers.instanceMatrix.needsUpdate = true;
      this.grown = this.reveal;
    }
    decals.begin();
    decals.add(DECAL.PAD, 0, 0, 9, 9, C.ink, 0.6);
    if (layers.margins) {
      const margin = state.params[this.name].safety_margin_m;
      for (const o of this.obstacles) decals.add(DECAL.MARGIN, o.x, o.y, o.r + margin, o.r + margin, C.accent, 0.9 * this._grow(o.d), 0, o.r / (o.r + margin));
    }
    if (layers.targets) for (const t of this._targets(fleet)) {
      const on = this._grow(Math.hypot(t.x, t.y), 90), size = 9 * (0.6 + 0.4 * smooth(on));
      decals.add(DECAL.TARGET, t.x, t.y, size, size, t.done ? C.accent : C.ink, on * (t.done ? 1 : 0.9), 0, (t.progress || 0) / 100, t.done ? 1 : 0);
    }
    for (let i = 0; i < this.count; i++) {
      const x = this.pos[i * 3], up = Math.max(1, this.pos[i * 3 + 1]), y = -this.pos[i * 3 + 2], selected = this.ids[i] === state.selected;
      decals.add(DECAL.SHADOW, x, y, 2.6 * this.scale, 2.6 * this.scale, C.shadow, this.light ? 0.22 : 0.5);
      /* Camera footprint from the engine's 60 x 45 degree field of view. */
      if (fleet && this.falls[i] < 0 && (layers.footprints || selected)) {
        decals.add(DECAL.FOOTPRINT, x, y, up * 0.57735, up * 0.41421, selected ? C.ink : C.accent, selected ? 1 : 0.62, this.yaws[i]);
      }
    }
    for (const event of this._recent(1.9)) {
      const age = clamp((timeline.cursor - event.t) / 1.9, 0, 1), good = event.type === 'poi_surveyed';
      const radius = good ? 24 : event.type.includes('failure') ? 34 : 15;
      decals.add(DECAL.SHOCK, event.x, event.y, radius, radius, good ? C.accent : C.critical, 0.9, 0, age);
    }
    decals.end();
  }

  _lines(sample, next, dt, now) {
    const {live, colors: C, pos} = this, layers = view.layers, fleet = sample?.[this.name], frozen = state.paused && timeline.following;
    live.begin();
    this.trails.mesh.visible = layers.trails && Boolean(fleet);
    if (fleet && layers.links) {
      /* Pulse spacing follows the configured message rate. */
      const {links} = fleet, base = clamp(20 / Math.max(1, links.n), 0.11, 0.62), mast = elevation(0, 0) + 10, picked = state.selected;
      const spacing = 300 / Math.max(1, state.params[this.name].comm_rate_hz);
      for (let i = 0; i < links.n; i++) {
        const a = links.a[i], b = links.b[i], ia = a < 0 ? -1 : this._slot(a), ib = b < 0 ? -1 : this._slot(b);
        if ((ia < 0 && a >= 0) || (ib < 0 && b >= 0)) continue;
        const mine = picked !== null && (a === picked || b === picked), quality = 1 - links.loss[i] / 100;
        const alpha = (mine ? 0.85 : base * (picked !== null ? 0.4 : 1)) * (0.45 + 0.55 * quality);
        live.add(ia < 0 ? 0 : pos[ia * 3], ia < 0 ? mast : pos[ia * 3 + 1], ia < 0 ? 0 : pos[ia * 3 + 2],
          ib < 0 ? 0 : pos[ib * 3], ib < 0 ? mast : pos[ib * 3 + 1], ib < 0 ? 0 : pos[ib * 3 + 2],
          links.loss[i] > 60 ? C.critical : C.ink, alpha, alpha, mine ? 1.8 : 1.2, spacing, 80, 0.42);
      }
    }
    if (fleet && layers.trails && next) {
      const p = [0, 0, 0], ahead = next[this.name], span = next.t - sample.t, k = clamp((timeline.cursor - sample.t) / span, 0, 1);
      if (k > 0.02) for (let i = 0; i < Math.min(this.count, ahead.n); i++) {
        const o = i * STRIDE;
        if (this.falls[i] >= 0 || !(ahead.U[o + F.FLAGS] & 1)) continue;
        let x = fleet.U[o + F.X], y = fleet.U[o + F.Z], z = -fleet.U[o + F.Y];
        for (let j = 1; j <= 2; j++) {
          between(fleet.U, ahead.U, o, o, k * j / 2, span, p);
          live.add(x, y, z, p[0], p[2], -p[1], C.accent, 0.7, 0.7, 1.6);
          x = p[0]; y = p[2]; z = -p[1];
        }
      }
    }
    if (fleet) for (let i = 0; i < this.count; i++) {
      if (this.falls[i] >= 0) continue;
      const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2], selected = this.ids[i] === state.selected;
      const task = fleet.U[i * STRIDE + F.TASK], goal = task >= 0 && layers.targets ? fleet.pois.find(t => t.id === task && !t.done) : null;
      if (goal) live.add(x, y, z, goal.x, elevation(goal.x, goal.y) + 1, -goal.y, selected ? C.ink : C.accent, selected ? 0.9 : 0.42, 0.06, selected ? 1.8 : 1.2, 9, 14, 0.15);
      if (selected) {
        const c = Math.cos(this.yaws[i]), s = Math.sin(this.yaws[i]), w = y * 0.57735, d = y * 0.41421;
        for (const [a, b] of [[1, 1], [1, -1], [-1, -1], [-1, 1]]) {
          const gx = x + a * w * c - b * d * s, gy = -z + a * w * s + b * d * c;
          live.add(x, y, z, gx, elevation(gx, gy) + 0.3, -gy, C.ink, 0.5, 0.22, 1.1);
        }
      }
    }
    if (layers.targets) for (const t of this._targets(fleet)) {
      const on = this._grow(Math.hypot(t.x, t.y), 90), y = elevation(t.x, t.y), up = (8 + t.priority * 4) * smooth(on);
      live.add(t.x, y, -t.y, t.x, y + up, -t.y, t.done ? C.accent : C.ink, 0.55 * on, 0.15 * on, 1.3);
    }
    if (layers.wind && !calm()) {
      /* Streaks drift with the simulated wind vector, sped up so the direction reads. */
      const wind = fleet ? fleet.wind : this.world.wind_mean || [0, 0, 0];
      this.wind = this.wind ? this.wind.map((v, i) => v + ((wind[i] || 0) - v) * Math.min(1, dt * 0.8)) : [...wind];
      const [wx, wy] = this.wind, strength = Math.min(1, Math.hypot(wx, wy)) * clamp((this.reveal - 200) / 200, 0, 1);
      for (const streak of this.streaks) {
        if (!frozen) { streak.x += wx * 9 * dt; streak.y += wy * 9 * dt; streak.life += dt / streak.span; }
        if (streak.life >= 1 || Math.abs(streak.x) > HALF + 20 || Math.abs(streak.y) > HALF + 20) Object.assign(streak, this._streak(0));
        live.add(streak.x, streak.z, -streak.y, streak.x + wx * 5, streak.z, -(streak.y + wy * 5), C.ink, 0, Math.sin(Math.PI * streak.life) * 0.26 * strength, 1.1);
      }
    }
    if (!calm() && !frozen) this.held = now % 1000;
    live.material.uniforms.uTime.value = this.held;
    live.end();
  }
  _streak(life) { return {x: (Math.random() - 0.5) * 2 * HALF, y: (Math.random() - 0.5) * 2 * HALF, z: 9 + Math.random() * 46, life, span: 2.5 + Math.random() * 3}; }

  _sprites(sample, now) {
    const {sprites, colors: C, pos} = this, layers = view.layers, fleet = sample?.[this.name], still = calm();
    sprites.begin();
    this.obstacles.forEach((o, i) => {
      const blink = still ? 0.6 : Math.max(0, Math.sin(now * 2.1 + i * 1.3)) ** 6;
      if (this._grow(o.d) > 0.9) sprites.add(SPRITE.GLOW, o.x, elevation(o.x, o.y) + o.h + 0.6, -o.y, 10 + blink * 12, C.critical, 0.25 + blink * 0.75);
    });
    if (layers.targets) for (const t of this._targets(fleet)) {
      if (this._grow(Math.hypot(t.x, t.y), 90) > 0.5) sprites.add(SPRITE.DIAMOND, t.x, elevation(t.x, t.y) + 8 + t.priority * 4, -t.y, 7 + t.priority * 1.5, t.done ? C.accent : C.ink, t.done ? 0.95 : 0.75);
    }
    for (const event of this._recent(0.7)) {
      if (event.type === 'poi_surveyed') continue;
      const age = (timeline.cursor - event.t) / 0.7;
      sprites.add(SPRITE.GLOW, event.x, event.z, -event.y, 26 + 60 * age, C.critical, (1 - age) * 0.95);
    }
    for (let i = 0; i < this.count; i++) {
      const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2], dead = this.falls[i] >= 0, id = this.ids[i], selected = id === state.selected;
      const beat = still ? 0.5 : Math.max(0, Math.sin(now * 3.2 + i * 0.9)) ** 10;
      if (!dead) sprites.add(SPRITE.GLOW, x, y, z, this.light ? 16 : 26, C.accent, this.light ? 0.16 : 0.26 + beat * 0.3);
      if (selected && view.mode === 'onboard') continue;
      if (selected) sprites.add(SPRITE.RING, x, y, z, 48, C.ink, 0.95);
      else if (view.hover?.id === id && view.hover.arena === this.name) sprites.add(SPRITE.RING, x, y, z, 40, C.ink, 0.5);
      if (layers.labels || selected) sprites.add(SPRITE.LABEL, x, y, z, 30, C.ink, dead ? 0.4 : selected ? 1 : 0.82, selected ? 34 : 17, id);
    }
    if (layers.labels) sprites.add(SPRITE.LABEL, 0, elevation(0, 0) + 12, 0, 30, C.ink, 0.8, 14, CAP_GCS);
    sprites.end();
    this._project();
  }

  _project() {
    const {v} = this.tmp;
    for (let i = 0; i < this.count; i++) {
      v.set(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]).project(this.camera);
      this.screen[i * 3] = (v.x + 1) / 2 * this.width; this.screen[i * 3 + 1] = (1 - v.y) / 2 * this.height; this.screen[i * 3 + 2] = v.z;
    }
  }
  _nearest(event, reach) {
    const box = this.canvas.getBoundingClientRect(), x = event.clientX - box.left, y = event.clientY - box.top;
    let best = null, limit = reach;
    for (let i = 0; i < this.count; i++) {
      if (this.screen[i * 3 + 2] > 1) continue;
      const d = Math.hypot(this.screen[i * 3] - x, this.screen[i * 3 + 1] - y);
      if (d < limit) { limit = d; best = this.ids[i]; }
    }
    return best;
  }
  _pointer(onPick, onHover) {
    let down = null;
    this.canvas.addEventListener('pointerdown', event => { down = {x: event.clientX, y: event.clientY, t: performance.now()}; });
    this.canvas.addEventListener('pointerup', event => {
      if (!down || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5 || performance.now() - down.t > 450) return;
      onPick(this._nearest(event, 26));
    });
    this.canvas.addEventListener('pointermove', event => {
      if (event.buttons) { onHover(null); return; }
      const id = this._nearest(event, 22);
      this.canvas.style.cursor = id === null ? '' : 'pointer';
      onHover(id === null ? null : {id, arena: this.name, x: event.clientX, y: event.clientY});
    });
    this.canvas.addEventListener('pointerleave', () => onHover(null));
  }

  resize() {
    const box = this.canvas.parentElement.getBoundingClientRect();
    if (!box.width || !box.height) { this.width = 0; return; }
    const ratio = Math.min(window.devicePixelRatio || 1, view.ratioCap);
    this.width = Math.round(box.width); this.height = Math.round(box.height);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(this.width, this.height, false);
    this.camera.aspect = this.width / this.height; this.camera.updateProjectionMatrix();
    for (const layer of [this.trails, this.live, this.sprites]) {
      layer.material.uniforms.uRes.value.set(this.width * ratio, this.height * ratio);
      layer.material.uniforms.uRatio.value = ratio;
    }
  }
}
