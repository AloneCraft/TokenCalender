import { windowKindFromMinutes, type QuotaObservation } from '../model/types.ts';

type Bucket = { id?: string; window?: string; remaining_fraction?: number; reset_time?: string; reset_in_seconds?: number; disabled?: boolean };

function observations(buckets: Bucket[], ts: number, accountKey: string | null, originRef: string): QuotaObservation[] {
  if (!Number.isSafeInteger(ts) || ts <= 0) return [];
  const out = new Map<string, QuotaObservation>();
  for (const b of buckets) {
    if (!b || b.disabled || typeof b.id !== 'string' || !/^gemini-[a-z0-9-]+$/i.test(b.id)) continue;
    const fraction = b.remaining_fraction;
    if (typeof fraction !== 'number' || !Number.isFinite(fraction) || fraction < 0 || fraction > 1) continue;
    const window = b.window || b.id.slice(7);
    const duration = /^(\d+)(m|h|d)$/.exec(window);
    const minutes = window === 'weekly' ? 10080 : duration ? Number(duration[1]) * (duration[2] === 'h' ? 60 : duration[2] === 'd' ? 1440 : 1) : null;
    if (!minutes || minutes > 525600) continue;
    const reset = b.reset_time ? Date.parse(b.reset_time) : typeof b.reset_in_seconds === 'number' ? ts + b.reset_in_seconds * 1000 : NaN;
    const limitId = ['gemini-weekly','gemini-5h'].includes(b.id) ? 'gemini' : b.id;
    out.set(b.id, {
      obsKey: ['gemini', accountKey ?? 'unknown', b.id, ts].join(':'), provider: 'gemini', accountKey,
      planType: null, limitId, windowKind: windowKindFromMinutes(minutes), windowMinutes: minutes,
      scopeModels: null, observedAtMs: ts, usedPercent: (1 - fraction) * 100,
      resetsAtMs: Number.isSafeInteger(reset) && reset > 0 ? reset : null,
      source: 'gemini_statusline', precision: 0.01, flags: [], originRef,
    });
  }
  return [...out.values()];
}

export function parseGeminiQuota(line: string, account: string | null, ref: string) {
  try {
    const r = JSON.parse(line) as { ts: number; quota: Record<string, Bucket> };
    return observations(Object.entries(r.quota).map(([id,b]) => ({ ...b, id })), r.ts, account, ref);
  } catch { return []; }
}

export function parseAgyUsage(json: string, now: number, account: string | null) {
  const r = JSON.parse(json) as { status: string; command?: { data?: { groups?: { name: string; description?: string; buckets: Bucket[] }[] } } };
  if (r.status?.toLowerCase() !== 'success') return [];
  const groups = r.command?.data?.groups ?? [];
  return groups.filter(g => /^Gemini\b/i.test(g.name)).flatMap(group => {
    const rows = observations(group.buckets, now, account, 'agy usage');
    const models = group.description?.match(/^Models within this group: ([A-Za-z0-9., ()_-]{1,500})$/)?.[1];
    if (models) for (const row of rows) row.flags.push('shared-models:' + models);
    return rows;
  });
}
