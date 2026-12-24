import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { migrate, openDatabase, type Db } from '../../src/db/database.ts';
import { SCHEMA_VERSION } from '../../src/db/schema.ts';
import { DatabaseSync } from 'node:sqlite';
import { makeTempDir, removeDir } from './helpers.ts';

const version = (db: Db): number => Number((db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string }).value);

describe('DB の初期化', () => {
  const dir = makeTempDir('db-');
  const open: Db[] = [];
  afterEach(() => {
    for (const db of open.splice(0)) db.close();
    removeDir(dir);
  });

  it('版を読んでから移行を始めるまでの間に、別の接続が移行を終えても失敗しない', () => {
    const path = join(dir, 'race.sqlite');
    const a = new DatabaseSync(path);
    open.push(a);
    // 取り込みスレッドと問い合わせスレッドが同時に新しい DB を開いたときの、失敗する順番を毎回作る
    const exec = a.exec.bind(a);
    let raced = false;
    a.exec = (sql: string) => {
      if (!raced && sql.startsWith('BEGIN')) {
        raced = true;
        open.push(openDatabase(path));
      }
      exec(sql);
    };
    migrate(a);
    expect(raced).toBe(true);
    expect(version(a)).toBe(SCHEMA_VERSION);
    expect(version(open[1]!)).toBe(SCHEMA_VERSION);
  });
});
