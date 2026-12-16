/* Mission screen: arenas, comparison spine, flight recorder and control dock. */
import {$, ARENAS, LETTER, PARAMS, calm, clamp, clock, countTo, emit, fmt, h, load, on, save, signed, state, toast, trim, uid} from './store.js';
import {Arena, view} from './arena.js';
import {supported} from './gl.js';
import {tip, tipRow} from './charts.js';
import {F, STRIDE, current, first, follow, last, play, seek, timeline, vehicle} from './timeline.js';
import {nextSeed, pause, preview, sendLive, shuffle, start, stop} from './link.js';
import {openEditor} from './editor.js';

export const arenas = {baseline: null, tuned: null};
const P = {baseline: 'b', tuned: 't'};

export const SCENARIOS = [
  {id: 'nominal', name: 'Nominal', noise: 1, loss: 10, gps: false, kill: false},
  {id: 'calm', name: 'Calm conditions', noise: 0.3, loss: 0, gps: false, kill: false},
  {id: 'radio', name: 'Contested radio', noise: 1, loss: 45, gps: false, kill: false},
  {id: 'gps', name: 'GPS denied', noise: 2, loss: 10, gps: true, kill: false},
  {id: 'loss', name: 'Vehicle loss', noise: 1, loss: 10, gps: false, kill: true},
  {id: 'worst', name: 'Combined stress', noise: 2.5, loss: 40, gps: true, kill: true}
];

/* ── Arenas ───────────────────────────────────────────────────────────────────── */
export function theme() {
  const css = getComputedStyle(document.documentElement), light = document.documentElement.dataset.theme === 'light';
  for (const name of ARENAS) arenas[name]?.setTheme(css, light);
}

function build() {
  if (!supported()) {
    for (const name of ARENAS) $(P[name] + '-scene-label').textContent = '3D library did not load. Check the internet connection, then reload. All read-outs still work.';
    return;
  }
  for (const name of ARENAS) {
    try {
      arenas[name] = new Arena($('canvas-' + name), name, {onPick: select, onHover: hover, onGrab: () => showMode('orbit')});
      arenas[name].resize();
    } catch (error) {
      $(P[name] + '-scene-label').textContent = 'This browser could not start WebGL, so the 3D view is unavailable.';
      console.error(error);
    }
  }
  theme();
  document.fonts?.load('700 50px B612').then(() => ARENAS.forEach(name => arenas[name]?.paintLabels())).catch(() => {});
}

function hover(hit) {
  view.hover = hit;
  if (!hit) { tip(null); return; }
  const rows = [h('div', {class: 'tip-title', text: `${uid(hit.id)} in arena ${LETTER[hit.arena]}`})], sample = current();
  if (sample) {
    const side = sample[hit.arena], o = vehicle(side, hit.id), kind = LETTER[hit.arena].toLowerCase();
    if (o >= 0) rows.push(...(side.U[o + F.FLAGS] & 1
      ? [tipRow(kind, 'Altitude', fmt(side.U[o + F.Z], 0, ' m')), tipRow(kind, 'Battery', fmt(side.U[o + F.BATTERY], 0, '%'))]
      : [h('div', {class: 'tip-line', text: 'Lost'})]));
  }
  tip(rows, hit.x, hit.y);
}

function showMode(mode) {
  view.mode = mode; $('sel-cam').value = mode;
  $('veh-follow').setAttribute('aria-pressed', String(mode === 'follow'));
  $('veh-onboard').setAttribute('aria-pressed', String(mode === 'onboard'));
}
export function setMode(mode) {
  const riding = mode === 'follow' || mode === 'onboard';
  if (riding && state.selected === null) select(current()?.baseline.U[0] ?? 0);
  showMode(mode);
  for (const name of ARENAS) {
    const arena = arenas[name];
    if (!arena) continue;
    view.leader = null; arena.tween = null;
    if (mode === 'follow') arena.followStart();
    else if (mode !== 'onboard' && mode !== 'auto') arena.moveTo(mode === 'cinematic' ? 'orbit' : mode);
  }
}
export function setLinked(linked) {
  view.linked = linked; view.leader = null;
  $('btn-sync').setAttribute('aria-pressed', String(linked));
  $('btn-sync').title = linked ? 'Synchronized cameras: on' : 'Synchronized cameras: off';
  if (linked && arenas.baseline) view.leader = arenas.baseline;
}
export function focusArena(name) {
  const stage = $('stage');
  if (!name || stage.dataset.focus === name) delete stage.dataset.focus; else stage.dataset.focus = name;
  document.querySelectorAll('[data-focus-arena]').forEach(button => {
    const only = stage.dataset.focus === button.dataset.focusArena;
    button.setAttribute('aria-pressed', String(only));
    button.setAttribute('aria-label', only ? 'Show both arenas' : `Show only arena ${LETTER[button.dataset.focusArena]}`);
  });
}

/* ── Vehicle selection, shared by both arenas and the fleet inspector ───────────── */
const fleetIds = () => {
  const side = current()?.baseline;
  return side ? Array.from({length: side.n}, (_, i) => side.U[i * STRIDE]) : (state.world?.uavs || []).map(u => u.id);
};
export function select(id) {
  state.selected = id;
  if (id === null && (view.mode === 'follow' || view.mode === 'onboard')) setMode('auto');
  else if (id !== null && view.mode === 'follow') ARENAS.forEach(name => arenas[name]?.followStart());
  renderVehicle();
  emit('selected', id);
}
function step(by) {
  const ids = fleetIds();
  if (ids.length) select(ids[(ids.indexOf(state.selected) + by + ids.length) % ids.length]);
}
export function failVehicle(id) {
  if (!state.running || state.failures.has(id)) return;
  state.failures.add(id);
  sendLive(); switches();
  toast(`${uid(id)} is failing in both arenas.`, {kind: 'critical'});
}
function renderVehicle() {
  const id = state.selected, sample = current();
  $('vehicle-actions').hidden = id === null;
  if (id !== null) {
    $('veh-name').textContent = uid(id);
    $('veh-fail').disabled = !state.running || state.failures.has(id);
    $('veh-fail').title = state.running ? '' : 'Available while a mission is running';
  }
  for (const name of ARENAS) {
    const card = $(P[name] + '-vehicle'), side = sample?.[name], o = side ? vehicle(side, id) : -1;
    card.hidden = id === null || o < 0;
    if (card.hidden) continue;
    const u = k => side.U[o + F[k]], alive = u('FLAGS') & 1, task = u('TASK');
    const status = !alive ? 'Lost' : u('FLAGS') & 4 ? 'Returning home' : task >= 0 ? `To target ${task}` : 'Sweeping';
    const rows = [['Altitude', fmt(u('Z'), 1, ' m')], ['Speed', fmt(Math.hypot(u('VX'), u('VY'), u('VZ')), 1, ' m/s')], ['Battery', fmt(u('BATTERY'), 1, '%')], ['GPS', u('FLAGS') & 2 ? 'Fix' : 'No fix']];
    card.replaceChildren(h('header', {}, h('b', {text: uid(id)}), h('span', {text: status})), h('dl', {}, rows.map(([k, v]) => [h('dt', {text: k}), h('dd', {text: alive ? v : '—'})])));
  }
}

/* ── Read-outs ────────────────────────────────────────────────────────────────── */
let lastHits = {baseline: 0, tuned: 0};
function readouts({sample, jumped}) {
  for (const name of ARENAS) {
    const p = P[name], m = sample[name].m;
    countTo($(p + '-cov'), m.coverage, v => v.toFixed(1) + '%');
    $(p + '-cov-bar').style.width = clamp(m.coverage, 0, 100) + '%';
    $(p + '-uavs').textContent = `${m.alive}/${m.n}`;
    const collisions = $(p + '-coll');
    collisions.textContent = fmt(m.collisions, 0);
    if (m.collisions > lastHits[name] && !jumped) { collisions.classList.remove('hit'); void collisions.offsetWidth; collisions.classList.add('hit'); }
    lastHits[name] = m.collisions;
    countTo($(p + '-pdr'), m.delivery, v => v.toFixed(0) + '%');
    countTo($(p + '-sidx'), m.scalability, v => v.toFixed(1));
    countTo($(p + '-ridx'), m.robustness, v => v.toFixed(1));
    $(`s-${p}-latency`).textContent = fmt(m.latency, 1, ' ms');
    $(`s-${p}-connect`).textContent = fmt(m.connect, 0, '%');
    $(`s-${p}-links`).textContent = fmt(m.links, 0);
    $(`s-${p}-pois`).textContent = Number.isFinite(m.surveyed) ? `${m.surveyed}/${m.pois}` : '—';
  }
  for (const key of ['scalability', 'robustness']) duel(key, sample.baseline.m[key], sample.tuned.m[key]);
  $('sb-simt').textContent = fmt(sample.t, 1, ' s');
  const windowLength = state.config?.duration_s;
  $('sb-frame').textContent = windowLength ? (sample.t >= windowLength - 0.11 ? 'Complete' : Math.round(sample.t / windowLength * 100) + '%') : '—';
  renderVehicle();
}
function duel(key, a, b) {
  const [left, right] = $('duel-' + key).querySelectorAll('u');
  left.style.transform = `scaleX(${clamp(a, 0, 100) / 100})`; right.style.transform = `scaleX(${clamp(b, 0, 100) / 100})`;
  const gain = Number.isFinite(a) && Number.isFinite(b) ? (Math.abs(a) < 0.01 ? (b > 0 ? 100 : 0) : (b - a) / Math.abs(a) * 100) : NaN;
  $(key + '-gain').textContent = signed(gain, 1, '%');
}
function blank() {
  for (const p of ['b', 't']) {
    for (const id of ['-cov', '-pdr', '-sidx', '-ridx']) countTo($(p + id), NaN);
    for (const id of ['-uavs', '-coll']) $(p + id).textContent = '—';
    for (const id of ['latency', 'connect', 'links', 'pois']) $(`s-${p}-${id}`).textContent = '—';
    $(p + '-cov-bar').style.width = '0';
  }
  duel('scalability', NaN, NaN); duel('robustness', NaN, NaN);
  lastHits = {baseline: 0, tuned: 0};
  $('sb-simt').textContent = '0.0 s'; $('sb-frame').textContent = '—';
  renderVehicle();
}

const SHORT = {
  comm_rate_hz: v => `${trim(v)} Hz`, neighbour_count: v => trim(v), safety_margin_m: v => `${Number(v).toFixed(1)} m`,
  sensor_fusion_gain: v => Number(v).toFixed(2), failsafe_threshold_pct: v => `${trim(v)}%`
};
export function configuration() {
  const {baseline: a, tuned: b} = state.params, custom = state.running || state.final ? state.names.tuned === 'custom' : Boolean(state.custom);
  const row = (name, left, right, help) => h('tr', {title: help}, h('th', {scope: 'row', text: name}), h('td', {text: left}), h('td', {text: right, class: left !== right ? 'changed' : null}));
  $('config-rows').replaceChildren(...PARAMS.map(p => row(p.name, SHORT[p.key](a[p.key]), SHORT[p.key](b[p.key]), p.help)),
    row('Link policy', a.neighbour_count >= 8 ? 'Broadcast' : 'Nearest', b.neighbour_count >= 8 ? 'Broadcast' : 'Nearest', 'Broadcast links every vehicle in radio range; nearest keeps only the closest few.'));
  $('t-title').textContent = custom ? 'Custom swarm' : 'Tuned swarm';
  $('t-subtitle').textContent = custom ? 'Your parameters' : 'Proposed configuration';
  document.querySelectorAll('.duel-b').forEach(node => { node.textContent = custom ? 'custom' : 'tuned'; });
  $('legend-b').textContent = custom ? 'B, custom' : 'B, tuned';
}
export function applyCustom(params) {
  state.custom = params;
  if (!state.running && !state.starting) {
    if (!timeline.samples.length) { state.params.tuned = {...(params || defaultsB)}; configuration(); }
    else toast(params ? 'Saved. Swarm B flies these parameters on the next mission.' : 'Swarm B returns to the tuned set on the next mission.');
  } else toast('Saved for the next mission. The current one keeps its parameters.');
  emit('custom', params);
}
let defaultsB = {...state.params.tuned};
export const setDefaults = params => { defaultsB = {...params}; };
export const getDefaults = () => ({...defaultsB});

/* ── Mission state ──────────────────────────────────────────────────────────────── */
function status() {
  const live = timeline.following, flying = state.running && !state.paused;
  const text = state.starting ? 'Starting' : state.stopping ? 'Stopping'
    : !timeline.samples.length ? (state.running ? 'Live' : 'Ready') : !live ? (timeline.playing ? 'Replaying' : 'Replay, paused')
      : state.running ? (state.paused ? 'Paused' : 'Live') : state.imported ? 'Loaded replay' : state.interrupted ? 'Interrupted' : 'Complete';
  for (const p of ['b', 't']) {
    $(p + '-prog-txt').textContent = text;
    $(p + '-dot').className = flying && live ? 'on' : state.paused || (!live && timeline.samples.length) ? 'hold' : '';
  }
  const launch = $('btn-execute'), busy = state.running || state.starting;
  launch.disabled = busy; launch.classList.toggle('flying', busy);
  launch.querySelector('span').textContent = state.starting ? 'Starting…' : state.running ? 'Mission running' : 'Start mission';
  $('btn-pause').disabled = !state.running || state.stopping;
  $('btn-pause').querySelector('span').textContent = state.paused ? 'Resume' : 'Pause';
  $('btn-pause').setAttribute('aria-label', state.paused ? 'Resume mission' : 'Pause mission');
  $('btn-pause').querySelector('use').setAttribute('href', state.paused ? '#i-play' : '#i-pause');
  $('btn-stop').disabled = !state.running || state.stopping;
  $('sb-seed').textContent = state.imported ? state.config?.seed ?? '—' : busy || timeline.samples.length ? state.seed : nextSeed();
  $('btn-repeat-seed').disabled = !state.config;
  if (arenas.baseline) for (const p of ['b', 't']) {
    $(p + '-scene-label').textContent = timeline.samples.length || busy ? '' : `Launch formation for seed ${nextSeed()}. Click a vehicle to inspect it.`;
  }
  switches(); transport(); renderVehicle();
}
function switches() {
  const kill = state.failures.has(2);
  $('btn-gps').setAttribute('aria-checked', String(state.gps));
  $('btn-kill').setAttribute('aria-checked', String(kill));
  $('btn-kill').disabled = kill && state.running;
  $('btn-kill').querySelector('span').textContent = kill && state.running ? 'U02 failed' : 'Failure test';
}
export function toggleStress(key) {
  if (key === 'gps') state.gps = !state.gps;
  else if (!(state.running && state.failures.has(2))) { if (state.failures.has(2)) state.failures.delete(2); else state.failures.add(2); }
  switches(); sendLive(); matchScenario();
}

/* ── Dock ─────────────────────────────────────────────────────────────────────── */
export const fill = input => input.style.setProperty('--fill', ((input.value - input.min) / Math.max(1e-9, input.max - input.min) * 100) + '%');
function labels() {
  const later = (id, key) => state.running && Number($(id).value) !== state.config[key] ? ' next' : '';
  $('swarm-value').textContent = $('swarm-slider').value + later('swarm-slider', 'n_uavs');
  $('targets-value').textContent = $('targets-slider').value + later('targets-slider', 'n_pois');
  $('noise-value').textContent = Number($('noise-slider').value).toFixed(1) + '×';
  $('packet-value').textContent = $('packet-slider').value + '%';
  ['swarm-slider', 'targets-slider', 'noise-slider', 'packet-slider'].forEach(id => fill($(id)));
}
function matchScenario() {
  const now = {noise: Number($('noise-slider').value), loss: Number($('packet-slider').value), gps: state.gps, kill: state.failures.has(2)};
  const match = SCENARIOS.find(s => ['noise', 'loss', 'gps', 'kill'].every(k => s[k] === now[k]));
  const picker = $('sel-scenario');
  picker.querySelector('[value=custom]')?.remove();
  if (!match) picker.append(h('option', {value: 'custom', text: 'Custom mix'}));
  picker.value = match?.id || 'custom';
}
export function applyScenario(id) {
  const s = SCENARIOS.find(x => x.id === id);
  if (!s) return;
  $('noise-slider').value = s.noise; $('packet-slider').value = s.loss; state.gps = s.gps;
  if (s.kill) state.failures.add(2); else if (!state.running) state.failures.delete(2);
  labels(); switches(); sendLive(); matchScenario();
}
/* Load a saved or exported configuration into the controls. */
export function loadConfig(c) {
  $('lab-seed').value = clamp(c.seed, 0, 999999999);
  $('swarm-slider').value = clamp(c.n_uavs, 5, 50); $('targets-slider').value = clamp(c.n_pois || 10, 3, 20);
  if ([...$('sel-dur').options].some(o => o.value === String(c.duration_s))) $('sel-dur').value = String(c.duration_s);
  $('noise-slider').value = clamp(c.stress?.sensor_noise_multiplier, 0, 3); $('packet-slider').value = clamp(c.stress?.packet_loss_extra_pct, 0, 60);
  state.gps = Boolean(c.stress?.gps_dropout_prob); state.failures = new Set((c.stress?.forced_failure_uav_ids || []).map(Number));
  labels(); switches(); matchScenario(); status(); preview();
}
export function setSpeed(value) {
  state.speed = Number(value); $('sel-speed').value = String(value); sendLive();
}

/* ── Flight recorder ────────────────────────────────────────────────────────────── */
function transport() {
  const any = timeline.samples.length > 0, range = $('tl-range'), glyph = timeline.playing ? '#i-pause' : '#i-play', text = timeline.playing ? 'Pause recording' : 'Play recording';
  for (const id of ['tl-play', 'replay-play']) { $(id).disabled = !any; $(id).querySelector('use').setAttribute('href', glyph); $(id).setAttribute('aria-label', text); }
  range.disabled = !any;
  const button = $('tl-live');
  button.disabled = !any || (timeline.following && state.running);
  button.classList.toggle('on', timeline.following && state.running);
  button.lastChild.textContent = state.running || !any ? 'Live' : 'End';
}
function drawMarks() {
  const canvas = $('track-marks'), box = canvas.getBoundingClientRect(), ratio = Math.min(2, devicePixelRatio || 1);
  if (!box.width) return;
  canvas.width = box.width * ratio; canvas.height = box.height * ratio;
  const g = canvas.getContext('2d'), css = getComputedStyle(document.documentElement), from = first(), span = Math.max(1e-6, last() - from);
  g.scale(ratio, ratio);
  const tones = {bad: css.getPropertyValue('--critical').trim(), good: css.getPropertyValue('--good').trim()}, seen = new Set();
  for (const event of timeline.events) {
    const x = Math.round((event.t - from) / span * (box.width - 2)), up = event.arena === 'baseline', good = event.type === 'poi_surveyed', key = `${x}${up}${good}`;
    if (seen.has(key) || x < 0) continue;
    seen.add(key);
    const tall = good || event.type.includes('failure') ? 11 : 6;
    g.fillStyle = good ? tones.good : tones.bad;
    g.fillRect(x, up ? 13 - tall : 17, 2, tall);
  }
}

/* Runs every animation frame. */
let dragging = false;
export function frame(dt, now) {
  if (document.body.dataset.view !== 'mission') return;
  const {baseline: a, tuned: b} = arenas;
  if (a && b) { if (view.leader === b) { b.render(dt, now, a); a.render(dt, now, b); } else { a.render(dt, now, b); b.render(dt, now, a); } }
  if (!timeline.samples.length) return;
  const from = first(), to = last(), range = $('tl-range');
  range.min = from; range.max = to;
  if (!dragging) range.value = timeline.cursor;
  $('track-fill').style.width = (to > from ? (timeline.cursor - from) / (to - from) * 100 : 0) + '%';
  $('tl-time').textContent = clock(timeline.cursor); $('tl-end').textContent = clock(to);
}

export function initMission() {
  build();
  $('sel-scenario').replaceChildren(...SCENARIOS.map(s => h('option', {value: s.id, text: s.name})));
  const layers = load('aero-layers');
  document.querySelectorAll('[data-layer]').forEach(input => {
    if (typeof layers?.[input.dataset.layer] === 'boolean') input.checked = layers[input.dataset.layer];
    view.layers[input.dataset.layer] = input.checked;
    input.addEventListener('change', () => { view.layers[input.dataset.layer] = input.checked; save('aero-layers', view.layers); });
  });

  $('btn-execute').addEventListener('click', start);
  $('btn-pause').addEventListener('click', pause);
  $('btn-stop').addEventListener('click', stop);
  $('btn-gps').addEventListener('click', () => toggleStress('gps'));
  $('btn-kill').addEventListener('click', () => toggleStress('kill'));
  $('sel-scenario').addEventListener('change', event => applyScenario(event.target.value));
  $('sel-cam').addEventListener('change', event => setMode(event.target.value));
  $('sel-speed').addEventListener('change', event => setSpeed(event.target.value));
  $('btn-sync').addEventListener('click', () => setLinked(!view.linked));
  $('btn-edit-b').addEventListener('click', openEditor);
  document.querySelectorAll('[data-focus-arena]').forEach(button => button.addEventListener('click', () => focusArena(button.dataset.focusArena)));
  for (const id of ['noise-slider', 'packet-slider']) $(id).addEventListener('input', () => { labels(); sendLive(); matchScenario(); });
  let wait = 0;
  const later = () => { clearTimeout(wait); wait = setTimeout(preview, 140); };
  for (const id of ['swarm-slider', 'targets-slider']) $(id).addEventListener('input', () => { labels(); later(); });
  $('lab-seed').addEventListener('input', () => { status(); later(); });
  $('btn-shuffle').addEventListener('click', () => { shuffle(); status(); if (timeline.samples.length || state.running) toast(`The next mission will fly seed ${nextSeed()}.`); else preview({animate: true}); });
  $('btn-repeat-seed').addEventListener('click', () => { $('lab-seed').value = state.config.seed; status(); preview(); });
  $('veh-prev').addEventListener('click', () => step(-1)); $('veh-next').addEventListener('click', () => step(1));
  $('veh-follow').addEventListener('click', () => setMode(view.mode === 'follow' ? 'auto' : 'follow'));
  $('veh-onboard').addEventListener('click', () => setMode(view.mode === 'onboard' ? 'auto' : 'onboard'));
  $('veh-fail').addEventListener('click', () => failVehicle(state.selected));
  $('veh-close').addEventListener('click', () => select(null));
  $('tl-play').addEventListener('click', play);
  $('tl-live').addEventListener('click', follow);
  $('tl-range').addEventListener('input', event => { dragging = true; seek(Number(event.target.value)); });
  $('tl-range').addEventListener('change', () => { dragging = false; });

  on('world', ({animate, launch}) => {
    for (const name of ARENAS) {
      const arena = arenas[name];
      if (!arena) continue;
      arena.setWorld(state.world, animate);
      if (launch && view.mode === 'auto') { arena.moveTo('near', 0); arena.frame = null; view.leader = null; }
    }
    if (launch) configuration();
    status();
  });
  on('sample', detail => { ARENAS.forEach(name => arenas[name]?.onSample(detail)); readouts(detail); });
  on('recorded', () => { drawMarks(); if (timeline.samples.length === 1) status(); });
  on('mission', () => { if (state.starting) configuration(); status(); labels(); });
  on('transport', () => { status(); drawMarks(); });
  on('cleared', () => { ARENAS.forEach(name => arenas[name]?.resetMission()); blank(); drawMarks(); });
  on('theme', () => { theme(); drawMarks(); if (timeline.index >= 0) ARENAS.forEach(name => arenas[name]?._rebuildTrails(timeline.index)); });
  new ResizeObserver(drawMarks).observe($('track'));
  labels(); configuration(); matchScenario(); blank(); status();
}
