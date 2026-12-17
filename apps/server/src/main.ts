import path from 'node:path';
import { REPO_ROOT } from '@val-manager/shared';
import { assertValidProductionAuthSecret } from './auth.ts';
import { createAppServer } from './server.ts';

try {
  assertValidProductionAuthSecret(process.env.AUTH_SECRET, process.env.NODE_ENV);
} catch (err) {
  console.error(`[val-manager-server] FATAL: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}

const rawPort = Number(process.env.PORT ?? 3001);
const port = Number.isInteger(rawPort) && rawPort >= 0 && rawPort <= 65535 ? rawPort : 3001;
const host = process.env.HOST ?? '127.0.0.1';
const dbPath = process.env.DB_PATH ?? path.join(REPO_ROOT, 'data/val-manager.sqlite');
const rawWorkerCount = Number(process.env.WORKER_COUNT ?? 2);
const workerCount = Number.isInteger(rawWorkerCount) && rawWorkerCount >= 1 ? rawWorkerCount : 2;

const app = createAppServer({ dbPath, workerCount });
const running = await app.listen(port, host);
console.log(`[val-manager-server] listening on ${running.baseUrl} (db=${dbPath}, workers=${workerCount})`);

let shuttingDown = false;
const shutdown = async (signal: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[val-manager-server] received ${signal}, shutting down gracefully...`);

  const forceTimer = setTimeout(() => {
    console.error('[val-manager-server] graceful shutdown timed out after 10s, forcing exit');
    process.exit(1);
  }, 10_000);
  forceTimer.unref?.();

  try {
    running.server.closeIdleConnections?.();
    await running.close();
    clearTimeout(forceTimer);
    process.exit(0);
  } catch (err) {
    console.error('[val-manager-server] error during shutdown:', err);
    process.exit(1);
  }
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
