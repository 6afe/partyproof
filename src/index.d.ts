export interface PartyEvent { type: string; partyId: string; t?: number; playerId?: string; actorId?: string; leaderId?: string; toPlayerId?: string; inviteId?: string; expiresAt?: number; ready?: boolean; capacity?: number; matchId?: string; [k: string]: unknown; }
export interface VerifyOptions { capacity?: number | null; minPlayers?: number; requireAllReady?: boolean; lockOnQueue?: boolean; stopAtFirst?: boolean; }
export interface Violation { code: string; index: number; type: string; partyId: string; message: string; }
export interface PartySummary { members: string[]; leaderId: string | null; capacity: number | null; phase: string; disbanded: boolean; ready: string[]; disconnected: string[]; }
export interface VerifyReport { ok: boolean; violations: Violation[]; firstViolation: Violation | null; parties: Record<string, PartySummary>; eventCount: number; }
export declare function verifyTrace(events: PartyEvent[], options?: VerifyOptions): VerifyReport;
export declare function minimizeTrace(events: PartyEvent[], options?: VerifyOptions & { code?: string }): { ok: boolean; minimized: PartyEvent[]; violation: Violation | null; removed: number };
export declare function summarizeTrace(events: PartyEvent[], options?: VerifyOptions): { ok: boolean; eventCount: number; counts: Record<string, number>; parties: Record<string, PartySummary>; violations: Violation[] };
export declare function parseTrace(text: string): PartyEvent[];
export declare const EVENT_TYPES: string[];
declare const _default: { verifyTrace: typeof verifyTrace; minimizeTrace: typeof minimizeTrace; summarizeTrace: typeof summarizeTrace; parseTrace: typeof parseTrace; EVENT_TYPES: string[] };
export default _default;
