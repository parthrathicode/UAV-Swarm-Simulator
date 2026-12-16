/* Shared session state, a small event bus and formatting helpers. */

export const $ = id => document.getElementById(id);
export const ARENAS = ['baseline', 'tuned'];
export const LETTER = {baseline: 'A', tuned: 'B'};

const target = new EventTarget();
export const on = (type, handler) => target.addEventListener(type, event => handler(event.detail));
export const emit = (type, detail) => target.dispatchEvent(new CustomEvent(type, {detail}));

/* The two published configurations. Replaced by the server's copy at start-up. */
export const DEFAULTS = {
  baseline: {comm_rate_hz: 20, neighbour_count: 8, safety_margin_m: 0.6, sensor_fusion_gain: 1, failsafe_threshold_pct: 5},
  tuned: {comm_rate_hz: 5, neighbour_count: 4, safety_margin_m: 2.8, sensor_fusion_gain: 0.22, failsafe_threshold_pct: 15}
};
export const PARAMS = [
  {key: 'comm_rate_hz', name: 'Comm rate', min: 1, max: 20, step: 0.5, show: v => `${trim(v)} Hz`,
    help: 'How often each vehicle shares its state. Faster is fresher; the queueing delay per hop is 100 ms ÷ rate.'},
  {key: 'neighbour_count', name: 'Neighbours', min: 1, max: 8, step: 1, show: v => v >= 8 ? 'All in range' : `${v} nearest`,
    help: 'Links kept per vehicle. At 8 every vehicle in range is linked, which grows with the square of the fleet.'},
  {key: 'safety_margin_m', name: 'Safety margin', min: 0.5, max: 5, step: 0.1, show: v => `${Number(v).toFixed(1)} m`,
    help: 'Distance at which vehicles push away from each other and from obstacles.'},
  {key: 'sensor_fusion_gain', name: 'Sensor gain', min: 0.05, max: 1, step: 0.01, show: v => Number(v).toFixed(2),
    help: 'Trust in raw sensors. Low values behave like a filter; at 0.8 and above, raw noise moves the vehicle.'},
  {key: 'failsafe_threshold_pct', name: 'Failsafe', min: 5, max: 30, step: 1, show: v => `${trim(v)}% battery`,
    help: 'Battery level at which a vehicle abandons its task and returns home.'}
];

export const state = {
  running: false, paused: false, starting: false, stopping: false,
  seed: 42, config: null, world: null, final: null, experimentIds: null,
  params: {baseline: {...DEFAULTS.baseline}, tuned: {...DEFAULTS.tuned}}, // flown or about to fly
  custom: null,            // arena B parameters chosen by the user, or null for the tuned set
  names: {baseline: 'baseline', tuned: 'tuned'},
  selected: null, failures: new Set(), gps: false, speed: 1,
  imported: false, interrupted: false
};

export const trim = v => Number(v).toFixed(2).replace(/\.?0+$/, '');
export const clamp = (v, min, max) => Math.max(min, Math.min(max, Number(v) || 0));
export const fmt = (v, digits = 1, unit = '') => Number.isFinite(v) ? Number(v).toFixed(digits) + unit : '—';
export const signed = (v, digits = 1, unit = '') => {
  if (!Number.isFinite(v)) return '—';
  const text = Math.abs(v).toFixed(digits);
  return (Number(text) === 0 ? '' : v > 0 ? '+' : '−') + text + unit;
};
export const uid = id => 'U' + String(id).padStart(2, '0');
export const clock = s => {
  if (!Number.isFinite(s)) return '—';
  const m = Math.floor(s / 60);
  return String(m).padStart(2, '0') + ':' + (s - m * 60).toFixed(1).padStart(4, '0');
};
export const mean = list => list.length ? list.reduce((a, b) => a + b, 0) / list.length : NaN;
export const deviation = list => {
  if (list.length < 2) return NaN;
  const m = mean(list);
  return Math.sqrt(list.reduce((a, b) => a + (b - m) ** 2, 0) / (list.length - 1));
};
export const escapeHtml = v => String(v).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
export const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export const load = key => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (_) { return null; } };
export const save = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (_) { return false; } };

export function h(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key === 'style') node.style.cssText = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat(Infinity).filter(c => c !== null && c !== undefined));
  return node;
}

export function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], {type}));
  const a = h('a', {href: url, download: name});
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function api(path, options) {
  const response = await fetch(path, options);
  if (!response.ok) {
    let detail = '';
    try { const body = await response.json(); detail = typeof body.detail === 'string' ? body.detail : ''; } catch (_) { /* not JSON */ }
    const error = new Error(detail || `The server answered ${response.status}.`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

export function toast(message, {kind = 'info', action = null, seconds = 5} = {}) {
  const host = $('toasts');
  const item = h('div', {class: `toast ${kind}`, role: kind === 'critical' ? 'alert' : 'status'}, h('span', {text: message}));
  const close = () => { if (!item.isConnected || item.classList.contains('leaving')) return; item.classList.add('leaving'); setTimeout(() => item.remove(), 220); };
  if (action) item.append(h('button', {class: 'link', text: action.label, onclick: () => { action.run(); close(); }}));
  item.append(h('button', {class: 'icon-button small', 'aria-label': 'Dismiss', html: '<svg class="i"><use href="#i-close"/></svg>', onclick: close}));
  host.append(item);
  while (host.children.length > 3) host.firstElementChild.remove();
  setTimeout(close, seconds * 1000);
}

/* Tween a displayed number; jumps straight to the value when motion is reduced. */
const tweens = new WeakMap();
export function countTo(node, value, format) {
  const previous = tweens.get(node);
  if (!Number.isFinite(value)) { tweens.delete(node); node.textContent = '—'; return; }
  if (previous?.to === value) return;
  if (!previous || calm() || document.hidden) { tweens.set(node, {now: value, to: value}); node.textContent = format(value); return; }
  const tween = {now: previous.now, to: value}, from = previous.now, start = performance.now();
  tweens.set(node, tween);
  const step = time => {
    if (tweens.get(node) !== tween) return;
    const k = Math.min(1, (time - start) / 320), e = 1 - (1 - k) ** 3;
    tween.now = from + (value - from) * e;
    node.textContent = format(tween.now);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
