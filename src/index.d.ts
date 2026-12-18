export interface PartyEvent { type: string; partyId: string; t?: number; playerId?: string; actorId?: string; leaderId?: string; toPlayerId?: string; inviteId?: string; expiresAt?: number; ready?: boolean; capacity?: number; matchId?: string; [k: string]: unknown; }
export type EventType = 'party_created' | 'member_joined' | 'member_left' | 'member_kicked' | 'leader_transferred' | 'invite_sent' | 'invite_accepted' | 'invite_declined' | 'invite_expired' | 'ready_changed' | 'queue_started' | 'queue_cancelled' | 'match_found' | 'match_accepted' | 'match_declined' | 'match_started' | 'match_ended' | 'disconnected' | 'reconnected' | 'settings_changed' | 'party_disbanded';
export type ViolationCode = 'PP000' | 'PP001' | 'PP002' | 'PP003' | 'PP004' | 'PP005' | 'PP006' | 'PP007' | 'PP008' | 'PP009' | 'PP010' | 'PP011' | 'PP012' | 'PP013' | 'PP014' | 'PP015' | 'PP016' | 'PP017' | 'PP018' | 'PP019';
export interface VerifyOptions { capacity?: number | null; minPlayers?: number; requireAllReady?: boolean; lockOnQueue?: boolean; stopAtFirst?: boolean; /** every member_joined must follow an accepted invite (PP019) */ requireInvite?: boolean; }
export interface Violation { code: ViolationCode; index: number; type: string; partyId: string; message: string; }
export interface PartySummary { members: string[]; leaderId: string | null; capacity: number | null; phase: string; disbanded: boolean; ready: string[]; disconnected: string[]; }
export interface VerifyReport { ok: boolean; violations: Violation[]; firstViolation: Violation | null; parties: Record<string, PartySummary>; eventCount: number; }
export declare function verifyTrace(events: PartyEvent[], options?: VerifyOptions): VerifyReport;
export declare function minimizeTrace(events: PartyEvent[], options?: VerifyOptions & { code?: ViolationCode }): { ok: boolean; minimized: PartyEvent[]; violation: Violation | null; removed: number };
export declare function summarizeTrace(events: PartyEvent[], options?: VerifyOptions): { ok: boolean; eventCount: number; counts: Record<string, number>; parties: Record<string, PartySummary>; violations: Violation[] };
export declare function parseTrace(text: string): PartyEvent[];
export declare const EVENT_TYPES: EventType[];
declare const _default: { verifyTrace: typeof verifyTrace; minimizeTrace: typeof minimizeTrace; summarizeTrace: typeof summarizeTrace; parseTrace: typeof parseTrace; EVENT_TYPES: string[] };
export default _default;
