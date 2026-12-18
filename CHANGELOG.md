# Changelog

## 1.1.0 — 2026-12-17
Not yet published to npm (1.0.0 never reached the registry), so this is the first release a user would get.

### Added
- **PP018** malformed events: a trace entry that is not a JSON object, or a known event missing `partyId` / `playerId` (aliases `leaderId|toPlayerId`, `toPlayerId|inviteeId` honoured). Before, such events silently added a member called "undefined" or produced a misleading "unknown party undefined".
- **PP019** + option `requireInvite` (CLI `--require-invite`): for invite-only parties every `member_joined` must follow an accepted invite for that player. Off by default.
- CLI: `-` reads the trace from stdin; `--stop-at-first`, `--no-lock-on-queue`, `--require-invite`, `--version`; unknown options, non-integer `--capacity`/`--min-players` and more than one file now exit 2 with a message (before they were ignored or became `NaN`).
- TypeScript: `EventType` and `ViolationCode` unions; `Violation.code` and `minimizeTrace({ code })` are typed with them; `requireInvite` in `VerifyOptions`.
- 9 new tests (CLI exit codes via child process, stdin, new codes, a README/code table sync check).

### Changed (stricter PP007)
- An invite accepted by a player it was not sent to, or by someone already a member, is now PP007 (the README already claimed "by a non-member"). Re-using an `inviteId` while the previous one is still pending is PP007.
- A non-created event without `partyId` is PP018 instead of PP013.

## 1.0.0
Initial release.
