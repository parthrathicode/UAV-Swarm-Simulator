/* Flight recorder. Every frame pair is normalised, stored and replayable, and the
   same cursor drives the 3D arenas, the read-outs, the charts and the 2D maps. */
import {ARENAS, clamp, emit, state} from './store.js';

export const LIMIT = 1200;         // samples kept: ten simulated minutes at 2 Hz
export const STRIDE = 13;          // numbers stored per vehicle
export const F = {ID: 0, X: 1, Y: 2, Z: 3, VX: 4, VY: 5, VZ: 6, YAW: 7, PITCH: 8, ROLL: 9, BATTERY: 10, FLAGS: 11, TASK: 12};
export const FLAG = {ALIVE: 1, GPS: 2, HOME: 4};

export const timeline = {
  samples: [], events: [], deaths: {baseline: new Map(), tuned: new Map()},
  cursor: 0, index: -1, following: true, playing: false, lastArrival: null
};

/* Mirrors uav_platform/api/metrics.py so live values match the stored ones. */
export function indices({n, alive, coverage, collisions, latency, pdr, battery, mission}) {
  const expected = clamp(3.2 * Math.sqrt(n), 1, 35);
  const scalability = {
    coverage: 0.35 * clamp(coverage / expected * 100, 0, 100),
    throughput: 0.35 * clamp(100 * clamp(1 - latency / 250, 0, 1) * clamp(pdr, 0, 1), 0, 100),
    safety: 0.30 * clamp(100 * (1 - collisions / Math.max(1, 0.5 * n)), 0, 100)
  };
  const robustness = {
    mission: 0.35 * clamp(mission, 0, 100),
    survival: 0.30 * clamp(100 * (alive / n) * Math.max(0, 1 - collisions / n), 0, 100),
    connectivity: 0.20 * clamp(100 * pdr, 0, 100),
    battery: 0.15 * clamp(battery, 0, 100)
  };
  const total = parts => Object.values(parts).reduce((a, b) => a + b, 0);
  return {scalability: total(scalability), robustness: total(robustness), parts: {scalability, robustness}};
}

function normalise(frame) {
  const uavs = frame.uavs || [], n = uavs.length;
  const U = new Float32Array(n * STRIDE);
  let alive = 0, gps = 0, batteryAll = 0, batteryAlive = 0;
  uavs.forEach((u, i) => {
    const living = u.alive !== false, flags = (living ? 1 : 0) | (u.gps_ok !== false ? 2 : 0) | (u.returning_home ? 4 : 0);
    U.set([u.id, u.x, u.y, u.z, u.vx || 0, u.vy || 0, u.vz || 0, u.yaw || 0, u.pitch || 0, u.roll || 0,
      u.battery_pct || 0, flags, u.task_id ?? -1], i * STRIDE);
    batteryAll += u.battery_pct || 0;
    if (living) { alive++; batteryAlive += u.battery_pct || 0; if (u.gps_ok !== false) gps++; }
  });
  const list = (frame.comm_graph?.links || []).filter(link => link.active);
  const links = {n: list.length, a: new Int8Array(list.length), b: new Int8Array(list.length), loss: new Uint8Array(list.length)};
  let loss = 0;
  list.forEach((link, i) => {
    links.a[i] = link.uav_a; links.b[i] = link.uav_b; links.loss[i] = clamp(link.packet_loss_pct, 0, 100);
    loss += clamp(link.packet_loss_pct, 0, 100);
  });
  const pois = (frame.pois || []).map(p => ({id: p.id, x: p.x, y: p.y, priority: p.priority, done: Boolean(p.surveyed), progress: p.survey_progress_pct || 0, by: p.discovered_by_uav ?? -1}));
  const surveyed = pois.filter(p => p.done).length;
  const pdr = list.length ? 1 - loss / list.length / 100 : clamp(frame.connectivity_ratio, 0, 1);
  const m = {
    n, alive, gps, coverage: Number(frame.coverage_pct || 0), collisions: Number(frame.collisions || 0),
    latency: Number(frame.avg_latency_ms || 0), connect: Number(frame.connectivity_ratio || 0) * 100,
    links: list.length, pdr, delivery: pdr * 100, battery: alive ? batteryAlive / alive : NaN,
    surveyed, pois: pois.length, mission: surveyed / Math.max(1, pois.length) * 100
  };
  Object.assign(m, indices({n: Math.max(1, n), alive, coverage: m.coverage, collisions: m.collisions, latency: m.latency,
    pdr, battery: batteryAll / Math.max(1, n), mission: m.mission}));
  return {U, n, links, pois, cover: frame.coverage_bits || '', wind: frame.wind || [0, 0, 0], m};
}

export const vehicle = (side, id) => {
  for (let i = 0; i < side.n; i++) if (side.U[i * STRIDE] === id) return i * STRIDE;
  return -1;
};

function place(side, event) {
  const ids = [event.uav_id, event.uav_a, event.uav_b].filter(Number.isInteger);
  if (event.type === 'poi_surveyed') { const p = side.pois.find(q => q.id === event.poi_id); if (p) return {x: p.x, y: p.y, z: 0}; }
  const at = ids.map(id => vehicle(side, id)).filter(o => o >= 0);
  if (!at.length) return {x: 0, y: 0, z: 0};
  const average = k => at.reduce((s, o) => s + side.U[o + k], 0) / at.length;
  return {x: average(F.X), y: average(F.Y), z: average(F.Z)};
}

export function record(pair) {
  const sample = {t: Number(pair.baseline.t || 0), baseline: normalise(pair.baseline), tuned: normalise(pair.tuned)};
  const previous = timeline.samples[timeline.samples.length - 1];
  if (previous && sample.t <= previous.t) return;
  const fresh = [];
  for (const arena of ARENAS) {
    const side = sample[arena];
    if (previous && previous[arena].cover === side.cover) side.cover = previous[arena].cover;
    for (const event of pair[arena].events || []) {
      const entry = {...event, arena, t: Number(event.t ?? sample.t), ...place(side, event)};
      fresh.push(entry);
    }
    for (let i = 0; i < side.n; i++) {
      const id = side.U[i * STRIDE];
      if (!(side.U[i * STRIDE + F.FLAGS] & 1) && !timeline.deaths[arena].has(id)) timeline.deaths[arena].set(id, sample.t);
    }
  }
  timeline.samples.push(sample);
  timeline.events.push(...fresh);
  timeline.lastArrival = performance.now();
  if (timeline.samples.length > LIMIT) {
    timeline.samples.shift(); timeline.index = Math.max(-1, timeline.index - 1);
    const first = timeline.samples[0].t;
    while (timeline.events.length && timeline.events[0].t < first - 1) timeline.events.shift();
  }
  emit('recorded', {sample, events: fresh});
}

export function clear() {
  Object.assign(timeline, {samples: [], events: [], cursor: 0, index: -1, following: true, playing: false, lastArrival: null});
  timeline.deaths = {baseline: new Map(), tuned: new Map()};
  emit('cleared');
}

export const first = () => timeline.samples[0]?.t ?? 0;
export const last = () => timeline.samples[timeline.samples.length - 1]?.t ?? 0;
export const current = () => timeline.samples[timeline.index] ?? null;

export function seek(t, {keepPlaying = false} = {}) {
  if (!timeline.samples.length) return;
  timeline.following = false;
  if (!keepPlaying) timeline.playing = false;
  timeline.cursor = clamp(t, first(), last());
  emit('transport');
}
export function follow() {
  timeline.following = true; timeline.playing = false;
  if (!state.running) timeline.cursor = last();
  emit('transport');
}
export function play() {
  if (!timeline.samples.length) return;
  if (timeline.playing) timeline.playing = false;
  else {
    if (timeline.cursor >= last() - 0.01) timeline.cursor = first();
    timeline.following = false; timeline.playing = true;
  }
  emit('transport');
}

/* Advance the cursor. Live view trails the newest sample by half a second so there
   is always a later sample to interpolate towards. */
export function tick(dt) {
  const {samples} = timeline;
  if (!samples.length) return;
  const end = last();
  if (timeline.following) {
    const goal = state.running ? end - 0.5 : end;
    const gap = goal - timeline.cursor;
    if (gap > 4 || timeline.index < 0) timeline.cursor = Math.max(first(), goal);
    else if (!state.paused || !state.running) timeline.cursor += dt * state.speed * clamp(1 + gap * 0.7, 0.4, 2.2);
    timeline.cursor = Math.min(timeline.cursor, end);
  } else if (timeline.playing) {
    timeline.cursor += dt * state.speed;
    if (timeline.cursor >= end) { timeline.cursor = end; timeline.playing = false; if (state.running) timeline.following = true; emit('transport'); }
  }
  timeline.cursor = Math.max(timeline.cursor, first());

  let i = clamp(timeline.index, 0, samples.length - 1);
  while (i < samples.length - 1 && samples[i + 1].t <= timeline.cursor + 1e-6) i++;
  while (i > 0 && samples[i].t > timeline.cursor + 1e-6) i--;
  if (i !== timeline.index) {
    const jumped = i !== timeline.index + 1;
    timeline.index = i;
    emit('sample', {sample: samples[i], index: i, jumped});
  }
}

/* Cubic Hermite position between two samples, using the simulated velocities. */
export function between(a, b, offsetA, offsetB, k, dt, out) {
  const k2 = k * k, k3 = k2 * k;
  const h00 = 2 * k3 - 3 * k2 + 1, h10 = (k3 - 2 * k2 + k) * dt, h01 = 3 * k2 - 2 * k3, h11 = (k3 - k2) * dt;
  for (let c = 0; c < 3; c++) {
    out[c] = h00 * a[offsetA + 1 + c] + h10 * a[offsetA + 4 + c] + h01 * b[offsetB + 1 + c] + h11 * b[offsetB + 4 + c];
  }
  return out;
}

/* ── Replay files ─────────────────────────────────────────────────────────────── */
const r2 = v => Math.round(v * 100) / 100;
export function exportReplay() {
  const compact = side => Array.from({length: side.n}, (_, i) => {
    const o = i * STRIDE, u = side.U;
    return {id: u[o], x: r2(u[o + 1]), y: r2(u[o + 2]), z: r2(u[o + 3]), vx: r2(u[o + 4]), vy: r2(u[o + 5]), vz: r2(u[o + 6]),
      yaw: r2(u[o + 7]), battery: r2(u[o + 10]), gps: Boolean(u[o + 11] & 2), alive: Boolean(u[o + 11] & 1), task: u[o + 12]};
  });
  const metrics = m => Object.fromEntries(['coverage', 'collisions', 'latency', 'connect', 'links', 'pdr', 'surveyed', 'pois', 'scalability', 'robustness'].map(k => [k, r2(m[k])]));
  return JSON.stringify({
    version: 2, config: state.config, params: state.params, world: state.world,
    events: timeline.events.map(({x, y, z, ...event}) => ({...event, x: r2(x), y: r2(y), z: r2(z)})),
    samples: timeline.samples.map(s => ({t: r2(s.t), b: compact(s.baseline), tuned: compact(s.tuned),
      m: {b: metrics(s.baseline.m), tuned: metrics(s.tuned.m)},
      p: [s.baseline, s.tuned].map(side => side.pois.map(p => [r2(p.progress), p.done ? 1 : 0]))}))
  });
}

export function importReplay(data) {
  const valid = data && [1, 2].includes(data.version) && Array.isArray(data.samples) && data.samples.length &&
    data.samples.length <= LIMIT && data.samples.every(s => Number.isFinite(s.t) && s.t >= 0 &&
      [s.b, s.tuned].every(list => Array.isArray(list) && list.length <= 50 && list.every(u => u && Number.isFinite(u.x) && Number.isFinite(u.y))));
  if (!valid) throw new Error('This file is not an AERO-SWARM replay.');
  clear();
  const targets = Array.isArray(data.world?.pois) ? data.world.pois : [];
  const side = (list, m, progress) => {
    const n = list.length, U = new Float32Array(n * STRIDE);
    let alive = 0;
    list.forEach((u, i) => {
      const living = u.alive !== false; if (living) alive++;
      U.set([Number.isInteger(u.id) ? u.id : i, u.x, u.y, Number.isFinite(u.z) ? u.z : 20, u.vx || 0, u.vy || 0, u.vz || 0, u.yaw || 0, 0, 0,
        Number.isFinite(u.battery) ? u.battery : NaN, (living ? 1 : 0) | (u.gps !== false ? 2 : 0), u.task ?? -1], i * STRIDE);
    });
    const number = key => Number.isFinite(m?.[key]) ? m[key] : NaN;
    const batteries = list.filter(u => u.alive !== false && Number.isFinite(u.battery)).map(u => u.battery);
    const pdr = number('pdr');
    const metrics = {n, alive, gps: list.filter(u => u.alive !== false && u.gps !== false).length, coverage: number('coverage'), collisions: number('collisions'),
      latency: number('latency'), connect: number('connect'), links: number('links'), pdr, delivery: pdr * 100,
      battery: batteries.length ? batteries.reduce((a, b) => a + b, 0) / batteries.length : NaN,
      surveyed: number('surveyed'), pois: number('pois'), scalability: number('scalability'), robustness: number('robustness'), parts: null};
    const pois = targets.map((p, i) => ({...p, progress: progress?.[i]?.[0] || 0, done: Boolean(progress?.[i]?.[1]), by: -1}));
    return {U, n, pois, links: {n: 0, a: [], b: [], loss: []}, cover: '', wind: data.world?.wind_mean || [0, 0, 0], m: metrics};
  };
  for (const s of data.samples) {
    const sample = {t: s.t, baseline: side(s.b, s.m?.b, s.p?.[0]), tuned: side(s.tuned, s.m?.tuned, s.p?.[1])};
    for (const arena of ARENAS) for (let i = 0; i < sample[arena].n; i++) {
      const o = i * STRIDE, id = sample[arena].U[o];
      if (!(sample[arena].U[o + F.FLAGS] & 1) && !timeline.deaths[arena].has(id)) timeline.deaths[arena].set(id, s.t);
    }
    timeline.samples.push(sample);
  }
  timeline.events = (Array.isArray(data.events) ? data.events : []).filter(e => e && Number.isFinite(e.t) && ARENAS.includes(e.arena))
    .map(e => ({...e, type: String(e.type), x: Number(e.x) || 0, y: Number(e.y) || 0, z: Number(e.z) || 0}));
  timeline.following = false; timeline.cursor = first();
  emit('transport');
}
