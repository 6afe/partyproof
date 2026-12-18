#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const { verifyTrace, minimizeTrace, summarizeTrace, parseTrace } = require('../src/core.cjs');

const HELP = `partyproof — verify multiplayer party/lobby event traces

Usage:
  partyproof verify <trace.jsonl|-> [--json] [options]
  partyproof minimize <trace.jsonl|-> [--code PP001] [options]
  partyproof summary <trace.jsonl|-> [--json] [options]

Options:
  --capacity N         default capacity when party_created omits it
  --min-players N      minimum members to queue / start a match (default 1)
  --no-require-ready   allow queueing before everyone is ready
  --no-lock-on-queue   allow joins / ready flips while queued or in a match
  --require-invite     every member_joined must follow an accepted invite (PP019)
  --stop-at-first      stop at the first violation
  --version            print the version

A trace path of "-" reads the trace from stdin (cat server.log | partyproof verify -).

Exit codes: 0 = trace holds, 1 = invariant violated, 2 = usage/IO error.
minimize prints the smallest sub-trace that still violates the same invariant (JSONL).`;

function readTrace(path) {
  try { return parseTrace(fs.readFileSync(path === '-' ? 0 : path, 'utf8')); }
  catch (e) { console.error(`error: cannot read ${path}: ${e.message}`); process.exit(2); }
}
const VALUE_FLAGS = ['--capacity', '--min-players', '--code'];
const BOOL_FLAGS = ['--json', '--no-require-ready', '--no-lock-on-queue', '--require-invite', '--stop-at-first'];
function intFlag(rest, flag, min) {
  const i = rest.indexOf(flag);
  if (i < 0) return undefined;
  const raw = rest[i + 1];
  const n = Number(raw);
  if (raw === undefined || raw === '' || !Number.isInteger(n) || n < min) {
    console.error(`error: ${flag} needs an integer >= ${min} (got ${raw === undefined ? 'nothing' : JSON.stringify(raw)})`);
    process.exit(2);
  }
  return n;
}
function optionsFrom(rest) {
  return {
    capacity: intFlag(rest, '--capacity', 1) ?? null,
    minPlayers: intFlag(rest, '--min-players', 1) ?? 1,
    requireAllReady: !rest.includes('--no-require-ready'),
    lockOnQueue: !rest.includes('--no-lock-on-queue'),
    requireInvite: rest.includes('--require-invite'),
    stopAtFirst: rest.includes('--stop-at-first'),
  };
}
function main(argv) {
  const [cmd, ...rest] = argv;
  const json = rest.includes('--json');
  const args = rest.filter((a, i) => (a === '-' || !a.startsWith('--')) && !(i > 0 && VALUE_FLAGS.includes(rest[i - 1])));
  const unknown = rest.find((a) => a.startsWith('--') && !VALUE_FLAGS.includes(a) && !BOOL_FLAGS.includes(a));
  if (!cmd || cmd === '--help' || cmd === '-h') { console.log(HELP); return cmd ? 0 : 2; }
  if (cmd === '--version' || cmd === '-v') { console.log(require('../package.json').version); return 0; }
  if (unknown) { console.error(`error: unknown option ${unknown}\n`); console.error(HELP); return 2; }
  if (args.length > 1) { console.error(`error: expected one trace file, got ${args.length}`); return 2; }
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
