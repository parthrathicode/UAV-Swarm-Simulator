/* WebGL building blocks shared by both arenas. Three.js r128 is a page global.

   Coordinates: the simulation is x east, y north, z up. Three.js is y up, so a
   simulated point (x, y, z) is drawn at (x, z, -y). Headings stay anticlockwise. */

/* Same formula as uav_platform/sim/world.py Terrain.elevation. */
export const elevation = (x, y) =>
  2 * Math.sin(x / 30) + 1.5 * Math.sin(y / 20) + 0.5 * Math.sin(x / 10 + y / 15);

const ELEVATION_GLSL = `
  float elev(vec2 p) {
    return 2.0 * sin(p.x / 30.0) + 1.5 * sin(p.y / 20.0) + 0.5 * sin(p.x / 10.0 + p.y / 15.0);
  }`;

export const supported = () => typeof THREE !== 'undefined' && typeof THREE.OrbitControls === 'function';

/* ── Terrain: relief, contours, grid, surveyed cells and dwell heat in one draw ── */
export function createGround(cells) {
  const texture = new THREE.DataTexture(new Uint8Array(cells * cells * 4), cells, cells, THREE.RGBAFormat);
  texture.magFilter = texture.minFilter = THREE.NearestFilter;
  texture.needsUpdate = true;
  const material = new THREE.ShaderMaterial({
    transparent: true,
    extensions: {derivatives: true},
    uniforms: {
      uCells: {value: texture}, uCount: {value: cells},
      uLow: {value: new THREE.Color()}, uHigh: {value: new THREE.Color()},
      uInk: {value: new THREE.Color()}, uAccent: {value: new THREE.Color()},
      uInkAmount: {value: 1}, uGrid: {value: 1}, uHeat: {value: 1}, uCover: {value: 1}, uRange: {value: 1},
      uReveal: {value: 0}, uRadio: {value: 150}
    },
    vertexShader: `
      ${ELEVATION_GLSL}
      varying vec2 vP;
      void main() {
        vP = position.xy;
        gl_Position = projectionMatrix * viewMatrix * vec4(position.x, elev(vP), -position.y, 1.0);
      }`,
    fragmentShader: `
      ${ELEVATION_GLSL}
      varying vec2 vP;
      uniform sampler2D uCells;
      uniform float uCount, uInkAmount, uGrid, uHeat, uCover, uRange, uReveal, uRadio;
      uniform vec3 uLow, uHigh, uInk, uAccent;
      float lines(float v, float every, float width) {
        float d = fwidth(v) / every;
        float a = abs(fract(v / every - 0.5) - 0.5);
        return (1.0 - smoothstep(0.0, d * width, a)) * (1.0 - smoothstep(0.18, 0.5, d));
      }
      void main() {
        float h = elev(vP);
        float c = cos(vP.x / 10.0 + vP.y / 15.0);
        vec2 g = vec2(cos(vP.x / 30.0) / 15.0 + c * 0.05, cos(vP.y / 20.0) * 0.075 + c / 30.0);
        vec3 n = normalize(vec3(-g.x * 4.0, 1.0, g.y * 4.0));
        float shade = dot(n, normalize(vec3(-0.55, 0.72, -0.42)));
        float edge = max(abs(vP.x), abs(vP.y));
        float inside = 1.0 - smoothstep(199.5, 200.5, edge);
        float r = length(vP);
        float seen = 1.0 - smoothstep(uReveal - 70.0, uReveal, r);

        vec3 col = mix(uLow, uHigh, smoothstep(0.35, 1.0, shade) * 0.75 + smoothstep(-4.0, 4.0, h) * 0.25);
        float ink = lines(h, 0.5, 1.1) * 0.10 + lines(h, 2.0, 1.4) * 0.20;
        float grid = max(lines(vP.x, 10.0, 1.0), lines(vP.y, 10.0, 1.0)) * 0.09
                   + max(lines(vP.x, 50.0, 1.2), lines(vP.y, 50.0, 1.2)) * 0.17;
        ink += grid * uGrid * inside;

        float px = max(fwidth(vP.x), fwidth(vP.y));
        float ring = 1.0 - smoothstep(px * 0.6, px * 1.8, abs(r - uRadio));
        float dash = step(0.5, fract(atan(vP.y, vP.x) / 6.2831853 * 72.0));
        ink += ring * dash * 0.55 * uRange;
        float border = 1.0 - smoothstep(px * 0.8, px * 2.2, abs(edge - 200.0));
        ink += border * 0.5;
        col = mix(col, uInk, clamp(ink * uInkAmount, 0.0, 0.85) * seen * mix(0.35, 1.0, inside));

        if (inside > 0.0) {
          vec2 uv = clamp((vP + 200.0) / 400.0, 0.0, 0.9999);
          vec4 cell = texture2D(uCells, uv);
          vec2 f = fract(uv * uCount);
          vec2 e = min(f, 1.0 - f) * (400.0 / uCount);
          float gap = smoothstep(0.18, 0.18 + px * 1.4, min(e.x, e.y));
          gap = mix(gap, 0.86, smoothstep(0.5, 1.5, px));
          float cover = cell.r * uCover;
          col = mix(col, uAccent, cover * gap * (0.20 + 0.55 * cell.b));
          col = mix(col, uAccent, cell.g * uHeat * gap * 0.72);
        }
        col += uAccent * exp(-abs(r - uReveal) * 0.09) * 0.5 * step(0.5, uReveal) * (1.0 - smoothstep(180.0, 420.0, uReveal));
        float fade = 1.0 - smoothstep(215.0, 430.0, length(max(abs(vP) - vec2(60.0), 0.0)) + 60.0);
        gl_FragColor = vec4(col, fade * mix(0.55, 1.0, inside));
      }`
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1000, 1000, 180, 180), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return {mesh, texture, uniforms: material.uniforms, data: texture.image.data};
}

/* ── Anti-aliased screen-space lines with per-end colour and moving dashes ────── */
export class FatLines {
  constructor(capacity, {depthTest = true, order = 4} = {}) {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.capacity = capacity;
    this.a = new Float32Array(capacity * 3); this.b = new Float32Array(capacity * 3);
    this.ca = new Float32Array(capacity * 4); this.cb = new Float32Array(capacity * 4);
    this.p = new Float32Array(capacity * 4); // width px, dash m, speed m/s, floor alpha between dashes
    this.attributes = [['iA', this.a, 3], ['iB', this.b, 3], ['iCA', this.ca, 4], ['iCB', this.cb, 4], ['iP', this.p, 4]]
      .map(([name, array, size]) => {
        const attribute = new THREE.InstancedBufferAttribute(array, size);
        attribute.setUsage(THREE.DynamicDrawUsage);
        geometry.setAttribute(name, attribute);
        return attribute;
      });
    geometry.instanceCount = 0;
    this.material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, depthTest, side: THREE.DoubleSide,
      uniforms: {uRes: {value: new THREE.Vector2(1, 1)}, uTime: {value: 0}, uRatio: {value: 1}},
      vertexShader: `
        attribute vec3 iA, iB; attribute vec4 iCA, iCB, iP;
        uniform vec2 uRes; uniform float uRatio;
        varying vec4 vC; varying float vSide, vLen, vHalf; varying vec4 vP;
        void main() {
          vec4 a = viewMatrix * vec4(iA, 1.0), b = viewMatrix * vec4(iB, 1.0);
          float near = -1.0;
          if (a.z > near && b.z > near) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          if (a.z > near) a = mix(a, b, (near - a.z) / (b.z - a.z));
          if (b.z > near) b = mix(b, a, (near - b.z) / (a.z - b.z));
          vec4 pa = projectionMatrix * a, pb = projectionMatrix * b;
          vec2 d = (pb.xy / pb.w - pa.xy / pa.w) * uRes;
          d = length(d) < 1e-4 ? vec2(1.0, 0.0) : normalize(d);
          vec4 q = mix(pa, pb, position.x);
          vHalf = iP.x * uRatio * 0.5 + 0.75;
          q.xy += vec2(-d.y, d.x) * position.y * vHalf * 2.0 / uRes * q.w;
          vSide = position.y * vHalf;
          vLen = position.x * distance(iA, iB);
          vC = mix(iCA, iCB, position.x); vP = iP;
          gl_Position = q;
        }`,
      fragmentShader: `
        uniform float uTime, uRatio;
        varying vec4 vC, vP; varying float vSide, vLen, vHalf;
        void main() {
          float alpha = vC.a * (1.0 - smoothstep(vHalf - 1.0, vHalf, abs(vSide)));
          if (vP.y > 0.0) {
            float s = fract((vLen - uTime * vP.z) / vP.y);
            alpha *= mix(vP.w, 1.0, smoothstep(0.62, 0.80, s) * (1.0 - smoothstep(0.94, 1.0, s)));
          }
          if (alpha < 0.003) discard;
          gl_FragColor = vec4(vC.rgb, alpha);
        }`
    });
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    this.count = 0;
  }
  begin(at = 0) { this.count = at; }
  add(ax, ay, az, bx, by, bz, color, alphaA, alphaB, width = 1.5, dash = 0, speed = 0, floor = 0) {
    const i = this.count;
    if (i >= this.capacity) return;
    const i3 = i * 3, i4 = i * 4;
    this.a[i3] = ax; this.a[i3 + 1] = ay; this.a[i3 + 2] = az;
    this.b[i3] = bx; this.b[i3 + 1] = by; this.b[i3 + 2] = bz;
    this.ca[i4] = this.cb[i4] = color.r; this.ca[i4 + 1] = this.cb[i4 + 1] = color.g; this.ca[i4 + 2] = this.cb[i4 + 2] = color.b;
    this.ca[i4 + 3] = alphaA; this.cb[i4 + 3] = alphaB;
    this.p[i4] = width; this.p[i4 + 1] = dash; this.p[i4 + 2] = speed; this.p[i4 + 3] = floor;
    this.count++;
  }
  end() {
    this.mesh.geometry.instanceCount = this.count;
    for (const attribute of this.attributes) {
      attribute.updateRange.count = this.count * attribute.itemSize;
      attribute.needsUpdate = this.count > 0;
    }
  }
}

/* ── Ground decals draped on the terrain: footprints, targets, margins, shocks ── */
export const DECAL = {FOOTPRINT: 0, TARGET: 1, MARGIN: 2, SHOCK: 3, SHADOW: 4, PAD: 5};
export class Decals {
  constructor(capacity) {
    const plane = new THREE.PlaneGeometry(2, 2, 8, 8);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', plane.attributes.position);
    geometry.setIndex(plane.index);
    this.capacity = capacity;
    this.t = new Float32Array(capacity * 4); // x, y, half width, half height
    this.d = new Float32Array(capacity * 4); // type, rotation, value 1, value 2
    this.c = new Float32Array(capacity * 4);
    this.attributes = [['iT', this.t], ['iD', this.d], ['iC', this.c]].map(([name, array]) => {
      const attribute = new THREE.InstancedBufferAttribute(array, 4);
      attribute.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, attribute);
      return attribute;
    });
    geometry.instanceCount = 0;
    this.material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      extensions: {derivatives: true},
      vertexShader: `
        ${ELEVATION_GLSL}
        attribute vec4 iT, iD, iC;
        varying vec2 vQ, vHalf; varying vec4 vD, vC;
        void main() {
          vQ = position.xy; vD = iD; vC = iC; vHalf = iT.zw;
          vec2 p = position.xy * iT.zw;
          float c = cos(iD.y), s = sin(iD.y);
          vec2 w = iT.xy + vec2(p.x * c - p.y * s, p.x * s + p.y * c);
          vec4 q = viewMatrix * vec4(w.x, elev(w) + 0.15, -w.y, 1.0);
          q.xyz *= 0.992; /* lift towards the camera so slopes never bury the decal */
          gl_Position = projectionMatrix * q;
        }`,
      fragmentShader: `
        varying vec2 vQ, vHalf; varying vec4 vD, vC;
        float band(float d, float at, float w) { float p = fwidth(d); return 1.0 - smoothstep(w, w + p * 1.5, abs(d - at)); }
        void main() {
          float a = 0.0; vec3 col = vC.rgb;
          float r = length(vQ);
          if (vD.x < 0.5) {               /* camera footprint: corner brackets and a faint fill */
            vec2 m = (1.0 - abs(vQ)) * vHalf;
            vec2 p = fwidth(vQ) * vHalf;
            float near = 1.0 - smoothstep(0.0, max(p.x, p.y) * 1.8 + 0.12, min(m.x, m.y));
            float corner = step(max(m.x, m.y), min(vHalf.x, vHalf.y) * 0.62);
            a = near * corner * 0.85 + 0.09;
          } else if (vD.x < 1.5) {        /* survey target: progress arc; filled once surveyed */
            float done = vD.w, progress = vD.z;
            float turn = fract(0.25 - atan(vQ.y, vQ.x) / 6.2831853);
            a = band(r, 0.82, 0.035) * 0.35;
            a = max(a, band(r, 0.82, 0.07) * step(turn, progress) * step(0.001, progress));
            a = max(a, band(r, 0.82, 0.05) * done * 0.9);
            a = max(a, (1.0 - smoothstep(0.2, 0.24, r)) * mix(0.9, 0.65, done));
            a = max(a, (1.0 - smoothstep(0.78, 0.8, r)) * 0.16 * done);
          } else if (vD.x < 2.5) {        /* safety margin around an obstacle */
            float inner = vD.z;
            a = band(r, 0.985, 0.006) * 0.9 + (1.0 - smoothstep(0.98, 1.0, r)) * smoothstep(inner - 0.02, inner, r) * 0.22;
          } else if (vD.x < 3.5) {        /* expanding shock; value 1 is age from 0 to 1 */
            float at = 1.0 - pow(1.0 - vD.z, 3.0);
            a = (1.0 - smoothstep(0.0, 0.16, abs(r - at * 0.86))) * (1.0 - vD.z);
            a += (1.0 - smoothstep(0.0, at * 0.86 + 0.001, r)) * 0.35 * (1.0 - vD.z);
          } else if (vD.x < 4.5) {        /* soft contact shadow */
            a = pow(max(0.0, 1.0 - r), 1.6);
          } else {                        /* ground station pad */
            a = band(r, 0.95, 0.02) + band(r, 0.6, 0.012) * 0.6
              + step(min(abs(vQ.x), abs(vQ.y)), 0.012) * step(r, 0.95) * 0.35;
          }
          a *= vC.a;
          if (a < 0.004) discard;
          gl_FragColor = vec4(col, min(a, 1.0));
        }`
    });
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.count = 0;
  }
  begin() { this.count = 0; }
  add(type, x, y, halfW, halfH, color, alpha, rotation = 0, v1 = 0, v2 = 0) {
    const i = this.count * 4;
    if (this.count >= this.capacity) return;
    this.t[i] = x; this.t[i + 1] = y; this.t[i + 2] = halfW; this.t[i + 3] = halfH;
    this.d[i] = type; this.d[i + 1] = rotation; this.d[i + 2] = v1; this.d[i + 3] = v2;
    this.c[i] = color.r; this.c[i + 1] = color.g; this.c[i + 2] = color.b; this.c[i + 3] = alpha;
    this.count++;
  }
  end() {
    this.mesh.geometry.instanceCount = this.count;
    for (const attribute of this.attributes) {
      attribute.updateRange.count = this.count * 4;
      attribute.needsUpdate = this.count > 0;
    }
  }
}

/* ── Constant-size screen sprites: glows, selection rings and text labels ─────── */
export const SPRITE = {GLOW: 0, RING: 1, LABEL: 2, DIAMOND: 3};
const ATLAS = 8;
export class Sprites {
  constructor(capacity) {
    const geometry = new THREE.BufferGeometry();
    this.capacity = capacity;
    this.pos = new Float32Array(capacity * 3);
    this.c = new Float32Array(capacity * 4);
    this.d = new Float32Array(capacity * 4); // type, size px, lift px, atlas cell
    this.attributes = [['position', this.pos, 3], ['iC', this.c, 4], ['iD', this.d, 4]].map(([name, array, size]) => {
      const attribute = new THREE.BufferAttribute(array, size);
      attribute.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, attribute);
      return attribute;
    });
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.canvas.height = ATLAS * 128;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.flipY = false;
    this.material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, depthTest: false,
      extensions: {derivatives: true},
      uniforms: {uAtlas: {value: this.texture}, uRatio: {value: 1}, uRes: {value: new THREE.Vector2(1, 1)}},
      vertexShader: `
        attribute vec4 iC, iD;
        uniform float uRatio; uniform vec2 uRes;
        varying vec4 vC, vD;
        void main() {
          vC = iC; vD = iD;
          vec4 q = projectionMatrix * viewMatrix * vec4(position, 1.0);
          q.y += iD.z * uRatio * 2.0 / uRes.y * q.w;
          gl_Position = q;
          gl_PointSize = iD.y * uRatio;
        }`,
      fragmentShader: `
        uniform sampler2D uAtlas;
        varying vec4 vC, vD;
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0; float r = length(p); float a;
          if (vD.x < 0.5) a = pow(max(0.0, 1.0 - r), 2.2);
          else if (vD.x < 1.5) { float w = fwidth(r); a = 1.0 - smoothstep(w, w * 2.4, abs(r - 0.88)); }
          else if (vD.x < 2.5) {
            vec2 cell = vec2(mod(vD.w, ${ATLAS}.0), floor(vD.w / ${ATLAS}.0));
            vec4 t = texture2D(uAtlas, (cell + gl_PointCoord) / ${ATLAS}.0);
            if (t.a * vC.a < 0.01) discard;
            gl_FragColor = vec4(t.rgb, t.a * vC.a); return;
          } else { float m = abs(p.x) + abs(p.y); float w = fwidth(m); a = 1.0 - smoothstep(0.9 - w, 0.9, m); }
          a *= vC.a;
          if (a < 0.004) discard;
          gl_FragColor = vec4(vC.rgb, a);
        }`
    });
    this.mesh = new THREE.Points(geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 8;
    this.count = 0;
  }
  /* Cells 0-49 are vehicle ids, 50-61 wider captions. */
  paintAtlas(ink, halo, captions = {}) {
    const g = this.canvas.getContext('2d');
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    const write = (cell, text, size) => {
      const x = (cell % ATLAS) * 128 + 64, y = Math.floor(cell / ATLAS) * 128 + 64;
      g.font = `700 ${size}px B612, ui-monospace, Consolas, monospace`;
      g.lineWidth = 12; g.strokeStyle = halo; g.strokeText(text, x, y);
      g.fillStyle = ink; g.fillText(text, x, y);
    };
    for (let id = 0; id < 50; id++) write(id, 'U' + String(id).padStart(2, '0'), 50);
    for (const [cell, text] of Object.entries(captions)) write(Number(cell), text, 50);
    this.texture.needsUpdate = true;
  }
  begin() { this.count = 0; }
  add(type, x, y, z, size, color, alpha, lift = 0, cell = 0) {
    const i = this.count;
    if (i >= this.capacity) return;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.c[i * 4] = color.r; this.c[i * 4 + 1] = color.g; this.c[i * 4 + 2] = color.b; this.c[i * 4 + 3] = alpha;
    this.d[i * 4] = type; this.d[i * 4 + 1] = size; this.d[i * 4 + 2] = lift; this.d[i * 4 + 3] = cell;
    this.count++;
  }
  end() {
    this.mesh.geometry.setDrawRange(0, this.count);
    for (const attribute of this.attributes) attribute.needsUpdate = true;
  }
}

/* ── Quadcopter: one merged airframe and one blurred rotor disc, both instanced ── */
function merge(parts) {
  const position = [], normal = [], color = [];
  const v = new THREE.Vector3(), nm = new THREE.Matrix3();
  for (const {geometry, matrix, tint} of parts) {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    nm.getNormalMatrix(matrix);
    const p = flat.attributes.position, n = flat.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(matrix); position.push(v.x, v.y, v.z);
      v.fromBufferAttribute(n, i).applyMatrix3(nm).normalize(); normal.push(v.x, v.y, v.z);
      color.push(tint.r, tint.g, tint.b);
    }
    geometry.dispose();
    if (flat !== geometry) flat.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  merged.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  merged.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  return merged;
}

export const ROTORS = [[1.28, 1.28, 1], [1.28, -1.28, -1], [-1.28, -1.28, 1], [-1.28, 1.28, -1]];

/* Nose along +x. Span is about 4.4 units before scaling. */
export function airframe(accent, shell) {
  const dark = new THREE.Color(shell).multiplyScalar(0.55);
  const body = new THREE.Color(shell), lit = new THREE.Color(accent), lens = new THREE.Color(0x10181a);
  const part = (geometry, tint, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => ({
    geometry, tint,
    matrix: new THREE.Matrix4().compose(new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz))
  });
  const parts = [
    part(new THREE.SphereGeometry(1, 14, 9), body, 0, 0, 0, 0, 0, 0, 0.98, 0.34, 0.52),
    part(new THREE.SphereGeometry(1, 12, 6), lit, 0.12, 0.17, 0, 0, 0, 0, 0.62, 0.24, 0.34),
    part(new THREE.SphereGeometry(0.2, 8, 6), lens, 0.72, -0.26, 0),
    part(new THREE.BoxGeometry(1.5, 0.05, 0.07), dark, 0, -0.66, 0.5),
    part(new THREE.BoxGeometry(1.5, 0.05, 0.07), dark, 0, -0.66, -0.5)
  ];
  for (const z of [0.5, -0.5]) for (const x of [0.4, -0.4]) parts.push(part(new THREE.BoxGeometry(0.05, 0.5, 0.05), dark, x, -0.42, z * 0.86, z > 0 ? -0.3 : 0.3));
  ROTORS.forEach(([x, z]) => {
    parts.push(part(new THREE.BoxGeometry(1.62, 0.11, 0.15), dark, x * 0.55, 0.06, z * 0.55, 0, -Math.atan2(z, x), 0));
    parts.push(part(new THREE.CylinderGeometry(0.17, 0.2, 0.34, 8), body, x, 0.16, z));
    parts.push(part(new THREE.TorusGeometry(0.9, 0.04, 4, 22), lit, x, 0.3, z, Math.PI / 2));
  });
  return merge(parts);
}

export function rotorMaterial(tint) {
  const size = 128, canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  g.translate(size / 2, size / 2);
  g.fillStyle = 'rgba(255,255,255,.10)';
  g.beginPath(); g.arc(0, 0, 60, 0, Math.PI * 2); g.fill();
  for (let blade = 0; blade < 2; blade++) {
    for (let k = 0; k < 14; k++) {
      g.fillStyle = `rgba(255,255,255,${0.55 * (1 - k / 14) ** 1.6})`;
      g.beginPath(); g.moveTo(0, 0);
      g.arc(0, 0, 60, blade * Math.PI - k * 0.075 - 0.08, blade * Math.PI - k * 0.075); g.fill();
    }
  }
  return new THREE.MeshBasicMaterial({map: new THREE.CanvasTexture(canvas), color: tint, transparent: true, depthWrite: false, side: THREE.DoubleSide});
}
