// 取り込み用の別スレッド。DB へ書き込むのはこのスレッドだけ（設定・手動記録を除く）。
// 起動時に全体を走査し、その後はファイル監視と軽い再確認で差分を取り込む。

import { parentPort, workerData } from 'node:worker_threads';
import { readGeminiOnline } from './geminiOnline.ts';
import { parseAgyUsage } from '../core/quota/gemini.ts';
import { dirname } from 'node:path';
import { watch, type FSWatcher } from 'chokidar';
import { inTransaction, openDatabase } from '../db/database.ts';
import { getSetting } from '../db/readRepo.ts';
import { IngestEngine } from './engine.ts';
import { defaultSourceDefs, manualSourceDefs, sourceIdFor, type SourceDef } from './discovery.ts';
import { bridgeConfiguration, bridgePaths } from '../main/claudeBridge.ts';

interface WorkerInit {
  dbPath: string;
  bridgeDir: string;
}

export type IngestWorkerMessage = { type: 'rescan' } | { type: 'stop' };

const init = workerData as WorkerInit;
const db = openDatabase(init.dbPath);
const port = parentPort!;

// 試験・開発用: ログを探すホームフォルダーだけを差し替える（OS のホームは変えない。Electron が起動できなくなるため）
const logHome = process.env.TOKEN_CALENDAR_HOME || undefined;
const bridge = bridgePaths(dirname(init.bridgeDir));

function sourceDefs(): SourceDef[] {
  const defs = new Map(defaultSourceDefs(process.env, logHome).map((def) => [def.sourceId, def]));
  const extra = getSetting<{ provider: 'claude' | 'codex' | 'gemini'; path: string }[]>(db, 'extraSources', []);
  for (const e of extra) {
    for (const def of manualSourceDefs(e.provider, e.path)) {
      if (!defs.has(def.sourceId)) defs.set(def.sourceId, def);
    }
  }
  const bridgeSourceId = sourceIdFor('claude_statusline', init.bridgeDir);
  defs.set(bridgeSourceId, {
    sourceId: bridgeSourceId,
    provider: 'claude',
    kind: 'bridge',
    role: 'claude_statusline',
    rootPath: init.bridgeDir,
    label: 'Claude ステータスライン連携',
  });
  return [...defs.values()];
}

let changedPending = false;
const engine = new IngestEngine(db, sourceDefs, Date.now, () => {
  changedPending = true;
});

// 変化の通知はまとめて送る（画面の再描画を増やしすぎない）
setInterval(() => {
  if (changedPending) {
    changedPending = false;
    port.postMessage({ type: 'changed', at: Date.now() });
  }
}, 250);
setInterval(() => port.postMessage({ type: 'progress', progress: engine.progress }), 1000);

let watcher: FSWatcher | null = null;

function startWatcher(): void {
  watcher?.close().catch(() => undefined);
  const roots = sourceDefs().map((d) => d.rootPath);
  watcher = watch(roots, {
    ignoreInitial: true,
    persistent: true,
    // 元のログには触れない（読み取りのみ）
    awaitWriteFinish: false,
    ignored: (p, stats) => !!stats?.isFile() && !/\.(jsonl(\.zst)?|db(-wal)?)$/i.test(p),
  });
  const pending = new Set<string>();
  const onPath = (p: string) => {
    if (p.endsWith('.db-wal')) p = p.slice(0, -4);
    if (!p.endsWith('.db')) {
      void engine.processPath(p).catch(reportError);
      return;
    }
    // One generation may write many WAL frames. Coalesce without delaying indefinitely.
    if (pending.has(p)) return;
    pending.add(p);
    setTimeout(() => {
      pending.delete(p);
      void engine.processPath(p).catch(reportError);
    }, 500);
  };
  watcher.on('add', onPath).on('change', onPath).on('error', () => undefined);
  // 最初の走査から監視が準備できるまでに書き込まれた公式値も拾う。
  watcher.once('ready', () => onPath(bridge.outputPath));
}

/** 旧版の利用枠を、一度だけ最新値の表へ移す。 */
function compactLegacyQuota(): void {
  if (!db.prepare("SELECT 1 FROM meta WHERE key = 'quota_compacted'").get()) {
    inTransaction(db, () => {
      engine.repo.compactQuota();
      db.prepare("INSERT INTO meta(key, value) VALUES('quota_compacted', '1')").run();
    });
    changedPending = true;
  }
}

async function backfillCosts(): Promise<void> {
  while (db.prepare('SELECT 1 FROM usage_events WHERE cost_nano IS NULL LIMIT 1').get()) {
    const left = inTransaction(db, () => engine.repo.backfillCosts(4000));
    changedPending = true;
    if (left === 0) return;
    await new Promise((r) => setTimeout(r, 50));
  }
}

let nextGeminiCheck = 0;
let queryingGemini = false;
function onlineEnabled() {
  return !logHome && !getSetting(db, 'demo', false) && getSetting<boolean>(db, 'geminiOnline', false) === true;
}

async function refreshGemini() {
  if (!onlineEnabled() || queryingGemini || Date.now() < nextGeminiCheck) return;
  const source = sourceDefs().find(d => d.role === 'gemini_statusline');
  const settings = source && db.prepare('SELECT enabled, account_key FROM data_sources WHERE source_id=?').get(source.sourceId);
  if (!settings?.enabled) return;
  const local = db.prepare("SELECT max(observed_at) AS ts FROM quota_latest WHERE provider='gemini' AND account_key IS ? AND source='gemini_statusline'").get(settings.account_key ?? null);
  if (Number(local?.ts) > Date.now() - 300000) return;
  queryingGemini = true;
  nextGeminiCheck = Date.now() + 300000;
  try {
    const stdout = await readGeminiOnline(onlineEnabled);
    if (stdout === null || !source) return;
    const current = db.prepare('SELECT enabled, account_key FROM data_sources WHERE source_id=?').get(source.sourceId);
    if (!current?.enabled || current.account_key !== settings.account_key) return;
    const now = Date.now();
    const obs = parseAgyUsage(stdout, now, settings.account_key as string | null);
    inTransaction(db, () => {
      engine.repo.insertQuota(obs, now);
      engine.repo.setQuotaSourceStatus('gemini_statusline', obs.length ? 'ok' : 'no_data', null, now);
    });
  } catch {
    // CLI errors may contain account details. Only expose the failure state.
    if (onlineEnabled()) engine.repo.setQuotaSourceStatus('gemini_statusline', 'failed', null, Date.now());
  } finally {
    queryingGemini = false;
    changedPending = true;
  }
}

let scanning = false;
let rescanRequested = false;
let checkingHotFiles = false;

function reportError(e: unknown): void {
  port.postMessage({ type: 'error', message: String((e as Error)?.stack ?? e) });
}

async function scan(rebuildWatcher = false): Promise<void> {
  if (scanning) {
    rescanRequested ||= rebuildWatcher;
    return;
  }
  scanning = true;
  try {
    const configuration = bridgeConfiguration(bridge);
    const previous = db.prepare("SELECT status, detail FROM quota_source_status WHERE source = 'claude_statusline'").get();
    if (configuration.status !== previous?.status || configuration.detail !== previous?.detail) {
      engine.repo.setQuotaSourceStatus('claude_statusline', configuration.status, configuration.detail, Date.now());
      changedPending = true;
    }
    await engine.scanAll();
    void refreshGemini().catch(reportError);
    port.postMessage({ type: 'progress', progress: engine.progress });
    if (!watcher || rebuildWatcher || changedPending) {
      changedPending = false;
      port.postMessage({ type: 'changed', at: Date.now() });
    }
  } catch (e) {
    reportError(e);
  } finally {
    scanning = false;
    if (rebuildWatcher || !watcher) startWatcher();
    if (rescanRequested) {
      rescanRequested = false;
      void scan(true);
    }
  }
}

async function main(): Promise<void> {
  const debug = (label: string, t0: number) => {
    if (process.env.TOKEN_CALENDAR_DEBUG) console.error(`[ingest] ${label} ${(performance.now() - t0).toFixed(0)}ms`);
  };
  const t0 = performance.now();
  try {
    compactLegacyQuota();
  } catch (e) {
    reportError(e);
  }
  await scan();
  debug('scanAll', t0);
  // 監視通知の取りこぼし対策: 最近変化したファイルを数秒ごとに確かめる
  setInterval(() => {
    if (scanning || checkingHotFiles) return;
    checkingHotFiles = true;
    void engine.recheckHotFiles().catch(reportError).finally(() => { checkingHotFiles = false; });
  }, 3000);
  // 新しいファイルや移動の検出: 1分ごとに全体を走査する（変化の無いファイルは読まない）
  setInterval(() => {
    void scan();
  }, 60000);
  await backfillCosts();
}

port.on('message', (m: IngestWorkerMessage) => {
  if (m.type === 'rescan') {
    void scan(true);
  } else if (m.type === 'stop') {
    void watcher?.close();
    db.close();
    process.exit(0);
  }
});

void main().catch(reportError);
