// Демо-режим: усе зберігається в цьому браузері, вигадані учасники.
// Вмикається сам, коли не задано VITE_SUPABASE_URL — щоб сайт можна було
// подивитися без жодних налаштувань.
import type { Api } from './api';
import { addDays, firstDay, monthOf, todayIn } from './dates';
import { canChange, canReview, dayError, repsError, videoUrlError } from './rules';
import type { Entry, Invite, MonthTotal, Profile } from './types';

const KEY = 'pushups-demo-v1';
const TZ = 'Europe/Kyiv';
const ME = 'me';

interface Store { profiles: Profile[]; entries: Entry[]; invites: Invite[]; nextId: number; signedIn: boolean }

function seed(): Store {
  const names = ['Ви', 'Олег К.', 'Марта Л.', 'Ігор П.', 'Софія Д.', 'Денис Т.', 'Ірина В.', 'Тарас Г.'];
  const power = [1, 1.35, 1.15, 0.95, 1.05, 0.75, 0.6, 0.85];
  const profiles: Profile[] = names.map((n, i) => ({
    id: i === 0 ? ME : `p${i}`, display_name: n, timezone: TZ, is_admin: i <= 2, is_active: true,
  }));
  const today = todayIn(TZ);
  const entries: Entry[] = [];
  let id = 1;
  for (let back = 45; back >= 0; back--) {
    const day = addDays(today, -back);
    profiles.forEach((p, pi) => {
      if ((back * 7 + pi * 3) % 5 === 0 || (p.id === ME && back === 0)) return;
      const sets = 1 + ((back + pi) % 3);
      for (let s = 0; s < sets; s++) {
        const reps = Math.round((10 + ((back * 13 + pi * 7 + s * 5) % 20)) * power[pi]);
        if (reps < 5) continue;
        const recent = back <= 1;
        const status = recent && (back + s + pi) % 2 ? 'pending' : 'approved';
        entries.push({ id: id++, user_id: p.id, day, reps, status, video_url: null, reject_reason: null,
          created_by: p.id, created_at: `${day}T19:00:00Z`, verified_by: status === 'approved' ? 'p1' : null });
      }
    });
  }
  const rejected = entries.find((e) => e.user_id === 'p5' && e.day < firstDay(monthOf(today)));
  if (rejected) Object.assign(rejected, { status: 'rejected', reject_reason: 'На відео менше повторів' });
  return { profiles, entries, invites: [], nextId: id, signedIn: true };
}

export function createDemoApi(): Api {
  let store: Store;
  try { store = JSON.parse(localStorage.getItem(KEY) ?? '') as Store; } catch { store = seed(); }
  if (!store?.profiles) store = seed();
  const save = () => localStorage.setItem(KEY, JSON.stringify(store));
  save();

  const me = () => store.profiles.find((p) => p.id === ME)!;
  const today = () => todayIn(me().timezone);
  const find = (id: number) => {
    const e = store.entries.find((x) => x.id === id);
    if (!e) throw new Error('Запис не знайдено');
    return e;
  };
  const fail = (msg: string | null) => { if (msg) throw new Error(msg); };
  const tick = () => new Promise((r) => setTimeout(r, 60));

  return {
    mode: 'demo',
    async currentProfile() { return store.signedIn ? { ...me() } : null; },
    async signInWithTelegram() { store.signedIn = true; save(); },
    async signOut() { store.signedIn = false; save(); },
    async profiles() { return store.profiles.map((p) => ({ ...p })); },
    async entries(from, to) { return store.entries.filter((e) => e.day >= from && e.day <= to).map((e) => ({ ...e })); },
    async monthTotals() {
      const map = new Map<string, MonthTotal & { set: Set<string> }>();
      for (const e of store.entries) {
        if (e.status === 'rejected') continue;
        const k = `${monthOf(e.day)}|${e.user_id}`;
        const t = map.get(k) ?? { month: monthOf(e.day), user_id: e.user_id, total: 0, days: 0, set: new Set<string>() };
        t.total += e.reps; t.set.add(e.day); t.days = t.set.size;
        map.set(k, t);
      }
      return [...map.values()].map(({ set: _set, ...t }) => t);
    },
    async addEntry(e) {
      await tick();
      const target = e.userId ?? ME;
      if (target !== ME && !me().is_admin) fail('Вносити за інших можуть тільки адміни');
      fail(repsError(e.reps)); fail(dayError(e.day, today(), me().is_admin)); fail(videoUrlError(e.videoUrl ?? ''));
      store.entries.push({ id: store.nextId++, user_id: target, day: e.day, reps: e.reps, status: 'pending',
        video_url: e.videoUrl?.trim() || null, reject_reason: null, created_by: ME,
        created_at: new Date().toISOString(), verified_by: null });
      save();
    },
    async updateEntry(id, reps, videoUrl) {
      await tick();
      const e = find(id);
      if (!canChange(e, me(), today())) fail('Цей запис уже не можна змінити');
      fail(repsError(reps)); fail(videoUrlError(videoUrl));
      e.reps = reps; e.video_url = videoUrl.trim() || null; save();
    },
    async deleteEntry(id) {
      await tick();
      if (!canChange(find(id), me(), today())) fail('Цей запис уже не можна видалити');
      store.entries = store.entries.filter((e) => e.id !== id); save();
    },
    async setStatus(id, status, reason) {
      await tick();
      const e = find(id);
      if (!canReview(e, me())) fail(e.user_id === ME ? 'Свої записи перевіряє інший адмін' : 'Перевіряти можуть тільки адміни');
      e.status = status;
      e.reject_reason = status === 'rejected' ? reason?.trim() || null : null;
      e.verified_by = status === 'pending' ? null : ME;
      save();
    },
    async updateMyProfile(name, timezone) {
      Object.assign(me(), { display_name: name.trim().slice(0, 40) || me().display_name, timezone }); save();
    },
    async setMemberFlags(userId, isAdmin, isActive) {
      const p = store.profiles.find((x) => x.id === userId)!;
      const was = { ...p };
      Object.assign(p, { is_admin: isAdmin, is_active: isActive });
      if (!store.profiles.some((x) => x.is_admin && x.is_active)) {
        Object.assign(p, was);
        fail('Має лишитися хоча б один адмін');
      }
      save();
    },
    async invites() { return store.invites.map((i) => ({ ...i })); },
    async createInvite(days, maxUses) {
      const inv: Invite = {
        code: Math.random().toString(16).slice(2, 18), created_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + days * 86400000).toISOString(), max_uses: maxUses, uses: 0, revoked: false,
      };
      store.invites.unshift(inv); save();
      return inv;
    },
    async revokeInvite(code) { const i = store.invites.find((x) => x.code === code); if (i) i.revoked = true; save(); },
  };
}

export function resetDemo() { localStorage.removeItem(KEY); }
