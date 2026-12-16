/* Method screen: what is simulated, what is compared and how it is scored. */
import {$, PARAMS, h, state} from './store.js';

const formula = (title, parts) => h('div', {class: 'formula'}, h('h3', {text: title}),
  h('div', {class: 'formula-bar', 'aria-hidden': 'true'}, parts.map(([, weight]) => h('i', {style: `flex:${weight}`, text: weight}))),
  h('dl', {}, parts.flatMap(([name, weight, text]) => [h('dt', {text: `${weight}  ${name}`}), h('dd', {text})])));
const section = (title, ...body) => h('section', {}, h('h2', {text: title}), h('div', {}, ...body));
const p = text => h('p', {text});

export function initMethod(commands) {
  const {baseline, tuned} = state.params;
  $('view-method').replaceChildren(
    h('header', {class: 'page-head'}, h('div', {}, h('h1', {text: 'Method'}), h('p', {class: 'lede', style: 'margin-top:12px', text: 'Two swarms fly the same world at the same time. They differ in five parameters and nothing else, so the gap between them is the effect of tuning those five.'}))),
    section('One experiment',
      p('A seed generates the arena: 400 m by 400 m, twelve cylindrical obstacles, the survey targets, the mean wind and every noise sequence. Arena A flies the baseline parameters and arena B the tuned or custom ones, each on its own thread.'),
      p('The engine advances in steps of 0.1 s. Each step updates the radio mesh, allocates targets, moves the vehicles, marks the ground their cameras see, pushes vehicles apart inside the safety margin, and counts contacts. Two samples per simulated second are streamed to this page.'),
      p('The 3D view draws that stream directly. Obstacles, targets, links, surveyed ground and headings are the simulated values; only the movement between samples is interpolated.')),
    section('The five parameters', h('div', {class: 'table-scroll'}, h('table', {class: 'data param-table'},
      h('thead', {}, h('tr', {}, ['Parameter', 'Baseline', 'Tuned', 'Range'].map(t => h('th', {scope: 'col', text: t})))),
      h('tbody', {}, PARAMS.map(x => h('tr', {}, h('th', {scope: 'row', text: x.name}), h('td', {text: x.show(baseline[x.key])}), h('td', {text: x.show(tuned[x.key])}), h('td', {text: `${x.min} to ${x.max}`})))))),
      h('ul', {style: 'margin-top:18px'}, PARAMS.map(x => h('li', {}, h('b', {text: x.name + '. '}), x.help)))),
    section('How a swarm is scored',
      p('Both indices run from 0 to 100 and are weighted sums of measured results. Final scores are stored with the run; the live figures use the same formulas on the latest sample.'),
      formula('Scalability', [['Coverage', 35, 'Coverage against what a fleet of N should reach: the smaller of 35% and 3.2 × √N %.'], ['Throughput', 35, 'Packet delivery × (1 − latency ÷ 250 ms).'], ['Separation', 30, 'Falls to zero when contacts reach half the fleet size.']]),
      formula('Robustness', [['Mission', 35, 'Share of targets surveyed. A target needs 3 s inside a camera footprint.'], ['Survival', 30, 'Share of vehicles still flying × (1 − contacts ÷ N).'], ['Delivery', 20, 'Mean packet delivery over active links.'], ['Battery', 15, 'Mean charge across the whole fleet, lost vehicles included.']])),
    section('Reading the results',
      h('ul', {}, ['One run is an example, not evidence. Use the Monte Carlo benchmark for a claim about the configurations.',
        'Every 0.1 s of contact counts as an event, so one long scrape can score many collisions.',
        'Contacts do not destroy a vehicle here. Vehicles are lost through injected failures or an empty battery.',
        'Coverage only grows, so runs of different length are not comparable on it.',
        'The optimizer scores one seed and can overfit it.'].map(t => h('li', {text: t}))),
      p('AERO-SWARM is a research prototype with simplified physics and radio models. It is not flight software and is not suitable for operational or safety decisions.')),
    h('section', {id: 'shortcuts'}, h('h2', {text: 'Keyboard shortcuts'}), h('div', {class: 'keys'}, h('div', {}, 'Search all commands', h('kbd', {text: 'Ctrl K'})), commands.map(c => h('div', {}, c.name, h('kbd', {text: c.label || (c.key.length === 1 ? c.key.toUpperCase() : c.key)})))))
  );
}
