'use strict';
/**
 * partyproof — verify a multiplayer party/lobby event trace against the
 * invariants every party system must hold, and shrink a failing trace to a
 * minimal counterexample. Engine-agnostic: feed it JSONL from Roblox, Unity,
 * Godot, a web backend, or a test harness.
 */

const EVENT_TYPES = new Set([
  'party_created','member_joined','member_left','member_kicked',
  'leader_transferred','invite_sent','invite_accepted','invite_declined','invite_expired',
  'ready_changed','queue_started','queue_cancelled','match_found','match_accepted','match_declined',
  'match_started','match_ended','disconnected','reconnected','settings_changed','party_disbanded',
]);

// Fields every event of a type must carry (PP018). "a|b" = either alias.
const REQUIRED = {
  member_joined: ['partyId', 'playerId'], member_left: ['partyId', 'playerId'], member_kicked: ['partyId', 'playerId'],
  leader_transferred: ['partyId', 'leaderId|toPlayerId|playerId'],
  invite_sent: ['partyId', 'toPlayerId|inviteeId'],
  ready_changed: ['partyId', 'playerId'], match_accepted: ['partyId', 'playerId'], match_declined: ['partyId', 'playerId'],
  disconnected: ['partyId', 'playerId'], reconnected: ['partyId', 'playerId'],
};
for (const t of EVENT_TYPES) if (!REQUIRED[t]) REQUIRED[t] = ['partyId'];
const hasField = (ev, spec) => spec.split('|').some((k) => ev[k] !== undefined && ev[k] !== null && ev[k] !== '');

function parseTrace(text) {
  const events = [];
  String(text).split(/\r?\n/).forEach((line, i) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    let obj;
    try { obj = JSON.parse(trimmed); }
    catch { throw new Error(`line ${i + 1}: invalid JSON`); }
    events.push(obj);
  });
  return events;
}

function verifyTrace(events, options = {}) {
  if (!Array.isArray(events)) throw new TypeError('events must be an array');
  const opts = {
    capacity: options.capacity ?? null,       // default capacity if party_created omits it
    minPlayers: options.minPlayers ?? 1,
    requireAllReady: options.requireAllReady ?? true,
    lockOnQueue: options.lockOnQueue ?? true, // no joins/ready flips while queued or in match
    stopAtFirst: options.stopAtFirst ?? false,
    requireInvite: options.requireInvite ?? false, // joins must follow an accepted invite
  };
  const violations = [];
  const parties = new Map(); // partyId -> state
  let lastT = null;

  const fail = (code, index, event, message) => {
    violations.push({ code, index, type: event && event.type, partyId: event && event.partyId, message });
    return opts.stopAtFirst;
  };

  for (let i = 0; i < events.length; i++) {
    const raw = events[i];
    const malformed = raw === null || typeof raw !== 'object' || Array.isArray(raw);
    const ev = malformed ? {} : raw;
    const stop = (code, msg) => fail(code, i, ev, msg);
    if (malformed) { if (stop('PP018', `event is not a JSON object (${raw === null ? 'null' : Array.isArray(raw) ? 'array' : typeof raw})`)) break; continue; }
    if (typeof ev.t === 'number') {
      if (lastT !== null && ev.t < lastT && stop('PP010', `time went backwards (${lastT} -> ${ev.t})`)) break;
      lastT = ev.t;
    }
    if (!EVENT_TYPES.has(ev.type)) { if (stop('PP000', `unknown event type "${ev.type}"`)) break; continue; }

    const missing = (REQUIRED[ev.type] || []).filter((f) => !hasField(ev, f));
    if (missing.length) { if (stop('PP018', `${ev.type} is missing required field(s): ${missing.join(', ')}`)) break; continue; }

    if (ev.type === 'party_created') {
      if (parties.has(ev.partyId) && !parties.get(ev.partyId).disbanded) { if (stop('PP013', `party ${ev.partyId} created twice`)) break; continue; }
      const capacity = ev.capacity ?? opts.capacity;
      if (capacity !== null && (!Number.isInteger(capacity) || capacity < 1)) { if (stop('PP017', `invalid capacity ${capacity}`)) break; }
      const leader = ev.leaderId ?? ev.playerId;
      parties.set(ev.partyId, {
        members: new Set(leader ? [leader] : []),
        leaderId: leader || null,
        capacity,
        ready: new Map(),
        invites: new Map(), // inviteId -> {to, expiresAt, status}
        invitedPlayers: new Set(), // players with an accepted, not yet consumed invite
        phase: 'lobby', // lobby | queued | match_found | in_match
        matchId: null,
        accepted: new Set(),
        disconnected: new Set(),
        disbanded: false,
        pendingLeaderVacancy: false,
      });
      continue;
    }

    const party = parties.get(ev.partyId);
    if (!party) { if (stop('PP013', `${ev.type} for unknown party ${ev.partyId}`)) break; continue; }
    if (party.disbanded) { if (stop('PP009', `${ev.type} after party_disbanded`)) break; continue; }

    // A leader vacancy must be resolved by the very next party event.
    if (party.pendingLeaderVacancy && ev.type !== 'leader_transferred' && ev.type !== 'party_disbanded') {
      if (stop('PP004', `leader left and party continued (${ev.type}) with no leader transfer`)) break;
      party.pendingLeaderVacancy = false;
    }

    const player = ev.playerId;
    const actor = ev.actorId ?? player;
    let halted = false;
    const check = (cond, code, msg) => { if (!cond && stop(code, msg)) halted = true; return cond; };

    switch (ev.type) {
      case 'member_joined': {
        if (!check(!party.members.has(player), 'PP002', `player ${player} joined twice`)) break;
        if (opts.lockOnQueue) check(party.phase === 'lobby', 'PP013', `player ${player} joined while party phase is ${party.phase}`);
        if (opts.requireInvite) {
          check(party.invitedPlayers.has(player), 'PP019', `player ${player} joined without an accepted invite`);
          party.invitedPlayers.delete(player);
        }
        party.members.add(player);
        if (party.capacity !== null) check(party.members.size <= party.capacity, 'PP001', `party size ${party.members.size} exceeds capacity ${party.capacity}`);
        break;
      }
      case 'member_left': {
        if (!check(party.members.has(player), 'PP003', `non-member ${player} left`)) break;
        party.members.delete(player); party.ready.delete(player); party.disconnected.delete(player); party.accepted.delete(player);
        if (party.leaderId === player) {
          party.leaderId = null;
          if (party.members.size > 0) party.pendingLeaderVacancy = true;
        }
        break;
      }
      case 'member_kicked': {
        check(actor === party.leaderId, 'PP012', `kick by non-leader ${actor}`);
        if (!check(party.members.has(player), 'PP003', `kick of non-member ${player}`)) break;
        check(player !== party.leaderId, 'PP012', 'leader was kicked instead of transferring leadership');
        party.members.delete(player); party.ready.delete(player); party.disconnected.delete(player);
        break;
      }
      case 'leader_transferred': {
        const to = ev.leaderId ?? ev.toPlayerId ?? player;
        if (check(party.members.has(to), 'PP004', `leadership transferred to non-member ${to}`)) {
          party.leaderId = to; party.pendingLeaderVacancy = false;
        }
        break;
      }
      case 'invite_sent': {
        check(party.members.has(actor), 'PP003', `invite sent by non-member ${actor}`);
        const to = ev.toPlayerId ?? ev.inviteeId;
        check(!party.members.has(to), 'PP007', `invite sent to existing member ${to}`);
        if (typeof ev.expiresAt === 'number' && typeof ev.t === 'number')
          check(ev.expiresAt > ev.t, 'PP016', 'invite expires at or before it was sent');
        if (ev.inviteId) {
          const prev = party.invites.get(ev.inviteId);
          check(!prev || prev.status !== 'pending', 'PP007', `invite id ${ev.inviteId} reused while still pending`);
        }
        if (ev.inviteId) party.invites.set(ev.inviteId, { to, expiresAt: ev.expiresAt ?? null, status: 'pending' });
        break;
      }
      case 'invite_accepted': case 'invite_declined': case 'invite_expired': {
        const invite = ev.inviteId ? party.invites.get(ev.inviteId) : null;
        if (ev.inviteId && !check(!!invite, 'PP007', `${ev.type} for unknown invite ${ev.inviteId}`)) break;
        if (invite) {
          check(invite.status === 'pending', 'PP007', `invite ${ev.inviteId} already ${invite.status}`);
          if (ev.type === 'invite_accepted' && typeof invite.expiresAt === 'number' && typeof ev.t === 'number')
            check(ev.t <= invite.expiresAt, 'PP007', `invite ${ev.inviteId} accepted after expiry (${ev.t} > ${invite.expiresAt})`);
          if (ev.type === 'invite_accepted') {
            const who = ev.playerId ?? ev.toPlayerId;
            if (who !== undefined && invite.to !== undefined)
              check(who === invite.to, 'PP007', `invite ${ev.inviteId} was for ${invite.to} but accepted by ${who}`);
            if (who !== undefined) check(!party.members.has(who), 'PP007', `invite ${ev.inviteId} accepted by existing member ${who}`);
            if (who !== undefined) party.invitedPlayers.add(who);
          }
          invite.status = ev.type.replace('invite_', '');
        }
        break;
      }
      case 'ready_changed': {
        if (!check(party.members.has(player), 'PP003', `ready change by non-member ${player}`)) break;
        if (opts.lockOnQueue) check(party.phase === 'lobby', 'PP014', `ready changed while phase is ${party.phase}`);
        party.ready.set(player, ev.ready !== false);
        break;
      }
      case 'queue_started': {
        check(actor === party.leaderId, 'PP006', `queue started by non-leader ${actor}`);
        check(party.phase === 'lobby', 'PP014', `queue started while phase is ${party.phase}`);
        check(party.members.size >= opts.minPlayers, 'PP015', `queue started with ${party.members.size} member(s), minimum is ${opts.minPlayers}`);
        if (opts.requireAllReady) {
          const notReady = [...party.members].filter((m) => party.ready.get(m) !== true);
          check(notReady.length === 0, 'PP005', `queue started while not ready: ${notReady.join(', ')}`);
        }
        const offline = [...party.members].filter((m) => party.disconnected.has(m));
        check(offline.length === 0, 'PP011', `queue started with disconnected member(s): ${offline.join(', ')}`);
        party.phase = 'queued';
        break;
      }
      case 'queue_cancelled': {
        check(party.phase === 'queued' || party.phase === 'match_found', 'PP014', `queue cancelled while phase is ${party.phase}`);
        party.phase = 'lobby'; party.accepted.clear(); party.matchId = null;
        break;
      }
      case 'match_found': {
        check(party.phase === 'queued', 'PP008', `match found while phase is ${party.phase}`);
        party.phase = 'match_found'; party.matchId = ev.matchId ?? party.matchId; party.accepted.clear();
        break;
      }
      case 'match_accepted': case 'match_declined': {
        check(party.phase === 'match_found', 'PP008', `${ev.type} while phase is ${party.phase}`);
        if (!check(party.members.has(player), 'PP003', `${ev.type} by non-member ${player}`)) break;
        if (ev.type === 'match_accepted') party.accepted.add(player);
        else { party.phase = 'lobby'; party.accepted.clear(); party.matchId = null; }
        break;
      }
      case 'match_started': {
        if (!check(party.phase === 'match_found', 'PP008', `match started while phase is ${party.phase} (no accepted match)`)) break;
        const missing = [...party.members].filter((m) => !party.accepted.has(m));
        check(missing.length === 0, 'PP008', `match started before acceptance from: ${missing.join(', ')}`);
        check(party.members.size >= opts.minPlayers, 'PP015', `match started with ${party.members.size} member(s), minimum is ${opts.minPlayers}`);
        party.phase = 'in_match'; if (ev.matchId) party.matchId = ev.matchId;
        break;
      }
      case 'match_ended': {
        check(party.phase === 'in_match', 'PP008', `match ended while phase is ${party.phase}`);
        party.phase = 'lobby'; party.accepted.clear(); party.matchId = null;
        for (const m of party.members) party.ready.set(m, false);
        break;
      }
      case 'disconnected': {
        if (!check(party.members.has(player), 'PP011', `disconnect of non-member ${player}`)) break;
        check(!party.disconnected.has(player), 'PP011', `player ${player} disconnected twice`);
        party.disconnected.add(player);
        break;
      }
      case 'reconnected': {
        if (!check(party.members.has(player), 'PP011', `reconnect of non-member ${player}`)) break;
        check(party.disconnected.has(player), 'PP011', `player ${player} reconnected without disconnecting`);
        party.disconnected.delete(player);
        break;
      }
      case 'settings_changed': {
        if (typeof ev.capacity === 'number') {
          check(Number.isInteger(ev.capacity) && ev.capacity >= 1, 'PP017', `invalid capacity ${ev.capacity}`);
          check(ev.capacity >= party.members.size, 'PP017', `capacity shrunk to ${ev.capacity} below current size ${party.members.size}`);
          party.capacity = ev.capacity;
        }
        break;
      }
      case 'party_disbanded': {
        party.disbanded = true; party.pendingLeaderVacancy = false; party.phase = 'disbanded';
        break;
      }
    }
    if (halted) break;
  }

  for (const [partyId, party] of parties) {
    if (party.pendingLeaderVacancy)
      violations.push({ code: 'PP004', index: events.length - 1, type: 'end_of_trace', partyId, message: 'trace ends with members but no leader' });
    if (!party.disbanded && party.members.size > 0 && party.leaderId !== null && !party.members.has(party.leaderId))
      violations.push({ code: 'PP004', index: events.length - 1, type: 'end_of_trace', partyId, message: `leader ${party.leaderId} is not a member` });
  }

  const summary = {};
  for (const [partyId, p] of parties) {
    summary[partyId] = {
      members: [...p.members], leaderId: p.leaderId, capacity: p.capacity,
      phase: p.phase, disbanded: p.disbanded,
      ready: [...p.members].filter((m) => p.ready.get(m) === true),
      disconnected: [...p.disconnected],
    };
  }
  return { ok: violations.length === 0, violations, firstViolation: violations[0] || null, parties: summary, eventCount: events.length };
}

/**
 * Greedy counterexample minimization: repeatedly try deleting each event
 * (and then chunks) while the same violation code still occurs.
 * The result is 1-minimal: removing any single remaining event loses it.
 */
function minimizeTrace(events, options = {}) {
  const original = verifyTrace(events, options);
  if (original.ok) return { ok: true, minimized: events.slice(), violation: null, removed: 0 };
  const target = options.code || original.firstViolation.code;
  const stillFails = (candidate) =>
    candidate.length > 0 && verifyTrace(candidate, options).violations.some((v) => v.code === target);
  let current = events.slice();
  // Chunk removal first (fast on long traces), then single-event passes.
  for (let chunk = Math.floor(current.length / 2); chunk >= 1; chunk = Math.floor(chunk / 2)) {
    let i = 0;
    while (i < current.length) {
      const candidate = current.slice(0, i).concat(current.slice(i + chunk));
      if (stillFails(candidate)) current = candidate;
      else i += chunk;
    }
    if (chunk === 1) break;
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < current.length; i++) {
      const candidate = current.slice(0, i).concat(current.slice(i + 1));
      if (stillFails(candidate)) { current = candidate; changed = true; break; }
    }
  }
  const result = verifyTrace(current, options);
  return {
    ok: false,
    minimized: current,
    violation: result.violations.find((v) => v.code === target) || result.firstViolation,
    removed: events.length - current.length,
  };
}

function summarizeTrace(events, options = {}) {
  const report = verifyTrace(events, options);
  const counts = {};
  for (const ev of events) counts[ev.type] = (counts[ev.type] || 0) + 1;
  return { ok: report.ok, eventCount: events.length, counts, parties: report.parties, violations: report.violations };
}

module.exports = { verifyTrace, minimizeTrace, summarizeTrace, parseTrace, EVENT_TYPES: [...EVENT_TYPES] };
