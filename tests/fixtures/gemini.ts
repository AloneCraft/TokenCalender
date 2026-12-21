import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

function v(n: number): Buffer {
  const bytes = [];
  while (n >= 128) {
    bytes.push(128 + (n % 128));
    n = Math.floor(n / 128);
  }
  return Buffer.from([...bytes, n]);
}
function field(k: number, value: number | Buffer | string) {
  if (typeof value === 'number') return Buffer.concat([v(k * 8), v(value)]);
  const data = Buffer.from(value);
  return Buffer.concat([v(k * 8 + 2), v(data.length), data]);
}

export function geminiDb(home: string, suffix: string, records: [string, number][], time = Date.now()) {
  const dir = join(home, '.gemini', 'antigravity' + suffix, 'conversations');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'conversation.db');
  const db = new DatabaseSync(path);
  try {
    db.exec('CREATE TABLE gen_metadata(data BLOB); CREATE TABLE steps(idx INTEGER PRIMARY KEY,step_type INTEGER,metadata BLOB)');
    for (const [id, total] of records) {
      const usage = Buffer.concat([field(2,total-30),field(5,10),field(3,20),field(9,8),field(10,12),field(11,id)]);
      db.prepare('INSERT INTO gen_metadata VALUES (?)').run(field(1, Buffer.concat([field(4,usage),field(19,'gemini-3.8-flash-n')])));
      db.prepare('INSERT INTO steps(step_type,metadata) VALUES (15,?)').run(Buffer.concat([field(1,field(1,Math.floor(time/1000))),field(9,usage)]));
    }
  } finally { db.close(); }
  return path;
}
