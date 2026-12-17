// Tiny dependency-free test harness that runs both in the browser (tests/index.html) and in Node (tests/run.mjs).
import { GATES, sanitizeProps } from '../js/gates.js';
import { Simulator } from '../js/sim.js';

const tests = [];

export function test(name, fn) { tests.push({ name, fn }); }

export class AssertionError extends Error {}

export function assert(cond, msg = 'assertion failed') { if (!cond) throw new AssertionError(msg); }

export function eq(a, b, msg = '') {
  const sa = JSON.stringify(a), sb = JSON.stringify(b);
  if (sa !== sb) throw new AssertionError(`${msg ? msg + ': ' : ''}expected ${sb}, got ${sa}`);
}

export function near(a, b, tol = 1e-9, msg = '') {
  const A = typeof a === 'number' ? [a] : [...a], B = typeof b === 'number' ? [b] : [...b];
  if (A.length !== B.length) throw new AssertionError(`${msg ? msg + ': ' : ''}length ${A.length} ≠ ${B.length}`);
  for (let i = 0; i < A.length; i++) {
    if (!(Math.abs(A[i] - B[i]) <= tol))
      throw new AssertionError(`${msg ? msg + ': ' : ''}index ${i}: expected ${B[i]}, got ${A[i]} (tol ${tol})`);
  }
}

/** Load a circuit the same way the app does (default props merged in, fresh state) and return a ready simulator. */
export function load(data, settings) {
  const nodes = data.nodes.map((n) => ({ ...n, props: sanitizeProps(n.type, n.props), state: {} }));
  const circuit = { nodes, wires: data.wires, settings: { ...(data.settings || {}), ...(settings || {}) } };
  for (const n of nodes) if (!GATES[n.type]) throw new Error('unknown gate ' + n.type);
  const sim = new Simulator();
  sim.setCircuit(circuit);
  sim.evaluate();
  return { sim, circuit, byLabel: (l, type) => nodes.find((n) => n.props.label === l && (!type || n.type === type)) };
}

/** Run all registered tests; `report(result)` is called once per test. */
export async function run(report) {
  const results = [];
  for (const t of tests) {
    const t0 = Date.now();
    let error = null;
    try { await t.fn(); } catch (e) { error = e; }
    const r = { name: t.name, ok: !error, error, ms: Date.now() - t0 };
    results.push(r);
    report?.(r);
  }
  return results;
}
