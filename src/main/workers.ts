// 取り込みスレッドと問い合わせスレッドの起動・通信。

import { Worker } from 'node:worker_threads';
import ingestWorkerPath from '../ingest/worker.ts?modulePath';
import queryWorkerPath from '../query/worker.ts?modulePath';
import type { IngestStatus } from '../shared/api.ts';

export class WorkerHub {
  private ingest: Worker | null = null;
  private query: Worker | null = null;
  private backgroundQuery: Worker | null = null;
  private analysisQuery: Worker | null = null;
  private seq = 0;
  private readonly pending = new Map<number, { worker: Worker; method: string; resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  progress: IngestStatus = {
    phase: 'idle',
    filesTotal: 0,
    filesDone: 0,
    bytesTotal: 0,
    bytesDone: 0,
    eventsInserted: 0,
    eventsUpdated: 0,
    startedAt: null,
    finishedAt: null,
    lastChangeAt: null,
    errors: 0,
  };

  private readonly opts: {
    dbPath: string;
    demoDbPath: string;
    bridgeDir: string;
    onChanged: (at: number) => void;
    onProgress: (p: IngestStatus) => void;
    onError: (msg: string) => void;
  };

  constructor(opts: WorkerHub['opts']) {
    this.opts = opts;
  }

  start(): void {
    this.startQuery('query');
    this.startIngest();
  }

  private startQuery(slot: 'query' | 'backgroundQuery' | 'analysisQuery'): Worker {
    const worker = new Worker(queryWorkerPath, { workerData: { dbPath: this.opts.dbPath, demoDbPath: this.opts.demoDbPath } });
    this[slot] = worker;
    worker.on('message', (m: { id: number; result?: unknown; error?: string }) => {
      const p = this.pending.get(m.id);
      if (!p || p.worker !== worker) return;
      this.pending.delete(m.id);
      if (m.error !== undefined) p.reject(new Error(m.error));
      else p.resolve(m.result);
    });
    // 問い合わせスレッドが落ちたら、待っている呼び出しを失敗として返す（画面が読み込み中のまま止まらないように）
    const failAll = (reason: string): void => {
      if (this[slot] === worker) this[slot] = null;
      for (const [id, p] of this.pending) {
        if (p.worker !== worker) continue;
        this.pending.delete(id);
        p.reject(new Error(reason));
      }
    };
    worker.on('error', (e) => {
      this.opts.onError(String(e));
      failAll(String(e));
    });
    worker.on('exit', (code) => failAll(`query worker exited (${code})`));
    return worker;
  }

  private startIngest(): void {
    this.ingest = new Worker(ingestWorkerPath, { workerData: { dbPath: this.opts.dbPath, bridgeDir: this.opts.bridgeDir } });
    this.ingest.on('message', (m: { type: string; at?: number; progress?: IngestStatus; message?: string }) => {
      if (m.type === 'changed') this.opts.onChanged(m.at ?? Date.now());
      else if (m.type === 'progress' && m.progress) {
        this.progress = m.progress;
        this.opts.onProgress(m.progress);
      } else if (m.type === 'error') this.opts.onError(m.message ?? 'ingest error');
    });
    this.ingest.on('error', (e) => this.opts.onError(String(e)));
  }

  call<T>(method: string, params: unknown): Promise<T> {
    const primary = this.query;
    if (!primary) return Promise.reject(new Error('query worker is not running'));
    // 分析を開いた直後に、切り替え前のカレンダーや時系列の集計が終わるのを待たせない。
    if (method === 'analysis') {
      const busy = [...this.pending.values()].some((request) =>
        request.worker === primary && request.method !== 'getSettings' && request.method !== 'quotaOverview');
      const query = this.analysisQuery ?? (busy ? this.startQuery('analysisQuery') : primary);
      return this.send(query, method, params);
    }
    // 長い推定やフィルター候補の集計で、表示中のグラフの問い合わせを待たせない。
    const query = method === 'planOverview' || method === 'getStatus' || method === 'currentChats' || method === 'estimate'
      ? (this.backgroundQuery ?? this.startQuery('backgroundQuery'))
      : primary;
    return this.send(query, method, params);
  }

  private send<T>(query: Worker, method: string, params: unknown): Promise<T> {
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { worker: query, method, resolve: resolve as (v: unknown) => void, reject });
      try {
        query.postMessage({ id, method, params });
      } catch (error) {
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  rescan(): void {
    this.ingest?.postMessage({ type: 'rescan' });
  }

  async stop(): Promise<void> {
    const queryWorkers = [this.query, this.backgroundQuery, this.analysisQuery].filter((worker): worker is Worker => worker !== null);
    await Promise.allSettled(queryWorkers.map((worker) => this.send(worker, '__close', null)));
    await Promise.all([this.ingest?.terminate(), ...queryWorkers.map((worker) => worker.terminate())]);
    this.ingest = null;
    this.query = null;
    this.backgroundQuery = null;
    this.analysisQuery = null;
  }

  async restart(): Promise<void> {
    await this.stop();
    this.start();
  }
}
