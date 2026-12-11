import { useState } from 'react';
import type { Ctx } from '../ctx';
import { canChange } from '../lib/rules';
import type { Entry } from '../lib/types';

export const STATUS_LABEL = { pending: 'чекає перевірки', approved: 'зараховано', rejected: 'не зараховано' } as const;

/** Один запис: кількість, статус, посилання; зміна й видалення — якщо дозволено. */
export function EntryRow({ ctx, entry }: { ctx: Ctx; entry: Entry }) {
  const [editing, setEditing] = useState(false);
  const [reps, setReps] = useState(String(entry.reps));
  const [url, setUrl] = useState(entry.video_url ?? '');
  const editable = canChange(entry, ctx.me, ctx.today);

  if (editing) {
    return (
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <label className="lbl" htmlFor={`r${entry.id}`}>Повтори</label>
        <input id={`r${entry.id}`} className="field" inputMode="numeric" value={reps} onChange={(e) => setReps(e.target.value)} />
        <label className="lbl" htmlFor={`u${entry.id}`}>Посилання на відео</label>
        <input id={`u${entry.id}`} className="field" placeholder="https://t.me/…" value={url} onChange={(e) => setUrl(e.target.value)} />
        <div className="grid2">
          <button className="btn ok small" onClick={async () => {
            if (await ctx.run(() => ctx.api.updateEntry(entry.id, Number(reps), url), 'Запис змінено')) setEditing(false);
          }}>Зберегти</button>
          <button className="btn ghost small" onClick={() => setEditing(false)}>Скасувати</button>
        </div>
      </div>
    );
  }

  return (
    <div className="card" style={{ padding: '10px 12px 10px 14px' }}>
      <div className="row">
        <span className="big" style={{ width: 48 }}>{entry.reps}</span>
        <span className={`pill ${entry.status}`}>{STATUS_LABEL[entry.status]}</span>
        <span className="grow" />
        {editable && (
          <>
            <button className="btn ghost small" onClick={() => setEditing(true)}>Змінити</button>
            <button className="btn ghost small bad" onClick={() => {
              if (confirm('Видалити цей запис?')) ctx.run(() => ctx.api.deleteEntry(entry.id), 'Запис видалено');
            }}>Видалити</button>
          </>
        )}
      </div>
      {entry.reject_reason && <div className="muted" style={{ marginTop: 6 }}>Причина: {entry.reject_reason}</div>}
      {entry.video_url && <div style={{ marginTop: 6, fontSize: 13 }}><a href={entry.video_url} target="_blank" rel="noreferrer">Відео в Telegram</a></div>}
    </div>
  );
}
