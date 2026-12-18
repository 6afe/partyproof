'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { verifyTrace, minimizeTrace } = require('../src/core.cjs');

const codes = (r) => r.violations.map((v) => v.code);
const created = (over = {}) => ({ t: 0, type: 'party_created', partyId: 'p', leaderId: 'ana', capacity: 4, ...over });
const invite = (to, id = 'i1', t = 1) => ({ t, type: 'invite_sent', partyId: 'p', actorId: 'ana', toPlayerId: to, inviteId: id });
const accept = (playerId, id = 'i1', t = 2) => ({ t, type: 'invite_accepted', partyId: 'p', playerId, inviteId: id });
const join = (playerId, t = 3) => ({ t, type: 'member_joined', partyId: 'p', playerId });

test('PP018 malformed events: non-object, missing partyId, missing playerId', () => {
  assert.deepEqual(codes(verifyTrace([created(), null])), ['PP018']);
  assert.deepEqual(codes(verifyTrace([created(), 42, 'x', []])), ['PP018', 'PP018', 'PP018']);
  assert.deepEqual(codes(verifyTrace([created(), { type: 'member_joined', playerId: 'bo' }])), ['PP018']);
  assert.deepEqual(codes(verifyTrace([created(), { type: 'member_joined', partyId: 'p' }])), ['PP018']);
  assert.deepEqual(codes(verifyTrace([{ type: 'party_created' }])), ['PP018']);
  // the bogus member must not silently join
  const r = verifyTrace([created(), { type: 'member_joined', partyId: 'p' }]);
  assert.deepEqual(r.parties.p.members, ['ana']);
});
test('PP018 honours aliases (leaderId/toPlayerId, inviteeId) and stopAtFirst', () => {
  const ok = [created(), join('bo'),
    { t: 4, type: 'leader_transferred', partyId: 'p', toPlayerId: 'bo' },
    { t: 5, type: 'invite_sent', partyId: 'p', actorId: 'bo', inviteeId: 'cy' }];
  assert.equal(verifyTrace(ok).ok, true);
  assert.equal(verifyTrace([created(), null, null], { stopAtFirst: true }).violations.length, 1);
});
test('PP007 invite accepted by someone it was not sent to / by an existing member / id reuse', () => {
  assert.ok(codes(verifyTrace([created(), invite('bo'), accept('cy')])).includes('PP007'));
  assert.ok(codes(verifyTrace([created(), join('bo', 1), invite('cy', 'i1', 2), accept('bo', 'i1', 3)])).includes('PP007'));
  assert.ok(codes(verifyTrace([created(), invite('bo'), invite('cy', 'i1', 2)])).includes('PP007'));
  assert.equal(verifyTrace([created(), invite('bo'), accept('bo'), join('bo')]).ok, true);
  // reusing an id after it was resolved is fine
  assert.equal(verifyTrace([created(), invite('bo'), { t: 2, type: 'invite_declined', partyId: 'p', inviteId: 'i1' }, invite('cy', 'i1', 3)]).ok, true);
});
test('PP019 requireInvite: join needs an accepted invite, consumed once', () => {
  const opts = { requireInvite: true };
  assert.equal(verifyTrace([created(), invite('bo'), accept('bo'), join('bo')], opts).ok, true);
  assert.deepEqual(codes(verifyTrace([created(), join('bo', 1)], opts)), ['PP019']);
  assert.deepEqual(codes(verifyTrace([created(), invite('bo'), join('bo')], opts)), ['PP019']);
  const rejoin = [created(), invite('bo'), accept('bo'), join('bo'),
    { t: 4, type: 'member_left', partyId: 'p', playerId: 'bo' }, join('bo', 5)];
  assert.deepEqual(codes(verifyTrace(rejoin, opts)), ['PP019']);
  // off by default
  assert.equal(verifyTrace([created(), join('bo', 1)]).ok, true);
});
test('minimize works for the new codes', () => {
  const trace = [created(), invite('bo'), accept('bo'), join('bo'), { t: 4, type: 'ready_changed', partyId: 'p', playerId: 'ana' }, null];
  const m = minimizeTrace(trace);
  assert.equal(m.violation.code, 'PP018');
  assert.equal(m.minimized.length, 1);
});

const CLI = path.join(__dirname, '..', 'bin', 'cli.cjs');
const run = (args, input) => spawnSync(process.execPath, [CLI, ...args], { input, encoding: 'utf8' });
const GOOD = fs.readFileSync(path.join(__dirname, '..', 'examples', 'good-trace.jsonl'), 'utf8');
const BROKEN = path.join(__dirname, '..', 'examples', 'broken-trace.jsonl');

test('CLI: verify exit codes, stdin via "-", --version', () => {
  assert.equal(run(['verify', '-'], GOOD).status, 0);
  const bad = run(['verify', BROKEN]);
  assert.equal(bad.status, 1); assert.match(bad.stdout, /PP001/);
  assert.equal(run(['verify', '-', '--stop-at-first'], fs.readFileSync(BROKEN)).stdout.trim().split('\n').length, 1);
  assert.equal(run(['--version']).stdout.trim(), require('../package.json').version);
});
test('CLI: bad flags exit 2 with a message', () => {
  const f = path.join(__dirname, '..', 'examples', 'good-trace.jsonl');
  for (const args of [['verify', f, '--bogus'], ['verify', f, '--capacity', 'abc'], ['verify', f, '--capacity'], ['verify', f, '--min-players', '0'], ['verify', f, f]]) {
    const r = run(args); assert.equal(r.status, 2, args.join(' ')); assert.match(r.stderr, /error/);
  }
  assert.equal(run(['verify', 'nope.jsonl']).status, 2);
});
test('CLI: --require-invite and --no-lock-on-queue are wired', () => {
  const t = [created(), join('bo', 1)].map((e) => JSON.stringify(e)).join('\n');
  assert.equal(run(['verify', '-'], t).status, 0);
  assert.equal(run(['verify', '-', '--require-invite'], t).status, 1);
  const locked = [created(), { t: 1, type: 'ready_changed', partyId: 'p', playerId: 'ana' },
    { t: 2, type: 'queue_started', partyId: 'p', actorId: 'ana' }, join('bo', 3)].map((e) => JSON.stringify(e)).join('\n');
  assert.equal(run(['verify', '-'], locked).status, 1);
  assert.equal(run(['verify', '-', '--no-lock-on-queue'], locked).status, 0);
});
test('README documents every violation code the verifier can emit', () => {
  const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'core.cjs'), 'utf8');
  for (const code of new Set(src.match(/PP\d{3}/g))) assert.ok(readme.includes(`| ${code} |`), `${code} missing in README table`);
});
