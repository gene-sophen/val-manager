import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Readable } from 'node:stream';
import { REPO_ROOT, RULES_VERSION } from '@val-manager/shared';
import { AuthService, HttpError } from './auth.ts';
import { ServerDatabase } from './db.ts';
import { IdempotencyStore, RateLimiter } from './rate-limit.ts';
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

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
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
  if (total === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
  } catch {
    throw new HttpError(400, 'INVALID_JSON', '请求体不是合法 JSON');
  }
}

function sendJson(res: http.ServerResponse, statusCode: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function getClientIp(req: http.IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const realIp = req.headers['x-real-ip'];
    if (typeof realIp === 'string' && realIp.trim()) return realIp.trim();
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd.trim()) {
      const first = fwd.split(',')[0]?.trim();
      if (first) return first;
    }
  }
  return req.socket.remoteAddress ?? 'local';
}

function serveStaticAsset(req: http.IncomingMessage, res: http.ServerResponse, urlPath: string, assetsRoot: string): void {
  let rel: string;
  try {
    rel = decodeURIComponent(urlPath.replace(/^\/assets\/+/, ''));
  } catch {
    throw new HttpError(400, 'INVALID_PATH', '非法静态资源路径编码');
  }
  const resolved = path.resolve(assetsRoot, rel);
  if (!resolved.startsWith(path.resolve(assetsRoot) + path.sep)) {
    throw new HttpError(403, 'FORBIDDEN_PATH', '非法静态资源路径');
  }

  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    // Graceful fallback SVG for historical missing logos (e.g. GMB/OPTC)
    if (rel.startsWith('队伍logo/')) {
      res.writeHead(200, {
        'Content-Type': 'image/svg+xml',
        'Cache-Control': 'public, max-age=86400',
      });
      res.end(FALLBACK_CREST_SVG);
      return;
    }
    throw new HttpError(404, 'ASSET_NOT_FOUND', '资源文件不存在');
  }

  const stat = fs.statSync(resolved);
  const ext = path.extname(resolved).toLowerCase();
  const etag = `"${crypto.createHash('md5').update(`${stat.size}:${stat.mtimeMs}`).digest('hex')}"`;
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { ETag: etag, 'Cache-Control': 'public, max-age=31536000, immutable' });
    res.end();
    return;
  }

  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
    'Content-Length': stat.size,
    ETag: etag,
    'Cache-Control': 'public, max-age=31536000, immutable',
  });
  fs.createReadStream(resolved).pipe(res);
}

export function createAppServer(options: AppServerOptions = {}) {
  const db = new ServerDatabase(options.dbPath ?? ':memory:');
  const workers = new SpatialWorkerPool(options.workerCount ?? 2);
  const auth = new AuthService(db, options.authSecret);
  const idempotency = new IdempotencyStore(db);
  const rateLimiter = new RateLimiter();
  const service = new CampaignService(db, workers);
  const assetsRoot = options.assetsRoot ?? ASSETS_ROOT;
  const trustProxy =
    options.trustProxy ?? (process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true');
  const corsOrigin = options.corsOrigin ?? process.env.CORS_ORIGIN ?? '*';
  const startedAt = Date.now();

  const requireAuth = (req: http.IncomingMessage) => {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      throw new HttpError(401, 'UNAUTHORIZED', '请先登录或创建游客会话');
    }
    const payload = auth.verifyToken(header.slice(7).trim());
    return payload.sub;
  };

  const handleRequest = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    res.setHeader('Access-Control-Allow-Origin', corsOrigin);
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Idempotency-Key');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', 'http://localhost');
    const pathname = url.pathname;
    const method = req.method ?? 'GET';

    // Static asset pipeline: check built Vite dist/assets first, then media library (素材库/)
    if (method === 'GET' && pathname.startsWith('/assets/')) {
      const distCandidate = path.resolve(WEB_DIST_ROOT, pathname.replace(/^\/+/, ''));
      if (
        fs.existsSync(WEB_DIST_ROOT) &&
        distCandidate.startsWith(path.resolve(WEB_DIST_ROOT) + path.sep) &&
        fs.existsSync(distCandidate) &&
        fs.statSync(distCandidate).isFile()
      ) {
        const ext = path.extname(distCandidate).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
          'Cache-Control': 'public, max-age=31536000, immutable',
        });
        fs.createReadStream(distCandidate).pipe(res);
        return;
      }
      serveStaticAsset(req, res, pathname, assetsRoot);
      return;
    }

    // Serve built React SPA when present (for single-process local & Docker runs)
    if (method === 'GET' && !pathname.startsWith('/api/') && pathname !== '/health' && fs.existsSync(WEB_DIST_ROOT)) {
      const targetRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const candidate = path.resolve(WEB_DIST_ROOT, targetRel);
      const fileToServe =
        candidate.startsWith(path.resolve(WEB_DIST_ROOT) + path.sep) &&
        fs.existsSync(candidate) &&
        fs.statSync(candidate).isFile()
          ? candidate
          : path.join(WEB_DIST_ROOT, 'index.html');
      if (fs.existsSync(fileToServe)) {
        const ext = path.extname(fileToServe).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
          'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
        });
        fs.createReadStream(fileToServe).pipe(res);
        return;
      }
    }

    // Health check probe
    if (method === 'GET' && pathname === '/health') {
      const dbOk = db.ping();
      sendJson(res, dbOk ? 200 : 503, {
        ok: dbOk,
        rulesVersion: RULES_VERSION,
        uptimeSec: Math.round((Date.now() - startedAt) / 1000),
        workers: workers.stats(),
      });
      return;
    }

    // Public catalog
    if (method === 'GET' && pathname === '/api/catalog') {
      sendJson(res, 200, service.getCatalog());
      return;
    }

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
      const body = await readJsonBody(req);
      sendJson(res, 201, auth.register(String(body.username ?? ''), String(body.password ?? '')));
      return;
    }
    if (method === 'POST' && pathname === '/api/auth/login') {
      const clientIp = getClientIp(req, trustProxy);
      rateLimiter.check(`ip:${clientIp}:auth`, 30, 60_000);
      const body = await readJsonBody(req);
      sendJson(res, 200, auth.login(String(body.username ?? ''), String(body.password ?? '')));
      return;
    }

    // Authenticated endpoints
    const userId = requireAuth(req);
    rateLimiter.check(`user:${userId}:api`, 180, 60_000);

    // Idempotency guard for state-mutating POST requests
    const idemHeader = req.headers['idempotency-key'];
    const idemKey = typeof idemHeader === 'string' && idemHeader.trim() ? idemHeader.trim() : null;
    if (idemKey && method === 'POST') {
      const cached = idempotency.lookup(userId, idemKey, method, pathname);
      if (cached) {
        res.setHeader('X-Idempotent-Replay', 'true');
        sendJson(res, cached.statusCode, cached.body);
        return;
      }
    }

    const respond = (statusCode: number, body: unknown) => {
      if (idemKey && method === 'POST') {
        idempotency.save(userId, idemKey, method, pathname, statusCode, body);
      }
      sendJson(res, statusCode, body);
    };

    if (method === 'GET' && pathname === '/api/auth/me') {
      sendJson(res, 200, { user: auth.getUserById(userId), ...service.getCareerOverview(userId) });
      return;
    }
    if (method === 'POST' && pathname === '/api/auth/bind') {
      const body = await readJsonBody(req);
      respond(200, auth.bindGuestAccount(userId, String(body.username ?? ''), String(body.password ?? '')));
      return;
    }
    if (method === 'GET' && pathname === '/api/career') {
      sendJson(res, 200, service.getCareerOverview(userId));
      return;
    }
    if (method === 'POST' && pathname === '/api/career/import-legacy') {
      const body = await readJsonBody(req);
      respond(200, service.importLegacyBackup(userId, body));
      return;
    }

    // Seasons routes
    if (method === 'POST' && pathname === '/api/seasons') {
      const body = await readJsonBody(req);
      respond(201, service.startSeason(userId, { clubId: String(body.clubId ?? ''), seed: body.seed ? String(body.seed) : undefined }));
      return;
    }

    let m: RegExpMatchArray | null;
    if (method === 'GET' && (m = pathname.match(/^\/api\/seasons\/([^/]+)$/))) {
      sendJson(res, 200, service.getSeasonView(userId, m[1]!));
      return;
    }
    if (method === 'PUT' && (m = pathname.match(/^\/api\/seasons\/([^/]+)\/draft$/))) {
      const body = await readJsonBody(req);
      sendJson(res, 200, service.saveDraftSelection(userId, m[1]!, {
        packIndex: Number(body.packIndex),
        cardIds: Array.isArray(body.cardIds) ? body.cardIds.map(String) : [],
      }));
      return;
    }
    if (method === 'POST' && (m = pathname.match(/^\/api\/seasons\/([^/]+)\/roster\/confirm$/))) {
      const body = await readJsonBody(req);
      respond(200, service.confirmStarterRoster(userId, m[1]!, {
        packIndex: Number(body.packIndex),
        cardIds: Array.isArray(body.cardIds) ? body.cardIds.map(String) : [],
        iglPlayerId: body.iglPlayerId ? String(body.iglPlayerId) : undefined,
      }));
      return;
    }
    if (method === 'POST' && (m = pathname.match(/^\/api\/seasons\/([^/]+)\/prep\/action$/))) {
      const body = await readJsonBody(req);
      respond(200, service.applyPrepAction(userId, m[1]!, body as unknown as Parameters<CampaignService['applyPrepAction']>[2]));
      return;
    }
    if (method === 'POST' && (m = pathname.match(/^\/api\/seasons\/([^/]+)\/prep\/event$/))) {
      const body = await readJsonBody(req);
      respond(200, service.resolveDynamicEvent(userId, m[1]!, String(body.optionId ?? '')));
      return;
    }
    if (method === 'POST' && (m = pathname.match(/^\/api\/seasons\/([^/]+)\/transfer\/confirm$/))) {
      const body = await readJsonBody(req);
      respond(200, service.confirmTransfer(userId, m[1]!, {
        cardIds: Array.isArray(body.cardIds) ? body.cardIds.map(String) : [],
        iglPlayerId: body.iglPlayerId ? String(body.iglPlayerId) : undefined,
      }));
      return;
    }
    if (method === 'POST' && (m = pathname.match(/^\/api\/seasons\/([^/]+)\/abandon$/))) {
      respond(200, service.abandonSeason(userId, m[1]!));
      return;
    }
    if (method === 'POST' && (m = pathname.match(/^\/api\/seasons\/([^/]+)\/matches$/))) {
      const body = await readJsonBody(req);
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
      const body = await readJsonBody(req);
      respond(200, service.submitVetoStep(userId, m[1]!, body as Parameters<CampaignService['submitVetoStep']>[2]));
      return;
    }
    if (method === 'PUT' && (m = pathname.match(/^\/api\/matches\/([^/]+)\/prep$/))) {
      const body = await readJsonBody(req);
      sendJson(res, 200, service.updateMatchPrep(userId, m[1]!, body as Parameters<CampaignService['updateMatchPrep']>[2]));
      return;
    }
    if (method === 'POST' && (m = pathname.match(/^\/api\/matches\/([^/]+)\/round\/step$/))) {
      rateLimiter.check(`user:${userId}:sim`, 90, 60_000);
      respond(200, await service.advanceMatch(userId, m[1]!, 'step'));
      return;
    }
    if (method === 'POST' && (m = pathname.match(/^\/api\/matches\/([^/]+)\/map\/simulate$/))) {
      rateLimiter.check(`user:${userId}:sim`, 30, 60_000);
      respond(200, await service.advanceMatch(userId, m[1]!, 'simulate_rest'));
      return;
    }
    if (method === 'POST' && (m = pathname.match(/^\/api\/matches\/([^/]+)\/timeout$/))) {
      const body = await readJsonBody(req);
      respond(200, service.callMatchTimeout(userId, m[1]!, body as Parameters<CampaignService['callMatchTimeout']>[2]));
      return;
    }
    if (method === 'POST' && (m = pathname.match(/^\/api\/matches\/([^/]+)\/halftime$/))) {
      const body = await readJsonBody(req);
      respond(200, service.applyHalftime(userId, m[1]!, body as Parameters<CampaignService['applyHalftime']>[2]));
      return;
    }
    if (method === 'GET' && (m = pathname.match(/^\/api\/matches\/([^/]+)\/maps\/(\d+)\/rounds\/(\d+)$/))) {
      sendJson(res, 200, service.getMatchRoundFrame(userId, m[1]!, Number(m[2]), Number(m[3])));
      return;
    }

    throw new HttpError(404, 'NOT_FOUND', `未找到接口：${method} ${pathname}`);
  };

  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((err: unknown) => {
      if (err instanceof HttpError) {
        sendJson(res, err.status, { error: { code: err.code, message: err.message } });
      } else {
        const message = err instanceof Error ? err.message : String(err);
        sendJson(res, 500, { error: { code: 'INTERNAL_ERROR', message } });
      }
    });
  });

  const inject = async (input: {
    method: string;
    url: string;
    headers?: Record<string, string>;
    body?: unknown;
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
    (reqStream as any).socket = { remoteAddress: '127.0.0.1' };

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
        setHeader(k: string, v: string | number) {
          outHeaders[k.toLowerCase()] = String(v);
        },
        getHeader(k: string) {
          return outHeaders[k.toLowerCase()];
        },
        writeHead(code: number, hdrs?: Record<string, string | number>) {
          status = code;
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
        if (err instanceof HttpError) {
          sendJson(fakeRes as http.ServerResponse, err.status, {
            error: { code: err.code, message: err.message },
          });
        } else {
          const message = err instanceof Error ? err.message : String(err);
          sendJson(fakeRes as http.ServerResponse, 500, {
            error: { code: 'INTERNAL_ERROR', message },
          });
        }
      });
    });
  };

  const closeResources = async () => {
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
          await new Promise<void>((resolve) => server.close(() => resolve()));
          await closeResources();
        },
      };
    },
  };
}
