import type { Api } from './lib/api';
import type { Day, Entry, Month, MonthTotal, Profile } from './lib/types';

/** Спільні дані й дії для всіх екранів. */
export interface Ctx {
  api: Api;
  me: Profile;
  profiles: Profile[];
  /** Записи за поточний і попередній місяць. */
  entries: Entry[];
  totals: MonthTotal[];
  today: Day;
  curMonth: Month;
  /** Виконати дію, оновити дані, показати повідомлення. Повертає true, якщо вдалося. */
  run: (action: () => Promise<unknown>, okText?: string) => Promise<boolean>;
  reload: () => Promise<void>;
}

export const nameOf = (ctx: Ctx, id: string) => ctx.profiles.find((p) => p.id === id)?.display_name ?? '—';
