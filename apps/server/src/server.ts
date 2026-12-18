import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Readable } from 'node:stream';
import { REPO_ROOT, RULES_VERSION } from '@val-manager/shared';
import { AuthService, HttpError } from './auth.ts';
import { ServerDatabase } from './db.ts';
import {
  computeRequestHash,
  IdempotencyStore,
  RateLimiter,
  validateIdempotencyKey,
} from './rate-limit.ts';
import { CampaignService } from './service.ts';
import { SpatialWorkerPool } from './worker-pool.ts';

const MAX_BODY_BYTES = 1024 * 1024; // 1 MB
const ASSETS_ROOT = path.join(REPO_ROOT, '素材库');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.json': 'application/json; charset=utf-8',
};

const WEB_DIST_ROOT = path.join(REPO_ROOT, 'apps/web/dist');

const FALLBACK_CREST_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#F1F5F9" stroke="#CBD5E1" stroke-width="2"/><path d="M32 14L48 22V34C48 44 41 51 32 54C23 51 16 44 16 34V22L32 14Z" fill="#1D7AFC" fill-opacity="0.16" stroke="#1D7AFC" stroke-width="2.5"/><text x="32" y="38" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="700" font-size="14" fill="#1E293B">VCT</text></svg>`;

export interface AppServerOptions {
  dbPath?: string;
  authSecret?: string;
  workerCount?: number;
  workerTimeoutMs?: number;
  assetsRoot?: string;
  trustProxy?: boolean;
  corsOrigin?: string;
}

export interface RunningAppServer {
  server: http.Server;
  db: ServerDatabase;
  workers: SpatialWorkerPool;
  baseUrl: string;
  close(): Promise<void>;
}

async function readRawBody(req: http.IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw new HttpError(413, 'PAYLOAD_TOO_LARGE', '请求体超过 1MB 上限');
    }
    chunks.push(buf);
  }
  return total === 0 ? Buffer.alloc(0) : Buffer.concat(chunks);
}

function parseJsonObjectBody(raw: Buffer): Record<string, unknown> {
  if (raw.length === 0) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.toString('utf8'));
  } catch {
    throw new HttpError(400, 'INVALID_JSON', '请求体不是合法 JSON');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpError(400, 'INVALID_BODY', '请求体必须是 JSON 对象');
  }
  return parsed as Record<string, unknown>;
}

function sendJson(res: http.ServerResponse, statusCode: number, data: unknown, headOnly = false): void {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  if (headOnly) res.end();
  else res.end(body);
}

function normalizeIp(ip: string | undefined): string {
  if (!ip) return '';
  const trimmed = ip.trim();
  return trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed;
}

function isTrustedProxyAddress(rawIp: string | undefined): boolean {
  const ip = normalizeIp(rawIp);
  if (!ip) return false;
  if (ip === '::1' || ip === '127.0.0.1' || ip.startsWith('127.')) return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.')) return true;
  if (ip.startsWith('172.')) {
    const second = Number(ip.split('.')[1]);
    if (Number.isInteger(second) && second >= 16 && second <= 31) return true;
  }
  const lower = ip.toLowerCase();
  if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:')) return true;
  return false;
}

export function getClientIp(req: http.IncomingMessage, trustProxy: boolean): string {
  const remote = req.socket?.remoteAddress;
  if (trustProxy && isTrustedProxyAddress(remote)) {
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd.trim()) {
      const hops = fwd
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      // Walk right-to-left and pick the rightmost untrusted hop
      for (let i = hops.length - 1; i >= 0; i--) {
        if (!isTrustedProxyAddress(hops[i])) {
          return normalizeIp(hops[i]);
        }
      }
      if (hops[0]) return normalizeIp(hops[0]);
    }
    const realIp = req.headers['x-real-ip'];
    if (typeof realIp === 'string' && realIp.trim()) {
      return normalizeIp(realIp);
    }
  }
  return normalizeIp(remote) || 'local';
}

function streamFileSafely(
  filePath: string,
  res: http.ServerResponse,
  statusCode: number,
  headers: Record<string, string | number>,
  headOnly: boolean
): void {
  res.writeHead(statusCode, headers);
  if (headOnly) {
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath);
  stream.on('error', (err) => {
    console.error(JSON.stringify({ level: 'error', event: 'static_stream_error', filePath, error: err.message }));
    if (!res.headersSent) {
      sendJson(res, 500, { error: { code: 'STREAM_ERROR', message: '静态资源读取失败' } });
    } else {
      res.destroy?.();
    }
  });
  stream.pipe(res);
}

function resolveContainedRealFile(rootDir: string, candidatePath: string): string | null {
  let realRoot: string;
  try {
    realRoot = fs.realpathSync(rootDir);
  } catch {
    return null;
  }
  const resolved = path.resolve(candidatePath);
  if (resolved !== realRoot && !resolved.startsWith(realRoot + path.sep)) {
    throw new HttpError(403, 'FORBIDDEN_PATH', '非法静态资源路径');
  }
  if (!fs.existsSync(resolved)) return null;
  let realTarget: string;
  try {
    realTarget = fs.realpathSync(resolved);
  } catch {
    return null;
  }
  if (!realTarget.startsWith(realRoot + path.sep)) {
    throw new HttpError(403, 'FORBIDDEN_PATH', '非法静态资源路径');
  }
  const stat = fs.statSync(realTarget);
  return stat.isFile() ? realTarget : null;
}

function serveStaticAsset(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  urlPath: string,
  assetsRoot: string,
  headOnly: boolean
): void {
  let rel: string;
  try {
    rel = decodeURIComponent(urlPath.replace(/^\/assets\/+/, ''));
  } catch {
    throw new HttpError(400, 'INVALID_PATH', '非法静态资源路径编码');
  }
  if (rel.includes('\0')) {
    throw new HttpError(400, 'INVALID_PATH', '非法静态资源路径');
  }

  const resolvedRoot = path.resolve(assetsRoot);
  const candidate = path.resolve(resolvedRoot, rel);
  if (!candidate.startsWith(resolvedRoot + path.sep)) {
    throw new HttpError(403, 'FORBIDDEN_PATH', '非法静态资源路径');
  }

  const realTarget = resolveContainedRealFile(resolvedRoot, candidate);
  if (!realTarget) {
    if (rel.startsWith('队伍logo/')) {
      const svgLen = Buffer.byteLength(FALLBACK_CREST_SVG);
      res.writeHead(200, {
        'Content-Type': 'image/svg+xml',
        'Content-Length': svgLen,
        'Cache-Control': 'public, max-age=86400',
      });
      if (headOnly) res.end();
      else res.end(FALLBACK_CREST_SVG);
      return;
    }
    throw new HttpError(404, 'ASSET_NOT_FOUND', '资源文件不存在');
  }

  const stat = fs.statSync(realTarget);
  const ext = path.extname(realTarget).toLowerCase();
  const etag = `"${crypto.createHash('md5').update(`${stat.size}:${stat.mtimeMs}`).digest('hex')}"`;
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { ETag: etag, 'Cache-Control': 'public, max-age=31536000, immutable' });
    res.end();
    return;
  }

  streamFileSafely(
    realTarget,
    res,
    200,
    {
      'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
      'Content-Length': stat.size,
      ETag: etag,
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
    headOnly
  );
}

export function createAppServer(options: AppServerOptions = {}) {
  const db = new ServerDatabase(options.dbPath ?? ':memory:');
  const workers = new SpatialWorkerPool(options.workerCount ?? 2, options.workerTimeoutMs ?? 15000);
  const auth = new AuthService(db, options.authSecret);
  const idempotency = new IdempotencyStore(db);
  const rateLimiter = new RateLimiter();
  const service = new CampaignService(db, workers);
  const assetsRoot = options.assetsRoot ?? ASSETS_ROOT;
  const trustProxy =
    options.trustProxy ?? (process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true');
  const corsOrigin = options.corsOrigin ?? process.env.CORS_ORIGIN ?? '*';
  const startedAt = Date.now();

  let cachedCatalog: { json: string; bytes: number; etag: string } | null = null;
  const getCachedCatalog = () => {
    if (!cachedCatalog) {
      const json = JSON.stringify(service.getCatalog());
      const etag = `"${crypto.createHash('sha256').update(json).digest('hex').slice(0, 32)}"`;
      cachedCatalog = { json, bytes: Buffer.byteLength(json), etag };
    }
    return cachedCatalog;
  };

  const requireAuth = (req: http.IncomingMessage) => {
    const header = req.headers.authorization;
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) {
      throw new HttpError(401, 'UNAUTHORIZED', '请先登录或创建游客会话');
    }
    const user = auth.verifyActiveSession(header.slice(7).trim());
    return user.id;
  };

  const handleRequest = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    // Standard security & CORS headers
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Access-Control-Allow-Origin', corsOrigin);
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Idempotency-Key');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, PUT, DELETE, OPTIONS');

    const method = req.method ?? 'GET';
    const isReadMethod = method === 'GET' || method === 'HEAD';
    const headOnly = method === 'HEAD';

    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      throw new HttpError(400, 'INVALID_URL', '请求 URL 格式非法');
    }
    const pathname = url.pathname;

    // Static asset pipeline: check built Vite dist/assets first, then media library (素材库/)
    if (isReadMethod && pathname.startsWith('/assets/')) {
      if (fs.existsSync(WEB_DIST_ROOT)) {
        const distCandidate = path.resolve(WEB_DIST_ROOT, pathname.replace(/^\/+/, ''));
        if (distCandidate.startsWith(path.resolve(WEB_DIST_ROOT) + path.sep)) {
          const realDistFile = resolveContainedRealFile(WEB_DIST_ROOT, distCandidate);
          if (realDistFile) {
            const stat = fs.statSync(realDistFile);
            const ext = path.extname(realDistFile).toLowerCase();
            streamFileSafely(
              realDistFile,
              res,
              200,
              {
                'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
                'Content-Length': stat.size,
                'Cache-Control': 'public, max-age=31536000, immutable',
              },
              headOnly
            );
            return;
          }
        }
      }
      serveStaticAsset(req, res, pathname, assetsRoot, headOnly);
      return;
    }

    // Serve built React SPA when present (for single-process local & Docker runs)
    if (isReadMethod && !pathname.startsWith('/api/') && pathname !== '/health' && fs.existsSync(WEB_DIST_ROOT)) {
      const targetRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const candidate = path.resolve(WEB_DIST_ROOT, targetRel);
      let fileToServe: string | null = null;
      if (candidate.startsWith(path.resolve(WEB_DIST_ROOT) + path.sep)) {
        fileToServe = resolveContainedRealFile(WEB_DIST_ROOT, candidate);
      }
      if (!fileToServe) {
        fileToServe = resolveContainedRealFile(WEB_DIST_ROOT, path.join(WEB_DIST_ROOT, 'index.html'));
      }
      if (fileToServe) {
        const stat = fs.statSync(fileToServe);
        const ext = path.extname(fileToServe).toLowerCase();
        streamFileSafely(
          fileToServe,
          res,
          200,
          {
            'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
            'Content-Length': stat.size,
            'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
          },
          headOnly
        );
        return;
      }
    }

    // Health check probe
    if (isReadMethod && pathname === '/health') {
      const dbOk = db.ping();
      sendJson(
        res,
        dbOk ? 200 : 503,
        {
          ok: dbOk,
          rulesVersion: RULES_VERSION,
          uptimeSec: Math.round((Date.now() - startedAt) / 1000),
          workers: workers.stats(),
        },
        headOnly
      );
      return;
    }

    // Public catalog with ETag & 304 support
    if (isReadMethod && pathname === '/api/catalog') {
      const cat = getCachedCatalog();
      if (req.headers['if-none-match'] === cat.etag) {
        res.writeHead(304, {
          ETag: cat.etag,
          'Cache-Control': 'public, max-age=300',
        });
        res.end();
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': cat.bytes,
        ETag: cat.etag,
        'Cache-Control': 'public, max-age=300',
      });
      if (headOnly) res.end();
      else res.end(cat.json);
      return;
    }

    // Helper to read raw body once per request
    let cachedRawBody: Buffer | null = null;
    const getRawBody = async (): Promise<Buffer> => {
      if (cachedRawBody === null) {
        cachedRawBody = await readRawBody(req);
      }
      return cachedRawBody;
    };
    const getJsonBody = async (): Promise<Record<string, unknown>> => {
      return parseJsonObjectBody(await getRawBody());
    };

    // Public auth endpoints
    if (method === 'POST' && pathname === '/api/auth/guest') {
      const clientIp = getClientIp(req, trustProxy);
      rateLimiter.check(`ip:${clientIp}:guest`, 30, 60_000);
      sendJson(res, 201, auth.createGuest());
      return;
    }
    if (method === 'POST' && pathname === '/api/auth/register') {
      const clientIp = getClientIp(req, trustProxy);
      rateLimiter.check(`ip:${clientIp}:auth`, 30, 60_000);
      const body = await getJsonBody();
      sendJson(res, 201, await auth.register(String(body.username ?? ''), String(body.password ?? '')));
      return;
    }
    if (method === 'POST' && pathname === '/api/auth/login') {
      const clientIp = getClientIp(req, trustProxy);
      rateLimiter.check(`ip:${clientIp}:auth`, 30, 60_000);
      const body = await getJsonBody();
      sendJson(res, 200, await auth.login(String(body.username ?? ''), String(body.password ?? '')));
      return;
    }

    // Authenticated endpoints
    const userId = requireAuth(req);
    rateLimiter.check(`user:${userId}:api`, 180, 60_000);

    // Idempotency guard for state-mutating POST requests
    const idemKey = method === 'POST' ? validateIdempotencyKey(req.headers['idempotency-key']) : null;
    let idemReserved = false;
    let idemCompleted = false;
    if (idemKey && method === 'POST') {
      const rawBody = await getRawBody();
      const requestHash = computeRequestHash(rawBody);
      const reserveRes = idempotency.reserve(userId, idemKey, method, pathname, requestHash);
      if (reserveRes.kind === 'replay') {
        res.setHeader('X-Idempotent-Replay', 'true');
        sendJson(res, reserveRes.statusCode, reserveRes.body);
        return;
      }
      idemReserved = true;
    }

    const respond = (statusCode: number, body: unknown) => {
      if (idemKey && idemReserved && method === 'POST') {
        idempotency.complete(userId, idemKey, method, pathname, statusCode, body);
        idemCompleted = true;
      }
      sendJson(res, statusCode, body);
    };

    try {
      if (method === 'GET' && pathname === '/api/auth/me') {
        sendJson(res, 200, { user: auth.getUserById(userId), ...service.getCareerOverview(userId) });
        return;
      }
      if (method === 'POST' && pathname === '/api/auth/logout') {
        respond(200, auth.logout(userId));
        return;
      }
      if (method === 'POST' && pathname === '/api/auth/bind') {
        const body = await getJsonBody();
        respond(200, await auth.bindGuestAccount(userId, String(body.username ?? ''), String(body.password ?? '')));
        return;
      }
      if (method === 'GET' && pathname === '/api/career') {
        sendJson(res, 200, service.getCareerOverview(userId));
        return;
      }
      if (method === 'POST' && pathname === '/api/career/import-legacy') {
        const body = await getJsonBody();
        respond(200, service.importLegacyBackup(userId, body));
        return;
      }

      // Seasons routes
      if (method === 'POST' && pathname === '/api/seasons') {
        const body = await getJsonBody();
        respond(201, service.startSeason(userId, { clubId: String(body.clubId ?? ''), seed: body.seed ? String(body.seed) : undefined }));
        return;
      }

      let m: RegExpMatchArray | null;
      if (method === 'GET' && (m = pathname.match(/^\/api\/seasons\/([^/]+)$/))) {
        sendJson(res, 200, service.getSeasonView(userId, m[1]!));
        return;
      }
      if (method === 'PUT' && (m = pathname.match(/^\/api\/seasons\/([^/]+)\/draft$/))) {
        const body = await getJsonBody();
        sendJson(res, 200, service.saveDraftSelection(userId, m[1]!, {
          packIndex: Number(body.packIndex),
          cardIds: Array.isArray(body.cardIds) ? body.cardIds.map(String) : [],
        }));
        return;
      }
      if (method === 'POST' && (m = pathname.match(/^\/api\/seasons\/([^/]+)\/roster\/confirm$/))) {
        const body = await getJsonBody();
        respond(200, service.confirmStarterRoster(userId, m[1]!, {
          packIndex: Number(body.packIndex),
          cardIds: Array.isArray(body.cardIds) ? body.cardIds.map(String) : [],
          iglPlayerId: body.iglPlayerId ? String(body.iglPlayerId) : undefined,
        }));
        return;
      }
      if (method === 'POST' && (m = pathname.match(/^\/api\/seasons\/([^/]+)\/prep\/action$/))) {
        const body = await getJsonBody();
        respond(200, service.applyPrepAction(userId, m[1]!, body as unknown as Parameters<CampaignService['applyPrepAction']>[2]));
        return;
      }
      if (method === 'POST' && (m = pathname.match(/^\/api\/seasons\/([^/]+)\/prep\/event$/))) {
        const body = await getJsonBody();
        respond(200, service.resolveDynamicEvent(userId, m[1]!, typeof body.optionId === 'string' ? body.optionId : ''));
        return;
      }
      if (method === 'POST' && (m = pathname.match(/^\/api\/seasons\/([^/]+)\/transfer\/confirm$/))) {
        const body = await getJsonBody();
        respond(200, service.confirmTransfer(userId, m[1]!, {
          cardIds: Array.isArray(body.cardIds) ? body.cardIds.map(String) : [],
          iglPlayerId: body.iglPlayerId ? String(body.iglPlayerId) : undefined,
        }));
        return;
      }
      if (method === 'POST' && (m = pathname.match(/^\/api\/seasons\/([^/]+)\/transfer\/reroll$/))) {
        respond(200, service.rerollTransferPack(userId, m[1]!));
        return;
      }
      if (method === 'POST' && (m = pathname.match(/^\/api\/seasons\/([^/]+)\/scout\/open$/))) {
        const body = await getJsonBody();
        respond(200, service.openScoutPack(userId, m[1]!, typeof body.focus === 'string' ? body.focus : 'any'));
        return;
      }
      if (method === 'POST' && (m = pathname.match(/^\/api\/seasons\/([^/]+)\/scout\/resolve$/))) {
        const body = await getJsonBody();
        respond(200, service.resolveScoutPack(userId, m[1]!, {
          cardIds: Array.isArray(body.cardIds) ? body.cardIds.map(String) : undefined,
          skip: Boolean(body.skip),
          iglPlayerId: body.iglPlayerId ? String(body.iglPlayerId) : undefined,
        }));
        return;
      }
      if (method === 'POST' && (m = pathname.match(/^\/api\/seasons\/([^/]+)\/abandon$/))) {
        respond(200, service.abandonSeason(userId, m[1]!));
        return;
      }
      if (method === 'POST' && (m = pathname.match(/^\/api\/seasons\/([^/]+)\/matches$/))) {
        const body = await getJsonBody();
        respond(201, service.createStageMatch(userId, m[1]!, {
          isGrandFinal: Boolean(body.isGrandFinal),
          customAwayRef: body.customAwayRef as NonNullable<Parameters<CampaignService['createStageMatch']>[2]>['customAwayRef'],
        }));
        return;
      }

      // Matches routes
      if (method === 'GET' && (m = pathname.match(/^\/api\/matches\/([^/]+)$/))) {
        sendJson(res, 200, service.getMatchView(userId, m[1]!));
        return;
      }
      if (method === 'POST' && (m = pathname.match(/^\/api\/matches\/([^/]+)\/veto$/))) {
        const body = await getJsonBody();
        respond(200, service.submitVetoStep(userId, m[1]!, body as Parameters<CampaignService['submitVetoStep']>[2]));
        return;
      }
      if (method === 'PUT' && (m = pathname.match(/^\/api\/matches\/([^/]+)\/prep$/))) {
        const body = await getJsonBody();
        sendJson(res, 200, service.updateMatchPrep(userId, m[1]!, body as Parameters<CampaignService['updateMatchPrep']>[2]));
        return;
      }
      if (method === 'POST' && (m = pathname.match(/^\/api\/matches\/([^/]+)\/round\/step$/))) {
        rateLimiter.check(`user:${userId}:sim:step`, 90, 60_000);
        respond(200, await service.advanceMatch(userId, m[1]!, 'step'));
        return;
      }
      if (method === 'POST' && (m = pathname.match(/^\/api\/matches\/([^/]+)\/map\/simulate$/))) {
        rateLimiter.check(`user:${userId}:sim:map`, 30, 60_000);
        respond(200, await service.advanceMatch(userId, m[1]!, 'simulate_rest'));
        return;
      }
      if (method === 'POST' && (m = pathname.match(/^\/api\/matches\/([^/]+)\/timeout$/))) {
        const body = await getJsonBody();
        respond(200, await service.callMatchTimeout(userId, m[1]!, body as Parameters<CampaignService['callMatchTimeout']>[2]));
        return;
      }
      if (method === 'POST' && (m = pathname.match(/^\/api\/matches\/([^/]+)\/halftime$/))) {
        const body = await getJsonBody();
        respond(200, await service.applyHalftime(userId, m[1]!, body as Parameters<CampaignService['applyHalftime']>[2]));
        return;
      }
      if (method === 'GET' && (m = pathname.match(/^\/api\/matches\/([^/]+)\/maps\/(\d+)\/rounds\/(\d+)$/))) {
        sendJson(res, 200, service.getMatchRoundFrame(userId, m[1]!, Number(m[2]), Number(m[3])));
        return;
      }

      throw new HttpError(404, 'NOT_FOUND', `未找到接口：${method} ${pathname}`);
    } finally {
      if (idemKey && idemReserved && !idemCompleted && method === 'POST') {
        idempotency.release(userId, idemKey, method, pathname);
      }
    }
  };

  const handleError = (req: http.IncomingMessage, res: http.ServerResponse, err: unknown) => {
    if (res.headersSent) {
      res.destroy?.();
      return;
    }
    if (err instanceof HttpError) {
      sendJson(res, err.status, { error: { code: err.code, message: err.message } }, req.method === 'HEAD');
      return;
    }
    const rawMessage = err instanceof Error ? err.message : String(err);
    console.error(
      JSON.stringify({
        level: 'error',
        method: req.method,
        url: req.url,
        error: rawMessage,
        stack: err instanceof Error ? err.stack : undefined,
      })
    );
    const clientMessage =
      process.env.NODE_ENV === 'production' ? '服务器内部错误，请稍后重试' : rawMessage;
    sendJson(res, 500, { error: { code: 'INTERNAL_ERROR', message: clientMessage } }, req.method === 'HEAD');
  };

  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((err: unknown) => handleError(req, res, err));
  });

  const inject = async (input: {
    method: string;
    url: string;
    headers?: Record<string, string>;
    body?: unknown;
    remoteAddress?: string;
  }): Promise<{ status: number; headers: Record<string, string>; body: any; rawBody: Buffer }> => {
    const rawReqBody =
      input.body === undefined
        ? Buffer.alloc(0)
        : typeof input.body === 'string'
          ? Buffer.from(input.body, 'utf8')
          : Buffer.from(JSON.stringify(input.body), 'utf8');

    const normalizedHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(input.headers ?? {})) {
      normalizedHeaders[k.toLowerCase()] = v;
    }
    if (input.body !== undefined && !normalizedHeaders['content-type']) {
      normalizedHeaders['content-type'] = 'application/json';
    }

    const reqStream = Readable.from(rawReqBody.length ? [rawReqBody] : []) as unknown as http.IncomingMessage;
    reqStream.method = input.method;
    reqStream.url = input.url;
    reqStream.headers = normalizedHeaders;
    (reqStream as any).socket = { remoteAddress: input.remoteAddress ?? '127.0.0.1' };

    return new Promise((resolve) => {
      let status = 200;
      const outHeaders: Record<string, string> = {};
      const chunks: Buffer[] = [];
      let finished = false;

      const finish = () => {
        if (finished) return;
        finished = true;
        const rawBody = Buffer.concat(chunks);
        const ct = outHeaders['content-type'] ?? '';
        let parsed: any = rawBody.toString('utf8');
        if (ct.includes('application/json') && parsed) {
          try {
            parsed = JSON.parse(parsed);
          } catch {
            // keep text
          }
        }
        resolve({ status, headers: outHeaders, body: parsed, rawBody });
      };

      const fakeRes: any = {
        headersSent: false,
        setHeader(k: string, v: string | number) {
          outHeaders[k.toLowerCase()] = String(v);
        },
        getHeader(k: string) {
          return outHeaders[k.toLowerCase()];
        },
        writeHead(code: number, hdrs?: Record<string, string | number>) {
          status = code;
          fakeRes.headersSent = true;
          if (hdrs) {
            for (const [k, v] of Object.entries(hdrs)) outHeaders[k.toLowerCase()] = String(v);
          }
          return fakeRes;
        },
        write(chunk: Buffer | string) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          return true;
        },
        end(chunk?: Buffer | string) {
          if (chunk !== undefined) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
          finish();
          return fakeRes;
        },
        destroy() {
          finish();
          return fakeRes;
        },
        on() {
          return fakeRes;
        },
        once() {
          return fakeRes;
        },
        emit() {
          return false;
        },
        removeListener() {
          return fakeRes;
        },
      };

      handleRequest(reqStream, fakeRes as http.ServerResponse).catch((err: unknown) => {
        handleError(reqStream, fakeRes as http.ServerResponse, err);
      });
    });
  };

  const closeResources = async () => {
    rateLimiter.dispose();
    await workers.shutdown();
    db.close();
  };

  return {
    server,
    db,
    workers,
    inject,
    close: closeResources,
    async listen(port = 0, host = '127.0.0.1'): Promise<RunningAppServer> {
      await new Promise<void>((resolve) => server.listen(port, host, resolve));
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : port;
      return {
        server,
        db,
        workers,
        baseUrl: `http://${host}:${boundPort}`,
        async close() {
          server.closeIdleConnections?.();
          await new Promise<void>((resolve) => server.close(() => resolve()));
          await closeResources();
        },
      };
    },
  };
}
