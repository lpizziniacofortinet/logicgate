// Tests for the hybrid simulator (js/sim.js), mostly through the built-in example circuits.
import { test, assert, near, eq, load } from './harness.js';
import { EXAMPLES } from '../js/examples.js';
import { sanitizeProps, defaultProps } from '../js/gates.js';
import { sanitizeSettings } from '../js/sim.js';

const example = (id) => {
  const ex = EXAMPLES.find((e) => e.id === id);
  if (!ex) throw new Error('no example ' + id);
  return { ...ex.build(), settings: ex.settings };
};

/** Tiny circuit builder for hand-made test circuits. */
function circuit(fn) {
  const nodes = [], wires = [];
  let id = 1;
  const add = (type, x, y, props = {}) => { const n = { id: 'n' + id++, type, x, y, props }; nodes.push(n); return n.id; };
  const wire = (a, ap, b, bp) => wires.push({ id: 'w' + id++, from: { node: a, port: ap }, to: { node: b, port: bp } });
  fn(add, wire);
  return { nodes, wires };
}

function shotsOf(sim, N) {
  const r = sim.shots(N);
  return { ...r, freq: (k) => (r.hist.get(k) || 0) / N };
}

test('every built-in example loads and evaluates without wiring errors', () => {
  for (const ex of EXAMPLES) {
    const { sim } = load({ ...ex.build(), settings: ex.settings });
    eq([...sim.errors.values()], [], ex.id);
    assert(!sim.unstable, ex.id + ' is unstable');
  }
});

test('half adder and full adder truth tables do binary addition', () => {
  const half = load(example('half-adder')).sim.truthTable();
  eq(half.inNames, ['A', 'B']); eq(half.outNames, ['Sum', 'Carry']);
  for (const { ins: [a, b], outs: [s, c] } of half.rows) eq([s, c], [(a + b) & 1, (a + b) >> 1], `${a}+${b}`);

  const full = load(example('full-adder')).sim.truthTable();
  eq(full.rows.length, 8);
  for (const { ins: [a, b, ci], outs: [s, co] } of full.rows) eq([s, co], [(a + b + ci) & 1, (a + b + ci) >> 1], `${a}+${b}+${ci}`);
});

test('truth table leaves the switches as they were', () => {
  const { sim, byLabel } = load(example('half-adder'));
  byLabel('A').props.value = true;
  sim.evaluate();
  sim.truthTable();
  eq(byLabel('A').props.value, true);
  eq(sim.read(byLabel('Sum').id, 0), 1);
});

test('boolean expression of an LED', () => {
  const { sim, byLabel } = load(example('half-adder'));
  eq(sim.expression(byLabel('Carry').id, 0), '(A · B)');
  eq(sim.expression(byLabel('Sum').id, 0), '(A ⊕ B)');
});

test('SR latch sets, resets and remembers', () => {
  const { sim, byLabel } = load(example('sr-latch'));
  const R = byLabel('R (reset)'), S = byLabel('S (set)');
  const q = () => [sim.read(byLabel('Q').id, 0), sim.read(byLabel('Q̄').id, 0)];
  const press = (b, v) => { b.state.pressed = v; sim.evaluate(); };
  press(S, true); eq(q(), [1, 0], 'set');
  press(S, false); eq(q(), [1, 0], 'hold 1');
  press(R, true); eq(q(), [0, 1], 'reset');
  press(R, false); eq(q(), [0, 1], 'hold 0');
});

test('a ring of three NOT gates is flagged as oscillating', () => {
  const { sim } = load(circuit((add, w) => {
    const a = add('NOT', 0, 0), b = add('NOT', 100, 0), c = add('NOT', 200, 0);
    w(a, 0, b, 0); w(b, 0, c, 0); w(c, 0, a, 0);
  }));
  assert(sim.unstable, 'expected unstable');
});

test('4-bit ripple counter counts 0 → F and wraps', () => {
  const { sim, byLabel } = load(example('counter'));
  const d = byLabel('count');
  const value = () => [0, 1, 2, 3].reduce((v, i) => v | (sim.read(d.id, i) << i), 0);
  const seen = [value()];
  for (let t = 0; t < 80; t++) {
    sim.tick++; sim.update();
    if (value() !== seen.at(-1)) seen.push(value());
  }
  for (let i = 1; i < seen.length; i++) eq(seen[i], (seen[i - 1] + 1) & 15, `step ${i} in ${seen}`);
  assert(seen.length >= 18, 'counter wrapped around: ' + seen);
});

test('gate-delay timing shows the edge-detector hazard; ideal timing hides it', () => {
  const pulses = (timing) => {
    const { sim, byLabel } = load(example('edge-detector'), { timing });
    const led = byLabel('pulse');
    let high = 0, edges = 0, prev = 0;
    for (let t = 0; t < 64; t++) {
      sim.tick++; sim.update();
      const v = sim.read(led.id, 0);
      high += v; if (v && !prev) edges++; prev = v;
    }
    return { high, edges };
  };
  const delay = pulses('delay');
  eq(delay.edges, 4, 'one pulse per rising edge (period 8 → 4 rising edges in 64 ticks)');
  eq(delay.high, 4 * 3, 'each pulse lasts the three-gate delay');
  eq(pulses('ideal').high, 0, 'no glitch with zero delay');
});

test('Bell parity: random bits, but the parity LED never lights', () => {
  const { sim, byLabel } = load(example('bell-parity'));
  const seen = new Set();
  for (let s = 0; s < 200; s++) {
    sim.reroll(); sim.evaluate();
    eq(sim.read(byLabel('parity').id, 0), 0, 'parity');
    seen.add(sim.read(byLabel('m0', 'OUTPUT').id, 0));
  }
  eq([...seen].sort(), [0, 1], 'both outcomes occur');
});

test('GHZ: only 000 and 111, matching the exact prediction', () => {
  const { sim } = load(example('ghz'));
  const r = shotsOf(sim, 2000);
  eq([...r.hist.keys()].sort(), ['000', '111']);
  near(r.freq('000'), 0.5, 0.05, '000 frequency');
  assert(r.theory.exact, 'exact prediction expected');
  near([r.theory.dist.get('000'), r.theory.dist.get('111')], [0.5, 0.5], 1e-12, 'theory');
});

test('quantum RNG: uniform exact prediction over 16 outcomes', () => {
  const { sim } = load(example('qrng'));
  const r = shotsOf(sim, 64);
  eq(r.theory.dist.size, 16);
  for (const p of r.theory.dist.values()) near(p, 1 / 16, 1e-12);
});

test('noisy Bell pair: prediction includes noise and agrees with the shots', () => {
  const { sim } = load(example('noisy-bell'));
  const r = shotsOf(sim, 4000);
  const dist = r.theory.dist;
  near([...dist.values()].reduce((a, b) => a + b, 0), 1, 1e-9, 'distribution sums to 1');
  assert(dist.get('01') > 0.01 && dist.get('10') > 0.01, 'noise allows 01/10');
  for (const k of ['00', '01', '10', '11']) near(r.freq(k), dist.get(k) || 0, 0.035, 'frequency of ' + k);
});

test('noise-free prediction is not affected by an unrelated stored seed', () => {
  const { sim } = load(example('bell'));
  const a = sim.view('unitary').probs;
  sim.reroll(); sim.evaluate();
  near(sim.view('unitary').probs, a, 1e-12);
});

test('teleportation: q2 always ends up in ψ, whatever m0 and m1 are', () => {
  const { sim } = load(example('teleport'));
  const ry = (70 * Math.PI) / 180, rz = (60 * Math.PI) / 180;
  const psi = [Math.sin(ry) * Math.cos(rz), Math.sin(ry) * Math.sin(rz), Math.cos(ry)];
  const outcomes = new Set();
  for (let s = 0; s < 60; s++) {
    sim.reroll(); sim.evaluate();
    near(sim.q.bloch(2), psi, 1e-9, 'shot ' + s);
    outcomes.add([...sim.measures.values()].map((m) => m.outcome).join(''));
  }
  eq(outcomes.size, 4, 'all four measurement outcomes seen');
  assert(sim.theory(sim.c.nodes.filter((n) => n.type === 'MEASURE')).reason, 'no exact prediction with c-if gates');
});

test('Deutsch: the LED says "balanced" exactly when b1 = 1, every shot', () => {
  const { sim, byLabel } = load(example('deutsch'));
  for (const b0 of [false, true]) for (const b1 of [false, true]) {
    byLabel('b0 (constant)').props.value = b0;
    byLabel('b1 (x-term)').props.value = b1;
    for (let s = 0; s < 20; s++) {
      sim.reroll(); sim.evaluate();
      eq(sim.read(byLabel('balanced').id, 0), b1 ? 1 : 0, `b0=${+b0} b1=${+b1}`);
    }
  }
});

test('wiring errors are reported on the offending node', () => {
  const twice = load(circuit((add, w) => {
    const q = add('QUBIT', 0, 0), cx = add('CNOT', 100, 0);
    w(q, 0, cx, 0); w(q, 0, cx, 1);
  }));
  eq([...twice.sim.errors.values()], ['The same qubit enters twice']);

  const half = load(circuit((add, w) => {
    const q = add('QUBIT', 0, 0), cx = add('CNOT', 100, 0);
    w(q, 0, cx, 0);
  }));
  eq([...half.sim.errors.values()], ['Connect every qubit input']);

  const many = load(circuit((add) => { for (let i = 0; i < 17; i++) add('QUBIT', 0, i * 48); }));
  eq(many.sim.errors.size, 17);
  assert([...many.sim.errors.values()][0].startsWith('Too many qubits'));
});

test('X- and Y-basis measurements of |+⟩ and |+i⟩ are deterministic', () => {
  for (const [init, basis] of [['+', 'X'], ['+i', 'Y'], ['0', 'Z']]) {
    const { sim } = load(circuit((add, w) => {
      const q = add('QUBIT', 0, 0, { init }), m = add('MEASURE', 100, 0, { basis });
      w(q, 0, m, 0);
    }));
    for (let s = 0; s < 20; s++) {
      sim.reroll(); sim.evaluate();
      eq([...sim.measures.values()][0].outcome, 0, `${init} in ${basis}`);
    }
  }
});

test('Reset returns a qubit to |0⟩', () => {
  const { sim } = load(circuit((add, w) => {
    const q = add('QUBIT', 0, 0, { init: '1' }), r = add('RESET', 100, 0), m = add('MEASURE', 200, 0);
    w(q, 0, r, 0); w(r, 0, m, 0);
  }));
  for (let s = 0; s < 10; s++) { sim.reroll(); sim.evaluate(); eq([...sim.measures.values()][0].outcome, 0); }
  near(sim.view('unitary').probs, [1, 0], 1e-12, 'exact view');
});

test('sanitizeProps keeps only declared, well-typed props from a circuit file', () => {
  const evil = '"><img src=x onerror=alert(1)>';
  eq(sanitizeProps('CLOCK', { period: evil, label: 7, onclick: 'x' }), { period: 2, label: '7' }, 'clock');
  eq(sanitizeProps('CLOCK', { period: '1e9' }), { period: 64 }, 'clamped');
  eq(sanitizeProps('MEASURE', { basis: '<b>' }), { basis: 'Z' }, 'bad select falls back to default');
  eq(sanitizeProps('MEASURE', { basis: 'X' }), { basis: 'X' });
  eq(sanitizeProps('QUBIT', { init: 1 }), { init: '1' }, 'numeric init from old files');
  eq(sanitizeProps('RY', { theta: '45.5', cond: 'yes' }), { theta: 45.5, cond: true });
  eq(sanitizeProps('AND', { inputs: 3.7 }), { inputs: 4 });
  eq(sanitizeProps('OUTPUT', null), { color: 'cyan' });
  eq(sanitizeProps('OUTPUT', { color: 'red;background:url(x)' }), { color: 'cyan' });
});

test('every built-in example survives sanitizeProps unchanged', () => {
  for (const ex of EXAMPLES) for (const n of ex.build().nodes) {
    const want = { ...defaultProps(n.type), ...n.props };
    eq(sanitizeProps(n.type, n.props), want, `${ex.id} ${n.type}`);
  }
});

test('sanitizeSettings clamps noise rates and rejects unknown timing', () => {
  eq(sanitizeSettings({ timing: '<x>', p1: 5, p2: -1, damp: 'abc', readout: '0.1', evil: 1 }),
    { timing: 'ideal', p1: 1, p2: 0, damp: 0, readout: 0.1 });
  eq(sanitizeSettings(undefined), { timing: 'ideal', p1: 0, p2: 0, damp: 0, readout: 0 });
  eq(sanitizeSettings({ timing: 'delay' }).timing, 'delay');
});

test('ideal timing: a glitch that only exists mid-relaxation does not clock a flip-flop (#5)', () => {
  // CLK = S · ¬S is always 0 once settled. Gate order (left → right) is DFF, AND, NOT, so during
  // Gauss–Seidel relaxation the AND briefly sees S = 1 with a stale ¬S = 1.
  const { sim, byLabel, circuit: c } = load(circuit((add, w) => {
    const s = add('INPUT', 0, 100, { label: 'S' }), one = add('INPUT', 0, 0, { label: 'one', value: true });
    const ff = add('DFF', 100, 0, { label: 'ff' }), and = add('AND', 200, 100), not = add('NOT', 300, 160);
    const q = add('OUTPUT', 400, 0, { label: 'Q' });
    w(one, 0, ff, 0); w(and, 0, ff, 1); w(s, 0, and, 0); w(not, 0, and, 1); w(s, 0, not, 0); w(ff, 0, q, 0);
  }));
  for (let k = 0; k < 4; k++) {
    byLabel('S').props.value = !byLabel('S').props.value;
    sim.evaluate();
    eq(sim.read(byLabel('Q').id, 0), 0, `toggle ${k + 1}: Q must stay 0`);
  }
  assert(c.nodes.length === 6);
});

test('ideal timing: a real edge from combinational logic still clocks the flip-flop', () => {
  // Gated clock CLK = EN · C, AND placed to the right of the DFF.
  const { sim, byLabel } = load(circuit((add, w) => {
    const d = add('INPUT', 0, 0, { label: 'D', value: true }), en = add('INPUT', 0, 100, { label: 'EN' }), c = add('INPUT', 0, 200, { label: 'C', value: true });
    const ff = add('DFF', 100, 0), and = add('AND', 200, 100), q = add('OUTPUT', 400, 0, { label: 'Q' });
    w(d, 0, ff, 0); w(and, 0, ff, 1); w(en, 0, and, 0); w(c, 0, and, 1); w(ff, 0, q, 0);
  }));
  eq(sim.read(byLabel('Q').id, 0), 0, 'no edge yet');
  byLabel('EN').props.value = true; sim.evaluate();
  eq(sim.read(byLabel('Q').id, 0), 1, 'EN rising while C = 1 is a rising edge of the gated clock');
  byLabel('D').props.value = false; sim.evaluate(); sim.evaluate();
  eq(sim.read(byLabel('Q').id, 0), 1, 'no new edge: Q holds');
});

test('mixed-state views carry no phases; pure views still do (#6)', () => {
  const noisy = load(example('noisy-bell')).sim.view('unitary');
  assert(noisy.mixed && noisy.exact, 'noisy Bell pair is an exact mixed view');
  eq(noisy.phases, null, 'no phases for a mixed state');

  const reset = load(circuit((add, w) => {
    const q = add('QUBIT', 0, 0, { init: '+' }), r = add('RESET', 100, 0);
    w(q, 0, r, 0);
  })).sim.view('unitary');
  eq(reset.phases, null, 'Reset makes the view mixed');

  const big = load(circuit((add, w) => {
    for (let i = 0; i < 9; i++) { const q = add('QUBIT', 0, i * 48), h = add('H', 100, i * 48); w(q, 0, h, 0); }
  }), { p1: 0.05 }).sim.view('unitary');
  assert(big.trajectories > 0, 'more than 8 qubits uses trajectories');
  eq(big.phases, null, 'no phases for a trajectory average either');

  const pure = load(example('bell')).sim.view('unitary');
  assert(!pure.mixed && pure.phases instanceof Float64Array, 'noiseless view keeps phases');
});
