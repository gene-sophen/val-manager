import crypto from 'node:crypto';
import { HttpError } from './auth.ts';
import { isSqliteConstraintError, type DbIdempotencyRecord, type ServerDatabase } from './db.ts';

interface RateBucket {
  timestamps: number[];
  windowMs: number;
  expiresAt: number;
}

export interface RateLimiterOptions {
  maxEntries?: number;
  sweepIntervalMs?: number;
}

/**
 * Per-user / per-IP sliding-window rate limiter with bounded LRU memory and periodic TTL sweep.
 */
export class RateLimiter {
  private readonly buckets = new Map<string, RateBucket>();
  private readonly maxEntries: number;
  private readonly sweepIntervalMs: number;
  private lastSweepAt = Date.now();
  private readonly sweepTimer: ReturnType<typeof setInterval>;

  constructor(options: RateLimiterOptions = {}) {
    this.maxEntries = Number.isInteger(options.maxEntries) && options.maxEntries! >= 1 ? options.maxEntries! : 10_000;
    this.sweepIntervalMs =
      Number.isFinite(options.sweepIntervalMs) && options.sweepIntervalMs! >= 1000 ? options.sweepIntervalMs! : 60_000;
    this.sweepTimer = setInterval(() => this.sweep(), this.sweepIntervalMs);
    this.sweepTimer.unref?.();
  }

  sweep(now = Date.now()): void {
    this.lastSweepAt = now;
    for (const [k, bucket] of this.buckets) {
      if (bucket.expiresAt <= now) {
        this.buckets.delete(k);
      }
    }
  }

  check(key: string, maxRequests: number, windowMs: number): void {
    const now = Date.now();
    if (now - this.lastSweepAt >= this.sweepIntervalMs) {
      this.sweep(now);
    }

    const cutoff = now - windowMs;
    const existing = this.buckets.get(key);
    const list = existing ? existing.timestamps : [];
    let start = 0;
    while (start < list.length && list[start]! < cutoff) start++;
    const fresh = start > 0 ? list.slice(start) : list;

    if (fresh.length >= maxRequests) {
      // Refresh LRU position even when rejecting
      if (existing) {
        this.buckets.delete(key);
        this.buckets.set(key, { timestamps: fresh, windowMs, expiresAt: now + windowMs });
      }
      throw new HttpError(429, 'RATE_LIMITED', '请求过于频繁，请稍候再试');
    }

    fresh.push(now);

    if (existing) {
      // Move to most-recently-used position
      this.buckets.delete(key);
    } else if (this.buckets.size >= this.maxEntries) {
      this.sweep(now);
      while (this.buckets.size >= this.maxEntries) {
        const oldestKey = this.buckets.keys().next().value;
        if (oldestKey === undefined) break;
        this.buckets.delete(oldestKey);
      }
    }

    this.buckets.set(key, {
      timestamps: fresh,
      windowMs,
      expiresAt: now + windowMs,
    });
  }

  size(): number {
    return this.buckets.size;
  }

  dispose(): void {
    clearInterval(this.sweepTimer);
    this.buckets.clear();
  }
}

export const MAX_IDEMPOTENCY_KEY_LENGTH = 128;
const IDEMPOTENCY_TTL_MS = 48 * 60 * 60 * 1000; // 48h
const IDEMPOTENCY_PRUNE_INTERVAL_MS = 5 * 60 * 1000; // 5m

export type IdempotencyReserveResult =
  | { kind: 'reserved' }
  | { kind: 'replay'; statusCode: number; body: unknown };

export function computeRequestHash(rawBody: Buffer | string): string {
  return crypto.createHash('sha256').update(rawBody).digest('hex');
}

export function validateIdempotencyKey(rawHeader: string | string[] | undefined): string | null {
  if (rawHeader === undefined) return null;
  if (Array.isArray(rawHeader)) {
    throw new HttpError(400, 'INVALID_IDEMPOTENCY_KEY', 'Idempotency-Key 不能重复提供');
  }
  const trimmed = rawHeader.trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    throw new HttpError(400, 'INVALID_IDEMPOTENCY_KEY', `Idempotency-Key 长度不能超过 ${MAX_IDEMPOTENCY_KEY_LENGTH} 个字符`);
  }
  if (/[\r\n\0]/.test(trimmed)) {
    throw new HttpError(400, 'INVALID_IDEMPOTENCY_KEY', 'Idempotency-Key 包含非法字符');
  }
  return trimmed;
}

/**
 * Persistent Idempotency Store backed by SQLite `idempotency_keys`.
 * Supports atomic in-flight reservation, SHA-256 request body verification,
 * automatic cleanup on failure, and 48h TTL pruning.
 */
export class IdempotencyStore {
  private readonly db: ServerDatabase;
  private lastPrunedAt = 0;

  constructor(db: ServerDatabase) {
    this.db = db;
  }

  pruneExpired(nowMs = Date.now(), force = false): void {
    if (!force && nowMs - this.lastPrunedAt < IDEMPOTENCY_PRUNE_INTERVAL_MS) return;
    this.lastPrunedAt = nowMs;
    const cutoffIso = new Date(nowMs - IDEMPOTENCY_TTL_MS).toISOString();
    this.db.sqlite.prepare('DELETE FROM idempotency_keys WHERE created_at < ?').run(cutoffIso);
  }

  reserve(
    userId: string,
    idemKey: string,
    method: string,
    path: string,
    requestHash: string
  ): IdempotencyReserveResult {
    this.pruneExpired();
    const now = new Date().toISOString();

    try {
      return this.db.transaction<IdempotencyReserveResult>(() => {
        const row = this.db.sqlite
          .prepare('SELECT * FROM idempotency_keys WHERE user_id = ? AND idem_key = ? AND method = ? AND path = ?')
          .get(userId, idemKey, method, path) as unknown as DbIdempotencyRecord | undefined;

        if (row) {
          if (row.request_hash && row.request_hash !== requestHash) {
            throw new HttpError(409, 'IDEMPOTENCY_CONFLICT', '相同的 Idempotency-Key 不能用于不同请求体');
          }
          if (row.status === 'in_progress') {
            throw new HttpError(409, 'IDEMPOTENCY_IN_PROGRESS', '相同请求正在处理中，请稍候重试');
          }
          return {
            kind: 'replay',
            statusCode: row.status_code,
            body: JSON.parse(row.response_json),
          };
        }

        this.db.sqlite
          .prepare(
            `INSERT INTO idempotency_keys (user_id, idem_key, method, path, status_code, response_json, request_hash, status, created_at)
             VALUES (?, ?, ?, ?, 0, '', ?, 'in_progress', ?)`
          )
          .run(userId, idemKey, method, path, requestHash, now);

        return { kind: 'reserved' };
      });
    } catch (err) {
      if (isSqliteConstraintError(err)) {
        throw new HttpError(409, 'IDEMPOTENCY_IN_PROGRESS', '相同请求正在处理中，请稍候重试');
      }
      throw err;
    }
  }

  complete(
    userId: string,
    idemKey: string,
    method: string,
    path: string,
    statusCode: number,
    body: unknown
  ): void {
    this.db.sqlite
      .prepare(
        `UPDATE idempotency_keys
         SET status_code = ?, response_json = ?, status = 'done'
         WHERE user_id = ? AND idem_key = ? AND method = ? AND path = ?`
      )
      .run(statusCode, JSON.stringify(body), userId, idemKey, method, path);
  }

  release(userId: string, idemKey: string, method: string, path: string): void {
    this.db.sqlite
      .prepare(
        `DELETE FROM idempotency_keys
         WHERE user_id = ? AND idem_key = ? AND method = ? AND path = ? AND status = 'in_progress'`
      )
      .run(userId, idemKey, method, path);
  }
}
