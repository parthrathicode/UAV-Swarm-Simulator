/* Analysis screen: trends, index breakdown, fleet inspector, diagnostics, events.
   Everything reads the sample at the recorder cursor, so scrubbing moves it all. */
import {$, LETTER, clamp, clock, fmt, h, on, state, uid} from './store.js';
import {LineChart, spark, svg} from './charts.js';
import {F, STRIDE, current, seek, timeline, vehicle} from './timeline.js';
import {failVehicle, select, setMode} from './mission.js';

const TRENDS = [
  {key: 'coverage', name: 'Coverage', format: v => v.toFixed(1) + '%', axis: v => v + '%', note: 'Share of the 400 m arena photographed at least once.'},
  {key: 'delivery', name: 'Packet delivery', format: v => v.toFixed(1) + '%', axis: v => v + '%', max: 100, note: 'Mean delivery ratio across active links.'},
  {key: 'scalability', name: 'Scalability', format: v => v.toFixed(1), axis: String, max: 100, note: 'Weighted index of coverage, throughput and separation.'},
  {key: 'robustness', name: 'Robustness', format: v => v.toFixed(1), axis: String, max: 100, note: 'Weighted index of mission progress, survival, delivery and battery.'},
  {key: 'collisions', name: 'Collisions', format: v => v.toFixed(0), axis: String, note: 'Cumulative contact events with vehicles and obstacles.'},
  {key: 'latency', name: 'Latency', format: v => v.toFixed(1) + ' ms', axis: v => v + ' ms', note: 'Mean shortest-path delay from a vehicle to the base station.'}
];
const PARTS = {
  scalability: [['coverage', 'Coverage for fleet size', 35], ['throughput', 'Throughput and latency', 35], ['safety', 'Separation', 30]],
  robustness: [['mission', 'Targets surveyed', 35], ['survival', 'Vehicles surviving', 30], ['connectivity', 'Packet delivery', 20], ['battery', 'Battery reserve', 15]]
};
const visible = () => document.body.dataset.view === 'analysis';
let metric = TRENDS[0], chart, side = 'baseline', tiles = [], crafts = [];

/* ── Trends ───────────────────────────────────────────────────────────────────── */
function buildTrends() {
  tiles = TRENDS.map(t => {
    const a = h('b', {text: '—'}), b = h('b', {text: '—'}), line = svg('svg', {'aria-hidden': 'true'});
    const tile = h('button', {class: 'trend-tile', role: 'radio', 'aria-checked': String(t === metric), onclick: () => { metric = t; tiles.forEach(x => x.tile.setAttribute('aria-checked', String(x.t === t))); trends(); }},
      h('span', {text: t.name}), h('div', {}, h('span', {}, h('i', {class: 'key a'}), a), h('span', {}, h('i', {class: 'key b'}), b)));
    tile.append(line);
    return {t, tile, a, b, line};
  });
  $('trend-tiles').replaceChildren(...tiles.map(x => x.tile));
  chart = new LineChart($('trend-chart'), {height: 290, label: 'Selected metric over mission time', onSeek: seek});
}
function trends() {
  const {samples} = timeline, sample = current();
  const stride = Math.max(1, Math.ceil(samples.length / 90));
  for (const {t, a, b, line} of tiles) {
    a.textContent = sample && Number.isFinite(sample.baseline.m[t.key]) ? t.format(sample.baseline.m[t.key]) : '—';
    b.textContent = sample && Number.isFinite(sample.tuned.m[t.key]) ? t.format(sample.tuned.m[t.key]) : '—';
    const thin = name => samples.filter((_, i) => i % stride === 0 || i === samples.length - 1).map(s => s[name].m[t.key]).filter(Number.isFinite);
    spark(line, thin('baseline'), thin('tuned'), t.max);
  }
  $('trend-name').textContent = metric.name; $('trend-note').textContent = metric.note;
  const points = name => samples.filter(s => Number.isFinite(s[name].m[metric.key])).map(s => [s.t, s[name].m[metric.key]]);
  const seen = new Set(), marks = [];
  for (const e of timeline.events) {
    if (e.type === 'poi_surveyed') continue;
    const x = Math.round(e.t); if (!seen.has(x)) { seen.add(x); marks.push({x: e.t, kind: 'bad'}); }
  }
  chart.update({
    series: [{kind: 'a', name: 'Baseline', end: 'A', points: points('baseline')}, {kind: 'b', name: state.names.tuned === 'custom' ? 'Custom' : 'Tuned', end: 'B', points: points('tuned')}],
    format: metric.axis, tipFormat: metric.format, max: metric.max, xFormat: v => `${Math.round(v)} s`, tipTitle: v => clock(v), xMin: samples[0]?.t ?? 0,
    marks, cursor: timeline.following ? null : timeline.cursor, empty: 'Start a mission and the trend draws here as it flies.'
  });
}

/* ── Assessment ───────────────────────────────────────────────────────────────── */
const indexCards = {};
function buildAssessment() {
  for (const [key, parts] of Object.entries(PARTS)) {
    const a = h('strong', {text: '—'}), b = h('strong', {text: '—'});
    const rows = parts.map(([part, name, most]) => {
      const value = h('b', {text: '—'}), barA = h('i', {class: 'a'}), barB = h('i', {class: 'b'});
      return {part, most, value, barA, barB, node: h('div', {class: 'part'}, h('span', {text: name}), value, h('div', {class: 'part-track', 'aria-hidden': 'true'}, barA, barB))};
    });
    $('assess-' + key).replaceChildren(h('h3', {text: key === 'scalability' ? 'Scalability index' : 'Robustness index'}),
      h('div', {class: 'index-total'}, h('span', {}, h('i', {class: 'key a'}), a), h('span', {}, h('i', {class: 'key b'}), b)), ...rows.map(r => r.node));
    indexCards[key] = {a, b, rows};
  }
}
function assessment(sample) {
  for (const [key, card] of Object.entries(indexCards)) {
    const a = sample?.baseline.m, b = sample?.tuned.m;
    card.a.textContent = fmt(a?.[key], 1); card.b.textContent = fmt(b?.[key], 1);
    for (const row of card.rows) {
      const x = a?.parts?.[key][row.part], y = b?.parts?.[key][row.part];
      row.value.textContent = Number.isFinite(x) ? `${x.toFixed(1)} and ${y.toFixed(1)} of ${row.most}` : `of ${row.most}`;
      row.barA.style.transform = `scaleX(${clamp((x || 0) / row.most, 0, 1)})`; row.barB.style.transform = `scaleX(${clamp((y || 0) / row.most, 0, 1)})`;
    }
  }
  $('assess-b-collision').textContent = fmt(sample?.baseline.m.collisions, 0);
  $('assess-t-collision').textContent = fmt(sample?.tuned.m.collisions, 0);
  const count = (arena, part) => timeline.events.filter(e => e.arena === arena && e.type.includes(part) && e.t <= (sample?.t ?? 0) + 0.05).length;
  const rate = name => sample ? (sample[name].m.collisions / Math.max(1, sample[name].m.n) * 100).toFixed(0) : '—';
  const rows = [['Vehicle to vehicle', count('baseline', 'uav_uav'), count('tuned', 'uav_uav')], ['Vehicle to obstacle', count('baseline', 'uav_obstacle'), count('tuned', 'uav_obstacle')], ['Events per 100 vehicles', rate('baseline'), rate('tuned')]];
  $('assess-collision-rows').replaceChildren(...rows.map(r => h('tr', {}, r.map(v => h('td', {text: sample || v === r[0] ? String(v) : '—'})))));
  $('assessment-state').textContent = !sample ? 'Waiting for data' : state.imported ? 'From a loaded replay; index parts are not stored in replay files' : `Live estimate at ${clock(sample.t)}`;
}

/* ── Fleet inspector ──────────────────────────────────────────────────────────── */
let actions;
function buildFleet() {
  document.querySelectorAll('[data-fleet]').forEach(button => button.addEventListener('click', () => {
    side = button.dataset.fleet;
    document.querySelectorAll('[data-fleet]').forEach(b => b.setAttribute('aria-checked', String(b === button)));
    fleet(current());
  }));
  const ride = h('button', {class: 'button', text: 'Follow in 3D', onclick: () => { location.hash = 'mission'; setMode('follow'); }});
  const fail = h('button', {class: 'button danger', text: 'Fail vehicle', onclick: () => failVehicle(state.selected)});
  actions = {node: h('div', {class: 'actions left'}, ride, fail), fail};
}
const statusOf = (U, o) => !(U[o + F.FLAGS] & 1) ? 'Lost' : U[o + F.FLAGS] & 4 ? 'Returning' : !(U[o + F.FLAGS] & 2) ? 'No GPS' : U[o + F.TASK] >= 0 ? `Target ${U[o + F.TASK]}` : 'Sweeping';
function fleet(sample) {
  const grid = $('fleet-grid'), detail = $('fleet-detail');
  if (!sample) {
    crafts = []; grid.replaceChildren(h('p', {text: 'Vehicles appear here once a mission starts.'})); detail.replaceChildren(); return;
  }
  const s = sample[side], U = s.U;
  if (crafts.length !== s.n) {
    crafts = Array.from({length: s.n}, (_, i) => {
      const name = h('b'), note = h('small'), bar = h('u');
      return {name, note, bar, node: h('button', {class: 'craft', onclick: () => select(current()?.[side].U[i * STRIDE] ?? i)}, name, note, h('i', {}, bar))};
    });
    grid.replaceChildren(...crafts.map(c => c.node));
  }
  const picked = state.selected !== null && vehicle(s, state.selected) >= 0 ? state.selected : U[0];
  crafts.forEach((c, i) => {
    const o = i * STRIDE, alive = U[o + F.FLAGS] & 1, battery = U[o + F.BATTERY];
    c.name.textContent = uid(U[o]); c.note.textContent = statusOf(U, o); c.bar.style.width = clamp(battery, 0, 100) + '%';
    c.node.className = 'craft' + (!alive ? ' lost' : !(U[o + F.FLAGS] & 2) ? ' nogps' : battery < 25 ? ' low' : '');
    c.node.setAttribute('aria-pressed', String(U[o] === picked));
    c.node.title = `${uid(U[o])}: ${fmt(battery, 0, '% battery')}`;
  });
  const o = vehicle(s, picked), alive = U[o + F.FLAGS] & 1;
  if (o < 0) { detail.replaceChildren(); return; }
  let links = 0; for (let i = 0; i < s.links.n; i++) if (s.links.a[i] === picked || s.links.b[i] === picked) links++;
  const heading = (Math.round(90 - U[o + F.YAW] * 180 / Math.PI) % 360 + 360) % 360;
  const facts = [['Altitude', fmt(U[o + F.Z], 1, ' m')], ['Speed', fmt(Math.hypot(U[o + F.VX], U[o + F.VY], U[o + F.VZ]), 1, ' m/s')], ['Battery', fmt(U[o + F.BATTERY], 1, '%')],
    ['GPS', U[o + F.FLAGS] & 2 ? 'Fix' : 'No fix'], ['X', fmt(U[o + F.X], 1, ' m')], ['Y', fmt(U[o + F.Y], 1, ' m')], ['Heading', heading + '°'], ['Links', state.imported ? '—' : String(links)], ['Task', U[o + F.TASK] >= 0 ? `Target ${U[o + F.TASK]}` : 'Sweep']];
  const history = timeline.samples.slice(Math.max(0, timeline.index - 120), timeline.index + 1).map(x => { const at = vehicle(x[side], picked); return at >= 0 ? x[side].U[at + F.Z] : NaN; }).filter(Number.isFinite);
  const mini = svg('svg', {class: 'mini', viewBox: '0 0 300 44', preserveAspectRatio: 'none', role: 'img', 'aria-label': 'Altitude over the last minute'});
  if (history.length > 1) { const top = Math.max(35, ...history); mini.append(svg('path', {class: `line ${LETTER[side].toLowerCase()}`, d: history.map((v, i) => `${i ? 'L' : 'M'}${(i / (history.length - 1) * 298 + 1).toFixed(1)} ${(42 - v / top * 38).toFixed(1)}`).join('')})); }
  actions.fail.disabled = !state.running || state.failures.has(picked) || !alive;
  actions.fail.onclick = null;
  const body = [h('header', {}, h('b', {text: uid(picked)}), h('span', {text: `${statusOf(U, o)}, arena ${LETTER[side]}`})), h('dl', {}, facts.map(([k, v]) => h('div', {}, h('dt', {text: k}), h('dd', {text: alive || k === 'X' || k === 'Y' ? v : '—'})))),
    h('p', {class: 'hint', text: 'Altitude, last minute', style: 'margin-top:14px'}), mini];
  if (detail.lastChild !== actions.node) detail.replaceChildren(h('div'), actions.node);
  detail.firstChild.replaceChildren(...body);
  actions.node.dataset.id = picked;
}

/* ── Diagnostics and events ───────────────────────────────────────────────────── */
function diagnostics(sample) {
  for (const [p, name] of [['b', 'baseline'], ['t', 'tuned']]) {
    const m = sample?.[name].m, put = (id, text) => { $(`diag-${p}-${id}`).textContent = m ? text : '—'; };
    put('connect', fmt(m?.connect, 1, '%')); put('links', fmt(m?.links, 0)); put('latency', fmt(m?.latency, 1, ' ms')); put('delivery', fmt(m?.delivery, 1, '%'));
    put('battery', fmt(m?.battery, 1, '%')); put('gps', m ? `${m.gps} of ${m.alive}` : ''); put('pois', Number.isFinite(m?.surveyed) ? `${m.surveyed} of ${m.pois}` : '—');
    const wind = sample?.[name].wind; put('wind', wind ? fmt(Math.hypot(wind[0], wind[1]), 1, ' m/s') : '—');
  }
}
const NAMES = {uav_uav_collision: e => `${uid(e.uav_a)} and ${uid(e.uav_b)} made contact`, uav_obstacle_collision: e => `${uid(e.uav_id)} touched an obstacle`,
  operator_failure: e => `${uid(e.uav_id)} failed on command`, motor_failure: e => `${uid(e.uav_id)} lost a motor`, poi_surveyed: e => `${uid(e.uav_id)} finished target ${e.poi_id}`};
const keep = e => { const f = $('event-filter').value; return !f || (f === 'collision' ? e.type.includes('collision') : f === 'failure' ? e.type.includes('failure') : e.type === 'poi_surveyed'); };
const line = e => h('li', {}, h('button', {onclick: () => seek(e.t), title: 'Go to this moment'}, h('span', {class: `tag ${LETTER[e.arena].toLowerCase()}`, text: LETTER[e.arena]}), h('span', {text: (NAMES[e.type] || (() => e.type.replace(/_/g, ' ')))(e)}), h('time', {text: clock(e.t)})));
let logged = 0;
function events(rebuild) {
  const list = $('event-list'), all = timeline.events.filter(keep);
  if (rebuild || all.length < logged) { list.replaceChildren(...all.slice(-200).reverse().map(line)); } else if (all.length > logged) {
    list.querySelector('.none')?.remove();
    list.prepend(...all.slice(logged).slice(-200).reverse().map(line));
    while (list.children.length > 200) list.lastElementChild.remove();
  }
  logged = all.length;
  if (!all.length) list.replaceChildren(h('li', {class: 'none', text: timeline.samples.length ? 'Nothing of this kind has happened.' : 'Collisions, failures and surveyed targets are listed here.'}));
  $('event-count').textContent = `${all.length} event${all.length === 1 ? '' : 's'}${all.length > 200 ? ', latest 200 shown' : ''}. Select one to go to that moment.`;
}

function render(full) {
  if (!visible()) return;
  const sample = current();
  $('analysis-status').textContent = !sample ? 'Start a mission to collect telemetry.'
    : `${timeline.following && state.running ? 'Live at' : 'Showing'} ${clock(sample.t)}. Click the chart or an event to move through the recording.`;
  trends(); assessment(sample); fleet(sample); diagnostics(sample); events(full);
}

export function initAnalysis() {
  buildTrends(); buildAssessment(); buildFleet();
  $('event-filter').addEventListener('change', () => events(true));
  on('view', name => { if (name === 'analysis') render(true); });
  on('sample', () => render(false));
  on('recorded', () => { if (visible()) events(false); });
  on('transport', () => render(false)); on('selected', () => render(false)); on('mission', () => render(false));
  on('cleared', () => { logged = 0; render(true); });
}
