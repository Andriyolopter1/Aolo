import { useEffect, useState } from 'react';
import type { Ctx } from '../ctx';
import { resetDemo } from '../lib/demo';
import { RULES } from '../lib/rules';
import { toCsv } from '../lib/stats';
import type { Invite } from '../lib/types';

const ZONES = ['Europe/Kyiv', 'Europe/Warsaw', 'Europe/Berlin', 'Europe/Prague', 'Europe/London', 'Europe/Lisbon',
  'Europe/Istanbul', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'America/Toronto', 'Asia/Dubai'];

export function More({ ctx }: { ctx: Ctx }) {
  return (
    <>
      <div className="head"><h1>Ще</h1></div>
      <div className="stack">
        <ProfileCard ctx={ctx} />
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Правила</h2>
          <ol className="rules" style={{ paddingLeft: 20, marginBottom: 0 }}>{RULES.map((r) => <li key={r}>{r}</li>)}</ol>
        </div>
        {ctx.me.is_admin && <InvitesCard ctx={ctx} />}
        {ctx.me.is_admin && <MembersCard ctx={ctx} />}
        {ctx.me.is_admin && (
          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <h2 style={{ marginTop: 0 }}>Резервна копія</h2>
            <span className="muted">Таблиця всіх записів за поточний і минулий місяць — відкривається в Excel чи Google Таблицях. Робіть раз на місяць.</span>
            <button className="btn ghost" onClick={() => download(ctx)}>Завантажити CSV</button>
          </div>
        )}
        <button className="btn ghost" onClick={() => ctx.run(() => ctx.api.signOut())}>Вийти</button>
        {ctx.api.mode === 'demo' && (
          <button className="btn ghost bad" onClick={() => { resetDemo(); location.reload(); }}>Скинути демо-дані</button>
        )}
      </div>
    </>
  );
}

function download(ctx: Ctx) {
  const blob = new Blob([toCsv(ctx.entries, ctx.profiles)], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `vidzhymannia-${ctx.curMonth}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function ProfileCard({ ctx }: { ctx: Ctx }) {
  const [name, setName] = useState(ctx.me.display_name);
  const [tz, setTz] = useState(ctx.me.timezone);
  const zones = ZONES.includes(tz) ? ZONES : [tz, ...ZONES];
  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <h2 style={{ marginTop: 0 }}>Профіль{ctx.me.is_admin ? ' · адмін' : ''}</h2>
      <label className="lbl" htmlFor="name">Ім'я в рейтингу</label>
      <input id="name" className="field" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
      <label className="lbl" htmlFor="tz">Де ви зараз (часовий пояс)</label>
      <select id="tz" className="field" value={tz} onChange={(e) => setTz(e.target.value)}>
        {zones.map((z) => <option key={z} value={z}>{z.replace('_', ' ')}</option>)}
      </select>
      <span className="muted">Від цього залежить, коли для вас закінчується день.</span>
      <button className="btn ok small" disabled={!name.trim()}
        onClick={() => ctx.run(() => ctx.api.updateMyProfile(name, tz), 'Профіль збережено')}>Зберегти</button>
    </div>
  );
}

function InvitesCard({ ctx }: { ctx: Ctx }) {
  const [list, setList] = useState<Invite[]>([]);
  const load = () => ctx.api.invites().then(setList).catch(() => setList([]));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const link = (code: string) => `${location.origin}${location.pathname}?invite=${code}`;
  const now = new Date().toISOString();

  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <h2 style={{ marginTop: 0 }}>Запрошення</h2>
      <span className="muted">Посилання діє 14 днів і до 30 входів. Надішліть його в групу.</span>
      <button className="btn ok small" onClick={async () => {
        const ok = await ctx.run(async () => {
          const inv = await ctx.api.createInvite(14, 30);
          await navigator.clipboard?.writeText(link(inv.code)).catch(() => undefined);
        }, 'Посилання створено і скопійовано');
        if (ok) load();
      }}>Нове посилання</button>
      {list.map((i) => {
        const active = !i.revoked && i.expires_at > now && i.uses < i.max_uses;
        return (
          <div key={i.code} className="between" style={{ borderTop: '1px solid var(--line)', paddingTop: 8 }}>
            <div className="stat grow">
              <span style={{ fontSize: 13, wordBreak: 'break-all' }}>{link(i.code)}</span>
              <span className="muted">{active ? `входів ${i.uses}/${i.max_uses} · до ${i.expires_at.slice(0, 10)}` : 'не діє'}</span>
            </div>
            {active && <>
              <button className="btn ghost small" onClick={() => navigator.clipboard?.writeText(link(i.code))}>Копія</button>
              <button className="btn ghost small bad" onClick={async () => { if (await ctx.run(() => ctx.api.revokeInvite(i.code), 'Відкликано')) load(); }}>Відкликати</button>
            </>}
          </div>
        );
      })}
    </div>
  );
}

function MembersCard({ ctx }: { ctx: Ctx }) {
  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <h2 style={{ marginTop: 0 }}>Учасники ({ctx.profiles.filter((p) => p.is_active).length})</h2>
      {ctx.profiles.map((p) => (
        <div key={p.id} className="between" style={{ borderTop: '1px solid var(--line)', paddingTop: 8 }}>
          <div className="stat grow">
            <strong>{p.display_name}</strong>
            <span className="muted">{[p.is_admin && 'адмін', !p.is_active && 'вимкнено'].filter(Boolean).join(' · ') || 'учасник'}</span>
          </div>
          <button className="btn ghost small" disabled={!p.is_active}
            onClick={() => ctx.run(() => ctx.api.setMemberFlags(p.id, !p.is_admin, p.is_active), 'Збережено')}>
            {p.is_admin ? 'Зняти адміна' : 'Зробити адміном'}</button>
          {p.id !== ctx.me.id && (
            <button className={`btn ghost small${p.is_active ? ' bad' : ''}`}
              onClick={() => {
                if (!p.is_active || confirm(`Вимкнути доступ для ${p.display_name}? Записи залишаться в архіві.`)) {
                  ctx.run(() => ctx.api.setMemberFlags(p.id, p.is_active ? false : p.is_admin, !p.is_active), 'Збережено');
                }
              }}>{p.is_active ? 'Вимкнути' : 'Повернути'}</button>
          )}
        </div>
      ))}
    </div>
  );
}
