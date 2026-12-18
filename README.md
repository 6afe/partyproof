# partyproof

**Verify a multiplayer party/lobby event trace against the invariants every
party system must hold — and shrink a failing trace to a minimal
counterexample.**

Party bugs are race bugs: the leader leaves during the ready check, an
invite is accepted after it expired, the queue starts with a disconnected
member, a fifth player joins a four-player party. They reproduce in
production logs, not in unit tests. partyproof takes the event trace your
server already logs (JSONL, engine-agnostic — Roblox, Unity, Godot, web
backend, test harness), replays it against a reference party model, and
reports every invariant violation with the exact event index. When a trace
fails, `minimize` delta-debugs it down to the smallest sub-trace that still
breaks the same rule, so a 10,000-line log becomes a 3-line bug report.

Zero dependencies. ESM + CJS. Node ≥ 18.

> **Honest scope:** partyproof verifies the trace you give it, in the event
> vocabulary below. It does not run your game, connect to your backend, or
> prove your implementation correct — it proves a recorded execution did
> or did not break party invariants, and hands you a minimal repro when it did.

## Why this exists (gap evidence)

Checked 2026-12-17 on npm, GitHub and the web:

- Matchmaking/party infrastructure is well served as *hosted services and
  frameworks* — e.g. Matching Hub (https://match.namtt.dev/), Specter
  multiplayer, AccelByte's admin-portal session debugging
  (https://docs.accelbyte.io/gaming-services/knowledge-base/debugging-mm-session/),
  Peerless session lifecycle (https://docs.playpeerless.com/multiplayer/sessions).
  They run or debug *their own* stack; none is an offline verifier you can
  point at your own logs in CI.
- Generic state-machine validators check reachability/dead ends of a graph
  you define; they know nothing about capacity, leadership, invite expiry,
  ready checks or match acceptance.
- `npm search` for party/session trace verification returns unrelated
  session-recording and tracing packages. No engine-agnostic party-trace
  verifier with counterexample minimization was found.

partyproof fills that hole: verification-first, offline, and small enough
to run on every recorded playtest trace.

## Install

```sh
npm install partyproof
# or run once:
npx partyproof verify trace.jsonl
```

## Trace format

One JSON object per line. `t` (any monotonic clock) and the ids you have
are enough; unknown fields are ignored.

```jsonl
{"t":0,"type":"party_created","partyId":"p1","leaderId":"ana","capacity":4}
{"t":1,"type":"invite_sent","partyId":"p1","actorId":"ana","toPlayerId":"bo","inviteId":"i1","expiresAt":60}
{"t":2,"type":"invite_accepted","partyId":"p1","playerId":"bo","inviteId":"i1"}
{"t":3,"type":"member_joined","partyId":"p1","playerId":"bo"}
{"t":4,"type":"ready_changed","partyId":"p1","playerId":"ana","ready":true}
{"t":5,"type":"ready_changed","partyId":"p1","playerId":"bo","ready":true}
{"t":6,"type":"queue_started","partyId":"p1","actorId":"ana"}
{"t":7,"type":"match_found","partyId":"p1","matchId":"m1"}
{"t":8,"type":"match_accepted","partyId":"p1","playerId":"ana"}
{"t":9,"type":"match_accepted","partyId":"p1","playerId":"bo"}
{"t":10,"type":"match_started","partyId":"p1","matchId":"m1"}
{"t":11,"type":"match_ended","partyId":"p1","matchId":"m1"}
```

Event types: `party_created`, `member_joined`, `member_left`,
`member_kicked`, `leader_transferred`, `invite_sent`, `invite_accepted`,
`invite_declined`, `invite_expired`, `ready_changed`, `queue_started`,
`queue_cancelled`, `match_found`, `match_accepted`, `match_declined`,
`match_started`, `match_ended`, `disconnected`, `reconnected`,
`settings_changed`, `party_disbanded`. Multiple parties may interleave in
one trace; each is modelled independently.

## CLI

```sh
partyproof verify trace.jsonl [--json] [--capacity N] [--min-players N] [--no-require-ready]
                              [--no-lock-on-queue] [--require-invite] [--stop-at-first]
partyproof minimize trace.jsonl [--code PP001]   # smallest failing sub-trace, as JSONL
partyproof summary trace.jsonl [--json]
partyproof --version
cat server.log | partyproof verify -             # "-" reads the trace from stdin
```

```sh
$ npx partyproof verify examples/broken-trace.jsonl
VIOLATION PP001 at event #2 (member_joined) party=p1 — party size 3 exceeds capacity 2
VIOLATION PP006 at event #4 (queue_started) party=p1 — queue started by non-leader bo
VIOLATION PP005 at event #4 (queue_started) party=p1 — queue started while not ready: bo, cy
(exit code 1)

$ npx partyproof minimize examples/broken-trace.jsonl
# PP001: party size 3 exceeds capacity 2 (removed 2 of 5 events)
{"t":0,"type":"party_created","partyId":"p1","leaderId":"ana","capacity":2}
{"t":1,"type":"member_joined","partyId":"p1","playerId":"bo"}
{"t":2,"type":"member_joined","partyId":"p1","playerId":"cy"}
```

Exit codes: `0` trace holds, `1` invariant violated, `2` usage/IO error (unknown option, bad number, unreadable file).

## Library

```js
import { verifyTrace, minimizeTrace, parseTrace } from 'partyproof';
// or: const { verifyTrace } = require('partyproof');

const events = parseTrace(jsonlText);
const report = verifyTrace(events, { minPlayers: 2, requireAllReady: true });
// { ok, violations: [{ code, index, type, partyId, message }],
//   firstViolation, parties: { p1: { members, leaderId, phase, … } }, eventCount }

const { minimized, violation, removed } = minimizeTrace(events);
// minimized is 1-minimal: removing any single remaining event loses the violation.
```

Options: `capacity` (default when `party_created` omits it), `minPlayers`,
`requireAllReady` (default `true`), `lockOnQueue` (default `true`: no joins
or ready flips while queued/in match), `requireInvite` (default `false`: every
`member_joined` must follow an accepted invite for that player; for
invite-only parties), `stopAtFirst`.

## Invariants

| Code | Invariant |
|---|---|
| PP001 | Party size never exceeds capacity |
| PP002 | No duplicate membership |
| PP003 | Only members act (ready, leave, kick target, invite sender, match accept) |
| PP004 | A party with members always has a leader who is a member; leadership transfers immediately when the leader leaves |
| PP005 | Queue starts only when every member is ready |
| PP006 | Only the leader starts the queue |
| PP007 | Invites are accepted once, before expiry, by the invited non-member, and exist; invite ids are not reused while pending |
| PP008 | Match lifecycle order: queue → found → all accept → start → end |
| PP009 | No events after `party_disbanded` |
| PP010 | Timestamps never go backwards |
| PP011 | Disconnect/reconnect pairing; no queueing with offline members |
| PP012 | Only the leader kicks; the leader is not kicked |
| PP013 | Party exists, is created once, and is joinable (not locked) |
| PP014 | Phase-legal transitions (ready flips, queue cancel, …) |
| PP015 | Minimum player count for queue/match |
| PP016 | Invite expiry is after it was sent |
| PP017 | Capacity is valid and never shrinks below current size |
| PP018 | Malformed event: not a JSON object, or missing `partyId` / `playerId` (or an alias) |
| PP019 | With `requireInvite`: joined without an accepted invite |
| PP000 | Unknown event type |

## Limitations

- Your logs must be mapped to the event vocabulary above (a thin adapter).
- A trace that omits events can pass while the real system misbehaved;
  log at the authority (server), not the client.
- Minimization preserves the *first* violation code (or `--code`); a trace
  with several distinct bugs should be minimized once per code.

## License

MIT
