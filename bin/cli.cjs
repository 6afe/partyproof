#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const { verifyTrace, minimizeTrace, summarizeTrace, parseTrace } = require('../src/core.cjs');

const HELP = `partyproof — verify multiplayer party/lobby event traces

Usage:
  partyproof verify <trace.jsonl> [--json] [--capacity N] [--min-players N] [--no-require-ready]
  partyproof minimize <trace.jsonl> [--code PP001] [same options]
  partyproof summary <trace.jsonl> [--json]

Exit codes: 0 = trace holds, 1 = invariant violated, 2 = usage/IO error.
minimize prints the smallest sub-trace that still violates the same invariant (JSONL).`;

function readTrace(path) {
  try { return parseTrace(fs.readFileSync(path, 'utf8')); }
  catch (e) { console.error(`error: cannot read ${path}: ${e.message}`); process.exit(2); }
}
function optionsFrom(rest) {
  const num = (flag) => { const i = rest.indexOf(flag); return i >= 0 ? Number(rest[i + 1]) : undefined; };
  return {
    capacity: num('--capacity') ?? null,
    minPlayers: num('--min-players') ?? 1,
    requireAllReady: !rest.includes('--no-require-ready'),
  };
}
function main(argv) {
  const [cmd, ...rest] = argv;
  const json = rest.includes('--json');
  const args = rest.filter((a, i) => !a.startsWith('--') && !(i > 0 && ['--capacity','--min-players','--code'].includes(rest[i - 1])));
  if (!cmd || cmd === '--help' || cmd === '-h') { console.log(HELP); return cmd ? 0 : 2; }
  if (!args[0]) { console.error(HELP); return 2; }
  const events = readTrace(args[0]);
  const options = optionsFrom(rest);
  if (cmd === 'verify') {
    const report = verifyTrace(events, options);
    if (json) console.log(JSON.stringify(report, null, 2));
    else if (report.ok) console.log(`OK — ${report.eventCount} events, all invariants hold`);
    else for (const v of report.violations) console.log(`VIOLATION ${v.code} at event #${v.index} (${v.type}) party=${v.partyId} — ${v.message}`);
    return report.ok ? 0 : 1;
  }
  if (cmd === 'minimize') {
    const codeIdx = rest.indexOf('--code');
    const result = minimizeTrace(events, { ...options, code: codeIdx >= 0 ? rest[codeIdx + 1] : undefined });
    if (result.ok) { console.log('trace already holds; nothing to minimize'); return 0; }
    console.error(`# ${result.violation.code}: ${result.violation.message} (removed ${result.removed} of ${events.length} events)`);
    for (const ev of result.minimized) console.log(JSON.stringify(ev));
    return 1;
  }
  if (cmd === 'summary') {
    const s = summarizeTrace(events, options);
    if (json) console.log(JSON.stringify(s, null, 2));
    else {
      console.log(`${s.eventCount} events · ${s.ok ? 'OK' : s.violations.length + ' violation(s)'}`);
      for (const [type, n] of Object.entries(s.counts)) console.log(`  ${type}: ${n}`);
      for (const [id, p] of Object.entries(s.parties)) console.log(`  party ${id}: phase=${p.phase} leader=${p.leaderId} members=[${p.members.join(', ')}]`);
    }
    return s.ok ? 0 : 1;
  }
  console.error(HELP); return 2;
}
process.exit(main(process.argv.slice(2)));
