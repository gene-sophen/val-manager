import { useState } from 'react';
import { clubLogoUrl } from '../api';
import { TACTIC_NAMES, type CatalogResponse, type MapId, type SeasonView, type Side } from '../types';

interface SeasonHubProps {
  catalog: CatalogResponse;
  season: SeasonView;
  busy: boolean;
  onPrepAction: (payload: Record<string, unknown>) => Promise<void>;
  onResolveEvent: (optionId: string) => Promise<void>;
  onLaunchMatch: () => Promise<void>;
  onGoTransfer: () => void;
  onAbandonSeason: () => Promise<void>;
  onStartNewSeason: () => void;
}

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
  const [selectedAction, setSelectedAction] = useState<string>('map_signature_drill');
  const [targetPlayerId, setTargetPlayerId] = useState<string>(season.roster[0]?.playerId ?? '');
  const [targetStat, setTargetStat] = useState<'AIM' | 'SYN' | 'SEN'>('AIM');
  const [targetAgent, setTargetAgent] = useState<string>('幽影');
  const [targetMapId, setTargetMapId] = useState<MapId>(season.activeMaps[0] ?? 'ascent');
  const [targetSide, setTargetSide] = useState<Side>('attack');
  const [targetTacticIndex, setTargetTacticIndex] = useState<number>(0);

  const pillars = season.fivePillars;
  const prep = season.stagePrep;
  const currentCatalogAction = catalog.stagePrepCatalog.find((a) => a.id === selectedAction);

  const handleApplyPrep = async () => {
    const payload: Record<string, unknown> = { actionId: selectedAction };
    if (selectedAction === 'player_stat_focus') {
      payload.targetPlayerId = targetPlayerId || season.roster[0]?.playerId;
      payload.targetStat = targetStat;
    } else if (selectedAction === 'player_agent_expand') {
      payload.targetPlayerId = targetPlayerId || season.roster[0]?.playerId;
      payload.targetAgent = targetAgent;
    } else if (selectedAction === 'map_signature_drill') {
      payload.targetMapId = targetMapId;
    } else if (selectedAction === 'tactic_signature_drill') {
      payload.targetSide = targetSide;
      payload.targetTacticIndex = targetTacticIndex;
    }
    await onPrepAction(payload);
  };

  if (season.status === 'completed') {
    return (
      <section className="card stack" style={{ maxWidth: 680, margin: '0 auto', textAlign: 'center' }}>
        <h2 style={{ margin: 0, fontSize: 24, fontWeight: 900 }}>{season.year} 赛年圆满收官</h2>
        <p style={{ margin: 0, color: 'var(--ink-secondary)' }}>
          执教 {season.clubId} 收获冠军积分 <strong className="num">{season.championshipPoints}</strong> 分。教练三维、地图积累与选手熟识度已跨年继承。
        </p>
        <div className="row" style={{ justifyContent: 'center' }}>
          <span className="badge badge-blue">教练战术 {Math.round(season.coach.战术)}</span>
          <span className="badge badge-blue">教练临场 {Math.round(season.coach.临场)}</span>
          <span className="badge badge-amber">声望 {Math.round(season.coach.声望)}</span>
        </div>
        <button type="button" className="btn btn-primary" onClick={onStartNewSeason}>
          开启 {season.year + 1} 新赛年
        </button>
      </section>
    );
  }

  return (
    <div className="two-col">
      {/* LEFT MAIN COLUMN: Five Pillars + Next Action + Stage Prep & Dynamic Event */}
      <div className="stack">
        {/* Hero Stage & Five Pillars Card */}
        <section className="card stack">
          <div className="row-between">
            <div className="row">
              <img src={clubLogoUrl(season.clubId)} alt={season.clubId} style={{ width: 42, height: 42, objectFit: 'contain' }} />
              <div>
                <div style={{ fontSize: 18, fontWeight: 900 }}>
                  {season.clubId} · {season.stage.name}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)', fontWeight: 700 }} className="num">
                  {season.year} 赛年 · 第 {season.stageIndex + 1}/8 阶段 · 冠军积分 {season.championshipPoints}
                </div>
              </div>
            </div>
            {pillars && (
              <span className="badge badge-blue num" style={{ fontSize: 14, padding: '4px 10px' }}>
                五支柱综评 {pillars.overall}
              </span>
            )}
          </div>

          {pillars && (
            <div className="pillars-grid num">
              <div className="pillar-cell">
                <span>选手</span>
                <strong>{pillars.player}</strong>
              </div>
              <div className="pillar-cell">
                <span>队伍</span>
                <strong>{pillars.team}</strong>
              </div>
              <div className="pillar-cell">
                <span>教练</span>
                <strong>{pillars.coach}</strong>
              </div>
              <div className="pillar-cell">
                <span>地图阵容</span>
                <strong>{pillars.mapComp}</strong>
              </div>
              <div className="pillar-cell">
                <span>招牌战术</span>
                <strong>{pillars.tactics}</strong>
              </div>
            </div>
          )}

          {/* Primary CTA: Transfer Pack OR Enter Prep Room / Resume Match */}
          {season.reinforcePack ? (
            <div className="attribution-banner amber">
              <strong>大师赛转会补强窗口开启！</strong>
              <span>10 张高阶全球混池选手已就位，完成签约确认后继续本阶段备战。</span>
              <div style={{ marginTop: 8 }}>
                <button type="button" className="btn btn-amber btn-full" onClick={onGoTransfer}>
                  进入转会工作台
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn-primary btn-full"
              disabled={busy}
              onClick={onLaunchMatch}
            >
              {season.currentMatch && season.currentMatch.status !== 'completed'
                ? `继续当前系列赛（${season.currentMatch.away_club_id || '焦点战'}）`
                : `进入${season.stage.name}赛前作战室`}
            </button>
          )}
        </section>

        {/* Stage Prep Actions (2 points or 3 points on Missed Masters Catch-up) */}
        {prep && (
          <section className="card stack">
            <div className="section-title" style={{ marginBottom: 0 }}>
              <span>阶段赛前备战（带权衡养成）</span>
              <span className={`badge ${prep.pointsRemaining > 0 ? 'badge-green' : ''}`}>
                剩余行动点 {prep.pointsRemaining}/{prep.budgetTotal}
                {season.missedMastersCatchup ? '（含休赛期追赶+1）' : ''}
              </span>
            </div>

            {prep.pointsRemaining > 0 ? (
              <div className="stack" style={{ gap: 10 }}>
                <div className="row" style={{ gap: 6 }}>
                  {catalog.stagePrepCatalog.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`btn btn-sm ${selectedAction === item.id ? 'btn-primary' : ''}`}
                      onClick={() => setSelectedAction(item.id)}
                    >
                      {item.title}
                    </button>
                  ))}
                </div>

                {currentCatalogAction && (
                  <div className="card-subtle stack" style={{ gap: 8 }}>
                    <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--green-lip)' }}>
                      收益：{currentCatalogAction.gainSummary}
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--amber-lip)' }}>
                      代价：{currentCatalogAction.tradeoffSummary}
                    </div>

                    {/* Context-specific target pickers */}
                    {selectedAction === 'player_stat_focus' && (
                      <div className="row">
                        <select className="input" style={{ flex: 1 }} value={targetPlayerId} onChange={(e) => setTargetPlayerId(e.target.value)}>
                          {season.roster.map((p) => (
                            <option key={p.playerId} value={p.playerId}>{p.name}（枪{p.AIM}/协{p.SYN}/意{p.SEN}）</option>
                          ))}
                        </select>
                        <select className="input" style={{ width: 120 }} value={targetStat} onChange={(e) => setTargetStat(e.target.value as 'AIM' | 'SYN' | 'SEN')}>
                          <option value="AIM">枪法 AIM</option>
                          <option value="SYN">协同 SYN</option>
                          <option value="SEN">意识 SEN</option>
                        </select>
                      </div>
                    )}

                    {selectedAction === 'player_agent_expand' && (
                      <div className="row">
                        <select className="input" style={{ flex: 1 }} value={targetPlayerId} onChange={(e) => setTargetPlayerId(e.target.value)}>
                          {season.roster.map((p) => (
                            <option key={p.playerId} value={p.playerId}>{p.name}（现有：{p.agents.join('/')}）</option>
                          ))}
                        </select>
                        <select className="input" style={{ width: 130 }} value={targetAgent} onChange={(e) => setTargetAgent(e.target.value)}>
                          {catalog.agents.map((a) => (
                            <option key={a} value={a}>{a}</option>
                          ))}
                        </select>
                      </div>
                    )}

                    {selectedAction === 'map_signature_drill' && (
                      <select className="input" value={targetMapId} onChange={(e) => setTargetMapId(e.target.value as MapId)}>
                        {season.activeMaps.map((m) => (
                          <option key={m} value={m}>
                            {catalog.maps[m].name}（当前 {Math.round(season.mapKnowledge[m] ?? 50)} 分{season.mapKnowledge[m] >= 75 ? ' · 绝活' : ''}）
                          </option>
                        ))}
                      </select>
                    )}

                    {selectedAction === 'tactic_signature_drill' && (
                      <div className="row">
                        <select className="input" style={{ width: 120 }} value={targetSide} onChange={(e) => setTargetSide(e.target.value as Side)}>
                          <option value="attack">进攻方</option>
                          <option value="defense">防守方</option>
                        </select>
                        <select className="input" style={{ flex: 1 }} value={targetTacticIndex} onChange={(e) => setTargetTacticIndex(Number(e.target.value))}>
                          {TACTIC_NAMES[targetSide].map((name, i) => (
                            <option key={name} value={i}>
                              {name}（当前 {Math.round(season.tacticalProfile[targetSide][i])}）
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <button type="button" className="btn btn-success btn-full" disabled={busy} onClick={handleApplyPrep}>
                      执行本次备战（消耗 1 点）
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div style={{ fontSize: 13, color: 'var(--ink-muted)', fontWeight: 700 }}>
                本阶段备战点已全部投入，可以直接进入赛前作战室检验成果。
              </div>
            )}

            {/* Dynamic Event Card (2-choice, zero extra combat time) */}
            {!prep.eventChoiceId && (
              <div className="card-subtle stack" style={{ borderColor: 'var(--blue-border)', background: 'var(--blue-soft)' }}>
                <div className="row-between">
                  <strong style={{ fontSize: 14 }}>战队动态事件 · {prep.event.title}</strong>
                  <span className="badge badge-blue">2 选 1 拍板</span>
                </div>
                <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-secondary)' }}>{prep.event.prompt}</p>
                <div className="stack" style={{ gap: 8 }}>
                  {prep.event.options.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className="btn"
                      style={{ flexDirection: 'column', alignItems: 'flex-start', padding: '10px 12px', textAlign: 'left', height: 'auto' }}
                      disabled={busy}
                      onClick={() => onResolveEvent(opt.id)}
                    >
                      <span>{opt.label}</span>
                      <span style={{ fontSize: 12, color: 'var(--ink-muted)', fontWeight: 700 }}>{opt.tradeoffSummary}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Attribution Log for this stage */}
            {prep.attributions.length > 0 && (
              <div className="stack" style={{ gap: 6 }}>
                {prep.attributions.map((a) => (
                  <div key={a.id} className="attribution-banner">
                    <strong>{a.title}</strong>
                    <span>{a.detail}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>

      {/* RIGHT COLUMN: 8-Stage Calendar, Active Map Pool & Team Metrics */}
      <div className="stack">
        <section className="card stack">
          <div className="section-title" style={{ marginBottom: 0 }}>
            <span>2027 赛年进度</span>
            <span className="badge badge-blue num">{season.stageIndex + 1} / 8</span>
          </div>
          <div className="stack" style={{ gap: 6 }}>
            {catalog.stages.map((st) => {
              const res = season.stageResults.find((r) => r.stageIndex === st.index);
              const isCurrent = st.index === season.stageIndex;
              return (
                <div
                  key={st.id}
                  className="row-between"
                  style={{
                    padding: '8px 10px',
                    borderRadius: 10,
                    border: `2px solid ${isCurrent ? 'var(--blue)' : 'var(--border)'}`,
                    background: isCurrent ? 'var(--blue-soft)' : 'var(--bg-subtle)',
                  }}
                >
                  <span style={{ fontWeight: isCurrent ? 900 : 700, fontSize: 13 }}>
                    {st.index + 1}. {st.name}
                  </span>
                  <span className="num" style={{ fontSize: 12, fontWeight: 800, color: 'var(--ink-muted)' }}>
                    {res
                      ? res.qualified === false
                        ? '未晋级 (+1 休赛点)'
                        : `第 ${res.rank} 名 (+${res.pointsGain}分)`
                      : isCurrent
                        ? '进行中'
                        : '待开赛'}
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        <section className="card stack">
          <div className="section-title" style={{ marginBottom: 0 }}>当前 7 图战力池</div>
          <div className="stack" style={{ gap: 6 }}>
            {season.activeMaps.map((m) => {
              const score = Math.round(season.mapKnowledge[m] ?? 50);
              return (
                <div key={m} className="row-between" style={{ fontSize: 13 }}>
                  <span style={{ fontWeight: 800 }}>
                    {catalog.maps[m].name}
                    {score >= 75 && <span className="badge badge-green" style={{ marginLeft: 6 }}>绝活</span>}
                  </span>
                  <div className="row" style={{ width: 130 }}>
                    <div className="meter-track" style={{ flex: 1 }}>
                      <div className={`meter-fill ${score >= 75 ? 'green' : ''}`} style={{ width: `${score}%` }} />
                    </div>
                    <strong className="num" style={{ width: 26, textAlign: 'right' }}>{score}</strong>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <button
          type="button"
          className="btn btn-danger-soft btn-sm"
          disabled={busy}
          onClick={onAbandonSeason}
        >
          提前结束本赛年（保留图鉴与已获荣誉）
        </button>
      </div>
    </div>
  );
}
