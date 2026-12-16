/* Start-up, navigation, themes, shortcuts and the command list. */
import {$, ARENAS, api, calm, emit, h, load, on, save, state, toast} from './store.js';
import {connect, pause, preview, start, stop} from './link.js';
import {current, first, follow, last, play, seek, tick, timeline} from './timeline.js';
import {view} from './arena.js';
import {SCENARIOS, applyScenario, arenas, configuration, focusArena, frame, initMission, select, setDefaults, setLinked, setMode, setSpeed, toggleStress} from './mission.js';
import {backdropCloses, openEditor, openResults} from './editor.js';
import {initAnalysis} from './analysis.js';
import {initExperiments} from './experiments.js';
import {initOptimizer} from './optimizer.js';
import {initSession} from './session.js';
import {initMethod} from './method.js';

/* ── Screens ──────────────────────────────────────────────────────────────────── */
const SCREENS = {mission: 'Mission', analysis: 'Analysis', experiments: 'Experiments', optimizer: 'Optimizer', session: 'Session', method: 'Method'};
function show(name) {
  for (const key of Object.keys(SCREENS)) {
    $('view-' + key).hidden = key !== name;
    const link = document.querySelector(`[data-link=${key}]`);
    if (key === name) { link.setAttribute('aria-current', 'page'); link.scrollIntoView({block: 'nearest', inline: 'nearest'}); } else link.removeAttribute('aria-current');
  }
  document.body.dataset.view = name;
  document.title = `${SCREENS[name]} — AERO-SWARM`;
  scrollTo(0, 0);
  emit('view', name);
}
function route() {
  const name = location.hash.slice(1), next = SCREENS[name] ? name : 'mission';
  if (document.body.dataset.view === next) return;
  if (document.body.dataset.view && document.startViewTransition && !calm() && !document.hidden) document.startViewTransition(() => show(next)).finished.catch(() => {});
  else show(next);
}
export const go = name => { location.hash = name; };

/* ── Theme and drawing quality ────────────────────────────────────────────────── */
function paintTheme() {
  const light = document.documentElement.dataset.theme === 'light';
  $('btn-theme').setAttribute('aria-label', light ? 'Switch to dark theme' : 'Switch to light theme');
  $('btn-theme').querySelector('use').setAttribute('href', light ? '#i-moon' : '#i-sun');
  document.querySelector('meta[name=theme-color]').content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
}
function toggleTheme() {
  const root = document.documentElement;
  root.dataset.theme = root.dataset.theme === 'light' ? 'dark' : 'light';
  save('aero-theme', root.dataset.theme);
  paintTheme(); emit('theme');
}
const CAPS = {high: 2, auto: 1.5, low: 0.75};
function setQuality(value) {
  view.quality = value in CAPS ? value : 'auto'; view.ratioCap = CAPS[view.quality];
  ARENAS.forEach(name => arenas[name]?.resize());
  $('sel-quality').value = view.quality;
}
const fullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => toast('This browser did not allow full screen.'));

/* ── Frame loop ───────────────────────────────────────────────────────────────── */
export const health = {fps: 0};
let previous = performance.now(), counted = 0, since = previous, slow = 0;
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, (now - previous) / 1000);
  previous = now;
  tick(dt); frame(dt, now); emit('frame', now);
  counted++;
  if (now - since > 1000) {
    health.fps = counted * 1000 / (now - since); counted = 0; since = now;
    /* Automatic quality: lower the render resolution when the screen cannot keep up. */
    if (view.quality === 'auto' && document.body.dataset.view === 'mission' && !document.hidden && now > 5000) {
      slow = health.fps < 40 ? slow + 1 : 0;
      if (slow >= 3 && view.ratioCap > 0.75) { view.ratioCap = Math.max(0.75, view.ratioCap - 0.25); slow = 0; ARENAS.forEach(name => arenas[name]?.resize()); }
    }
  }
}

/* ── Commands: one list feeds the search box, the shortcuts and the help table ───── */
const step = by => { if (timeline.samples.length) seek(timeline.cursor + by); };
const run = () => { go('mission'); start(); };
const CAMERAS = [['auto', 'Auto-frame'], ['orbit', 'Orbit'], ['iso', 'Isometric'], ['topdown', 'Top-down'], ['cinematic', 'Cinematic'], ['follow', 'Follow vehicle'], ['onboard', 'Onboard']];
export const COMMANDS = [
  {name: 'Start mission', key: 's', run},
  {name: 'Pause or resume', key: ' ', label: 'Space', run: () => (state.running ? pause() : play())},
  {name: 'Stop mission', key: 'x', run: stop},
  {name: 'Show results', key: 'r', run: openResults},
  {name: 'Return to live', key: 'l', run: follow},
  {name: 'Step back one second', key: 'ArrowLeft', label: '←', run: () => step(-1)},
  {name: 'Step forward one second', key: 'ArrowRight', label: '→', run: () => step(1)},
  {name: 'Go to start of recording', key: 'Home', run: () => seek(first())},
  {name: 'Go to end of recording', key: 'End', run: () => seek(last())},
  ...CAMERAS.map(([mode, name], i) => ({name: `Camera: ${name}`, key: String(i + 1), run: () => { go('mission'); setMode(mode); }})),
  {name: 'Toggle synchronized cameras', key: 'c', run: () => setLinked(!view.linked)},
  {name: 'Show only arena A', key: 'a', run: () => { go('mission'); focusArena('baseline'); }},
  {name: 'Show only arena B', key: 'b', run: () => { go('mission'); focusArena('tuned'); }},
  {name: 'Toggle GPS dropout', key: 'g', run: () => toggleStress('gps')},
  {name: 'Toggle failure test', key: 'k', run: () => toggleStress('kill')},
  {name: 'Clear vehicle selection', key: 'Escape', label: 'Esc', run: () => { if (state.selected !== null) select(null); else focusArena(null); }},
  {name: 'Edit swarm B parameters', key: 'e', run: openEditor},
  {name: 'Full screen', key: 'f', run: fullscreen},
  {name: 'Switch theme', key: 't', run: toggleTheme},
  {name: 'Keyboard shortcuts', key: '?', run: () => { go('method'); setTimeout(() => $('shortcuts')?.scrollIntoView({behavior: calm() ? 'auto' : 'smooth'}), 60); }}
];
const extra = () => [
  ...Object.entries(SCREENS).map(([key, name]) => ({name: `Open ${name}`, group: 'Screen', run: () => go(key)})),
  ...SCENARIOS.map(s => ({name: `Scenario: ${s.name}`, group: 'Scenario', run: () => { go('mission'); applyScenario(s.id); }})),
  ...[0.5, 1, 2, 4].map(v => ({name: `Playback speed ${v}×`, group: 'Speed', run: () => setSpeed(v)})),
  {name: 'Download session report', group: 'Session', run: () => { if ($('lab-report').disabled) toast('Start a mission first, then download its report.'); else $('lab-report').click(); }},
  {name: 'Save replay file', group: 'Session', run: () => { if ($('replay-export').disabled) toast('Start a mission first, then save its replay.'); else $('replay-export').click(); }},
  {name: 'Export run history as CSV', group: 'Experiments', run: () => { location.href = '/api/experiments/export/csv'; }},
  {name: 'Open the API explorer', group: 'Server', run: () => window.open('/docs', '_blank', 'noopener')}
];

let matches = [], chosen = 0;
function filterPalette() {
  const words = $('palette-input').value.toLowerCase().split(/\s+/).filter(Boolean);
  matches = [...COMMANDS, ...extra()].filter(c => words.every(w => (c.name + ' ' + (c.group || '')).toLowerCase().includes(w)));
  chosen = 0; drawPalette();
}
function drawPalette() {
  const list = $('palette-list');
  list.replaceChildren(...(matches.length ? matches.map((c, i) => h('li', {role: 'option', id: 'cmd-' + i, 'aria-selected': String(i === chosen), onclick: () => choose(i), onpointermove: () => { if (chosen !== i) { chosen = i; markChosen(); } }},
    h('span', {text: c.name}), c.key ? h('kbd', {text: c.label || c.key.toUpperCase()}) : h('small', {text: c.group}))) : [h('li', {class: 'none', text: 'No matching command.'})]));
  markChosen();
}
function markChosen() {
  [...$('palette-list').children].forEach((item, i) => { if (matches.length) item.setAttribute('aria-selected', String(i === chosen)); });
  $('palette-input').setAttribute('aria-activedescendant', matches.length ? 'cmd-' + chosen : '');
}
function choose(i) { $('palette').close(); matches[i]?.run(); }
function openPalette() {
  if (document.querySelector('dialog[open]')) return;
  $('palette-input').value = ''; filterPalette(); $('palette').showModal();
}

function keys(event) {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); openPalette(); return; }
  if (event.ctrlKey || event.metaKey || event.altKey || document.querySelector('dialog[open]')) return;
  const on = event.target, typing = on.matches?.('input:not([type=checkbox]):not([type=range]),select,textarea');
  if (typing) return;
  if (event.key === 'Escape') { const open = document.querySelector('details.pop[open]'); if (open) { open.open = false; open.querySelector('summary').focus(); return; } }
  if (on.matches?.('input[type=range]') && /^(Arrow|Home|End)/.test(event.key)) return;
  if (event.key === ' ' && on.matches?.('button,summary,input,a')) return;
  if (document.body.dataset.view !== 'mission' && !['Escape', '?', 't', 'f', 's', 'r', ' ', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
  const command = COMMANDS.find(c => c.key === (event.key.length === 1 ? event.key.toLowerCase() : event.key));
  if (command) { event.preventDefault(); command.run(); }
}

function wire() {
  addEventListener('hashchange', route);
  addEventListener('keydown', keys);
  $('btn-theme').addEventListener('click', toggleTheme);
  $('btn-fullscreen').addEventListener('click', fullscreen);
  $('btn-palette').addEventListener('click', openPalette);
  $('btn-alerts').addEventListener('click', () => { go('session'); setTimeout(() => $('lab-alert-list').scrollIntoView({block: 'center', behavior: calm() ? 'auto' : 'smooth'}), 60); });
  $('btn-results').addEventListener('click', openResults);
  $('palette-input').addEventListener('input', filterPalette);
  $('palette-input').addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!matches.length) return;
      chosen = (chosen + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length;
      markChosen(); $('palette-list').children[chosen].scrollIntoView({block: 'nearest'});
    } else if (event.key === 'Enter') { event.preventDefault(); if (matches.length) choose(chosen); }
  });
  for (const id of ['results', 'editor', 'palette', 'confirm']) backdropCloses($(id));
  addEventListener('pointerdown', event => document.querySelectorAll('details.pop[open]').forEach(pop => { if (!pop.contains(event.target)) pop.open = false; }));
  $('sel-quality').addEventListener('change', event => { setQuality(event.target.value); save('aero-quality', view.quality); });
  on('link', status => {
    const pill = $('sb-connection');
    pill.className = 'connection ' + (status === 'open' ? 'on' : 'off');
    pill.querySelector('span').textContent = status === 'open' ? 'Connected' : 'Reconnecting';
    pill.title = status === 'open' ? 'Connected to the simulation engine' : 'No connection to the simulation engine. Trying again.';
    if (status === 'open' && !state.world) boot();
  });
  on('completed', () => {
    if (document.body.dataset.view === 'mission' && !document.querySelector('dialog[open]')) openResults();
    else toast('Mission complete. Both runs were saved.', {kind: 'good', action: {label: 'Results', run: openResults}, seconds: 9});
  });
}

/* Fetch the published configurations, then the scene for the chosen seed. */
async function boot() {
  try {
    const [a, b] = await Promise.all([api('/api/simulation/configs/baseline'), api('/api/simulation/configs/tuned')]);
    setDefaults(b.params);
    if (!state.running && !state.starting && !timeline.samples.length) { state.params = {baseline: a.params, tuned: state.custom || b.params}; configuration(); }
  } catch (_) { /* the built-in copy is used until the server answers */ }
  if (!current()) preview({animate: true});
}

initMission(); initAnalysis(); initExperiments(); initOptimizer(); initSession(health); initMethod(COMMANDS);
wire(); paintTheme(); setQuality(load('aero-quality') || 'auto');
route(); connect();
requestAnimationFrame(loop);
