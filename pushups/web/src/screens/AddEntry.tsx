import { useState } from 'react';
import type { Ctx } from '../ctx';
import { EntryRow } from '../components/EntryRow';
import { addDays, dayTitle } from '../lib/dates';
import { dayError, repsError, videoUrlError } from '../lib/rules';

export function AddEntry({ ctx }: { ctx: Ctx }) {
  const yesterday = addDays(ctx.today, -1);
  const [day, setDay] = useState(ctx.today);
  const [amount, setAmount] = useState('20');
  const [url, setUrl] = useState('');
  const [userId, setUserId] = useState(ctx.me.id);
  const [error, setError] = useState<string | null>(null);
  const isAdmin = ctx.me.is_admin;

  const n = Number(amount);
  const step = (d: number) => { setAmount(String(Math.max(0, (Number(amount) || 0) + d))); setError(null); };
  const dayEntries = ctx.entries.filter((e) => e.user_id === userId && e.day === day);
  const daySum = dayEntries.filter((e) => e.status !== 'rejected').reduce((a, e) => a + e.reps, 0);

  async function save() {
    const problem = repsError(n) ?? dayError(day, ctx.today, isAdmin) ?? videoUrlError(url);
    if (problem) { setError(problem); return; }
    setError(null);
    const ok = await ctx.run(
      () => ctx.api.addEntry({ reps: n, day, videoUrl: url, userId: userId === ctx.me.id ? undefined : userId }),
      `Записано ${n} за ${dayTitle(day)}. Скиньте відео в групу — адмін перевірить.`,
    );
    if (ok) setUrl('');
  }

  return (
    <>
      <div className="head">
        <div className="kicker">{isAdmin ? 'Адмін може вписати за будь-кого й за будь-який минулий день' : 'Можна вписати за сьогодні або за вчора'}</div>
        <h1>Новий підхід</h1>
      </div>
      <div className="stack">
        {isAdmin && (
          <div className="card grid2">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label className="lbl" htmlFor="who">Учасник</label>
              <select id="who" className="field" value={userId} onChange={(e) => setUserId(e.target.value)}>
                {ctx.profiles.filter((p) => p.is_active).map((p) => (
                  <option key={p.id} value={p.id}>{p.id === ctx.me.id ? `${p.display_name} (я)` : p.display_name}</option>
                ))}
              </select>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label className="lbl" htmlFor="day">День</label>
              <input id="day" type="date" className="field" max={ctx.today} value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
            </div>
          </div>
        )}
        {!isAdmin && (
          <div className="seg">
            <button aria-pressed={day === ctx.today} onClick={() => setDay(ctx.today)}>Сьогодні, {dayTitle(ctx.today)}</button>
            <button aria-pressed={day === yesterday} onClick={() => setDay(yesterday)}>Вчора, {dayTitle(yesterday)}</button>
          </div>
        )}

        <div className="card" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, padding: '18px 16px' }}>
          <label className="lbl" htmlFor="reps">Кількість повторів у підході</label>
          <div className="row" style={{ gap: 16 }}>
            <button className="round" aria-label="Мінус 5" onClick={() => step(-5)}>−5</button>
            <input id="reps" className="reps-input" inputMode="numeric" pattern="[0-9]*" value={amount}
              onChange={(e) => { setAmount(e.target.value.replace(/\D/g, '')); setError(null); }} />
            <button className="round" aria-label="Плюс 5" onClick={() => step(5)}>+5</button>
          </div>
          <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'center', gap: 8 }}>
            {[10, 15, 20, 25, 30, 40].map((v) => (
              <button key={v} className={`chip${n === v ? ' on' : ''}`} onClick={() => { setAmount(String(v)); setError(null); }}>{v}</button>
            ))}
          </div>
          <div className="muted" style={{ textAlign: 'center' }}>Підхід — від 5 повторів. Пробний повтор не вписуйте.</div>
        </div>

        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label className="lbl" htmlFor="url">Посилання на відео (необов'язково)</label>
          <input id="url" className="field" placeholder="https://t.me/…" value={url} onChange={(e) => setUrl(e.target.value)} />
          <span className="muted">У Telegram: затисніть своє відео → «Копіювати посилання».</span>
        </div>

        {error && <div className="msg err" role="alert">{error}</div>}
        <button className="btn primary" onClick={save}>Записати підхід</button>

        <div className="between" style={{ marginTop: 6 }}>
          <h2>{userId === ctx.me.id ? 'Ваші записи' : 'Записи'} за {dayTitle(day)}</h2>
          <span className="muted" style={{ fontWeight: 700 }}>разом {daySum}</span>
        </div>
        {dayEntries.length === 0 && <div className="card muted">Ще немає записів за цей день.</div>}
        {dayEntries.map((e) => <EntryRow key={e.id} ctx={ctx} entry={e} />)}
      </div>
    </>
  );
}
