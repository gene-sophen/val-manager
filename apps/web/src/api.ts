import type { SyntheticEvent } from 'react';
import type {
  AuthUser,
  CareerProfile,
  CatalogResponse,
  EconomyDirective,
  EventOutcomeResult,
  GeneratedPack,
  LegacyImportSummary,
  MapId,
  MatchView,
  PlayerCard,
  PrepActionResult,
  RosterValidation,
  RoundFrameSummary,
  ScoutFocus,
  SeasonView,
  Side,
  StepRoundResponse,
  TacticalPriorities,
} from './types';

const TOKEN_KEY = 'val_manager_token_v1';
const DEFAULT_TIMEOUT_MS = 20_000;

export const PORTRAIT_FALLBACK_DATA_URI =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" fill="#eef2f7"/><circle cx="60" cy="44" r="22" fill="#cbd5e1"/><path d="M24 108c4-22 18-34 36-34s32 12 36 34z" fill="#cbd5e1"/></svg>`
  );

export const CLUB_LOGO_FALLBACK_DATA_URI =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M32 6l22 8v18c0 13-9 22-22 26C19 54 10 45 10 32V14l22-8z" fill="#eff6ff" stroke="#2563eb" stroke-width="4"/><circle cx="32" cy="30" r="8" fill="#2563eb"/></svg>`
  );

export const AGENT_FALLBACK_DATA_URI =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#f1f5f9"/><polygon points="32,12 52,32 32,52 12,32" fill="#94a3b8"/></svg>`
  );

export function applyImageFallback(fallbackUri: string) {
  return (e: SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    if (img.dataset.fallbackApplied === '1') return;
    img.dataset.fallbackApplied = '1';
    img.src = fallbackUri;
  };
}

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage quota errors
  }
}

export function assetUrl(subpath: string): string {
  const parts = subpath.split('/').map((s) => encodeURIComponent(s));
  return `/assets/${parts.join('/')}`;
}

export function cardPortraitUrl(card: Pick<PlayerCard, 'tier' | 'portraitFile'>): string {
  if (!card.portraitFile) return PORTRAIT_FALLBACK_DATA_URI;
  const folder = card.tier === '钻' ? '钻卡素材' : '选手半身像';
  return assetUrl(`${folder}/${card.portraitFile}`);
}

export function clubLogoUrl(clubId: string, logoFile?: string): string {
  if (!clubId && !logoFile) return CLUB_LOGO_FALLBACK_DATA_URI;
  return assetUrl(`队伍logo/${logoFile || `${clubId}.png`}`);
}

export function mapPosterUrl(mapId: MapId): string {
  return assetUrl(`地图官方/${mapId}.webp`);
}

const AGENT_AVATAR_OVERRIDES: Record<string, string> = {
  'K/O': 'KO.png',
  '壹决': '壹决.jpg',
  '幻棱': '幻棱.jpg',
};

export function agentAvatarUrl(agentName: string): string {
  if (!agentName) return AGENT_FALLBACK_DATA_URI;
  const file = AGENT_AVATAR_OVERRIDES[agentName] ?? `${agentName}.png`;
  return assetUrl(`英雄头像/${file}`);
}

/**
 * Produce a bounded pure-ASCII Idempotency-Key (<= 64 chars) using FNV-1a hashing
 * so non-ASCII Chinese cardIds or long payloads never trigger Fetch ISO-8859-1 header TypeError.
 */
export function asciiIdemKey(prefix: string, raw: string): string {
  const safePrefix =
    prefix
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 24) || 'req';

  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    h1 ^= code & 0xff;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h1 ^= (code >>> 8) & 0xff;
    h1 = Math.imul(h1, 0x01000193) >>> 0;

    h2 ^= code;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    h2 = ((h2 << 13) | (h2 >>> 19)) >>> 0;
  }

  const hashPart = `${h1.toString(36)}-${h2.toString(36)}`;
  return `${safePrefix}-${hashPart}`.slice(0, 64);
}

async function request<T>(
  method: string,
  path: string,
  options: { body?: unknown; idempotencyKey?: string; timeoutMs?: number } = {}
): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('网络已断开，请检查连接后重试');
  }

  const headers: Record<string, string> = {};
  const token = getStoredToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;

  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('请求超时，请稍后重试');
    }
    throw new Error('网络连接失败，请检查服务是否可用');
  } finally {
    clearTimeout(timer);
  }

  const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
  if (!res.ok) {
    const msg = data?.error?.message || `请求失败 (${res.status})`;
    throw new Error(msg);
  }
  return data as T;
}

export const api = {
  getCatalog: () => request<CatalogResponse>('GET', '/api/catalog'),
  createGuest: () => request<{ token: string; user: AuthUser }>('POST', '/api/auth/guest'),
  login: (username: string, password: string) =>
    request<{ token: string; user: AuthUser }>('POST', '/api/auth/login', { body: { username, password } }),
  bindAccount: (username: string, password: string) =>
    request<{ token: string; user: AuthUser }>('POST', '/api/auth/bind', { body: { username, password } }),
  logout: () => request<{ ok?: boolean }>('POST', '/api/auth/logout', { timeoutMs: 5000 }),
  getMe: () =>
    request<{
      user: AuthUser;
      career: CareerProfile;
      scoutingPerks: { revealedOpponentMaps: number; revealOpponentStarCondition: boolean };
      activeSeason: { id: string; club_id: string; status: string } | null;
    }>('GET', '/api/auth/me'),
  importLegacyBackup: (backup: Record<string, unknown>) =>
    request<{ career: CareerProfile; summary: LegacyImportSummary }>('POST', '/api/career/import-legacy', {
      body: backup,
    }),

  startSeason: (clubId: string, seed?: string) =>
    request<SeasonView>('POST', '/api/seasons', {
      body: { clubId, seed },
    }),
  getSeason: (seasonId: string) => request<SeasonView>('GET', `/api/seasons/${seasonId}`),
  saveDraft: (seasonId: string, packIndex: number, cardIds: string[]) =>
    request<{ packIndex: number; cardIds: string[]; validation: RosterValidation }>(
      'PUT',
      `/api/seasons/${seasonId}/draft`,
      {
        body: { packIndex, cardIds },
      }
    ),
  confirmRoster: (seasonId: string, packIndex: number, cardIds: string[], iglPlayerId?: string) =>
    request<SeasonView>('POST', `/api/seasons/${seasonId}/roster/confirm`, {
      body: { packIndex, cardIds, iglPlayerId },
      idempotencyKey: asciiIdemKey('confirm-roster', `${seasonId}:${packIndex}:${cardIds.join(',')}`),
    }),
  applyPrepAction: (
    seasonId: string,
    payload: Record<string, unknown>,
    stageIndex = 0,
    pointsSpent = 0
  ) =>
    request<{ result: PrepActionResult; season: SeasonView }>('POST', `/api/seasons/${seasonId}/prep/action`, {
      body: payload,
      idempotencyKey: asciiIdemKey(
        'prep',
        `${seasonId}:s${stageIndex}:p${pointsSpent}:${String(payload.actionId ?? 'action')}:${JSON.stringify(payload)}`
      ),
    }),
  resolveEvent: (seasonId: string, stageIndex: number, optionId: string) =>
    request<{ outcome: EventOutcomeResult; season: SeasonView }>('POST', `/api/seasons/${seasonId}/prep/event`, {
      body: { optionId },
      idempotencyKey: asciiIdemKey('event', `${seasonId}:s${stageIndex}:${optionId}`),
    }),
  confirmTransfer: (seasonId: string, cardIds: string[], iglPlayerId?: string, stageIndex = 0) =>
    request<{ retainedCount: number; swappedCount?: number; season: SeasonView }>('POST', `/api/seasons/${seasonId}/transfer/confirm`, {
      body: { cardIds, iglPlayerId },
      idempotencyKey: asciiIdemKey('transfer', `${seasonId}:s${stageIndex}:${cardIds.join(',')}:${iglPlayerId ?? ''}`),
    }),
  rerollTransfer: (seasonId: string, stageIndex = 0, attempt = 1) =>
    request<{ pack: GeneratedPack; transferRerollsLeft: number; season: SeasonView }>(
      'POST',
      `/api/seasons/${seasonId}/transfer/reroll`,
      {
        idempotencyKey: asciiIdemKey('tx-reroll', `${seasonId}:s${stageIndex}:r${attempt}`),
      }
    ),
  openScoutPack: (seasonId: string, focus: ScoutFocus, stageIndex = 0) =>
    request<{ pack: GeneratedPack; season: SeasonView }>('POST', `/api/seasons/${seasonId}/scout/open`, {
      body: { focus },
      idempotencyKey: asciiIdemKey('scout-open', `${seasonId}:s${stageIndex}:${focus}`),
    }),
  resolveScoutPack: (
    seasonId: string,
    payload: { cardIds?: string[]; skip?: boolean; iglPlayerId?: string },
    stageIndex = 0
  ) =>
    request<{ retainedCount: number; swappedCount: number; season: SeasonView }>(
      'POST',
      `/api/seasons/${seasonId}/scout/resolve`,
      {
        body: payload,
        idempotencyKey: asciiIdemKey(
          'scout-resolve',
          `${seasonId}:s${stageIndex}:${payload.skip ? 'skip' : (payload.cardIds ?? []).join(',')}`
        ),
      }
    ),
  abandonSeason: (seasonId: string) =>
    request<{ archived: Record<string, unknown>; career: CareerProfile }>('POST', `/api/seasons/${seasonId}/abandon`),

  createStageMatch: (seasonId: string, isGrandFinal = false) =>
    request<MatchView>('POST', `/api/seasons/${seasonId}/matches`, { body: { isGrandFinal } }),
  getMatch: (matchId: string) => request<MatchView>('GET', `/api/matches/${matchId}`),
  submitVeto: (matchId: string, payload: { mapId?: MapId; side?: Side }) =>
    request<MatchView>('POST', `/api/matches/${matchId}/veto`, { body: payload }),
  updateMatchPrep: (
    matchId: string,
    payload: {
      mapIndex?: number;
      agents?: [string, string, string, string, string];
      priorities?: TacticalPriorities;
      iglPlayerId?: string;
      resetRecommended?: boolean;
      startLive?: boolean;
    }
  ) => request<MatchView>('PUT', `/api/matches/${matchId}/prep`, { body: payload }),
  stepRound: (matchId: string) => request<StepRoundResponse>('POST', `/api/matches/${matchId}/round/step`),
  simulateRestOfMap: (matchId: string) =>
    request<StepRoundResponse>('POST', `/api/matches/${matchId}/map/simulate`),
  callTimeout: (
    matchId: string,
    payload: { priorities?: TacticalPriorities; economyDirective?: EconomyDirective; iglPlayerId?: string }
  ) => request<{ ok: boolean; match: MatchView }>('POST', `/api/matches/${matchId}/timeout`, { body: payload }),
  applyHalftime: (
    matchId: string,
    payload: { priorities?: TacticalPriorities; economyDirective?: EconomyDirective; iglPlayerId?: string }
  ) => request<{ ok: boolean; match: MatchView }>('POST', `/api/matches/${matchId}/halftime`, { body: payload }),
  getRoundFrame: (matchId: string, mapIndex: number, roundNumber: number) =>
    request<RoundFrameSummary>('GET', `/api/matches/${matchId}/maps/${mapIndex}/rounds/${roundNumber}`),
};
