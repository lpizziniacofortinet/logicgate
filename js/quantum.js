// State-vector quantum simulator. Qubit k corresponds to bit k of the basis index (little-endian).
// Matrices are 2x2 complex, flattened as [ar, ai, br, bi, cr, ci, dr, di] for [[a, b], [c, d]].

export const MAX_QUBITS = 16;

const S2 = Math.SQRT1_2;

export const MAT = {
  I: [1, 0, 0, 0, 0, 0, 1, 0],
  H: [S2, 0, S2, 0, S2, 0, -S2, 0],
  X: [0, 0, 1, 0, 1, 0, 0, 0],
  Y: [0, 0, 0, -1, 0, 1, 0, 0],
  Z: [1, 0, 0, 0, 0, 0, -1, 0],
  S: [1, 0, 0, 0, 0, 0, 0, 1],
  SDG: [1, 0, 0, 0, 0, 0, 0, -1],
  T: [1, 0, 0, 0, 0, 0, S2, S2],
  TDG: [1, 0, 0, 0, 0, 0, S2, -S2],
  SX: [0.5, 0.5, 0.5, -0.5, 0.5, -0.5, 0.5, 0.5],
  RX: (t) => { const c = Math.cos(t / 2), s = Math.sin(t / 2); return [c, 0, 0, -s, 0, -s, c, 0]; },
  RY: (t) => { const c = Math.cos(t / 2), s = Math.sin(t / 2); return [c, 0, -s, 0, s, 0, c, 0]; },
  RZ: (t) => { const c = Math.cos(t / 2), s = Math.sin(t / 2); return [c, -s, 0, 0, 0, 0, c, s]; },
  P: (t) => [1, 0, 0, 0, 0, 0, Math.cos(t), Math.sin(t)],
};

export class QState {
  constructor(n) {
    this.n = n;
    this.N = 1 << n;
    this.re = new Float64Array(this.N);
    this.im = new Float64Array(this.N);
    this.re[0] = 1;
  }

  clone() {
    const s = Object.create(QState.prototype);
    s.n = this.n; s.N = this.N;
    s.re = this.re.slice(); s.im = this.im.slice();
    return s;
  }

  /** Apply single-qubit matrix m to `target`, only on basis states where all bits of ctrlMask are 1. */
  apply(m, target, ctrlMask = 0) {
    const bit = 1 << target, { re, im, N } = this;
    const [ar, ai, br, bi, cr, ci, dr, di] = m;
    for (let i = 0; i < N; i++) {
      if (i & bit) continue;
      if ((i & ctrlMask) !== ctrlMask) continue;
      const j = i | bit;
      const xr = re[i], xi = im[i], yr = re[j], yi = im[j];
      re[i] = ar * xr - ai * xi + br * yr - bi * yi;
      im[i] = ar * xi + ai * xr + br * yi + bi * yr;
      re[j] = cr * xr - ci * xi + dr * yr - di * yi;
      im[j] = cr * xi + ci * xr + dr * yi + di * yr;
    }
  }

  swap(a, b, ctrlMask = 0) {
    const ba = 1 << a, bb = 1 << b, { re, im, N } = this;
    for (let i = 0; i < N; i++) {
      if (!(i & ba) || (i & bb) || (i & ctrlMask) !== ctrlMask) continue;
      const j = (i & ~ba) | bb;
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }

  prob1(k) {
    const bit = 1 << k; let p = 0;
    for (let i = 0; i < this.N; i++) if (i & bit) p += this.re[i] ** 2 + this.im[i] ** 2;
    return Math.min(1, Math.max(0, p));
  }

  collapse(k, v) {
    const bit = 1 << k; let norm = 0;
    for (let i = 0; i < this.N; i++) {
      if (((i & bit) ? 1 : 0) !== v) { this.re[i] = 0; this.im[i] = 0; }
      else norm += this.re[i] ** 2 + this.im[i] ** 2;
    }
    const f = norm > 0 ? 1 / Math.sqrt(norm) : 0;
    for (let i = 0; i < this.N; i++) { this.re[i] *= f; this.im[i] *= f; }
  }

  normalize() {
    let n = 0;
    for (let i = 0; i < this.N; i++) n += this.re[i] ** 2 + this.im[i] ** 2;
    const f = n > 0 ? 1 / Math.sqrt(n) : 0;
    for (let i = 0; i < this.N; i++) { this.re[i] *= f; this.im[i] *= f; }
  }

  /** Amplitude damping (T1 decay) of qubit k with strength g, as one quantum-trajectory step; r is uniform [0,1). */
  damp(k, g, r) {
    const bit = 1 << k, { re, im, N } = this;
    if (r < g * this.prob1(k)) {
      // jump K1 = √γ|0⟩⟨1|: old |0⟩ amplitudes are discarded, |1⟩ amplitudes move down
      for (let i = 0; i < N; i++) if (i & bit) { re[i ^ bit] = re[i]; im[i ^ bit] = im[i]; re[i] = 0; im[i] = 0; }
    } else {
      const f = Math.sqrt(1 - g);
      for (let i = 0; i < N; i++) if (i & bit) { re[i] *= f; im[i] *= f; }
    }
    this.normalize();
  }

  /** Bloch vector of qubit k from its reduced density matrix (length < 1 means entangled / mixed). */
  bloch(k) {
    const bit = 1 << k, { re, im, N } = this;
    let p0 = 0, p1 = 0, rr = 0, ri = 0; // rho01 = sum a_i0 * conj(a_i1)
    for (let i = 0; i < N; i++) {
      if (i & bit) continue;
      const j = i | bit;
      const ar = re[i], ai = im[i], br = re[j], bi = im[j];
      p0 += ar * ar + ai * ai;
      p1 += br * br + bi * bi;
      rr += ar * br + ai * bi;
      ri += ai * br - ar * bi;
    }
    return [2 * rr, -2 * ri, p0 - p1];
  }

  probs() {
    const p = new Float64Array(this.N);
    for (let i = 0; i < this.N; i++) p[i] = this.re[i] ** 2 + this.im[i] ** 2;
    return p;
  }

  phases() {
    const p = new Float64Array(this.N);
    for (let i = 0; i < this.N; i++) p[i] = Math.atan2(this.im[i], this.re[i]);
    return p;
  }
}

export function prepare(st, k, init) {
  switch (init) {
    case '1': st.apply(MAT.X, k); break;
    case '+': st.apply(MAT.H, k); break;
    case '-': st.apply(MAT.X, k); st.apply(MAT.H, k); break;
    case '+i': st.apply(MAT.H, k); st.apply(MAT.S, k); break;
    case '-i': st.apply(MAT.H, k); st.apply(MAT.SDG, k); break;
    default: break;
  }
}

/** Small seeded PRNG so noisy runs are repeatable within one shot. */
export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const conj = (m) => [m[0], -m[1], m[2], -m[3], m[4], -m[5], m[6], -m[7]];
function addScaled(dst, src, f) {
  for (let i = 0; i < dst.N; i++) { dst.re[i] += f * src.re[i]; dst.im[i] += f * src.im[i]; }
}
function scale(st, f) { for (let i = 0; i < st.N; i++) { st.re[i] *= f; st.im[i] *= f; } }

export const DENSITY_MAX_QUBITS = 8;

/**
 * Exact mixed-state simulation. ρ on n qubits is stored vectorised as a 2n-qubit "state":
 * entry ρ[i][j] lives at index i + (j << n). U ρ U† = apply U on the row bits and conj(U) on the column bits,
 * so the ordinary state-vector kernels do all the work. Same apply/swap interface as QState.
 */
export class DensityMatrix {
  constructor(n) { this.n = n; this.v = new QState(2 * n); }

  apply(m, t, mask = 0) { this.v.apply(m, t, mask); this.v.apply(conj(m), t + this.n, mask << this.n); }
  swap(a, b, mask = 0) { this.v.swap(a, b, mask); this.v.swap(a + this.n, b + this.n, mask << this.n); }

  /** ρ → Σ K ρ K† for the given Kraus operators acting on qubit k. */
  kraus(ops, k) {
    let acc = null;
    for (const K of ops) {
      const c = this.v.clone();
      c.apply(K, k); c.apply(conj(K), k + this.n);
      if (acc) addScaled(acc, c, 1); else acc = c;
    }
    this.v = acc;
  }

  depolarize(k, p) {
    if (p <= 0) return;
    const base = this.v, acc = base.clone();
    scale(acc, 1 - p);
    for (const P of [MAT.X, MAT.Y, MAT.Z]) {
      const c = base.clone();
      c.apply(P, k); c.apply(conj(P), k + this.n);
      addScaled(acc, c, p / 3);
    }
    this.v = acc;
  }

  damp(k, g) {
    if (g <= 0) return;
    const s = Math.sqrt(1 - g), r = Math.sqrt(g);
    this.kraus([[1, 0, 0, 0, 0, 0, s, 0], [0, 0, r, 0, 0, 0, 0, 0]], k);
  }

  reset(k) { this.kraus([[1, 0, 0, 0, 0, 0, 0, 0], [0, 0, 1, 0, 0, 0, 0, 0]], k); }

  probs() {
    const N = 1 << this.n, p = new Float64Array(N);
    for (let i = 0; i < N; i++) p[i] = Math.max(0, this.v.re[i + (i << this.n)]);
    return p;
  }

  bloch(k) {
    const n = this.n, N = 1 << n, bit = 1 << k, { re, im } = this.v;
    let p0 = 0, p1 = 0, rr = 0, ri = 0;
    for (let i = 0; i < N; i++) {
      if (i & bit) { p1 += re[i + (i << n)]; continue; }
      p0 += re[i + (i << n)];
      const idx = i + ((i | bit) << n); // ρ[i][i|bit]
      rr += re[idx]; ri += im[idx];
    }
    return [2 * rr, -2 * ri, p0 - p1];
  }
}
