import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import type { SpatialWorkerResult, SpatialWorkerTask } from './match-worker.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKER_SCRIPT = path.join(__dirname, 'match-worker.ts');

interface PendingJob {
  task: SpatialWorkerTask;
  resolve: (res: SpatialWorkerResult) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface WorkerSlot {
  worker: Worker;
  busy: boolean;
  currentJob: PendingJob | null;
}

/**
 * Reusable Node Worker Threads pool that keeps spatial match computation off
 * the HTTP event loop so concurrent match simulations never stall API requests.
 */
export class SpatialWorkerPool {
  private readonly size: number;
  private readonly timeoutMs: number;
  private readonly slots: WorkerSlot[] = [];
  private readonly queue: PendingJob[] = [];
  private closed = false;

  constructor(size = 2, timeoutMs = 15000) {
    this.size = Math.max(1, size);
    this.timeoutMs = timeoutMs;
    for (let i = 0; i < this.size; i++) {
      this.slots.push(this.spawnSlot());
    }
  }

  private spawnSlot(): WorkerSlot {
    const worker = new Worker(WORKER_SCRIPT);
    const slot: WorkerSlot = { worker, busy: false, currentJob: null };

    worker.on('message', (msg: SpatialWorkerResult) => {
      const job = slot.currentJob;
      slot.busy = false;
      slot.currentJob = null;
      if (job) {
        clearTimeout(job.timer);
        if (msg.ok) job.resolve(msg);
        else job.reject(new Error(msg.error || '空间推演线程返回未知错误'));
      }
      this.drainQueue();
    });

    worker.on('error', (err: unknown) => {
      const job = slot.currentJob;
      slot.busy = false;
      slot.currentJob = null;
      if (job) {
        clearTimeout(job.timer);
        job.reject(err instanceof Error ? err : new Error(String(err)));
      }
      this.replaceSlot(slot);
    });

    worker.on('exit', (code: number) => {
      if (this.closed) return;
      if (code !== 0) {
        const job = slot.currentJob;
        slot.busy = false;
        slot.currentJob = null;
        if (job) {
          clearTimeout(job.timer);
          job.reject(new Error(`空间推演线程异常退出 (code=${code})`));
        }
        this.replaceSlot(slot);
      }
    });

    return slot;
  }

  private replaceSlot(oldSlot: WorkerSlot): void {
    const idx = this.slots.indexOf(oldSlot);
    if (idx < 0 || this.closed) return;
    this.slots[idx] = this.spawnSlot();
    this.drainQueue();
  }

  private drainQueue(): void {
    if (this.closed || this.queue.length === 0) return;
    const free = this.slots.find((s) => !s.busy);
    if (!free) return;
    const next = this.queue.shift()!;
    free.busy = true;
    free.currentJob = next;
    free.worker.postMessage(next.task);
  }

  run(input: Omit<SpatialWorkerTask, 'jobId'>): Promise<SpatialWorkerResult> {
    if (this.closed) return Promise.reject(new Error('空间算力池已关闭'));
    const jobId = crypto.randomUUID();
    const task: SpatialWorkerTask = { ...input, jobId };

    return new Promise<SpatialWorkerResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.queue.findIndex((q) => q.task.jobId === jobId);
        if (idx >= 0) this.queue.splice(idx, 1);
        reject(new Error('空间回合计算超时'));
      }, this.timeoutMs);

      this.queue.push({ task, resolve, reject, timer });
      this.drainQueue();
    });
  }

  stats(): { workers: number; busy: number; queued: number } {
    return {
      workers: this.slots.length,
      busy: this.slots.filter((s) => s.busy).length,
      queued: this.queue.length,
    };
  }

  async shutdown(): Promise<void> {
    this.closed = true;
    for (const q of this.queue.splice(0)) {
      clearTimeout(q.timer);
      q.reject(new Error('服务器正在关闭'));
    }
    await Promise.all(
      this.slots.map(async (s) => {
        if (s.currentJob) clearTimeout(s.currentJob.timer);
        await s.worker.terminate();
      })
    );
  }
}
