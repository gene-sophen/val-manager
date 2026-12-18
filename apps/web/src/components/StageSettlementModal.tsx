import { applyImageFallback, CLUB_LOGO_FALLBACK_DATA_URI, clubLogoUrl } from '../api';
import type { CatalogResponse, StageSettlementSummary } from '../types';
import { BottomSheet } from './BottomSheet';

interface StageSettlementModalProps {
  open: boolean;
  clubId: string;
  awayTeamName?: string;
  catalog: CatalogResponse;
  settlement: StageSettlementSummary | null;
  onContinue: () => void;
  onGoTransfer?: () => void;
}

function getRankTierInfo(rank: number): {
  title: string;
  subtitle: string;
  tone: 'gold' | 'silver' | 'bronze' | 'neutral';
  emblem: string;
} {
  if (rank === 1) {
    return { title: '第 1 名 · 阶段冠军', subtitle: '登顶本站赛事，载入俱乐部荣誉室', tone: 'gold', emblem: '🏆' };
  }
  if (rank === 2) {
    return { title: '第 2 名 · 阶段亚军', subtitle: '闯入总决赛舞台，收获高额积分与声望', tone: 'silver', emblem: '🥈' };
  }
  if (rank === 3) {
    return { title: '第 3 名 · 阶段季军', subtitle: '站上领奖台并锁定高顺位荣誉纪录', tone: 'bronze', emblem: '🥉' };
  }
  if (rank <= 4) {
    return { title: `第 ${rank} 名 · 止步四强`, subtitle: '保持竞争力，继续冲击下一站席位', tone: 'neutral', emblem: '★' };
  }
  return { title: `第 ${rank} 名 · 本站完赛`, subtitle: '总结对位得失，通过备战与转会卷土重来', tone: 'neutral', emblem: '◆' };
}

export function StageSettlementModal({
  open,
  clubId,
  awayTeamName,
  catalog,
  settlement,
  onContinue,
  onGoTransfer,
}: StageSettlementModalProps) {
  if (!open || !settlement) return null;

  const rankInfo = getRankTierInfo(settlement.rank);
  const prestigeSign = settlement.prestigeDelta >= 0 ? `+${settlement.prestigeDelta}` : `${settlement.prestigeDelta}`;

  return (
    <BottomSheet
      open={open}
      onClose={onContinue}
      title={`${settlement.stageName} · 阶段结算`}
      closeLabel="进入下站"
    >
      <div className={`settlement-hero tone-${rankInfo.tone}`}>
        <div className="settlement-emblem" aria-hidden="true">
          {rankInfo.emblem}
        </div>
        <div className="settlement-hero-body">
          <div className="row" style={{ gap: 6, justifyContent: 'center' }}>
            <img
              src={clubLogoUrl(clubId)}
              alt={clubId}
              style={{ width: 22, height: 22, objectFit: 'contain' }}
              onError={applyImageFallback(CLUB_LOGO_FALLBACK_DATA_URI)}
            />
            <span style={{ fontSize: 13, fontWeight: 800, color: 'var(--ink-secondary)' }}>
              {clubId} {settlement.seriesScoreHome} : {settlement.seriesScoreAway} {awayTeamName || '对手'}
            </span>
          </div>
          <h3 className="settlement-rank-title">{rankInfo.title}</h3>
          <p className="settlement-rank-sub">{rankInfo.subtitle}</p>
        </div>
      </div>

      {/* Key Outcome Metrics */}
      <div className="settlement-kpi-grid num">
        <div className="settlement-kpi-cell">
          <span className="settlement-kpi-label">本站名次</span>
          <strong className="settlement-kpi-val">第 {settlement.rank} 名</strong>
        </div>
        <div className="settlement-kpi-cell">
          <span className="settlement-kpi-label">冠军积分</span>
          <strong className="settlement-kpi-val" style={{ color: settlement.pointsGain > 0 ? 'var(--green-lip)' : 'var(--ink)' }}>
            +{settlement.pointsGain}
            <small style={{ fontSize: 12, color: 'var(--ink-muted)', marginLeft: 4 }}>
              (总 {settlement.totalChampionshipPoints})
            </small>
          </strong>
        </div>
        <div className="settlement-kpi-cell">
          <span className="settlement-kpi-label">教练声望</span>
          <strong
            className="settlement-kpi-val"
            style={{ color: settlement.prestigeDelta >= 0 ? 'var(--blue)' : 'var(--red)' }}
          >
            {prestigeSign}
          </strong>
        </div>
      </div>

      {/* Structured Next-Stage Explanations (eliminates "why did we jump to next stage?") */}
      <div className="stack" style={{ gap: 7 }}>
        {settlement.honorUnlocked && (
          <div className="feedback-note tone-gold">
            <strong>荣誉室新纪录</strong>
            <span>进入本站前三名，已将「{settlement.stageName} 第 {settlement.rank} 名」永久写入生涯荣誉。</span>
          </div>
        )}

        {settlement.missedMastersSkipped && (
          <div className="feedback-note tone-amber">
            <strong>未晋级「{settlement.missedMastersSkipped.stageName}」· 触发闭关追赶</strong>
            <span>
              本站需前 3 名方获大师赛门票；休赛期全队已闭关备战，下一站额外获得 <strong>+1 点备战行动</strong> 追赶补偿。
            </span>
          </div>
        )}

        {settlement.transferUnlocked && (
          <div className="feedback-note tone-blue">
            <strong>大师赛后转会补强窗已开启</strong>
            <span>
              已发放 8 人精英补强池（外援全员银+、最多更换 2 人）。
              {settlement.transferRerollGranted && (
                <strong> 本站打进总决赛，额外获赠 1 次免费刷新转会池机会！</strong>
              )}
            </span>
          </div>
        )}

        {settlement.scoutUnlocked && !settlement.transferUnlocked && (
          <div className="feedback-note tone-green">
            <strong>赛后球探试训小包已送达（免费 3 选 1）</strong>
            <span>可自选位置或精英外援方向拆包，最多签换 1 人精准补齐阵容短板。</span>
          </div>
        )}

        {settlement.mapRotation && (
          <div className="feedback-note tone-neutral">
            <strong>下阶段地图池轮换</strong>
            <span>
              新增：{settlement.mapRotation.added.map((m) => catalog.maps[m]?.name ?? m).join('、')}
              {' ｜ '}
              暂离：{settlement.mapRotation.removed.map((m) => catalog.maps[m]?.name ?? m).join('、')}
            </span>
          </div>
        )}
      </div>

      <div className="row" style={{ gap: 8, marginTop: 4 }}>
        {(settlement.transferUnlocked || settlement.scoutUnlocked) && onGoTransfer ? (
          <>
            <button type="button" className="btn" style={{ flex: 1 }} onClick={onContinue}>
              回指挥台备战
            </button>
            <button type="button" className="btn btn-primary" style={{ flex: 1.4 }} onClick={onGoTransfer}>
              {settlement.transferUnlocked ? '前往转会补强' : '拆开球探试训包'}
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-primary btn-full" onClick={onContinue}>
            {settlement.seasonCompleted
              ? '查看本赛年收官总结'
              : settlement.nextStageName
                ? `进入下一站：${settlement.nextStageName}`
                : '返回赛季指挥台'}
          </button>
        )}
      </div>
    </BottomSheet>
  );
}
