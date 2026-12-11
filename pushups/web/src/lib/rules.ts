// Правила челенджу. Ті самі перевірки виконує база (supabase/migrations),
// тут вони потрібні, щоб одразу показати зрозуміле повідомлення.
import { addDays } from './dates';
import type { Day, Entry, Profile } from './types';

export const MIN_REPS = 5;
export const MAX_REPS = 200;

export function repsError(reps: number): string | null {
  if (!Number.isInteger(reps) || reps < MIN_REPS) return `Підхід зараховується від ${MIN_REPS} повторів.`;
  if (reps > MAX_REPS) return `Більше ${MAX_REPS} за підхід — схоже на помилку. Перевірте число.`;
  return null;
}

export function videoUrlError(url: string): string | null {
  const v = url.trim();
  if (!v) return null;
  if (!/^https:\/\/t\.me\/\S+$/.test(v)) return 'Посилання має починатися з https://t.me/ — скопіюйте його з повідомлення в Telegram.';
  return null;
}

/** Чи можна вписати підхід за цей день. Учасник — сьогодні або вчора; адмін — будь-який минулий день. */
export function dayError(day: Day, today: Day, isAdmin: boolean): string | null {
  if (day > today) return 'Не можна вписати майбутній день.';
  if (!isAdmin && day < addDays(today, -1)) return 'Можна вписати тільки за сьогодні або за вчора.';
  return null;
}

/** Змінити або видалити: свій неперевірений запис у вікні «сьогодні/вчора», або будь-який — адміну. */
export function canChange(entry: Entry, me: Profile, today: Day): boolean {
  if (me.is_admin) return true;
  return entry.user_id === me.id && entry.status === 'pending' && entry.day >= addDays(today, -1);
}

/** Перевіряти можуть адміни, але не свої записи. */
export function canReview(entry: Entry, me: Profile): boolean {
  return me.is_admin && entry.user_id !== me.id;
}

export const RULES: string[] = [
  'Записуйте підходи за сьогодні або за вчора. За вчорашній день можна вписати до 23:59 сьогодні — так 1-го числа ще можна додати останній день попереднього місяця.',
  'Підхід — від 5 до 200 повторів. Пробний повтор не вписуйте.',
  'За день можна мати скільки завгодно підходів, кожен — окремим записом.',
  'Відео скидайте в Telegram-групу. До запису можна додати посилання на це повідомлення — адміну буде легше знайти.',
  'Адміни позначають записи «зараховано» або «не зараховано» з причиною. Свої записи адмін не перевіряє — це робить інший адмін.',
  'Неперевірені записи рахуються в рейтингу, а наприкінці місяця зараховуються автоматично. Не зараховані — не рахуються.',
  'Поки запис не перевірено, його можна змінити або видалити (у межах «сьогодні/вчора»). Після перевірки — тільки через адміна.',
  'День рахується за вашим часовим поясом (змінюється в профілі). За замовчуванням — Київ.',
  'Зміни правил діють з наступного місяця.',
];
