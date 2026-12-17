import crypto from 'node:crypto';
import { createInitialCareer } from '@val-manager/game-core';
import { isSqliteConstraintError, type DbUser, type ServerDatabase } from './db.ts';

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
  ver: number;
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
const DEV_DEFAULT_SECRET = 'val-manager-dev-secret-change-me';
const INSECURE_PLACEHOLDER_SECRETS = new Set([
  DEV_DEFAULT_SECRET,
  'change-this-in-production-env',
]);

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const DUMMY_PASSWORD_HASH = `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$00000000000000000000000000000000$${'00'.repeat(SCRYPT_KEYLEN)}`;

export function assertValidProductionAuthSecret(secret: string | undefined, nodeEnv = process.env.NODE_ENV): void {
  if (nodeEnv !== 'production') return;
  if (!secret || secret.length < 32 || INSECURE_PLACEHOLDER_SECRETS.has(secret)) {
    throw new Error(
      'AUTH_SECRET must be set to a strong secret (>= 32 chars and not a placeholder) when NODE_ENV=production'
    );
  }
}

function scryptAsync(
  password: string,
  salt: string,
  keylen: number,
  options: { N: number; r: number; p: number }
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, options, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

function base64UrlEncode(buf: Buffer | string): string {
  return Buffer.from(buf).toString('base64url');
}

function base64UrlDecode(text: string): string {
  return Buffer.from(text, 'base64url').toString('utf8');
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await scryptAsync(password, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt}$${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (typeof stored !== 'string' || !stored) return false;

  // Modern format: scrypt$N$r$p$salt$hashHex
  if (stored.startsWith('scrypt$')) {
    const parts = stored.split('$');
    if (parts.length !== 6) return false;
    const N = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    const salt = parts[4];
    const hashHex = parts[5];
    if (
      !Number.isInteger(N) || N < 1024 || N > 262144 || (N & (N - 1)) !== 0 ||
      !Number.isInteger(r) || r < 1 || r > 32 ||
      !Number.isInteger(p) || p < 1 || p > 16 ||
      !salt || !hashHex || hashHex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hashHex)
    ) {
      return false;
    }
    const expected = Buffer.from(hashHex, 'hex');
    if (expected.length === 0) return false;
    const derived = await scryptAsync(password, salt, expected.length, { N, r, p });
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }

  // Legacy format: scrypt:salt:hashHex
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  if (!salt || !hashHex || hashHex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hashHex)) return false;
  const expected = Buffer.from(hashHex, 'hex');
  if (expected.length === 0) return false;
  const derived = await scryptAsync(password, salt, expected.length, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export class AuthService {
  private readonly db: ServerDatabase;
  private readonly secret: string;

  constructor(db: ServerDatabase, secret?: string) {
    const resolvedSecret = secret ?? process.env.AUTH_SECRET ?? DEV_DEFAULT_SECRET;
    assertValidProductionAuthSecret(resolvedSecret);
    this.db = db;
    this.secret = resolvedSecret;
  }

  signToken(user: DbUser): string {
    const now = Math.floor(Date.now() / 1000);
    const payload: AuthTokenPayload = {
      sub: user.id,
      isGuest: user.is_guest === 1,
      ver: Number.isInteger(user.token_version) ? user.token_version : 1,
      iat: now,
      exp: now + TOKEN_TTL_SEC,
    };
    const encoded = base64UrlEncode(JSON.stringify(payload));
    const sig = crypto.createHmac('sha256', this.secret).update(encoded).digest('base64url');
    return `${encoded}.${sig}`;
  }

  verifyToken(token: string): AuthTokenPayload {
    const parts = token.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      throw new HttpError(401, 'INVALID_TOKEN', '登录凭证格式无效');
    }
    const [encoded, sig] = parts;
    const expectedSig = crypto.createHmac('sha256', this.secret).update(encoded!).digest('base64url');
    const a = Buffer.from(sig!);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new HttpError(401, 'INVALID_TOKEN', '登录凭证签名无效');
    }

    let raw: unknown;
    try {
      raw = JSON.parse(base64UrlDecode(encoded!));
    } catch {
      throw new HttpError(401, 'INVALID_TOKEN', '登录凭证载荷无效');
    }

    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new HttpError(401, 'INVALID_TOKEN', '登录凭证载荷格式错误');
    }

    const payload = raw as Partial<AuthTokenPayload>;
    if (typeof payload.sub !== 'string' || !payload.sub || !Number.isFinite(payload.exp)) {
      throw new HttpError(401, 'INVALID_TOKEN', '登录凭证字段缺失');
    }

    const ver = payload.ver === undefined ? 1 : Number(payload.ver);
    if (!Number.isInteger(ver) || ver < 1) {
      throw new HttpError(401, 'INVALID_TOKEN', '登录凭证版本无效');
    }

    if (payload.exp! < Math.floor(Date.now() / 1000)) {
      throw new HttpError(401, 'TOKEN_EXPIRED', '登录凭证已过期，请重新登录');
    }

    return {
      sub: payload.sub,
      isGuest: Boolean(payload.isGuest),
      ver,
      iat: Number.isFinite(payload.iat) ? Number(payload.iat) : 0,
      exp: payload.exp!,
    };
  }

  verifyActiveSession(token: string): DbUser {
    const payload = this.verifyToken(token);
    const user = this.db.sqlite.prepare('SELECT * FROM users WHERE id = ?').get(payload.sub) as unknown as DbUser | undefined;
    if (!user) {
      throw new HttpError(401, 'USER_NOT_FOUND', '用户会话失效');
    }
    const currentVer = Number.isInteger(user.token_version) ? user.token_version : 1;
    if (currentVer !== payload.ver) {
      throw new HttpError(401, 'TOKEN_REVOKED', '登录凭证已注销，请重新登录');
    }
    return user;
  }

  logout(userId: string): { ok: true } {
    const now = new Date().toISOString();
    const res = this.db.sqlite
      .prepare('UPDATE users SET token_version = token_version + 1, updated_at = ? WHERE id = ?')
      .run(now, userId);
    if (res.changes === 0) {
      throw new HttpError(401, 'USER_NOT_FOUND', '用户会话失效');
    }
    return { ok: true };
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
        .prepare('INSERT INTO users (id, username, password_hash, is_guest, token_version, created_at, updated_at) VALUES (?, NULL, NULL, 1, 1, ?, ?)')
        .run(id, now, now);
      this.initCareerRow(id, now);
      return this.db.sqlite.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as DbUser;
    });
    return { token: this.signToken(user), user: this.toView(user) };
  }

  async register(username: string, password: string): Promise<{ token: string; user: AuthUserView }> {
    const cleanName = this.validateCredentials(username, password);
    const now = new Date().toISOString();
    const id = `usr_${crypto.randomUUID()}`;
    const pwdHash = await hashPassword(password);

    try {
      const user = this.db.transaction(() => {
        const existing = this.db.sqlite.prepare('SELECT id FROM users WHERE lower(username) = lower(?)').get(cleanName);
        if (existing) throw new HttpError(409, 'USERNAME_TAKEN', '该用户名已被注册');

        this.db.sqlite
          .prepare('INSERT INTO users (id, username, password_hash, is_guest, token_version, created_at, updated_at) VALUES (?, ?, ?, 0, 1, ?, ?)')
          .run(id, cleanName, pwdHash, now, now);
        this.initCareerRow(id, now);
        return this.db.sqlite.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as DbUser;
      });
      return { token: this.signToken(user), user: this.toView(user) };
    } catch (err) {
      if (isSqliteConstraintError(err)) {
        throw new HttpError(409, 'USERNAME_TAKEN', '该用户名已被注册');
      }
      throw err;
    }
  }

  /** Losslessly binds a guest account to permanent credentials, keeping 100% of career/seasons/matches! */
  async bindGuestAccount(userId: string, username: string, password: string): Promise<{ token: string; user: AuthUserView }> {
    const cleanName = this.validateCredentials(username, password);
    const pwdHash = await hashPassword(password);
    const now = new Date().toISOString();

    try {
      const updated = this.db.transaction(() => {
        const current = this.db.sqlite.prepare('SELECT * FROM users WHERE id = ?').get(userId) as unknown as DbUser | undefined;
        if (!current) throw new HttpError(404, 'USER_NOT_FOUND', '用户不存在');
        if (current.is_guest !== 1) throw new HttpError(409, 'ALREADY_BOUND', '当前账号已是正式账号，无需重复绑定');

        const taken = this.db.sqlite.prepare('SELECT id FROM users WHERE lower(username) = lower(?)').get(cleanName);
        if (taken) throw new HttpError(409, 'USERNAME_TAKEN', '该用户名已被占用');

        this.db.sqlite
          .prepare('UPDATE users SET username = ?, password_hash = ?, is_guest = 0, updated_at = ? WHERE id = ?')
          .run(cleanName, pwdHash, now, userId);

        return this.db.sqlite.prepare('SELECT * FROM users WHERE id = ?').get(userId) as unknown as DbUser;
      });
      return { token: this.signToken(updated), user: this.toView(updated) };
    } catch (err) {
      if (isSqliteConstraintError(err)) {
        throw new HttpError(409, 'USERNAME_TAKEN', '该用户名已被占用');
      }
      throw err;
    }
  }

  async login(username: string, password: string): Promise<{ token: string; user: AuthUserView }> {
    const cleanName = String(username ?? '').trim();
    const user = this.db.sqlite
      .prepare('SELECT * FROM users WHERE lower(username) = lower(?)')
      .get(cleanName) as unknown as DbUser | undefined;
    if (!user || !user.password_hash) {
      // Equalize timing for unknown usernames so login cannot be used for user enumeration
      await verifyPassword(typeof password === 'string' ? password : '', DUMMY_PASSWORD_HASH);
      throw new HttpError(401, 'BAD_CREDENTIALS', '用户名或密码错误');
    }
    const ok = await verifyPassword(typeof password === 'string' ? password : '', user.password_hash);
    if (!ok) {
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
