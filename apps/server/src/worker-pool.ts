import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { hashSeed } from '@val-manager/shared';
import { HttpError } from './auth.ts';
import type { SpatialWorkerResult, SpatialWorkerTask } from './match-worker.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKER_SCRIPT = path.join(__dirname, 'match-worker.ts');

const MAX_CONSECUTIVE_CRASHES = 10;

interface PendingJob {
  task: SpatialWorkerTask;
  resolve: (res: SpatialWorkerResult) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  settled: boolean;
}

interface WorkerSlot {
  worker: Worker;
  busy: boolean;
  retired: boolean;
  currentJob: PendingJob | null;
}

export interface SpatialWorkerPoolOptions {
  maxQueueSize?: number;
  workerScript?: string;
}

/**
 * Reusable Node Worker Threads pool that keeps spatial match computation off
 * the HTTP event loop so concurrent match simulations never stall API requests.
 */
export class SpatialWorkerPool {
  private readonly size: number;
  private readonly timeoutMs: number;
  private readonly maxQueueSize: number;
  private readonly workerScript: string;
  private readonly slots: WorkerSlot[] = [];
  private readonly queue: PendingJob[] = [];
  private readonly respawnTimers = new Set<ReturnType<typeof setTimeout>>();
  private consecutiveCrashes = 0;
  private closed = false;

  constructor(size = 2, timeoutMs = 15000, options: SpatialWorkerPoolOptions = {}) {
    this.size = Number.isInteger(size) && size >= 1 ? size : 2;
    this.timeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 15000;
    this.maxQueueSize =
      Number.isInteger(options.maxQueueSize) && options.maxQueueSize! >= 1
        ? options.maxQueueSize!
        : Math.max(16, this.size * 16);
    this.workerScript = options.workerScript ?? WORKER_SCRIPT;

    for (let i = 0; i < this.size; i++) {
      this.slots.push(this.spawnSlot());
    }
  }

  private settleJob(job: PendingJob | null, fn: (j: PendingJob) => void): void {
    if (!job || job.settled) return;
    job.settled = true;
    clearTimeout(job.timer);
    fn(job);
  }

  private spawnSlot(): WorkerSlot {
    const worker = new Worker(this.workerScript);
    const slot: WorkerSlot = { worker, busy: false, retired: false, currentJob: null };

    worker.on('message', (msg: SpatialWorkerResult) => {
      if (slot.retired) return;
      this.consecutiveCrashes = 0;
      const job = slot.currentJob;
      slot.busy = false;
      slot.currentJob = null;
      this.settleJob(job, (j) => {
        if (msg.ok) j.resolve(msg);
        else j.reject(new Error(msg.error || '空间推演线程返回未知错误'));
      });
      this.drainQueue();
    });

    worker.on('error', (err: unknown) => {
      if (slot.retired) return;
      slot.retired = true;
      const job = slot.currentJob;
      slot.busy = false;
      slot.currentJob = null;
      this.settleJob(job, (j) => {
        j.reject(err instanceof Error ? err : new Error(String(err)));
      });
      this.scheduleCrashReplacement(slot);
    });

    worker.on('exit', (code: number) => {
      if (this.closed || slot.retired) return;
      slot.retired = true;
      const job = slot.currentJob;
      slot.busy = false;
      slot.currentJob = null;
      this.settleJob(job, (j) => {
        j.reject(new Error(`空间推演线程意外退出 (code=${code})`));
      });
      this.scheduleCrashReplacement(slot);
    });

    return slot;
  }

  private scheduleCrashReplacement(oldSlot: WorkerSlot): void {
    if (this.closed) return;
    this.consecutiveCrashes++;
    if (this.consecutiveCrashes > MAX_CONSECUTIVE_CRASHES) {
      console.error(
        `[SpatialWorkerPool] Worker crash loop exceeded cap (${MAX_CONSECUTIVE_CRASHES}); halting respawn.`
      );
      const activeWorkers = this.slots.filter((s) => !s.retired).length;
      if (activeWorkers === 0) {
        for (const q of this.queue.splice(0)) {
          this.settleJob(q, (j) => j.reject(new HttpError(503, 'WORKER_UNAVAILABLE', '空间算力池暂时不可用')));
        }
      }
      return;
    }

    const backoffMs = Math.min(2000, 50 * 2 ** Math.min(this.consecutiveCrashes - 1, 6));
    const timer = setTimeout(() => {
      this.respawnTimers.delete(timer);
      this.replaceSlot(oldSlot);
    }, backoffMs);
    timer.unref?.();
    this.respawnTimers.add(timer);
  }

  private replaceSlot(oldSlot: WorkerSlot): void {
    const idx = this.slots.indexOf(oldSlot);
    if (idx < 0 || this.closed) return;
    this.slots[idx] = this.spawnSlot();
    this.drainQueue();
  }

  private findSlotForTask(task: SpatialWorkerTask): WorkerSlot | undefined {
    if (this.slots.length === 0) return undefined;
    const prefIdx = hashSeed(task.sessionKey) % this.slots.length;
    const preferred = this.slots[prefIdx];
    if (preferred && !preferred.busy && !preferred.retired) {
      return preferred;
    }
    return this.slots.find((s) => !s.busy && !s.retired);
  }

  private drainQueue(): void {
    while (!this.closed && this.queue.length > 0) {
      const next = this.queue[0]!;
      const chosen = this.findSlotForTask(next.task);
      if (!chosen) break;
      this.queue.shift();
      chosen.busy = true;
      chosen.currentJob = next;
      chosen.worker.postMessage(next.task);
    }
  }

  run(input: Omit<SpatialWorkerTask, 'jobId'>): Promise<SpatialWorkerResult> {
    if (this.closed) return Promise.reject(new HttpError(503, 'POOL_CLOSED', '空间算力池已关闭'));
    if (this.queue.length >= this.maxQueueSize) {
      return Promise.reject(new HttpError(503, 'SERVER_BUSY', '服务器当前模拟请求繁忙，请稍后再试'));
    }

    const jobId = crypto.randomUUID();
    const task: SpatialWorkerTask = { ...input, jobId };

    return new Promise<SpatialWorkerResult>((resolve, reject) => {
      const job: PendingJob = {
        task,
        resolve,
        reject,
        settled: false,
        timer: setTimeout(() => {
          if (job.settled) return;

          // Case 1: still sitting in queue
          const qIdx = this.queue.indexOf(job);
          if (qIdx >= 0) {
            this.queue.splice(qIdx, 1);
            this.settleJob(job, (j) => j.reject(new HttpError(504, 'WORKER_TIMEOUT', '空间回合计算超时')));
            return;
          }

          // Case 2: hung inside a running worker -> retire, terminate, and immediately replace slot!
          const runningSlot = this.slots.find((s) => s.currentJob === job);
          if (runningSlot) {
            runningSlot.retired = true;
            runningSlot.busy = false;
            runningSlot.currentJob = null;
            void runningSlot.worker.terminate();
            this.replaceSlot(runningSlot);
          }

          this.settleJob(job, (j) => j.reject(new HttpError(504, 'WORKER_TIMEOUT', '空间回合计算超时')));
        }, this.timeoutMs),
      };

      this.queue.push(job);
      this.drainQueue();
    });
  }

  stats(): { workers: number; busy: number; queued: number; maxQueueSize: number } {
    return {
      workers: this.slots.filter((s) => !s.retired).length,
      busy: this.slots.filter((s) => !s.retired && s.busy).length,
      queued: this.queue.length,
      maxQueueSize: this.maxQueueSize,
    };
  }

  async shutdown(): Promise<void> {
    this.closed = true;
    for (const t of this.respawnTimers) clearTimeout(t);
    this.respawnTimers.clear();
    for (const q of this.queue.splice(0)) {
      this.settleJob(q, (j) => j.reject(new Error('服务器正在关闭')));
    }
    await Promise.all(
      this.slots.map(async (s) => {
        s.retired = true;
        if (s.currentJob) {
          this.settleJob(s.currentJob, (j) => j.reject(new Error('服务器正在关闭')));
          s.currentJob = null;
        }
        s.busy = false;
        await s.worker.terminate();
      })
    );
  }
}
