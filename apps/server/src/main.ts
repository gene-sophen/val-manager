import path from 'node:path';
import { REPO_ROOT } from '@val-manager/shared';
import { createAppServer } from './server.ts';

const port = Number(process.env.PORT ?? 3001);
const host = process.env.HOST ?? '127.0.0.1';
const dbPath = process.env.DB_PATH ?? path.join(REPO_ROOT, 'data/val-manager.sqlite');
const workerCount = Number(process.env.WORKER_COUNT ?? 2);

if (
  process.env.NODE_ENV === 'production' &&
  (!process.env.AUTH_SECRET || process.env.AUTH_SECRET === 'change-this-in-production-env')
) {
  console.warn('[val-manager-server] WARNING: AUTH_SECRET is missing or using default placeholder. Set a strong secret in production!');
}

const app = createAppServer({ dbPath, workerCount });
const running = await app.listen(port, host);
console.log(`[val-manager-server] listening on ${running.baseUrl} (db=${dbPath}, workers=${workerCount})`);

const shutdown = async (signal: string) => {
  console.log(`[val-manager-server] received ${signal}, shutting down gracefully...`);
  await running.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
