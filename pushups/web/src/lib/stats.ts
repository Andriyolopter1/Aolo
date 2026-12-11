import { addDays, monthOf } from './dates';
import type { Day, Entry, Month, MonthTotal, Profile } from './types';

export const counts = (e: Entry) => e.status !== 'rejected';

export interface RankRow {
  profile: Profile;
  total: number;
  days: number;
  pending: number;
  place: number;
  pct: number;
}

/** Рейтинг місяця: сума (без відхилених), за рівної суми вище той, у кого більше днів. Повний збіг — однакове місце. */
export function ranking(entries: Entry[], profiles: Profile[], month: Month): RankRow[] {
  const byUser = new Map<string, { total: number; days: Set<Day>; pending: number }>();
  for (const e of entries) {
    if (monthOf(e.day) !== month || !counts(e)) continue;
    const s = byUser.get(e.user_id) ?? { total: 0, days: new Set<Day>(), pending: 0 };
    s.total += e.reps;
    s.days.add(e.day);
    if (e.status === 'pending') s.pending++;
    byUser.set(e.user_id, s);
  }
  const rows = profiles
    .filter((p) => p.is_active || byUser.has(p.id))
    .map((p) => {
      const s = byUser.get(p.id);
      return { profile: p, total: s?.total ?? 0, days: s?.days.size ?? 0, pending: s?.pending ?? 0, place: 0, pct: 0 };
    })
    .sort((a, b) => b.total - a.total || b.days - a.days
      || a.profile.display_name.localeCompare(b.profile.display_name, 'uk'));
  const max = rows[0]?.total || 1;
  rows.forEach((r, i) => {
    const prev = rows[i - 1];
    r.place = prev && prev.total === r.total && prev.days === r.days ? prev.place : i + 1;
    r.pct = r.total ? Math.max(3, Math.round((r.total / max) * 100)) : 0;
  });
  return rows;
}

export function dailySums(entries: Entry[], userId: string): Map<Day, number> {
  const sums = new Map<Day, number>();
  for (const e of entries) {
    if (e.user_id !== userId || !counts(e)) continue;
    sums.set(e.day, (sums.get(e.day) ?? 0) + e.reps);
  }
  return sums;
}

/** Днів поспіль з підходами. Якщо сьогодні ще нічого — серія не обривається, рахуємо від учора. */
export function streak(sums: Map<Day, number>, today: Day): number {
  let day = sums.get(today) ? today : addDays(today, -1);
  let n = 0;
  while (sums.get(day)) { n++; day = addDays(day, -1); }
  return n;
}

export function monthStats(sums: Map<Day, number>, month: Month) {
  const vals = [...sums].filter(([d]) => monthOf(d) === month).map(([, v]) => v);
  const total = vals.reduce((a, b) => a + b, 0);
  return {
    total,
    days: vals.length,
    best: vals.length ? Math.max(...vals) : 0,
    avg: vals.length ? Math.round(total / vals.length) : 0,
  };
}

/** Зміна у відсотках проти попереднього місяця; null — якщо порівнювати нема з чим. */
export function progress(current: number, previous: number): number | null {
  if (!previous) return null;
  return Math.round(((current - previous) / previous) * 100);
}

export interface Nomination { title: string; name: string; value: string }

/** Номінації закритого місяця: не тільки «найбільша сума». */
export function nominations(totals: MonthTotal[], profiles: Profile[], month: Month, prevMonth: Month): Nomination[] {
  const name = (id: string) => profiles.find((p) => p.id === id)?.display_name ?? '—';
  const cur = totals.filter((t) => t.month === month && t.total > 0);
  if (!cur.length) return [];
  const out: Nomination[] = [];
  const top = [...cur].sort((a, b) => b.total - a.total)[0];
  out.push({ title: 'Найбільше повторів', name: name(top.user_id), value: String(top.total) });
  const most = [...cur].sort((a, b) => b.days - a.days || b.total - a.total)[0];
  out.push({ title: 'Найбільше днів', name: name(most.user_id), value: `${most.days} дн.` });
  const prev = new Map(totals.filter((t) => t.month === prevMonth).map((t) => [t.user_id, t.total]));
  const growth = cur
    .map((t) => ({ t, p: progress(t.total, prev.get(t.user_id) ?? 0) }))
    .filter((x): x is { t: MonthTotal; p: number } => x.p !== null && x.p > 0)
    .sort((a, b) => b.p - a.p)[0];
  if (growth) out.push({ title: 'Найкращий прогрес', name: name(growth.t.user_id), value: `+${growth.p}%` });
  return out;
}

/** CSV для резервної копії (відкривається в Excel / Google Таблицях). */
export function toCsv(entries: Entry[], profiles: Profile[]): string {
  const name = (id: string) => profiles.find((p) => p.id === id)?.display_name ?? id;
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['Дата', 'Учасник', 'Повтори', 'Статус', 'Причина', 'Відео', 'Внесено', 'Перевірив'];
  const label = { pending: 'чекає', approved: 'зараховано', rejected: 'не зараховано' } as const;
  const rows = [...entries]
    .sort((a, b) => a.day.localeCompare(b.day) || a.id - b.id)
    .map((e) => [e.day, name(e.user_id), e.reps, label[e.status], e.reject_reason, e.video_url,
      e.created_at, e.verified_by ? name(e.verified_by) : ''].map(esc).join(','));
  return '﻿' + [head.map(esc).join(','), ...rows].join('\n');
}

/** Рейтинг давнього місяця з готових підсумків (без окремих записів). */
export function rankingFromTotals(totals: MonthTotal[], profiles: Profile[], month: Month): RankRow[] {
  const rows = totals
    .filter((t) => t.month === month && t.total > 0)
    .map((t) => ({
      profile: profiles.find((p) => p.id === t.user_id)
        ?? { id: t.user_id, display_name: '—', timezone: '', is_admin: false, is_active: false },
      total: t.total, days: t.days, pending: 0, place: 0, pct: 0,
    }))
    .sort((a, b) => b.total - a.total || b.days - a.days);
  const max = rows[0]?.total || 1;
  rows.forEach((r, i) => {
    const prev = rows[i - 1];
    r.place = prev && prev.total === r.total && prev.days === r.days ? prev.place : i + 1;
    r.pct = Math.max(3, Math.round((r.total / max) * 100));
  });
  return rows;
}

/** Сума за перші `uptoDay` днів місяця — щоб посеред місяця порівнювати рівні періоди. */
export function periodTotal(sums: Map<Day, number>, month: Month, uptoDay: number): number {
  let total = 0;
  for (const [d, v] of sums) if (monthOf(d) === month && Number(d.slice(8, 10)) <= uptoDay) total += v;
  return total;
}
