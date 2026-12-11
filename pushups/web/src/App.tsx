import { useCallback, useEffect, useMemo, useState } from 'react';
import { isLiveConfigured, type Api } from './lib/api';
import { createDemoApi } from './lib/demo';
import { createLiveApi } from './lib/live';
import { addMonths, firstDay, lastDay, monthOf, todayIn } from './lib/dates';
import type { Entry, MonthTotal, Profile } from './lib/types';
import type { Ctx } from './ctx';
import { Login } from './screens/Login';
import { Rating } from './screens/Rating';
import { AddEntry } from './screens/AddEntry';
import { MyMonth } from './screens/MyMonth';
import { Review } from './screens/Review';
import { More } from './screens/More';
import { Icon } from './components/Icon';

type Tab = 'rating' | 'add' | 'month' | 'review' | 'more';
const INVITE_KEY = 'pushups-invite';

export function App() {
  const api: Api = useMemo(() => (isLiveConfigured() ? createLiveApi() : createDemoApi()), []);
  const [me, setMe] = useState<Profile | null | undefined>(undefined);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [totals, setTotals] = useState<MonthTotal[]>([]);
  const [tab, setTab] = useState<Tab>('rating');
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Запрошення з посилання ?invite=… зберігаємо до входу.
  useEffect(() => {
    const code = new URLSearchParams(location.search).get('invite');
    if (code) {
      localStorage.setItem(INVITE_KEY, code);
      history.replaceState(null, '', location.pathname);
    }
  }, []);

  const today = todayIn(me?.timezone ?? 'Europe/Kyiv');
  const curMonth = monthOf(today);

  const reload = useCallback(async () => {
    const profile = await api.currentProfile();
    setMe(profile);
    if (!profile) return;
    const t = todayIn(profile.timezone);
    const [p, e, tt] = await Promise.all([
      api.profiles(),
      api.entries(firstDay(addMonths(monthOf(t), -1)), lastDay(monthOf(t))),
      api.monthTotals(),
    ]);
    setProfiles(p); setEntries(e); setTotals(tt);
  }, [api]);

  useEffect(() => {
    reload().catch((err) => { setMe(null); setToast({ kind: 'err', text: String(err.message ?? err) }); });
  }, [reload]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.kind === 'err' ? 6000 : 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const run = useCallback(async (action: () => Promise<unknown>, okText?: string) => {
    try {
      await action();
      await reload();
      if (okText) setToast({ kind: 'ok', text: okText });
      return true;
    } catch (err) {
      setToast({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
      return false;
    }
  }, [reload]);

  if (me === undefined) return <div className="center muted">Завантаження…</div>;

  if (!me) {
    return (
      <Login
        api={api}
        invite={localStorage.getItem(INVITE_KEY)}
        onSignedIn={async () => { localStorage.removeItem(INVITE_KEY); await reload(); }}
        error={toast?.kind === 'err' ? toast.text : null}
      />
    );
  }

  const ctx: Ctx = { api, me, profiles, entries, totals, today, curMonth, run, reload };
  const pending = entries.filter((e) => e.status === 'pending' && e.user_id !== me.id).length;
  const tabs: { id: Tab; label: string; icon: Parameters<typeof Icon>[0]['name']; badge?: number }[] = [
    { id: 'rating', label: 'Рейтинг', icon: 'trophy' },
    { id: 'add', label: 'Внести', icon: 'plus' },
    { id: 'month', label: 'Мій місяць', icon: 'calendar' },
    ...(me.is_admin ? [{ id: 'review' as Tab, label: 'Перевірка', icon: 'shield' as const, badge: pending }] : []),
    { id: 'more', label: 'Ще', icon: 'menu' },
  ];

  return (
    <div className="app">
      {api.mode === 'demo' && <div className="banner">Демо-режим: вигадані учасники, дані тільки в цьому браузері</div>}
      <main className="main">
        {tab === 'rating' && <Rating ctx={ctx} />}
        {tab === 'add' && <AddEntry ctx={ctx} />}
        {tab === 'month' && <MyMonth ctx={ctx} />}
        {tab === 'review' && me.is_admin && <Review ctx={ctx} />}
        {tab === 'more' && <More ctx={ctx} />}
      </main>
      {toast && <div className={`toast msg ${toast.kind}`} role="status">{toast.text}</div>}
      <nav className="nav" aria-label="Розділи">
        <div className="nav-in">
          {tabs.map((t) => (
            <button key={t.id} aria-current={tab === t.id ? 'page' : undefined} onClick={() => setTab(t.id)}>
              <Icon name={t.icon} />
              {t.label}
              {!!t.badge && <span className="badge">{t.badge}</span>}
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}
