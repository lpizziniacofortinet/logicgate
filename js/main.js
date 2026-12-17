import { GATES, CATEGORIES, layoutOf, defaultProps, sanitizeProps, nodeTitle, esc, Q, C } from './gates.js';
import { Simulator, DEFAULT_SETTINGS, NOISE_PRESETS, sanitizeSettings } from './sim.js';
import { Editor } from './editor.js';
import { EXAMPLES } from './examples.js';
import { QState, MAX_QUBITS } from './quantum.js';
import { Engine, attachOrbit } from './gl/engine.js';
import { BlochView, CityView, AnalyzerView, Overlay } from './gl/views.js';

const $ = (s, r = document) => r.querySelector(s);
const STORE = 'logicgate-studio.v1';
const uid = (p) => p + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3);
const byPos = (a, b) => a.y - b.y || a.x - b.x;

// =====================================================================
// App state
// =====================================================================
const app = {
  circuit: { nodes: [], wires: [] },
  nodeMap: new Map(),
  sim: new Simulator(),
  selection: null,
  undoStack: [], redoStack: [],
  running: false, speed: 4,
  tab: 'bloch', viewMode: 'unitary',
  example: null,
  qVersion: 0,

  serialize() {
    return JSON.stringify({
      app: 'logicgate-studio', version: 1,
      nodes: this.circuit.nodes.map(({ id, type, x, y, props }) => ({ id, type, x, y, props })),
      wires: this.circuit.wires,
      settings: this.circuit.settings,
    });
  },

  load(data, { fit = true } = {}) {
    const d = typeof data === 'string' ? JSON.parse(data) : data;
    if (!d || !Array.isArray(d.nodes) || !Array.isArray(d.wires)) throw new Error('Not a circuit file');
    const nodes = d.nodes.filter((n) => GATES[n.type]).map((n) => ({ id: String(n.id), type: n.type, x: +n.x || 0, y: +n.y || 0, props: sanitizeProps(n.type, n.props), state: {} }));
    const ids = new Set(nodes.map((n) => n.id));
    const wires = d.wires.filter((w) => ids.has(w.from?.node) && ids.has(w.to?.node)).map((w) => ({ id: String(w.id), from: { node: w.from.node, port: +w.from.port }, to: { node: w.to.node, port: +w.to.port } }));
    this.circuit = { nodes, wires, settings: sanitizeSettings(d.settings) };
    this.sim.outs.clear();
    this.sim.reroll();
    this.sim.tick = 0;
    this.selection = null;
    this.changed();
    renderSimSettings();
    if (fit) requestAnimationFrame(() => editor.fit());
  },

  checkpoint(snap = this.serialize()) {
    this.undoStack.push(snap);
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
    updateUndoButtons();
  },

  undo() {
    if (!this.undoStack.length) return;
    this.redoStack.push(this.serialize());
    this.load(this.undoStack.pop(), { fit: false });
    updateUndoButtons();
  },

  redo() {
    if (!this.redoStack.length) return;
    this.undoStack.push(this.serialize());
    this.load(this.redoStack.pop(), { fit: false });
    updateUndoButtons();
  },

  /** Call after any change to the circuit. */
  changed({ structure = true, inspector = true } = {}) {
    this.nodeMap = new Map(this.circuit.nodes.map((n) => [n.id, n]));
    if (this.selection && !(this.selection.kind === 'node' ? this.nodeMap.has(this.selection.id) : this.circuit.wires.some((w) => w.id === this.selection.id))) this.selection = null;
    this.sim.setCircuit(this.circuit);
    this.sim.update();
    this.qVersion++;
    if (structure) editor.render(); else editor.refresh();
    if (inspector) renderInspector(); else refreshInspectorLive();
    $('#emptyHint').style.display = this.circuit.nodes.length ? 'none' : '';
    updateHud();
    refreshHtmlPanel();
    persist();
  },

  simulate() {
    this.sim.update();
    this.afterSim();
  },

  afterSim() {
    this.qVersion++;
    editor.refresh();
    refreshInspectorLive();
    updateHud();
    if (this.tab === 'truth') refreshHtmlPanel();
  },

  addNode(type, x, y, props = {}) {
    this.checkpoint();
    const n = { id: uid('n'), type, x, y, props: { ...defaultProps(type), ...props }, state: {} };
    if (type === 'INPUT' && !props.label) {
      const used = new Set(this.circuit.nodes.filter((m) => m.type === 'INPUT').map((m) => m.props.label));
      n.props.label = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').find((c) => !used.has(c)) || '';
    }
    if (type === 'OUTPUT' && !props.label) n.props.label = 'Y' + this.circuit.nodes.filter((m) => m.type === 'OUTPUT').length;
    this.circuit.nodes.push(n);
    this.selection = { kind: 'node', id: n.id };
    this.changed();
    return n;
  },

  removeNode(id) {
    this.checkpoint();
    this.circuit.nodes = this.circuit.nodes.filter((n) => n.id !== id);
    this.circuit.wires = this.circuit.wires.filter((w) => w.from.node !== id && w.to.node !== id);
    this.changed();
  },

  removeWire(id, cp = true) {
    if (cp) this.checkpoint();
    this.circuit.wires = this.circuit.wires.filter((w) => w.id !== id);
    if (cp) this.changed();
  },

  connect(from, to, cp = true) {
    const a = this.nodeMap.get(from.node), b = this.nodeMap.get(to.node);
    const pa = layoutOf(a).outs[from.port], pb = layoutOf(b).ins[to.port];
    if (!pa || !pb || pa.type !== pb.type) return;
    if (pa.type === Q && a.id === b.id) { toast('A qubit cannot loop back into the same gate.', 'err'); this.changed(); return; }
    if (cp) this.checkpoint();
    let wires = this.circuit.wires.filter((w) => !(w.to.node === to.node && w.to.port === to.port));
    if (pa.type === Q) {
      const before = wires.length;
      wires = wires.filter((w) => !(w.from.node === from.node && w.from.port === from.port));
      if (wires.length < before) toast('<b>No-cloning theorem:</b> a qubit can only go one way, so the old wire was replaced.', 'q');
    }
    wires.push({ id: uid('w'), from: { ...from }, to: { ...to } });
    this.circuit.wires = wires;
    this.changed();
  },

  select(sel) {
    this.selection = sel;
    editor.setSelected(sel);
    renderInspector();
  },

  deleteSelection() {
    const s = this.selection;
    if (!s) return;
    if (s.kind === 'node') this.removeNode(s.id); else this.removeWire(s.id);
    this.selection = null;
    renderInspector();
  },

  duplicateSelection() {
    const s = this.selection;
    if (s?.kind !== 'node') return;
    const n = this.nodeMap.get(s.id);
    const props = structuredClone(n.props);
    if (n.type === 'INPUT' || n.type === 'OUTPUT') delete props.label;
    this.addNode(n.type, n.x + 32, n.y + 32, props);
  },

  setRunning(on) {
    this.running = on;
    const b = $('#btnRun');
    b.classList.toggle('active', on);
    b.querySelector('use').setAttribute('href', on ? '#i-pause' : '#i-play');
    b.querySelector('span').textContent = on ? 'Pause' : 'Run';
    updateHud();
  },

  step() {
    this.sim.tick++;
    this.simulate();
  },

  shot() {
    this.sim.reroll();
    this.simulate();
    const meas = this.circuit.nodes.filter((n) => n.type === 'MEASURE');
    if (!meas.length) toast('Add a <b>Measure</b> node to sample outcomes.', 'q');
  },

  runShots() {
    const r = this.sim.shots(1024);
    this.lastShots = r;
    if (!r) toast('Add at least one <b>Measure</b> node to collect shots.', 'q');
    setTab('shots');
    editor.refresh();
  },

  loadExample(ex) {
    this.checkpoint();
    this.load({ ...ex.build(), settings: ex.settings || {} });
    this.example = ex;
    this.lastShots = null;
    analyzer.clear();
    if (ex.view) this.viewMode = ex.view;
    setTab(ex.tab || 'bloch');
    this.setRunning(!!ex.run);
    if (ex.tab === 'shots') this.runShots();
    renderInspector();
    toast(`<b>${esc(ex.name)}</b> — ${esc(ex.desc)}`, ex.cat === 'Classical' ? '' : 'q', 7000);
  },

  onZoom(k) { $('#hudZoom').textContent = Math.round(k * 100) + '%'; },
  openQuickAdd: (x, y) => openQuickAdd(x, y),
};

const editor = new Editor($('#canvas'), app);

// =====================================================================
// Persistence
// =====================================================================
let persistT = 0;
function persist() {
  clearTimeout(persistT);
  persistT = setTimeout(() => { try { localStorage.setItem(STORE, app.serialize()); } catch { /* storage full or disabled */ } }, 300);
}

function download() {
  const blob = new Blob([JSON.stringify(JSON.parse(app.serialize()), null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'circuit.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast('Circuit saved as <b>circuit.json</b>');
}

// =====================================================================
// Toasts
// =====================================================================
function toast(html, kind = '', ms = 3800) {
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.innerHTML = html;
  $('#toasts').appendChild(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, ms);
}

// =====================================================================
// Palette
// =====================================================================
function miniSvg(type, cls = '') {
  const d = GATES[type];
  const n = { id: 'mini', type, x: 0, y: 0, props: defaultProps(type), state: {} };
  const L = layoutOf(n);
  let ports = '';
  for (const p of [...L.ins, ...L.outs]) ports += p.type === Q
    ? `<rect class="pdot q" x="${p.x - 3.5}" y="${p.y - 3.5}" width="7" height="7" rx="1.5" transform="rotate(45 ${p.x} ${p.y})" fill="#0b0e17" stroke="#a78bfa" stroke-width="1.6"/>`
    : `<circle cx="${p.x}" cy="${p.y}" r="3.5" fill="#0b0e17" stroke="#2bb6cc" stroke-width="1.6"/>`;
  const style = type === 'OUTPUT' ? ' style="--led:var(--led-cyan)"' : '';
  return `<svg class="${cls}" viewBox="-6 -6 ${L.w + 12} ${L.h + 12}" preserveAspectRatio="xMidYMid meet"><g class="node t-${type} cat-${d.cat}"${style}>${d.svg(n, L)}${ports}</g></svg>`;
}

function renderPalette(filter = '') {
  const f = filter.trim().toLowerCase();
  let html = '';
  for (const cat of CATEGORIES) {
    const items = Object.values(GATES).filter((g) => g.cat === cat.id && (!f || `${g.label} ${g.type} ${g.desc}`.toLowerCase().includes(f)));
    if (!items.length) continue;
    html += `<div class="pal-cat">${cat.label}</div><div class="pal-grid">`;
    for (const g of items) {
      const q = g.cat === 'quantum' || g.cat === 'qio';
      html += `<div class="pal-item ${q ? 'q' : ''}" draggable="true" data-type="${g.type}" title="${esc(g.desc)}">${miniSvg(g.type)}<span>${esc(g.label)}</span></div>`;
    }
    html += '</div>';
  }
  $('#paletteList').innerHTML = html || '<div class="pal-cat">No matches</div>';
}

let addCount = 0;
function addAtCenter(type) {
  const c = editor.centerWorld();
  const L = layoutOf({ type, props: defaultProps(type) });
  const off = (addCount++ % 6) * 24;
  app.addNode(type, Math.round((c.x - L.w / 2 + off) / 8) * 8, Math.round((c.y - L.h / 2 + off) / 8) * 8);
}

$('#paletteList').addEventListener('dragstart', (e) => {
  const it = e.target.closest('.pal-item');
  if (!it) return;
  e.dataTransfer.setData('text/x-gate', it.dataset.type);
  e.dataTransfer.effectAllowed = 'copy';
});
$('#paletteList').addEventListener('click', (e) => {
  const it = e.target.closest('.pal-item');
  if (it) addAtCenter(it.dataset.type);
});
$('#paletteSearch').addEventListener('input', (e) => renderPalette(e.target.value));

// Quick add (double-click canvas)
let qaPos = null, qaIdx = 0;
function openQuickAdd(x, y) {
  const qa = $('#quickAdd');
  qaPos = editor.toWorld(x, y);
  qa.style.left = Math.min(x, innerWidth - 260) + 'px';
  qa.style.top = Math.min(y, innerHeight - 320) + 'px';
  qa.hidden = false;
  const inp = $('input', qa);
  inp.value = '';
  renderQuickAdd('');
  inp.focus();
}
function quickAddItems(f) {
  f = f.trim().toLowerCase();
  return Object.values(GATES).filter((g) => !f || `${g.label} ${g.type}`.toLowerCase().includes(f));
}
function renderQuickAdd(f) {
  const items = quickAddItems(f);
  qaIdx = Math.min(qaIdx, Math.max(0, items.length - 1));
  $('#quickAdd .qa-list').innerHTML = items.map((g, i) => `<div class="qa-item ${i === qaIdx ? 'active' : ''}" data-type="${g.type}"><span>${esc(g.label)}</span><small>${CATEGORIES.find((c) => c.id === g.cat).label}</small></div>`).join('');
}
function closeQuickAdd() { $('#quickAdd').hidden = true; }
function quickAddPick(type) {
  closeQuickAdd();
  const L = layoutOf({ type, props: defaultProps(type) });
  app.addNode(type, Math.round((qaPos.x - L.w / 2) / 8) * 8, Math.round((qaPos.y - L.h / 2) / 8) * 8);
}
$('#quickAdd input').addEventListener('input', (e) => { qaIdx = 0; renderQuickAdd(e.target.value); });
$('#quickAdd input').addEventListener('keydown', (e) => {
  const items = quickAddItems(e.target.value);
  if (e.key === 'ArrowDown') { qaIdx = Math.min(items.length - 1, qaIdx + 1); renderQuickAdd(e.target.value); e.preventDefault(); }
  else if (e.key === 'ArrowUp') { qaIdx = Math.max(0, qaIdx - 1); renderQuickAdd(e.target.value); e.preventDefault(); }
  else if (e.key === 'Enter' && items[qaIdx]) quickAddPick(items[qaIdx].type);
  else if (e.key === 'Escape') closeQuickAdd();
});
$('#quickAdd .qa-list').addEventListener('pointerdown', (e) => {
  const it = e.target.closest('.qa-item');
  if (it) { e.preventDefault(); quickAddPick(it.dataset.type); }
});
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#quickAdd')) closeQuickAdd(); }, true);

// =====================================================================
// Inspector
// =====================================================================
function fmtC(re, im) {
  const r = (v) => {
    if (Math.abs(v) < 1e-9) return '0';
    const a = Math.abs(v);
    const s = v < 0 ? '−' : '';
    if (Math.abs(a - 1) < 1e-9) return s + '1';
    if (Math.abs(a - Math.SQRT1_2) < 1e-9) return s + '1/√2';
    if (Math.abs(a - 0.5) < 1e-9) return s + '½';
    return s + a.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  };
  if (Math.abs(im) < 1e-9) return r(re);
  const ims = Math.abs(Math.abs(im) - 1) < 1e-9 ? (im < 0 ? '−i' : 'i') : r(im) + 'i';
  if (Math.abs(re) < 1e-9) return ims;
  return `${r(re)}${im < 0 ? '' : '+'}${ims}`;
}

function gateMatrix(n) {
  const d = GATES[n.type];
  if (!d.q || d.nq > 2 || d.nonUnitary) return null;
  const k = d.nq, N = 1 << k, cols = [];
  for (let j = 0; j < N; j++) {
    const st = new QState(k);
    st.re[0] = 0; st.re[j] = 1;
    d.q.apply(st, [...Array(k).keys()], n);
    cols.push(st);
  }
  let html = `<div class="matrix" style="grid-template-columns:repeat(${N},auto)">`;
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) html += `<span>${fmtC(cols[c].re[r], cols[c].im[r])}</span>`;
  return html + '</div>';
}

function propField(n, p) {
  const v = n.props[p.key] ?? p.default ?? '';
  const id = `f-${p.key}`;
  if (p.type === 'text') return `<div class="field"><label for="${id}">${p.label}</label><input type="text" id="${id}" data-key="${p.key}" value="${esc(v)}" placeholder="${esc(GATES[n.type].label)}"></div>`;
  if (p.type === 'number') return `<div class="field"><label for="${id}">${p.label}</label><input type="number" id="${id}" data-key="${p.key}" min="${p.min}" max="${p.max}" value="${esc(v)}"></div>`;
  if (p.type === 'range') return `<div class="field"><label for="${id}">${p.label}</label><div class="range-row"><input type="range" id="${id}" data-key="${p.key}" min="${p.min}" max="${p.max}" step="${p.step}" value="${esc(v)}"><output>${esc(v)}°</output></div>
    <div class="chips" style="margin-top:8px">${[-180, -90, -45, 45, 90, 180].map((a) => `<button class="chip" data-angle="${a}" data-key="${p.key}">${a > 0 ? '' : '−'}${['', 'π/4', 'π/2', '', 'π'][Math.abs(a) / 45] || 'π'}</button>`).join('')}</div></div>`;
  if (p.type === 'bool') return `<div class="field"><div class="toggle-row"><label>${p.label}</label><button class="toggle ${v ? 'on' : ''}" data-key="${p.key}" aria-pressed="${!!v}"></button></div>${p.hint ? `<div class="hint">${p.hint}</div>` : ''}</div>`;
  if (p.type === 'select') {
    const sw = p.key === 'color';
    return `<div class="field"><label>${p.label}</label><div class="chips">${p.options.map((o) => `<button class="chip ${sw ? 'swatch' : ''} ${o === v ? 'active' : ''}" data-key="${p.key}" data-val="${o}" title="${o}">${sw ? `<i style="background:var(--led-${o})"></i>` : p.key === 'init' ? `|${o}⟩` : o}</button>`).join('')}</div>${p.hint ? `<div class="hint">${p.hint}</div>` : ''}</div>`;
  }
  return '';
}

function renderInspector() {
  const el = $('#inspector');
  const s = app.selection;
  if (s?.kind === 'node' && app.nodeMap.has(s.id)) {
    const n = app.nodeMap.get(s.id), d = GATES[n.type];
    const catLabel = CATEGORIES.find((c) => c.id === d.cat)?.label;
    let html = `<div class="insp-head"><div class="insp-icon">${miniSvg(n.type)}</div><div><div class="insp-kind">${catLabel}</div><div class="insp-title">${esc(d.label)}</div></div></div>
      <p class="insp-desc">${esc(d.desc)}</p>`;
    if (d.props?.length) html += `<div class="section-title">Properties</div>` + d.props.map((p) => propField(n, p)).join('');
    html += `<div id="liveInfo"></div>`;
    const mat = gateMatrix(n);
    if (mat) html += `<div class="section-title">Unitary matrix${d.nq === 2 ? ' <span style="text-transform:none;letter-spacing:0">(basis |q₁q₀⟩, q₀ = top rail)</span>' : ''}</div>${mat}`;
    html += `<div class="actions"><button class="btn sm" id="iDup"><svg class="i"><use href="#i-copy"/></svg>Duplicate</button><button class="btn sm danger" id="iDel"><svg class="i"><use href="#i-trash"/></svg>Delete</button></div>`;
    el.innerHTML = html;
    bindInspector(n);
    refreshInspectorLive();
    return;
  }
  if (s?.kind === 'wire') {
    const w = app.circuit.wires.find((x) => x.id === s.id);
    if (w) {
      const a = app.nodeMap.get(w.from.node), b = app.nodeMap.get(w.to.node);
      const q = layoutOf(a).outs[w.from.port].type === Q;
      el.innerHTML = `<div class="insp-kind">${q ? 'Quantum wire' : 'Classical wire'}</div><div class="insp-title">${esc(nodeTitle(a))} → ${esc(nodeTitle(b))}</div>
        <p class="insp-desc">${q ? 'Carries a qubit. Qubits cannot be copied, so a quantum output can only feed one input.' : 'Carries a single bit. A classical output can fan out to many inputs.'}</p>
        <div id="liveInfo"></div>
        <div class="actions"><button class="btn sm danger" id="iDel"><svg class="i"><use href="#i-trash"/></svg>Delete wire</button></div>`;
      $('#iDel').onclick = () => app.deleteSelection();
      refreshInspectorLive();
      return;
    }
  }
  // overview
  const ns = app.circuit.nodes;
  const nq = ns.filter((n) => n.type === 'QUBIT').length;
  const nQg = ns.filter((n) => GATES[n.type].cat === 'quantum').length;
  const nCg = ns.filter((n) => ['logic', 'seq'].includes(GATES[n.type].cat)).length;
  let html = `<div class="insp-kind">Circuit</div><div class="insp-title" style="margin-bottom:12px">Overview</div>
    <div class="stats">
      <div class="stat c"><b>${nCg}</b><span>logic gates</span></div>
      <div class="stat q"><b>${nQg}</b><span>quantum gates</span></div>
      <div class="stat q"><b>${nq}</b><span>qubits (max ${MAX_QUBITS}) · ${nq ? (2 ** nq).toLocaleString() : 0} amplitudes</span></div>
      <div class="stat"><b>${app.circuit.wires.length}</b><span>wires</span></div>
    </div>`;
  if (app.example) html += `<div class="card"><h4><span class="tag ${app.example.cat}">${app.example.cat}</span>${esc(app.example.name)}</h4>${esc(app.example.desc)}</div>`;
  html += `<div class="section-title">How it works</div>
    <div class="keys" style="grid-template-columns:1fr">
      <span>• Drag from a port to a matching port to wire it. <span class="c-acc">●</span> bits, <span class="q-acc">◆</span> qubits.</span>
      <span>• <b>Measure</b> turns a qubit into a bit; enable <b>c-if</b> on a quantum gate to drive it from a bit.</span>
      <span>• Click a switch to flip it. Drag from a connected input to re-route its wire.</span>
    </div>
    <div class="section-title">Shortcuts</div>
    <div class="keys">
      <kbd>Space</kbd><span>run / pause clock</span>
      <kbd>.</kbd><span>single tick</span>
      <kbd>Q</kbd><span>new measurement shot</span>
      <kbd>Del</kbd><span>delete selection</span>
      <kbd>Ctrl D</kbd><span>duplicate</span>
      <kbd>Ctrl Z / ⇧Z</kbd><span>undo / redo</span>
      <kbd>F</kbd><span>fit circuit to view</span>
      <kbd>Dbl-click</kbd><span>quick add</span>
      <kbd>Wheel</kbd><span>zoom · drag background to pan</span>
    </div>`;
  el.innerHTML = html;
}

function bindInspector(n) {
  const el = $('#inspector');
  let cpDone = false;
  const cp = () => { if (!cpDone) { app.checkpoint(); cpDone = true; } };
  const set = (key, val, structure = true) => {
    cp();
    n.props[key] = val;
    app.changed({ structure, inspector: false });
  };
  el.querySelectorAll('input[type=text]').forEach((inp) => {
    inp.addEventListener('input', () => set(inp.dataset.key, inp.value));
    inp.addEventListener('change', () => { cpDone = false; });
  });
  el.querySelectorAll('input[type=number]').forEach((inp) => inp.addEventListener('change', () => {
    const p = GATES[n.type].props.find((x) => x.key === inp.dataset.key);
    const v = Math.max(p.min, Math.min(p.max, Math.round(+inp.value || p.default)));
    inp.value = v;
    // drop wires to inputs that no longer exist
    set(inp.dataset.key, v);
    const L = layoutOf(n);
    const before = app.circuit.wires.length;
    app.circuit.wires = app.circuit.wires.filter((w) => !(w.to.node === n.id && w.to.port >= L.ins.length));
    if (app.circuit.wires.length !== before) app.changed({ inspector: false });
    cpDone = false;
  }));
  el.querySelectorAll('input[type=range]').forEach((inp) => {
    inp.addEventListener('input', () => { inp.nextElementSibling.textContent = inp.value + '°'; set(inp.dataset.key, +inp.value); });
    inp.addEventListener('change', () => { cpDone = false; renderInspector(); });
  });
  el.querySelectorAll('[data-angle]').forEach((b) => b.addEventListener('click', () => { set(b.dataset.key, +b.dataset.angle); cpDone = false; renderInspector(); }));
  el.querySelectorAll('.toggle').forEach((b) => b.addEventListener('click', () => {
    const v = !n.props[b.dataset.key];
    set(b.dataset.key, v);
    if (b.dataset.key === 'cond' && !v) {
      const L = layoutOf(n);
      app.circuit.wires = app.circuit.wires.filter((w) => !(w.to.node === n.id && w.to.port >= L.ins.length));
      app.changed({ inspector: false });
    }
    cpDone = false;
    renderInspector();
  }));
  el.querySelectorAll('.chip[data-val]').forEach((b) => b.addEventListener('click', () => { set(b.dataset.key, b.dataset.val); cpDone = false; renderInspector(); }));
  $('#iDup').onclick = () => app.duplicateSelection();
  $('#iDel').onclick = () => app.deleteSelection();
}

function refreshInspectorLive() {
  const box = $('#liveInfo');
  const s = app.selection;
  if (!box || !s) return;
  const sim = app.sim;
  let html = '';
  if (s.kind === 'wire') {
    const w = app.circuit.wires.find((x) => x.id === s.id);
    if (w && layoutOf(app.nodeMap.get(w.from.node)).outs[w.from.port].type === C) html = `<div class="kv"><span>Value</span><span>${sim.out(w.from.node)[w.from.port] | 0}</span></div>`;
  } else {
    const n = app.nodeMap.get(s.id);
    if (!n) return;
    const L = layoutOf(n);
    if (n.type === 'OUTPUT') html = `<div class="section-title">Boolean expression</div><div class="expr">${esc(nodeTitle(n))} = ${esc(sim.expression(n.id, 0))}</div>`;
    else if (GATES[n.type].eval && L.outs.length && L.ins.length) {
      html = `<div class="section-title">Output expression</div><div class="expr">${esc(exprOfNode(n))}</div>`;
    }
    if (n.type === 'MEASURE') {
      const m = sim.measures.get(n.id);
      html += m ? `<div class="section-title">Measurement</div><div class="kv"><span>Qubit · basis</span><span>q${m.qubit} · ${esc(m.basis)}</span><span>P(outcome 1)</span><span>${(m.p1 * 100).toFixed(2)}%</span><span>This shot</span><span>${m.outcome}${m.flipped ? ' (readout error!)' : ''}</span></div>`
        : `<div class="section-title">Measurement</div><div class="insp-desc">Connect a qubit to measure it.</div>`;
    }
    if (n.type === 'QUBIT' && sim.q) {
      const i = sim.qIndex.get(n.id);
      const v = quantumData();
      if (i !== undefined && v) {
        const [x, y, z] = v.vectors[i];
        html += `<div class="section-title">Final Bloch vector of q${i}${v.mixed ? ' (noise-averaged)' : ''}</div><div class="kv"><span>x</span><span>${x.toFixed(3)}</span><span>y</span><span>${y.toFixed(3)}</span><span>z</span><span>${z.toFixed(3)}</span><span>purity |r|</span><span>${Math.hypot(x, y, z).toFixed(3)}</span></div>`;
      }
    }
    if (sim.errors.get(n.id)) html += `<div class="card" style="border-color:rgba(251,113,133,.4)">⚠ ${esc(sim.errors.get(n.id))}</div>`;
  }
  box.innerHTML = html;
}

function exprOfNode(n) {
  // Expression of output 0 of a gate: build it by pretending an LED were attached.
  const sim = app.sim;
  const fake = '__probe';
  sim.inWire.set(fake + ':0', { node: n.id, port: 0 });
  const e = sim.expression(fake, 0);
  sim.inWire.delete(fake + ':0');
  return e;
}

// =====================================================================
// Examples menu
// =====================================================================
function renderExamples() {
  let html = '';
  for (const cat of ['Hybrid', 'Classical', 'Quantum']) {
    html += `<div class="menu-group">${cat}</div>`;
    for (const ex of EXAMPLES.filter((e) => e.cat === cat))
      html += `<button class="menu-item" data-ex="${ex.id}"><b>${esc(ex.name)} <span class="tag ${ex.cat}">${ex.cat}</span></b><span>${esc(ex.desc)}</span></button>`;
  }
  $('#examplesList').innerHTML = html;
}
$('#btnExamples').addEventListener('click', (e) => { e.stopPropagation(); $('#examplesMenu').classList.toggle('open'); });
$('#ehExamples').addEventListener('click', (e) => { e.stopPropagation(); $('#examplesMenu').classList.add('open'); });
$('#examplesList').addEventListener('click', (e) => {
  const b = e.target.closest('[data-ex]');
  if (!b) return;
  $('#examplesMenu').classList.remove('open');
  app.loadExample(EXAMPLES.find((x) => x.id === b.dataset.ex));
});
document.addEventListener('click', (e) => { if (!e.target.closest('#examplesMenu')) $('#examplesMenu').classList.remove('open'); });

// =====================================================================
// Simulation settings popover (timing + noise), stored with the circuit
// =====================================================================
const NOISE_FIELDS = [
  { key: 'p1', label: 'Depolarizing error, 1-qubit gates', max: 10, hint: 'After each 1-qubit gate, a random X, Y or Z error with this probability.' },
  { key: 'p2', label: 'Depolarizing error, multi-qubit gates', max: 20, hint: 'Same, per qubit, after CNOT, CZ, Toffoli… (typically ~10× worse on real hardware).' },
  { key: 'damp', label: 'Amplitude damping γ (T1 decay)', max: 20, hint: 'Per gate, |1⟩ relaxes towards |0⟩ with probability γ.' },
  { key: 'readout', label: 'Readout error', max: 20, hint: 'Each measured bit is reported flipped with this probability.' },
];

function renderSimSettings() {
  const S = app.circuit.settings || DEFAULT_SETTINGS;
  const pop = $('#simPop');
  pop.innerHTML = `<div class="menu-group">Classical timing</div>
    <div class="pop-row"><div class="seg-ctl wide"><button data-timing="ideal" class="${S.timing !== 'delay' ? 'active' : ''}">Ideal (zero delay)</button><button data-timing="delay" class="${S.timing === 'delay' ? 'active' : ''}">Gate delay</button></div>
    <div class="hint">${S.timing === 'delay' ? 'Every gate takes one tick (the speed slider sets ticks per second). Glitches, hazards and ripple delays become visible in the Logic analyzer. Clocks count in the same ticks, so give them a half period longer than the slowest path.' : 'Gates switch instantly and the circuit settles before anything is shown.'}</div></div>
    <div class="menu-group">Quantum noise <span class="muted">(quantum-trajectory simulation)</span></div>
    <div class="pop-row chips">${Object.keys(NOISE_PRESETS).map((k) => `<button class="chip" data-preset="${k}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div>
    ${NOISE_FIELDS.map((f) => `<div class="pop-row"><label>${f.label}</label><div class="range-row"><input type="range" min="0" max="${f.max * 10}" step="1" value="${Math.round((S[f.key] || 0) * 1000)}" data-noise="${f.key}"><output>${((S[f.key] || 0) * 100).toFixed(1)}%</output></div><div class="hint">${f.hint}</div></div>`).join('')}
    <div class="pop-row hint">With noise on, the Bloch / State city “Before collapse” views average many noisy runs, so you see the mixed state: arrows shrink as qubits decohere.</div>`;
  pop.querySelectorAll('[data-timing]').forEach((b) => b.onclick = () => { app.circuit.settings.timing = b.dataset.timing; app.changed({ structure: false }); renderSimSettings(); });
  pop.querySelectorAll('[data-preset]').forEach((b) => b.onclick = () => { Object.assign(app.circuit.settings, NOISE_PRESETS[b.dataset.preset]); app.lastShots = null; app.changed({ structure: false }); renderSimSettings(); });
  pop.querySelectorAll('[data-noise]').forEach((inp) => inp.oninput = () => {
    app.circuit.settings[inp.dataset.noise] = +inp.value / 1000;
    inp.nextElementSibling.textContent = (+inp.value / 10).toFixed(1) + '%';
    app.lastShots = null;
    app.changed({ structure: false });
  });
}
$('#btnSim').addEventListener('click', (e) => { e.stopPropagation(); $('#simMenu').classList.toggle('open'); });
document.addEventListener('click', (e) => { if (!e.target.closest('#simMenu')) $('#simMenu').classList.remove('open'); });

// =====================================================================
// Toolbar
// =====================================================================
function updateUndoButtons() {
  $('#btnUndo').disabled = !app.undoStack.length;
  $('#btnRedo').disabled = !app.redoStack.length;
}
function updateHud() {
  const st = $('#hudStatus');
  st.textContent = app.running ? `running · ${app.speed} Hz` : 'paused';
  st.classList.toggle('live', app.running);
  $('#hudTick').textContent = `t = ${app.sim.tick}`;
  $('#hudWarn').hidden = !app.sim.unstable;
  const S = app.sim.settings;
  $('#hudTiming').hidden = S.timing !== 'delay';
  const settling = !app.sim.settled && !app.running;
  $('#hudTiming').textContent = settling ? 'gate delay · settling…' : 'gate delay';
  $('#hudTiming').classList.toggle('live', settling);
  $('#hudNoise').hidden = !app.sim.noisy;
  $('#simBadge').hidden = !app.sim.noisy && S.timing !== 'delay';
  $('#simBadge').textContent = [S.timing === 'delay' ? 'delay' : '', app.sim.noisy ? 'noise' : ''].filter(Boolean).join(' · ');
}
$('#btnUndo').onclick = () => app.undo();
$('#btnRedo').onclick = () => app.redo();
$('#btnFit').onclick = () => editor.fit();
$('#btnRun').onclick = () => app.setRunning(!app.running);
$('#btnStep').onclick = () => app.step();
$('#btnShot').onclick = () => app.shot();
$('#btnShots').onclick = () => app.runShots();
$('#btnSave').onclick = download;
$('#btnOpen').onclick = () => $('#fileInput').click();
$('#fileInput').onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try { app.checkpoint(); app.load(await f.text()); app.example = null; renderInspector(); toast(`Opened <b>${esc(f.name)}</b>`); }
  catch (err) { toast('Could not open file: ' + esc(err.message), 'err'); }
  e.target.value = '';
};
$('#btnClear').onclick = () => {
  if (!app.circuit.nodes.length) return;
  app.checkpoint();
  app.circuit = { nodes: [], wires: [], settings: app.circuit.settings };
  app.example = null;
  app.lastShots = null;
  app.changed();
  toast('Canvas cleared — press <kbd>Ctrl Z</kbd> to undo.');
};
$('#speed').oninput = (e) => { app.speed = +e.target.value; $('#speedVal').textContent = app.speed + ' Hz'; updateHud(); };

window.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select')) return;
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? app.redo() : app.undo(); }
  else if (mod && k === 'y') { e.preventDefault(); app.redo(); }
  else if (mod && k === 'd') { e.preventDefault(); app.duplicateSelection(); }
  else if (mod && k === 's') { e.preventDefault(); download(); }
  else if (mod) return;
  else if (k === 'delete' || k === 'backspace') { e.preventDefault(); app.deleteSelection(); }
  else if (k === ' ') { e.preventDefault(); app.setRunning(!app.running); }
  else if (k === '.') app.step();
  else if (k === 'q') app.shot();
  else if (k === 'f') editor.fit();
  else if (k === 'escape') { app.select(null); $('#examplesMenu').classList.remove('open'); }
});

// =====================================================================
// Dock: tabs + WebGL
// =====================================================================
const dock = $('#dock');
let engine = null, glError = null;
try { engine = new Engine($('#gl')); } catch (err) { glError = err.message; }
const overlay = new Overlay($('#glOverlay'));
const bloch = new BlochView(), city = new CityView(), analyzer = new AnalyzerView();
const views = { bloch, city, analyzer };
if (engine) attachOrbit($('#gl'), () => views[app.tab]?.cam || bloch.cam);

function setTab(t) {
  app.tab = t;
  document.querySelectorAll('#dockTabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
  const html = !views[t] || !engine;
  dock.classList.toggle('html', html);
  overlay.clear();
  renderDockTools();
  refreshHtmlPanel();
}
$('#dockTabs').addEventListener('click', (e) => { const b = e.target.closest('.tab'); if (b) setTab(b.dataset.tab); });

function renderDockTools() {
  const t = app.tab, el = $('#dockTools');
  if (t === 'bloch' || t === 'city') {
    el.innerHTML = `<div class="seg-ctl" title="Measurements collapse the state. 'Before collapse' ignores them so you can see the entanglement they would destroy.">
        <button data-vm="unitary" class="${app.viewMode === 'unitary' ? 'active' : ''}">Before collapse</button>
        <button data-vm="final" class="${app.viewMode === 'final' ? 'active' : ''}">After measurement</button></div>
      <button class="btn sm ghost" id="camReset" title="Reset camera"><svg class="i"><use href="#i-cam"/></svg></button>`;
    el.querySelectorAll('[data-vm]').forEach((b) => b.onclick = () => { app.viewMode = b.dataset.vm; renderDockTools(); refreshInspectorLive(); });
    $('#camReset').onclick = () => views[t].cam.reset();
  } else if (t === 'analyzer') {
    el.innerHTML = `<button class="btn sm ghost" id="anClear">Clear trace</button><button class="btn sm ghost" id="camReset" title="Reset camera"><svg class="i"><use href="#i-cam"/></svg></button>`;
    $('#anClear').onclick = () => analyzer.clear();
    $('#camReset').onclick = () => analyzer.cam.reset();
  } else if (t === 'shots') {
    el.innerHTML = `<button class="btn sm quantum" id="shotsRun"><svg class="i"><use href="#i-chart"/></svg>Run 1024 shots</button>`;
    $('#shotsRun').onclick = () => app.runShots();
  } else el.innerHTML = '';
}

function refreshHtmlPanel() {
  const p = $('#panelHtml');
  if (!dock.classList.contains('html')) return;
  if (views[app.tab] && !engine) { p.innerHTML = `<div class="panel-empty">WebGL2 is not available: ${esc(glError || '')}</div>`; return; }
  if (app.tab === 'truth') {
    const tt = app.sim.truthTable();
    if (tt.error) { p.innerHTML = `<div class="panel-empty">${tt.error}</div>`; return; }
    const cur = app.circuit.nodes.filter((n) => n.type === 'INPUT').sort(byPos).map((n) => (n.props.value ? 1 : 0)).join('');
    let h = tt.hasState ? `<div class="tt-note">⚠ This circuit has memory or measurements, so outputs may depend on history or chance; the table shows one evaluation from the current state.</div>` : '';
    h += '<table class="tt"><thead><tr>' + tt.inNames.map((x) => `<th>${esc(x)}</th>`).join('') + tt.outNames.map((x, i) => `<th class="out ${i ? '' : 'split'}">${esc(x)}</th>`).join('') + '</tr></thead><tbody>';
    for (const r of tt.rows) {
      h += `<tr class="${r.ins.join('') === cur ? 'current' : ''}">` + r.ins.map((v) => `<td class="${v ? 'one' : ''}">${v}</td>`).join('') +
        r.outs.map((v, i) => `<td class="out ${v ? 'one' : ''} ${i ? '' : 'split'}">${v}</td>`).join('') + '</tr>';
    }
    p.innerHTML = h + '</tbody></table>';
  } else if (app.tab === 'shots') {
    const r = app.lastShots;
    if (!r) { p.innerHTML = `<div class="panel-empty">Press <b>Run 1024 shots</b> to sample every Measure node many times.</div>`; return; }
    const th = r.theory?.dist;
    const keys = [...new Set([...r.hist.keys(), ...(th ? [...th.keys()].filter((k) => th.get(k) > 1e-4) : [])])].sort();
    const obs = (k) => (r.hist.get(k) || 0) / r.N;
    const max = Math.max(...keys.map((k) => Math.max(obs(k), th?.get(k) || 0)));
    const legend = th ? `<span class="lg"><i class="lg-bar"></i>measured</span><span class="lg"><i class="lg-ideal"></i>exact prediction${app.sim.noisy ? ' (incl. noise)' : ''}</span>`
      : `<span class="lg muted">no exact prediction: ${esc(r.theory?.reason || '')}</span>`;
    let tvd = '';
    if (th) {
      let d = 0;
      for (const k of keys) d += Math.abs(obs(k) - (th.get(k) || 0));
      tvd = `<span>distance from prediction: <b>${((d / 2) * 100).toFixed(1)}%</b> <span class="muted">(shot noise ≈ ${(100 / Math.sqrt(r.N)).toFixed(1)}%)</span></span>`;
    }
    let h = `<div class="hist-head"><b>${r.N} shots</b><span>bit order: ${r.labels.map(esc).join(' ')}</span>${legend}${tvd}</div><div class="hist">`;
    for (const k of keys) {
      const o = obs(k), t = th?.get(k);
      h += `<div class="col"><span class="pct">${(o * 100).toFixed(1)}%</span><div class="barbox"><div class="bar" style="height:${(o / max) * 100}%" title="${r.hist.get(k) || 0} shots"></div>` +
        (t !== undefined ? `<div class="ideal" style="bottom:${(t / max) * 100}%" title="exact: ${(t * 100).toFixed(2)}%"></div>` : '') +
        `</div><span class="lbl">${k}</span></div>`;
    }
    p.innerHTML = h + '</div>';
  }
}

// dock resize & collapse
(() => {
  let drag = null;
  $('#dockResize').addEventListener('pointerdown', (e) => { drag = { y: e.clientY, h: dock.getBoundingClientRect().height }; e.target.setPointerCapture(e.pointerId); });
  $('#dockResize').addEventListener('pointermove', (e) => {
    if (!drag) return;
    const h = Math.max(140, Math.min(innerHeight * 0.75, drag.h - (e.clientY - drag.y)));
    document.body.style.setProperty('--dock-h', h + 'px');
  });
  $('#dockResize').addEventListener('pointerup', () => { drag = null; });
  $('#dockToggle').onclick = () => document.body.classList.toggle('dock-collapsed');
})();

// =====================================================================
// Quantum data for the views
// =====================================================================
let qCache = { v: -1, data: null };
function quantumData() {
  const key = app.qVersion + ':' + app.viewMode;
  if (qCache.v === key) return qCache.data;
  const data = app.sim.view(app.viewMode);
  qCache = { v: key, data };
  return data;
}

function signals() {
  const sim = app.sim;
  return app.circuit.nodes
    .filter((n) => ['INPUT', 'BUTTON', 'CLOCK', 'OUTPUT', 'MEASURE', 'DFF'].includes(n.type))
    .sort(byPos).slice(0, 14)
    .map((n) => {
      let v = sim.out(n.id)[0] | 0;
      if (n.type === 'OUTPUT') v = sim.read(n.id, 0);
      if (n.type === 'MEASURE') v = sim.out(n.id)[1] | 0;
      return { id: n.id, v, name: esc(nodeTitle(n)) };
    });
}

// =====================================================================
// Main loop
// =====================================================================
let last = performance.now(), acc = 0, sampleAcc = 0;
function frame(t) {
  const dt = Math.min(0.1, (t - last) / 1000);
  last = t;
  const sim = app.sim, per = 1 / app.speed;
  if (sim.settings.timing === 'delay') {
    // every step is one gate delay; keep stepping while running or until the circuit settles
    if (app.running || !sim.settled) {
      acc += dt;
      let stepped = false;
      while (acc >= per) {
        acc -= per;
        if (app.running) sim.tick++;
        sim.evaluate({ step: true });
        stepped = true;
        if (!app.running && sim.settled) { acc = 0; break; }
      }
      if (stepped) app.afterSim();
    } else acc = 0;
  } else if (app.running) {
    acc += dt;
    let ticked = false;
    while (acc >= per) { acc -= per; sim.tick++; ticked = true; }
    if (ticked) app.simulate();
  } else acc = 0;

  sampleAcc += dt;
  if (sampleAcc >= 1 / 15) { sampleAcc %= 1 / 15; analyzer.sample(signals()); }

  const collapsed = document.body.classList.contains('dock-collapsed');
  if (engine && !collapsed && views[app.tab]) {
    try {
      if (app.tab === 'analyzer') analyzer.draw(engine, overlay, dt, signals());
      else views[app.tab].draw(engine, overlay, dt, quantumData());
    } catch (err) { console.error(err); }
  }
  requestAnimationFrame(frame);
}

// =====================================================================
// Boot
// =====================================================================
renderPalette();
renderExamples();
renderSimSettings();
updateUndoButtons();
editor.applyView();
setTab('bloch');
let restored = false;
try {
  const saved = localStorage.getItem(STORE);
  if (saved) { app.load(saved); restored = JSON.parse(saved).nodes.length > 0; }
} catch { /* ignore broken storage */ }
if (!restored) {
  const ex = EXAMPLES[0];
  app.load(ex.build());
  app.example = ex;
  app.viewMode = ex.view;
  setTab(ex.tab);
  renderInspector();
  setTimeout(() => toast(`Welcome! Loaded <b>${esc(ex.name)}</b>: press <b>Shot</b> a few times and watch the measured bits stay correlated.`, 'q', 8000), 400);
}
requestAnimationFrame(frame);
window.app = app; // handy for debugging in the console
app.GATES = GATES;
