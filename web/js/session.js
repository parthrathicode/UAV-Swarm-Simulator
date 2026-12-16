/* Session screen: 2D replay, alerts, report and saved setups, health, preferences. */
import {$, ARENAS, LETTER, api, clamp, clock, download, emit, fmt, h, load, on, save, state, toast} from './store.js';
import {F, STRIDE, between, current, exportReplay, first, importReplay, last, play, seek, timeline} from './timeline.js';
import {linkState} from './link.js';
import {applyCustom, fill, loadConfig} from './mission.js';
import {buildReport} from './editor.js';

const here = () => document.body.dataset.view === 'session';

/* ── 2D maps ──────────────────────────────────────────────────────────────────── */
function map(canvas, name) {
  const size = canvas.clientWidth, ratio = Math.min(2, devicePixelRatio || 1);
  if (!size) return;
  if (canvas.width !== Math.round(size * ratio)) canvas.width = canvas.height = Math.round(size * ratio);
  const g = canvas.getContext('2d'), css = getComputedStyle(document.documentElement), ink = n => css.getPropertyValue(n).trim();
  const pad = 10, scale = (size - pad * 2) / 400, X = x => pad + (x + 200) * scale, Y = y => pad + (200 - y) * scale;
  g.setTransform(ratio, 0, 0, ratio, 0, 0); g.clearRect(0, 0, size, size);
  g.strokeStyle = ink('--line'); g.lineWidth = 1;
  for (let v = -200; v <= 200; v += 50) { g.beginPath(); g.moveTo(X(v), Y(-200)); g.lineTo(X(v), Y(200)); g.moveTo(X(-200), Y(v)); g.lineTo(X(200), Y(v)); g.stroke(); }
  g.fillStyle = ink('--line-strong');
  for (const o of state.world?.obstacles || []) { g.beginPath(); g.arc(X(o.x), Y(o.y), Math.max(2, o.r * scale), 0, 7); g.fill(); }
  const sample = current(), tone = ink(name === 'baseline' ? '--a' : '--b'), text = ink('--text');
  for (const p of sample?.[name].pois?.length ? sample[name].pois : state.world?.pois || []) {
    const x = X(p.x), y = Y(p.y), r = 5; g.strokeStyle = p.done ? ink('--good') : ink('--soft'); g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x, y + r); g.lineTo(x - r, y); g.closePath(); g.stroke(); if (p.done) { g.fillStyle = ink('--good'); g.fill(); }
  }
  g.strokeStyle = text; g.lineWidth = 1.5; g.strokeRect(X(0) - 4, Y(0) - 4, 8, 8);
  if (!sample) return;
  const A = sample[name], later = timeline.samples[timeline.index + 1], B = later?.[name] || A, dt = later ? later.t - sample.t : 1, k = later ? clamp((timeline.cursor - sample.t) / dt, 0, 1) : 0, at = [0, 0, 0];
  g.strokeStyle = tone; g.globalAlpha = 0.45; g.lineWidth = 1.5;
  for (let i = 0; i < A.n; i++) {
    const o = i * STRIDE; g.beginPath();
    for (let s = Math.max(0, timeline.index - 12); s <= timeline.index; s++) { const U = timeline.samples[s][name].U; g.lineTo(X(U[o + F.X]), Y(U[o + F.Y])); }
    g.stroke();
  }
  g.globalAlpha = 1;
  for (let i = 0; i < A.n; i++) {
    const o = i * STRIDE, alive = A.U[o + F.FLAGS] & 1;
    if (alive && later) between(A.U, B.U, o, o, k, dt, at); else { at[0] = A.U[o + F.X]; at[1] = A.U[o + F.Y]; }
    const x = X(clamp(at[0], -205, 205)), y = Y(clamp(at[1], -205, 205));
    if (!alive) { g.strokeStyle = ink('--critical'); g.lineWidth = 2; g.beginPath(); g.moveTo(x - 4, y - 4); g.lineTo(x + 4, y + 4); g.moveTo(x + 4, y - 4); g.lineTo(x - 4, y + 4); g.stroke(); continue; }
    g.fillStyle = tone; g.strokeStyle = ink('--panel'); g.lineWidth = 1.5; g.beginPath(); g.arc(x, y, A.U[o] === state.selected ? 6 : 4.5, 0, 7); g.fill(); g.stroke();
  }
}
let dragging = false, signature = '';
function drawReplay() {
  const range = $('replay-position'), any = timeline.samples.length > 0;
  if (any) { range.min = first(); range.max = last(); if (!dragging) range.value = timeline.cursor; fill(range); }
  $('replay-time').textContent = any ? `${clock(timeline.cursor)} of ${clock(last())}` : 'No frames';
  const now = `${timeline.cursor.toFixed(2)}|${timeline.index}|${timeline.samples.length}|${state.world?.seed}|${document.documentElement.dataset.theme}|${$('replay-b').clientWidth}|${state.selected}`;
  if (now === signature) return;
  signature = now; map($('replay-b'), 'baseline'); map($('replay-t'), 'tuned');
}
function replayState() {
  const any = timeline.samples.length > 0;
  for (const id of ['replay-export', 'replay-3d', 'replay-position', 'lab-report']) $(id).disabled = !any;
  $('lab-save-config').disabled = !state.config;
  $('replay-message').textContent = !any ? 'Start a mission to record a replay.' : `${timeline.samples.length} samples recorded${state.imported ? ' in the loaded file' : ''}, ${clock(last() - first())} long.`;
}
async function openFile(event) {
  const file = event.target.files[0]; event.target.value = '';
  if (!file) return;
  if (state.running || state.starting) { toast('Stop the mission before loading a replay.', {kind: 'critical'}); return; }
  try {
    if (file.size > 80e6) throw new Error('The file is larger than 80 MB.');
    const data = JSON.parse(await file.text()), world = data.world;
    if (world && Array.isArray(world.obstacles) && Array.isArray(world.pois)) state.world = world;
    else {
      const c = data.config; state.world = null;
      if (c && Number.isFinite(c.seed)) state.world = await api(`/api/simulation/world?seed=${Math.floor(c.seed)}&n_uavs=${clamp(c.n_uavs || 15, 5, 50)}&n_pois=${clamp(c.n_pois || 10, 3, 20)}`).catch(() => null);
    }
    importReplay(data);
    Object.assign(state, {imported: true, interrupted: false, final: null, config: data.config || null, names: {baseline: 'baseline', tuned: 'tuned'}});
    if (data.params?.baseline && data.params?.tuned) state.params = data.params;
    if (state.world) emit('world', {animate: false, launch: false});
    emit('mission'); emit('transport'); replayState();
    toast(`Loaded ${timeline.samples.length} samples.`, {kind: 'good'});
  } catch (error) { toast(error instanceof SyntaxError ? 'This file is not valid JSON.' : error.message, {kind: 'critical'}); }
}

/* ── Alerts ───────────────────────────────────────────────────────────────────── */
const RULES = [
  {id: 'alert-collision', key: 'collisions', name: 'Collisions', hit: (v, limit) => v >= limit, text: v => v.toFixed(0)},
  {id: 'alert-robust', key: 'robustness', name: 'Robustness', hit: (v, limit) => v < limit, text: v => v.toFixed(1)},
  {id: 'alert-scale', key: 'scalability', name: 'Scalability', hit: (v, limit) => v < limit, text: v => v.toFixed(1)}
];
const raised = new Set();
function alerts(announce) {
  const sample = timeline.samples[timeline.samples.length - 1], rows = [];
  if (sample) for (const rule of RULES) for (const name of ARENAS) {
    const value = sample[name].m[rule.key], limit = $(rule.id).value, key = rule.key + name;
    if (limit === '' || !Number.isFinite(value) || !rule.hit(value, Number(limit))) { if (rule.key !== 'collisions') raised.delete(key); continue; }
    const text = `${rule.name} ${rule.key === 'collisions' ? 'reached' : 'fell below'} ${limit} in arena ${LETTER[name]}`;
    rows.push(h('div', {class: 'alert-row'}, h('span', {text}), h('b', {text: rule.text(value)})));
    if (announce && !raised.has(key) && $('alert-notify').checked) toast(`${text}.`, {kind: 'critical', seconds: 4});
    raised.add(key);
  }
  $('lab-alert-list').replaceChildren(...(rows.length ? rows : [h('p', {text: sample ? 'Every watched value is inside its limit.' : 'No mission data yet.'})]));
  $('alert-badge').hidden = !rows.length; $('alert-badge').textContent = rows.length;
  $('btn-alerts').setAttribute('aria-label', rows.length ? `Monitoring alerts, ${rows.length} active` : 'Monitoring alerts, none active');
}

/* ── Saved setups ─────────────────────────────────────────────────────────────── */
const archive = () => { const list = load('aero-configs'); return Array.isArray(list) ? list.filter(e => e?.cfg && Number.isFinite(e.cfg.seed)) : []; };
function drawArchive() {
  const list = archive();
  $('lab-config-list').replaceChildren(...(list.length ? list.map((entry, i) => h('div', {class: 'saved-row'}, h('div', {}, `${entry.cfg.n_uavs} vehicles, seed ${entry.cfg.seed}${entry.params ? ', custom B' : ''}`, h('small', {text: entry.date})),
    h('button', {class: 'button', text: 'Load', onclick: () => {
      if (state.running || state.starting) { toast('Stop the mission before loading another setup.'); return; }
      loadConfig(entry.cfg); applyCustom(entry.params || null); toast('Setup loaded. Start a mission to fly it.', {kind: 'good', action: {label: 'Open Mission', run: () => { location.hash = 'mission'; }}});
    }}), h('button', {class: 'icon-button small', 'aria-label': `Remove saved setup with seed ${entry.cfg.seed}`, html: '<svg class="i"><use href="#i-close"/></svg>', onclick: () => { save('aero-configs', list.filter((_, j) => j !== i)); drawArchive(); }})))
    : [h('p', {text: 'No saved setups in this browser yet.'})]));
}

/* ── Preferences ──────────────────────────────────────────────────────────────── */
function panels(prefs) { document.querySelectorAll('[data-panel]').forEach(input => { input.checked = prefs?.[input.dataset.panel] !== false; document.querySelector(input.dataset.panel).hidden = !input.checked; }); }

export function initSession(health) {
  $('replay-play').addEventListener('click', play);
  $('replay-position').addEventListener('input', e => { dragging = true; seek(Number(e.target.value)); });
  $('replay-position').addEventListener('change', () => { dragging = false; });
  $('replay-export').addEventListener('click', () => download(`aero-swarm-replay-seed-${state.config?.seed ?? 'file'}.json`, exportReplay(), 'application/json'));
  $('replay-import').addEventListener('change', openFile);
  $('replay-3d').addEventListener('click', () => { location.hash = 'mission'; });
  const limits = load('aero-alerts');
  for (const {id} of RULES) { if (limits && Number.isFinite(limits[id])) $(id).value = limits[id]; }
  if (limits?.notify === false) $('alert-notify').checked = false;
  const keep = () => { save('aero-alerts', {...Object.fromEntries(RULES.map(r => [r.id, $(r.id).value === '' ? null : Number($(r.id).value)])), notify: $('alert-notify').checked}); alerts(false); };
  [...RULES.map(r => r.id), 'alert-notify'].forEach(id => $(id).addEventListener('change', keep));
  $('lab-report').addEventListener('click', () => { if (timeline.samples.length) download(`aero-swarm-report-seed-${state.config?.seed ?? 'file'}.html`, buildReport(), 'text/html'); });
  $('lab-save-config').addEventListener('click', () => {
    const params = state.names.tuned === 'custom' ? state.params.tuned : null;
    if (save('aero-configs', [{cfg: state.config, params, date: new Date().toLocaleString()}, ...archive()].slice(0, 12))) toast('Setup saved in this browser.', {kind: 'good'}); else toast('Browser storage is unavailable.', {kind: 'critical'});
    drawArchive();
  });
  panels(load('aero-layout'));
  document.querySelectorAll('[data-panel]').forEach(input => input.addEventListener('change', () => { const prefs = Object.fromEntries([...document.querySelectorAll('[data-panel]')].map(i => [i.dataset.panel, i.checked])); save('aero-layout', prefs); panels(prefs); }));
  $('lab-layout-reset').addEventListener('click', () => { save('aero-layout', null); panels(null); $('sel-quality').value = 'auto'; $('sel-quality').dispatchEvent(new Event('change')); toast('Defaults restored.'); });

  let second = 0;
  on('frame', now => {
    if (!here()) return;
    drawReplay();
    if (now - second < 500) return;
    second = now;
    $('health-socket').textContent = {open: 'Connected', connecting: 'Connecting', closing: 'Closing', closed: 'Disconnected'}[linkState()];
    $('health-fps').textContent = fmt(health.fps, 0, ' frames/s');
    $('health-age').textContent = timeline.lastArrival ? fmt((now - timeline.lastArrival) / 1000, 1, ' s ago') : '—';
    $('health-samples').textContent = `${timeline.samples.length} of 1200`;
  });
  on('view', name => { if (name !== 'session') return; signature = ''; replayState(); drawArchive(); alerts(false); api('/api/health').then(s => { $('health-server').textContent = `${s.status[0].toUpperCase()}${s.status.slice(1)}, version ${s.version}`; }).catch(() => { $('health-server').textContent = 'Not answering'; }); });
  on('recorded', () => { alerts(true); if (here()) replayState(); });
  on('cleared', () => { raised.clear(); alerts(false); replayState(); });
  on('mission', replayState); on('transport', replayState);
  alerts(false); replayState();
}
