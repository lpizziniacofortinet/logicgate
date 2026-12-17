// Node runner: node tests/run.mjs  (the same tests run in the browser at /tests/)
import { run } from './harness.js';
import './quantum.test.js';
import './sim.test.js';

const results = await run((r) => {
  console.log(`${r.ok ? '✓' : '✗'} ${r.name} (${r.ms} ms)`);
  if (!r.ok) console.log('   ' + String(r.error?.stack || r.error).replace(/\n/g, '\n   '));
});
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `\n${failed} of ${results.length} tests failed` : `\nall ${results.length} tests passed`);
process.exitCode = failed ? 1 : 0;
