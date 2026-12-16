/* Optimizer screen: Bayesian-style search, sampled grid and ablation on the engine. */
import {$, PARAMS, api, clamp, fmt, h, signed, state, toast} from './store.js';
import {LineChart, Scatter} from './charts.js';
import {applyCustom, getDefaults} from './mission.js';

const ABOUT = {
  bayesian: 'Flies baseline and tuned first, then uses every earlier score to choose each next candidate, balancing good regions against unexplored ones.',
  grid: 'Flies up to 16 combinations spread evenly across the values below, next to baseline and tuned.',
  ablation: 'Returns one tuned parameter at a time to its baseline value, showing what each one contributes.'
};
let method = 'bayesian', busy = false;
const same = (p, q) => PARAMS.every(({key}) => Math.abs(p[key] - q[key]) < 1e-6);
const numbers = (id, low, high, whole) => {
  const list = [...new Set($(id).value.split(/[,\s]+/).filter(Boolean).map(Number))];
  if (!list.length || list.some(v => !Number.isFinite(v) || v < low || v > high || (whole && !Number.isInteger(v)))) throw new Error(`${$(id).parentElement.firstChild.textContent.trim()} needs ${whole ? 'whole ' : ''}numbers from ${low} to ${high}, separated by commas.`);
  return list;
};

function choose(next) {
  method = next;
  document.querySelectorAll('[data-method]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.method === next)));
  document.querySelectorAll('#opt-form [data-for]').forEach(n => { n.hidden = n.dataset.for !== next; });
  $('opt-about').textContent = ABOUT[next];
  $('opt-run').textContent = next === 'ablation' ? 'Run ablation' : 'Run search';
}

async function run(event) {
  event.preventDefault();
  if (busy) return;
  const n = clamp($('opt-fleet').value, 5, 50), seconds = clamp($('opt-seconds').value, 5, 60), seed = Math.floor(clamp($('opt-seed').value, 0, 999999999)), iterations = Math.floor(clamp($('opt-iterations').value, 3, 60));
  Object.entries({'opt-fleet': n, 'opt-seconds': seconds, 'opt-seed': seed, 'opt-iterations': iterations}).forEach(([id, v]) => { $(id).value = v; });
  const post = (path, body) => api('/api/optimization/' + path, {method: 'POST', ...(body ? {headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {})});
  const search = count => post(`bayesian?iterations=${count}&n_uavs=${n}&duration_s=${seconds}&seed=${seed}`), setup = `${n} vehicles, ${seconds} s per run, seed ${seed}`;
  let timer = 0;
  try {
    const grid = method === 'grid' ? {comm_rates: numbers('opt-comm', 1, 20), neighbour_counts: numbers('opt-neigh', 1, 8, true), safety_margins: numbers('opt-margin', 0.5, 5), sensor_fusion_gains: numbers('opt-gain', 0.05, 1), failsafe_thresholds: numbers('opt-failsafe', 5, 30), n_uavs: n, duration_s: seconds, seed} : null;
    busy = true; $('opt-run').disabled = true; $('opt-message').textContent = '';
    const note = h('p', {role: 'status'}), began = performance.now(), tick = () => { note.textContent = `Flying candidate swarms on the engine. ${Math.round((performance.now() - began) / 1000)} s so far.`; };
    tick(); timer = setInterval(tick, 1000);
    $('opt-results').replaceChildren(h('div', {class: 'opt-empty'}, h('h2', {text: 'Searching'}), note, h('div', {class: 'progress unknown'}, h('i'))));
    if (method === 'ablation') drawAblation(await post('ablation', {n_uavs: n, duration_s: seconds, seed}), setup);
    else if (method === 'bayesian') drawSearch((await search(iterations)).convergence_trace, setup, 'Bayesian search');
    else {
      const [found, reference] = await Promise.all([post('grid-search', grid), search(2)]);
      const listed = found.results.filter(r => !reference.convergence_trace.some(x => same(x.params, r.params)));
      drawSearch([...reference.convergence_trace, ...listed.sort((a, b) => a.params.comm_rate_hz - b.params.comm_rate_hz)], setup, 'Grid search');
    }
    if (document.body.dataset.view !== 'optimizer') toast('The optimizer has finished.', {kind: 'good', action: {label: 'Open', run: () => { location.hash = 'optimizer'; }}});
  } catch (error) {
    $('opt-message').textContent = error.message;
    if (busy) idle();
  } finally { clearInterval(timer); busy = false; $('opt-run').disabled = false; }
}

const describe = p => [`${PARAMS[0].show(p.comm_rate_hz)}, ${PARAMS[1].show(p.neighbour_count).toLowerCase()}`, `margin ${PARAMS[2].show(p.safety_margin_m)}, gain ${PARAMS[3].show(p.sensor_fusion_gain)}, failsafe ${Number(p.failsafe_threshold_pct)}%`];

/* First two entries of the trace are always baseline and tuned. */
function drawSearch(trace, setup, title) {
  const [base, tuned] = trace, best = trace.reduce((a, b) => b.objective_score > a.objective_score ? b : a), host = $('opt-results');
  const gain = best.objective_score - tuned.objective_score, winner = best === base ? 'baseline' : best === tuned ? 'tuned' : 'new';
  const line = h('div'), cloud = h('div'), table = h('table', {class: 'data param-table'});
  const paint = pick => {
    const label = pick === best ? 'Best found' : 'Selected', row = (name, get) => h('tr', {}, h('th', {scope: 'row', text: name}), h('td', {text: get(base)}), h('td', {text: get(tuned)}), h('td', {class: 'pick', text: get(pick)}));
    table.replaceChildren(h('thead', {}, h('tr', {}, h('th', {scope: 'col', text: 'Parameter'}), h('th', {scope: 'col', text: 'Baseline'}), h('th', {scope: 'col', text: 'Tuned'}), h('th', {scope: 'col', text: label}))),
      h('tbody', {}, PARAMS.map(p => row(p.name, r => p.show(r.params[p.key]))), row('Scalability', r => fmt(r.scalability_index, 1)), row('Robustness', r => fmt(r.robustness_index, 1)), row('Objective', r => fmt(r.objective_score, 1))));
    fly.onclick = () => launch(pick.params);
    fly.textContent = pick === best ? 'Fly the best in arena B' : 'Fly the selected in arena B';
  };
  const fly = h('button', {class: 'button primary'});
  host.replaceChildren(
    h('section', {}, h('div', {class: 'verdict'}, h('div', {}, h('h2', {text: winner === 'new' ? `${fmt(best.objective_score, 1)}, ${fmt(gain, 1)} above the tuned swarm` : `The ${winner} swarm is still the best`}), h('p', {text: `${title} over ${trace.length} runs: ${setup}. The objective is the mean of scalability and robustness.`})), fly),
      h('div', {class: 'table-scroll'}, table), h('p', {class: 'hint', style: 'margin-top:10px', text: 'These scores come from a single seed. Check a promising result on several seeds before relying on it.'})),
    h('section', {class: 'opt-charts'},
      h('div', {}, h('h3', {text: 'Progress of the search'}), h('p', {text: 'Each dot is one run; the line is the best objective so far.'}), line),
      h('div', {}, h('h3', {text: 'Trade-off'}), h('p', {text: 'Up and to the right is better. Select a dot to load its parameters above.'}), cloud)),
    h('section', {}, h('h3', {text: 'All runs', style: 'margin-bottom:8px'}), h('div', {class: 'table-scroll', style: 'max-height:340px'}, h('table', {class: 'data hover'},
      h('thead', {}, h('tr', {}, ['Run', ...PARAMS.map(p => p.name), 'Scalability', 'Robustness', 'Objective'].map(t => h('th', {scope: 'col', text: t})))),
      h('tbody', {}, trace.map((r, i) => h('tr', {}, h('td', {text: r === base ? 'Baseline' : r === tuned ? 'Tuned' : String(i + 1)}), PARAMS.map(p => h('td', {text: p.show(r.params[p.key])})), h('td', {text: fmt(r.scalability_index, 1)}), h('td', {text: fmt(r.robustness_index, 1)}), h('td', {class: r === best ? 'better' : null, text: fmt(r.objective_score, 1)}))))))));
  paint(best);
  let top = -Infinity;
  const progress = trace.map((r, i) => [i + 1, top = Math.max(top, r.objective_score)]);
  new LineChart(line, {height: 280, label: 'Objective by run'}).update({series: [{kind: 'c', name: 'This run', dots: true, points: trace.map((r, i) => [i + 1, r.objective_score])}, {kind: 'ink', name: 'Best so far', points: progress}], max: 100, format: String, tipFormat: v => v.toFixed(1), tipTitle: v => v === 1 ? 'Run 1, baseline' : v === 2 ? 'Run 2, tuned' : `Run ${v}`, xFormat: v => String(Math.round(v)), xTicks: trace.length <= 12 ? trace.map((_, i) => i + 1) : undefined});
  new Scatter(cloud, {height: 280, xName: 'Scalability', yName: 'Robustness', onPick: p => paint(p.run)}).update(trace.map((r, i) => ({run: r, x: r.scalability_index, y: r.robustness_index, kind: r === base ? 'a' : r === tuned ? 'b' : r === best ? 'ink' : 'c', rank: r === best || r === base || r === tuned ? 1 : 0,
    name: r === base ? 'Baseline' : r === tuned ? 'Tuned' : `Run ${i + 1}`, label: r === best && r !== base && r !== tuned ? 'Best' : r === base ? 'Baseline' : r === tuned ? 'Tuned' : null, lines: describe(r.params)})));
}

function drawAblation(result, setup) {
  const [full, ...rest] = result.ablation_variants, rows = rest.map(v => ({name: v.reverted_parameter.startsWith('All') ? 'All five' : PARAMS.find(p => p.key === v.reverted_parameter)?.name || v.name,
    change: PARAMS.find(p => p.key === v.reverted_parameter), v, s: v.scalability_index - full.scalability_index, r: v.robustness_index - full.robustness_index}));
  const most = Math.max(1, ...rows.flatMap(x => [Math.abs(x.s), Math.abs(x.r)])), base = rows[rows.length - 1];
  const swing = value => { const width = Math.abs(value) / most * 38, up = value >= 0; return h('div', {class: 'swing'}, h('i', {class: up ? 'up' : 'down', style: `width:${width}%`}), h('b', {style: `${up ? 'left' : 'right'}:calc(${50 + width}% + 6px)`, text: signed(value, 1)})); };
  const worst = [...rows.slice(0, -1)].sort((a, b) => (a.s + a.r) - (b.s + b.r))[0];
  $('opt-results').replaceChildren(h('section', {}, h('div', {class: 'verdict'}, h('div', {}, h('h2', {text: worst.s + worst.r < -0.1 ? `${worst.name} matters most here` : 'No single parameter hurts when reverted'}),
      h('p', {text: `Tuned scores ${fmt(full.scalability_index, 1)} scalability and ${fmt(full.robustness_index, 1)} robustness: ${setup}. Bars show the change when a parameter goes back to baseline.`}))),
    h('div', {class: 'ablate', style: 'margin-top:20px'}, h('span', {class: 'head', text: 'Returned to baseline'}), h('span', {class: 'head', text: 'Scalability'}), h('span', {class: 'head', text: 'Robustness'}),
      rows.flatMap(x => [h('div', {}, h('b', {text: x.name, style: 'font-weight:400'}), x.change ? h('p', {class: 'hint', text: `${x.change.show(full.parameters[x.change.key])} to ${x.change.show(x.v.parameters[x.change.key])}`}) : h('p', {class: 'hint', text: 'The baseline swarm'})), swing(x.s), swing(x.r)])),
    h('p', {class: 'hint', style: 'margin-top:18px', text: `One seed. A bar to the left means the tuned value was helping. Together the five parameters are worth ${signed(-base.s, 1)} scalability and ${signed(-base.r, 1)} robustness.`})));
}

function launch(params) {
  const tuned = getDefaults(), chosen = {...params, neighbour_count: Math.round(params.neighbour_count)};
  applyCustom(same(chosen, tuned) ? null : chosen);
  location.hash = 'mission';
  if (!state.running) toast('Arena B is set. Start a mission to fly it.', {kind: 'good'});
}
function idle() {
  $('opt-results').replaceChildren(h('div', {class: 'opt-empty'}, h('h2', {text: 'Find a better swarm'}), h('p', {text: 'Each candidate is flown on the same engine as the live mission, without drawing it. The result lists the best parameters, how the search progressed, and the trade-off between scalability and robustness.'}), h('p', {text: 'The winner can then take the place of the tuned swarm in arena B.'})));
}
export function initOptimizer() {
  document.querySelectorAll('[data-method]').forEach(b => b.addEventListener('click', () => choose(b.dataset.method)));
  $('opt-form').addEventListener('submit', run);
  choose('bayesian'); idle();
}
