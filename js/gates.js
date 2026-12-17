// Component registry: layout (size + ports), behaviour (classical eval / quantum op) and SVG body.
import { MAT } from './quantum.js';

export const C = 'c', Q = 'q';

export const CATEGORIES = [
  { id: 'io', label: 'Inputs & Outputs' },
  { id: 'logic', label: 'Logic Gates' },
  { id: 'seq', label: 'Sequential & Utility' },
  { id: 'qio', label: 'Qubits & Measurement' },
  { id: 'quantum', label: 'Quantum Gates' },
];

const rad = (d) => (d * Math.PI) / 180;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const left = (types, h, labels = []) =>
  types.map((t, i) => ({ type: t, side: 'left', x: 0, y: Math.round((h * (i + 1)) / (types.length + 1)), label: labels[i] }));
const right = (types, w, h, labels = []) =>
  types.map((t, i) => ({ type: t, side: 'right', x: w, y: Math.round((h * (i + 1)) / (types.length + 1)), label: labels[i] }));

// ---------- Quantum layout: qubit rails 48px apart, optional classical condition port at the bottom ----------
const QTOP = 22, QSTEP = 48;
function qLayout(nq, w, cond) {
  const h = 44 + QSTEP * (nq - 1);
  const ins = [], outs = [];
  for (let i = 0; i < nq; i++) {
    ins.push({ type: Q, side: 'left', x: 0, y: QTOP + QSTEP * i });
    outs.push({ type: Q, side: 'right', x: w, y: QTOP + QSTEP * i });
  }
  if (cond) ins.push({ type: C, side: 'bottom', x: w / 2, y: h, label: 'c-if' });
  return { w, h, ins, outs };
}

const COND = { key: 'cond', label: 'Classically conditioned (c-if)', type: 'bool', default: false,
  hint: 'Adds a classical input: the gate only acts when that bit is 1.' };
const ANGLE = (def = 90) => ({ key: 'theta', label: 'Angle θ (degrees)', type: 'range', min: -360, max: 360, step: 1, default: def });

// ---------- SVG helpers ----------
function gateSvg(shape, invert, L, label) {
  const { w, h } = L;
  const x0 = 18;
  const tip = invert ? w - 26 : w - 16;
  let s = '';
  for (const p of L.ins) s += `<line class="stub" x1="0" y1="${p.y}" x2="${x0 + 12}" y2="${p.y}"/>`;
  s += `<line class="stub" x1="${tip}" y1="${h / 2}" x2="${w}" y2="${h / 2}"/>`;
  let d;
  if (shape === 'and') {
    const r = Math.min(h / 2, (tip - x0) * 0.62);
    d = `M${x0} 0 H${tip - r} A${r} ${h / 2} 0 0 1 ${tip - r} ${h} H${x0} Z`;
  } else if (shape === 'or' || shape === 'xor') {
    const a = shape === 'xor' ? x0 + 7 : x0;
    const k = a + (tip - a) * 0.58;
    d = `M${a} 0 Q${k} 0 ${tip} ${h / 2} Q${k} ${h} ${a} ${h} Q${a + 16} ${h / 2} ${a} 0 Z`;
    if (shape === 'xor') s += `<path class="body-line" d="M${x0 - 2} 0 Q${x0 + 14} ${h / 2} ${x0 - 2} ${h}"/>`;
  } else {
    d = `M${x0} 3 L${tip} ${h / 2} L${x0} ${h - 3} Z`;
  }
  s += `<path class="body gate" d="${d}"/>`;
  if (invert) s += `<circle class="body gate bubble" cx="${tip + 5}" cy="${h / 2}" r="5"/>`;
  if (label) s += `<text class="glabel" x="${x0 + (tip - x0) * (shape === 'buf' ? 0.32 : 0.42)}" y="${h / 2 + 3.5}">${label}</text>`;
  return s;
}

function boxSvg(L, cls = '') {
  return `<rect class="body ${cls}" x="0" y="0" width="${L.w}" height="${L.h}" rx="10"/>`;
}

function portLabels(L) {
  let s = '';
  for (const p of L.ins) if (p.label && p.side === 'left') s += `<text class="plabel" x="8" y="${p.y + 3.5}">${p.label}</text>`;
  for (const p of L.outs) if (p.label && p.side === 'right') s += `<text class="plabel end" x="${L.w - 8}" y="${p.y + 3.5}">${p.label}</text>`;
  return s;
}

function qBox(L, sym, sub) {
  let s = `<rect class="body qgate" x="0" y="0" width="${L.w}" height="${L.h}" rx="12"/>`;
  s += `<text class="qsym" x="${L.w / 2}" y="${sub ? 23 : 28}">${sym}</text>`;
  if (sub) s += `<text class="qsub" x="${L.w / 2}" y="37">${sub}</text>`;
  return s;
}

function qMulti(L, glyphs) {
  // glyphs: per rail 'dot' | 'plus' | 'x'
  const cx = L.w / 2;
  const ys = L.ins.filter((p) => p.type === Q).map((p) => p.y);
  let s = `<rect class="body qgate" x="0" y="0" width="${L.w}" height="${L.h}" rx="12"/>`;
  for (const y of ys) s += `<line class="qrail" x1="0" y1="${y}" x2="${L.w}" y2="${y}"/>`;
  s += `<line class="qlink" x1="${cx}" y1="${ys[0]}" x2="${cx}" y2="${ys[ys.length - 1]}"/>`;
  glyphs.forEach((g, i) => {
    const y = ys[i];
    if (g === 'dot') s += `<circle class="qdot" cx="${cx}" cy="${y}" r="6"/>`;
    else if (g === 'plus') s += `<circle class="qtarget" cx="${cx}" cy="${y}" r="12"/><line class="qlink" x1="${cx - 12}" y1="${y}" x2="${cx + 12}" y2="${y}"/><line class="qlink" x1="${cx}" y1="${y - 12}" x2="${cx}" y2="${y + 12}"/>`;
    else if (g === 'x') s += `<path class="qlink" d="M${cx - 7} ${y - 7} L${cx + 7} ${y + 7} M${cx + 7} ${y - 7} L${cx - 7} ${y + 7}"/>`;
    else if (g.startsWith('box:')) s += `<rect class="qmini" x="${cx - 15}" y="${y - 12}" width="30" height="24" rx="6"/><text class="qminit" x="${cx}" y="${y + 4.5}">${g.slice(4)}</text>`;
  });
  return s;
}

// ---------- Factories ----------
function logic(type, label, desc, fn, shape, invert) {
  return {
    type, cat: 'logic', label, desc, shape,
    props: [{ key: 'inputs', label: 'Number of inputs', type: 'number', min: 2, max: 8, default: 2 }],
    layout(n) {
      const k = Math.max(2, Math.min(8, n.props.inputs | 0 || 2));
      const h = Math.max(56, k * 18 + 20), w = 100;
      return { w, h, ins: left(Array(k).fill(C), h), outs: [{ type: C, side: 'right', x: w, y: h / 2 }] };
    },
    eval(ins) { const v = fn(ins) ? 1 : 0; return [invert ? 1 - v : v]; },
    svg(n, L) { return gateSvg(shape, invert, L, label); },
  };
}

function q1(type, sym, label, desc, mat, opts = {}) {
  return {
    type, cat: 'quantum', label, sym, desc, nq: 1,
    props: [...(opts.angle ? [ANGLE(opts.angle)] : []), COND],
    layout(n) { return qLayout(1, 52, n.props.cond); },
    q: { apply(st, qs, n) { st.apply(typeof mat === 'function' ? mat(rad(n.props.theta ?? opts.angle)) : mat, qs[0]); } },
    svg(n, L) {
      return qBox(L, sym, opts.angle ? `${Math.round(n.props.theta ?? opts.angle)}°` : null);
    },
  };
}

/** Controlled single-qubit gate: control on the top rail, target on the bottom rail. */
function ctrl1(type, label, glyph, desc, mat, angle) {
  const hasAngle = angle !== undefined;
  return {
    type, cat: 'quantum', label, desc, nq: 2,
    props: [...(hasAngle ? [ANGLE(angle)] : []), COND],
    layout(n) { return qLayout(2, 52, n.props.cond); },
    q: { apply(st, [c, t], n) { st.apply(typeof mat === 'function' ? mat(rad(n.props.theta ?? angle)) : mat, t, 1 << c); } },
    svg(n, L) {
      let s = qMulti(L, ['dot', 'box:' + glyph]);
      if (hasAngle) s += `<text class="qsub" x="${L.w / 2}" y="11">${Math.round(n.props.theta ?? angle)}°</text>`;
      return s;
    },
  };
}

const SEG = {
  a: [24, 14, 24, 6], b: [48, 20, 6, 30], c: [48, 56, 6, 30], d: [24, 86, 24, 6],
  e: [18, 56, 6, 30], f: [18, 20, 6, 30], g: [24, 50, 24, 6],
};
const HEX = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcdfg', 'abcefg', 'cdefg', 'adef', 'bcdeg', 'adefg', 'aefg'];

// ---------- Registry ----------
export const GATES = {
  // Inputs / outputs
  INPUT: {
    type: 'INPUT', cat: 'io', label: 'Switch', desc: 'Toggle input. Click it on the canvas to flip between 0 and 1.',
    props: [{ key: 'label', label: 'Label', type: 'text' }, { key: 'value', label: 'Value', type: 'bool', default: false }],
    layout() { return { w: 88, h: 44, ins: [], outs: [{ type: C, side: 'right', x: 88, y: 22 }] }; },
    eval(_, n) { return [n.props.value ? 1 : 0]; },
    svg(n, L) {
      return boxSvg(L) + `<rect class="swpill" x="12" y="12" width="38" height="20" rx="10"/><circle class="knob" cx="22" cy="22" r="7"/>` +
        `<text class="bitval" x="68" y="27">0</text>`;
    },
    update(g, n, sim) { g.querySelector('.bitval').textContent = sim.out(n.id)[0]; },
  },
  BUTTON: {
    type: 'BUTTON', cat: 'io', label: 'Push button', desc: 'Momentary input: 1 only while held down.',
    props: [{ key: 'label', label: 'Label', type: 'text' }],
    layout() { return { w: 88, h: 44, ins: [], outs: [{ type: C, side: 'right', x: 88, y: 22 }] }; },
    eval(_, n) { return [n.state.pressed ? 1 : 0]; },
    svg(n, L) { return boxSvg(L) + `<circle class="btn-ring" cx="26" cy="22" r="12"/><circle class="btn-core" cx="26" cy="22" r="7"/><text class="bitval" x="64" y="27">0</text>`; },
    update(g, n, sim) { g.querySelector('.bitval').textContent = sim.out(n.id)[0]; },
  },
  CLOCK: {
    type: 'CLOCK', cat: 'io', label: 'Clock', desc: 'Square wave driven by the simulation ticks. Press Run to start it.',
    props: [{ key: 'label', label: 'Label', type: 'text' }, { key: 'period', label: 'Half period (ticks)', type: 'number', min: 1, max: 64, default: 2 }],
    layout() { return { w: 88, h: 44, ins: [], outs: [{ type: C, side: 'right', x: 88, y: 22 }] }; },
    eval(_, n, ctx) { const p = Math.max(1, n.props.period | 0 || 2); return [Math.floor(ctx.tick / p) % 2]; },
    svg(n, L) { return boxSvg(L) + `<path class="wave" d="M12 30 H22 V14 H34 V30 H46 V14 H58 V30 H66"/><text class="bitval" x="74" y="27">0</text>`; },
    update(g, n, sim) { g.querySelector('.bitval').textContent = sim.out(n.id)[0]; },
  },
  OUTPUT: {
    type: 'OUTPUT', cat: 'io', label: 'LED', desc: 'Lights up when its input is 1. Select it to see the boolean expression that drives it.',
    props: [{ key: 'label', label: 'Label', type: 'text' },
      { key: 'color', label: 'Colour', type: 'select', options: ['cyan', 'green', 'amber', 'red', 'violet', 'pink'], default: 'cyan' }],
    layout() { return { w: 56, h: 56, ins: [{ type: C, side: 'left', x: 0, y: 28 }], outs: [] }; },
    svg(n, L) { return `<circle class="led-halo" cx="28" cy="28" r="26"/><circle class="body led" cx="28" cy="28" r="17"/><circle class="led-spec" cx="23" cy="22" r="4"/>`; },
    update(g, n, sim) { g.classList.toggle('on', sim.read(n.id, 0) === 1); },
  },
  DISPLAY: {
    type: 'DISPLAY', cat: 'io', label: 'Hex display', desc: '7-segment display showing the 4-bit input (1, 2, 4, 8) as a hex digit.',
    props: [{ key: 'label', label: 'Label', type: 'text' }],
    layout() { return { w: 72, h: 108, ins: left([C, C, C, C], 108, ['1', '2', '4', '8']), outs: [] }; },
    svg(n, L) {
      let s = boxSvg(L, 'display');
      for (const [k, [x, y, w, h]] of Object.entries(SEG)) s += `<rect class="seg" data-seg="${k}" x="${x + 4}" y="${y}" width="${w}" height="${h}" rx="3"/>`;
      return s;
    },
    update(g, n, sim) {
      const v = sim.read(n.id, 0) | (sim.read(n.id, 1) << 1) | (sim.read(n.id, 2) << 2) | (sim.read(n.id, 3) << 3);
      const on = HEX[v];
      g.querySelectorAll('.seg').forEach((el) => el.classList.toggle('lit', on.includes(el.dataset.seg)));
    },
  },

  // Logic gates
  AND: logic('AND', 'AND', 'Output is 1 only when all inputs are 1.', (a) => a.every(Boolean), 'and', false),
  OR: logic('OR', 'OR', 'Output is 1 when any input is 1.', (a) => a.some(Boolean), 'or', false),
  NOT: {
    type: 'NOT', cat: 'logic', label: 'NOT', desc: 'Inverter: flips its input.', props: [],
    layout() { return { w: 84, h: 48, ins: [{ type: C, side: 'left', x: 0, y: 24 }], outs: [{ type: C, side: 'right', x: 84, y: 24 }] }; },
    eval(i) { return [i[0] ? 0 : 1]; },
    svg(n, L) { return gateSvg('buf', true, L, ''); },
  },
  NAND: logic('NAND', 'NAND', 'NOT-AND: output is 0 only when all inputs are 1. Universal gate.', (a) => a.every(Boolean), 'and', true),
  NOR: logic('NOR', 'NOR', 'NOT-OR: output is 1 only when all inputs are 0. Universal gate.', (a) => a.some(Boolean), 'or', true),
  XOR: logic('XOR', 'XOR', 'Exclusive OR: 1 when an odd number of inputs are 1.', (a) => a.reduce((x, y) => x ^ y, 0), 'xor', false),
  XNOR: logic('XNOR', 'XNOR', 'Equivalence: 1 when an even number of inputs are 1.', (a) => a.reduce((x, y) => x ^ y, 0), 'xor', true),
  BUF: {
    type: 'BUF', cat: 'logic', label: 'Buffer', desc: 'Passes its input through unchanged.', props: [],
    layout() { return { w: 84, h: 48, ins: [{ type: C, side: 'left', x: 0, y: 24 }], outs: [{ type: C, side: 'right', x: 84, y: 24 }] }; },
    eval(i) { return [i[0] ? 1 : 0]; },
    svg(n, L) { return gateSvg('buf', false, L, ''); },
  },

  // Sequential / utility
  DFF: {
    // seq: edge-triggered. In ideal timing its outputs are held while the combinational logic settles, and eval
    // (which detects the edge and latches) runs once per settled step; see Simulator.relax.
    type: 'DFF', cat: 'seq', label: 'D flip-flop', desc: 'Stores D on the rising edge of CLK. Q̄ is the inverted output.', seq: true,
    props: [{ key: 'label', label: 'Label', type: 'text' }],
    layout() { return { w: 92, h: 84, ins: left([C, C], 84, ['D', '▷']), outs: right([C, C], 92, 84, ['Q', 'Q̄']) }; },
    eval(i, n) {
      const s = n.state;
      s.q = s.q | 0;
      if (s.prev === undefined) s.prev = i[1]; // no spurious edge on the first evaluation
      if (i[1] && !s.prev) s.q = i[0] ? 1 : 0;
      s.prev = i[1];
      return [s.q, 1 - s.q];
    },
    svg(n, L) { return boxSvg(L, 'chipbody') + `<text class="chipname" x="${L.w / 2}" y="${L.h / 2 + 4}">DFF</text>` + portLabels(L); },
  },
  MUX: {
    type: 'MUX', cat: 'seq', label: 'Multiplexer', desc: '2:1 selector — outputs A when S=0, B when S=1.', props: [],
    layout() { return { w: 72, h: 92, ins: left([C, C, C], 92, ['A', 'B', 'S']), outs: [{ type: C, side: 'right', x: 72, y: 46 }] }; },
    eval(i) { return [i[2] ? i[1] : i[0]]; },
    svg(n, L) { return `<path class="body chipbody" d="M2 2 L70 20 V72 L2 90 Z" stroke-linejoin="round"/><text class="chipname" x="40" y="50">MUX</text>` + portLabels(L); },
  },

  // Qubits & measurement
  QUBIT: {
    type: 'QUBIT', cat: 'qio', label: 'Qubit', desc: 'A qubit wire source. Qubits are numbered top to bottom (q0 is the highest on the canvas).', qsource: true,
    props: [{ key: 'label', label: 'Label', type: 'text' },
      { key: 'init', label: 'Initial state', type: 'select', options: ['0', '1', '+', '-', '+i', '-i'], default: '0' }],
    layout() { return { w: 92, h: 44, ins: [], outs: [{ type: Q, side: 'right', x: 92, y: 22 }] }; },
    svg(n, L) {
      return `<rect class="body qsrc" x="0" y="2" width="${L.w}" height="40" rx="20"/><text class="qidx" x="18" y="26.5">q?</text><text class="ket" x="60" y="27">|${esc(n.props.init || '0')}⟩</text>`;
    },
    update(g, n, sim) { const i = sim.qIndex.get(n.id); g.querySelector('.qidx').textContent = i === undefined ? 'q–' : `q${i}`; },
  },
  MEASURE: {
    type: 'MEASURE', cat: 'qio', label: 'Measure', measure: true,
    desc: 'Measures the qubit in the Z basis. The classical result comes out of the bottom port; the collapsed qubit continues on the right. Press “Shot” to re-sample.',
    props: [{ key: 'label', label: 'Label', type: 'text' },
      { key: 'basis', label: 'Measurement basis', type: 'select', options: ['Z', 'X', 'Y'], default: 'Z',
        hint: 'Z = computational |0⟩/|1⟩. X measures |+⟩/|−⟩, Y measures |+i⟩/|−i⟩ (outcome 0 = the “+” state).' }],
    layout() {
      return { w: 60, h: 56, ins: [{ type: Q, side: 'left', x: 0, y: 22 }],
        outs: [{ type: Q, side: 'right', x: 60, y: 22 }, { type: C, side: 'bottom', x: 30, y: 56 }] };
    },
    svg(n, L) {
      return `<rect class="body qmeas" x="0" y="0" width="${L.w}" height="${L.h}" rx="12"/>` +
        `<path class="meter" d="M14 30 A16 16 0 0 1 46 30"/><line class="needle" x1="30" y1="30" x2="30" y2="15"/>` +
        `<text class="pval" x="30" y="47">P₁ –</text><text class="mbasis" x="53" y="12">${esc(n.props.basis || 'Z')}</text>`;
    },
    update(g, n, sim) {
      const m = sim.measures.get(n.id);
      g.querySelector('.pval').textContent = m ? `P₁ ${(m.p1 * 100).toFixed(0)}%` : 'P₁ –';
      g.classList.toggle('on', sim.out(n.id)[1] === 1);
      const ang = m ? -150 + 120 * m.p1 : -90; // needle sweeps with probability
      const r = 15, a = (ang * Math.PI) / 180;
      const nd = g.querySelector('.needle');
      nd.setAttribute('x2', 30 + r * Math.cos(a)); nd.setAttribute('y2', 30 + r * Math.sin(a));
    },
  },

  // Quantum gates
  H: q1('H', 'H', 'Hadamard', 'Creates superposition: |0⟩ → |+⟩, |1⟩ → |−⟩.', MAT.H),
  X: q1('X', 'X', 'Pauli-X', 'Quantum NOT: bit flip, a π rotation about X.', MAT.X),
  Y: q1('Y', 'Y', 'Pauli-Y', 'π rotation about the Y axis.', MAT.Y),
  Z: q1('Z', 'Z', 'Pauli-Z', 'Phase flip: |1⟩ → −|1⟩.', MAT.Z),
  S: q1('S', 'S', 'S gate', 'π/2 phase: |1⟩ → i|1⟩.', MAT.S),
  SDG: q1('SDG', 'S†', 'S-dagger', 'Inverse of S: −π/2 phase.', MAT.SDG),
  T: q1('T', 'T', 'T gate', 'π/4 phase: |1⟩ → e^{iπ/4}|1⟩.', MAT.T),
  TDG: q1('TDG', 'T†', 'T-dagger', 'Inverse of T.', MAT.TDG),
  SX: q1('SX', '√X', 'Sqrt-X', 'Square root of NOT: two in a row equal X.', MAT.SX),
  RX: q1('RX', 'Rx', 'RX(θ)', 'Rotation by θ about the X axis of the Bloch sphere.', MAT.RX, { angle: 90 }),
  RY: q1('RY', 'Ry', 'RY(θ)', 'Rotation by θ about the Y axis of the Bloch sphere.', MAT.RY, { angle: 90 }),
  RZ: q1('RZ', 'Rz', 'RZ(θ)', 'Rotation by θ about the Z axis of the Bloch sphere.', MAT.RZ, { angle: 90 }),
  P: q1('P', 'P', 'Phase(φ)', 'Adds phase e^{iφ} to |1⟩.', MAT.P, { angle: 45 }),
  CNOT: {
    type: 'CNOT', cat: 'quantum', label: 'CNOT', desc: 'Controlled-NOT: flips the target (bottom) when the control (top) is |1⟩. The workhorse of entanglement.', nq: 2,
    props: [COND], layout(n) { return qLayout(2, 52, n.props.cond); },
    q: { apply(st, [c, t]) { st.apply(MAT.X, t, 1 << c); } },
    svg(n, L) { return qMulti(L, ['dot', 'plus']); },
  },
  CZ: {
    type: 'CZ', cat: 'quantum', label: 'CZ', desc: 'Controlled-Z: flips the phase of |11⟩. Symmetric in its two qubits.', nq: 2,
    props: [COND], layout(n) { return qLayout(2, 52, n.props.cond); },
    q: { apply(st, [c, t]) { st.apply(MAT.Z, t, 1 << c); } },
    svg(n, L) { return qMulti(L, ['dot', 'dot']); },
  },
  SWAP: {
    type: 'SWAP', cat: 'quantum', label: 'SWAP', desc: 'Exchanges the states of two qubits.', nq: 2,
    props: [COND], layout(n) { return qLayout(2, 52, n.props.cond); },
    q: { apply(st, [a, b]) { st.swap(a, b); } },
    svg(n, L) { return qMulti(L, ['x', 'x']); },
  },
  CCX: {
    type: 'CCX', cat: 'quantum', label: 'Toffoli', desc: 'CCNOT: flips the target (bottom) only when both controls are |1⟩. Reversible AND.', nq: 3,
    props: [COND], layout(n) { return qLayout(3, 52, n.props.cond); },
    q: { apply(st, [a, b, t]) { st.apply(MAT.X, t, (1 << a) | (1 << b)); } },
    svg(n, L) { return qMulti(L, ['dot', 'dot', 'plus']); },
  },
  CH: ctrl1('CH', 'Controlled-H', 'H', 'Applies Hadamard to the target (bottom) when the control (top) is |1⟩.', MAT.H),
  CRX: ctrl1('CRX', 'CRx(θ)', 'Rx', 'Controlled X-rotation by θ.', MAT.RX, 90),
  CRY: ctrl1('CRY', 'CRy(θ)', 'Ry', 'Controlled Y-rotation by θ.', MAT.RY, 90),
  CRZ: ctrl1('CRZ', 'CRz(θ)', 'Rz', 'Controlled Z-rotation by θ.', MAT.RZ, 90),
  CP: ctrl1('CP', 'CPhase(φ)', 'P', 'Controlled phase: adds e^{iφ} to |11⟩. The building block of the quantum Fourier transform.', MAT.P, 90),
  CSWAP: {
    type: 'CSWAP', cat: 'quantum', label: 'Fredkin', desc: 'Controlled-SWAP: swaps the two lower qubits when the top one is |1⟩.', nq: 3,
    props: [COND], layout(n) { return qLayout(3, 52, n.props.cond); },
    q: { apply(st, [c, a, b]) { st.swap(a, b, 1 << c); } },
    svg(n, L) { return qMulti(L, ['dot', 'x', 'x']); },
  },
  RESET: {
    type: 'RESET', cat: 'quantum', label: 'Reset', desc: 'Forces the qubit back to |0⟩ (measures it, flips it if it was 1). Non-unitary: it breaks entanglement.', nq: 1, nonUnitary: true,
    props: [COND], layout(n) { return qLayout(1, 52, n.props.cond); },
    q: {
      apply(st, [k], n, ctx) {
        const o = (ctx?.rng ? ctx.rng() : Math.random()) < st.prob1(k) ? 1 : 0;
        st.collapse(k, o);
        if (o) st.apply(MAT.X, k);
      },
    },
    svg(n, L) { return qBox(L, '|0⟩', 'reset'); },
  },
};

export function def(n) { return GATES[n.type]; }

export function layoutOf(n) {
  const d = GATES[n.type];
  return d ? d.layout(n) : { w: 60, h: 40, ins: [], outs: [] };
}

export function defaultProps(type) {
  const p = {};
  for (const pr of GATES[type].props || []) if (pr.default !== undefined) p[pr.key] = pr.default;
  return p;
}

/**
 * Props from an untrusted circuit file, reduced to the declared props of `type` with the right types:
 * unknown keys are dropped, numbers are clamped to their range, selects must be one of their options.
 */
export function sanitizeProps(type, raw) {
  const out = defaultProps(type);
  const src = raw && typeof raw === 'object' ? raw : {};
  for (const p of GATES[type].props || []) {
    if (!Object.hasOwn(src, p.key)) continue;
    const v = src[p.key];
    if (p.type === 'text') { if (v != null) out[p.key] = String(v); }
    else if (p.type === 'bool') out[p.key] = !!v;
    else if (p.type === 'select') { if (p.options.includes(String(v))) out[p.key] = String(v); }
    else if (p.type === 'number' || p.type === 'range') {
      let x = Number(v);
      if (!Number.isFinite(x)) continue;
      if (p.type === 'number') x = Math.round(x);
      out[p.key] = Math.min(p.max ?? Infinity, Math.max(p.min ?? -Infinity, x));
    }
  }
  return out;
}

export function nodeTitle(n) {
  const d = GATES[n.type];
  return n.props.label || d?.label || n.type;
}

export { esc };
