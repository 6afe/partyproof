'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { verifyTrace, minimizeTrace, summarizeTrace, parseTrace } = require('../src/core.cjs');

const codes = (r) => r.violations.map((v) => v.code);
const created = (over = {}) => ({ t: 0, type: 'party_created', partyId: 'p', leaderId: 'ana', capacity: 4, ...over });
const join = (playerId, t = 1) => ({ t, type: 'member_joined', partyId: 'p', playerId });
const ready = (playerId, t = 2) => ({ t, type: 'ready_changed', partyId: 'p', playerId, ready: true });
const happy = () => [created(), join('bo'), ready('ana', 2), ready('bo', 3),
  { t: 4, type: 'queue_started', partyId: 'p', actorId: 'ana' },
  { t: 5, type: 'match_found', partyId: 'p', matchId: 'm' },
  { t: 6, type: 'match_accepted', partyId: 'p', playerId: 'ana' },
  { t: 7, type: 'match_accepted', partyId: 'p', playerId: 'bo' },
  { t: 8, type: 'match_started', partyId: 'p', matchId: 'm' },
  { t: 9, type: 'match_ended', partyId: 'p', matchId: 'm' }];

test('happy path holds and summarizes', () => {
  const r = verifyTrace(happy());
  assert.equal(r.ok, true); assert.deepEqual(r.parties.p.members.sort(), ['ana', 'bo']);
  assert.equal(r.parties.p.phase, 'lobby');
});
test('parseTrace skips blanks/comments and rejects bad JSON with line number', () => {
  assert.equal(parseTrace('# hi\n\n{"type":"party_created","partyId":"p"}\n').length, 1);
  assert.throws(() => parseTrace('{"ok":1}\nnope'), /line 2/);
});
test('PP001 capacity exceeded', () => {
  assert.ok(codes(verifyTrace([created({ capacity: 2 }), join('bo'), join('cy', 2)])).includes('PP001'));
});
test('PP002 duplicate join; PP003 non-member actions', () => {
  assert.ok(codes(verifyTrace([created(), join('ana')])).includes('PP002'));
  assert.ok(codes(verifyTrace([created(), ready('ghost')])).includes('PP003'));
  assert.ok(codes(verifyTrace([created(), { t: 1, type: 'member_left', partyId: 'p', playerId: 'ghost' }])).includes('PP003'));
});
test('PP004 leader leaves without transfer (next event and end of trace)', () => {
  const leave = { t: 2, type: 'member_left', partyId: 'p', playerId: 'ana' };
  assert.ok(codes(verifyTrace([created(), join('bo'), leave, ready('bo', 3)])).includes('PP004'));
  assert.ok(codes(verifyTrace([created(), join('bo'), leave])).includes('PP004'));
  const fixed = [created(), join('bo'), leave, { t: 3, type: 'leader_transferred', partyId: 'p', leaderId: 'bo' }];
  assert.equal(verifyTrace(fixed).ok, true);
});
test('PP004 transfer to non-member', () => {
  assert.ok(codes(verifyTrace([created(), { t: 1, type: 'leader_transferred', partyId: 'p', leaderId: 'ghost' }])).includes('PP004'));
});
test('PP005 queue before all ready; can be disabled', () => {
  const trace = [created(), join('bo'), ready('ana'), { t: 3, type: 'queue_started', partyId: 'p', actorId: 'ana' }];
  assert.ok(codes(verifyTrace(trace)).includes('PP005'));
  assert.ok(!codes(verifyTrace(trace, { requireAllReady: false })).includes('PP005'));
});
test('PP006 queue by non-leader', () => {
  const trace = [created(), join('bo'), ready('ana', 2), ready('bo', 3), { t: 4, type: 'queue_started', partyId: 'p', actorId: 'bo' }];
  assert.ok(codes(verifyTrace(trace)).includes('PP006'));
});
test('PP007 invite expiry, unknown invite, double accept, invite to member', () => {
  const sent = { t: 1, type: 'invite_sent', partyId: 'p', actorId: 'ana', toPlayerId: 'bo', inviteId: 'i1', expiresAt: 10 };
  assert.ok(codes(verifyTrace([created(), sent, { t: 11, type: 'invite_accepted', partyId: 'p', playerId: 'bo', inviteId: 'i1' }])).includes('PP007'));
  assert.ok(codes(verifyTrace([created(), { t: 1, type: 'invite_accepted', partyId: 'p', playerId: 'bo', inviteId: 'nope' }])).includes('PP007'));
  const twice = [created(), sent, { t: 2, type: 'invite_accepted', partyId: 'p', playerId: 'bo', inviteId: 'i1' },
    { t: 3, type: 'invite_accepted', partyId: 'p', playerId: 'bo', inviteId: 'i1' }];
  assert.ok(codes(verifyTrace(twice)).includes('PP007'));
  assert.ok(codes(verifyTrace([created(), { ...sent, toPlayerId: 'ana' }])).includes('PP007'));
});
test('PP008 match lifecycle: start without accept, found without queue', () => {
  const noAccept = happy().filter((e) => !(e.type === 'match_accepted' && e.playerId === 'bo'));
  assert.ok(codes(verifyTrace(noAccept)).includes('PP008'));
  assert.ok(codes(verifyTrace([created(), { t: 1, type: 'match_found', partyId: 'p' }])).includes('PP008'));
});
test('PP009 events after disband; PP013 unknown/duplicate party and locked join', () => {
  assert.ok(codes(verifyTrace([created(), { t: 1, type: 'party_disbanded', partyId: 'p' }, join('bo', 2)])).includes('PP009'));
  assert.ok(codes(verifyTrace([join('bo')])).includes('PP013'));
  assert.ok(codes(verifyTrace([created(), created({ t: 1 })])).includes('PP013'));
  const locked = [created(), ready('ana'), { t: 3, type: 'queue_started', partyId: 'p', actorId: 'ana' }, join('bo', 4)];
  assert.ok(codes(verifyTrace(locked)).includes('PP013'));
});
test('PP010 time backwards; PP000 unknown type', () => {
  assert.ok(codes(verifyTrace([created({ t: 5 }), join('bo', 4)])).includes('PP010'));
  assert.ok(codes(verifyTrace([created(), { t: 1, type: 'exploded', partyId: 'p' }])).includes('PP000'));
});
test('PP011 disconnect/reconnect rules and queue with offline member', () => {
  const dc = { t: 2, type: 'disconnected', partyId: 'p', playerId: 'bo' };
  assert.ok(codes(verifyTrace([created(), join('bo'), dc, { ...dc, t: 3 }])).includes('PP011'));
  assert.ok(codes(verifyTrace([created(), { t: 1, type: 'reconnected', partyId: 'p', playerId: 'ana' }])).includes('PP011'));
  const queueOffline = [created(), join('bo'), ready('ana', 2), ready('bo', 3), { ...dc, t: 4 },
    { t: 5, type: 'queue_started', partyId: 'p', actorId: 'ana' }];
  assert.ok(codes(verifyTrace(queueOffline)).includes('PP011'));
  const reconnected = [created(), join('bo'), dc, { t: 3, type: 'reconnected', partyId: 'p', playerId: 'bo' }];
  assert.equal(verifyTrace(reconnected).ok, true);
});
test('PP012 kick rules', () => {
  const kick = (actorId, playerId) => ({ t: 2, type: 'member_kicked', partyId: 'p', actorId, playerId });
  assert.ok(codes(verifyTrace([created(), join('bo'), kick('bo', 'ana')])).includes('PP012'));
  assert.equal(verifyTrace([created(), join('bo'), kick('ana', 'bo')]).ok, true);
});
test('PP014 ready flip while queued; PP015 min players', () => {
  const trace = [created(), ready('ana'), { t: 3, type: 'queue_started', partyId: 'p', actorId: 'ana' }, ready('ana', 4)];
  assert.ok(codes(verifyTrace(trace)).includes('PP014'));
  assert.ok(codes(verifyTrace(trace.slice(0, 3), { minPlayers: 2 })).includes('PP015'));
});
test('PP016 invite expires before sent; PP017 capacity shrink below size', () => {
  assert.ok(codes(verifyTrace([created(), { t: 5, type: 'invite_sent', partyId: 'p', actorId: 'ana', toPlayerId: 'bo', inviteId: 'i', expiresAt: 5 }])).includes('PP016'));
  assert.ok(codes(verifyTrace([created(), join('bo'), { t: 2, type: 'settings_changed', partyId: 'p', capacity: 1 }])).includes('PP017'));
});
test('multiple parties are independent', () => {
  const trace = [created(), { t: 0, type: 'party_created', partyId: 'q', leaderId: 'cy', capacity: 1 }, join('bo')];
  const r = verifyTrace(trace); assert.equal(r.ok, true); assert.deepEqual(Object.keys(r.parties).sort(), ['p', 'q']);
});
test('minimize shrinks to a 1-minimal counterexample with same code', () => {
  const noisy = [created({ capacity: 2 }),
    { t: 1, type: 'invite_sent', partyId: 'p', actorId: 'ana', toPlayerId: 'x', inviteId: 'i9', expiresAt: 99 },
    join('bo', 2), ready('ana', 3), join('cy', 4), ready('bo', 5)];
  const r = minimizeTrace(noisy);
  assert.equal(r.violation.code, 'PP001');
  assert.equal(r.minimized.length, 3);
  for (let i = 0; i < r.minimized.length; i++)
    assert.ok(!codes(verifyTrace(r.minimized.filter((_, j) => j !== i))).includes('PP001'), 'must be 1-minimal');
});
test('minimize on a clean trace is a no-op', () => {
  const r = minimizeTrace(happy()); assert.equal(r.ok, true); assert.equal(r.removed, 0);
});
test('summarize counts event types', () => {
  const s = summarizeTrace(happy()); assert.equal(s.counts.match_accepted, 2); assert.equal(s.ok, true);
});
test('ESM entry re-exports the API', async () => {
  const m = await import('../src/index.mjs');
  assert.equal(typeof m.verifyTrace, 'function');
});
