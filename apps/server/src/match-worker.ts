import { parentPort } from 'node:worker_threads';
import {
  createSpatialMatchSession,
  type SpatialMatchConfig,
  type SpatialMatchSession,
  type TimeoutAdjustmentInput,
} from '@val-manager/engine';
import type { RoundFrame } from '@val-manager/shared';

export interface MapAdjustmentEntry {
  afterRound: number;
  kind: 'timeout' | 'halftime';
  adjustment: TimeoutAdjustmentInput;
}

export interface SpatialWorkerTask {
  jobId: string;
  mode: 'step' | 'simulate_rest';
  sessionKey: string;
  config: SpatialMatchConfig;
  expectedPriorRounds: number;
  adjustments: MapAdjustmentEntry[];
}

export interface SpatialWorkerResult {
  jobId: string;
  ok: boolean;
  error?: string;
  newRounds?: RoundFrame[];
  scoreHome?: number;
  scoreAway?: number;
  matchOver?: boolean;
  homeTimeoutsLeft?: number;
  awayTimeoutsLeft?: number;
  homeOtTimeoutUsed?: boolean;
  timeoutBurstRoundsLeft?: number;
  elapsedMs?: number;
}

interface CachedEntry {
  session: SpatialMatchSession;
  appliedAdjustmentsCount: number;
}

const sessionCache = new Map<string, CachedEntry>();
const MAX_CACHED_SESSIONS = 64;

function getOrRebuildSession(task: SpatialWorkerTask): SpatialMatchSession {
  const cached = sessionCache.get(task.sessionKey);
  if (
    cached &&
    cached.session.rounds.length === task.expectedPriorRounds &&
    cached.appliedAdjustmentsCount <= task.adjustments.length
  ) {
    // Apply any newly added timeout/halftime adjustment right before stepping
    for (let i = cached.appliedAdjustmentsCount; i < task.adjustments.length; i++) {
      const entry = task.adjustments[i]!;
      if (entry.afterRound === cached.session.rounds.length) {
        if (entry.kind === 'timeout') cached.session.applyHomeTimeout(entry.adjustment);
        else cached.session.applyHalftimeAdjustment(entry.adjustment);
        cached.appliedAdjustmentsCount = i + 1;
      }
    }
    return cached.session;
  }

  // Deterministic rebuild from adjustment journal (crash-proof & worker-agnostic!)
  const session = createSpatialMatchSession(task.config);
  let adjIdx = 0;
  const applyAtRound = (roundCount: number) => {
    while (adjIdx < task.adjustments.length && task.adjustments[adjIdx]!.afterRound === roundCount) {
      const entry = task.adjustments[adjIdx]!;
      if (entry.kind === 'timeout') session.applyHomeTimeout(entry.adjustment);
      else session.applyHalftimeAdjustment(entry.adjustment);
      adjIdx++;
    }
  };

  applyAtRound(0);
  for (let r = 0; r < task.expectedPriorRounds; r++) {
    session.stepRound();
    applyAtRound(session.rounds.length);
  }

  if (sessionCache.size >= MAX_CACHED_SESSIONS) {
    const oldestKey = sessionCache.keys().next().value;
    if (oldestKey) sessionCache.delete(oldestKey);
  }
  sessionCache.set(task.sessionKey, { session, appliedAdjustmentsCount: adjIdx });
  return session;
}

if (parentPort) {
  parentPort.on('message', (task: SpatialWorkerTask) => {
    const t0 = performance.now();
    try {
      const session = getOrRebuildSession(task);
      const newRounds: RoundFrame[] = [];

      if (task.mode === 'step') {
        if (!session.matchOver) {
          newRounds.push(session.stepRound());
        }
      } else {
        while (!session.matchOver) {
          newRounds.push(session.stepRound());
        }
      }

      if (session.matchOver) {
        sessionCache.delete(task.sessionKey);
      }

      const res: SpatialWorkerResult = {
        jobId: task.jobId,
        ok: true,
        newRounds,
        scoreHome: session.scoreHome,
        scoreAway: session.scoreAway,
        matchOver: session.matchOver,
        homeTimeoutsLeft: session.homeTimeoutsLeft,
        awayTimeoutsLeft: session.awayTimeoutsLeft,
        homeOtTimeoutUsed: session.homeOtTimeoutUsed,
        timeoutBurstRoundsLeft: session.timeoutBurstRoundsLeft,
        elapsedMs: Math.round((performance.now() - t0) * 100) / 100,
      };
      parentPort!.postMessage(res);
    } catch (err) {
      const res: SpatialWorkerResult = {
        jobId: task.jobId,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
      parentPort!.postMessage(res);
    }
  });
}
