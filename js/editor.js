// SVG node editor: pan/zoom, drag nodes, draw wires between ports.
import { GATES, layoutOf, Q, C, esc, nodeTitle } from './gates.js';

const NS = 'http://www.w3.org/2000/svg';
const SNAP = 8;
const snap = (v) => Math.round(v / SNAP) * SNAP;

function el(tag, attrs = {}, parent) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
}

const NORMAL = { left: [-1, 0], right: [1, 0], bottom: [0, 1], top: [0, -1] };

export function wirePath(a, b) {
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const k = Math.max(30, Math.min(160, dist * 0.45));
  const c1 = { x: a.x + a.n[0] * k, y: a.y + a.n[1] * k };
  const c2 = { x: b.x + b.n[0] * k, y: b.y + b.n[1] * k };
  return `M${a.x} ${a.y} C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${b.x} ${b.y}`;
}

export class Editor {
  constructor(svg, app) {
    this.svg = svg;
    this.app = app;
    this.view = { x: 0, y: 0, k: 1 };
    this.vp = svg.querySelector('#viewport');
    this.gridPat = svg.querySelector('#gridPat');
    this.gridPatLg = svg.querySelector('#gridPatLg');
    this.wiresG = el('g', { class: 'wires' }, this.vp);
    this.nodesG = el('g', { class: 'nodes' }, this.vp);
    this.tempG = el('g', { class: 'temp' }, this.vp);
    this.nodeEls = new Map();
    this.wireEls = new Map();
    this.drag = null;
    this.bind();
  }

  get circuit() { return this.app.circuit; }

  toWorld(cx, cy) {
    const r = this.svg.getBoundingClientRect();
    return { x: (cx - r.left - this.view.x) / this.view.k, y: (cy - r.top - this.view.y) / this.view.k };
  }

  applyView() {
    const { x, y, k } = this.view;
    const t = `translate(${x} ${y}) scale(${k})`;
    this.vp.setAttribute('transform', t);
    this.gridPat.setAttribute('patternTransform', t);
    this.gridPatLg.setAttribute('patternTransform', t);
    this.app.onZoom?.(k);
  }

  zoomAt(cx, cy, factor) {
    const r = this.svg.getBoundingClientRect();
    const px = cx - r.left, py = cy - r.top;
    const k = Math.min(3, Math.max(0.2, this.view.k * factor));
    const f = k / this.view.k;
    this.view.x = px - (px - this.view.x) * f;
    this.view.y = py - (py - this.view.y) * f;
    this.view.k = k;
    this.applyView();
  }

  fit() {
    const ns = this.circuit.nodes;
    const r = this.svg.getBoundingClientRect();
    if (!ns.length) { this.view = { x: r.width / 2, y: r.height / 2, k: 1 }; this.applyView(); return; }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of ns) {
      const L = layoutOf(n);
      x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y - 20);
      x1 = Math.max(x1, n.x + L.w); y1 = Math.max(y1, n.y + L.h + 20);
    }
    const pad = 60;
    const k = Math.min(1.4, Math.max(0.25, Math.min((r.width - pad * 2) / (x1 - x0), (r.height - pad * 2) / (y1 - y0))));
    this.view = { k, x: r.width / 2 - ((x0 + x1) / 2) * k, y: r.height / 2 - ((y0 + y1) / 2) * k };
    this.applyView();
  }

  centerWorld() {
    const r = this.svg.getBoundingClientRect();
    return this.toWorld(r.left + r.width / 2, r.top + r.height / 2);
  }

  portPos(n, dir, i) {
    const L = layoutOf(n);
    const p = (dir === 'in' ? L.ins : L.outs)[i];
    if (!p) return null;
    return { x: n.x + p.x, y: n.y + p.y, n: NORMAL[p.side], type: p.type };
  }

  // ---------------- rendering ----------------
  render() {
    this.nodesG.textContent = '';
    this.wiresG.textContent = '';
    this.nodeEls.clear();
    this.wireEls.clear();
    for (const w of this.circuit.wires) this.renderWire(w);
    for (const n of this.circuit.nodes) this.renderNode(n);
    this.refresh();
  }

  renderNode(n) {
    const d = GATES[n.type];
    const L = layoutOf(n);
    const g = el('g', { class: `node t-${n.type} cat-${d.cat}`, 'data-node': n.id, transform: `translate(${n.x} ${n.y})` }, this.nodesG);
    if (n.type === 'OUTPUT') g.style.setProperty('--led', `var(--led-${n.props.color || 'cyan'})`);
    g.innerHTML = `<rect class="sel-ring" x="-6" y="-6" width="${L.w + 12}" height="${L.h + 12}" rx="14"/>` + d.svg(n, L) +
      `<text class="nlabel" x="${L.w / 2}" y="-10">${esc(n.props.label || '')}</text>` +
      `<text class="nerr" x="${L.w / 2}" y="${L.h + 18}"></text>`;
    const ports = el('g', { class: 'ports' }, g);
    const addPort = (p, dir, i) => {
      const pg = el('g', { class: `port ${p.type === Q ? 'q' : 'c'} ${dir} side-${p.side}`, 'data-node': n.id, 'data-port': i, 'data-dir': dir, transform: `translate(${p.x} ${p.y})` }, ports);
      el('circle', { class: 'hit', r: 11 }, pg);
      if (p.type === Q) el('rect', { class: 'dot', x: -5, y: -5, width: 10, height: 10, rx: 2.5 }, pg);
      else el('circle', { class: 'dot', r: 4.5 }, pg);
      if (p.side === 'bottom' && p.label) el('text', { class: 'plabel mid', x: 0, y: -8 }, pg).textContent = p.label;
    };
    L.ins.forEach((p, i) => addPort(p, 'in', i));
    L.outs.forEach((p, i) => addPort(p, 'out', i));
    this.nodeEls.set(n.id, g);
    if (this.app.selection?.kind === 'node' && this.app.selection.id === n.id) g.classList.add('selected');
    return g;
  }

  renderWire(w) {
    const g = el('g', { class: 'wire', 'data-wire': w.id }, this.wiresG);
    el('path', { class: 'hit' }, g);
    el('path', { class: 'line outer' }, g);
    el('path', { class: 'line inner' }, g);
    el('path', { class: 'line flow' }, g);
    this.wireEls.set(w.id, g);
    this.updateWire(w);
    if (this.app.selection?.kind === 'wire' && this.app.selection.id === w.id) g.classList.add('selected');
  }

  updateWire(w) {
    const g = this.wireEls.get(w.id);
    const nm = this.app.nodeMap;
    const a = nm.get(w.from.node), b = nm.get(w.to.node);
    if (!g || !a || !b) return;
    const pa = this.portPos(a, 'out', w.from.port), pb = this.portPos(b, 'in', w.to.port);
    if (!pa || !pb) return;
    const d = wirePath(pa, pb);
    g.querySelectorAll('path').forEach((p) => p.setAttribute('d', d));
    g.classList.toggle('q', pa.type === Q);
    g.classList.toggle('c', pa.type !== Q);
  }

  refresh() {
    const sim = this.app.sim;
    for (const n of this.circuit.nodes) {
      const g = this.nodeEls.get(n.id);
      if (!g) continue;
      const d = GATES[n.type];
      const L = layoutOf(n);
      const o = sim.out(n.id);
      if (n.type === 'INPUT' || n.type === 'BUTTON' || n.type === 'CLOCK') g.classList.toggle('on', o[0] === 1);
      else if (d.eval && L.outs.length) g.classList.toggle('on', o[0] === 1);
      d.update?.(g, n, sim);
      const err = sim.errors.get(n.id);
      g.classList.toggle('err', !!err);
      g.querySelector('.nerr').textContent = err || '';
    }
    for (const w of this.circuit.wires) {
      const g = this.wireEls.get(w.id);
      if (!g) continue;
      const v = sim.out(w.from.node)[w.from.port];
      g.classList.toggle('on', !g.classList.contains('q') && v === 1);
    }
  }

  setSelected(sel) {
    this.svg.querySelectorAll('.selected').forEach((e) => e.classList.remove('selected'));
    if (!sel) return;
    const e = sel.kind === 'node' ? this.nodeEls.get(sel.id) : this.wireEls.get(sel.id);
    e?.classList.add('selected');
  }

  moveNodeEl(n) {
    this.nodeEls.get(n.id)?.setAttribute('transform', `translate(${n.x} ${n.y})`);
    for (const w of this.circuit.wires) if (w.from.node === n.id || w.to.node === n.id) this.updateWire(w);
  }

  // ---------------- interaction ----------------
  bind() {
    const svg = this.svg;
    svg.addEventListener('pointerdown', (e) => this.onDown(e));
    window.addEventListener('pointermove', (e) => this.onMove(e));
    window.addEventListener('pointerup', (e) => this.onUp(e));
    svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.shiftKey) { this.view.x -= e.deltaY || e.deltaX; this.applyView(); return; }
      const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      this.zoomAt(e.clientX, e.clientY, Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0015)));
    }, { passive: false });
    svg.addEventListener('dblclick', (e) => {
      if (e.target.closest('.node, .wire')) return;
      this.app.openQuickAdd?.(e.clientX, e.clientY);
    });
    svg.addEventListener('contextmenu', (e) => e.preventDefault());

    // Palette drag & drop
    svg.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
    svg.addEventListener('drop', (e) => {
      e.preventDefault();
      const type = e.dataTransfer.getData('text/x-gate');
      if (!type || !GATES[type]) return;
      const p = this.toWorld(e.clientX, e.clientY);
      const L = layoutOf({ type, props: {} });
      this.app.addNode(type, snap(p.x - L.w / 2), snap(p.y - L.h / 2));
    });
  }

  onDown(e) {
    if (e.button === 1 || (e.button === 0 && this.app.spaceHeld)) {
      this.drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: this.view.x, vy: this.view.y };
      this.svg.classList.add('panning');
      return;
    }
    if (e.button !== 0) return;
    const port = e.target.closest('.port');
    const node = e.target.closest('.node');
    const wire = e.target.closest('.wire');
    if (port) {
      e.stopPropagation();
      const n = this.app.nodeMap.get(port.dataset.node);
      const dir = port.dataset.dir, idx = +port.dataset.port;
      let anchor = { node: n.id, port: idx, dir };
      // Dragging from a connected input picks up the existing wire.
      if (dir === 'in') {
        const w = this.circuit.wires.find((w) => w.to.node === n.id && w.to.port === idx);
        if (w) {
          this.app.checkpoint();
          this.app.removeWire(w.id, false);
          anchor = { node: w.from.node, port: w.from.port, dir: 'out', picked: true };
        }
      }
      const an = this.app.nodeMap.get(anchor.node);
      const pp = this.portPos(an, anchor.dir, anchor.port);
      this.drag = { kind: 'wire', anchor, type: pp.type, start: pp };
      this.tempPath = el('path', { class: `temp-wire ${pp.type === Q ? 'q' : 'c'}` }, this.tempG);
      this.svg.classList.add('wiring', pp.type === Q ? 'wiring-q' : 'wiring-c', anchor.dir === 'out' ? 'want-in' : 'want-out');
      this.onMove(e);
      return;
    }
    if (node) {
      const n = this.app.nodeMap.get(node.dataset.node);
      this.app.select({ kind: 'node', id: n.id });
      const p = this.toWorld(e.clientX, e.clientY);
      this.drag = { kind: 'node', n, ox: p.x - n.x, oy: p.y - n.y, sx: e.clientX, sy: e.clientY, moved: false, snapshot: this.app.serialize() };
      if (n.type === 'BUTTON') { n.state.pressed = true; this.app.simulate(); }
      return;
    }
    if (wire) {
      this.app.select({ kind: 'wire', id: wire.dataset.wire });
      return;
    }
    this.app.select(null);
    this.drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: this.view.x, vy: this.view.y };
    this.svg.classList.add('panning');
  }

  onMove(e) {
    const d = this.drag;
    if (!d) return;
    if (d.kind === 'pan') {
      this.view.x = d.vx + e.clientX - d.sx;
      this.view.y = d.vy + e.clientY - d.sy;
      this.applyView();
    } else if (d.kind === 'node') {
      if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 4) return;
      d.moved = true;
      const p = this.toWorld(e.clientX, e.clientY);
      d.n.x = snap(p.x - d.ox);
      d.n.y = snap(p.y - d.oy);
      this.moveNodeEl(d.n);
    } else if (d.kind === 'wire') {
      const p = this.toWorld(e.clientX, e.clientY);
      const target = this.findTarget(e);
      let b;
      if (target) b = this.portPos(this.app.nodeMap.get(target.node), target.dir, target.port);
      else {
        const dx = p.x - d.start.x;
        b = { x: p.x, y: p.y, n: [dx >= 0 === (d.anchor.dir === 'out') ? -1 : 1, 0] };
      }
      this.svg.querySelectorAll('.port.hover').forEach((x) => x.classList.remove('hover'));
      if (target) this.svg.querySelector(`.port[data-node="${target.node}"][data-port="${target.port}"][data-dir="${target.dir}"]`)?.classList.add('hover');
      this.tempPath.setAttribute('d', d.anchor.dir === 'out' ? wirePath(d.start, b) : wirePath(b, d.start));
    }
  }

  findTarget(e, d = this.drag) {
    const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.port');
    if (!hit) return null;
    const t = { node: hit.dataset.node, port: +hit.dataset.port, dir: hit.dataset.dir };
    if (t.dir === d.anchor.dir) return null;
    const tp = this.portPos(this.app.nodeMap.get(t.node), t.dir, t.port);
    if (tp.type !== d.type) return null;
    return t;
  }

  onUp(e) {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    this.svg.classList.remove('panning');
    if (d.kind === 'node') {
      if (d.n.type === 'BUTTON') { d.n.state.pressed = false; this.app.simulate(); }
      if (d.moved) { this.app.checkpoint(d.snapshot); this.app.changed({ structure: false }); }
      else if (d.n.type === 'INPUT') {
        this.app.checkpoint();
        d.n.props.value = !d.n.props.value;
        this.app.changed({ structure: false });
      }
    } else if (d.kind === 'wire') {
      this.tempPath?.remove();
      this.svg.classList.remove('wiring', 'wiring-q', 'wiring-c', 'want-in', 'want-out');
      this.svg.querySelectorAll('.port.hover').forEach((x) => x.classList.remove('hover'));
      const t = this.findTarget(e, d);
      if (t) {
        const from = d.anchor.dir === 'out' ? d.anchor : t;
        const to = d.anchor.dir === 'out' ? t : d.anchor;
        this.app.connect({ node: from.node, port: from.port }, { node: to.node, port: to.port }, !d.anchor.picked);
      } else if (d.anchor.picked) {
        this.app.changed();
      }
    }
  }
}

export { nodeTitle, C };
