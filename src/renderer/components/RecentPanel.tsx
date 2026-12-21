import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.ts';
import { useApp } from '../state.ts';
import { useT } from '../i18n/index.ts';
import { fmtAgo, fmtMoney, fmtPct, fmtTime, fmtTokens } from '../format.ts';
import { BarGauge } from './Gauge.tsx';
import { Icon } from './Icons.tsx';
import type { RecentUsage, UsageTotals } from '../../shared/api.ts';
import { useQueryRefresh } from '../useQueryRefresh.ts';

const STATE_BADGE: Record<string, string> = { running: 'accent', partial: 'warn', recorded: 'ok', waiting: '' };

export function RecentPanel() {
  const { zone, settings, money, dataVersion } = useApp();
  const t = useT();
  const [now, setNow] = useState(Date.now());

  const read = useCallback(() => api().recent({ zone, pricingMode: settings.pricingMode, limit: 4 }), [zone, settings.pricingMode, settings.demo]);
  const { data, error } = useQueryRefresh(read, dataVersion);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(id);
  }, []);

  const totals = (u: UsageTotals) => (
    <>
      <div className="big">{fmtTokens(u.tokens)}</div>
      <div className="faint">
        {u.priced ? `${fmtMoney(u.costNano, money)} ${t('common.equiv')}` : u.costNano > 0 ? `${fmtMoney(u.costNano, money)}＋${t('cal.unpriced')}` : t('cal.unpriced')}
      </div>
    </>
  );

  const item = (r: RecentUsage, first: boolean) => (
    <div className="recent-item" key={`${r.provider}:${r.sessionId}:${r.turnId}`} data-testid={first ? 'recent-first' : undefined}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span>
          <span className="badge">{r.provider === 'claude' ? 'Claude' : r.provider === 'gemini' ? 'Gemini' : 'Codex'}</span> <span className="num">{r.model ?? '—'}</span>
        </span>
        <span className={`badge ${STATE_BADGE[r.state] ?? ''}`}>
          {r.state === 'running' ? <span className="live-dot" /> : <Icon name={r.state === 'recorded' ? 'check' : r.state === 'partial' ? 'alert' : 'clock'} size={12} />} {t(`recent.state.${r.state}`)}
        </span>
      </div>
      <div className="faint">
        {r.projectLabel ?? '—'} · {r.sessionId.slice(0, 8)} · {fmtTime(r.startedAtMs, zone)}–{fmtTime(r.lastUpdatedMs, zone)} ({fmtAgo(r.lastUpdatedMs, now)})
      </div>
      {first && (
        <>
          <div className="metrics" style={{ marginTop: 6 }}>
            <div className="metric">
              <div className="label">{t('recent.turn')}</div>
              {totals(r.turn)}
            </div>
            <div className="metric">
              <div className="label">{t('recent.session')}</div>
              {totals(r.session)}
            </div>
          </div>
          {r.turn.input + r.turn.cacheRead + r.turn.cacheWrite > 0 && (
            <div style={{ marginTop: 6 }}>
              <div className="faint">
                <Icon name="cache" size={12} /> {t('chat.cache')} {fmtPct((r.turn.cacheRead / (r.turn.input + r.turn.cacheRead + r.turn.cacheWrite)) * 100, 0)}
              </div>
              <BarGauge fill={(r.turn.cacheRead / (r.turn.input + r.turn.cacheRead + r.turn.cacheWrite)) * 100} tone="ok" label={t('chat.cache')} />
            </div>
          )}
          <div className="faint" style={{ marginTop: 4 }}>
            {t('measure.input')} {fmtTokens(r.turn.input)} · {t('measure.cache_read')} {fmtTokens(r.turn.cacheRead)} · {t('measure.cache_write')} {fmtTokens(r.turn.cacheWrite)} ·{' '}
            {t('measure.output')} {fmtTokens(r.turn.output)}
            {r.turn.reasoning > 0 ? ` (${t('measure.reasoning')} ${fmtTokens(r.turn.reasoning)})` : ''} · {r.requests} {t('recent.requests')}
          </div>
          {r.subagents.length > 0 && (
            <div className="faint">
              {t('recent.subagents')}: {r.subagents.map((s) => `${(s.agentId ?? '?').slice(0, 6)} ${fmtTokens(s.tokens)}`).join(' / ')}
            </div>
          )}
          {r.models.length > 1 && <div className="faint">{r.models.join(', ')}</div>}
        </>
      )}
      {!first && (
        <div className="faint num">
          {fmtTokens(r.turn.tokens)} · {r.turn.priced ? `${fmtMoney(r.turn.costNano, money)} ${t('common.equiv')}` : t('cal.unpriced')}
        </div>
      )}
    </div>
  );

  return (
    <section className="card" aria-labelledby="recent-h">
      <h2 id="recent-h">{t('recent.title')}</h2>
      {!data ? (
        <div className="faint">{error ? `${t('common.error')} · ${error}` : t('common.loading')}</div>
      ) : data.items.length === 0 ? (
        <div className="faint">{t('recent.none')}</div>
      ) : (
        data.items.map((r, i) => item(r, i === 0))
      )}
      <div className="faint" style={{ marginTop: 8 }}>
        {t('recent.source')} · {t('common.freshness')}: {data?.items[0]?.ingestedAtMs ? fmtAgo(data.items[0].ingestedAtMs, now) : '—'}
      </div>
      <div className="faint">{t('recent.liveNote')}</div>
    </section>
  );
}
