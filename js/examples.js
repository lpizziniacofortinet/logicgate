// Built-in example circuits. Quantum nodes sit on "rails" 48px apart so their ports line up.
const R = (r) => 40 + 48 * r;

function build(fn) {
  const nodes = [], wires = [];
  let id = 1;
  const add = (type, x, y, props = {}) => { const n = { id: 'n' + id++, type, x, y, props }; nodes.push(n); return n.id; };
  const wire = (a, ap, b, bp) => wires.push({ id: 'w' + id++, from: { node: a, port: ap }, to: { node: b, port: bp } });
  fn(add, wire);
  return { nodes, wires };
}

export const EXAMPLES = [
  {
    id: 'bell-parity', cat: 'Hybrid', name: 'Entanglement parity check', tab: 'bloch', view: 'unitary',
    desc: 'A Bell pair is measured and the two classical bits feed an XOR gate. Press Shot many times: the bits are random, but the parity LED never lights — the qubits are perfectly correlated.',
    build: () => build((add, w) => {
      const q0 = add('QUBIT', 40, R(0)), q1 = add('QUBIT', 40, R(1));
      const h = add('H', 170, R(0));
      const cx = add('CNOT', 260, R(0));
      const m0 = add('MEASURE', 350, R(0), { label: 'm0' }), m1 = add('MEASURE', 440, R(1), { label: 'm1' });
      const x = add('XOR', 560, 232, { inputs: 2 });
      const l0 = add('OUTPUT', 420, 300, { label: 'm0', color: 'cyan' });
      const l1 = add('OUTPUT', 500, 300, { label: 'm1', color: 'violet' });
      const lp = add('OUTPUT', 720, 232, { label: 'parity', color: 'amber' });
      w(q0, 0, h, 0); w(h, 0, cx, 0); w(q1, 0, cx, 1);
      w(cx, 0, m0, 0); w(cx, 1, m1, 0);
      w(m0, 1, x, 0); w(m1, 1, x, 1); w(x, 0, lp, 0);
      w(m0, 1, l0, 0); w(m1, 1, l1, 0);
    }),
  },
  {
    id: 'half-adder', cat: 'Classical', name: 'Half adder', tab: 'truth',
    desc: 'Adds two bits: Sum = A ⊕ B, Carry = A · B. Click the switches to try it, or open the Truth table tab.',
    build: () => build((add, w) => {
      const a = add('INPUT', 40, 40, { label: 'A' }), b = add('INPUT', 40, 140, { label: 'B' });
      const x = add('XOR', 220, 34), n = add('AND', 220, 134);
      const s = add('OUTPUT', 400, 34, { label: 'Sum', color: 'cyan' }), c = add('OUTPUT', 400, 134, { label: 'Carry', color: 'amber' });
      w(a, 0, x, 0); w(b, 0, x, 1); w(a, 0, n, 0); w(b, 0, n, 1); w(x, 0, s, 0); w(n, 0, c, 0);
    }),
  },
  {
    id: 'full-adder', cat: 'Classical', name: 'Full adder', tab: 'truth',
    desc: 'Two half adders and an OR gate: adds A + B + Carry-in.',
    build: () => build((add, w) => {
      const a = add('INPUT', 40, 40, { label: 'A' }), b = add('INPUT', 40, 120, { label: 'B' }), ci = add('INPUT', 40, 220, { label: 'Cin' });
      const x1 = add('XOR', 200, 56), x2 = add('XOR', 380, 120), a1 = add('AND', 200, 280), a2 = add('AND', 380, 216), o = add('OR', 540, 248);
      const s = add('OUTPUT', 560, 120, { label: 'Sum', color: 'cyan' }), co = add('OUTPUT', 700, 248, { label: 'Cout', color: 'amber' });
      w(a, 0, x1, 0); w(b, 0, x1, 1); w(x1, 0, x2, 0); w(ci, 0, x2, 1); w(x2, 0, s, 0);
      w(a, 0, a1, 0); w(b, 0, a1, 1); w(x1, 0, a2, 0); w(ci, 0, a2, 1);
      w(a2, 0, o, 0); w(a1, 0, o, 1); w(o, 0, co, 0);
    }),
  },
  {
    id: 'sr-latch', cat: 'Classical', name: 'SR latch (memory)', tab: 'analyzer',
    desc: 'Two cross-coupled NOR gates remember one bit. Pulse S to set Q, pulse R to reset it. Watch it in the Logic analyzer.',
    build: () => build((add, w) => {
      const r = add('BUTTON', 40, 40, { label: 'R (reset)' }), s = add('BUTTON', 40, 220, { label: 'S (set)' });
      const n1 = add('NOR', 240, 34), n2 = add('NOR', 240, 210);
      const q = add('OUTPUT', 420, 34, { label: 'Q', color: 'green' }), qn = add('OUTPUT', 420, 210, { label: 'Q̄', color: 'red' });
      w(r, 0, n1, 0); w(n2, 0, n1, 1); w(n1, 0, n2, 0); w(s, 0, n2, 1);
      w(n1, 0, q, 0); w(n2, 0, qn, 0);
    }),
  },
  {
    id: 'counter', cat: 'Classical', name: '4-bit ripple counter', tab: 'analyzer', run: true,
    desc: 'A clock drives four D flip-flops wired as toggles; the hex display counts 0 → F. The simulation starts running automatically.',
    build: () => build((add, w) => {
      const clk = add('CLOCK', 40, 104, { label: 'CLK', period: 2 });
      const f = [0, 1, 2, 3].map((i) => add('DFF', 200 + i * 150, 80, { label: 'b' + i }));
      const d = add('DISPLAY', 820, 60, { label: 'count' });
      const colors = ['cyan', 'green', 'amber', 'pink'];
      f.forEach((ff, i) => {
        w(ff, 1, ff, 0);
        w(i === 0 ? clk : f[i - 1], i === 0 ? 0 : 1, ff, 1);
        w(ff, 0, d, i);
        const l = add('OUTPUT', 218 + i * 150, 230, { label: 'Q' + i, color: colors[i] });
        w(ff, 0, l, 0);
      });
    }),
  },
  {
    id: 'edge-detector', cat: 'Classical', name: 'Edge detector (gate-delay hazard)', tab: 'analyzer', run: true,
    settings: { timing: 'delay' },
    desc: 'Runs in Gate-delay mode. CLK · ¬CLK should always be 0, but the inverted path is three gates slow, so every rising edge produces a short pulse. Real circuits use this “hazard” on purpose as an edge detector. Switch Simulation → Ideal and the pulse disappears.',
    build: () => build((add, w) => {
      const clk = add('CLOCK', 40, 100, { label: 'CLK', period: 8 });
      const n = add('NOT', 190, 98), b1 = add('BUF', 310, 98), b2 = add('BUF', 430, 98);
      const a = add('AND', 580, 92);
      const led = add('OUTPUT', 740, 92, { label: 'pulse', color: 'amber' });
      const nl = add('OUTPUT', 560, 220, { label: '¬CLK (delayed)', color: 'violet' });
      w(clk, 0, n, 0); w(n, 0, b1, 0); w(b1, 0, b2, 0); w(b2, 0, a, 1); w(clk, 0, a, 0); w(a, 0, led, 0); w(b2, 0, nl, 0);
    }),
  },
  {
    id: 'noisy-bell', cat: 'Quantum', name: 'Noisy Bell pair (decoherence)', tab: 'shots', view: 'unitary',
    settings: { p1: 0.01, p2: 0.06, damp: 0.04, readout: 0.03 },
    desc: 'The Bell pair again, on simulated noisy hardware. The histogram now shows forbidden 01/10 outcomes, and the dashed lines show the exact prediction including noise. On the Bloch tab the noise-averaged state is no longer perfectly entangled. Play with the sliders under Simulation.',
    build: () => build((add, w) => {
      const q0 = add('QUBIT', 40, R(0)), q1 = add('QUBIT', 40, R(1));
      const h = add('H', 170, R(0)), cx = add('CNOT', 260, R(0));
      const m0 = add('MEASURE', 360, R(0)), m1 = add('MEASURE', 450, R(1));
      w(q0, 0, h, 0); w(h, 0, cx, 0); w(q1, 0, cx, 1); w(cx, 0, m0, 0); w(cx, 1, m1, 0);
      w(m0, 1, add('OUTPUT', 360, 220, { label: 'm0', color: 'violet' }), 0);
      w(m1, 1, add('OUTPUT', 450, 220, { label: 'm1', color: 'violet' }), 0);
    }),
  },
  {
    id: 'bell', cat: 'Quantum', name: 'Bell state', tab: 'city', view: 'unitary',
    desc: 'H + CNOT produce (|00⟩ + |11⟩)/√2. The State city shows two equal bars; on the Bloch spheres both arrows vanish into the centre — the hallmark of maximal entanglement.',
    build: () => build((add, w) => {
      const q0 = add('QUBIT', 40, R(0)), q1 = add('QUBIT', 40, R(1));
      const h = add('H', 170, R(0)), cx = add('CNOT', 260, R(0));
      const m0 = add('MEASURE', 360, R(0)), m1 = add('MEASURE', 450, R(1));
      const l0 = add('OUTPUT', 360, 220, { label: 'm0', color: 'violet' }), l1 = add('OUTPUT', 450, 220, { label: 'm1', color: 'violet' });
      w(q0, 0, h, 0); w(h, 0, cx, 0); w(q1, 0, cx, 1); w(cx, 0, m0, 0); w(cx, 1, m1, 0); w(m0, 1, l0, 0); w(m1, 1, l1, 0);
    }),
  },
  {
    id: 'ghz', cat: 'Quantum', name: 'GHZ state (3 qubits)', tab: 'city', view: 'unitary',
    desc: '(|000⟩ + |111⟩)/√2: three qubits that are all-or-nothing correlated.',
    build: () => build((add, w) => {
      const q = [0, 1, 2].map((r) => add('QUBIT', 40, R(r)));
      const h = add('H', 170, R(0)), c1 = add('CNOT', 260, R(0)), c2 = add('CNOT', 340, R(1));
      w(q[0], 0, h, 0); w(h, 0, c1, 0); w(q[1], 0, c1, 1); w(c1, 1, c2, 0); w(q[2], 0, c2, 1);
      const ms = [add('MEASURE', 440, R(0)), add('MEASURE', 520, R(1)), add('MEASURE', 440, R(2) + 8)];
      w(c1, 0, ms[0], 0); w(c2, 0, ms[1], 0); w(c2, 1, ms[2], 0);
      ms.forEach((m, i) => w(m, 1, add('OUTPUT', 620 + i * 70, 250, { label: 'm' + i, color: 'violet' }), 0));
    }),
  },
  {
    id: 'teleport', cat: 'Hybrid', name: 'Quantum teleportation', tab: 'bloch', view: 'final',
    desc: 'The state ψ prepared on q0 (Ry, Rz) is teleported to q2 using a Bell pair, two measurements and two classically-conditioned gates. Press Shot: m0/m1 change randomly, yet q2’s Bloch vector always equals ψ. Tweak the Ry/Rz angles in the inspector.',
    build: () => build((add, w) => {
      const q0 = add('QUBIT', 40, R(0), { label: 'ψ' }), q1 = add('QUBIT', 40, R(1)), q2 = add('QUBIT', 40, R(2));
      const ry = add('RY', 160, R(0), { theta: 70 }), rz = add('RZ', 230, R(0), { theta: 60 });
      const h1 = add('H', 160, R(1)), c12 = add('CNOT', 230, R(1));
      const c01 = add('CNOT', 320, R(0)), h0 = add('H', 400, R(0));
      const m1 = add('MEASURE', 480, R(1), { label: 'm1' }), m0 = add('MEASURE', 560, R(0), { label: 'm0' });
      const xc = add('X', 660, R(2), { cond: true }), zc = add('Z', 740, R(2), { cond: true });
      w(q0, 0, ry, 0); w(ry, 0, rz, 0); w(q1, 0, h1, 0); w(h1, 0, c12, 0); w(q2, 0, c12, 1);
      w(rz, 0, c01, 0); w(c12, 0, c01, 1); w(c01, 0, h0, 0); w(h0, 0, m0, 0); w(c01, 1, m1, 0);
      w(c12, 1, xc, 0); w(xc, 0, zc, 0);
      w(m1, 1, xc, 1); w(m0, 1, zc, 1);
      w(m0, 1, add('OUTPUT', 600, 260, { label: 'm0', color: 'cyan' }), 0);
      w(m1, 1, add('OUTPUT', 500, 260, { label: 'm1', color: 'cyan' }), 0);
    }),
  },
  {
    id: 'deutsch', cat: 'Hybrid', name: 'Deutsch algorithm', tab: 'bloch', view: 'final',
    desc: 'Switches choose the oracle f(x) = b0 ⊕ (b1·x). One quantum query decides whether f is constant or balanced: the LED lights exactly when b1 = 1 (balanced), every single shot.',
    build: () => build((add, w) => {
      const b1 = add('INPUT', 40, 230, { label: 'b1 (x-term)' }), b0 = add('INPUT', 40, 310, { label: 'b0 (constant)' });
      const q0 = add('QUBIT', 40, R(0), { init: '0' }), q1 = add('QUBIT', 40, R(1), { init: '1' });
      const h0 = add('H', 170, R(0)), h1 = add('H', 170, R(1));
      const cx = add('CNOT', 270, R(0), { cond: true }), x = add('X', 350, R(1), { cond: true });
      const h2 = add('H', 430, R(0)), m = add('MEASURE', 510, R(0));
      const led = add('OUTPUT', 620, 140, { label: 'balanced', color: 'green' });
      w(q0, 0, h0, 0); w(q1, 0, h1, 0); w(h0, 0, cx, 0); w(h1, 0, cx, 1); w(cx, 1, x, 0); w(cx, 0, h2, 0); w(h2, 0, m, 0);
      w(b1, 0, cx, 2); w(b0, 0, x, 1); w(m, 1, led, 0);
    }),
  },
  {
    id: 'qrng', cat: 'Hybrid', name: 'Quantum random hex digit', tab: 'shots',
    desc: 'Four qubits in superposition are measured into a hex display. Every Shot gives a truly uniform random digit; run 1024 shots for the histogram.',
    build: () => build((add, w) => {
      const d = add('DISPLAY', 560, 60, { label: 'random' });
      [0, 1, 2, 3].forEach((r) => {
        const q = add('QUBIT', 40, R(r)), h = add('H', 170, R(r));
        const m = add('MEASURE', 270 + (r % 2) * 90, R(r) + (r > 1 ? 16 : 0), { label: 'm' + r });
        w(q, 0, h, 0); w(h, 0, m, 0); w(m, 1, d, r);
      });
    }),
  },
];
