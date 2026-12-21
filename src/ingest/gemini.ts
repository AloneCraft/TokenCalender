import { statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { basename } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { shortHash } from '../core/util/hash.ts';
import { emptyParseOutput, type BillingMode, type ParseOutput } from '../core/model/types.ts';

export const GEMINI_VERSION = 'antigravity-1';

// Antigravity stores protobuf messages inside SQLite. Only decode selected metadata fields.
function fields(bytes: Uint8Array, wanted: number[]) {
  let pos = 0;
  const result = new Map<number, number | Uint8Array>();
  function integer() {
    let value = 0;
    for (let i = 0; i < 10 && pos < bytes.length; i++) {
      const b = bytes[pos++]!;
      value += (b & 127) * 2 ** (7 * i);
      if (b < 128) return value;
    }
    throw Error('invalid varint');
  }
  while (pos < bytes.length) {
    const key = integer();
    const field = Math.floor(key / 8);
    const wire = key % 8;
    if (!field || ![0,1,2,5].includes(wire)) throw Error('unsupported wire type');
    if (!wire) {
      const n = integer();
      if (wanted.includes(field)) result.set(field, n);
    } else {
      const size = wire === 2 ? integer() : wire === 1 ? 8 : 4;
      if (pos + size > bytes.length) throw Error('truncated field');
      if (wanted.includes(field) && wire === 2) result.set(field, bytes.subarray(pos, pos + size));
      pos += size;
    }
  }
  return {
    bytes(k: number) {
      const v = result.get(k);
      if (!(v instanceof Uint8Array)) throw Error('missing metadata');
      return v;
    },
    number(k: number) {
      const v = result.get(k) ?? 0;
      if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw Error('invalid count');
      return v;
    },
    has: (k: number) => result.has(k),
  };
}

export function readGemini(path: string, fileKey: string, sourceId: string, accountKey: string | null, billingMode: BillingMode): ParseOutput {
  const out = emptyParseOutput();
  const sessionId = shortHash(basename(path, '.db'), 32);
  const models = new Map<string, string>();
  // Closed WAL databases must not create -shm/-wal files. Live ones need the WAL snapshot.
  const uri = statSync(path + '-wal', { throwIfNoEntry: false })?.size ? path : pathToFileURL(path).href + '?immutable=1';
  const db = new DatabaseSync(uri, { readOnly: true });
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN');
    for (const row of db.prepare('SELECT data FROM gen_metadata WHERE data IS NOT NULL').iterate()) {
      try {
        const gen = fields(row.data as Uint8Array, [1]);
        if (!gen.has(1)) continue;
        const meta = fields(gen.bytes(1), [4,19]);
        if (!meta.has(4) || !meta.has(19)) continue;
        const model = Buffer.from(meta.bytes(19)).toString();
        if (!/^gemini-[\w.-]{1,120}$/i.test(model)) continue;
        const usage = fields(meta.bytes(4), [11]);
        models.set(Buffer.from(usage.bytes(11)).toString('hex'), model);
      } catch { out.badLines++; }
    }
    let turnId: string | null = null;
    let startedAtMs: number | null = null;
    for (const row of db.prepare('SELECT idx, step_type, metadata FROM steps WHERE metadata IS NOT NULL ORDER BY idx').iterate()) {
      try {
        const step = fields(row.metadata as Uint8Array, [1,9]);
        if (!step.has(9) && row.step_type !== 14) continue;
        const time = fields(step.bytes(1), [1,2]);
        const tsMs = time.number(1) * 1000 + Math.floor(time.number(2) / 1e6);
        if (!Number.isSafeInteger(tsMs) || tsMs <= 0 || tsMs > 8640000000000000) throw Error('invalid time');
        if (row.step_type === 14) {
          turnId = String(row.idx);
          startedAtMs = tsMs;
        }
        if (!step.has(9)) continue;
        const u = fields(step.bytes(9), [2,3,4,5,9,10,11]);
        const id = Buffer.from(u.bytes(11)).toString('hex');
        const model = models.get(id);
        if (!model || !id) continue;
        const requestId = shortHash(id, 32);
        const output = u.number(3);
        const reasoning = u.number(9);
        if (reasoning > output || (u.has(10) && reasoning + u.number(10) !== output)) throw Error('unknown output breakdown');
        out.events.push({
          eventKey: 'gemini:' + requestId, provider: 'gemini', sourceId, accountKey, sessionId,
          parentSessionId: null, agentId: null, isSidechain: false, turnId, requestId, messageId: null,
          tsMs, model, effort: null, speed: null, serviceTier: null, inferenceGeo: null,
          projectKey: null, projectLabel: null, billingMode,
          tokens: { inputUncached: u.number(2), cacheRead: u.number(5), cacheWrite: u.number(4),
            cacheWrite5m: null, cacheWrite1h: null, output, reasoning: u.has(9) ? reasoning : null,
            unclassified: 0, providerTotal: null },
          finality: 1, rank: 1, flags: [], origin: { fileKey, offset: Number(row.idx), parserVersion: GEMINI_VERSION },
        });
        if (turnId && out.turns.at(-1)?.turnId !== turnId) {
          out.turns.push({ turnKey: 'gemini:' + sessionId + ':' + turnId, provider: 'gemini', sessionId,
            turnId, startedAtMs, completedAtMs: null, status: 'unknown' });
        }
      } catch { out.badLines++; }
    }
    if (out.events.length) out.sessions.push({
      sessionKey: 'gemini:' + sessionId, provider: 'gemini', sessionId, parentSessionId: null,
      sourceId, accountKey, projectKey: null, projectLabel: null, originator: 'Antigravity',
      billingMode, firstTsMs: out.events[0]!.tsMs, lastTsMs: out.events.at(-1)!.tsMs,
    });
    return out;
  } finally { db.close(); }
}
