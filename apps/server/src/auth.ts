import crypto from 'node:crypto';
import { createInitialCareer } from '@val-manager/game-core';
import type { DbUser, ServerDatabase } from './db.ts';

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface AuthTokenPayload {
  sub: string;
  isGuest: boolean;
  iat: number;
  exp: number;
}

export interface AuthUserView {
  id: string;
  username: string | null;
  isGuest: boolean;
  createdAt: string;
}

const TOKEN_TTL_SEC = 60 * 60 * 24 * 30; // 30 days

function base64UrlEncode(buf: Buffer | string): string {
  return Buffer.from(buf).toString('base64url');
}

function base64UrlDecode(text: string): string {
  return Buffer.from(text, 'base64url').toString('utf8');
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  const derived = crypto.scryptSync(password, salt!, 64);
  const expected = Buffer.from(hashHex!, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export class AuthService {
  private readonly db: ServerDatabase;
  private readonly secret: string;

  constructor(db: ServerDatabase, secret = process.env.AUTH_SECRET || 'val-manager-dev-secret-change-me') {
    this.db = db;
    this.secret = secret;
  }

  signToken(user: DbUser): string {
    const now = Math.floor(Date.now() / 1000);
    const payload: AuthTokenPayload = {
      sub: user.id,
      isGuest: user.is_guest === 1,
      iat: now,
      exp: now + TOKEN_TTL_SEC,
    };
    const encoded = base64UrlEncode(JSON.stringify(payload));
    const sig = crypto.createHmac('sha256', this.secret).update(encoded).digest('base64url');
    return `${encoded}.${sig}`;
  }

  verifyToken(token: string): AuthTokenPayload {
    const parts = token.split('.');
    if (parts.length !== 2) throw new HttpError(401, 'INVALID_TOKEN', '登录凭证格式无效');
    const [encoded, sig] = parts;
    const expectedSig = crypto.createHmac('sha256', this.secret).update(encoded!).digest('base64url');
    const a = Buffer.from(sig!);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new HttpError(401, 'INVALID_TOKEN', '登录凭证签名无效');
    }
    const payload = JSON.parse(base64UrlDecode(encoded!)) as AuthTokenPayload;
    if (payload.exp < Math.floor(Date.now() / 1000)) {
      throw new HttpError(401, 'TOKEN_EXPIRED', '登录凭证已过期，请重新登录');
    }
    return payload;
  }

  private initCareerRow(userId: string, now: string): void {
    const career = createInitialCareer();
    this.db.sqlite
      .prepare(
        `INSERT INTO careers (user_id, coach_json, map_coach_json, familiarity_json, unlocked_cards_json, honor_records_json, season_history_json, ledger_json, revision, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
      )
      .run(
        userId,
        JSON.stringify(career.coach),
        JSON.stringify(career.mapCoach),
        JSON.stringify(career.familiarity),
        JSON.stringify(career.unlockedCardIds),
        JSON.stringify(career.honorRecords),
        JSON.stringify(career.seasonHistory),
        JSON.stringify(career.ledger),
        now
      );
  }

  private toView(u: DbUser): AuthUserView {
    return {
      id: u.id,
      username: u.username,
      isGuest: u.is_guest === 1,
      createdAt: u.created_at,
    };
  }

  private validateCredentials(username: string, password: string): string {
    const normalized = String(username ?? '').trim();
    if (normalized.length < 3 || normalized.length > 32 || !/^[a-zA-Z0-9_\-.@\u4e00-\u9fa5]+$/.test(normalized)) {
      throw new HttpError(400, 'INVALID_USERNAME', '用户名需为 3–32 位字母、数字、中文或邮箱字符');
    }
    if (typeof password !== 'string' || password.length < 6 || password.length > 100) {
      throw new HttpError(400, 'INVALID_PASSWORD', '密码长度需在 6–100 位之间');
    }
    return normalized;
  }

  createGuest(): { token: string; user: AuthUserView } {
    const now = new Date().toISOString();
    const id = `usr_${crypto.randomUUID()}`;
    const user = this.db.transaction(() => {
      this.db.sqlite
        .prepare('INSERT INTO users (id, username, password_hash, is_guest, created_at, updated_at) VALUES (?, NULL, NULL, 1, ?, ?)')
        .run(id, now, now);
      this.initCareerRow(id, now);
      return this.db.sqlite.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as DbUser;
    });
    return { token: this.signToken(user), user: this.toView(user) };
  }

  register(username: string, password: string): { token: string; user: AuthUserView } {
    const cleanName = this.validateCredentials(username, password);
    const existing = this.db.sqlite.prepare('SELECT id FROM users WHERE lower(username) = lower(?)').get(cleanName);
    if (existing) throw new HttpError(409, 'USERNAME_TAKEN', '该用户名已被注册');

    const now = new Date().toISOString();
    const id = `usr_${crypto.randomUUID()}`;
    const pwdHash = hashPassword(password);

    const user = this.db.transaction(() => {
      this.db.sqlite
        .prepare('INSERT INTO users (id, username, password_hash, is_guest, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)')
        .run(id, cleanName, pwdHash, now, now);
      this.initCareerRow(id, now);
      return this.db.sqlite.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as DbUser;
    });
    return { token: this.signToken(user), user: this.toView(user) };
  }

  /** Losslessly binds a guest account to permanent credentials, keeping 100% of career/seasons/matches! */
  bindGuestAccount(userId: string, username: string, password: string): { token: string; user: AuthUserView } {
    const cleanName = this.validateCredentials(username, password);
    const current = this.db.sqlite.prepare('SELECT * FROM users WHERE id = ?').get(userId) as unknown as DbUser | undefined;
    if (!current) throw new HttpError(404, 'USER_NOT_FOUND', '用户不存在');
    if (current.is_guest !== 1) throw new HttpError(409, 'ALREADY_BOUND', '当前账号已是正式账号，无需重复绑定');

    const taken = this.db.sqlite.prepare('SELECT id FROM users WHERE lower(username) = lower(?)').get(cleanName);
    if (taken) throw new HttpError(409, 'USERNAME_TAKEN', '该用户名已被占用');

    const now = new Date().toISOString();
    const pwdHash = hashPassword(password);
    this.db.sqlite
      .prepare('UPDATE users SET username = ?, password_hash = ?, is_guest = 0, updated_at = ? WHERE id = ?')
      .run(cleanName, pwdHash, now, userId);

    const updated = this.db.sqlite.prepare('SELECT * FROM users WHERE id = ?').get(userId) as unknown as DbUser;
    return { token: this.signToken(updated), user: this.toView(updated) };
  }

  login(username: string, password: string): { token: string; user: AuthUserView } {
    const cleanName = String(username ?? '').trim();
    const user = this.db.sqlite
      .prepare('SELECT * FROM users WHERE lower(username) = lower(?)')
      .get(cleanName) as unknown as DbUser | undefined;
    if (!user || !user.password_hash || !verifyPassword(password, user.password_hash)) {
      throw new HttpError(401, 'BAD_CREDENTIALS', '用户名或密码错误');
    }
    return { token: this.signToken(user), user: this.toView(user) };
  }

  getUserById(userId: string): AuthUserView {
    const user = this.db.sqlite.prepare('SELECT * FROM users WHERE id = ?').get(userId) as unknown as DbUser | undefined;
    if (!user) throw new HttpError(401, 'USER_NOT_FOUND', '用户会话失效');
    return this.toView(user);
  }
}
