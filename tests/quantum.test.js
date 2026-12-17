// Unit tests for the state-vector and density-matrix simulators (js/quantum.js).
import { test, assert, near, eq } from './harness.js';
import { QState, DensityMatrix, MAT, prepare, mulberry32 } from '../js/quantum.js';

const S2 = Math.SQRT1_2;

function matsToCheck() {
  const out = [];
  for (const [k, m] of Object.entries(MAT)) {
    if (typeof m === 'function') for (const t of [0, 0.3, Math.PI / 2, 2.1, Math.PI, -1.7]) out.push([`${k}(${t})`, m(t)]);
    else out.push([k, m]);
  }
  return out;
}

/** M† M for a flattened 2x2 complex matrix [a, b; c, d]. */
function daggerTimes(m) {
  const [ar, ai, br, bi, cr, ci, dr, di] = m;
  // columns u = (a, c), v = (b, d); M†M = [[u·u, u·v], [v·u, v·v]] with conjugate-linear first argument
  const dot = (xr, xi, yr, yi, zr, zi, wr, wi) => [xr * zr + xi * zi + yr * wr + yi * wi, xr * zi - xi * zr + yr * wi - yi * wr];
  return [...dot(ar, ai, cr, ci, ar, ai, cr, ci), ...dot(ar, ai, cr, ci, br, bi, dr, di),
    ...dot(br, bi, dr, di, ar, ai, cr, ci), ...dot(br, bi, dr, di, br, bi, dr, di)];
}

test('every gate matrix is unitary', () => {
  for (const [name, m] of matsToCheck()) near(daggerTimes(m), MAT.I, 1e-12, name);
});

test('H·H = I and X flips |0⟩ to |1⟩', () => {
  const s = new QState(1);
  s.apply(MAT.H, 0); near([s.re[0], s.re[1]], [S2, S2], 1e-12, 'H|0⟩');
  s.apply(MAT.H, 0); near([s.re[0], s.re[1], s.im[0], s.im[1]], [1, 0, 0, 0], 1e-12, 'HH|0⟩');
  s.apply(MAT.X, 0); near(s.probs(), [0, 1], 1e-12, 'X|0⟩');
});

test('S·S = Z, T·T = S, SX·SX = X, Rz(θ) = P(θ) up to global phase', () => {
  const mul = (a, b) => { // 2x2 complex product a·b
    const g = (m, r, c) => [m[(r * 2 + c) * 2], m[(r * 2 + c) * 2 + 1]];
    const out = [];
    for (let r = 0; r < 2; r++) for (let c = 0; c < 2; c++) {
      let re = 0, im = 0;
      for (let k = 0; k < 2; k++) { const [xr, xi] = g(a, r, k), [yr, yi] = g(b, k, c); re += xr * yr - xi * yi; im += xr * yi + xi * yr; }
      out.push(re, im);
    }
    return out;
  };
  near(mul(MAT.S, MAT.S), MAT.Z, 1e-12, 'SS');
  near(mul(MAT.T, MAT.T), MAT.S, 1e-12, 'TT');
  near(mul(MAT.SX, MAT.SX), MAT.X, 1e-12, 'SX SX');
  near(mul(MAT.S, MAT.SDG), MAT.I, 1e-12, 'S S†');
  const t = 1.234, ph = [Math.cos(t / 2), Math.sin(t / 2)]; // P(θ) = e^{iθ/2} Rz(θ)
  const rz = MAT.RZ(t), scaled = [];
  for (let i = 0; i < 8; i += 2) scaled.push(rz[i] * ph[0] - rz[i + 1] * ph[1], rz[i] * ph[1] + rz[i + 1] * ph[0]);
  near(scaled, MAT.P(t), 1e-12, 'Rz vs P');
});

test('prepared qubit states point the right way on the Bloch sphere', () => {
  const want = { 0: [0, 0, 1], 1: [0, 0, -1], '+': [1, 0, 0], '-': [-1, 0, 0], '+i': [0, 1, 0], '-i': [0, -1, 0] };
  for (const [init, v] of Object.entries(want)) {
    const s = new QState(1); prepare(s, 0, String(init));
    near(s.bloch(0), v, 1e-12, 'QState ' + init);
    const r = new DensityMatrix(1); prepare(r, 0, String(init));
    near(r.bloch(0), v, 1e-12, 'DensityMatrix ' + init);
  }
});

test('H + CNOT makes a Bell pair with zero-length Bloch vectors', () => {
  const s = new QState(2);
  s.apply(MAT.H, 0);
  s.apply(MAT.X, 1, 1 << 0); // CNOT control q0, target q1
  near(s.probs(), [0.5, 0, 0, 0.5], 1e-12);
  near(s.bloch(0), [0, 0, 0], 1e-12, 'q0');
  near(s.bloch(1), [0, 0, 0], 1e-12, 'q1');
});

test('controls only act when every control bit is 1 (Toffoli)', () => {
  for (let input = 0; input < 8; input++) {
    const s = new QState(3);
    for (let k = 0; k < 3; k++) if ((input >> k) & 1) s.apply(MAT.X, k);
    s.apply(MAT.X, 2, 0b011);
    const expect = (input & 3) === 3 ? input ^ 4 : input;
    near(s.probs()[expect], 1, 1e-12, `input ${input}`);
  }
});

test('swap and controlled swap', () => {
  const s = new QState(3);
  s.apply(MAT.X, 1); // |010⟩
  s.swap(1, 2, 1 << 0); // control q0 is 0: nothing happens
  near(s.probs()[0b010], 1, 1e-12, 'Fredkin off');
  s.apply(MAT.X, 0);
  s.swap(1, 2, 1 << 0);
  near(s.probs()[0b101], 1, 1e-12, 'Fredkin on');
  s.swap(0, 2);
  near(s.probs()[0b101], 1, 1e-12, 'swap of equal bits');
});

test('collapse keeps the state normalised and consistent', () => {
  const s = new QState(2);
  s.apply(MAT.RY(1.1), 0); s.apply(MAT.X, 1, 1);
  const p1 = s.prob1(0);
  near(p1, Math.sin(0.55) ** 2, 1e-12, 'P(1)');
  s.collapse(0, 1);
  near(s.probs().reduce((a, b) => a + b, 0), 1, 1e-12, 'norm');
  near(s.probs()[0b11], 1, 1e-12, 'partner qubit collapsed too');
});

test('density matrix agrees with the state vector for a noiseless random circuit', () => {
  const rng = mulberry32(42), n = 4;
  const s = new QState(n), r = new DensityMatrix(n);
  const ones = Object.values(MAT).filter((m) => typeof m !== 'function');
  for (let g = 0; g < 60; g++) {
    const t = Math.floor(rng() * n);
    const m = rng() < 0.5 ? ones[Math.floor(rng() * ones.length)] : MAT.RY(rng() * 6);
    const c = rng() < 0.4 ? 1 << ((t + 1 + Math.floor(rng() * (n - 1))) % n) : 0;
    s.apply(m, t, c); r.apply(m, t, c);
    if (rng() < 0.1) { const a = Math.floor(rng() * n), b = (a + 1) % n; s.swap(a, b); r.swap(a, b); }
  }
  near(r.probs(), s.probs(), 1e-10, 'probs');
  for (let k = 0; k < n; k++) near(r.bloch(k), s.bloch(k), 1e-10, 'bloch q' + k);
});

test('depolarizing and amplitude damping match their closed forms', () => {
  const p = 0.3, g = 0.25;
  const r = new DensityMatrix(1);
  r.depolarize(0, p);
  near(r.bloch(0), [0, 0, 1 - (4 * p) / 3], 1e-12, 'depolarized |0⟩');
  const d = new DensityMatrix(1); prepare(d, 0, '1');
  d.damp(0, g);
  near(d.probs(), [g, 1 - g], 1e-12, 'damped |1⟩');
  const x = new DensityMatrix(1); prepare(x, 0, '+');
  x.damp(0, g);
  near(x.bloch(0), [Math.sqrt(1 - g), 0, g], 1e-12, 'damped |+⟩');
  const z = new DensityMatrix(2); prepare(z, 0, '+'); z.apply(MAT.X, 1, 1);
  z.reset(0);
  near(z.probs(), [0.5, 0, 0.5, 0], 1e-12, 'reset breaks a Bell pair');
});

test('noisy trajectories average to the exact density matrix', () => {
  const p = 0.2, g = 0.3, K = 4000;
  const rho = new DensityMatrix(2);
  prepare(rho, 0, '+'); rho.apply(MAT.X, 1, 1);
  for (const k of [0, 1]) { rho.depolarize(k, p); rho.damp(k, g); }

  const rng = mulberry32(7), PAULI = [MAT.X, MAT.Y, MAT.Z];
  const avgP = new Float64Array(4), avgB = [[0, 0, 0], [0, 0, 0]];
  for (let t = 0; t < K; t++) {
    const s = new QState(2);
    prepare(s, 0, '+'); s.apply(MAT.X, 1, 1);
    for (const k of [0, 1]) {
      if (rng() < p) s.apply(PAULI[Math.floor(rng() * 3)], k);
      s.damp(k, g, rng());
    }
    s.probs().forEach((v, i) => (avgP[i] += v / K));
    for (const k of [0, 1]) s.bloch(k).forEach((v, j) => (avgB[k][j] += v / K));
  }
  near(avgP, rho.probs(), 0.03, 'probs');
  for (const k of [0, 1]) near(avgB[k], rho.bloch(k), 0.05, 'bloch q' + k);
  near(rho.probs().reduce((a, b) => a + b, 0), 1, 1e-12, 'trace');
});

test('mulberry32 is deterministic and stays in [0, 1)', () => {
  const a = mulberry32(123), b = mulberry32(123);
  const xs = Array.from({ length: 1000 }, () => a());
  eq(xs, Array.from({ length: 1000 }, () => b()));
  assert(xs.every((x) => x >= 0 && x < 1), 'range');
  const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
  near(mean, 0.5, 0.05, 'mean');
});
