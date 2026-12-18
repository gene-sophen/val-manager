import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  applyImageFallback,
  cardPortraitUrl,
  CLUB_LOGO_FALLBACK_DATA_URI,
  clubLogoUrl,
  PORTRAIT_FALLBACK_DATA_URI,
} from '../../api';
import { sfx } from '../../audio/sfx';
import { getAgentRole, ROLE_LABELS, type CardTier, type PackKind, type PlayerCard } from '../../types';
import { IconSparkle } from '../Icons';

const PACK_THEME_META: Record<
  PackKind,
  {
    code: string;
    title: string;
    subtitle: string;
    accentClass: string;
    pillText: string;
  }
> = {
  starter: {
    code: 'VCT 2027 · DRAFT',
    title: '启航招募包',
    subtitle: '8 张自由混池 · 保底 1 名金/钻核心 · 外援全员银+',
    accentClass: 'pack-theme-starter',
    pillText: '8 张选手卡',
  },
  scout: {
    code: 'VCT 2027 · SCOUT',
    title: '球探试训小包',
    subtitle: '3 选 1 精准微调 · 最多签换 1 人 · 零通胀补短板',
    accentClass: 'pack-theme-scout',
    pillText: '3 张试训卡',
  },
  enhanced: {
    code: 'VCT 2027 · TRANSFER',
    title: '大师赛强化转会包',
    subtitle: '8 名高阶候选人 · 保底金/钻核心 · 最多替换 2 人',
    accentClass: 'pack-theme-enhanced',
    pillText: '8 张转会卡',
  },
  summit: {
    code: 'VCT 2027 · SUMMIT',
    title: '巅峰冲冠转会包',
    subtitle: '8 张全银+零铜池 · 高钻率终局补强 · 最多替换 2 人',
    accentClass: 'pack-theme-summit',
    pillText: '8 张巅峰卡',
  },
};

export interface PackFoilEnvelopeProps {
  kind: PackKind;
  packBadge?: string;
  customTitle?: string;
  customSubtitle?: string;
  actionLabel?: string;
  disabled?: boolean;
  onRipComplete: () => void;
  extraControls?: ReactNode;
}

/**
 * Tactile VCT 2027 Foil Pack Envelope:
 * Supports both pointer swipe/drag along the serrated top strip AND one-tap click to rip open.
 */
export function PackFoilEnvelope({
  kind,
  packBadge,
  customTitle,
  customSubtitle,
  actionLabel,
  disabled = false,
  onRipComplete,
  extraControls,
}: PackFoilEnvelopeProps) {
  const theme = PACK_THEME_META[kind];
  const [ripProgress, setRipProgress] = useState(0); // 0..1
  const [ripping, setRipping] = useState(false);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const completedRef = useRef(false);
  const ripTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (ripTimerRef.current !== null) window.clearTimeout(ripTimerRef.current);
    };
  }, []);

  const triggerRip = () => {
    if (disabled || completedRef.current) return;
    completedRef.current = true;
    setRipProgress(1);
    setRipping(true);
    sfx.playPackRip();
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    ripTimerRef.current = window.setTimeout(() => {
      onRipComplete();
    }, reduced ? 40 : 340);
  };

  const updateDragFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el || disabled || completedRef.current) return;
    const rect = el.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (clientX - rect.left - 18) / Math.max(1, rect.width - 36)));
    setRipProgress(pct);
    if (pct >= 0.78) {
      draggingRef.current = false;
      triggerRip();
    }
  };

  return (
    <section className={`pack-stage-shell ${theme.accentClass}`}>
      <div className={`pack-foil-bag ${ripping ? 'is-ripping' : ''}`}>
        {/* Top Serrated Tear Strip */}
        <div
          ref={trackRef}
          className="pack-tear-strip"
          role="slider"
          aria-label="向右滑动撕开卡包封口"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(ripProgress * 100)}
          tabIndex={disabled ? -1 : 0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowRight') {
              e.preventDefault();
              triggerRip();
            }
          }}
          onPointerDown={(e) => {
            if (disabled || completedRef.current) return;
            draggingRef.current = true;
            e.currentTarget.setPointerCapture?.(e.pointerId);
            updateDragFromClientX(e.clientX);
          }}
          onPointerMove={(e) => {
            if (!draggingRef.current) return;
            updateDragFromClientX(e.clientX);
          }}
          onPointerUp={() => {
            if (!draggingRef.current) return;
            draggingRef.current = false;
            if (!completedRef.current) setRipProgress(0);
          }}
          onPointerCancel={() => {
            draggingRef.current = false;
            if (!completedRef.current) setRipProgress(0);
          }}
        >
          <div className="pack-tear-fill" style={{ width: `${Math.round(ripProgress * 100)}%` }} />
          <span className="pack-tear-label">
            {ripping ? '封口已撕开…' : '向右滑动撕封 · 或点下方一键开启'}
          </span>
          <span
            className="pack-tear-handle"
            style={{ left: `calc(${Math.round(ripProgress * 82)}% + 4px)` }}
            aria-hidden="true"
          >
            »
          </span>
        </div>

        {/* Foil Body */}
        <div className="pack-foil-body">
          <div className="pack-foil-sheen" aria-hidden="true" />
          <div className="row-between" style={{ width: '100%', gap: 6 }}>
            <span className="pack-code-tag">{theme.code}</span>
            <span className="pack-count-pill">{packBadge ?? theme.pillText}</span>
          </div>

          <div className="pack-emblem-center">
            <div className="pack-emblem-ring">
              <IconSparkle size={24} />
            </div>
            <h2 className="pack-foil-title">{customTitle ?? theme.title}</h2>
            <p className="pack-foil-sub">{customSubtitle ?? theme.subtitle}</p>
          </div>

          <div className="pack-foil-guarantees">
            <span className="pack-guarantee-chip">精英外援 0 铜</span>
            <span className="pack-guarantee-chip">自由跨队混搭</span>
            {kind === 'summit' && <span className="pack-guarantee-chip highlight">全池 0 铜</span>}
            {kind === 'starter' && <span className="pack-guarantee-chip highlight">保底金/钻核心</span>}
            {kind === 'scout' && <span className="pack-guarantee-chip highlight">定向 3 选 1</span>}
          </div>
        </div>
      </div>

      {extraControls}

      <button
        type="button"
        className="btn btn-primary btn-full pack-rip-cta"
        disabled={disabled || ripping}
        onClick={triggerRip}
      >
        {ripping ? '正在拆封…' : (actionLabel ?? `撕开${customTitle ?? theme.title}`)}
      </button>
    </section>
  );
}

interface PackTeaserBannerProps {
  highestTier: CardTier;
  flipMode: 'auto' | 'manual';
  onToggleFlipMode: (mode: 'auto' | 'manual') => void;
  allRevealed: boolean;
  onRevealAll: () => void;
}

export function PackTeaserBar({
  highestTier,
  flipMode,
  onToggleFlipMode,
  allRevealed,
  onRevealAll,
}: PackTeaserBannerProps) {
  const signalText =
    highestTier === '钻'
      ? '★ 检测到棱镜钻卡信号！'
      : highestTier === '金'
        ? '◆ 检测到金色巨星信号！'
        : '白银精英信号';

  return (
    <div className={`pack-teaser-bar tier-${highestTier}`}>
      <div className="row" style={{ gap: 6, minWidth: 0 }}>
        <span className={`pack-signal-dot tier-${highestTier}`} aria-hidden="true" />
        <strong className="pack-signal-text">{signalText}</strong>
      </div>
      <div className="row" style={{ gap: 5, flexShrink: 0, flexWrap: 'nowrap' }}>
        {!allRevealed && (
          <>
            <button
              type="button"
              className="btn btn-sm"
              style={{ padding: '4px 8px', fontSize: 12 }}
              onClick={() => onToggleFlipMode(flipMode === 'auto' ? 'manual' : 'auto')}
            >
              {flipMode === 'auto' ? '切手动搓牌' : '切自动连翻'}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={{ padding: '4px 8px', fontSize: 12 }}
              onClick={onRevealAll}
            >
              全部翻开
            </button>
          </>
        )}
      </div>
    </div>
  );
}

interface WalkoutSpotlightProps {
  card: PlayerCard | null;
  onDismiss: () => void;
}

/**
 * High-tier Broadcast Walkout Spotlight (Diamond & marquee Gold):
 * 3-beat rapid reveal (Club/Role -> Tier/OVR/3D -> Portrait & Moment/Trait) with 1-tap instant skip.
 */
export function WalkoutSpotlight({ card, onDismiss }: WalkoutSpotlightProps) {
  const [beat, setBeat] = useState<1 | 2 | 3>(1);

  useEffect(() => {
    if (!card) return;
    sfx.playWalkoutFanfare(card.tier);
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setBeat(3);
      return;
    }
    setBeat(1);
    const t1 = window.setTimeout(() => setBeat(2), 280);
    const t2 = window.setTimeout(() => setBeat(3), 580);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [card?.cardId]);

  useEffect(() => {
    if (!card) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onDismiss();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [card, onDismiss]);

  if (!card || typeof document === 'undefined') return null;

  const isDiamond = card.tier === '钻';
  const primaryAgent = card.agents[0] ?? '捷风';
  const primaryRole = getAgentRole(primaryAgent);
  const isImport = card.region !== 'CN';

  return createPortal(
    <div
      className={`walkout-backdrop tier-${card.tier}`}
      role="dialog"
      aria-modal="true"
      aria-label={`${card.name} 巨星登场`}
      onClick={onDismiss}
    >
      <div className={`walkout-stage tier-${card.tier} beat-${beat}`} onClick={(e) => e.stopPropagation()}>
        <div className="walkout-beam" aria-hidden="true" />

        {/* Beat 1: Region / Club / Role */}
        <div className="walkout-header-strip">
          <div className="row" style={{ gap: 7, justifyContent: 'center' }}>
            <img
              src={clubLogoUrl(card.team)}
              alt={card.team}
              className="walkout-club-logo"
              onError={applyImageFallback(CLUB_LOGO_FALLBACK_DATA_URI)}
            />
            <span className="walkout-region-pill">
              {isImport ? `${card.region} 精英外援` : 'CN 本土王牌'} · {card.team}
            </span>
            <span className="walkout-role-pill">
              {ROLE_LABELS[primaryRole]} · {primaryAgent}
            </span>
          </div>
          <div className="walkout-kicker">
            {isDiamond ? '★ PRISMATIC DIAMOND WALKOUT' : '◆ MARQUEE GOLD WALKOUT'}
          </div>
        </div>

        {/* Beat 2 & 3: Portrait + OVR + 3D + Moment/Trait */}
        <div className={`walkout-hero-card tier-${card.tier} ${beat >= 3 ? 'is-revealed' : ''}`}>
          <div className="walkout-portrait-wrap">
            <img
              src={cardPortraitUrl(card)}
              alt={card.name}
              onError={applyImageFallback(PORTRAIT_FALLBACK_DATA_URI)}
            />
            <span className={`walkout-tier-badge tier-${card.tier}`}>
              {card.tier}
              {card.cut ? ` · ${card.cut}` : ''}
            </span>
            <span className="walkout-ovr-badge num">{card.rating}</span>
          </div>

          <div className="walkout-identity">
            <div className="row" style={{ gap: 6, justifyContent: 'center', flexWrap: 'wrap' }}>
              <h2 className="walkout-player-name">{card.name}</h2>
              {card.igl && <span className="badge badge-cyan">IGL</span>}
            </div>
            {(card.moment || card.trait) && (
              <div className={`walkout-signature-pill ${isDiamond ? 'diamond' : 'gold'}`}>
                {card.moment ? `★ 专属时刻：${card.moment}` : `◆ 核心特质：${card.trait}`}
              </div>
            )}
            <div className="walkout-stats-row num">
              <div>
                <span>枪法</span>
                <strong>{card.AIM}</strong>
              </div>
              <div>
                <span>协同</span>
                <strong>{card.SYN}</strong>
              </div>
              <div>
                <span>意识</span>
                <strong>{card.SEN}</strong>
              </div>
            </div>
          </div>
        </div>

        <button type="button" className="btn btn-primary btn-full walkout-continue-btn" onClick={onDismiss}>
          {beat < 3 ? '跳过特写' : '收入候选池 · 继续揭晓'}
        </button>
      </div>
    </div>,
    document.body
  );
}

interface OfficialSigningBannerProps {
  clubId: string;
  incoming: PlayerCard;
  replaced: PlayerCard | null;
  onClose: () => void;
}

/**
 * Brief celebratory broadcast banner when signing a player in Scout or Transfer window.
 */
export function OfficialSigningBanner({ clubId, incoming, replaced, onClose }: OfficialSigningBannerProps) {
  useEffect(() => {
    sfx.playSigningStamp();
    const timer = window.setTimeout(onClose, 2200);
    return () => window.clearTimeout(timer);
  }, [incoming.cardId, onClose]);

  const delta = replaced ? incoming.rating - replaced.rating : null;

  return (
    <div className="official-signing-banner" role="status" aria-live="polite" onClick={onClose}>
      <div className="signing-avatar">
        <img
          src={cardPortraitUrl(incoming)}
          alt={incoming.name}
          onError={applyImageFallback(PORTRAIT_FALLBACK_DATA_URI)}
        />
      </div>
      <div className="signing-body">
        <div className="row" style={{ gap: 5 }}>
          <span className="signing-tag">OFFICIAL · 官宣签约</span>
          <span className={`tier-chip tier-${incoming.tier}`}>
            {incoming.tier} {incoming.rating}
          </span>
        </div>
        <div className="signing-headline">
          <strong>{incoming.name}</strong> 正式加盟 <strong>{clubId}</strong>
          {delta !== null && (
            <span className={`signing-delta num ${delta >= 0 ? 'pos' : 'neg'}`}>
              （总评 {delta >= 0 ? `+${delta}` : delta}）
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
