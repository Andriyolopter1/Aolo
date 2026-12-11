import { useState } from 'react';
import { nameOf, type Ctx } from '../ctx';
import { STATUS_LABEL } from '../components/EntryRow';
import { dayTitle } from '../lib/dates';
import { canReview } from '../lib/rules';
import type { Entry } from '../lib/types';

const REASONS = ['На відео менше повторів', 'Немає відео', 'Техніка не зараховується'];

export function Review({ ctx }: { ctx: Ctx }) {
  const [showAll, setShowAll] = useState(false);
  const list = ctx.entries
    .filter((e) => (showAll ? e.status !== 'pending' : e.status === 'pending'))
    .sort((a, b) => b.day.localeCompare(a.day) || b.id - a.id)
    .slice(0, showAll ? 60 : undefined);
  const pendingOthers = ctx.entries.filter((e) => e.status === 'pending' && canReview(e, ctx.me)).length;

  return (
    <>
      <div className="head">
        <div className="kicker">Бачать тільки адміни</div>
        <h1>Перевірка</h1>
      </div>
      <div className="stack">
        <div className="seg">
          <button aria-pressed={!showAll} onClick={() => setShowAll(false)}>Чекають ({pendingOthers})</button>
          <button aria-pressed={showAll} onClick={() => setShowAll(true)}>Уже перевірені</button>
        </div>
        {list.length === 0 && <div className="msg ok">{showAll ? 'Ще нічого не перевірено.' : 'Усе перевірено.'}</div>}
        {list.map((e) => <ReviewCard key={e.id} ctx={ctx} entry={e} />)}
      </div>
    </>
  );
}

function ReviewCard({ ctx, entry }: { ctx: Ctx; entry: Entry }) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const allowed = canReview(entry, ctx.me);

  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="between">
        <div className="stat">
          <strong>{nameOf(ctx, entry.user_id)}</strong>
          <span className="muted">
            {dayTitle(entry.day)} · {entry.video_url
              ? <a href={entry.video_url} target="_blank" rel="noreferrer">відкрити відео</a>
              : 'відео шукати в групі'}
          </span>
        </div>
        <span className="big" style={{ fontSize: 22 }}>{entry.reps}</span>
      </div>
      {entry.status !== 'pending' && (
        <div className="row">
          <span className={`pill ${entry.status}`}>{STATUS_LABEL[entry.status]}</span>
          {entry.verified_by && <span className="muted">— {nameOf(ctx, entry.verified_by)}</span>}
          {entry.reject_reason && <span className="muted">· {entry.reject_reason}</span>}
        </div>
      )}
      {!allowed && <div className="muted">Свій запис — перевіряє інший адмін.</div>}

      {allowed && !rejecting && (
        <div className="grid2">
          {entry.status !== 'approved'
            ? <button className="btn ok" onClick={() => ctx.run(() => ctx.api.setStatus(entry.id, 'approved'), 'Зараховано')}>Зарахувати</button>
            : <button className="btn ghost" onClick={() => ctx.run(() => ctx.api.setStatus(entry.id, 'pending'), 'Повернуто в «чекає»')}>Скасувати</button>}
          {entry.status !== 'rejected'
            ? <button className="btn ghost bad" onClick={() => setRejecting(true)}>Відхилити</button>
            : <button className="btn ghost" onClick={() => ctx.run(() => ctx.api.setStatus(entry.id, 'pending'), 'Повернуто в «чекає»')}>Скасувати</button>}
        </div>
      )}

      {allowed && rejecting && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <label className="lbl" htmlFor={`why${entry.id}`}>Причина (побачить учасник)</label>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
            {REASONS.map((r) => <button key={r} className={`chip${reason === r ? ' on' : ''}`} onClick={() => setReason(r)}>{r}</button>)}
          </div>
          <input id={`why${entry.id}`} className="field" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="grid2">
            <button className="btn ghost bad" onClick={async () => {
              if (await ctx.run(() => ctx.api.setStatus(entry.id, 'rejected', reason), 'Відхилено')) setRejecting(false);
            }}>Відхилити</button>
            <button className="btn ghost" onClick={() => setRejecting(false)}>Назад</button>
          </div>
        </div>
      )}
    </div>
  );
}
