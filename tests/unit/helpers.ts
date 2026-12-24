import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase, type Db } from '../../src/db/database.ts';

/** 試験用の一時フォルダー。TOKEN_CALENDAR_TEST_TMP があればそこを、無ければリポジトリ内の .tmp を使う（OS の一時フォルダーは C ドライブのことがあるため使わない）。 */
export function makeTempDir(prefix = 'tc-test-'): string {
  const base = process.env.TOKEN_CALENDAR_TEST_TMP ?? fileURLToPath(new URL('../../.tmp/unit', import.meta.url));
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, prefix));
}

export function removeDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* Windows で DB の WAL が閉じきっていない場合がある。試験結果には影響しない */
  }
}

export function memoryDb(): Db {
  return openDatabase(':memory:');
}

export function lines(...ls: string[]): string {
  return ls.join('\n') + '\n';
}
