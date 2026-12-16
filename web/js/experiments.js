/* Experiments screen: run history, fleet-size study, statistics, Monte Carlo benchmark. */
import {$, api, deviation, fmt, h, mean, on, signed, toast, trim} from './store.js';
import {LineChart, histogram} from './charts.js';
import {METRICS, confirmAction} from './editor.js';

const KIND = {baseline: 'a', tuned: 'b'};
const MEASURES = {
  scalability_index: {name: 'Scalability', digits: 1, up: true}, robustness_index: {name: 'Robustness', digits: 1, up: true},
  collision_count: {name: 'Collisions', digits: 1, up: false}, coverage_pct: {name: 'Coverage', digits: 1, unit: '%', up: true},
  packet_delivery_ratio: {name: 'Packet delivery', digits: 1, unit: '%', scale: 100, up: true}
};
const read = (run, key) => { const v = run.metrics?.[key]; return Number.isFinite(v) ? v * (MEASURES[key]?.scale || 1) : NaN; };
let runs = [], sort = {key: 'created_at', down: true}, picked = [], all = false, study, loaded = false, stale = true;

/* ── History ──────────────────────────────────────────────────────────────────── */
const COLUMNS = [
  {name: 'Configuration', value: r => r.config_name, cell: r => h('span', {class: 'run-name'}, h('i', {class: `key ${KIND[r.config_name] || 'c'}`}), r.config_name[0].toUpperCase() + r.config_name.slice(1))},
  {name: 'Vehicles', value: r => r.n_uavs}, {name: 'Seed', value: r => r.seed}, {name: 'Length', value: r => r.duration_s, cell: r => fmt(r.duration_s, 0, ' s')},
  {name: 'Coverage', value: r => read(r, 'coverage_pct'), cell: r => fmt(read(r, 'coverage_pct'), 1, '%')}, {name: 'Collisions', value: r => read(r, 'collision_count'), cell: r => fmt(read(r, 'collision_count'), 0)},
  {name: 'Scalability', value: r => read(r, 'scalability_index'), cell: r => fmt(read(r, 'scalability_index'), 1)}, {name: 'Robustness', value: r => read(r, 'robustness_index'), cell: r => fmt(read(r, 'robustness_index'), 1)},
  {name: 'Recorded', key: 'created_at', value: r => r.created_at || '', cell: r => r.created_at ? new Date(r.created_at).toLocaleString([], {dateStyle: 'medium', timeStyle: 'short'}) : '—'}
].map(c => ({key: c.key || c.name, cell: c.cell || (r => String(c.value(r) ?? '—')), ...c}));

function history() {
  const config = $('history-filter').value, size = $('history-size').value, column = COLUMNS.find(c => c.key === sort.key);
  const list = runs.filter(r => (!config || (config === 'custom' ? !KIND[r.config_name] : r.config_name === config)) && (!size || String(r.n_uavs) === size));
  list.sort((x, y) => { const a = column.value(x), b = column.value(y), d = typeof a === 'string' ? a.localeCompare(b) : (Number.isFinite(a) ? a : -Infinity) - (Number.isFinite(b) ? b : -Infinity); return sort.down ? -d : d; });
  $('history-table').tHead.replaceChildren(h('tr', {}, h('th', {scope: 'col'}, h('span', {class: 'sr', text: 'Compare'})), ...COLUMNS.map(c => h('th', {scope: 'col', 'aria-sort': sort.key === c.key ? (sort.down ? 'descending' : 'ascending') : null},
    h('button', {class: 'sort', 'data-dir': sort.key === c.key ? (sort.down ? 'desc' : 'asc') : null, text: c.name, onclick: () => { sort = {key: c.key, down: sort.key === c.key ? !sort.down : true}; history(); }}))), h('th', {}, h('span', {class: 'sr', text: 'Actions'}))));
  const shown = all ? list : list.slice(0, 40);
  const rows = shown.map(r => h('tr', {},
    h('td', {}, h('input', {type: 'checkbox', checked: picked.includes(r.id), 'aria-label': `Compare ${r.config_name}, ${r.n_uavs} vehicles, seed ${r.seed}`, onchange: e => pick(r.id, e.target.checked)})),
    ...COLUMNS.map(c => h('td', {}, c.cell(r))),
    h('td', {class: 'row-tools'}, h('button', {class: 'link', text: 'Delete', 'aria-label': `Delete ${r.config_name} run, seed ${r.seed}`, onclick: () => remove(r)}))));
  if (!list.length) rows.push(h('tr', {}, h('td', {colspan: COLUMNS.length + 2, text: runs.length ? 'No run matches these filters.' : 'No runs recorded yet. Each finished mission adds one per arena.'})));
  if (list.length > shown.length) rows.push(h('tr', {}, h('td', {colspan: COLUMNS.length + 2}, h('button', {class: 'link', text: `Show all ${list.length} runs`, onclick: () => { all = true; history(); }}))));
  $('history-rows').replaceChildren(...rows);
  compare();
}
function pick(id, yes) { picked = yes ? [...picked.filter(x => x !== id), id].slice(-2) : picked.filter(x => x !== id); history(); }
function remove(run) {
  confirmAction({title: 'Delete this run?', text: `The ${run.config_name} run with ${run.n_uavs} vehicles and seed ${run.seed} will be removed from the experiment database. This cannot be undone.`, action: 'Delete run', run: async () => {
    try { await api('/api/experiments/' + encodeURIComponent(run.id), {method: 'DELETE'}); picked = picked.filter(x => x !== run.id); toast('Run deleted.'); refresh(); } catch (error) { toast(`The run was not deleted. ${error.message}`, {kind: 'critical'}); }
  }});
}
function compare() {
  const host = $('history-comparison'), pair = picked.map(id => runs.find(r => r.id === id)).filter(Boolean);
  if (pair.length < 2) {
    host.replaceChildren(h('h3', {text: 'Compare two runs'}), h('p', {text: pair.length ? 'Select one more run to see the difference.' : 'Select two rows to place their results side by side.'}),
      h('div', {class: 'actions left', style: 'margin-top:12px'}, h('button', {class: 'button', text: 'Compare latest pair', disabled: !latestPair(), onclick: () => { picked = latestPair(); history(); }})));
    return;
  }
  const [x, y] = pair, head = r => h('th', {scope: 'col', class: 'num'}, h('span', {class: 'run-name'}, h('i', {class: `key ${KIND[r.config_name] || 'c'}`}), r.config_name));
  const notes = [];
  if (x.seed !== y.seed) notes.push('different seeds'); if (x.n_uavs !== y.n_uavs) notes.push('different swarm sizes'); if (Math.abs(x.duration_s - y.duration_s) > 1) notes.push('different lengths');
  host.replaceChildren(h('h3', {text: 'Comparison'}), h('p', {text: notes.length ? `Not a like-for-like pair: ${notes.join(', ')}.` : `Same seed (${x.seed}), size and length.`}),
    h('table', {class: 'data'}, h('thead', {}, h('tr', {}, h('th', {scope: 'col', text: 'Metric'}), head(x), head(y), h('th', {scope: 'col', class: 'num', text: 'Diff.'}))),
      h('tbody', {}, METRICS.map(m => { const s = m.scale || 1, a = x.metrics?.[m.key] * s, b = y.metrics?.[m.key] * s; return h('tr', {}, h('th', {scope: 'row', text: m.name.replace('Average ', '').replace(/^./, c => c.toUpperCase())}), h('td', {class: 'num', text: fmt(a, m.digits)}), h('td', {class: 'num', text: fmt(b, m.digits)}), h('td', {class: 'num', text: signed(b - a, m.digits)})); }))),
    h('div', {class: 'actions left', style: 'margin-top:12px'}, h('button', {class: 'button', text: 'Clear', onclick: () => { picked = []; history(); }})));
}
function latestPair() {
  for (const b of runs) if (b.config_name !== 'baseline') { const a = runs.find(r => r.config_name === 'baseline' && r.seed === b.seed && r.n_uavs === b.n_uavs && Math.abs(r.duration_s - b.duration_s) < 1); if (a) return [a.id, b.id]; }
  return null;
}

/* ── Study and statistics ─────────────────────────────────────────────────────── */
function fleetStudy() {
  const key = $('study-metric').value, m = MEASURES[key], show = v => fmt(v, m.digits, m.unit || '');
  const groups = new Map();
  for (const r of runs) { const v = read(r, key); if (!KIND[r.config_name] || !Number.isFinite(v)) continue; if (!groups.has(r.n_uavs)) groups.set(r.n_uavs, {baseline: [], tuned: []}); groups.get(r.n_uavs)[r.config_name].push(v); }
  const sizes = [...groups.keys()].sort((a, b) => a - b), used = runs.filter(r => KIND[r.config_name] && Number.isFinite(read(r, key))).length;
  const points = name => sizes.filter(s => groups.get(s)[name].length).map(s => [s, mean(groups.get(s)[name]), `n=${groups.get(s)[name].length}`]);
  study.update({series: [{kind: 'a', name: 'Baseline', end: 'A', points: points('baseline')}, {kind: 'b', name: 'Tuned', end: 'B', points: points('tuned')}], format: v => trim(v) + (m.unit || ''), tipFormat: show, xFormat: v => `${v}`, tipTitle: v => `${v} vehicles`, xTicks: sizes.length < 2 ? sizes : [5, 10, 15, 20, 25, 30, 35, 40, 45, 50].filter(s => s >= sizes[0] && s <= sizes[sizes.length - 1]), empty: 'Fly missions at different swarm sizes to build this chart.'});
  $('study-status').textContent = used ? `Mean ${m.name.toLowerCase()} by number of vehicles, from ${used} recorded runs of mixed length and stress.` : 'No completed runs yet.';
  $('study-table').replaceChildren(h('thead', {}, h('tr', {}, ['Vehicles', 'A, baseline', 'Runs', 'B, tuned', 'Runs', 'Difference'].map((t, i) => h('th', {scope: 'col', class: i ? 'num' : null, text: t})))),
    h('tbody', {}, sizes.map(s => { const g = groups.get(s), a = mean(g.baseline), b = mean(g.tuned); return h('tr', {}, h('td', {text: String(s)}), h('td', {class: 'num', text: show(a)}), h('td', {class: 'num', text: String(g.baseline.length)}), h('td', {class: 'num', text: show(b)}), h('td', {class: 'num', text: String(g.tuned.length)}), h('td', {class: 'num', text: signed(b - a, m.digits)})); })));
}
function statistics() {
  const key = $('lab-stat-metric').value, m = MEASURES[key], show = v => fmt(v, m.digits, m.unit || ''), sets = ['baseline', 'tuned'].map(name => runs.filter(r => r.config_name === name).map(r => read(r, key)).filter(Number.isFinite));
  const every = sets.flat(), low = Math.min(...every), high = Math.max(...every, low + 1e-6);
  $('lab-stat-results').replaceChildren(...sets.map((values, i) => {
    const name = i ? 'Tuned' : 'Baseline', avg = mean(values), sd = deviation(values), half = 1.96 * sd / Math.sqrt(values.length), bars = h('div');
    if (values.length) histogram(bars, values, low, high, i ? 'b' : 'a', v => fmt(v, m.digits));
    const item = (label, value) => h('div', {}, label, h('b', {text: value}));
    return h('div', {}, h('div', {class: 'stat-head'}, h('i', {class: `key ${i ? 'b' : 'a'}`}), h('h3', {text: name}), h('span', {text: `${values.length} runs`})),
      values.length ? h('div', {class: 'stat-line'}, item('Mean', show(avg)), item('Standard deviation', fmt(sd, m.digits)), item('95% interval', Number.isFinite(half) ? `${fmt(avg - half, m.digits)} to ${fmt(avg + half, m.digits)}`.replace(/-/g, '−') : '—')) : h('p', {text: 'No completed runs of this configuration yet.'}), bars);
  }));
}

/* ── Benchmark ────────────────────────────────────────────────────────────────── */
const better = (a, b, up) => Math.abs(a - b) < 1e-9 ? [0, 0] : (b > a) === up ? [0, 1] : [1, 0];
function matrixTable(rows, caption) {
  const metrics = [['Scalability', 'scalability', true, 1], ['Robustness', 'robustness', true, 1], ['Collisions', 'collisions', false, 2], ...(rows[0].baseline.coverage !== undefined ? [['Coverage', 'coverage', true, 1], ['Delivery', 'pdr', true, 2]] : [])];
  const cell = (side, key, digits, win) => h('td', {class: 'num' + (win ? ' better' : '')}, fmt(side[key], digits), Number.isFinite(side[key + '_sd']) ? h('small', {text: ` ±${side[key + '_sd'].toFixed(digits)}`}) : null);
  return [h('p', {text: caption}), h('div', {class: 'table-scroll'}, h('table', {class: 'data'},
    h('thead', {}, h('tr', {}, h('th', {scope: 'col', text: 'Vehicles'}), metrics.map(([name]) => [h('th', {scope: 'col', class: 'num group'}, `${name} `, h('span', {class: 'tag a', text: 'A'})), h('th', {scope: 'col', class: 'num'}, h('span', {class: 'tag b', text: 'B'}))]).flat())),
    h('tbody', {}, rows.map(r => h('tr', {}, h('td', {text: String(r.size)}), metrics.map(([, key, up, digits]) => { const [x, y] = better(r.baseline[key], r.tuned[key], up), a = cell(r.baseline, key, digits, x); a.classList.add('group'); return [a, cell(r.tuned, key, digits, y)]; }).flat())))))];
}
async function storedBenchmark() {
  const host = $('matrix');
  try {
    const data = await api('/api/analytics/scalability');
    if (running) return;
    const rows = data.swarm_sizes.map((size, i) => ({size, baseline: {scalability: data.scalability_index.baseline[i], robustness: data.robustness_index.baseline[i], collisions: data.collision_count.baseline[i]}, tuned: {scalability: data.scalability_index.tuned[i], robustness: data.robustness_index.tuned[i], collisions: data.collision_count.tuned[i]}}));
    host.replaceChildren(...matrixTable(rows, 'Stored benchmark from the project data folder: means per swarm size. The dot marks the better value. Run it again to test the current engine.'));
  } catch (error) { if (!running) host.replaceChildren(h('p', {text: `The stored benchmark could not be read. ${error.message}`})); }
}
let running = false;
async function benchmark() {
  if (running) return;
  running = true;
  const trials = Number($('matrix-trials').value), host = $('matrix'), button = $('btn-matrix'), bar = h('i'), note = h('p', {role: 'status', text: 'Starting…'}), began = performance.now();
  button.disabled = true; button.textContent = 'Running…';
  host.replaceChildren(note, h('div', {class: 'progress'}, bar));
  const poll = setInterval(async () => {
    try {
      const s = await api('/api/benchmark/status');
      if (!running || s.state !== 'running' || !s.total) return;
      bar.style.width = s.completed / s.total * 100 + '%';
      note.textContent = `${s.completed} of ${s.total} paired trials done${s.swarm_size ? `, flying ${s.swarm_size} vehicles` : ''}. ${Math.round((performance.now() - began) / 1000)} s so far. You can keep using the other screens.`;
    } catch (_) { /* the next poll tries again */ }
  }, 700);
  try {
    const result = await api(`/api/benchmark/batch?trials=${trials}`, {method: 'POST'});
    clearInterval(poll); bar.style.width = '100%'; note.textContent = 'Trials finished. Running the ablation…';
    const pack = s => ({scalability: s.scalability_mean, scalability_sd: s.scalability_std, robustness: s.robustness_mean, robustness_sd: s.robustness_std, collisions: s.collisions_mean, collisions_sd: s.collisions_std, coverage: s.coverage_mean, coverage_sd: s.coverage_std, pdr: s.pdr_mean, pdr_sd: s.pdr_std});
    const rows = result.swarm_sizes.map(size => ({size, baseline: pack(result.data[size].baseline), tuned: pack(result.data[size].tuned)}));
    const table = matrixTable(rows, `${trials} paired trials per size, 15 s each, on identical seeds. Mean ± standard deviation; the dot marks the better mean.`);
    let ablation = [];
    try {
      const a = await api('/api/analytics/ablation');
      ablation = [h('h3', {text: 'One-parameter ablation'}), h('p', {text: 'Each row returns one tuned parameter to its baseline value: 10 vehicles, 5 s, one seed.'}), h('div', {class: 'table-scroll'}, h('table', {class: 'data'},
        h('thead', {}, h('tr', {}, ['Variant', 'Scalability', 'Change', 'Robustness', 'Change'].map((t, i) => h('th', {scope: 'col', class: i ? 'num' : null, text: t})))),
        h('tbody', {}, a.variants.map((v, i) => h('tr', {}, h('th', {scope: 'row', text: v.variant}), h('td', {class: 'num', text: fmt(v.scalability_index, 1)}), h('td', {class: 'num', text: i ? signed(v.scalability_index - a.optimal_scalability, 1) : '—'}), h('td', {class: 'num', text: fmt(v.robustness_index, 1)}), h('td', {class: 'num', text: i ? signed(v.robustness_index - a.optimal_robustness, 1) : '—'}))))))];
    } catch (error) { ablation = [h('p', {text: `The ablation did not finish. ${error.message}`})]; }
    host.replaceChildren(...table, ...ablation);
    if (document.body.dataset.view !== 'experiments') toast('The benchmark has finished.', {kind: 'good', action: {label: 'Open', run: () => { location.hash = 'experiments'; }}});
  } catch (error) {
    host.replaceChildren(h('p', {text: `The benchmark stopped. ${error.message}`}));
  } finally { clearInterval(poll); running = false; button.disabled = false; button.textContent = 'Run benchmark'; }
}

async function refresh() {
  $('history-refresh').disabled = true;
  try {
    const [list, stats] = await Promise.all([api('/api/experiments?limit=500'), api('/api/experiments/stats')]);
    runs = list; stale = false; picked = picked.filter(id => runs.some(r => r.id === id));
    const size = $('history-size'), keep = size.value;
    size.replaceChildren(h('option', {value: '', text: 'Any'}), ...[...new Set(runs.map(r => r.n_uavs))].sort((a, b) => a - b).map(n => h('option', {value: String(n), text: String(n)}))); size.value = keep;
    $('history-status').textContent = `${stats.total_experiments} recorded runs: ${stats.baseline_runs} baseline, ${stats.tuned_runs} tuned, ${stats.total_experiments - stats.baseline_runs - stats.tuned_runs} custom.${stats.total_experiments > runs.length ? ` The latest ${runs.length} are shown.` : ''}`;
    history(); fleetStudy(); statistics();
  } catch (error) { $('history-status').textContent = `The run history could not be loaded. ${error.message}`; } finally { $('history-refresh').disabled = false; }
}

export function initExperiments() {
  study = new LineChart($('study-chart'), {height: 280, markers: true, label: 'Mean result by swarm size'});
  $('history-refresh').addEventListener('click', refresh);
  for (const id of ['history-filter', 'history-size']) $(id).addEventListener('change', () => { all = false; history(); });
  $('study-metric').addEventListener('change', fleetStudy); $('lab-stat-metric').addEventListener('change', statistics);
  $('btn-matrix').addEventListener('click', benchmark);
  on('view', name => { if (name !== 'experiments') return; if (stale) refresh(); if (!loaded) { loaded = true; storedBenchmark(); } });
  on('completed', () => { stale = true; if (document.body.dataset.view === 'experiments') refresh(); });
}
