import type {
  AuthUser,
  CareerProfile,
  CatalogResponse,
  EconomyDirective,
  MapId,
  MatchView,
  PlayerCard,
  RoundFrameSummary,
  SeasonView,
  Side,
  TacticalPriorities,
} from './types';

const TOKEN_KEY = 'val_manager_token_v1';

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
  if (!card.portraitFile) return assetUrl('队伍logo/fallback.png');
  const folder = card.tier === '钻' ? '钻卡素材' : '选手半身像';
  return assetUrl(`${folder}/${card.portraitFile}`);
}

export function clubLogoUrl(clubId: string, logoFile?: string): string {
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
  const file = AGENT_AVATAR_OVERRIDES[agentName] ?? `${agentName}.png`;
  return assetUrl(`英雄头像/${file}`);
}

async function request<T>(
  method: string,
  path: string,
  options: { body?: unknown; idempotencyKey?: string } = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  const token = getStoredToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;

  const res = await fetch(path, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || `请求失败 (${res.status})`;
    throw new Error(msg);
  }
  return data as T;
}

export const api = {
  getCatalog: () => request<CatalogResponse>('GET', '/api/catalog'),
  createGuest: () => request<{ token: string; user: AuthUser }>('POST', '/api/auth/guest'),
  register: (username: string, password: string) =>
    request<{ token: string; user: AuthUser }>('POST', '/api/auth/register', { body: { username, password } }),
  login: (username: string, password: string) =>
    request<{ token: string; user: AuthUser }>('POST', '/api/auth/login', { body: { username, password } }),
  bindAccount: (username: string, password: string) =>
    request<{ token: string; user: AuthUser }>('POST', '/api/auth/bind', { body: { username, password } }),
  getMe: () =>
    request<{
      user: AuthUser;
      career: CareerProfile;
      scoutingPerks: { revealedOpponentMaps: number; revealOpponentStarCondition: boolean };
      activeSeason: { id: string; club_id: string; status: string } | null;
    }>('GET', '/api/auth/me'),
  importLegacyBackup: (backup: Record<string, unknown>) =>
    request<{ career: CareerProfile; summary: any }>('POST', '/api/career/import-legacy', { body: backup }),

  startSeason: (clubId: string, seed?: string) =>
    request<SeasonView>('POST', '/api/seasons', {
      body: { clubId, seed },
      idempotencyKey: `start-${clubId}-${Date.now()}`,
    }),
  getSeason: (seasonId: string) => request<SeasonView>('GET', `/api/seasons/${seasonId}`),
  saveDraft: (seasonId: string, packIndex: number, cardIds: string[]) =>
    request<{ packIndex: number; cardIds: string[]; validation: any }>('PUT', `/api/seasons/${seasonId}/draft`, {
      body: { packIndex, cardIds },
    }),
  confirmRoster: (seasonId: string, packIndex: number, cardIds: string[], iglPlayerId?: string) =>
    request<SeasonView>('POST', `/api/seasons/${seasonId}/roster/confirm`, {
      body: { packIndex, cardIds, iglPlayerId },
      idempotencyKey: `confirm-roster-${seasonId}-${packIndex}`,
    }),
  applyPrepAction: (seasonId: string, payload: Record<string, unknown>) =>
    request<{ result: any; season: SeasonView }>('POST', `/api/seasons/${seasonId}/prep/action`, {
      body: payload,
      idempotencyKey: `prep-${seasonId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    }),
  resolveEvent: (seasonId: string, optionId: string) =>
    request<{ outcome: any; season: SeasonView }>('POST', `/api/seasons/${seasonId}/prep/event`, {
      body: { optionId },
      idempotencyKey: `event-${seasonId}-${optionId}`,
    }),
  confirmTransfer: (seasonId: string, cardIds: string[], iglPlayerId?: string) =>
    request<{ retainedCount: number; season: SeasonView }>('POST', `/api/seasons/${seasonId}/transfer/confirm`, {
      body: { cardIds, iglPlayerId },
      idempotencyKey: `transfer-${seasonId}-${Date.now()}`,
    }),
  abandonSeason: (seasonId: string) =>
    request<{ archived: any; career: CareerProfile }>('POST', `/api/seasons/${seasonId}/abandon`),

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
      startLive?: boolean;
    }
  ) => request<MatchView>('PUT', `/api/matches/${matchId}/prep`, { body: payload }),
  stepRound: (matchId: string) =>
    request<{
      newRounds: RoundFrameSummary[];
      mapReview: any;
      mapSettlement: any;
      seriesCompleted: boolean;
      match: MatchView;
    }>('POST', `/api/matches/${matchId}/round/step`),
  simulateRestOfMap: (matchId: string) =>
    request<{
      newRounds: RoundFrameSummary[];
      mapReview: any;
      mapSettlement: any;
      seriesCompleted: boolean;
      match: MatchView;
    }>('POST', `/api/matches/${matchId}/map/simulate`),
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
