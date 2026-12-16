import { HttpError } from './auth.ts';
import type { DbIdempotencyRecord, ServerDatabase } from './db.ts';

/**
 * Per-user sliding-window rate limiter to protect compute endpoints and HTTP throughput.
 */
export class RateLimiter {
  private readonly buckets = new Map<string, number[]>();

  check(key: string, maxRequests: number, windowMs: number): void {
    const now = Date.now();
    const cutoff = now - windowMs;
    const list = this.buckets.get(key) ?? [];
    let start = 0;
    while (start < list.length && list[start]! < cutoff) start++;
    const fresh = start > 0 ? list.slice(start) : list;

    if (fresh.length >= maxRequests) {
      throw new HttpError(429, 'RATE_LIMITED', '请求过于频繁，请稍候再试');
    }
    fresh.push(now);
    this.buckets.set(key, fresh);
  }
}

/**
 * Persistent Idempotency Store backed by SQLite `idempotency_keys`.
 * Prevents duplicate pack openings, double-spent prep points, or duplicate round advances
 * on mobile double-taps or flaky-network retries!
 */
export class IdempotencyStore {
  private readonly db: ServerDatabase;

  constructor(db: ServerDatabase) {
    this.db = db;
  }

  lookup(userId: string, idemKey: string, method: string, path: string): { statusCode: number; body: unknown } | null {
    const row = this.db.sqlite
      .prepare('SELECT * FROM idempotency_keys WHERE user_id = ? AND idem_key = ? AND method = ? AND path = ?')
      .get(userId, idemKey, method, path) as unknown as DbIdempotencyRecord | undefined;
    if (!row) return null;
    return {
      statusCode: row.status_code,
      body: JSON.parse(row.response_json),
    };
  }

  save(userId: string, idemKey: string, method: string, path: string, statusCode: number, body: unknown): void {
    const now = new Date().toISOString();
    this.db.sqlite
      .prepare(
        `INSERT OR IGNORE INTO idempotency_keys (user_id, idem_key, method, path, status_code, response_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(userId, idemKey, method, path, statusCode, JSON.stringify(body), now);
  }
}
