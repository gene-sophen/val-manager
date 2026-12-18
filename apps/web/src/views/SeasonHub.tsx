import { useEffect, useMemo, useRef, useState } from 'react';
import {
  applyImageFallback,
  cardPortraitUrl,
  CLUB_LOGO_FALLBACK_DATA_URI,
  clubLogoUrl,
  PORTRAIT_FALLBACK_DATA_URI,
} from '../api';
import { sfx } from '../audio/sfx';
import { BottomSheet } from '../components/BottomSheet';
import {
  IconBrain,
  IconMap,
  IconShield,
  IconSparkle,
  IconTarget,
  IconUsers,
  IconZap,
} from '../components/Icons';
import { StageSettlementModal } from '../components/StageSettlementModal';
import {
  getAgentRole,
  ROLE_LABELS,
  TACTIC_NAMES,
  type CatalogResponse,
  type MapId,
  type PlayerMomentumTag,
  type SeasonView,
  type Side,
  type StageResultRecord,
  type StageSettlementSummary,
} from '../types';

function momentumBadgeClass(tone: PlayerMomentumTag['tone']): string {
  if (tone === 'hot') return 'badge-amber';
  if (tone === 'new') return 'badge-cyan';
  if (tone === 'reunion') return 'badge-green';
  return 'badge-blue';
}

interface SeasonHubProps {
  catalog: CatalogResponse;
  season: SeasonView;
  busy: boolean;
  onPrepAction: (payload: Record<string, unknown>) => Promise<void>;
  onResolveEvent: (optionId: string, stageIndex: number) => Promise<void>;
  onLaunchMatch: () => Promise<void>;
  onLaunchGrandFinal?: () => Promise<void>;
  onGoTransfer: () => void;
  onAbandonSeason: () => Promise<void>;
  onStartNewSeason: () => void;
  onOpenAlbum?: () => void;
  onNotify?: (msg: string) => void;
}

type PrepPillarFilter = 'all' | 'player' | 'team' | 'map' | 'tactics' | 'coach';
type PillarDeltaKey = 'player' | 'team' | 'coach' | 'mapComp' | 'tactics' | 'overall';

interface PrepVisualDescriptor {
  pillar: Exclude<PrepPillarFilter, 'all'>;
  pillarLabel: string;
  title: string;
  gainTag: string;
  costTag?: string;
  noteTag?: string;
  icon: typeof IconTarget;
}

const PREP_PILLAR_FILTERS: ReadonlyArray<{ id: PrepPillarFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'player', label: '选手' },
  { id: 'team', label: '队伍' },
  { id: 'map', label: '地图' },
  { id: 'tactics', label: '战术' },
  { id: 'coach', label: '教练' },
];

const PREP_VISUAL_MAP: Record<string, PrepVisualDescriptor> = {
  player_stat_focus: {
    pillar: 'player',
    pillarLabel: '选手',
    title: '核心专项集训',
    gainTag: '核心 +10/+4 · 全队 +2',
    costTag: '状态 -2',
    icon: IconTarget,
  },
  player_agent_expand: {
    pillar: 'player',
    pillarLabel: '选手',
    title: '特工拓池精研',
    gainTag: '新特工 + 协4/意3',
    noteTag: '补齐位置缺口',
    icon: IconSparkle,
  },
  team_bond_retreat: {
    pillar: 'team',
    pillarLabel: '队伍',
    title: '凝聚团建破冰',
    gainTag: '羁绊 +12 · 状态 +10',
    costTag: '熟练 -3',
    icon: IconUsers,
  },
  team_intense_scrim: {
    pillar: 'team',
    pillarLabel: '队伍',
    title: '魔鬼高压合练',
    gainTag: '熟练 +13 · 羁绊 +5',
    costTag: '状态 -8',
    icon: IconShield,
  },
  map_signature_drill: {
    pillar: 'map',
    pillarLabel: '地图',
    title: '专精打磨绝活图',
    gainTag: '指定图 +16',
    costTag: '2冷门图 -2',
    icon: IconMap,
  },
  map_weakness_patch: {
    pillar: 'map',
    pillarLabel: '地图',
    title: '双弱图体系补课',
    gainTag: '最弱 2 图各 +11',
    noteTag: '快速脱雷区',
    icon: IconMap,
  },
  tactic_signature_drill: {
    pillar: 'tactics',
    pillarLabel: '战术',
    title: '招牌战术专精',
    gainTag: '指定战术 +15',
    costTag: '竞品战术 -4',
    icon: IconZap,
  },
  coach_tactics_study: {
    pillar: 'coach',
    pillarLabel: '教练',
    title: '教练战术研发',
    gainTag: '战术 +7 · 熟练 +3',
    noteTag: '教练永久继承',
    icon: IconBrain,
  },
  coach_clutch_drill: {
    pillar: 'coach',
    pillarLabel: '教练',
    title: '教练临场演练',
    gainTag: '临场 +7 · 状态 +4',
    noteTag: '教练永久继承',
    icon: IconBrain,
  },
};

const STAT_LABELS: Record<'AIM' | 'SYN' | 'SEN', string> = {
  AIM: '枪法',
  SYN: '协同',
  SEN: '意识',
};

const PILLAR_HELP: Record<string, { title: string; tip: string }> = {
  player: { title: '选手支柱', tip: '由五人三维与本赛年“核心专项集训”加成共同决定，影响对枪与首杀。' },
  team: { title: '队伍支柱', tip: '由羁绊、熟练、状态决定，保留俱乐部原生风格底蕴，影响补枪协同与失误率。' },
  coach: { title: '教练支柱', tip: '由教练战术与临场决定（永久跨年继承），放大战术克制与暂停效果。' },
  mapComp: { title: '地图阵容', tip: '取当前 7 图池中前 5 张主战图均分（剔除 2 张可 Ban 雷区图），75+ 绝活图可迫使对手尊重禁用。' },
  tactics: { title: '招牌战术', tip: '由攻防五类战术熟练度决定，80+ 招牌体系在排序靠前时威力倍增。' },
};

function buildStageSummary(
  rec: StageResultRecord,
  season: SeasonView,
  catalog: CatalogResponse
): StageSettlementSummary {
  const stageMeta = catalog.stages.find((s) => s.index === rec.stageIndex);
  const stageName = rec.stageName || stageMeta?.name || `第 ${rec.stageIndex + 1} 站`;
  const skippedAfter = season.stageResults.find(
    (r) => r.stageIndex > rec.stageIndex && r.qualified === false
  );
  const skippedStageName = skippedAfter
    ? skippedAfter.stageName ||
      catalog.stages.find((s) => s.index === skippedAfter.stageIndex)?.name ||
      '大师赛'
    : null;
  const nextStageMeta = catalog.stages.find((s) => s.index === season.stageIndex);

  const seriesScoreHome =
    typeof rec.seriesScoreHome === 'number'
      ? rec.seriesScoreHome
      : rec.wonFeatured
        ? 2
        : 0;
  const seriesScoreAway =
    typeof rec.seriesScoreAway === 'number'
      ? rec.seriesScoreAway
      : rec.wonFeatured
        ? 0
        : 2;

  return {
    stageIndex: rec.stageIndex,
    stageName,
    seriesWon: Boolean(rec.wonFeatured ?? seriesScoreHome > seriesScoreAway),
    seriesScoreHome,
    seriesScoreAway,
    rank: rec.rank,
    pointsGain: rec.pointsGain,
    totalChampionshipPoints: season.championshipPoints,
    prestigeDelta: typeof rec.prestigeDelta === 'number' ? rec.prestigeDelta : 0,
    honorUnlocked: Boolean(rec.honorUnlocked ?? rec.rank <= 3),
    nextStageName: season.status === 'completed' ? null : (nextStageMeta?.name ?? null),
    missedMastersSkipped:
      skippedAfter && skippedStageName
        ? { stageName: skippedStageName, catchupGranted: Boolean(skippedAfter.catchupGranted ?? true) }
        : null,
    transferUnlocked: Boolean(rec.transferUnlocked && season.reinforcePack),
    scoutUnlocked: Boolean(rec.scoutUnlocked && season.pendingScoutPack),
    mapRotation: rec.mapRotation ?? null,
    seasonCompleted: season.status === 'completed',
  };
}

export function SeasonHub({
  catalog,
  season,
  busy,
  onPrepAction,
  onResolveEvent,
  onLaunchMatch,
  onLaunchGrandFinal,
  onGoTransfer,
  onAbandonSeason,
  onStartNewSeason,
  onOpenAlbum,
  onNotify,
}: SeasonHubProps) {
  const [hubTab, setHubTab] = useState<'prep' | 'schedule' | 'maps'>('prep');
  const [scheduleSubTab, setScheduleSubTab] = useState<'bracket' | 'standings' | 'calendar'>('bracket');
  const [prepFilter, setPrepFilter] = useState<PrepPillarFilter>('all');
  const [activePrepId, setActivePrepId] = useState<string | null>(null);
  const [eventSheetOpen, setEventSheetOpen] = useState<boolean>(false);
  const [abandonSheetOpen, setAbandonSheetOpen] = useState<boolean>(false);
  const [pillarHelpKey, setPillarHelpKey] = useState<string | null>(null);
  const [recapSummary, setRecapSummary] = useState<StageSettlementSummary | null>(null);

  const [targetPlayerId, setTargetPlayerId] = useState<string>(season.roster[0]?.playerId ?? '');
  const [targetStat, setTargetStat] = useState<'AIM' | 'SYN' | 'SEN'>('AIM');
  const [targetAgent, setTargetAgent] = useState<string>('');
  const [targetMapId, setTargetMapId] = useState<MapId>(season.activeMaps[0] ?? 'ascent');
  const [targetSide, setTargetSide] = useState<Side>('attack');
  const [targetTacticIndex, setTargetTacticIndex] = useState<number>(0);

  // Live 5-Pillar Delta Flash Feedback
  const prevPillarsRef = useRef<{ seasonId: string; pillars: SeasonView['fivePillars'] }>({
    seasonId: season.id,
    pillars: season.fivePillars,
  });
  const deltaTimerRef = useRef<number | null>(null);
  const [pillarDeltas, setPillarDeltas] = useState<Partial<Record<PillarDeltaKey, number>>>({});

  useEffect(() => {
    const prev = prevPillarsRef.current;
    if (prev.seasonId !== season.id) {
      prevPillarsRef.current = { seasonId: season.id, pillars: season.fivePillars };
      setPillarDeltas({});
      return;
    }
    if (prev.pillars && season.fivePillars) {
      const keys: PillarDeltaKey[] = ['player', 'team', 'coach', 'mapComp', 'tactics', 'overall'];
      const nextDeltas: Partial<Record<PillarDeltaKey, number>> = {};
      let changed = false;
      for (const k of keys) {
        const diff = Math.round(season.fivePillars[k] - prev.pillars[k]);
        if (diff !== 0) {
          nextDeltas[k] = diff;
          changed = true;
        }
      }
      if (changed) {
        setPillarDeltas(nextDeltas);
        if (deltaTimerRef.current !== null) {
          window.clearTimeout(deltaTimerRef.current);
        }
        deltaTimerRef.current = window.setTimeout(() => {
          setPillarDeltas({});
          deltaTimerRef.current = null;
        }, 2600);
      }
    }
    prevPillarsRef.current = { seasonId: season.id, pillars: season.fivePillars };
  }, [season.id, season.fivePillars]);

  useEffect(() => {
    return () => {
      if (deltaTimerRef.current !== null) {
        window.clearTimeout(deltaTimerRef.current);
      }
    };
  }, []);

  // Re-sync targetPlayerId & targetMapId whenever roster or activeMaps changes
  useEffect(() => {
    if (season.roster.length > 0 && !season.roster.some((p) => p.playerId === targetPlayerId)) {
      setTargetPlayerId(season.roster[0]!.playerId);
    }
  }, [season.roster, targetPlayerId]);

  useEffect(() => {
    if (season.activeMaps.length > 0 && !season.activeMaps.includes(targetMapId)) {
      setTargetMapId(season.activeMaps[0]!);
    }
  }, [season.activeMaps, targetMapId]);

  // Compute unlearned agents for the currently selected player (filtering base + extraAgents)
  const selectedPlayer = useMemo(
    () => season.roster.find((p) => p.playerId === targetPlayerId) ?? season.roster[0] ?? null,
    [season.roster, targetPlayerId]
  );

  const availableAgentsForPlayer = useMemo(() => {
    if (!selectedPlayer) return catalog.agents;
    const known = new Set<string>([
      ...selectedPlayer.agents,
      ...(season.seasonalBuffs?.[selectedPlayer.playerId]?.extraAgents ?? []),
    ]);
    return catalog.agents.filter((a) => !known.has(a));
  }, [selectedPlayer, season.seasonalBuffs, catalog.agents]);

  // Auto-select first unlearned agent whenever player or known pool changes
  useEffect(() => {
    if (availableAgentsForPlayer.length === 0) {
      if (targetAgent !== '') setTargetAgent('');
      return;
    }
    if (!availableAgentsForPlayer.includes(targetAgent)) {
      setTargetAgent(availableAgentsForPlayer[0]!);
    }
  }, [availableAgentsForPlayer, targetAgent]);

  const pillars = season.fivePillars;
  const prep = season.stagePrep;
  const activeCatalogItem = activePrepId ? catalog.stagePrepCatalog.find((a) => a.id === activePrepId) : null;
  const activeVisual = activePrepId ? PREP_VISUAL_MAP[activePrepId] : null;

  const getDynamicGainText = (actionId: string, fallback: string): string => {
    if (actionId === 'team_bond_retreat') {
      const bondGain = season.team.羁绊 >= 75 ? 5 : 7;
      return `羁绊 +${bondGain} · 状态 +6${season.team.羁绊 >= 75 ? '（高分递减）' : ''}`;
    }
    if (actionId === 'team_intense_scrim') {
      const masteryGain = season.team.熟练 >= 75 ? 5 : 8;
      const bondGain = season.team.羁绊 >= 75 ? 2 : 3;
      const diminished = season.team.熟练 >= 75 || season.team.羁绊 >= 75;
      return `熟练 +${masteryGain} · 羁绊 +${bondGain}${diminished ? '（高分递减）' : ''}`;
    }
    return fallback;
  };

  const handleApplyPrep = async () => {
    if (!activePrepId) return;
    if (activePrepId === 'player_agent_expand' && !targetAgent) {
      onNotify?.('该选手已掌握全部特工，请切换其他选手');
      return;
    }
    const payload: Record<string, unknown> = { actionId: activePrepId };
    if (activePrepId === 'player_stat_focus') {
      payload.targetPlayerId = targetPlayerId || season.roster[0]?.playerId;
      payload.targetStat = targetStat;
    } else if (activePrepId === 'player_agent_expand') {
      payload.targetPlayerId = targetPlayerId || season.roster[0]?.playerId;
      payload.targetAgent = targetAgent;
    } else if (activePrepId === 'map_signature_drill') {
      payload.targetMapId = targetMapId;
    } else if (activePrepId === 'tactic_signature_drill') {
      payload.targetSide = targetSide;
      payload.targetTacticIndex = targetTacticIndex;
    }
    await onPrepAction(payload);
    sfx.playUiTap();
    setActivePrepId(null);
  };

  const getBeforeAfterPreview = (): string | null => {
    if (!activePrepId) return null;
    if (activePrepId === 'player_stat_focus') {
      const p = selectedPlayer;
      if (!p) return null;
      const secondaryStat: 'AIM' | 'SYN' | 'SEN' =
        targetStat === 'AIM' ? 'SEN' : targetStat === 'SYN' ? 'SEN' : 'SYN';
      const buff = season.seasonalBuffs?.[p.playerId];
      const getBonus = (k: 'AIM' | 'SYN' | 'SEN') =>
        k === 'AIM' ? buff?.aimBonus ?? 0 : k === 'SYN' ? buff?.synBonus ?? 0 : buff?.senBonus ?? 0;

      const pBonusBefore = getBonus(targetStat);
      const pBonusAfter = Math.min(15, pBonusBefore + 6);
      const pCur = Math.min(100, p[targetStat] + pBonusBefore);
      const pNext = Math.min(100, p[targetStat] + pBonusAfter);

      const sBonusBefore = getBonus(secondaryStat);
      const sBonusAfter = Math.min(15, sBonusBefore + 2);
      const sCur = Math.min(100, p[secondaryStat] + sBonusBefore);
      const sNext = Math.min(100, p[secondaryStat] + sBonusAfter);

      const formCur = Math.round(season.team.状态);
      const formNext = Math.max(0, Math.round(season.team.状态 - 1));

      return `${p.name} ${STAT_LABELS[targetStat]} ${pCur} → ${pNext}（+${pBonusAfter - pBonusBefore}）· ${STAT_LABELS[secondaryStat]} ${sCur} → ${sNext}（+${sBonusAfter - sBonusBefore}）· 状态 ${formCur} → ${formNext}`;
    }
    if (activePrepId === 'player_agent_expand') {
      const p = selectedPlayer;
      if (!p) return null;
      if (!targetAgent) return `${p.name} 已掌握全部特工，请切换其他选手`;
      const roleLabel = ROLE_LABELS[getAgentRole(targetAgent)];
      return `为 ${p.name} 解锁 ${targetAgent}（${roleLabel}），本赛年可用`;
    }
    if (activePrepId === 'team_bond_retreat') {
      const bondGain = season.team.羁绊 >= 75 ? 5 : 7;
      const formGain = 6;
      return `羁绊 ${Math.round(season.team.羁绊)} → ${Math.min(100, Math.round(season.team.羁绊 + bondGain))}（+${bondGain}）· 状态 ${Math.round(season.team.状态)} → ${Math.min(100, Math.round(season.team.状态 + formGain))}（+${formGain}）· 熟练 ${Math.round(season.team.熟练)} → ${Math.max(0, Math.round(season.team.熟练 - 3))}（-3）`;
    }
    if (activePrepId === 'team_intense_scrim') {
      const masteryGain = season.team.熟练 >= 75 ? 5 : 8;
      const bondGain = season.team.羁绊 >= 75 ? 2 : 3;
      return `熟练 ${Math.round(season.team.熟练)} → ${Math.min(100, Math.round(season.team.熟练 + masteryGain))}（+${masteryGain}）· 羁绊 ${Math.round(season.team.羁绊)} → ${Math.min(100, Math.round(season.team.羁绊 + bondGain))}（+${bondGain}）· 状态 ${Math.round(season.team.状态)} → ${Math.max(0, Math.round(season.team.状态 - 9))}（-9）`;
    }
    if (activePrepId === 'map_signature_drill') {
      const raw = season.mapKnowledge[targetMapId] ?? 50;
      const cur = Math.round(raw);
      const next = Math.min(100, Math.round(raw + 11));
      const promoted = cur < 75 && next >= 75 ? '（晋升绝活图）' : '';
      return `${catalog.maps[targetMapId].name} ${cur} → ${next}${promoted} · 其余图 -1.5`;
    }
    if (activePrepId === 'map_weakness_patch') {
      const weakest = season.activeMaps
        .slice()
        .sort((a, b) => (season.mapKnowledge[a] ?? 50) - (season.mapKnowledge[b] ?? 50))
        .slice(0, 2);
      if (weakest.length === 0) return null;
      return weakest
        .map((m) => {
          const raw = season.mapKnowledge[m] ?? 50;
          return `${catalog.maps[m].name} ${Math.round(raw)} → ${Math.min(100, Math.round(raw + 5))}`;
        })
        .join(' · ');
    }
    if (activePrepId === 'tactic_signature_drill') {
      const arr = season.tacticalProfile[targetSide];
      const cur = Math.round(arr[targetTacticIndex]);
      const next = Math.min(100, Math.round(arr[targetTacticIndex] + 10));
      const others = [0, 1, 2, 3, 4].filter((i) => i !== targetTacticIndex);
      const activeRivals = others.filter((i) => arr[i]! > 20).sort((a, b) => arr[b]! - arr[a]!);
      const fallbackRivals = others.filter((i) => arr[i]! > 0).sort((a, b) => arr[b]! - arr[a]!);
      const rivalIdx = activeRivals[0] ?? fallbackRivals[0] ?? others[0]!;
      const rCur = Math.round(arr[rivalIdx]!);
      const rNext = Math.max(0, Math.round(arr[rivalIdx]! - 3));
      return `${TACTIC_NAMES[targetSide][targetTacticIndex]} ${cur} → ${next} · ${TACTIC_NAMES[targetSide][rivalIdx]} ${rCur} → ${rNext}`;
    }
    if (activePrepId === 'coach_tactics_study') {
      return `教练战术 ${Math.round(season.coach.战术)} → ${Math.min(100, Math.round(season.coach.战术 + 4))}（永久跨年继承）`;
    }
    if (activePrepId === 'coach_clutch_drill') {
      return `教练临场 ${Math.round(season.coach.临场)} → ${Math.min(100, Math.round(season.coach.临场 + 4))}（永久跨年继承）`;
    }
    return null;
  };

  const totalStages = catalog.stages.length || 8;
  const completedStagesCount = season.stageResults.length;
  const playedResults = season.stageResults.filter((r) => r.qualified !== false);
  const bestStageRank = playedResults.reduce<number | null>(
    (best, r) => (best === null ? r.rank : Math.min(best, r.rank)),
    null
  );
  const podiumCount = playedResults.filter((r) => r.rank <= 3).length;
  const lastPlayedStage = playedResults.length > 0 ? playedResults[playedResults.length - 1]! : null;
  const lastStageSummary = useMemo(
    () => (lastPlayedStage ? buildStageSummary(lastPlayedStage, season, catalog) : null),
    [lastPlayedStage, season, catalog]
  );

  // ==================== RICH YEAR-END SEASON FINALE ====================
  if (season.status === 'completed') {
    const finaleTone: 'gold' | 'silver' | 'neutral' =
      bestStageRank === 1 || season.championshipPoints >= 35
        ? 'gold'
        : (bestStageRank !== null && bestStageRank <= 3) || season.championshipPoints >= 18
          ? 'silver'
          : 'neutral';
    const finaleEmblem = finaleTone === 'gold' ? '🏆' : finaleTone === 'silver' ? '🥈' : '◆';
    const finaleTitle =
      bestStageRank === 1
        ? `${season.year} 赛年荣耀收官`
        : bestStageRank !== null && bestStageRank <= 3
          ? `${season.year} 赛年圆满收官`
          : `${season.year} 赛年完赛总结`;

    return (
      <div className="stack" style={{ maxWidth: 740, margin: '0 auto' }}>
        <section className="card stack" style={{ gap: 14 }}>
          <div className={`settlement-hero tone-${finaleTone}`}>
            <div className="settlement-emblem" aria-hidden="true">
              {finaleEmblem}
            </div>
            <div className="settlement-hero-body">
              <div className="row" style={{ gap: 8, justifyContent: 'center' }}>
                <img
                  src={clubLogoUrl(season.clubId)}
                  alt={season.clubId}
                  style={{ width: 28, height: 28, objectFit: 'contain' }}
                  onError={applyImageFallback(CLUB_LOGO_FALLBACK_DATA_URI)}
                />
                <span style={{ fontSize: 14, fontWeight: 900, color: 'var(--ink-secondary)' }}>
                  {season.clubId} · {season.year} 赛年档案
                </span>
              </div>
              <h2 className="settlement-rank-title" style={{ margin: '4px 0 2px' }}>
                {finaleTitle}
              </h2>
              <p className="settlement-rank-sub" style={{ margin: 0 }}>
                全季 {totalStages} 站赛程已落幕，教练资产与选手图鉴熟识度已归档保留。
              </p>
            </div>
          </div>

          {/* Finale KPI Summary */}
          <div className="settlement-kpi-grid num">
            <div className="settlement-kpi-cell">
              <span className="settlement-kpi-label">总冠军积分</span>
              <strong className="settlement-kpi-val" style={{ color: 'var(--blue)' }}>
                {season.championshipPoints}
              </strong>
            </div>
            <div className="settlement-kpi-cell">
              <span className="settlement-kpi-label">最佳单站名次</span>
              <strong className="settlement-kpi-val">
                {bestStageRank !== null ? `第 ${bestStageRank} 名` : '—'}
              </strong>
            </div>
            <div className="settlement-kpi-cell">
              <span className="settlement-kpi-label">前三领奖台</span>
              <strong className="settlement-kpi-val" style={{ color: podiumCount > 0 ? 'var(--green-lip)' : 'var(--ink)' }}>
                {podiumCount} 次
              </strong>
            </div>
          </div>

          {/* Final 5-Player Roster Strip */}
          {season.roster.length > 0 && (
            <div className="stack" style={{ gap: 6 }}>
              <div className="row-between">
                <strong style={{ fontSize: 13 }}>收官五人首发阵容</strong>
                <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>本季磨合已计入选手熟识度</span>
              </div>
              <div className="slots-strip" style={{ marginTop: 0 }}>
                {season.roster.map((p) => (
                  <div
                    key={p.cardId}
                    className="card-subtle stack"
                    style={{ padding: '6px 4px', alignItems: 'center', gap: 4, textAlign: 'center' }}
                  >
                    <div
                      style={{
                        width: 44,
                        height: 44,
                        borderRadius: 10,
                        overflow: 'hidden',
                        border: '1.5px solid var(--border)',
                        background: '#ffffff',
                      }}
                    >
                      <img
                        src={cardPortraitUrl(p)}
                        alt={p.name}
                        style={{
                          width: '100%',
                          height: '100%',
                          objectFit: p.tier === '钻' ? 'cover' : 'contain',
                          objectPosition: 'center top',
                        }}
                        onError={applyImageFallback(PORTRAIT_FALLBACK_DATA_URI)}
                      />
                    </div>
                    <strong className="truncate-text" style={{ fontSize: 12, maxWidth: '100%' }}>
                      {p.name}
                    </strong>
                    <span className="badge badge-blue num" style={{ padding: '0 6px', fontSize: 11 }}>
                      OVR {p.rating}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Full 8-Stage Timeline */}
          <div className="stack" style={{ gap: 6 }}>
            <div className="row-between">
              <strong style={{ fontSize: 13 }}>全年 8 站征程战绩</strong>
              <span className="num" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                点击已赛分站可回看结算
              </span>
            </div>
            <div className="stack" style={{ gap: 5 }}>
              {catalog.stages.map((st) => {
                const res = season.stageResults.find((r) => r.stageIndex === st.index);
                const playableRecap = res && res.qualified !== false;
                return (
                  <div
                    key={st.id}
                    className="row-between"
                    style={{
                      padding: '7px 10px',
                      borderRadius: 10,
                      border: '1.5px solid var(--border)',
                      background: 'var(--bg-subtle)',
                    }}
                  >
                    <div className="row" style={{ gap: 6, minWidth: 0 }}>
                      <span style={{ fontWeight: 800, fontSize: 13 }}>
                        {st.index + 1}. {st.name}
                      </span>
                      {st.isInternational && (
                        <span className={`badge ${st.isMasters ? 'badge-amber' : 'badge-cyan'}`} style={{ padding: '0 6px' }}>
                          {st.isMasters ? '大师赛' : '国际赛'}
                        </span>
                      )}
                    </div>
                    <div className="row" style={{ gap: 6, flexShrink: 0 }}>
                      {res?.championClubId && (
                        <span className="badge badge-amber" style={{ padding: '0 6px', fontSize: 11 }}>
                          🏆 {res.championClubId}
                        </span>
                      )}
                      <span
                        className="num"
                        style={{
                          fontSize: 12,
                          fontWeight: 800,
                          color: res
                            ? res.qualified === false
                              ? 'var(--ink-muted)'
                              : res.rank <= 3
                                ? 'var(--green-lip)'
                                : 'var(--ink-secondary)'
                            : 'var(--ink-muted)',
                        }}
                      >
                        {res
                          ? res.qualified === false
                            ? '未晋级 · 闭关+1点'
                            : `第${res.rank}名 +${res.pointsGain}分`
                          : '—'}
                      </span>
                      {playableRecap && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ minHeight: 26, padding: '0 8px', fontSize: 11 }}
                          onClick={() => {
                            sfx.playUiTap();
                            setRecapSummary(buildStageSummary(res, season, catalog));
                          }}
                        >
                          回看
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Permanent Inheritance Summary */}
          <div className="feedback-note tone-blue">
            <strong>永久跨年继承资产</strong>
            <span>
              教练三维（战术 {Math.round(season.coach.战术)} / 临场 {Math.round(season.coach.临场)} / 声望{' '}
              {Math.round(season.coach.声望)}）、选手图鉴与熟识度已永久继承，新赛年重逢老部下可获额外开局羁绊。
            </span>
          </div>

          {/* Actions */}
          <div className="row" style={{ gap: 8 }}>
            {onOpenAlbum && (
              <button
                type="button"
                className="btn"
                style={{ flex: 1 }}
                onClick={() => {
                  sfx.playUiTap();
                  onOpenAlbum();
                }}
              >
                查看图鉴与荣誉
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              style={{ flex: 1.4 }}
              onClick={() => {
                sfx.playUiTap();
                onStartNewSeason();
              }}
            >
              开启 {season.year + 1} 新赛年
            </button>
          </div>
        </section>

        <StageSettlementModal
          open={Boolean(recapSummary)}
          clubId={season.clubId}
          catalog={catalog}
          settlement={recapSummary}
          onContinue={() => setRecapSummary(null)}
        />
      </div>
    );
  }

  const progressPct = Math.min(100, Math.round(((season.stageIndex + 1) / totalStages) * 100));

  const filteredPrepItems = catalog.stagePrepCatalog.filter((item) => {
    if (prepFilter === 'all') return true;
    const vis = PREP_VISUAL_MAP[item.id];
    return (vis?.pillar ?? item.pillar) === prepFilter;
  });

  const chosenEventOption =
    prep?.eventChoiceId
      ? prep.event.options.find((o) => o.id === prep.eventChoiceId) ?? null
      : null;

  const currentStageMeta = catalog.stages.find((s) => s.index === season.stageIndex);
  const stageTier: 'cn' | 'masters' | 'champions' = currentStageMeta?.isMasters
    ? 'masters'
    : currentStageMeta?.isInternational || season.stage.isInternational
      ? 'champions'
      : 'cn';
  const stageTierLabel =
    stageTier === 'champions'
      ? '全球冠军赛 · 年度终极舞台'
      : stageTier === 'masters'
        ? '国际大师赛 · 跨赛区巅峰对决'
        : '常规赛 · 积分抢位';

  const rosterNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of season.roster) {
      map.set(p.playerId, p.name);
    }
    return map;
  }, [season.roster]);

  const hasBracket = Boolean(season.stageBracket && season.stageBracket.matches.length > 0);
  const hasStandings = Boolean(season.leagueStandings && season.leagueStandings.length > 0);
  const effectiveScheduleSubTab: 'bracket' | 'standings' | 'calendar' =
    scheduleSubTab === 'bracket' && !hasBracket
      ? hasStandings
        ? 'standings'
        : 'calendar'
      : scheduleSubTab === 'standings' && !hasStandings
        ? hasBracket
          ? 'bracket'
          : 'calendar'
        : scheduleSubTab;

  const renderScheduleCard = () => {
    const bracket = season.stageBracket ?? null;
    const standings = season.leagueStandings ?? [];
    const sfMatches = bracket ? bracket.matches.filter((m) => m.round === 'semifinal') : [];
    const finalMatch = bracket ? bracket.matches.find((m) => m.round === 'final') ?? null : null;

    return (
      <section className="card stack" style={{ gap: 10 }}>
        <div className="row-between">
          <strong style={{ fontSize: 14 }}>{season.year} 赛年签表与积分</strong>
          <span className="badge badge-blue num">第 {season.stageIndex + 1}/{totalStages} 站</span>
        </div>

        {/* Visual Season Roadmap & Championship Points Summary */}
        <div className="card-subtle stack" style={{ gap: 6, padding: '8px 10px' }}>
          <div className="row-between num" style={{ fontSize: 12, fontWeight: 800 }}>
            <span>
              冠军积分：<strong style={{ color: 'var(--blue)' }}>{season.championshipPoints}</strong> 分
            </span>
            <span style={{ color: 'var(--ink-secondary)' }}>
              已完赛 {completedStagesCount}/{totalStages} · 最佳 {bestStageRank !== null ? `第${bestStageRank}名` : '—'}
            </span>
          </div>
          <div className="meter-track" style={{ height: 8 }} aria-label={`赛年进度 ${progressPct}%`}>
            <div className="meter-fill" style={{ width: `${progressPct}%` }} />
          </div>
        </div>

        {/* Clean Inner Sub-Tabs when Bracket / Standings are available */}
        {(hasBracket || hasStandings) && (
          <div className="segmented" style={{ width: '100%', padding: 3 }}>
            {hasBracket && (
              <button
                type="button"
                style={{ flex: 1, padding: '5px 6px', fontSize: 12 }}
                aria-pressed={effectiveScheduleSubTab === 'bracket'}
                onClick={() => {
                  sfx.playUiTap();
                  setScheduleSubTab('bracket');
                }}
              >
                当站签表
              </button>
            )}
            {hasStandings && (
              <button
                type="button"
                style={{ flex: 1, padding: '5px 6px', fontSize: 12 }}
                aria-pressed={effectiveScheduleSubTab === 'standings'}
                onClick={() => {
                  sfx.playUiTap();
                  setScheduleSubTab('standings');
                }}
              >
                12队积分榜
              </button>
            )}
            <button
              type="button"
              style={{ flex: 1, padding: '5px 6px', fontSize: 12 }}
              aria-pressed={effectiveScheduleSubTab === 'calendar'}
              onClick={() => {
                sfx.playUiTap();
                setScheduleSubTab('calendar');
              }}
            >
              8站赛历
            </button>
          </div>
        )}

        {/* Sub-Tab 1: Current Stage Bracket Tree */}
        {effectiveScheduleSubTab === 'bracket' && bracket && (
          <div className="stack" style={{ gap: 8 }}>
            <div className="row-between">
              <strong style={{ fontSize: 13 }}>{bracket.stageName} · 淘汰赛签表</strong>
              {bracket.champion ? (
                <span className="badge badge-amber">🏆 冠军：{bracket.champion}</span>
              ) : (
                <span className={`badge ${bracket.playerStatus === 'in_final' ? 'badge-amber' : 'badge-blue'}`}>
                  {bracket.playerStatus === 'in_final'
                    ? '已挺进总决赛 BO5'
                    : bracket.playerStatus === 'completed'
                      ? '本站完赛'
                      : '半决赛待战'}
                </span>
              )}
            </div>

            <div className="bracket-tree">
              <div className="bracket-col">
                <span className="bracket-col-title">半决赛 BO3</span>
                {sfMatches.map((m, idx) => (
                  <div
                    key={`sf-${idx}-${m.teamA}-${m.teamB}`}
                    className={`bracket-node ${m.isPlayerMatch ? 'player-match' : ''}`}
                  >
                    <div className="bracket-node-label">{m.label}</div>
                    <div className={`bracket-team-row ${m.winner === m.teamA ? 'winner' : ''}`}>
                      <span className="truncate-text">{m.teamA}</span>
                      <strong className="num">{m.scoreA !== null ? m.scoreA : '—'}</strong>
                    </div>
                    <div className={`bracket-team-row ${m.winner === m.teamB ? 'winner' : ''}`}>
                      <span className="truncate-text">{m.teamB}</span>
                      <strong className="num">{m.scoreB !== null ? m.scoreB : '—'}</strong>
                    </div>
                  </div>
                ))}
              </div>

              {finalMatch && (
                <div className="bracket-col">
                  <span className="bracket-col-title">总决赛 BO5</span>
                  <div className={`bracket-node final-node ${finalMatch.isPlayerMatch ? 'player-match' : ''}`}>
                    <div className="bracket-node-label">
                      {finalMatch.label}
                      {bracket.champion ? ' · 🏆' : ''}
                    </div>
                    <div className={`bracket-team-row ${finalMatch.winner === finalMatch.teamA ? 'winner' : ''}`}>
                      <span className="truncate-text">{finalMatch.teamA}</span>
                      <strong className="num">{finalMatch.scoreA !== null ? finalMatch.scoreA : '—'}</strong>
                    </div>
                    <div className={`bracket-team-row ${finalMatch.winner === finalMatch.teamB ? 'winner' : ''}`}>
                      <span className="truncate-text">{finalMatch.teamB}</span>
                      <strong className="num">{finalMatch.scoreB !== null ? finalMatch.scoreB : '—'}</strong>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Sub-Tab 2: CN 12-Club Live Championship Standings */}
        {effectiveScheduleSubTab === 'standings' && standings.length > 0 && (
          <div className="stack" style={{ gap: 6 }}>
            <div className="row-between">
              <strong style={{ fontSize: 13 }}>CN 12 队实时冠军积分榜</strong>
              <span style={{ fontSize: 11, color: 'var(--ink-muted)', fontWeight: 700 }}>蓝底为我方主队</span>
            </div>
            <div className="standings-table-wrap">
              <table className="standings-table num">
                <thead>
                  <tr>
                    <th style={{ width: 38 }}>排名</th>
                    <th style={{ textAlign: 'left' }}>俱乐部</th>
                    <th style={{ width: 52 }}>夺冠</th>
                    <th style={{ width: 56 }}>积分</th>
                  </tr>
                </thead>
                <tbody>
                  {standings.map((entry, idx) => (
                    <tr key={entry.clubId} className={entry.isPlayer ? 'player-row' : ''}>
                      <td>
                        <strong style={{ color: idx < 3 ? 'var(--blue)' : 'var(--ink-secondary)' }}>#{idx + 1}</strong>
                      </td>
                      <td style={{ textAlign: 'left' }}>
                        <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                          <img
                            src={clubLogoUrl(entry.clubId)}
                            alt={entry.name}
                            style={{ width: 18, height: 18, objectFit: 'contain', flexShrink: 0 }}
                            onError={applyImageFallback(CLUB_LOGO_FALLBACK_DATA_URI)}
                          />
                          <strong className="truncate-text">{entry.name}</strong>
                          {entry.isPlayer && (
                            <span className="badge badge-blue" style={{ padding: '0 5px', fontSize: 10 }}>
                              我队
                            </span>
                          )}
                        </div>
                      </td>
                      <td>{entry.titles > 0 ? `🏆 ${entry.titles}` : '—'}</td>
                      <td>
                        <strong style={{ color: entry.isPlayer ? 'var(--blue)' : 'var(--ink)' }}>{entry.points}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Sub-Tab 3: Full 8-Stage Calendar Checklist */}
        {effectiveScheduleSubTab === 'calendar' && (
          <div className="stack" style={{ gap: 5 }}>
            {catalog.stages.map((st) => {
              const res = season.stageResults.find((r) => r.stageIndex === st.index);
              const isCurrent = st.index === season.stageIndex;
              return (
                <div
                  key={st.id}
                  className="row-between"
                  style={{
                    padding: '7px 10px',
                    borderRadius: 10,
                    border: `1.5px solid ${isCurrent ? 'var(--blue)' : 'var(--border)'}`,
                    background: isCurrent ? 'var(--blue-soft)' : 'var(--bg-subtle)',
                  }}
                >
                  <div className="row" style={{ gap: 6, minWidth: 0 }}>
                    <span style={{ fontWeight: isCurrent ? 900 : 700, fontSize: 13 }}>
                      {st.index + 1}. {st.name}
                    </span>
                    {st.isInternational && (
                      <span className={`badge ${st.isMasters ? 'badge-amber' : 'badge-cyan'}`} style={{ padding: '0 6px' }}>
                        {st.isMasters ? '大师赛' : '国际赛'}
                      </span>
                    )}
                  </div>
                  <div className="row" style={{ gap: 5, flexShrink: 0 }}>
                    {res?.championClubId && (
                      <span className="badge badge-amber" style={{ padding: '0 5px', fontSize: 11 }}>
                        🏆 {res.championClubId}
                      </span>
                    )}
                    <span
                      className="num"
                      style={{
                        fontSize: 12,
                        fontWeight: 800,
                        color: res
                          ? res.qualified === false
                            ? 'var(--ink-muted)'
                            : res.rank <= 3
                              ? 'var(--green-lip)'
                              : 'var(--ink-secondary)'
                          : isCurrent
                            ? 'var(--blue)'
                            : 'var(--ink-muted)',
                      }}
                    >
                      {res
                        ? res.qualified === false
                          ? '未晋级 · 闭关+1点'
                          : `第${res.rank}名 +${res.pointsGain}分`
                        : isCurrent
                          ? '进行中'
                          : '待赛'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <button
          type="button"
          className="btn btn-danger-soft btn-sm"
          disabled={busy}
          onClick={() => {
            sfx.playUiTap();
            setAbandonSheetOpen(true);
          }}
        >
          提前结束本赛年
        </button>
      </section>
    );
  };

  const renderMapsCard = () => (
    <section className="card stack" style={{ gap: 8 }}>
      <div className="row-between">
        <strong style={{ fontSize: 14 }}>当前 7 图战力</strong>
        <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>75+ 绝活图</span>
      </div>
      <div className="stack" style={{ gap: 7 }}>
        {season.activeMaps.map((m) => {
          const score = Math.round(season.mapKnowledge[m] ?? 50);
          return (
            <div key={m} className="row-between" style={{ fontSize: 13 }}>
              <span style={{ fontWeight: 800 }}>
                {catalog.maps[m].name}
                {score >= 75 && <span className="badge badge-green" style={{ marginLeft: 6 }}>绝活</span>}
              </span>
              <div className="row" style={{ width: 140 }}>
                <div className="meter-track" style={{ flex: 1, height: 8 }}>
                  <div className={`meter-fill ${score >= 75 ? 'green' : ''}`} style={{ width: `${score}%` }} />
                </div>
                <strong className="num" style={{ width: 26, textAlign: 'right' }}>{score}</strong>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );

  return (
    <div className="two-col">
      {/* LEFT / PRIMARY COLUMN */}
      <div className="stack">
        {/* Hero Stage Banner + Distinct Stage Atmosphere + Compact 5-Pillar Strip */}
        <section className={`card stack stage-tier-banner tier-${stageTier}`} style={{ gap: 10 }}>
          <div className="row-between" style={{ gap: 6 }}>
            <span
              className={`badge ${
                stageTier === 'champions' ? 'badge-amber' : stageTier === 'masters' ? 'badge-cyan' : 'badge-blue'
              }`}
            >
              {stageTierLabel}
            </span>
            <span className="num" style={{ fontSize: 12, color: 'var(--ink-muted)', fontWeight: 800 }}>
              第 {season.stageIndex + 1}/{totalStages} 站 · 冠军积分 {season.championshipPoints}
            </span>
          </div>

          <div className="row-between" style={{ gap: 8 }}>
            <div className="row" style={{ gap: 8, flexWrap: 'nowrap', minWidth: 0 }}>
              <img
                src={clubLogoUrl(season.clubId)}
                alt={season.clubId}
                style={{ width: 38, height: 38, objectFit: 'contain', flexShrink: 0 }}
                onError={applyImageFallback(CLUB_LOGO_FALLBACK_DATA_URI)}
              />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 17, fontWeight: 900, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {season.stage.name}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-secondary)', fontWeight: 700 }} className="num">
                  {season.clubId} · {season.year} 赛年执教中
                </div>
              </div>
            </div>
            {pillars && (
              <span
                className="badge badge-blue num"
                style={{ position: 'relative', fontSize: 13, padding: '4px 10px' }}
              >
                战力 {pillars.overall}
                {pillarDeltas.overall ? (
                  <span className={`pillar-delta-tag ${pillarDeltas.overall > 0 ? 'pos' : 'neg'}`}>
                    {pillarDeltas.overall > 0 ? `+${pillarDeltas.overall}` : pillarDeltas.overall}
                  </span>
                ) : null}
              </span>
            )}
          </div>

          {/* Next Opponent Preview Strip */}
          {season.nextOpponentPreview && (
            <div className="next-opponent-strip">
              <div className="row-between" style={{ gap: 6 }}>
                <div className="row" style={{ gap: 6, minWidth: 0, flexWrap: 'nowrap' }}>
                  <img
                    src={clubLogoUrl(season.nextOpponentPreview.clubId)}
                    alt={season.nextOpponentPreview.name}
                    style={{ width: 20, height: 20, objectFit: 'contain', flexShrink: 0 }}
                    onError={applyImageFallback(CLUB_LOGO_FALLBACK_DATA_URI)}
                  />
                  <strong className="truncate-text" style={{ fontSize: 12 }}>
                    下一战焦点对手：{season.nextOpponentPreview.name}（{season.nextOpponentPreview.region}）·{' '}
                    {season.nextOpponentPreview.roundLabel}
                  </strong>
                </div>
                <span className="badge badge-cyan" style={{ fontSize: 11, padding: '0 6px', flexShrink: 0 }}>
                  {season.nextOpponentPreview.archetypeLabel}
                </span>
              </div>
              <div className="row" style={{ gap: 5, flexWrap: 'wrap' }}>
                {season.nextOpponentPreview.strongMaps.slice(0, 2).map((m) => (
                  <span key={m.mapId} className="badge badge-red num" style={{ padding: '0 6px', fontSize: 11 }}>
                    强图·{catalog.maps[m.mapId]?.name ?? m.mapId} {Math.round(m.score)}
                  </span>
                ))}
                {season.nextOpponentPreview.starPlayers[0] && (
                  <span className="badge badge-amber num" style={{ padding: '0 6px', fontSize: 11 }}>
                    头号球星：{season.nextOpponentPreview.starPlayers[0].name} (OVR{' '}
                    {season.nextOpponentPreview.starPlayers[0].rating} ·{' '}
                    {season.nextOpponentPreview.starPlayers[0].signatureAgent})
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Squad Momentum / Story Tags Strip */}
          {season.playerMomentum && season.playerMomentum.length > 0 && (
            <div className="row" style={{ gap: 5, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 11, fontWeight: 800, color: 'var(--ink-muted)' }}>队内动态：</span>
              {season.playerMomentum.map((m, idx) => (
                <span
                  key={`${m.playerId}-${m.label}-${idx}`}
                  className={`badge ${momentumBadgeClass(m.tone)}`}
                  style={{ fontSize: 11, padding: '1px 7px' }}
                  title={m.detail}
                >
                  {rosterNameById.get(m.playerId) ?? m.playerId} · {m.label}
                </span>
              ))}
            </div>
          )}

          {/* Last-Stage Recap Pill (re-opens StageSettlementModal) */}
          {lastStageSummary && (
            <button
              type="button"
              className="card-subtle row-between"
              style={{ width: '100%', padding: '7px 10px', textAlign: 'left', fontSize: 12 }}
              onClick={() => {
                sfx.playUiTap();
                setRecapSummary(lastStageSummary);
              }}
            >
              <span className="num" style={{ fontWeight: 800, color: 'var(--ink-secondary)' }}>
                上站战果：
                <strong style={{ color: 'var(--ink)' }}>
                  {lastStageSummary.stageName} 第 {lastStageSummary.rank} 名
                </strong>
                （+{lastStageSummary.pointsGain} 积分）
              </span>
              <span style={{ color: 'var(--blue)', fontWeight: 800, flexShrink: 0 }}>查看详情 ›</span>
            </button>
          )}

          {pillars && (
            <div className="pillars-strip-5 num">
              {(
                [
                  ['player', '选手', pillars.player],
                  ['team', '队伍', pillars.team],
                  ['coach', '教练', pillars.coach],
                  ['mapComp', '地图', pillars.mapComp],
                  ['tactics', '战术', pillars.tactics],
                ] as const
              ).map(([key, label, val]) => {
                const delta = pillarDeltas[key] ?? 0;
                return (
                  <button
                    key={key}
                    type="button"
                    className={`pillar-mini-btn ${delta !== 0 ? 'just-changed' : ''}`}
                    aria-expanded={pillarHelpKey === key}
                    onClick={() => {
                      sfx.playUiTap();
                      setPillarHelpKey((cur) => (cur === key ? null : key));
                    }}
                  >
                    <span>{label}</span>
                    <strong>{val}</strong>
                    {delta !== 0 && (
                      <span className={`pillar-delta-tag ${delta > 0 ? 'pos' : 'neg'}`}>
                        {delta > 0 ? `+${delta}` : delta}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {pillarHelpKey && PILLAR_HELP[pillarHelpKey] && (
            <div className="card-subtle row-between" style={{ padding: '7px 10px', fontSize: 12 }}>
              <span>
                <strong>{PILLAR_HELP[pillarHelpKey]!.title}：</strong>
                {PILLAR_HELP[pillarHelpKey]!.tip}
              </span>
              <button
                type="button"
                className="btn btn-sm"
                style={{ minHeight: 30, padding: '0 8px' }}
                onClick={() => {
                  sfx.playUiTap();
                  setPillarHelpKey(null);
                }}
              >
                收起
              </button>
            </div>
          )}

          {season.pendingScoutPack && !season.reinforcePack && (
            <div className="attribution-banner green row-between" style={{ padding: '8px 10px', gap: 8 }}>
              <div className="stack" style={{ gap: 1 }}>
                <strong>球探试训小包已送达（免费 3 选 1）</strong>
                <span style={{ fontSize: 12 }}>可定向补位置或寻精英外援，最多微调 1 人</span>
              </div>
              <button type="button" className="btn btn-sm btn-primary" onClick={onGoTransfer}>
                立即拆包
              </button>
            </div>
          )}

          {season.reinforcePack ? (
            <button type="button" className="btn btn-amber btn-full" onClick={onGoTransfer}>
              开启大师赛转会补强（8 人精英池{(season.transferRerollsLeft ?? 0) > 0 ? ' · 含免费刷新' : ''}）
            </button>
          ) : season.pendingGrandFinal ? (
            <div className="grand-final-hub-cta stack" style={{ gap: 6 }}>
              <div className="row-between" style={{ gap: 6 }}>
                <span className="badge badge-amber">🏆 半决赛晋级 · 总决赛席位已锁定</span>
                <span className="num" style={{ fontSize: 12, fontWeight: 800, color: 'var(--ink-secondary)' }}>
                  半决赛 {season.pendingGrandFinal.semifinalScoreHome}:{season.pendingGrandFinal.semifinalScoreAway} 胜{' '}
                  {season.pendingGrandFinal.semifinalOpponent}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-amber btn-full"
                disabled={busy || !onLaunchGrandFinal}
                onClick={() => void onLaunchGrandFinal?.()}
              >
                出战 {season.pendingGrandFinal.stageName} 总决赛（BO5）· vs {season.pendingGrandFinal.finalOpponentName}
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn-primary btn-full"
              disabled={busy}
              onClick={() => void onLaunchMatch()}
            >
              {season.currentMatch && season.currentMatch.status !== 'completed'
                ? `继续系列赛 · vs ${season.currentMatch.away_club_id || '焦点战'}`
                : `进入作战室 · 开打${season.stage.name}`}
            </button>
          )}
        </section>

        {/* Mobile Segmented Sub-Tabs */}
        <div className="segmented mobile-only-seg" style={{ width: '100%' }}>
          <button
            type="button"
            style={{ flex: 1 }}
            aria-pressed={hubTab === 'prep'}
            onClick={() => {
              sfx.playUiTap();
              setHubTab('prep');
            }}
          >
            备战养成 {prep && prep.pointsRemaining > 0 ? `(${prep.pointsRemaining})` : ''}
          </button>
          <button
            type="button"
            style={{ flex: 1 }}
            aria-pressed={hubTab === 'schedule'}
            onClick={() => {
              sfx.playUiTap();
              setHubTab('schedule');
            }}
          >
            赛程签表
          </button>
          <button
            type="button"
            style={{ flex: 1 }}
            aria-pressed={hubTab === 'maps'}
            onClick={() => {
              sfx.playUiTap();
              setHubTab('maps');
            }}
          >
            7图战力
          </button>
        </div>

        {/* TAB 1: Roomy Training Workbench with Pillar Filters */}
        {prep && (
          <section className={hubTab === 'prep' ? 'card stack' : 'card stack desktop-only-col'} style={{ gap: 10 }}>
            <div className="row-between">
              <strong style={{ fontSize: 14 }}>赛间备战</strong>
              <div className="row" style={{ gap: 6 }}>
                {season.missedMastersCatchup && (
                  <span className="badge badge-blue">含闭关追赶 +1</span>
                )}
                <span className={`badge num ${prep.pointsRemaining > 0 ? 'badge-green' : ''}`}>
                  行动点 {prep.pointsRemaining}/{prep.budgetTotal}
                </span>
              </div>
            </div>

            {!prep.eventChoiceId ? (
              <button
                type="button"
                className="attribution-banner blue"
                style={{ textAlign: 'left', width: '100%', cursor: 'pointer' }}
                onClick={() => {
                  sfx.playUiTap();
                  setEventSheetOpen(true);
                }}
              >
                <div className="row-between" style={{ width: '100%' }}>
                  <strong>突发事件 · {prep.event.title}</strong>
                  <span className="badge badge-blue">2选1 拍板</span>
                </div>
              </button>
            ) : (
              <div className="feedback-note tone-blue">
                <strong>
                  突发事件已拍板 · {prep.event.title}（已选：{chosenEventOption?.label ?? prep.eventChoiceId}）
                </strong>
                {chosenEventOption?.tradeoffSummary && <span>{chosenEventOption.tradeoffSummary}</span>}
              </div>
            )}

            {/* Pillar Filter Pills */}
            <div className="prep-filter-row" role="group" aria-label="按支柱筛选备战项目">
              {PREP_PILLAR_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`prep-filter-pill ${prepFilter === f.id ? 'active' : ''}`}
                  aria-pressed={prepFilter === f.id}
                  onClick={() => {
                    sfx.playUiTap();
                    setPrepFilter(f.id);
                  }}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="prep-grid-2">
              {filteredPrepItems.map((item) => {
                const vis = PREP_VISUAL_MAP[item.id] ?? {
                  pillar: item.pillar,
                  pillarLabel: '备战',
                  title: item.title,
                  gainTag: '属性提升',
                  costTag: '耗 1 点',
                  icon: IconZap,
                };
                const Icon = vis.icon;
                const gainDisplay = getDynamicGainText(item.id, vis.gainTag);
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="prep-card"
                    disabled={busy || prep.pointsRemaining <= 0}
                    onClick={() => {
                      sfx.playUiTap();
                      setActivePrepId(item.id);
                    }}
                  >
                    <div className="prep-card-head">
                      <span className="prep-card-title">
                        <Icon size={15} style={{ color: 'var(--blue)', flexShrink: 0 }} />
                        <span>{vis.title}</span>
                      </span>
                      <span className="prep-pillar-tag">{vis.pillarLabel}</span>
                    </div>
                    <div className="prep-gain-text num">{gainDisplay}</div>
                    {vis.costTag ? (
                      <div className="prep-cost-text num">代价：{vis.costTag}</div>
                    ) : (
                      <div className="prep-note-text">{vis.noteTag ?? '无负面代价'}</div>
                    )}
                  </button>
                );
              })}
            </div>

            {prep.attributions.length > 0 && (
              <div className="stack" style={{ gap: 5 }}>
                {prep.attributions.slice(-2).map((a) => (
                  <div key={a.id} className="attribution-banner" style={{ padding: '6px 10px' }}>
                    <strong>{a.title}</strong>
                    <span>{a.detail}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {hubTab === 'schedule' && <div className="mobile-only-block">{renderScheduleCard()}</div>}
        {hubTab === 'maps' && <div className="mobile-only-block">{renderMapsCard()}</div>}
      </div>

      {/* RIGHT COLUMN (Desktop Wide View Only) */}
      <div className="stack desktop-only-col">
        {renderScheduleCard()}
        {renderMapsCard()}
      </div>

      {/* ==================== LAYER 2: TRAINING EXECUTION BOTTOM SHEET ==================== */}
      <BottomSheet
        open={Boolean(activePrepId && activeCatalogItem && activeVisual)}
        onClose={() => setActivePrepId(null)}
        titleSlot={
          activeCatalogItem && activeVisual ? (
            <div className="row" style={{ gap: 8 }}>
              <activeVisual.icon size={20} style={{ color: 'var(--blue)' }} />
              <strong style={{ fontSize: 17 }}>{activeVisual.title}</strong>
              <span className="prep-pillar-tag">{activeVisual.pillarLabel}</span>
            </div>
          ) : undefined
        }
        closeLabel="取消"
      >
        {activePrepId && activeCatalogItem && activeVisual && (
          <>
            <div className="row" style={{ gap: 8 }}>
              <span className="badge badge-green num" style={{ fontSize: 13, padding: '4px 10px' }}>
                收益：{getDynamicGainText(activePrepId, activeVisual.gainTag)}
              </span>
              {activeVisual.costTag ? (
                <span className="badge badge-amber num" style={{ fontSize: 13, padding: '4px 10px' }}>
                  代价：{activeVisual.costTag}
                </span>
              ) : (
                <span className="badge badge-blue" style={{ fontSize: 13, padding: '4px 10px' }}>
                  备注：{activeVisual.noteTag}
                </span>
              )}
            </div>

            <div style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>
              {activeCatalogItem.gainSummary}；{activeCatalogItem.tradeoffSummary}。
            </div>

            {activePrepId === 'player_stat_focus' && (
              <div className="row">
                <select
                  className="input"
                  style={{ flex: 1, minWidth: 0 }}
                  value={targetPlayerId}
                  onChange={(e) => setTargetPlayerId(e.target.value)}
                >
                  {season.roster.map((p) => {
                    const buff = season.seasonalBuffs?.[p.playerId];
                    const aim = Math.min(100, p.AIM + (buff?.aimBonus ?? 0));
                    const syn = Math.min(100, p.SYN + (buff?.synBonus ?? 0));
                    const sen = Math.min(100, p.SEN + (buff?.senBonus ?? 0));
                    return (
                      <option key={p.playerId} value={p.playerId}>
                        {p.name}（枪{aim}/协{syn}/意{sen}）
                      </option>
                    );
                  })}
                </select>
                <select
                  className="input"
                  style={{ width: 140 }}
                  value={targetStat}
                  onChange={(e) => setTargetStat(e.target.value as 'AIM' | 'SYN' | 'SEN')}
                >
                  <option value="AIM">枪法 +6 / 意识 +2</option>
                  <option value="SYN">协同 +6 / 意识 +2</option>
                  <option value="SEN">意识 +6 / 协同 +2</option>
                </select>
              </div>
            )}

            {activePrepId === 'player_agent_expand' && (
              <div className="row">
                <select
                  className="input"
                  style={{ flex: 1, minWidth: 0 }}
                  value={targetPlayerId}
                  onChange={(e) => setTargetPlayerId(e.target.value)}
                >
                  {season.roster.map((p) => {
                    const extraCount = season.seasonalBuffs?.[p.playerId]?.extraAgents?.length ?? 0;
                    return (
                      <option key={p.playerId} value={p.playerId}>
                        {p.name}（{p.agents.slice(0, 2).join('/')}
                        {extraCount > 0 ? ` +${extraCount}` : ''}）
                      </option>
                    );
                  })}
                </select>
                <select
                  className="input"
                  style={{ width: 136 }}
                  value={targetAgent}
                  disabled={availableAgentsForPlayer.length === 0}
                  onChange={(e) => setTargetAgent(e.target.value)}
                >
                  {availableAgentsForPlayer.length > 0 ? (
                    availableAgentsForPlayer.map((a) => (
                      <option key={a} value={a}>
                        {a}（{ROLE_LABELS[getAgentRole(a)]}）
                      </option>
                    ))
                  ) : (
                    <option value="">已全部掌握</option>
                  )}
                </select>
              </div>
            )}

            {activePrepId === 'map_signature_drill' && (
              <select
                className="input"
                value={targetMapId}
                onChange={(e) => setTargetMapId(e.target.value as MapId)}
              >
                {season.activeMaps.map((m) => (
                  <option key={m} value={m}>
                    {catalog.maps[m].name}（当前 {Math.round(season.mapKnowledge[m] ?? 50)} 分）
                  </option>
                ))}
              </select>
            )}

            {activePrepId === 'tactic_signature_drill' && (
              <div className="row">
                <select
                  className="input"
                  style={{ width: 108 }}
                  value={targetSide}
                  onChange={(e) => setTargetSide(e.target.value as Side)}
                >
                  <option value="attack">进攻</option>
                  <option value="defense">防守</option>
                </select>
                <select
                  className="input"
                  style={{ flex: 1, minWidth: 0 }}
                  value={targetTacticIndex}
                  onChange={(e) => setTargetTacticIndex(Number(e.target.value))}
                >
                  {TACTIC_NAMES[targetSide].map((name, i) => (
                    <option key={name} value={i}>
                      {name}（当前 {Math.round(season.tacticalProfile[targetSide][i])}）
                    </option>
                  ))}
                </select>
              </div>
            )}

            {getBeforeAfterPreview() && (
              <div className="card-subtle num" style={{ fontSize: 13, fontWeight: 800, color: 'var(--blue)' }}>
                预计变化：{getBeforeAfterPreview()}
              </div>
            )}

            <button
              type="button"
              className="btn btn-primary btn-full"
              disabled={busy || (activePrepId === 'player_agent_expand' && !targetAgent)}
              onClick={() => void handleApplyPrep()}
            >
              确认执行（消耗 1 点）
            </button>
          </>
        )}
      </BottomSheet>

      {/* ==================== LAYER 2: DYNAMIC EVENT 2-CHOICE SHEET ==================== */}
      <BottomSheet
        open={Boolean(eventSheetOpen && prep && !prep.eventChoiceId)}
        onClose={() => setEventSheetOpen(false)}
        title={prep?.event.title ?? '突发事件'}
        closeLabel="稍后"
      >
        {prep && (
          <>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-secondary)' }}>{prep.event.prompt}</p>
            <div className="stack" style={{ gap: 8 }}>
              {prep.event.options.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className="btn"
                  style={{ flexDirection: 'column', alignItems: 'flex-start', padding: '10px 12px', textAlign: 'left', height: 'auto' }}
                  disabled={busy}
                  onClick={async () => {
                    await onResolveEvent(opt.id, season.stageIndex);
                    sfx.playUiTap();
                    setEventSheetOpen(false);
                  }}
                >
                  <span>{opt.label}</span>
                  <span style={{ fontSize: 12, color: 'var(--blue)', fontWeight: 800 }}>{opt.tradeoffSummary}</span>
                </button>
              ))}
            </div>
          </>
        )}
      </BottomSheet>

      {/* ==================== LAYER 2: LAST-STAGE SETTLEMENT RECAP MODAL ==================== */}
      <StageSettlementModal
        open={Boolean(recapSummary)}
        clubId={season.clubId}
        catalog={catalog}
        settlement={recapSummary}
        onContinue={() => setRecapSummary(null)}
        onGoTransfer={
          season.reinforcePack || season.pendingScoutPack
            ? () => {
                setRecapSummary(null);
                onGoTransfer();
              }
            : undefined
        }
      />

      {/* ==================== LAYER 2: ABANDON SEASON CONFIRMATION SHEET ==================== */}
      <BottomSheet
        open={abandonSheetOpen}
        onClose={() => setAbandonSheetOpen(false)}
        title={`确认提前结束 ${season.year} 赛年？`}
        closeLabel="返回继续"
      >
        <div className="attribution-banner">
          <strong>永久保留的生涯资产</strong>
          <span>教练三维（战术/临场/声望）、选手图鉴解锁记录、选手熟识度与历史荣誉将完整保留至下个赛年。</span>
        </div>
        <div className="attribution-banner amber">
          <strong>即将终止的当季进度</strong>
          <span>
            {season.clubId} 本赛年剩余赛程（当前第 {season.stageIndex + 1}/{totalStages} 站）、当季 5 人首发及单年特训加成将归档结束，不可恢复。
          </span>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button
            type="button"
            className="btn"
            style={{ flex: 1 }}
            onClick={() => setAbandonSheetOpen(false)}
          >
            我再想想
          </button>
          <button
            type="button"
            className="btn btn-danger-soft"
            style={{ flex: 1 }}
            disabled={busy}
            onClick={async () => {
              setAbandonSheetOpen(false);
              await onAbandonSeason();
            }}
          >
            确认归档并重开
          </button>
        </div>
      </BottomSheet>
    </div>
  );
}
