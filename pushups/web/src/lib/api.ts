import type { Day, Entry, Invite, MonthTotal, Profile, Status } from './types';

export interface TelegramUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  auth_date: number;
  hash: string;
}

export interface NewEntry { reps: number; day: Day; videoUrl?: string; userId?: string }

/** Усе, що сайт робить з даними. Дві реалізації: live (Supabase) і demo (у браузері). */
export interface Api {
  mode: 'live' | 'demo';
  currentProfile(): Promise<Profile | null>;
  signInWithTelegram(user: TelegramUser, invite: string | null): Promise<void>;
  signOut(): Promise<void>;
  profiles(): Promise<Profile[]>;
  entries(from: Day, to: Day): Promise<Entry[]>;
  monthTotals(): Promise<MonthTotal[]>;
  addEntry(e: NewEntry): Promise<void>;
  updateEntry(id: number, reps: number, videoUrl: string): Promise<void>;
  deleteEntry(id: number): Promise<void>;
  setStatus(id: number, status: Status, reason?: string): Promise<void>;
  updateMyProfile(name: string, timezone: string): Promise<void>;
  setMemberFlags(userId: string, isAdmin: boolean, isActive: boolean): Promise<void>;
  invites(): Promise<Invite[]>;
  createInvite(days: number, maxUses: number): Promise<Invite>;
  revokeInvite(code: string): Promise<void>;
}

export const config = {
  supabaseUrl: import.meta.env.VITE_SUPABASE_URL as string | undefined,
  supabaseAnonKey: import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined,
  telegramBot: import.meta.env.VITE_TELEGRAM_BOT as string | undefined,
};

export const isLiveConfigured = () => Boolean(config.supabaseUrl && config.supabaseAnonKey);
