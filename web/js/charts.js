/* Small SVG chart kit: measured pixels, clean ticks, hover read-outs, keyboard access. */
import {clamp, h} from './store.js';

const NS = 'http://www.w3.org/2000/svg';
export function svg(tag, attributes = {}, ...children) {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attributes)) if (value !== null && value !== undefined) node.setAttribute(key, value);
  node.append(...children.filter(Boolean));
  return node;
}

export function ticks(max, count = 4) {
  if (!(max > 0)) return [0, 1];
  const raw = max / count, power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * power).find(s => s >= raw - 1e-9);
  const list = [];
  for (let v = 0; v <= max + step * 0.999; v += step) list.push(Number(v.toFixed(6)));
  return list;
}
const path = points => points.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('');

let shared = null;
export function tip(content, x, y) {
  shared = shared || document.body.appendChild(h('div', {class: 'tip', role: 'presentation'}));
  if (!content) { shared.hidden = true; return; }
  shared.replaceChildren(...[content].flat());
  shared.hidden = false;
  const box = shared.getBoundingClientRect(), pad = 14;
  const left = x + pad + box.width > innerWidth - 8 ? x - pad - box.width : x + pad;
  shared.style.transform = `translate(${Math.max(8, left)}px, ${clamp(y - box.height / 2, 8, innerHeight - box.height - 8)}px)`;
}
export const tipRow = (kind, name, value) => h('div', {class: 'tip-row'}, h('i', {class: `key ${kind}`}), h('span', {text: name}), h('b', {text: value}));

/* Line chart for two or more named series over a shared numeric x axis. */
export class LineChart {
  constructor(host, {height = 260, markers = false, label = '', onSeek = null} = {}) {
    Object.assign(this, {host, height, markers, onSeek, data: null, hover: null});
    this.svg = svg('svg', {class: 'chart', role: 'img', 'aria-label': label, tabindex: 0});
    this.empty = h('p', {class: 'chart-empty'});
    host.classList.add('chart-host');
    host.style.height = height + 'px';
    host.append(this.svg, this.empty);
    new ResizeObserver(() => this.draw()).observe(host);
    this.svg.addEventListener('pointermove', event => this._move(event));
    this.svg.addEventListener('pointerleave', () => { this.hover = null; tip(null); this._cross(); });
    this.svg.addEventListener('click', () => { if (this.onSeek && this.hover !== null) this.onSeek(this.hover); });
    this.svg.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Escape'].includes(event.key) || !this.data) return;
      event.preventDefault(); event.stopPropagation();
      const xs = this._xs();
      if (!xs.length || event.key === 'Escape') { this.hover = null; tip(null); this._cross(); return; }
      const at = this.hover === null ? xs.length - 1 : xs.indexOf(this.hover) + (event.key === 'ArrowRight' ? 1 : -1);
      this.hover = xs[clamp(at, 0, xs.length - 1)];
      const box = this.svg.getBoundingClientRect();
      this._cross(); this._tip(box.left + this.x(this.hover), box.top + this.height / 2);
    });
    this.svg.addEventListener('blur', () => { this.hover = null; tip(null); this._cross(); });
  }
  /* {series:[{kind,name,points:[[x,y,note]]}], format, xFormat, max, min, xTicks, marks, cursor, empty, xLabel} */
  update(data) { this.data = data; this.draw(); }
  _xs() { return [...new Set(this.data.series.flatMap(s => s.points.map(p => p[0])))].sort((a, b) => a - b); }
  draw() {
    const width = this.host.clientWidth, data = this.data;
    if (!width || !data) return;
    const series = data.series.filter(s => s.points.length);
    this.empty.textContent = series.length ? '' : data.empty || 'No data yet.';
    this.svg.replaceChildren();
    this.svg.setAttribute('viewBox', `0 0 ${width} ${this.height}`);
    if (!series.length) { this.plot = null; return; }
    const format = data.format || (v => String(v));
    const peak = data.max ?? Math.max(1e-6, ...series.flatMap(s => s.points.map(p => p[1])));
    const marksY = ticks(peak).filter(v => !data.max || v <= data.max + 1e-9), top = data.max ?? marksY[marksY.length - 1];
    const left = 12 + Math.max(...marksY.map(v => format(v).length)) * 7.3, right = width - 30, base = this.height - 26, head = 10;
    const all = series.flatMap(s => s.points.map(p => p[0]));
    const x0 = data.xMin ?? Math.min(...all), x1 = Math.max(data.xMax ?? -Infinity, ...all, x0 + 1e-6);
    this.x = v => left + (v - x0) / (x1 - x0) * (right - left);
    this.y = v => base - clamp(v, 0, top) / top * (base - head);
    this.plot = {left, right, base, head, x0, x1};
    const grid = svg('g', {class: 'grid'}), axis = svg('g', {class: 'axis'});
    for (const v of marksY) {
      grid.append(svg('line', {x1: left, x2: right, y1: this.y(v), y2: this.y(v), class: v ? '' : 'base'}));
      const t = svg('text', {x: left - 8, y: this.y(v) + 4, 'text-anchor': 'end'}); t.textContent = format(v); axis.append(t);
    }
    const xTicks = data.xTicks || ticks(x1 - x0, Math.max(2, Math.floor(width / 130))).map(v => v + x0).filter(v => v <= x1 + 1e-6);
    for (const v of xTicks) { const t = svg('text', {x: this.x(v), y: this.height - 7, 'text-anchor': 'middle'}); t.textContent = (data.xFormat || String)(v); axis.append(t); }
    this.svg.append(grid, axis);
    for (const mark of data.marks || []) {
      if (mark.x < x0 || mark.x > x1) continue;
      this.svg.append(svg('path', {class: `mark ${mark.kind}`, d: `M${this.x(mark.x)} ${base + 1}v-7`}));
    }
    if (data.cursor !== null && data.cursor !== undefined) this.svg.append(svg('line', {class: 'cursor', x1: this.x(clamp(data.cursor, x0, x1)), x2: this.x(clamp(data.cursor, x0, x1)), y1: head, y2: base}));
    for (const s of series) {
      const stride = Math.max(1, Math.ceil(s.points.length / Math.max(200, width)));
      const points = s.points.filter((_, i) => i % stride === 0 || i === s.points.length - 1).map(p => [this.x(p[0]), this.y(p[1])]);
      if (!s.dots) {
        if (s.area && points.length > 1) this.svg.append(svg('path', {class: `area ${s.kind}`, d: path(points) + `L${points[points.length - 1][0]} ${base}L${points[0][0]} ${base}Z`}));
        this.svg.append(svg('path', {class: `line ${s.kind} ${s.dash ? 'dash' : ''}`, d: path(points)}));
      }
      if (this.markers || s.dots) for (const p of points) this.svg.append(svg('circle', {class: `dot ${s.kind}`, cx: p[0], cy: p[1], r: 4.5}));
      else { const p = points[points.length - 1]; this.svg.append(svg('circle', {class: `dot ${s.kind}`, cx: p[0], cy: p[1], r: 4.5})); }
    }
    /* Name the line ends when they are far enough apart to read. */
    const ends = series.filter(s => s.end).map(s => ({s, y: this.y(s.points[s.points.length - 1][1]), x: this.x(s.points[s.points.length - 1][0])}));
    if (ends.length < 2 || Math.abs(ends[0].y - ends[1].y) > 15) for (const e of ends) { const t = svg('text', {class: 'end', x: e.x + 9, y: e.y + 4}); t.textContent = e.s.end; this.svg.append(t); }
    this.cross = svg('g', {class: 'cross'}); this.svg.append(this.cross);
    this._cross();
  }
  _cross() {
    if (!this.cross || !this.plot) return;
    this.cross.replaceChildren();
    if (this.hover === null) return;
    const x = this.x(this.hover);
    this.cross.append(svg('line', {x1: x, x2: x, y1: this.plot.head, y2: this.plot.base}));
    for (const s of this.data.series) { const p = s.points.find(q => q[0] === this.hover); if (p) this.cross.append(svg('circle', {class: `dot ${s.kind}`, cx: x, cy: this.y(p[1]), r: 5.5})); }
  }
  _move(event) {
    if (!this.plot) return;
    const box = this.svg.getBoundingClientRect(), xs = this._xs(), at = event.clientX - box.left;
    let best = xs[0];
    for (const v of xs) if (Math.abs(this.x(v) - at) < Math.abs(this.x(best) - at)) best = v;
    this.hover = best;
    this._cross(); this._tip(event.clientX, event.clientY);
  }
  _tip(x, y) {
    const rows = [h('div', {class: 'tip-title', text: (this.data.tipTitle || this.data.xFormat || String)(this.hover)})];
    for (const s of this.data.series) { const p = s.points.find(q => q[0] === this.hover); if (p) rows.push(tipRow(s.kind, s.name, (this.data.tipFormat || this.data.format || String)(p[1]) + (p[2] ? ` · ${p[2]}` : ''))); }
    tip(rows, x, y);
  }
}

/* Two-series sparkline drawn into a fixed box. */
export function spark(node, a, b, max) {
  const w = 120, height = 34, top = max ?? Math.max(1e-6, ...a, ...b);
  const line = values => path(values.map((v, i) => [2 + i / Math.max(1, values.length - 1) * (w - 4), height - 3 - clamp(v, 0, top) / top * (height - 7)]));
  node.setAttribute('viewBox', `0 0 ${w} ${height}`); node.setAttribute('preserveAspectRatio', 'none');
  node.replaceChildren(...(a.length > 1 ? [svg('path', {class: 'line a', d: line(a)}), svg('path', {class: 'line b', d: line(b)})] : [svg('path', {class: 'line idle', d: `M2 ${height - 3}H${w - 2}`})]));
}

/* Column histogram with a hover read-out per bin. */
export function histogram(host, values, min, max, kind, format, bins = 12) {
  const counts = Array(bins).fill(0), width = Math.max(1e-9, max - min);
  for (const v of values) counts[Math.min(bins - 1, Math.floor((v - min) / width * bins))]++;
  const peak = Math.max(1, ...counts);
  host.replaceChildren(h('div', {class: `histogram ${kind}`, role: 'img', 'aria-label': `Distribution of ${values.length} runs from ${format(min)} to ${format(max)}`},
    counts.map((count, i) => {
      const from = min + width * i / bins, to = min + width * (i + 1) / bins;
      return h('span', {onpointermove: e => tip([h('div', {class: 'tip-title', text: `${format(from)} to ${format(to)}`}), tipRow(kind, count === 1 ? 'run' : 'runs', String(count))], e.clientX, e.clientY),
        onpointerleave: () => tip(null)}, h('i', {style: `height:${count ? Math.max(3, count / peak * 100) : 0}%`}));
    })),
    h('div', {class: 'histogram-axis'}, h('span', {text: format(min)}), h('span', {text: format(max)})));
}

/* Scatter of candidate configurations: two measures on shared 0-100 style axes. */
export class Scatter {
  constructor(host, {height = 300, xName, yName, onPick}) {
    Object.assign(this, {host, height, xName, yName, onPick, points: []});
    host.classList.add('chart-host'); host.style.height = height + 'px';
    this.svg = svg('svg', {class: 'chart', role: 'group', 'aria-label': `${yName} against ${xName}`});
    host.append(this.svg);
    new ResizeObserver(() => this.draw()).observe(host);
  }
  update(points) { this.points = points; this.draw(); }
  draw() {
    const width = this.host.clientWidth; this.svg.replaceChildren();
    if (!width || !this.points.length) return;
    this.svg.setAttribute('viewBox', `0 0 ${width} ${this.height}`);
    const range = k => { const v = this.points.map(p => p[k]), lo = Math.floor((Math.min(...v) - 2) / 5) * 5, hi = Math.ceil((Math.max(...v) + 2) / 5) * 5; return [Math.max(0, lo), Math.min(100, hi)]; };
    const [x0, x1] = range('x'), [y0, y1] = range('y'), left = 40, right = width - 14, base = this.height - 40, head = 12;
    const x = v => left + (v - x0) / (x1 - x0) * (right - left), y = v => base - (v - y0) / (y1 - y0) * (base - head);
    const grid = svg('g', {class: 'grid'}), axis = svg('g', {class: 'axis'});
    const text = (value, attributes) => { const t = svg('text', attributes); t.textContent = value; axis.append(t); };
    const stepOf = (lo, hi) => Math.max(5, Math.ceil((hi - lo) / 5 / 5) * 5);
    for (let v = y0; v <= y1; v += stepOf(y0, y1)) { grid.append(svg('line', {x1: left, x2: right, y1: y(v), y2: y(v)})); text(v, {x: left - 8, y: y(v) + 4, 'text-anchor': 'end'}); }
    for (let v = x0; v <= x1; v += stepOf(x0, x1)) { grid.append(svg('line', {x1: x(v), x2: x(v), y1: head, y2: base})); text(v, {x: x(v), y: base + 17, 'text-anchor': 'middle'}); }
    text(`${this.xName} →`, {x: right, y: this.height - 5, 'text-anchor': 'end'});
    text(`↑ ${this.yName}`, {x: left + 6, y: head + 8});
    this.svg.append(grid, axis);
    for (const p of [...this.points].sort((a, b) => (a.rank || 0) - (b.rank || 0))) {
      const cx = x(p.x), cy = y(p.y);
      const dot = svg('g', {class: `candidate ${p.kind}`, tabindex: 0, role: 'button', 'aria-label': `${p.name}: ${this.xName} ${p.x}, ${this.yName} ${p.y}`},
        svg('circle', {class: 'hit', cx, cy, r: 14}), svg('circle', {class: `dot ${p.kind}`, cx, cy, r: p.rank ? 7 : 5}));
      const show = (a, b) => tip([h('div', {class: 'tip-title', text: p.name}), tipRow(p.kind, this.xName, p.x.toFixed(1)), tipRow(p.kind, this.yName, p.y.toFixed(1)), ...(p.lines || []).map(l => h('div', {class: 'tip-line', text: l}))], a, b);
      dot.addEventListener('pointermove', e => show(e.clientX, e.clientY));
      dot.addEventListener('pointerleave', () => tip(null));
      dot.addEventListener('focus', () => { const box = dot.getBoundingClientRect(); show(box.right, box.top); });
      dot.addEventListener('blur', () => tip(null));
      if (this.onPick) { dot.addEventListener('click', () => this.onPick(p)); dot.addEventListener('keydown', e => { if (e.key === 'Enter') this.onPick(p); }); }
      this.svg.append(dot);
      if (p.label) { const t = svg('text', {class: 'end', x: cx + (cx > right - 90 ? -11 : 11), y: cy - 9, 'text-anchor': cx > right - 90 ? 'end' : 'start'}); t.textContent = p.label; this.svg.append(t); }
    }
  }
}
