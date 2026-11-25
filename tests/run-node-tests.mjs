// Headless Node runner for Hoerlabor Pocket unit tests (no dependencies).

import { runAllTests } from './tests.js';

const results = await runAllTests();
let failed = 0;
for (const r of results) {
  const icon = r.ok ? 'PASS' : 'FAIL';
  console.log(`[${icon}] ${r.name} (${r.ms} ms) — ${r.detail}`);
  if (!r.ok) failed++;
}
console.log(`\nSummary: ${results.length - failed}/${results.length} passed.`);
process.exit(failed > 0 ? 1 : 0);
