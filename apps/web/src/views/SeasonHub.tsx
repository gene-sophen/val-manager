import { useEffect, useState } from 'react';
import { applyImageFallback, CLUB_LOGO_FALLBACK_DATA_URI, clubLogoUrl } from '../api';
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
import { TACTIC_NAMES, type CatalogResponse, type MapId, type SeasonView, type Side } from '../types';

interface SeasonHubProps {
  catalog: CatalogResponse;
  season: SeasonView;
  busy: boolean;
  onPrepAction: (payload: Record<string, unknown>) => Promise<void>;
  onResolveEvent: (optionId: string, stageIndex: number) => Promise<void>;
  onLaunchMatch: () => Promise<void>;
  onGoTransfer: () => void;
  onAbandonSeason: () => Promise<void>;
  onStartNewSeason: () => void;
}

interface PrepVisualDescriptor {
  shortTitle: string;
  gainTag: string;
  costTag: string;
  icon: typeof IconTarget;
  accentColor: string;
}

const PREP_VISUAL_MAP: Record<string, PrepVisualDescriptor> = {
  player_stat_focus: {
    shortTitle: '单维特训',
    gainTag: '三维 +5',
    costTag: '状态 -3',
    icon: IconTarget,
    accentColor: 'var(--blue)',
  },
  player_agent_expand: {
    shortTitle: '拓特工池',
    gainTag: '+1 熟练特工',
    costTag: '不加三维',
    icon: IconSparkle,
    accentColor: 'var(--cyan)',
  },
  team_bond_retreat: {
    shortTitle: '团建破冰',
    gainTag: '羁绊+10 态+8',
    costTag: '熟练 -2',
    icon: IconUsers,
    accentColor: 'var(--green)',
  },
  team_intense_scrim: {
    shortTitle: '高压合练',
    gainTag: '熟练+10 绊+5',
    costTag: '状态 -8',
    icon: IconShield,
    accentColor: 'var(--blue)',
  },
  map_signature_drill: {
    shortTitle: '练绝活图',
    gainTag: '单图 +11',
    costTag: '余图 -1.5',
    icon: IconMap,
    accentColor: 'var(--green)',
  },
  map_weakness_patch: {
    shortTitle: '补双弱图',
    gainTag: '两弱图 +5',
    costTag: '均摊提升',
    icon: IconMap,
    accentColor: 'var(--cyan)',
  },
  tactic_signature_drill: {
    shortTitle: '磨招牌技',
    gainTag: '战术 +10',
    costTag: '冷门 -3',
    icon: IconZap,
    accentColor: 'var(--amber)',
  },
  coach_tactics_study: {
    shortTitle: '教练战术',
    gainTag: '战术+4 永久',
    costTag: '跨年继承',
    icon: IconBrain,
    accentColor: 'var(--blue)',
  },
  coach_clutch_drill: {
    shortTitle: '教练临场',
    gainTag: '临场+4 永久',
    costTag: '跨年继承',
    icon: IconBrain,
    accentColor: 'var(--amber)',
  },
};

const PILLAR_HELP: Record<string, { title: string; tip: string }> = {
  player: { title: '选手支柱', tip: '由五人三维与本赛年“单维特训”加成共同决定，影响对枪与首杀。' },
  team: { title: '队伍支柱', tip: '由羁绊、熟练、状态决定，影响补枪协同与失误率。' },
  coach: { title: '教练支柱', tip: '由教练战术与临场决定（永久跨年继承），放大战术克制与暂停效果。' },
  mapComp: { title: '地图阵容', tip: '由 7 张图熟悉度与特工适配决定，75+ 为绝活图可迫使对手尊重禁用。' },
  tactics: { title: '招牌战术', tip: '由攻防五类战术熟练度决定，80+ 招牌体系在排序靠前时威力倍增。' },
};

export function SeasonHub({
  catalog,
  season,
  busy,
  onPrepAction,
  onResolveEvent,
  onLaunchMatch,
  onGoTransfer,
  onAbandonSeason,
  onStartNewSeason,
}: SeasonHubProps) {
  const [hubTab, setHubTab] = useState<'prep' | 'schedule' | 'maps'>('prep');
  const [activePrepId, setActivePrepId] = useState<string | null>(null);
  const [eventSheetOpen, setEventSheetOpen] = useState<boolean>(false);
  const [abandonSheetOpen, setAbandonSheetOpen] = useState<boolean>(false);
  const [pillarHelpKey, setPillarHelpKey] = useState<string | null>(null);

  const [targetPlayerId, setTargetPlayerId] = useState<string>(season.roster[0]?.playerId ?? '');
  const [targetStat, setTargetStat] = useState<'AIM' | 'SYN' | 'SEN'>('AIM');
  const [targetAgent, setTargetAgent] = useState<string>('幽影');
  const [targetMapId, setTargetMapId] = useState<MapId>(season.activeMaps[0] ?? 'ascent');
  const [targetSide, setTargetSide] = useState<Side>('attack');
  const [targetTacticIndex, setTargetTacticIndex] = useState<number>(0);

  // Re-sync targetPlayerId & targetMapId whenever roster or activeMaps changes (e.g. after transfer/new stage)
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

  const pillars = season.fivePillars;
  const prep = season.stagePrep;
  const activeCatalogItem = activePrepId ? catalog.stagePrepCatalog.find((a) => a.id === activePrepId) : null;
  const activeVisual = activePrepId ? PREP_VISUAL_MAP[activePrepId] : null;

  const handleApplyPrep = async () => {
    if (!activePrepId) return;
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
      const p = season.roster.find((r) => r.playerId === targetPlayerId) ?? season.roster[0];
      if (!p) return null;
      const buff = season.seasonalBuffs?.[p.playerId];
      const bonus = targetStat === 'AIM' ? buff?.aimBonus ?? 0 : targetStat === 'SYN' ? buff?.synBonus ?? 0 : buff?.senBonus ?? 0;
      const cur = p[targetStat] + bonus;
      return `${p.name} ${targetStat === 'AIM' ? '枪法' : targetStat === 'SYN' ? '协同' : '意识'} ${cur} → ${Math.min(100, cur + 5)}`;
    }
    if (activePrepId === 'map_signature_drill') {
      const cur = Math.round(season.mapKnowledge[targetMapId] ?? 50);
      return `${catalog.maps[targetMapId].name} ${cur} → ${Math.min(100, cur + 11)}`;
    }
    if (activePrepId === 'tactic_signature_drill') {
      const cur = Math.round(season.tacticalProfile[targetSide][targetTacticIndex]);
      return `${TACTIC_NAMES[targetSide][targetTacticIndex]} ${cur} → ${Math.min(100, cur + 10)}`;
    }
    if (activePrepId === 'team_bond_retreat') {
      return `羁绊 ${Math.round(season.team.羁绊)} → ${Math.min(100, Math.round(season.team.羁绊 + 10))} · 状态 ${Math.round(season.team.状态)} → ${Math.min(100, Math.round(season.team.状态 + 8))}`;
    }
    if (activePrepId === 'team_intense_scrim') {
      return `熟练 ${Math.round(season.team.熟练)} → ${Math.min(100, Math.round(season.team.熟练 + 10))} · 状态 ${Math.round(season.team.状态)} → ${Math.max(20, Math.round(season.team.状态 - 8))}`;
    }
    if (activePrepId === 'coach_tactics_study') {
      return `教练战术 ${Math.round(season.coach.战术)} → ${Math.min(100, Math.round(season.coach.战术 + 4))}`;
    }
    if (activePrepId === 'coach_clutch_drill') {
      return `教练临场 ${Math.round(season.coach.临场)} → ${Math.min(100, Math.round(season.coach.临场 + 4))}`;
    }
    return null;
  };

  if (season.status === 'completed') {
    return (
      <section className="card stack" style={{ maxWidth: 640, margin: '0 auto', textAlign: 'center' }}>
        <h2 style={{ margin: 0, fontSize: 22, fontWeight: 900 }}>{season.year} 赛年收官</h2>
        <p style={{ margin: 0, color: 'var(--ink-secondary)' }}>
          {season.clubId} 冠军积分 <strong className="num">{season.championshipPoints}</strong>，教练三维与熟识度已跨年继承。
        </p>
        <div className="row" style={{ justifyContent: 'center' }}>
          <span className="badge badge-blue">战术 {Math.round(season.coach.战术)}</span>
          <span className="badge badge-blue">临场 {Math.round(season.coach.临场)}</span>
          <span className="badge badge-amber">声望 {Math.round(season.coach.声望)}</span>
        </div>
        <button type="button" className="btn btn-primary" onClick={onStartNewSeason}>
          开启 {season.year + 1} 新赛年
        </button>
      </section>
    );
  }

  const totalStages = catalog.stages.length || 8;
  const completedStagesCount = season.stageResults.length;
  const progressPct = Math.min(100, Math.round(((season.stageIndex + 1) / totalStages) * 100));
  const bestStageRank = season.stageResults.reduce<number | null>(
    (best, r) => (r.qualified === false ? best : best === null ? r.rank : Math.min(best, r.rank)),
    null
  );

  const renderScheduleCard = () => (
    <section className="card stack" style={{ gap: 10 }}>
      <div className="row-between">
        <strong style={{ fontSize: 14 }}>{season.year} 赛年赛程与积分</strong>
        <span className="badge badge-blue num">第 {season.stageIndex + 1}/{totalStages} 站</span>
      </div>

      {/* Visual Season Roadmap & Championship Points Summary */}
      <div className="card-subtle stack" style={{ gap: 6, padding: '8px 10px' }}>
        <div className="row-between num" style={{ fontSize: 12, fontWeight: 800 }}>
          <span>冠军积分：<strong style={{ color: 'var(--blue)' }}>{season.championshipPoints}</strong> 分</span>
          <span style={{ color: 'var(--ink-secondary)' }}>
            已完赛 {completedStagesCount}/{totalStages} · 最佳 {bestStageRank !== null ? `第${bestStageRank}名` : '—'}
          </span>
        </div>
        <div className="meter-track" style={{ height: 8 }} aria-label={`赛年进度 ${progressPct}%`}>
          <div className="meter-fill" style={{ width: `${progressPct}%` }} />
        </div>
      </div>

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
              <span
                className="num"
                style={{
                  fontSize: 12,
                  fontWeight: 800,
                  color: res ? (res.rank <= 3 ? 'var(--green-lip)' : 'var(--ink-secondary)') : isCurrent ? 'var(--blue)' : 'var(--ink-muted)',
                  flexShrink: 0,
                }}
              >
                {res
                  ? res.qualified === false
                    ? '未晋级 (+1点)'
                    : `第${res.rank}名 +${res.pointsGain}分`
                  : isCurrent
                    ? '进行中'
                    : '待赛'}
              </span>
            </div>
          );
        })}
      </div>

      <button
        type="button"
        className="btn btn-danger-soft btn-sm"
        disabled={busy}
        onClick={() => setAbandonSheetOpen(true)}
      >
        提前结束本赛年
      </button>
    </section>
  );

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
        {/* Hero Stage Banner + Compact 5-Pillar Strip */}
        <section className="card stack" style={{ gap: 10 }}>
          <div className="row-between" style={{ gap: 8 }}>
            <div className="row" style={{ gap: 8, flexWrap: 'nowrap', minWidth: 0 }}>
              <img
                src={clubLogoUrl(season.clubId)}
                alt={season.clubId}
                style={{ width: 38, height: 38, objectFit: 'contain', flexShrink: 0 }}
                onError={applyImageFallback(CLUB_LOGO_FALLBACK_DATA_URI)}
              />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 16, fontWeight: 900, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {season.stage.name}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)', fontWeight: 700 }} className="num">
                  第 {season.stageIndex + 1}/{totalStages} 站 · 积分 {season.championshipPoints}
                </div>
              </div>
            </div>
            {pillars && (
              <span className="badge badge-blue num" style={{ fontSize: 13, padding: '4px 10px' }}>
                战力 {pillars.overall}
              </span>
            )}
          </div>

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
              ).map(([key, label, val]) => (
                <button
                  key={key}
                  type="button"
                  className="pillar-mini-btn"
                  aria-expanded={pillarHelpKey === key}
                  onClick={() => setPillarHelpKey((cur) => (cur === key ? null : key))}
                >
                  <span>{label}</span>
                  <strong>{val}</strong>
                </button>
              ))}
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
                onClick={() => setPillarHelpKey(null)}
              >
                收起
              </button>
            </div>
          )}

          {season.reinforcePack ? (
            <button type="button" className="btn btn-amber btn-full" onClick={onGoTransfer}>
              开启大师赛转会补强（10 人池）
            </button>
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
          <button type="button" style={{ flex: 1 }} aria-pressed={hubTab === 'prep'} onClick={() => setHubTab('prep')}>
            备战养成 {prep && prep.pointsRemaining > 0 ? `(${prep.pointsRemaining})` : ''}
          </button>
          <button type="button" style={{ flex: 1 }} aria-pressed={hubTab === 'schedule'} onClick={() => setHubTab('schedule')}>
            赛程签表
          </button>
          <button type="button" style={{ flex: 1 }} aria-pressed={hubTab === 'maps'} onClick={() => setHubTab('maps')}>
            7图战力
          </button>
        </div>

        {/* TAB 1: Visual 3x3 Training Grid */}
        {prep && (
          <section className={hubTab === 'prep' ? 'card stack' : 'card stack desktop-only-col'} style={{ gap: 10 }}>
            <div className="row-between">
              <strong style={{ fontSize: 14 }}>赛间备战</strong>
              <span className={`badge ${prep.pointsRemaining > 0 ? 'badge-green' : ''}`}>
                行动点 {prep.pointsRemaining}/{prep.budgetTotal}
                {season.missedMastersCatchup ? ' +1' : ''}
              </span>
            </div>

            {!prep.eventChoiceId && (
              <button
                type="button"
                className="attribution-banner blue"
                style={{ textAlign: 'left', width: '100%', cursor: 'pointer' }}
                onClick={() => setEventSheetOpen(true)}
              >
                <div className="row-between" style={{ width: '100%' }}>
                  <strong>突发事件 · {prep.event.title}</strong>
                  <span className="badge badge-blue">2选1 拍板</span>
                </div>
              </button>
            )}

            <div className="prep-grid-3">
              {catalog.stagePrepCatalog.map((item) => {
                const vis = PREP_VISUAL_MAP[item.id] ?? {
                  shortTitle: item.title.slice(0, 4),
                  gainTag: '属性提升',
                  costTag: '耗1点',
                  icon: IconZap,
                  accentColor: 'var(--blue)',
                };
                const Icon = vis.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="prep-tile"
                    disabled={busy || prep.pointsRemaining <= 0}
                    onClick={() => setActivePrepId(item.id)}
                  >
                    <div className="prep-tile-head">
                      <Icon size={14} style={{ color: vis.accentColor, flexShrink: 0 }} />
                      <span>{vis.shortTitle}</span>
                    </div>
                    <span className="prep-tile-gain num">{vis.gainTag}</span>
                    <span className="prep-tile-cost num">{vis.costTag}</span>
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
              <activeVisual.icon size={20} style={{ color: activeVisual.accentColor }} />
              <strong style={{ fontSize: 17 }}>{activeCatalogItem.title}</strong>
            </div>
          ) : undefined
        }
        closeLabel="取消"
      >
        {activePrepId && activeCatalogItem && activeVisual && (
          <>
            <div className="row" style={{ gap: 8 }}>
              <span className="badge badge-green" style={{ fontSize: 13, padding: '4px 10px' }}>
                收益：{activeVisual.gainTag}
              </span>
              <span className="badge badge-amber" style={{ fontSize: 13, padding: '4px 10px' }}>
                代价：{activeVisual.costTag}
              </span>
            </div>

            <div style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>
              {activeCatalogItem.gainSummary}；{activeCatalogItem.tradeoffSummary}。
            </div>

            {activePrepId === 'player_stat_focus' && (
              <div className="row">
                <select className="input" style={{ flex: 1, minWidth: 0 }} value={targetPlayerId} onChange={(e) => setTargetPlayerId(e.target.value)}>
                  {season.roster.map((p) => (
                    <option key={p.playerId} value={p.playerId}>
                      {p.name}（枪{p.AIM}/协{p.SYN}/意{p.SEN}）
                    </option>
                  ))}
                </select>
                <select className="input" style={{ width: 112 }} value={targetStat} onChange={(e) => setTargetStat(e.target.value as 'AIM' | 'SYN' | 'SEN')}>
                  <option value="AIM">枪法</option>
                  <option value="SYN">协同</option>
                  <option value="SEN">意识</option>
                </select>
              </div>
            )}

            {activePrepId === 'player_agent_expand' && (
              <div className="row">
                <select className="input" style={{ flex: 1, minWidth: 0 }} value={targetPlayerId} onChange={(e) => setTargetPlayerId(e.target.value)}>
                  {season.roster.map((p) => (
                    <option key={p.playerId} value={p.playerId}>
                      {p.name}（{p.agents.slice(0, 2).join('/')}）
                    </option>
                  ))}
                </select>
                <select className="input" style={{ width: 120 }} value={targetAgent} onChange={(e) => setTargetAgent(e.target.value)}>
                  {catalog.agents.map((a) => (
                    <option key={a} value={a}>{a}</option>
                  ))}
                </select>
              </div>
            )}

            {activePrepId === 'map_signature_drill' && (
              <select className="input" value={targetMapId} onChange={(e) => setTargetMapId(e.target.value as MapId)}>
                {season.activeMaps.map((m) => (
                  <option key={m} value={m}>
                    {catalog.maps[m].name}（当前 {Math.round(season.mapKnowledge[m] ?? 50)} 分）
                  </option>
                ))}
              </select>
            )}

            {activePrepId === 'tactic_signature_drill' && (
              <div className="row">
                <select className="input" style={{ width: 108 }} value={targetSide} onChange={(e) => setTargetSide(e.target.value as Side)}>
                  <option value="attack">进攻</option>
                  <option value="defense">防守</option>
                </select>
                <select className="input" style={{ flex: 1, minWidth: 0 }} value={targetTacticIndex} onChange={(e) => setTargetTacticIndex(Number(e.target.value))}>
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

            <button type="button" className="btn btn-primary btn-full" disabled={busy} onClick={() => void handleApplyPrep()}>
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
