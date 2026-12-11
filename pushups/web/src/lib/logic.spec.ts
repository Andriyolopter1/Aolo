import { describe, expect, it } from 'vitest';
import { addDays, addMonths, daysInMonth, todayIn, weekdayMon0, dayTitle } from './dates';
import { canChange, canReview, dayError, repsError, videoUrlError } from './rules';
import { dailySums, monthStats, nominations, periodTotal, progress, ranking, streak, toCsv } from './stats';
import type { Entry, Profile } from './types';
import { createHash, createHmac } from 'node:crypto';
import { dataCheckString, telegramHash, verifyTelegramAuth } from '../../../supabase/functions/telegram-auth/telegram';

const P = (id: string, name: string, admin = false, active = true): Profile =>
  ({ id, display_name: name, timezone: 'Europe/Kyiv', is_admin: admin, is_active: active });
let nextId = 1;
const E = (user_id: string, day: string, reps: number, status: Entry['status'] = 'pending'): Entry =>
  ({ id: nextId++, user_id, day, reps, status, video_url: null, reject_reason: null,
     created_by: user_id, created_at: '', verified_by: null });

describe('дати', () => {
  it('межа дня залежить від часового поясу', () => {
    const t = new Date('2026-12-31T22:30:00Z'); // у Києві вже 1 січня
    expect(todayIn('Europe/Kyiv', t)).toBe('2027-01-01');
    expect(todayIn('Europe/London', t)).toBe('2026-12-31');
  });
  it('арифметика днів і місяців', () => {
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
    expect(addMonths('2027-01', -1)).toBe('2026-12');
    expect(daysInMonth('2028-02')).toBe(29);
    expect(weekdayMon0('2026-12-01')).toBe(1); // вівторок
    expect(dayTitle('2026-12-09')).toBe('9 грудня');
  });
});

describe('правила', () => {
  it('кількість повторів', () => {
    expect(repsError(4)).toMatch('від 5');
    expect(repsError(5)).toBeNull();
    expect(repsError(200)).toBeNull();
    expect(repsError(201)).toMatch('200');
    expect(repsError(7.5)).not.toBeNull();
  });
  it('сьогодні або вчора; 1-го можна за останній день попереднього місяця', () => {
    expect(dayError('2027-01-01', '2027-01-01', false)).toBeNull();
    expect(dayError('2026-12-31', '2027-01-01', false)).toBeNull();
    expect(dayError('2026-12-30', '2027-01-01', false)).toMatch('сьогодні або за вчора');
    expect(dayError('2027-01-02', '2027-01-01', false)).toMatch('майбутній');
    expect(dayError('2026-11-15', '2027-01-01', true)).toBeNull();
  });
  it('посилання на відео — тільки Telegram', () => {
    expect(videoUrlError('')).toBeNull();
    expect(videoUrlError('https://t.me/c/123/45')).toBeNull();
    expect(videoUrlError('http://example.com')).not.toBeNull();
  });
  it('хто може змінювати й перевіряти', () => {
    const me = P('a', 'А'); const admin = P('b', 'Б', true);
    const mine = E('a', '2027-01-01', 10);
    expect(canChange(mine, me, '2027-01-01')).toBe(true);
    expect(canChange({ ...mine, status: 'approved' }, me, '2027-01-01')).toBe(false);
    expect(canChange(mine, me, '2027-01-03')).toBe(false);
    expect(canChange(E('b', '2027-01-01', 10), me, '2027-01-01')).toBe(false);
    expect(canReview(mine, admin)).toBe(true);
    expect(canReview(E('b', '2027-01-01', 10), admin)).toBe(false);
    expect(canReview(mine, me)).toBe(false);
  });
});

describe('підрахунки', () => {
  const people = [P('a', 'Аня'), P('b', 'Богдан'), P('c', 'Вова'), P('x', 'Вийшов', false, false)];
  const entries = [
    E('a', '2027-01-01', 20, 'approved'), E('a', '2027-01-02', 30),
    E('b', '2027-01-01', 50, 'approved'), E('b', '2027-01-02', 100, 'rejected'),
    E('c', '2027-01-03', 25), E('c', '2026-12-31', 99, 'approved'),
  ];
  it('рейтинг: без відхилених, за рівної суми вище той, хто мав більше днів, вимкнені без записів не показуються', () => {
    const r = ranking(entries, people, '2027-01');
    expect(r.map((x) => [x.profile.display_name, x.total, x.place])).toEqual([
      ['Аня', 50, 1], ['Богдан', 50, 2], ['Вова', 25, 3],
    ]);
    expect(r[0].days).toBe(2);
    const tie = ranking([E('a', '2027-01-01', 10), E('b', '2027-01-01', 10)], people, '2027-01');
    expect(tie.map((x) => x.place)).toEqual([1, 1, 3]);
    expect(r[0].pending).toBe(1);
  });
  it('серія днів і статистика місяця', () => {
    const sums = dailySums([...entries, E('a', '2026-12-31', 10)], 'a');
    expect(streak(sums, '2027-01-02')).toBe(3);
    expect(streak(sums, '2027-01-03')).toBe(3); // сьогодні ще не вносила — серія не обривається
    expect(streak(sums, '2027-01-04')).toBe(0);
    expect(monthStats(sums, '2027-01')).toEqual({ total: 50, days: 2, best: 30, avg: 25 });
    expect(periodTotal(sums, '2027-01', 1)).toBe(20);
    expect(periodTotal(sums, '2026-12', 31)).toBe(10);
  });
  it('прогрес і номінації', () => {
    expect(progress(120, 100)).toBe(20);
    expect(progress(50, 0)).toBeNull();
    const totals = [
      { month: '2027-01', user_id: 'a', total: 300, days: 20 },
      { month: '2027-01', user_id: 'b', total: 400, days: 10 },
      { month: '2026-12', user_id: 'a', total: 100, days: 5 },
      { month: '2026-12', user_id: 'b', total: 390, days: 9 },
    ];
    expect(nominations(totals, people, '2027-01', '2026-12')).toEqual([
      { title: 'Найбільше повторів', name: 'Богдан', value: '400' },
      { title: 'Найбільше днів', name: 'Аня', value: '20 дн.' },
      { title: 'Найкращий прогрес', name: 'Аня', value: '+200%' },
    ]);
  });
  it('CSV екранує лапки', () => {
    const csv = toCsv([{ ...E('a', '2027-01-01', 10, 'rejected'), reject_reason: 'не "10"' }], people);
    expect(csv).toContain('"не ""10"""');
    expect(csv.startsWith('﻿"Дата"')).toBe(true);
  });
});

describe('вхід через Telegram', () => {
  const token = '123456:TEST-TOKEN';
  it('приймає справжній підпис і відхиляє підроблений або старий', async () => {
    const data = { id: 42, first_name: 'Олег', username: 'oleg', auth_date: 1_800_000_000, hash: '' };
    data.hash = await telegramHash(data, token);
    // Незалежна перевірка алгоритмом із документації Telegram.
    const secret = createHash('sha256').update(token).digest();
    expect(data.hash).toBe(createHmac('sha256', secret)
      .update('auth_date=1800000000\nfirst_name=Олег\nid=42\nusername=oleg').digest('hex'));
    expect(dataCheckString(data)).toBe('auth_date=1800000000\nfirst_name=Олег\nid=42\nusername=oleg');
    expect(await verifyTelegramAuth(data, token, 1_800_000_100)).toBeNull();
    expect(await verifyTelegramAuth({ ...data, id: 43 }, token, 1_800_000_100)).toMatch('Підпис');
    expect(await verifyTelegramAuth(data, 'other', 1_800_000_100)).toMatch('Підпис');
    expect(await verifyTelegramAuth(data, token, 1_800_000_000 + 2 * 86400)).toMatch('застарів');
  });
});
