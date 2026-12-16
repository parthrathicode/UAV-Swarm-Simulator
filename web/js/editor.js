/* Parameter editor for swarm B, the results sheet and the small confirm dialog. */
import {$, PARAMS, escapeHtml, fmt, h, signed, state} from './store.js';
import {current, timeline} from './timeline.js';
import {applyCustom, fill, getDefaults} from './mission.js';
import {start} from './link.js';

const closer = dialog => h('button', {class: 'icon-button small', 'aria-label': 'Close', html: '<svg class="i"><use href="#i-close"/></svg>', onclick: () => dialog.close()});
export function backdropCloses(dialog) {
  dialog.addEventListener('click', event => {
    const box = dialog.getBoundingClientRect();
    if (event.target === dialog && (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom)) dialog.close();
  });
}

export function openEditor() {
  const dialog = $('editor'), tuned = getDefaults(), draft = {...(state.custom || tuned)};
  const rows = PARAMS.map(p => {
    const input = h('input', {type: 'range', id: 'edit-' + p.key, min: p.min, max: p.max, step: p.step, value: draft[p.key]}), output = h('output', {for: 'edit-' + p.key});
    const show = () => { output.textContent = p.show(draft[p.key]); fill(input); };
    input.addEventListener('input', () => { draft[p.key] = Number(input.value); show(); });
    const row = h('div', {class: 'edit-row'}, h('label', {for: 'edit-' + p.key}, h('span', {text: p.name}), output), h('p', {text: p.help}), input,
      h('div', {class: 'ticks'}, h('span', {text: `Baseline ${p.show(state.params.baseline[p.key])}`}), h('span', {text: `Tuned ${p.show(tuned[p.key])}`})));
    show();
    return {row, reset: () => { draft[p.key] = tuned[p.key]; input.value = tuned[p.key]; show(); }};
  });
  const same = () => PARAMS.every(p => Math.abs(draft[p.key] - tuned[p.key]) < 1e-9);
  const apply = () => { applyCustom(same() ? null : {...draft}); dialog.close(); };
  dialog.replaceChildren(
    h('div', {class: 'dialog-head'}, h('div', {}, h('h2', {id: 'editor-title', text: 'Swarm B parameters'}), h('p', {text: 'Arena B flies these against the fixed baseline. Runs with changed values are stored as “custom”, so they never alter the tuned statistics.'})), closer(dialog)),
    h('div', {class: 'dialog-body'}, rows.map(r => r.row),
      h('div', {class: 'edit-foot'}, h('button', {class: 'button', text: 'Back to tuned', onclick: () => rows.forEach(r => r.reset())}), h('button', {class: 'button primary', text: 'Use these parameters', onclick: apply})))
  );
  dialog.showModal();
}

/* ── Results ──────────────────────────────────────────────────────────────────── */
export const METRICS = [
  {name: 'Scalability index', key: 'scalability_index', live: 'scalability', up: true, digits: 1},
  {name: 'Robustness index', key: 'robustness_index', live: 'robustness', up: true, digits: 1},
  {name: 'Coverage', key: 'coverage_pct', live: 'coverage', up: true, digits: 1, unit: '%'},
  {name: 'Collisions', key: 'collision_count', live: 'collisions', up: false, digits: 0},
  {name: 'Targets surveyed', key: 'mission_completion_pct', live: 'mission', up: true, digits: 0, unit: '%'},
  {name: 'Packet delivery', key: 'packet_delivery_ratio', live: 'delivery', up: true, digits: 1, unit: '%', scale: 100},
  {name: 'Average latency', key: 'avg_latency_ms', live: 'latency', up: false, digits: 1, unit: ' ms'},
  {name: 'Average battery', key: 'avg_battery_pct', live: null, up: true, digits: 1, unit: '%'},
  {name: 'Vehicles still flying', key: 'alive_uavs', live: 'alive', up: true, digits: 0}
];
/* Stored metrics after a mission; otherwise the sample on display. */
export function outcome() {
  if (state.final) return {final: true, a: state.final.baseline, b: state.final.tuned};
  const sample = current();
  if (!sample) return null;
  const pack = m => Object.fromEntries(METRICS.map(x => [x.key, x.live ? m[x.live] / (x.scale || 1) : NaN]));
  return {final: false, t: sample.t, a: pack(sample.baseline.m), b: pack(sample.tuned.m)};
}
export function verdict(a, b) {
  const name = state.names.tuned === 'custom' ? 'custom' : 'tuned', diff = k => b[k] - a[k];
  const say = (k, label) => Math.abs(diff(k)) < 0.05 ? `level on ${label}` : `${Math.abs(diff(k)).toFixed(1)} points ${diff(k) > 0 ? 'higher' : 'lower'} on ${label}`;
  const hits = diff('collision_count');
  return `The ${name} swarm finished ${say('robustness_index', 'robustness')} and ${say('scalability_index', 'scalability')}, with ${hits === 0 ? 'the same number of collisions' : `${Math.abs(hits)} ${hits < 0 ? 'fewer' : 'more'} collision${Math.abs(hits) === 1 ? '' : 's'}`}.`;
}

export function openResults() {
  const dialog = $('results'), data = outcome(), third = state.names.tuned === 'custom' ? 'Custom' : 'Tuned';
  const title = data?.final ? 'Mission results' : data ? 'Results so far' : 'Mission results';
  const head = h('div', {class: 'dialog-head'}, h('div', {}, h('h2', {id: 'results-title', text: title}), h('p', {})), closer(dialog)), body = h('div', {class: 'dialog-body'});
  if (!data) {
    head.querySelector('p').textContent = 'No mission has been flown in this session yet.';
    body.append(h('div', {class: 'actions left'}, h('button', {class: 'button primary', text: 'Start mission', onclick: () => { dialog.close(); location.hash = 'mission'; start(); }})));
  } else {
    const {a, b} = data, c = state.config;
    head.querySelector('p').textContent = (data.final ? `${fmt(a.duration_s, 1)} s flown` : `At ${fmt(data.t, 1)} s`) + (c ? `, ${c.n_uavs} vehicles per swarm, seed ${c.seed}` : '') + (data.final ? '. Both runs are saved in Experiments.' : '. Live estimates.');
    const card = (name, key, digits, unit = '') => h('div', {}, h('span', {text: name}), h('b', {text: signed(b[key] - a[key], digits, unit)}), h('small', {text: `${fmt(a[key], digits)} to ${fmt(b[key], digits)}`}));
    body.append(
      h('div', {class: 'headline'}, card('Robustness', 'robustness_index', 1), card('Scalability', 'scalability_index', 1), card('Collisions', 'collision_count', 0)),
      h('p', {text: verdict(a, b), style: 'margin-bottom:14px'}),
      h('div', {class: 'table-scroll'}, h('table', {class: 'data'},
        h('thead', {}, h('tr', {}, h('th', {scope: 'col', text: 'Metric'}), h('th', {scope: 'col', class: 'num', text: 'A, baseline'}), h('th', {scope: 'col', class: 'num', text: `B, ${third.toLowerCase()}`}), h('th', {scope: 'col', class: 'num', text: 'Difference'}))),
        h('tbody', {}, METRICS.map(m => {
          const scale = m.scale || 1, x = a[m.key] * scale, y = b[m.key] * scale, d = y - x, win = Math.abs(d) < 10 ** -m.digits / 2 || !Number.isFinite(d) ? 0 : (d > 0) === m.up ? 1 : -1;
          return h('tr', {}, h('th', {scope: 'row', text: m.name}), h('td', {class: 'num' + (win < 0 ? ' better' : ''), text: fmt(x, m.digits, m.unit || '')}), h('td', {class: 'num' + (win > 0 ? ' better' : ''), text: fmt(y, m.digits, m.unit || '')}), h('td', {class: 'num', text: signed(d, m.digits, m.unit === '%' ? ' pp' : m.unit || '')}));
        })))),
      h('div', {class: 'actions'},
        h('button', {class: 'button', text: 'Review recording', onclick: () => { dialog.close(); location.hash = 'mission'; }}),
        h('button', {class: 'button', text: 'Download report', onclick: () => $('lab-report').click(), disabled: !timeline.samples.length}),
        h('button', {class: 'button primary', text: 'Fly again, same seed', disabled: state.running || !c, onclick: () => { $('lab-seed').value = c.seed; dialog.close(); location.hash = 'mission'; start(); }})));
  }
  dialog.replaceChildren(head, body);
  if (!dialog.open) dialog.showModal();
}

export function confirmAction({title, text, action, run}) {
  const dialog = $('confirm');
  dialog.replaceChildren(h('h2', {id: 'confirm-title', text: title}), h('p', {text}),
    h('div', {class: 'actions'}, h('button', {class: 'button', text: 'Cancel', onclick: () => dialog.close()}), h('button', {class: 'button danger solid', text: action, onclick: () => { dialog.close(); run(); }})));
  dialog.showModal();
}

/* ── Printable session report ─────────────────────────────────────────────────── */
export function buildReport() {
  const {samples, events} = timeline, data = outcome(), c = state.config, third = state.names.tuned === 'custom' ? 'Custom' : 'Tuned';
  const chart = (title, key, max) => {
    const top = max ?? Math.max(1, ...samples.flatMap(s => [s.baseline.m[key], s.tuned.m[key]]).filter(Number.isFinite)), t0 = samples[0].t, t1 = Math.max(t0 + 0.1, samples[samples.length - 1].t);
    const line = name => samples.filter(s => Number.isFinite(s[name].m[key])).map((s, i) => `${i ? 'L' : 'M'}${(40 + (s.t - t0) / (t1 - t0) * 350).toFixed(1)} ${(120 - Math.min(top, s[name].m[key]) / top * 104).toFixed(1)}`).join('');
    return `<figure><figcaption>${title}</figcaption><svg viewBox="0 0 400 142" role="img" aria-label="${title} over time"><path d="M40 16H390M40 68H390M40 120H390" stroke="#d5dcda" fill="none"/><text x="34" y="20" text-anchor="end">${+top.toFixed(1)}</text><text x="34" y="124" text-anchor="end">0</text><text x="40" y="138">${t0.toFixed(0)} s</text><text x="390" y="138" text-anchor="end">${t1.toFixed(0)} s</text><path d="${line('baseline')}" stroke="#c25a1a"/><path d="${line('tuned')}" stroke="#008f7f"/></svg></figure>`;
  };
  const rows = data ? METRICS.map(m => {
    const s = m.scale || 1, x = data.a[m.key] * s, y = data.b[m.key] * s, u = m.unit || '';
    return `<tr><th>${m.name}</th><td>${fmt(x, m.digits, u)}</td><td>${fmt(y, m.digits, u)}</td><td>${signed(y - x, m.digits, u === '%' ? ' pp' : u)}</td></tr>`;
  }).join('') : '';
  const count = (arena, part) => events.filter(e => e.arena === arena && e.type.includes(part)).length;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>AERO-SWARM session report</title><style>
body{font:15px/1.55 system-ui,sans-serif;max-width:880px;margin:40px auto;padding:0 20px;color:#18201e}h1{font-size:27px;margin:0}h2{font-size:18px;margin:34px 0 10px;padding-top:18px;border-top:1px solid #d5dcda}table{border-collapse:collapse;width:100%}th,td{padding:7px 10px 7px 0;border-bottom:1px solid #d5dcda;text-align:left;font-weight:400}thead th{color:#5d6a66}td{font-family:ui-monospace,Consolas,monospace}.charts{display:grid;grid-template-columns:1fr 1fr;gap:18px 28px}figure{margin:0}figcaption{margin-bottom:4px}svg{width:100%}svg path{fill:none;stroke-width:2}svg text{font:11px ui-monospace,monospace;fill:#5d6a66}i{display:inline-block;width:11px;height:11px;border-radius:2px;margin-right:6px}.note{color:#5d6a66}button{font:inherit;padding:8px 14px}@media print{button{display:none}body{margin:0}h2{break-after:avoid}figure,tr{break-inside:avoid}}</style></head><body>
<button onclick="window.print()">Print or save as PDF</button><h1>AERO-SWARM session report</h1><p class="note">Generated ${escapeHtml(new Date().toLocaleString())}. Simplified research simulation, not flight data.</p>
${data ? `<p>${escapeHtml(verdict(data.a, data.b))}</p>` : ''}<h2>${data?.final ? 'Final results' : 'Results at the displayed moment (live estimates)'}</h2><table><thead><tr><th>Metric</th><th><i style="background:#c25a1a"></i>Baseline</th><th><i style="background:#008f7f"></i>${third}</th><th>Difference</th></tr></thead><tbody>${rows}</tbody></table>
<h2>Over time</h2><div class="charts">${chart('Scalability index', 'scalability', 100)}${chart('Robustness index', 'robustness', 100)}${chart('Coverage, %', 'coverage')}${chart('Collisions', 'collisions')}${chart('Packet delivery, %', 'delivery', 100)}${chart('Latency, ms', 'latency')}</div>
<h2>Events</h2><table><thead><tr><th>Event</th><th>Baseline</th><th>${third}</th></tr></thead><tbody>${[['Vehicle contact', 'uav_uav'], ['Obstacle contact', 'obstacle'], ['Vehicles lost', 'failure'], ['Targets surveyed', 'poi']].map(([n, p]) => `<tr><th>${n}</th><td>${count('baseline', p)}</td><td>${count('tuned', p)}</td></tr>`).join('')}</tbody></table>
<h2>Configuration</h2><table><thead><tr><th>Parameter</th><th>Baseline</th><th>${third}</th></tr></thead><tbody>${PARAMS.map(p => `<tr><th>${p.name}</th><td>${p.show(state.params.baseline[p.key])}</td><td>${p.show(state.params.tuned[p.key])}</td></tr>`).join('')}</tbody></table>
${c ? `<p>Seed ${Number(c.seed)}, ${Number(c.n_uavs)} vehicles per swarm, ${Number(c.n_pois || 10)} targets. IMU noise ${fmt(c.stress?.sensor_noise_multiplier, 1)}×, added packet loss ${fmt(c.stress?.packet_loss_extra_pct, 0)}%, GPS dropout ${c.stress?.gps_dropout_prob ? Math.round(c.stress.gps_dropout_prob * 100) + '%' : 'off'}, forced failures ${c.stress?.forced_failure_uav_ids?.length ? c.stress.forced_failure_uav_ids.map(i => 'U' + String(Number(i)).padStart(2, '0')).join(', ') : 'none'}.</p>` : ''}
<p class="note">${samples.length} samples from ${fmt(samples[0].t, 1)} s to ${fmt(samples[samples.length - 1].t, 1)} s. Save a replay for individual positions.</p></body></html>`;
}
