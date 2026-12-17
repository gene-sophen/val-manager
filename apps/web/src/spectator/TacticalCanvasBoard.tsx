import { useEffect, useMemo, useRef, useState } from 'react';
import { assetUrl } from '../api';
import { sfx } from '../audio/sfx';
import type { MapMeta, RoundFrameSummary } from '../types';
import {
  buildRoundCommentary,
  buildTimelineMarkers,
  computeReplaySnapshot,
  type ReplaySnapshot,
} from './replay-engine';

interface TacticalCanvasBoardProps {
  mapMeta: MapMeta;
  frame: RoundFrameSummary;
  autoPlayOnLoad?: boolean;
  onSnapshotChange?: (snap: ReplaySnapshot) => void;
  onPlaybackComplete?: () => void;
}

const SPEEDS = [0.5, 1, 2, 4] as const;

export function TacticalCanvasBoard({
  mapMeta,
  frame,
  autoPlayOnLoad = true,
  onSnapshotChange,
  onPlaybackComplete,
}: TacticalCanvasBoardProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mapImgRef = useRef<HTMLImageElement | null>(null);
  const cameraRef = useRef({ cx: 480, cy: 480, zoom: 1 });
  const timeRef = useRef<number>(autoPlayOnLoad ? 0 : frame.ticks);
  const prevSfxTimeRef = useRef<number>(autoPlayOnLoad ? 0 : frame.ticks);
  const playingRef = useRef<boolean>(autoPlayOnLoad);
  const completedNotifiedRef = useRef<boolean>(!autoPlayOnLoad);
  const onCompleteRef = useRef(onPlaybackComplete);
  onCompleteRef.current = onPlaybackComplete;

  const [playing, setPlaying] = useState<boolean>(autoPlayOnLoad);
  const [speed, setSpeed] = useState<number>(2);
  const [followCam, setFollowCam] = useState<boolean>(false);
  const [displayTime, setDisplayTime] = useState<number>(autoPlayOnLoad ? 0 : frame.ticks);
  const [imgReady, setImgReady] = useState<number>(0);

  const commentary = useMemo(() => buildRoundCommentary(frame), [frame]);
  const markers = useMemo(() => buildTimelineMarkers(frame, 4.5), [frame]);

  // Reset playback when round frame changes
  useEffect(() => {
    const startT = autoPlayOnLoad ? 0 : frame.ticks;
    timeRef.current = startT;
    prevSfxTimeRef.current = startT;
    playingRef.current = autoPlayOnLoad;
    completedNotifiedRef.current = !autoPlayOnLoad;
    cameraRef.current = { cx: 480, cy: 480, zoom: 1 };
    setPlaying(autoPlayOnLoad);
    setDisplayTime(startT);
  }, [frame, autoPlayOnLoad]);

  // Load pastel tactical map SVG image once per map
  useEffect(() => {
    const img = new Image();
    img.src = assetUrl(mapMeta.visualAsset);
    img.onload = () => {
      mapImgRef.current = img;
      setImgReady((n) => n + 1);
    };
  }, [mapMeta.visualAsset]);

  // 60fps requestAnimationFrame loop with smooth camera lerp
  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();
    let lastUiSync = 0;

    const drawFrame = (now: number) => {
      const dtSec = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;

      if (playingRef.current) {
        const prevT = prevSfxTimeRef.current;
        const nextT = Math.min(frame.ticks, timeRef.current + dtSec * speed);
        timeRef.current = nextT;

        // Trigger crisp Web Audio cues for events crossed during live playback
        if (nextT > prevT && frame.events) {
          for (const ev of frame.events) {
            if (ev.t <= prevT) continue;
            if (ev.t > nextT) break;
            if (ev.type === 'kill') sfx.playKill(Boolean(ev.headshot));
            else if (ev.type === 'shot') sfx.playShot();
            else if (ev.type === 'plant') sfx.playSpikePlant();
            else if (ev.type === 'defuse') sfx.playSpikeDefuse();
            else if (ev.type === 'star_moment') sfx.playStarMoment();
            else if (ev.type === 'round_end') sfx.playRoundEnd(frame.homeWon);
          }
        }
        prevSfxTimeRef.current = nextT;

        if (nextT >= frame.ticks) {
          playingRef.current = false;
          setPlaying(false);
          if (!completedNotifiedRef.current) {
            completedNotifiedRef.current = true;
            onCompleteRef.current?.();
          }
        }
      }

      const snap = computeReplaySnapshot(frame, timeRef.current, commentary);

      // Throttle React state sync (~15Hz) while canvas renders at full 60fps!
      if (now - lastUiSync > 65 || !playingRef.current) {
        lastUiSync = now;
        setDisplayTime(timeRef.current);
        onSnapshotChange?.(snap);
      }

      const canvas = canvasRef.current;
      if (canvas) {
        const rect = canvas.getBoundingClientRect();
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const w = Math.max(240, Math.round(rect.width));
        const h = Math.max(240, Math.round(rect.height));
        if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
          canvas.width = Math.round(w * dpr);
          canvas.height = Math.round(h * dpr);
        }

        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.save();
          ctx.scale(dpr, dpr);

          // Pure bright tactical whiteboard base
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, w, h);

          // Smooth Camera Lerp (follow gunfire/plant vs full overview)
          const cam = cameraRef.current;
          const targetCx = followCam && snap.focusPoint ? snap.focusPoint.x : 480;
          const targetCy = followCam && snap.focusPoint ? snap.focusPoint.y : 480;
          const targetZoom = followCam && snap.focusPoint ? 1.6 : 1.0;
          cam.cx += (targetCx - cam.cx) * 0.1;
          cam.cy += (targetCy - cam.cy) * 0.1;
          cam.zoom += (targetZoom - cam.zoom) * 0.1;

          const worldSize = 880;
          const baseScale = Math.min(w, h) / worldSize;
          const scale = baseScale * cam.zoom;
          const tx = (wx: number) => w / 2 + (wx - cam.cx) * scale;
          const ty = (wy: number) => h / 2 + (wy - cam.cy) * scale;

          // 1. Soft pastel map SVG layer
          const img = mapImgRef.current;
          if (img && img.complete && img.naturalWidth > 0) {
            ctx.globalAlpha = 0.94;
            ctx.drawImage(img, tx(40), ty(40), 880 * scale, 880 * scale);
            ctx.globalAlpha = 1;
          }

          // 2. Movement trails
          for (const u of snap.units) {
            if (!u.alive) continue;
            if (Math.hypot(u.x - u.prevX, u.y - u.prevY) > 6) {
              ctx.save();
              ctx.strokeStyle = u.teamSlot === 'home' ? 'rgba(29, 122, 252, 0.28)' : 'rgba(239, 68, 68, 0.28)';
              ctx.lineWidth = 2;
              ctx.setLineDash([4, 4]);
              ctx.beginPath();
              ctx.moveTo(tx(u.prevX), ty(u.prevY));
              ctx.lineTo(tx(u.x), ty(u.y));
              ctx.stroke();
              ctx.restore();
            }
          }

          // 3. Active Smokes & Mollies & Flashes
          for (const s of snap.smokes) {
            const r = s.radius * scale;
            ctx.save();
            ctx.fillStyle = 'rgba(148, 163, 184, 0.42)';
            ctx.strokeStyle = 'rgba(71, 85, 105, 0.65)';
            ctx.lineWidth = 1.8;
            ctx.setLineDash([4, 3]);
            ctx.beginPath();
            ctx.arc(tx(s.x), ty(s.y), r, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            // Remaining duration arc
            ctx.setLineDash([]);
            ctx.strokeStyle = '#1D7AFC';
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.arc(tx(s.x), ty(s.y), r + 3, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * s.remainingRatio);
            ctx.stroke();
            ctx.restore();
          }

          for (const m of snap.mollies) {
            const r = m.radius * scale;
            ctx.save();
            ctx.fillStyle = 'rgba(245, 158, 11, 0.28)';
            ctx.strokeStyle = '#D97706';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(tx(m.x), ty(m.y), r, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.restore();
          }

          for (const fl of snap.flashes) {
            ctx.save();
            ctx.fillStyle = `rgba(250, 204, 21, ${fl.alpha * 0.55})`;
            ctx.beginPath();
            ctx.arc(tx(fl.x), ty(fl.y), 26 * scale * (1.3 - fl.alpha * 0.4), 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }

          // 4. Facing / Vision Cones (44° tactical angle cone!)
          for (const u of snap.units) {
            if (!u.alive) continue;
            const ux = tx(u.x);
            const uy = ty(u.y);
            const coneLen = 42 * scale;
            ctx.save();
            ctx.fillStyle = u.teamSlot === 'home' ? 'rgba(29, 122, 252, 0.16)' : 'rgba(239, 68, 68, 0.15)';
            ctx.beginPath();
            ctx.moveTo(ux, uy);
            ctx.arc(ux, uy, coneLen, u.facingRad - 0.38, u.facingRad + 0.38);
            ctx.closePath();
            ctx.fill();
            ctx.restore();
          }

          // 5. Gunfire Tracer Beams
          for (const tr of snap.tracers) {
            ctx.save();
            ctx.strokeStyle = tr.hit
              ? `rgba(245, 158, 11, ${tr.alpha})`
              : tr.side === frame.homeSide
                ? `rgba(29, 122, 252, ${tr.alpha * 0.85})`
                : `rgba(239, 68, 68, ${tr.alpha * 0.85})`;
            ctx.lineWidth = tr.hit ? 2.8 : 1.8;
            ctx.beginPath();
            ctx.moveTo(tx(tr.x1), ty(tr.y1));
            ctx.lineTo(tx(tr.x2), ty(tr.y2));
            ctx.stroke();
            ctx.restore();
          }

          // 6. Spike (Dropped or Planted with Detonation / Defuse Ring)
          if (snap.spike.status === 'dropped' || snap.spike.status === 'planted' || snap.spike.status === 'defused') {
            const sx = tx(snap.spike.x);
            const sy = ty(snap.spike.y);
            ctx.save();
            if (snap.spike.status === 'planted') {
              ctx.strokeStyle = '#EF4444';
              ctx.lineWidth = 3;
              ctx.beginPath();
              ctx.arc(sx, sy, 15, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * snap.spike.detonateProgress);
              ctx.stroke();
            }
            if (snap.spike.defuseProgress > 0) {
              ctx.strokeStyle = '#22C55E';
              ctx.lineWidth = 3.5;
              ctx.beginPath();
              ctx.arc(sx, sy, 19, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * snap.spike.defuseProgress);
              ctx.stroke();
            }
            // Gold Spike Diamond
            ctx.fillStyle = snap.spike.status === 'defused' ? '#22C55E' : '#F59E0B';
            ctx.strokeStyle = '#FFFFFF';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(sx, sy - 8);
            ctx.lineTo(sx + 7, sy);
            ctx.lineTo(sx, sy + 8);
            ctx.lineTo(sx - 7, sy);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
            ctx.restore();
          }

          // 7. Unit Markers (Dead markers first, then alive units on top)
          for (const u of snap.units) {
            if (u.alive) continue;
            const ux = tx(u.x);
            const uy = ty(u.y);
            ctx.save();
            ctx.strokeStyle = u.teamSlot === 'home' ? 'rgba(29, 122, 252, 0.45)' : 'rgba(239, 68, 68, 0.45)';
            ctx.lineWidth = 2.4;
            ctx.beginPath();
            ctx.moveTo(ux - 5, uy - 5);
            ctx.lineTo(ux + 5, uy + 5);
            ctx.moveTo(ux + 5, uy - 5);
            ctx.lineTo(ux - 5, uy + 5);
            ctx.stroke();
            ctx.restore();
          }

          for (const u of snap.units) {
            if (!u.alive) continue;
            const ux = tx(u.x);
            const uy = ty(u.y);
            const isHome = u.teamSlot === 'home';
            const fill = isHome ? '#1D7AFC' : '#EF4444';
            const radius = Math.max(9.5, Math.min(13, 10.5 * cam.zoom));

            ctx.save();
            // Diamond Star Moment Prismatic Halo
            if (u.starMomentName) {
              ctx.strokeStyle = '#06B6D4';
              ctx.lineWidth = 3;
              ctx.beginPath();
              ctx.arc(ux, uy, radius + 4, 0, Math.PI * 2);
              ctx.stroke();
            }

            // Crisp tactile unit circle
            ctx.fillStyle = fill;
            ctx.strokeStyle = '#FFFFFF';
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.arc(ux, uy, radius, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();

            // Agent initial inside marker
            ctx.fillStyle = '#FFFFFF';
            ctx.font = `800 ${Math.round(radius * 0.95)}px -apple-system, sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(u.agent.slice(0, 1), ux, uy + 0.5);

            // IGL crown or Spike carrier indicator
            if (u.hasSpike) {
              ctx.fillStyle = '#F59E0B';
              ctx.strokeStyle = '#FFFFFF';
              ctx.lineWidth = 1.5;
              ctx.beginPath();
              ctx.arc(ux + radius * 0.78, uy - radius * 0.78, 4.5, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            } else if (u.igl) {
              ctx.fillStyle = '#06B6D4';
              ctx.strokeStyle = '#FFFFFF';
              ctx.lineWidth = 1.5;
              ctx.beginPath();
              ctx.arc(ux + radius * 0.78, uy - radius * 0.78, 4.5, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }

            // Crisp HP bar directly under unit
            const barW = 24;
            const barH = 4;
            const bx = ux - barW / 2;
            const by = uy + radius + 3;
            const hpRatio = Math.max(0, Math.min(1, u.hp / Math.max(1, u.maxHp)));
            ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
            ctx.fillRect(bx - 1, by - 1, barW + 2, barH + 2);
            ctx.fillStyle = '#E2E8F0';
            ctx.fillRect(bx, by, barW, barH);
            ctx.fillStyle = hpRatio > 0.45 ? '#22C55E' : '#EF4444';
            ctx.fillRect(bx, by, barW * hpRatio, barH);
            ctx.restore();
          }

          ctx.restore();
        }
      }

      if (playingRef.current) {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    rafId = requestAnimationFrame(drawFrame);
    return () => cancelAnimationFrame(rafId);
  }, [frame, speed, followCam, commentary, imgReady, playing, onSnapshotChange]);

  const currentSnap = useMemo(
    () => computeReplaySnapshot(frame, displayTime, commentary),
    [frame, displayTime, commentary]
  );

  const togglePlay = () => {
    if (!playingRef.current && timeRef.current >= frame.ticks) {
      timeRef.current = 0;
      prevSfxTimeRef.current = 0;
    }
    playingRef.current = !playingRef.current;
    setPlaying(playingRef.current);
  };

  const seekTo = (sec: number) => {
    const clamped = Math.max(0, Math.min(frame.ticks, sec));
    timeRef.current = clamped;
    prevSfxTimeRef.current = clamped;
    setDisplayTime(clamped);
    const snap = computeReplaySnapshot(frame, clamped, commentary);
    onSnapshotChange?.(snap);
  };

  return (
    <div className="stack" style={{ gap: 10 }}>
      {/* Constant-Height Arena Stage + Floating Top-Right Kill Feed */}
      <div className="arena-stage-fixed">
        <canvas ref={canvasRef} className="tactical-canvas" aria-label={`${mapMeta.name} 2D 战术回放`} />

        {/* Top-left Spike / Objective pill */}
        <div className="canvas-hud-tl">
          <span
            className={`badge ${
              currentSnap.spike.status === 'planted'
                ? 'badge-red'
                : currentSnap.spike.status === 'defused'
                  ? 'badge-green'
                  : currentSnap.spike.status === 'dropped'
                    ? 'badge-amber'
                    : 'badge-blue'
            }`}
            style={{ background: 'rgba(255,255,255,0.95)' }}
          >
            {currentSnap.spike.status === 'planted'
              ? `爆能器已安放 · ${currentSnap.spike.site}点`
              : currentSnap.spike.status === 'defused'
                ? '爆能器已拆除'
                : currentSnap.spike.status === 'dropped'
                  ? '爆能器已掉落'
                  : '未安放爆能器'}
          </span>
        </div>

        {/* Floating Top-Right Kill Feed */}
        {currentSnap.killFeed.length > 0 && (
          <div className="kill-feed-overlay" aria-label="击杀播报">
            {currentSnap.killFeed.map((k, idx) => (
              <div
                key={`${k.t}-${k.victim}-${idx}`}
                className={`kill-feed-pill ${k.side === frame.homeSide ? 'home-kill' : 'away-kill'}`}
              >
                <strong>{k.killer}</strong>
                <span style={{ color: k.headshot ? 'var(--amber-lip)' : 'var(--ink-muted)' }}>
                  {k.headshot ? '⌖' : '→'}
                </span>
                <span>{k.victim}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Compact Live Caption + Playback Controls + Fixed <4.5% Marker Timeline */}
      <div className="card-subtle stack" style={{ gap: 6, padding: '7px 10px', background: '#FFFFFF' }}>
        <div className="row-between" style={{ gap: 6 }}>
          <span
            style={{
              fontSize: 12,
              fontWeight: 800,
              color: 'var(--ink)',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              flex: 1,
            }}
          >
            {currentSnap.caption}
          </span>
          <span className="num" style={{ fontSize: 11, fontWeight: 800, color: 'var(--ink-muted)', flexShrink: 0 }}>
            {displayTime.toFixed(1)}s / {frame.ticks.toFixed(1)}s
          </span>
        </div>

        <div className="row-between" style={{ gap: 6 }}>
          <div className="row" style={{ gap: 5 }}>
            <button type="button" className="btn btn-primary btn-sm" style={{ minHeight: 30, padding: '0 10px' }} onClick={togglePlay}>
              {playing ? '⏸ 暂停' : displayTime >= frame.ticks ? '↻ 重播' : '▶ 播放'}
            </button>
            <div className="segmented" style={{ padding: 2 }}>
              {SPEEDS.map((sp) => (
                <button
                  key={sp}
                  type="button"
                  style={{ padding: '4px 8px', fontSize: 12 }}
                  aria-pressed={speed === sp}
                  onClick={() => setSpeed(sp)}
                >
                  {sp}×
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            className={`btn btn-sm ${followCam ? 'btn-primary' : ''}`}
            style={{ minHeight: 30, padding: '0 8px' }}
            onClick={() => setFollowCam((v) => !v)}
          >
            {followCam ? '跟随交火' : '全图'}
          </button>
        </div>

        {/* Timeline Scrubber with Distinct Event Markers */}
        <div className="timeline-wrap">
          <div className="timeline-markers">
            {markers.map((m, i) => (
              <button
                key={`${m.t}-${i}`}
                type="button"
                className={`timeline-dot dot-${m.type}`}
                style={{ left: `${m.leftPercent}%` }}
                title={`${m.label} (${m.t.toFixed(1)}s)`}
                aria-label={`${m.label} ${m.t.toFixed(1)}秒`}
                onClick={() => seekTo(m.t)}
              />
            ))}
          </div>
          <input
            type="range"
            className="timeline-slider"
            min={0}
            max={Math.max(0.5, frame.ticks)}
            step={0.1}
            value={displayTime}
            aria-label="回放进度条"
            onChange={(e) => seekTo(Number(e.target.value))}
          />
        </div>
      </div>
    </div>
  );
}
