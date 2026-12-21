import { DatabaseSync } from 'node:sqlite';
import { readGeminiOnline } from '../../src/ingest/geminiOnline.ts';
import { DEFAULT_SETTINGS } from '../../src/shared/api.ts';
import { expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { geminiDb } from '../fixtures/gemini.ts';
import { makeTempDir, memoryDb, removeDir } from './helpers.ts';
import { IngestEngine } from '../../src/ingest/engine.ts';
import { defaultSourceDefs } from '../../src/ingest/discovery.ts';
import { parseAgyUsage, parseGeminiQuota } from '../../src/core/quota/gemini.ts';
import { planOverview } from '../../src/query/plan.ts';

it('複製と分岐を重複させず再起動後も同じ日計を表示し、思考を出力に二重加算しない', async () => {
  const dir = makeTempDir();
  const db = memoryDb();
  try {
    const home = join(dir,'home');
    geminiDb(home,'',[['A',100],['B',200]]);
    geminiDb(home,'-ide',[['B',200],['C',300]]);
    geminiDb(home,'-cli',[['D',50]]);
    for (let i=0;i<2;i++) {
      const engine = new IngestEngine(db,()=>defaultSourceDefs({},home));
      expect((await engine.scanAll()).errors).toBe(0);
      expect(db.prepare('SELECT COUNT(*) n,SUM(total) t,SUM(reasoning) r FROM usage_events').get()).toEqual({n:4,t:650,r:32});
      expect(planOverview(db,{now:Date.now(), zone:'UTC',demo:false}).providers.find(p=>p.provider==='gemini')?.todayTokens).toBe(650);
    }
  } finally { db.close(); removeDir(dir); }
});

it('WAL 内の追加分を検出し、破損行を隔離する', async () => {
  const dir = makeTempDir();
  const db = memoryDb();
  const path = geminiDb(dir,'',[['A',100]]);
  const writer = new DatabaseSync(path);
  try {
    const engine = new IngestEngine(db,()=>defaultSourceDefs({},dir));
    await engine.scanAll();
    writer.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0');
    writer.exec("INSERT INTO gen_metadata VALUES (x'ff')");
    const res = await engine.processPath(path + '-wal');
    expect(res?.badLines).toBe(1);
    expect(res?.inserted).toBe(0);
    expect(db.prepare('SELECT sum(total) total FROM usage_events').get()?.total).toBe(100);
  } finally { writer.close(); db.close(); removeDir(dir); }
});

it('公式CLIの共有枠、残量ゼロと欠損、無効な枠、他社枠を区別する', () => {
  const ts = Date.now();
  const buckets = [{id:'gemini-weekly',window:'weekly',remaining_fraction:0.98,reset_time:'2026-12-27T22:43:03Z'},
    {id:'gemini-5h',remaining_fraction:0},{id:'gemini-1h',disabled:true,remaining_fraction:1},{id:'gemini-2h'}];
  const groups = [{name:'Gemini Models',buckets},{name:'Claude and GPT models',buckets:[{id:'other',remaining_fraction:0.5}]}];
  const rows = parseAgyUsage(JSON.stringify({status:'SUCCESS',command:{data:{groups}}}),ts,null);
  expect(rows).toHaveLength(2);
  expect(rows[0]?.usedPercent).toBeCloseTo(2);
  expect(rows[0]?.windowMinutes).toBe(10080);
  expect(rows[1]).toMatchObject({windowMinutes:300,usedPercent:100});
  expect(parseGeminiQuota(JSON.stringify({ts,quota:{'gemini-5h':{remaining_fraction:0.5,reset_in_seconds:60}}}),null,'local')[0])
    .toMatchObject({usedPercent:50,resetsAtMs:ts+60000});
});

it('初期状態では照会せず、許可後も固定の利用枠照会だけを使い、解除後の応答を破棄する', async () => {
  let enabled = DEFAULT_SETTINGS.geminiOnline;
  const query = vi.fn(async () => {
    enabled = false;
    return { stdout: 'late result' };
  });
  expect(await readGeminiOnline(() => enabled,query)).toBeNull();
  expect(query).not.toHaveBeenCalled();
  enabled = true;
  expect(await readGeminiOnline(() => enabled,query)).toBeNull();
  expect(query).toHaveBeenCalledWith(expect.stringMatching(/agy(\.exe)?$/), ['usage','--json'], expect.objectContaining({windowsHide:true}));
  expect(await readGeminiOnline(() => enabled,query)).toBeNull();
  expect(query).toHaveBeenCalledTimes(1);
});
