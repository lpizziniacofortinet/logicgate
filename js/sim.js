// Hybrid simulator.
//  * Classical part: either "ideal" (zero-delay Gauss–Seidel relaxation until stable, supports latches) or
//    "delay" (every gate takes one tick: synchronous Jacobi steps, so glitches and ripple become visible).
//  * Quantum part: state vector, applied in topological order along qubit wires. Optional noise
//    (depolarizing, amplitude damping, readout error) is simulated with quantum trajectories: each shot is one
//    random trajectory, and the 3D views average many trajectories to show the resulting mixed state.
import { GATES, layoutOf, C, Q, nodeTitle } from './gates.js';
import { QState, DensityMatrix, DENSITY_MAX_QUBITS, prepare, MAX_QUBITS, MAT, mulberry32 } from './quantum.js';

const byPos = (a, b) => a.y - b.y || a.x - b.x;
const rand32 = () => (Math.random() * 2 ** 32) >>> 0;
const PAULI = [MAT.X, MAT.Y, MAT.Z];

export const DEFAULT_SETTINGS = { timing: 'ideal', p1: 0, p2: 0, damp: 0, readout: 0 };

/** Settings from an untrusted circuit file: known keys only, timing is a known mode, noise rates are in [0, 1]. */
export function sanitizeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = { ...DEFAULT_SETTINGS };
  if (src.timing === 'delay') out.timing = 'delay';
  for (const k of ['p1', 'p2', 'damp', 'readout']) {
    const x = Number(src[k]);
    if (Number.isFinite(x)) out[k] = Math.min(1, Math.max(0, x));
  }
  return out;
}

export const NOISE_PRESETS = {
  ideal: { p1: 0, p2: 0, damp: 0, readout: 0 },
  mild: { p1: 0.005, p2: 0.02, damp: 0.01, readout: 0.02 },
  heavy: { p1: 0.03, p2: 0.08, damp: 0.05, readout: 0.05 },
};

export class Simulator {
  constructor() {
    this.tick = 0;
    this.outs = new Map();
    this.rolls = new Map();
    this.measures = new Map();
    this.qIndex = new Map();
    this.errors = new Map();
    this.unstable = false;
    this.settled = true;
    this.q = null;        // state after the current shot (collapsed, noisy trajectory)
    this.qNames = [];
    this.seed = rand32(); // drives noise + resets of the current shot
    this.settings = { ...DEFAULT_SETTINGS };
    this.viewCache = new Map();
  }

  get noisy() {
    const s = this.settings;
    return s.p1 > 0 || s.p2 > 0 || s.damp > 0 || s.readout > 0;
  }

  setCircuit(c) {
    this.c = c;
    c.settings = { ...DEFAULT_SETTINGS, ...(c.settings || {}) };
    this.settings = c.settings;
    this.L = new Map();
    this.inWire = new Map();
    for (const n of c.nodes) {
      n.state ||= {};
      const L = layoutOf(n);
      this.L.set(n.id, L);
      const arr = this.outs.get(n.id);
      if (!arr || arr.length !== L.outs.length) this.outs.set(n.id, new Array(L.outs.length).fill(0));
    }
    const ids = new Set(c.nodes.map((n) => n.id));
    for (const k of [...this.outs.keys()]) if (!ids.has(k)) this.outs.delete(k);
    for (const w of c.wires) this.inWire.set(w.to.node + ':' + w.to.port, w.from);
    this.classical = c.nodes.filter((n) => GATES[n.type]?.eval).sort((a, b) => a.x - b.x || a.y - b.y);
    this.comb = this.classical.filter((n) => !GATES[n.type].seq);
    this.seq = this.classical.filter((n) => GATES[n.type].seq);
    this.hasReset = c.nodes.some((n) => GATES[n.type]?.nonUnitary);
  }

  out(id) { return this.outs.get(id) || []; }

  read(id, port) {
    const s = this.inWire.get(id + ':' + port);
    if (!s) return 0;
    const a = this.outs.get(s.node);
    return a ? a[s.port] | 0 : 0;
  }

  roll(id) {
    if (!this.rolls.has(id)) this.rolls.set(id, Math.random());
    return this.rolls.get(id);
  }

  /** New shot: fresh measurement outcomes, noise and resets. */
  reroll() { this.rolls.clear(); this.seed = rand32(); }

  /** Evaluate according to the timing mode (one gate-delay step in "delay" mode). */
  update() { this.evaluate({ step: this.settings.timing === 'delay' }); }

  evaluate({ step = false } = {}) {
    this.errors.clear();
    this.unstable = false;
    this.viewCache.clear();
    if (step) {
      const a = this.syncStep();
      const b = this.realQuantum();
      this.settled = !a && !b;
      return;
    }
    for (let k = 0; k < 10; k++) {
      this.relax();
      if (!this.realQuantum()) break;
    }
    this.settled = true;
  }

  inputsOf(n) {
    const L = this.L.get(n.id);
    return L.ins.map((p, i) => (p.type === C ? this.read(n.id, i) : 0));
  }

  /**
   * Zero-delay evaluation in two phases, repeated until nothing changes:
   *  1. combinational gates are relaxed (Gauss–Seidel) with every edge-triggered element's outputs held;
   *  2. all edge-triggered elements then look at the *settled* inputs together and latch on a rising edge.
   * Transient values seen mid-relaxation therefore never clock a flip-flop, while ripple chains (one flip-flop
   * clocking the next) still propagate, one step per round.
   */
  relax() {
    const ctx = { tick: this.tick };
    const set = (n, o) => {
      const cur = this.outs.get(n.id);
      let changed = false;
      for (let i = 0; i < cur.length; i++) if (cur[i] !== o[i]) { cur[i] = o[i]; changed = true; }
      return changed;
    };
    for (let round = 0; round < 64; round++) {
      let settled = false;
      for (let it = 0; it < 200 && !settled; it++) {
        settled = true;
        for (const n of this.comb) if (set(n, GATES[n.type].eval(this.inputsOf(n), n, ctx))) settled = false;
      }
      if (!settled) { this.unstable = true; return; }
      const next = this.seq.map((n) => GATES[n.type].eval(this.inputsOf(n), n, ctx));
      let changed = false;
      this.seq.forEach((n, j) => { if (set(n, next[j])) changed = true; });
      if (!changed) return;
    }
    this.unstable = true;
  }

  /** One gate delay: every gate computes from the *previous* outputs, then all outputs update together. */
  syncStep() {
    const ctx = { tick: this.tick };
    const next = this.classical.map((n) => GATES[n.type].eval(this.inputsOf(n), n, ctx));
    let changed = false;
    this.classical.forEach((n, j) => {
      const cur = this.outs.get(n.id), o = next[j];
      for (let i = 0; i < cur.length; i++) if (cur[i] !== o[i]) { cur[i] = o[i]; changed = true; }
    });
    return changed;
  }

  realQuantum() {
    const r = this.runQuantum(true, this.seed);
    this.q = r.st;
    return r.changed;
  }

  /**
   * collapse=true: the real shot (samples measurements, sets their classical outputs, records errors).
   * collapse=false: measurements are skipped, used for the "before collapse" view.
   */
  runQuantum(collapse, seed, { noise = true } = {}) {
    const plan = this.plan(collapse);
    if (!plan) return { st: null, changed: false };
    const rng = mulberry32(seed);
    const ctx = { rng };
    const S = this.settings;
    const st = new QState(plan.n);
    plan.src.forEach((n, i) => prepare(st, i, n.props.init));
    let changed = false;
    for (const { n, d, qs, ok } of plan.steps) {
      if (d.measure) {
        if (!collapse) continue;
        const arr = this.outs.get(n.id);
        let bit = 0;
        if (ok) {
          const k = qs[0], basis = n.props.basis || 'Z';
          if (basis === 'X') st.apply(MAT.H, k);
          else if (basis === 'Y') { st.apply(MAT.SDG, k); st.apply(MAT.H, k); }
          const p1 = st.prob1(k);
          const outcome = this.roll(n.id) < p1 ? 1 : 0;
          st.collapse(k, outcome);
          if (basis === 'X') st.apply(MAT.H, k);
          else if (basis === 'Y') { st.apply(MAT.H, k); st.apply(MAT.S, k); }
          bit = outcome;
          const flipped = S.readout > 0 && rng() < S.readout;
          if (flipped) bit ^= 1;
          this.measures.set(n.id, { p1, outcome: bit, trueOutcome: outcome, flipped, qubit: k, basis });
        }
        if (arr[1] !== bit) { arr[1] = bit; changed = true; }
        continue;
      }
      if (!ok || !this.active(n, d)) continue;
      d.q.apply(st, qs, n, ctx);
      if (noise) this.applyNoise(st, qs, rng);
    }
    return { st, changed };
  }

  active(n, d) { return n.props.cond ? this.read(n.id, d.nq) === 1 : true; }

  /** Exact noisy evolution as a density matrix (measurements ignored). */
  runDensity() {
    const plan = this.plan(false);
    if (!plan || plan.n > DENSITY_MAX_QUBITS) return null;
    const S = this.settings;
    const rho = new DensityMatrix(plan.n);
    plan.src.forEach((n, i) => prepare(rho, i, n.props.init));
    for (const { n, d, qs, ok } of plan.steps) {
      if (d.measure || !ok || !this.active(n, d)) continue;
      if (d.nonUnitary) rho.reset(qs[0]); else d.q.apply(rho, qs, n);
      const p = qs.length === 1 ? S.p1 : S.p2;
      for (const k of qs) { rho.depolarize(k, p); rho.damp(k, S.damp); }
    }
    return rho;
  }

  /** Qubit numbering, gate order and the qubit each gate input carries. Records wiring errors when `record`. */
  plan(record) {
    const nodes = this.c.nodes;
    const src = nodes.filter((n) => GATES[n.type]?.qsource).sort(byPos);
    if (record) {
      this.qIndex = new Map(src.map((n, i) => [n.id, i]));
      this.qNames = src.map((n, i) => n.props.label || `q${i}`);
      this.measures.clear();
    }
    if (!src.length) return null;
    if (src.length > MAX_QUBITS) {
      if (record) src.forEach((n) => this.errors.set(n.id, `Too many qubits (max ${MAX_QUBITS})`));
      return null;
    }
    const qOf = new Map();
    src.forEach((n, i) => qOf.set(n.id + ':0', i));

    // Topological order over quantum wires, ties broken left-to-right.
    const ops = nodes.filter((n) => GATES[n.type]?.q || GATES[n.type]?.measure);
    this.qOpCount = ops.length;
    const opSet = new Set(ops.map((n) => n.id));
    const indeg = new Map(ops.map((n) => [n.id, 0]));
    const adj = new Map(ops.map((n) => [n.id, []]));
    for (const n of ops) {
      this.L.get(n.id).ins.forEach((p, i) => {
        if (p.type !== Q) return;
        const s = this.inWire.get(n.id + ':' + i);
        if (s && opSet.has(s.node)) { indeg.set(n.id, indeg.get(n.id) + 1); adj.get(s.node).push(n); }
      });
    }
    const ready = ops.filter((n) => indeg.get(n.id) === 0);
    const order = [];
    while (ready.length) {
      ready.sort((a, b) => b.x - a.x || b.y - a.y);
      const n = ready.pop();
      order.push(n);
      for (const m of adj.get(n.id)) {
        indeg.set(m.id, indeg.get(m.id) - 1);
        if (indeg.get(m.id) === 0) ready.push(m);
      }
    }
    if (record && order.length < ops.length)
      for (const n of ops) if (!order.includes(n)) this.errors.set(n.id, 'Quantum wires form a loop');

    const steps = [];
    for (const n of order) {
      const d = GATES[n.type], L = this.L.get(n.id);
      const qs = [];
      let ok = true;
      L.ins.forEach((p, i) => {
        if (p.type !== Q) return;
        const s = this.inWire.get(n.id + ':' + i);
        const qi = s ? qOf.get(s.node + ':' + s.port) : undefined;
        if (qi === undefined) ok = false;
        qs.push(qi);
      });
      if (!ok) {
        if (record && qs.some((x) => x !== undefined)) this.errors.set(n.id, 'Connect every qubit input');
      } else if (new Set(qs).size !== qs.length) {
        ok = false;
        if (record) this.errors.set(n.id, 'The same qubit enters twice');
      } else qs.forEach((qi, i) => qOf.set(n.id + ':' + i, qi));
      steps.push({ n, d, qs, ok });
    }
    return { n: src.length, src, steps };
  }


  applyNoise(st, qs, rng) {
    const S = this.settings;
    const p = qs.length === 1 ? S.p1 : S.p2;
    for (const k of qs) {
      if (p > 0 && rng() < p) st.apply(PAULI[Math.floor(rng() * 3)], k); // depolarizing: random X, Y or Z
      if (S.damp > 0) st.damp(k, S.damp, rng());
    }
  }

  // ----- data for the 3D views -----
  /** mode 'final' = the current shot; 'unitary' = measurements ignored, averaged over noisy trajectories. */
  view(mode) {
    if (this.viewCache.has(mode)) return this.viewCache.get(mode);
    let v = null;
    if (this.q) {
      if (mode === 'final') v = stateView(this.q);
      else if (!this.noisy && !this.hasReset) v = stateView(this.runQuantum(false, this.seed).st);
      else if (this.q.n <= DENSITY_MAX_QUBITS) {
        // A mixed state has no single phase per basis state, so mixed views carry phases: null.
        const rho = this.runDensity();
        v = { n: this.q.n, probs: rho.probs(), phases: null, vectors: [...Array(this.q.n).keys()].map((k) => rho.bloch(k)), mixed: true, exact: true };
      } else {
        const n = this.q.n, N = 1 << n;
        const K = Math.max(8, Math.min(64, Math.floor(4e6 / (N * (this.qOpCount + 2) * 4))));
        const probs = new Float64Array(N), vectors = Array.from({ length: n }, () => [0, 0, 0]);
        for (let t = 0; t < K; t++) {
          const st = this.runQuantum(false, (this.seed + t * 7919) >>> 0).st;
          for (let i = 0; i < N; i++) probs[i] += (st.re[i] ** 2 + st.im[i] ** 2) / K;
          for (let k = 0; k < n; k++) { const b = st.bloch(k); for (let j = 0; j < 3; j++) vectors[k][j] += b[j] / K; }
        }
        v = { n, probs, phases: null, vectors, mixed: true, trajectories: K };
      }
      v.names = this.qNames;
    }
    this.viewCache.set(mode, v);
    return v;
  }

  // ----- helpers that run many evaluations and restore the current state afterwards -----
  _save() {
    return {
      outs: new Map([...this.outs].map(([k, v]) => [k, v.slice()])),
      states: new Map(this.c.nodes.map((n) => [n.id, structuredClone(n.state)])),
      rolls: new Map(this.rolls),
      seed: this.seed,
      settled: this.settled,
    };
  }

  _restore(s) {
    this.outs = new Map([...s.outs].map(([k, v]) => [k, v.slice()]));
    for (const n of this.c.nodes) n.state = structuredClone(s.states.get(n.id) || {});
    this.rolls = new Map(s.rolls);
    this.seed = s.seed;
    this.settled = s.settled;
  }

  shots(N = 1024) {
    const meas = this.c.nodes.filter((n) => GATES[n.type]?.measure).sort(byPos);
    if (!meas.length) return null;
    const saved = this._save();
    const hist = new Map();
    for (let s = 0; s < N; s++) {
      this._restore(saved);
      this.reroll();
      this.evaluate();
      const key = meas.map((m) => this.outs.get(m.id)[1]).join('');
      hist.set(key, (hist.get(key) || 0) + 1);
    }
    this._restore(saved);
    this.evaluate();
    return { N, labels: meas.map((m, i) => m.props.label || `m${i}`), hist, theory: this.theory(meas) };
  }

  /**
   * Exact outcome distribution, when it can be read off the final state: every measurement is terminal,
   * in the Z basis, and nothing classical feeds back into the quantum part. Includes noise and readout error.
   */
  theory(meas) {
    const ids = new Set(meas.map((m) => m.id));
    if (this.c.wires.some((w) => ids.has(w.from.node) && w.from.port === 0)) return { reason: 'a measured qubit keeps going (mid-circuit measurement)' };
    if (meas.some((m) => (m.props.basis || 'Z') !== 'Z')) return { reason: 'X/Y-basis measurements' };
    if (this.c.nodes.some((n) => n.props.cond && GATES[n.type]?.q)) return { reason: 'classically conditioned gates' };
    const v = this.view('unitary');
    if (!v) return { reason: 'no qubits' };
    const qubits = meas.map((m) => this.measures.get(m.id)?.qubit);
    if (qubits.some((q) => q === undefined)) return { reason: 'an unconnected Measure node' };
    let dist = new Map();
    v.probs.forEach((p, i) => {
      if (p < 1e-12) return;
      const key = qubits.map((q) => (i >> q) & 1).join('');
      dist.set(key, (dist.get(key) || 0) + p);
    });
    const r = this.settings.readout;
    if (r > 0) {
      for (let b = 0; b < meas.length; b++) {
        const nd = new Map();
        for (const [k, p] of dist) {
          const f = k.slice(0, b) + (k[b] === '1' ? '0' : '1') + k.slice(b + 1);
          nd.set(k, (nd.get(k) || 0) + p * (1 - r));
          nd.set(f, (nd.get(f) || 0) + p * r);
        }
        dist = nd;
      }
    }
    return { dist, exact: !!v.exact || !v.mixed };
  }

  truthTable() {
    const ins = this.c.nodes.filter((n) => n.type === 'INPUT').sort(byPos);
    const outs = this.c.nodes.filter((n) => n.type === 'OUTPUT').sort(byPos);
    if (!ins.length || !outs.length) return { error: 'Add at least one Switch and one LED to build a truth table.' };
    if (ins.length > 10) return { error: 'Truth tables are limited to 10 switches.' };
    const saved = this._save();
    const savedVals = ins.map((n) => n.props.value);
    const rows = [];
    for (let m = 0; m < 1 << ins.length; m++) {
      this._restore(saved);
      const iv = ins.map((_, i) => (m >> (ins.length - 1 - i)) & 1);
      ins.forEach((n, i) => (n.props.value = !!iv[i]));
      this.evaluate();
      rows.push({ ins: iv, outs: outs.map((o) => this.read(o.id, 0)) });
    }
    ins.forEach((n, i) => (n.props.value = savedVals[i]));
    this._restore(saved);
    this.viewCache.clear();
    const hasState = this.c.nodes.some((n) => n.type === 'DFF' || n.type === 'MEASURE');
    return { inNames: ins.map(nodeTitle), outNames: outs.map(nodeTitle), rows, hasState };
  }

  /** Boolean expression feeding input `port` of node `id`. */
  expression(id, port, depth = 0, seen = new Set()) {
    const s = this.inWire.get(id + ':' + port);
    if (!s) return '0';
    const n = this.c.nodes.find((x) => x.id === s.node);
    if (!n) return '?';
    if (depth > 12 || seen.has(n.id)) return `${nodeTitle(n)}′`;
    const next = new Set(seen).add(n.id);
    const sub = (i) => this.expression(n.id, i, depth + 1, next);
    const L = this.L.get(n.id);
    const all = () => L.ins.map((_, i) => sub(i));
    const wrap = (a, op) => `(${a.join(` ${op} `)})`;
    switch (n.type) {
      case 'INPUT': case 'BUTTON': case 'CLOCK': return n.props.label || nodeTitle(n);
      case 'AND': return wrap(all(), '·');
      case 'OR': return wrap(all(), '+');
      case 'XOR': return wrap(all(), '⊕');
      case 'NAND': return `¬${wrap(all(), '·')}`;
      case 'NOR': return `¬${wrap(all(), '+')}`;
      case 'XNOR': return `¬${wrap(all(), '⊕')}`;
      case 'NOT': return `¬${sub(0)}`;
      case 'BUF': return sub(0);
      case 'MUX': return `(${sub(2)} ? ${sub(1)} : ${sub(0)})`;
      case 'DFF': return s.port === 0 ? `Q[${nodeTitle(n)}]` : `¬Q[${nodeTitle(n)}]`;
      case 'MEASURE': {
        const m = this.measures.get(n.id);
        return `M${m && m.basis !== 'Z' ? m.basis : ''}(${m ? 'q' + m.qubit : '?'})`;
      }
      default: return nodeTitle(n);
    }
  }
}

/** Probabilities, phases (global phase removed) and Bloch vectors of a pure state. */
function stateView(st) {
  const probs = st.probs(), phases = st.phases();
  let mi = 0;
  for (let i = 1; i < probs.length; i++) if (probs[i] > probs[mi] + 1e-9) mi = i;
  const g = phases[mi];
  for (let i = 0; i < phases.length; i++) phases[i] -= g;
  return { n: st.n, probs, phases, vectors: [...Array(st.n).keys()].map((k) => st.bloch(k)), mixed: false };
}
