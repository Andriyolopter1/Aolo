import type { Ctx } from '../ctx';
import { addMonths, dayNumber, daysInMonth, firstDay, monthTitle, weekdayMon0 } from '../lib/dates';
import { dailySums, monthStats, periodTotal, progress, rankingFromTotals, streak } from '../lib/stats';

const WD = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'];

export function MyMonth({ ctx }: { ctx: Ctx }) {
  const month = ctx.curMonth;
  const sums = dailySums(ctx.entries, ctx.me.id);
  const s = monthStats(sums, month);
  const prevTotal = periodTotal(sums, addMonths(month, -1), dayNumber(ctx.today));
  const change = progress(s.total, prevTotal);

  const lead = weekdayMon0(firstDay(month));
  const cells = Array.from({ length: daysInMonth(month) }, (_, i) => {
    const day = `${month}-${String(i + 1).padStart(2, '0')}`;
    const v = sums.get(day) ?? 0;
    const future = day > ctx.today;
    const cls = future ? 'future' : v >= 60 ? 'l3' : v >= 30 ? 'l2' : v > 0 ? 'l1' : '';
    return { day, d: i + 1, v, future, cls: `${cls}${day === ctx.today ? ' today' : ''}` };
  });

  const archive = [...new Set(ctx.totals.map((t) => t.month))]
    .filter((m) => m < month).sort().reverse()
    .map((m) => {
      const rows = rankingFromTotals(ctx.totals, ctx.profiles, m);
      const mine = rows.find((r) => r.profile.id === ctx.me.id);
      return { m, total: mine?.total ?? 0, place: mine?.place, count: rows.length };
    });

  return (
    <>
      <div className="head">
        <div className="kicker">Повтори за кожен день</div>
        <h1>{monthTitle(month)}</h1>
      </div>
      <div className="stack">
        <div className="card">
          <div className="cal" style={{ marginBottom: 6 }}>
            {WD.map((w) => <div key={w} className="wd">{w}</div>)}
          </div>
          <div className="cal">
            {Array.from({ length: lead }, (_, i) => <div key={`b${i}`} className="cell blank" />)}
            {cells.map((c) => (
              <div key={c.day} className={`cell ${c.cls}`} aria-label={`${c.d}: ${c.v} повторів`}>
                <span>{c.d}</span><span>{c.future ? '' : c.v || '–'}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="grid3">
          <div className="card stat"><span className="muted">Всього</span><span className="big">{s.total}</span></div>
          <div className="card stat"><span className="muted">Днів</span><span className="big">{s.days}</span></div>
          <div className="card stat"><span className="muted">Поспіль</span><span className="big">{streak(sums, ctx.today)}</span></div>
          <div className="card stat"><span className="muted">Кращий день</span><span className="big">{s.best}</span></div>
          <div className="card stat"><span className="muted">В середньому</span><span className="big">{s.avg}</span></div>
          <div className="card stat"><span className="muted">Проти мин. за {dayNumber(ctx.today)} дн.</span>
            <span className="big">{change === null ? '—' : `${change > 0 ? '+' : ''}${change}%`}</span></div>
        </div>

        <h2>Архів</h2>
        {archive.length === 0 && <div className="card muted">Закритих місяців ще немає.</div>}
        {archive.map((a) => (
          <div key={a.m} className="card between">
            <div className="stat">
              <strong>{monthTitle(a.m)}</strong>
              <span className="muted">Закрито{a.place ? ` · ${a.place} місце з ${a.count}` : ' · без записів'}</span>
            </div>
            <span className="big">{a.total}</span>
          </div>
        ))}
      </div>
    </>
  );
}
