import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { assetUrl } from '../api';
import { sfx } from '../audio/sfx';
import type { MapMeta, RoundFrameEvent, RoundFrameSummary } from '../types';
import {
  buildRoundCommentary,
  buildTimelineMarkers,
  computeReplaySnapshot,
  type ReplaySnapshot,
  type ReplayUnitState,
} from './replay-engine';

interface TacticalCanvasBoardProps {
  mapMeta: MapMeta;
  frame: RoundFrameSummary;
  autoPlayOnLoad?: boolean;
  focusedUnitId?: string | null;
  onSelectUnit?: (unitId: string | null) => void;
  onSnapshotChange?: (snap: ReplaySnapshot) => void;
  onPlaybackComplete?: () => void;
}

const SPEEDS = [0.5, 1, 2, 4] as const;
const GUN_SHORT = ['手枪', '冲锋', '长枪'];

// Unified with CSS tokens in design-system.css
const COLOR_BLUE = '#1B5FE6';
const COLOR_GREEN = '#0E9F6E';
const COLOR_RED = '#E03131';
const COLOR_AMBER = '#E6920C';
const COLOR_CYAN = '#0891B2';

function findEventIndexAfter(events: readonly RoundFrameEvent[], tSec: number): number {
  let lo = 0;
  let hi = events.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (events[mid]!.t <= tSec) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function TacticalCanvasBoard({
  mapMeta,
  frame,
  autoPlayOnLoad = true,
  focusedUnitId = null,
  onSelectUnit,
  onSnapshotChange,
  onPlaybackComplete,
}: TacticalCanvasBoardProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const sizeRef = useRef<{ w: number; h: number }>({ w: 480, h: 360 });
  const mapImgRef = useRef<HTMLImageElement | null>(null);
  const cameraRef = useRef({ cx: 480, cy: 480, zoom: 1 });
  const manualCamRef = useRef<{ active: boolean; cx: number; cy: number; zoom: number }>({
    active: false,
    cx: 480,
    cy: 480,
    zoom: 1,
  });
  const drawnUnitsRef = useRef<Array<{ id: string; sx: number; sy: number; r: number }>>([]);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gestureRef = useRef<{
    moved: boolean;
    startX: number;
    startY: number;
    startCx: number;
    startCy: number;
    pinchStartDist: number;
    pinchStartZoom: number;
    lastTapAt: number;
    lastTapX: number;
    lastTapY: number;
  }>({
    moved: false,
    startX: 0,
    startY: 0,
    startCx: 480,
    startCy: 480,
    pinchStartDist: 0,
    pinchStartZoom: 1,
    lastTapAt: 0,
    lastTapX: 0,
    lastTapY: 0,
  });

  const timeRef = useRef<number>(autoPlayOnLoad ? 0 : frame.ticks);
  const nextSfxIdxRef = useRef<number>(
    autoPlayOnLoad ? 0 : findEventIndexAfter(frame.events ?? [], frame.ticks)
  );
  const playingRef = useRef<boolean>(autoPlayOnLoad);
  const followCamRef = useRef<boolean>(false);
  const speedRef = useRef<number>(2);
  const focusedUnitIdRef = useRef<string | null>(focusedUnitId);
  const completedNotifiedRef = useRef<boolean>(!autoPlayOnLoad);
  const settleUntilRef = useRef<number>(0);

  const onCompleteRef = useRef(onPlaybackComplete);
  onCompleteRef.current = onPlaybackComplete;
  const onSnapshotChangeRef = useRef(onSnapshotChange);
  onSnapshotChangeRef.current = onSnapshotChange;
  const onSelectUnitRef = useRef(onSelectUnit);
  onSelectUnitRef.current = onSelectUnit;

  const commentary = useMemo(() => buildRoundCommentary(frame), [frame]);
  const markers = useMemo(() => buildTimelineMarkers(frame, 4.5), [frame]);

  const [playing, setPlaying] = useState<boolean>(autoPlayOnLoad);
  const [speed, setSpeed] = useState<number>(2);
  const [followCam, setFollowCam] = useState<boolean>(false);
  const [manualZoomDisplay, setManualZoomDisplay] = useState<number>(1);
  const [displayTime, setDisplayTime] = useState<number>(autoPlayOnLoad ? 0 : frame.ticks);
  const [currentSnap, setCurrentSnap] = useState<ReplaySnapshot>(() =>
    computeReplaySnapshot(frame, autoPlayOnLoad ? 0 : frame.ticks, buildRoundCommentary(frame))
  );

  followCamRef.current = followCam;
  speedRef.current = speed;
  focusedUnitIdRef.current = focusedUnitId;

  // Synchronous canvas renderer usable from rAF, seekTo, ResizeObserver, gestures, and image onload
  const renderCanvasAt = useCallback(
    (tSec: number, dtSec = 0): ReplaySnapshot => {
      const snap = computeReplaySnapshot(frame, tSec, commentary);
      const canvas = canvasRef.current;
      if (!canvas) return snap;

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(240, Math.round(sizeRef.current.w));
      const h = Math.max(240, Math.round(sizeRef.current.h));
      const targetPxW = Math.round(w * dpr);
      const targetPxH = Math.round(h * dpr);
      if (canvas.width !== targetPxW || canvas.height !== targetPxH) {
        canvas.width = targetPxW;
        canvas.height = targetPxH;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return snap;

      ctx.save();
      ctx.scale(dpr, dpr);

      // 1. Architectural daylight tactical desk mat
      ctx.fillStyle = '#E6EEF4';
      ctx.fillRect(0, 0, w, h);

      // Subtle architectural blueprint grid on outer mat
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
      ctx.lineWidth = 1;
      const gridStep = 28;
      ctx.beginPath();
      for (let gx = (w % gridStep) / 2; gx < w; gx += gridStep) {
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, h);
      }
      for (let gy = (h % gridStep) / 2; gy < h; gy += gridStep) {
        ctx.moveTo(0, gy);
        ctx.lineTo(w, gy);
      }
      ctx.stroke();

      // Time-normalized camera damping: 1 - exp(-7 * dtSec)
      const cam = cameraRef.current;
      const manual = manualCamRef.current;
      const focusedUnit = focusedUnitIdRef.current
        ? snap.units.find((u) => u.id === focusedUnitIdRef.current && u.alive) ?? null
        : null;

      let targetCx = 480;
      let targetCy = 480;
      let targetZoom = 1.0;

      if (manual.active) {
        targetCx = manual.cx;
        targetCy = manual.cy;
        targetZoom = manual.zoom;
      } else if (focusedUnit && followCamRef.current) {
        targetCx = focusedUnit.x;
        targetCy = focusedUnit.y;
        targetZoom = 1.75;
      } else if (followCamRef.current && snap.focusPoint) {
        targetCx = snap.focusPoint.x;
        targetCy = snap.focusPoint.y;
        targetZoom = 1.62;
      }

      const alpha = dtSec > 0 ? 1 - Math.exp(-7 * dtSec) : 1;
      cam.cx += (targetCx - cam.cx) * alpha;
      cam.cy += (targetCy - cam.cy) * alpha;
      cam.zoom += (targetZoom - cam.zoom) * alpha;

      const worldSize = 880;
      const baseScale = Math.min(w, h) / worldSize;
      const scale = baseScale * cam.zoom;
      const tx = (wx: number) => w / 2 + (wx - cam.cx) * scale;
      const ty = (wy: number) => h / 2 + (wy - cam.cy) * scale;

      // 2. Enhanced Daylight Map Blueprint Layer (boosted contrast & wall legibility)
      const img = mapImgRef.current;
      if (img && img.complete && img.naturalWidth > 0) {
        const mapX = tx(40);
        const mapY = ty(40);
        const mapDrawSize = 880 * scale;

        ctx.save();
        // Crisp map frame mat
        ctx.fillStyle = '#F2F6F8';
        ctx.strokeStyle = 'rgba(100, 116, 139, 0.32)';
        ctx.lineWidth = 1.5;
        ctx.fillRect(mapX, mapY, mapDrawSize, mapDrawSize);
        ctx.strokeRect(mapX, mapY, mapDrawSize, mapDrawSize);

        // Contrast & saturation boost makes walls, bombsites A/B/C & callouts pop cleanly
        if ('filter' in ctx) {
          ctx.filter = 'contrast(1.14) saturate(1.18)';
        }
        ctx.drawImage(img, mapX, mapY, mapDrawSize, mapDrawSize);
        ctx.restore();
      }

      // 3. Movement trails (subtle tapered dotted stride)
      ctx.save();
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      for (const u of snap.units) {
        if (!u.alive) continue;
        if (Math.hypot(u.x - u.prevX, u.y - u.prevY) > 6) {
          ctx.strokeStyle = u.teamSlot === 'home' ? 'rgba(27, 95, 230, 0.34)' : 'rgba(224, 49, 49, 0.34)';
          ctx.beginPath();
          ctx.moveTo(tx(u.prevX), ty(u.prevY));
          ctx.lineTo(tx(u.x), ty(u.y));
          ctx.stroke();
        }
      }
      ctx.restore();

      // 4. Active Smokes (layered volumetric cloud + radial countdown arc)
      for (const s of snap.smokes) {
        const sx = tx(s.x);
        const sy = ty(s.y);
        const r = Math.max(12, s.radius * scale);
        ctx.save();
        const smokeGrad = ctx.createRadialGradient(sx, sy, r * 0.15, sx, sy, r);
        smokeGrad.addColorStop(0, 'rgba(100, 116, 139, 0.56)');
        smokeGrad.addColorStop(0.75, 'rgba(148, 163, 184, 0.44)');
        smokeGrad.addColorStop(1, 'rgba(203, 213, 225, 0.24)');
        ctx.fillStyle = smokeGrad;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();

        // Inner cloud swirl ring
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.arc(sx, sy, r * 0.68, 0, Math.PI * 2);
        ctx.stroke();

        // Outer tactical boundary
        ctx.strokeStyle = 'rgba(71, 85, 105, 0.72)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.stroke();

        // Crisp remaining duration ring
        ctx.setLineDash([]);
        ctx.strokeStyle = COLOR_BLUE;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.arc(sx, sy, r + 3, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * s.remainingRatio);
        ctx.stroke();
        ctx.restore();
      }

      // 5. Active Mollies (glowing ember danger zone)
      for (const m of snap.mollies) {
        const mx = tx(m.x);
        const my = ty(m.y);
        const r = Math.max(10, m.radius * scale);
        const pulse = 0.86 + 0.14 * Math.sin(tSec * 9);
        ctx.save();
        const mollyGrad = ctx.createRadialGradient(mx, my, r * 0.1, mx, my, r);
        mollyGrad.addColorStop(0, `rgba(234, 88, 12, ${0.44 * pulse})`);
        mollyGrad.addColorStop(0.7, `rgba(245, 158, 11, ${0.28 * pulse})`);
        mollyGrad.addColorStop(1, 'rgba(245, 158, 11, 0.06)');
        ctx.fillStyle = mollyGrad;
        ctx.beginPath();
        ctx.arc(mx, my, r, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = 'rgba(217, 119, 6, 0.85)';
        ctx.lineWidth = 1.8;
        ctx.setLineDash([5, 3]);
        ctx.beginPath();
        ctx.arc(mx, my, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // 6. Flash Pop Starbursts
      for (const fl of snap.flashes) {
        const fx = tx(fl.x);
        const fy = ty(fl.y);
        const outerR = 26 * scale * (1.28 - fl.alpha * 0.35);
        ctx.save();
        const flGrad = ctx.createRadialGradient(fx, fy, 1, fx, fy, outerR);
        flGrad.addColorStop(0, `rgba(255, 255, 255, ${fl.alpha * 0.95})`);
        flGrad.addColorStop(0.45, `rgba(250, 204, 21, ${fl.alpha * 0.65})`);
        flGrad.addColorStop(1, 'rgba(250, 204, 21, 0)');
        ctx.fillStyle = flGrad;
        ctx.beginPath();
        ctx.arc(fx, fy, outerR, 0, Math.PI * 2);
        ctx.fill();

        // 4-point tactical flash cross
        ctx.strokeStyle = `rgba(234, 179, 8, ${fl.alpha * 0.9})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(fx - outerR * 0.75, fy);
        ctx.lineTo(fx + outerR * 0.75, fy);
        ctx.moveTo(fx, fy - outerR * 0.75);
        ctx.lineTo(fx, fy + outerR * 0.75);
        ctx.stroke();
        ctx.restore();
      }

      // 7. Directional Vision Cones (soft radial falloff)
      for (const u of snap.units) {
        if (!u.alive) continue;
        const ux = tx(u.x);
        const uy = ty(u.y);
        const coneLen = 48 * scale;
        ctx.save();
        const coneGrad = ctx.createRadialGradient(ux, uy, 4, ux, uy, coneLen);
        if (u.teamSlot === 'home') {
          coneGrad.addColorStop(0, 'rgba(27, 95, 230, 0.24)');
          coneGrad.addColorStop(1, 'rgba(27, 95, 230, 0.02)');
        } else {
          coneGrad.addColorStop(0, 'rgba(224, 49, 49, 0.22)');
          coneGrad.addColorStop(1, 'rgba(224, 49, 49, 0.02)');
        }
        ctx.fillStyle = coneGrad;
        ctx.beginPath();
        ctx.moveTo(ux, uy);
        ctx.arc(ux, uy, coneLen, u.facingRad - 0.36, u.facingRad + 0.36);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // 8. Dual-Layer Gunfire Tracer Beams + Hit Spark
      for (const tr of snap.tracers) {
        const x1 = tx(tr.x1);
        const y1 = ty(tr.y1);
        const x2 = tx(tr.x2);
        const y2 = ty(tr.y2);
        ctx.save();
        ctx.lineCap = 'round';
        ctx.strokeStyle = tr.hit
          ? `rgba(230, 146, 12, ${tr.alpha})`
          : tr.side === frame.homeSide
            ? `rgba(27, 95, 230, ${tr.alpha * 0.85})`
            : `rgba(224, 49, 49, ${tr.alpha * 0.85})`;
        ctx.lineWidth = tr.hit ? 3.8 : 2.2;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        // Crisp hot white tracer core
        ctx.strokeStyle = `rgba(255, 255, 255, ${tr.alpha * 0.9})`;
        ctx.lineWidth = tr.hit ? 1.4 : 0.9;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        // Impact spark ring on hit
        if (tr.hit) {
          ctx.fillStyle = `rgba(250, 204, 21, ${tr.alpha})`;
          ctx.beginPath();
          ctx.arc(x2, y2, 3.6, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // 9. Spike (Dropped or Planted with Pulsing Radar Wave & Defuse Arc)
      if (snap.spike.status === 'dropped' || snap.spike.status === 'planted' || snap.spike.status === 'defused') {
        const sx = tx(snap.spike.x);
        const sy = ty(snap.spike.y);
        ctx.save();
        if (snap.spike.status === 'planted') {
          // Animated pulsing warning wave
          const pulsePhase = (tSec * 1.4) % 1;
          const waveR = 12 + pulsePhase * 22;
          ctx.strokeStyle = `rgba(224, 49, 49, ${(1 - pulsePhase) * 0.55})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(sx, sy, waveR, 0, Math.PI * 2);
          ctx.stroke();

          // Detonation progress arc
          ctx.strokeStyle = COLOR_RED;
          ctx.lineWidth = 3.2;
          ctx.beginPath();
          ctx.arc(sx, sy, 15, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * snap.spike.detonateProgress);
          ctx.stroke();
        }
        if (snap.spike.defuseProgress > 0) {
          ctx.strokeStyle = COLOR_GREEN;
          ctx.lineWidth = 3.6;
          ctx.beginPath();
          ctx.arc(sx, sy, 19.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * snap.spike.defuseProgress);
          ctx.stroke();
        }
        ctx.fillStyle = snap.spike.status === 'defused' ? COLOR_GREEN : COLOR_AMBER;
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(sx, sy - 9);
        ctx.lineTo(sx + 7.5, sy);
        ctx.lineTo(sx, sy + 9);
        ctx.lineTo(sx - 7.5, sy);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      // 10. Dead Unit Markers (subtle tactical X + circle)
      for (const u of snap.units) {
        if (u.alive) continue;
        const ux = tx(u.x);
        const uy = ty(u.y);
        ctx.save();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.7)';
        ctx.beginPath();
        ctx.arc(ux, uy, 6.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = u.teamSlot === 'home' ? 'rgba(27, 95, 230, 0.55)' : 'rgba(224, 49, 49, 0.55)';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(ux - 4.5, uy - 4.5);
        ctx.lineTo(ux + 4.5, uy + 4.5);
        ctx.moveTo(ux + 4.5, uy - 4.5);
        ctx.lineTo(ux - 4.5, uy + 4.5);
        ctx.stroke();
        ctx.restore();
      }

      // 11. Screen-space token separation for alive units
      const radius = Math.max(10, Math.min(13.5, 11 * Math.sqrt(cam.zoom)));
      const aliveDraw = snap.units
        .filter((u) => u.alive)
        .map((u) => ({ unit: u, sx: tx(u.x), sy: ty(u.y) }));

      const minSep = radius * 2.4;
      for (let iter = 0; iter < 3; iter++) {
        for (let i = 0; i < aliveDraw.length; i++) {
          for (let j = i + 1; j < aliveDraw.length; j++) {
            const a = aliveDraw[i]!;
            const b = aliveDraw[j]!;
            let dx = b.sx - a.sx;
            let dy = b.sy - a.sy;
            let dist = Math.hypot(dx, dy);
            if (dist < minSep) {
              if (dist < 0.01) {
                dx = 1;
                dy = 0;
                dist = 1;
              }
              const push = (minSep - dist) * 0.5;
              const nx = (dx / dist) * push;
              const ny = (dy / dist) * push;
              a.sx -= nx;
              a.sy -= ny;
              b.sx += nx;
              b.sy += ny;
            }
          }
        }
      }

      drawnUnitsRef.current = aliveDraw.map(({ unit, sx, sy }) => ({ id: unit.id, sx, sy, r: radius }));

      // 12. Alive Unit Tokens (with elevation shadow, focus halo, distinct badges & crisp nameplate)
      for (const { unit: u, sx: ux, sy: uy } of aliveDraw) {
        const isHome = u.teamSlot === 'home';
        const isFocused = focusedUnitIdRef.current === u.id;
        const fill = isHome ? COLOR_BLUE : COLOR_RED;

        ctx.save();

        // Focused player selection halo
        if (isFocused) {
          ctx.strokeStyle = '#0E1624';
          ctx.lineWidth = 2.5;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.arc(ux, uy, radius + 6.5, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // Diamond Star Moment Prismatic Halo
        if (u.starMomentName) {
          ctx.strokeStyle = COLOR_CYAN;
          ctx.lineWidth = 3.2;
          ctx.beginPath();
          ctx.arc(ux, uy, radius + 4.2, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Blinded flash ring
        if (u.blinded) {
          ctx.strokeStyle = COLOR_AMBER;
          ctx.lineWidth = 3;
          ctx.setLineDash([3, 2]);
          ctx.beginPath();
          ctx.arc(ux, uy, radius + 3.8, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // Subtle tactile ground shadow for crisp separation from map blueprint
        ctx.fillStyle = 'rgba(14, 22, 36, 0.22)';
        ctx.beginPath();
        ctx.arc(ux, uy + 2, radius + 0.5, 0, Math.PI * 2);
        ctx.fill();

        // Unit body circle
        ctx.fillStyle = fill;
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.arc(ux, uy, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Agent initial inside token
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `800 ${Math.round(radius * 0.96)}px -apple-system, 'PingFang SC', sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(u.agent.slice(0, 1), ux, uy + 0.5);

        // Separate corners for Spike (top-right) and IGL (top-left)
        if (u.hasSpike) {
          ctx.fillStyle = COLOR_AMBER;
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(ux + radius * 0.78, uy - radius * 0.78, 4.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
        if (u.igl) {
          ctx.fillStyle = COLOR_CYAN;
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(ux - radius * 0.78, uy - radius * 0.78, 4.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        // HP bar under token
        const barW = 26;
        const barH = 4;
        const bx = ux - barW / 2;
        const by = uy + radius + 3;
        const hpRatio = clamp(u.hp / Math.max(1, u.maxHp), 0, 1);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
        ctx.fillRect(bx - 1, by - 1, barW + 2, barH + 2);
        ctx.fillStyle = '#CBD5E1';
        ctx.fillRect(bx, by, barW, barH);
        ctx.fillStyle = hpRatio > 0.45 ? COLOR_GREEN : COLOR_RED;
        ctx.fillRect(bx, by, barW * hpRatio, barH);

        // Crisp player nameplate beneath HP bar
        const shortName = u.name.length > 7 ? `${u.name.slice(0, 6)}…` : u.name;
        ctx.font = `800 12px -apple-system, 'PingFang SC', sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.lineWidth = 3.2;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.96)';
        ctx.strokeText(shortName, ux, by + barH + 2);
        ctx.fillStyle = isFocused ? '#0E1624' : isHome ? '#1243A8' : '#991B1B';
        ctx.fillText(shortName, ux, by + barH + 2);

        ctx.restore();
      }

      // 13. Subtle Edge Coordinate Ruler Ticks (architectural tactical desk polish)
      ctx.save();
      ctx.fillStyle = 'rgba(71, 85, 105, 0.55)';
      ctx.font = "700 10px 'Rajdhani', sans-serif";
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      const cols = ['A', 'B', 'C', 'D', 'E'];
      for (let i = 0; i < cols.length; i++) {
        ctx.fillText(cols[i]!, ((i + 0.5) / cols.length) * w, h - 2);
      }
      ctx.restore();

      ctx.restore();
      return snap;
    },
    [frame, commentary]
  );

  // Observe container size with ResizeObserver
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const syncSize = (w: number, h: number) => {
      if (w > 0 && h > 0) {
        sizeRef.current = { w, h };
        renderCanvasAt(timeRef.current, 0);
      }
    };
    const rect = el.getBoundingClientRect();
    syncSize(rect.width, rect.height);

    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        syncSize(entry.contentRect.width, entry.contentRect.height);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [renderCanvasAt]);

  // Reset playback when round frame changes
  useEffect(() => {
    const startT = autoPlayOnLoad ? 0 : frame.ticks;
    const events = frame.events ?? [];
    timeRef.current = startT;
    nextSfxIdxRef.current = autoPlayOnLoad ? 0 : findEventIndexAfter(events, startT);
    playingRef.current = autoPlayOnLoad;
    completedNotifiedRef.current = !autoPlayOnLoad;
    cameraRef.current = { cx: 480, cy: 480, zoom: 1 };
    manualCamRef.current = { active: false, cx: 480, cy: 480, zoom: 1 };
    setManualZoomDisplay(1);
    setPlaying(autoPlayOnLoad);
    setDisplayTime(startT);
    const snap = renderCanvasAt(startT, 0);
    setCurrentSnap(snap);
    onSnapshotChangeRef.current?.(snap);
  }, [frame, autoPlayOnLoad, renderCanvasAt]);

  // Redraw immediately when externally focusedUnitId changes while paused
  useEffect(() => {
    settleUntilRef.current = performance.now() + 360;
    renderCanvasAt(timeRef.current, 0);
  }, [focusedUnitId, renderCanvasAt]);

  // Load tactical map SVG image once per map
  useEffect(() => {
    let cancelled = false;
    const img = new Image();
    img.src = assetUrl(mapMeta.visualAsset);
    img.onload = () => {
      if (cancelled) return;
      mapImgRef.current = img;
      renderCanvasAt(timeRef.current, 0);
    };
    return () => {
      cancelled = true;
    };
  }, [mapMeta.visualAsset, renderCanvasAt]);

  // 60fps requestAnimationFrame loop
  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();
    let lastUiSync = 0;

    const drawFrame = (now: number) => {
      const dtSec = Math.min(0.1, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      if (playingRef.current) {
        const nextT = Math.min(frame.ticks, timeRef.current + dtSec * speedRef.current);
        timeRef.current = nextT;

        const events = frame.events;
        if (events && events.length > 0) {
          let idx = nextSfxIdxRef.current;
          while (idx < events.length && events[idx]!.t <= nextT) {
            const ev = events[idx]!;
            if (ev.type === 'kill') sfx.playKill(Boolean(ev.headshot), speedRef.current);
            else if (ev.type === 'shot') sfx.playShot(speedRef.current);
            else if (ev.type === 'plant') sfx.playSpikePlant();
            else if (ev.type === 'defuse') sfx.playSpikeDefuse();
            else if (ev.type === 'star_moment') sfx.playStarMoment();
            else if (ev.type === 'round_end') sfx.playRoundEnd(frame.homeWon);
            idx++;
          }
          nextSfxIdxRef.current = idx;
        }

        if (nextT >= frame.ticks) {
          playingRef.current = false;
          setPlaying(false);
          if (!completedNotifiedRef.current) {
            completedNotifiedRef.current = true;
            onCompleteRef.current?.();
          }
        }
      }

      const snap = renderCanvasAt(timeRef.current, dtSec);

      if (now - lastUiSync > 65 || !playingRef.current) {
        lastUiSync = now;
        setDisplayTime(timeRef.current);
        setCurrentSnap(snap);
        onSnapshotChangeRef.current?.(snap);
      }

      const stillSettling = !playingRef.current && now < settleUntilRef.current;
      if (playingRef.current || stillSettling) {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    if (playing || performance.now() < settleUntilRef.current) {
      rafId = requestAnimationFrame(drawFrame);
    } else {
      renderCanvasAt(timeRef.current, 0);
    }
    return () => cancelAnimationFrame(rafId);
  }, [frame, playing, followCam, manualZoomDisplay, renderCanvasAt]);

  const applyManualZoom = (nextZoom: number, focusWorldX?: number, focusWorldY?: number) => {
    const clampedZoom = clamp(Math.round(nextZoom * 20) / 20, 1, 2.6);
    if (clampedZoom <= 1.02) {
      manualCamRef.current = { active: false, cx: 480, cy: 480, zoom: 1 };
      setManualZoomDisplay(1);
    } else {
      const cur = manualCamRef.current.active ? manualCamRef.current : cameraRef.current;
      manualCamRef.current = {
        active: true,
        cx: clamp(focusWorldX ?? cur.cx, 120, 840),
        cy: clamp(focusWorldY ?? cur.cy, 120, 840),
        zoom: clampedZoom,
      };
      setFollowCam(false);
      setManualZoomDisplay(clampedZoom);
    }
    settleUntilRef.current = performance.now() + 320;
    renderCanvasAt(timeRef.current, 0);
  };

  // Direct canvas touch & pointer gestures: pinch-zoom, pan when zoomed, double-tap zoom, tap unit to inspect
  const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x, y });

    const g = gestureRef.current;
    if (pointersRef.current.size === 1) {
      g.moved = false;
      g.startX = x;
      g.startY = y;
      const cur = manualCamRef.current.active ? manualCamRef.current : cameraRef.current;
      g.startCx = cur.cx;
      g.startCy = cur.cy;
    } else if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      g.moved = true;
      g.pinchStartDist = Math.max(10, Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y));
      g.pinchStartZoom = manualCamRef.current.active ? manualCamRef.current.zoom : cameraRef.current.zoom;
    }
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    pointersRef.current.set(e.pointerId, { x, y });
    const g = gestureRef.current;

    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y);
      const nextZoom = clamp((dist / g.pinchStartDist) * g.pinchStartZoom, 1, 2.6);
      applyManualZoom(nextZoom);
      return;
    }

    if (pointersRef.current.size === 1) {
      const dx = x - g.startX;
      const dy = y - g.startY;
      if (Math.hypot(dx, dy) > 8) g.moved = true;

      const curZoom = manualCamRef.current.active ? manualCamRef.current.zoom : cameraRef.current.zoom;
      if (g.moved && curZoom > 1.05) {
        const w = Math.max(240, sizeRef.current.w);
        const h = Math.max(240, sizeRef.current.h);
        const scale = (Math.min(w, h) / 880) * curZoom;
        manualCamRef.current = {
          active: true,
          cx: clamp(g.startCx - dx / scale, 120, 840),
          cy: clamp(g.startCy - dy / scale, 120, 840),
          zoom: curZoom,
        };
        cameraRef.current.cx = manualCamRef.current.cx;
        cameraRef.current.cy = manualCamRef.current.cy;
        renderCanvasAt(timeRef.current, 0);
      }
    }
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    pointersRef.current.delete(e.pointerId);

    const g = gestureRef.current;
    if (!g.moved && pointersRef.current.size === 0) {
      const now = performance.now();
      const isDoubleTap = now - g.lastTapAt < 300 && Math.hypot(x - g.lastTapX, y - g.lastTapY) < 28;
      if (isDoubleTap) {
        g.lastTapAt = 0;
        const curZoom = manualCamRef.current.active ? manualCamRef.current.zoom : cameraRef.current.zoom;
        if (curZoom > 1.15) {
          applyManualZoom(1);
        } else {
          const w = Math.max(240, sizeRef.current.w);
          const h = Math.max(240, sizeRef.current.h);
          const scale = (Math.min(w, h) / 880) * cameraRef.current.zoom;
          const worldX = cameraRef.current.cx + (x - w / 2) / scale;
          const worldY = cameraRef.current.cy + (y - h / 2) / scale;
          applyManualZoom(1.85, worldX, worldY);
        }
        return;
      }
      g.lastTapAt = now;
      g.lastTapX = x;
      g.lastTapY = y;

      // Hit-test alive player tokens (generous 24px touch radius)
      let hitUnitId: string | null = null;
      let bestDist = 26;
      for (const du of drawnUnitsRef.current) {
        const d = Math.hypot(x - du.sx, y - du.sy);
        if (d < bestDist) {
          bestDist = d;
          hitUnitId = du.id;
        }
      }
      onSelectUnitRef.current?.(hitUnitId === focusedUnitIdRef.current ? null : hitUnitId);
    }
  };

  const togglePlay = () => {
    if (!playingRef.current && timeRef.current >= frame.ticks) {
      timeRef.current = 0;
      nextSfxIdxRef.current = 0;
    }
    playingRef.current = !playingRef.current;
    setPlaying(playingRef.current);
  };

  const toggleFollowCam = () => {
    manualCamRef.current = { active: false, cx: 480, cy: 480, zoom: 1 };
    setManualZoomDisplay(1);
    settleUntilRef.current = performance.now() + 480;
    setFollowCam((v) => !v);
  };

  const seekTo = (sec: number) => {
    const clamped = clamp(sec, 0, frame.ticks);
    timeRef.current = clamped;
    nextSfxIdxRef.current = findEventIndexAfter(frame.events ?? [], clamped);
    setDisplayTime(clamped);
    const snap = renderCanvasAt(clamped, 0);
    setCurrentSnap(snap);
    onSnapshotChangeRef.current?.(snap);
  };

  const homeAlive = currentSnap.units.filter((u) => u.teamSlot === 'home' && u.alive).length;
  const awayAlive = currentSnap.units.filter((u) => u.teamSlot === 'away' && u.alive).length;
  const inspectedUnit: ReplayUnitState | null = focusedUnitId
    ? currentSnap.units.find((u) => u.id === focusedUnitId) ?? null
    : null;

  return (
    <div className="stack" style={{ gap: 8 }}>
      {/* Constant-Height Daylight Tactical Arena Stage */}
      <div ref={stageRef} className="arena-stage-fixed">
        <canvas
          ref={canvasRef}
          className="tactical-canvas"
          aria-label={`${mapMeta.name} 2D 战术回放（支持双指缩放、双击放大与点击选手查看）`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        />

        {/* Top-Left Spike / Objective Pill */}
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
            style={{ background: '#ffffff' }}
          >
            {currentSnap.spike.status === 'planted'
              ? `爆能器已安放 ${currentSnap.spike.site}点`
              : currentSnap.spike.status === 'defused'
                ? '爆能器已拆除'
                : currentSnap.spike.status === 'dropped'
                  ? '爆能器掉落'
                  : '爆能器未安放'}
          </span>
        </div>

        {/* Top-Center Live Man-Advantage Counter */}
        <div className="canvas-alive-pill" aria-label={`当前存活人数 我方 ${homeAlive} 对手 ${awayAlive}`}>
          <span style={{ color: 'var(--blue)' }}>{homeAlive}</span>
          <span style={{ color: 'var(--ink-muted)', fontSize: 12 }}>v</span>
          <span style={{ color: 'var(--red)' }}>{awayAlive}</span>
        </div>

        {/* Top-Right Auto-Expiring Kill Feed */}
        {currentSnap.killFeed.length > 0 && (
          <div className="kill-feed-overlay" aria-label="击杀播报">
            {currentSnap.killFeed.map((k, idx) => (
              <div
                key={`${k.t}-${k.victim}-${idx}`}
                className={`kill-feed-pill ${k.side === frame.homeSide ? 'home-kill' : 'away-kill'}`}
              >
                {k.opening && <span className="hud-mini-tag amber">首杀</span>}
                <strong>{k.killer}</strong>
                <span style={{ color: k.headshot ? 'var(--amber-lip)' : 'var(--ink-muted)' }}>
                  {k.headshot ? '⌖' : '→'}
                </span>
                <span>{k.victim}</span>
              </div>
            ))}
          </div>
        )}

        {/* Bottom-Left Tapped Unit Mini-Inspector (strict single-line, never wraps mid-word) */}
        {inspectedUnit && (
          <div className={`canvas-unit-inspector ${inspectedUnit.teamSlot === 'away' ? 'away' : ''}`}>
            <span
              className="canvas-unit-inspector-name"
              style={{ color: inspectedUnit.teamSlot === 'home' ? 'var(--blue)' : 'var(--red)' }}
            >
              {inspectedUnit.name}
            </span>
            <span style={{ color: 'var(--ink-secondary)' }}>{inspectedUnit.agent}</span>
            <span className="num">
              {inspectedUnit.alive ? `HP ${Math.ceil(inspectedUnit.hp)}` : '阵亡'}
            </span>
            <span className="canvas-unit-inspector-gun">{GUN_SHORT[inspectedUnit.gun] ?? '手枪'}</span>
            {inspectedUnit.kills > 0 && (
              <span className="num" style={{ color: 'var(--amber-lip)' }}>
                {inspectedUnit.kills}杀
              </span>
            )}
            <button
              type="button"
              aria-label="取消聚焦选手"
              style={{ border: 0, background: 'transparent', padding: '0 2px', color: 'var(--ink-muted)', fontWeight: 900 }}
              onClick={() => onSelectUnit?.(null)}
            >
              ×
            </button>
          </div>
        )}

        {/* Bottom-Right Direct Zoom Controls (Desktop + Mobile One-Tap) */}
        <div className="canvas-zoom-controls">
          {manualZoomDisplay > 1.05 && (
            <button
              type="button"
              className="canvas-zoom-btn"
              aria-label="重置缩放"
              onClick={() => applyManualZoom(1)}
            >
              {manualZoomDisplay.toFixed(1)}×
            </button>
          )}
          <button
            type="button"
            className="canvas-zoom-btn"
            aria-label="放大战术地图"
            onClick={() => applyManualZoom((manualCamRef.current.active ? manualCamRef.current.zoom : cameraRef.current.zoom) + 0.4)}
          >
            +
          </button>
          <button
            type="button"
            className="canvas-zoom-btn"
            aria-label="缩小战术地图"
            onClick={() => applyManualZoom((manualCamRef.current.active ? manualCamRef.current.zoom : cameraRef.current.zoom) - 0.4)}
          >
            −
          </button>
        </div>
      </div>

      {/* Compact Live Caption + Playback Controls + Marker Timeline */}
      <div className="card-subtle stack" style={{ gap: 6, padding: '8px 10px', background: '#FFFFFF' }}>
        <div className="row-between" style={{ gap: 6, flexWrap: 'nowrap' }}>
          <span
            style={{
              fontSize: 12,
              fontWeight: 800,
              color: 'var(--ink)',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              flex: 1,
              minWidth: 0,
            }}
          >
            {currentSnap.caption}
          </span>
          <span className="num" style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink-muted)', flexShrink: 0 }}>
            {displayTime.toFixed(1)}s / {frame.ticks.toFixed(1)}s
          </span>
        </div>

        <div className="canvas-playback-row">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            style={{ minHeight: 32, padding: '0 10px', flexShrink: 0 }}
            onClick={togglePlay}
          >
            {playing ? '⏸ 暂停' : displayTime >= frame.ticks ? '↻ 重播' : '▶ 播放'}
          </button>

          <div className="canvas-speed-seg" role="group" aria-label="回放倍速">
            {SPEEDS.map((sp) => (
              <button
                key={sp}
                type="button"
                aria-pressed={speed === sp}
                onClick={() => setSpeed(sp)}
              >
                {sp}×
              </button>
            ))}
          </div>

          <button
            type="button"
            className={`btn btn-sm ${followCam ? 'btn-primary' : ''}`}
            style={{ minHeight: 32, padding: '0 9px', flexShrink: 0 }}
            onClick={toggleFollowCam}
          >
            {followCam ? '跟随' : '全图'}
          </button>
        </div>

        {/* Event-Marker Timeline Scrubber */}
        <div className="timeline-wrap">
          <div className="timeline-markers">
            {markers.map((m, idx) => (
              <button
                key={`${m.t}-${idx}`}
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
            max={Math.max(1, frame.ticks)}
            step={0.1}
            value={displayTime}
            aria-label="回合时间轴"
            onChange={(e) => seekTo(Number(e.target.value))}
          />
        </div>
      </div>
    </div>
  );
}
