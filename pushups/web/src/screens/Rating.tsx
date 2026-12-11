import { useState } from 'react';
import type { Ctx } from '../ctx';
import { Icon } from '../components/Icon';
import { addMonths, dayNumber, daysInMonth, monthTitle } from '../lib/dates';

const prevMonthShort = (m: string) => monthTitle(m).split(' ')[0].toLowerCase().slice(0, 4) + '.';
import { dailySums, nominations, periodTotal, progress, ranking, rankingFromTotals } from '../lib/stats';

export function Rating({ ctx }: { ctx: Ctx }) {
  const [month, setMonth] = useState(ctx.curMonth);
  const prevMonth = addMonths(ctx.curMonth, -1);
  const isCurrent = month === ctx.curMonth;
  const rows = month >= prevMonth
    ? ranking(ctx.entries, ctx.profiles, month)
    : rankingFromTotals(ctx.totals, ctx.profiles, month);
  const mine = rows.find((r) => r.profile.id === ctx.me.id);
  // Поточний місяць порівнюємо з тим самим періодом минулого, закриті — цілком.
  const myPrev = isCurrent
    ? periodTotal(dailySums(ctx.entries, ctx.me.id), prevMonth, dayNumber(ctx.today))
    : ctx.totals.find((t) => t.month === addMonths(month, -1) && t.user_id === ctx.me.id)?.total ?? 0;
  const change = progress(mine?.total ?? 0, myPrev);
  const oldest = ctx.totals.reduce((m, t) => (t.month < m ? t.month : m), ctx.curMonth);
  const noms = isCurrent ? [] : nominations(ctx.totals, ctx.profiles, month, addMonths(month, -1));

  return (
    <>
      <div className="head">
        <div className="between">
          <button className="btn ghost small" aria-label="Попередній місяць" disabled={month <= oldest}
            onClick={() => setMonth(addMonths(month, -1))}><Icon name="chevL" size={18} /></button>
          <div className="kicker" style={{ textAlign: 'center' }}>
            {monthTitle(month)}{isCurrent ? ` · день ${dayNumber(ctx.today)} з ${daysInMonth(month)}` : ' · закрито'}
          </div>
          <button className="btn ghost small" aria-label="Наступний місяць" disabled={isCurrent}
            onClick={() => setMonth(addMonths(month, 1))}><Icon name="chevR" size={18} /></button>
        </div>
        <h1>{isCurrent ? 'Рейтинг місяця' : 'Підсумки місяця'}</h1>
      </div>
      <div className="stack">
        {mine && (
          <div className="dark">
            <div className="row" style={{ alignItems: 'baseline', gap: 8 }}>
              <span className="muted">Ваше місце</span>
              <span style={{ fontFamily: 'Unbounded, sans-serif', fontSize: 30, fontWeight: 700 }}>{mine.place}</span>
              <span className="muted">з {rows.length}</span>
            </div>
            <div className="grid3">
              <div className="stat"><span className="muted">Всього</span><span className="big">{mine.total}</span></div>
              <div className="stat"><span className="muted">Днів</span><span className="big">{mine.days}</span></div>
              <div className="stat"><span className="muted">{isCurrent ? `Проти 1–${dayNumber(ctx.today)} ${prevMonthShort(prevMonth)}` : 'Проти мин. місяця'}</span>
                <span className="big">{change === null ? '—' : `${change > 0 ? '+' : ''}${change}%`}</span></div>
            </div>
          </div>
        )}

        {noms.length > 0 && (
          <div className="card">
            <h2 style={{ marginTop: 0 }}>Номінації</h2>
            {noms.map((n) => (
              <div key={n.title} className="between" style={{ marginTop: 10 }}>
                <div className="stat"><span className="muted">{n.title}</span><strong>{n.name}</strong></div>
                <span className="big">{n.value}</span>
              </div>
            ))}
          </div>
        )}

        {rows.length === 0 && <div className="card muted">У цьому місяці ще немає записів.</div>}
        {rows.map((r) => (
          <div key={r.profile.id} className={`card row${r.profile.id === ctx.me.id ? ' me-row' : ''}`}>
            <div className={`place${r.place === 1 && r.total ? ' first' : ''}`}>{r.place}</div>
            <div className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div className="row" style={{ gap: 6 }}>
                <strong>{r.profile.display_name}</strong>
                {r.pending > 0 && <span className="pill pending">{r.pending} чекає</span>}
              </div>
              <div className="bar"><i style={{ width: `${r.pct}%` }} /></div>
            </div>
            <div className="stat" style={{ alignItems: 'flex-end' }}>
              <span className="big">{r.total}</span>
              <span className="muted">{r.days} дн.</span>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
