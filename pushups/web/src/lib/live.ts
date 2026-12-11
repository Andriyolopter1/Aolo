import { createClient, FunctionsHttpError, type PostgrestError } from '@supabase/supabase-js';
import { config, type Api } from './api';
import type { Entry, Invite, MonthTotal, Profile } from './types';

const PROFILE_COLS = 'id, display_name, timezone, is_admin, is_active';
const ENTRY_COLS = 'id, user_id, day, reps, status, video_url, reject_reason, created_by, created_at, verified_by';

function check<T>(res: { data: T; error: PostgrestError | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

export function createLiveApi(): Api {
  const sb = createClient(config.supabaseUrl!, config.supabaseAnonKey!);

  return {
    mode: 'live',

    async currentProfile() {
      const { data } = await sb.auth.getSession();
      const uid = data.session?.user.id;
      if (!uid) return null;
      const res = await sb.from('profiles').select(PROFILE_COLS).eq('id', uid).maybeSingle();
      return (check(res) as Profile | null) ?? null;
    },

    async signInWithTelegram(user, invite) {
      const { data, error } = await sb.functions.invoke('telegram-auth', { body: { telegram: user, invite } });
      if (error) {
        let message = error.message;
        if (error instanceof FunctionsHttpError) {
          try { message = (await error.context.json()).error ?? message; } catch { /* лишаємо загальний текст */ }
        }
        throw new Error(message);
      }
      const otp = await sb.auth.verifyOtp({ type: 'magiclink', token_hash: data.token_hash });
      if (otp.error) throw new Error(otp.error.message);
    },

    async signOut() { await sb.auth.signOut(); },

    async profiles() {
      return check(await sb.from('profiles').select(PROFILE_COLS).order('display_name')) as Profile[];
    },

    async entries(from, to) {
      // Supabase віддає максимум 1000 рядків за раз — читаємо сторінками.
      const all: Entry[] = [];
      for (let offset = 0; ; offset += 1000) {
        const page = check(await sb.from('entries').select(ENTRY_COLS)
          .gte('day', from).lte('day', to).order('id').range(offset, offset + 999)) as Entry[];
        all.push(...page);
        if (page.length < 1000) return all;
      }
    },

    async monthTotals() {
      const rows = check(await sb.rpc('month_totals')) as { month: string; user_id: string; total: number; days: number }[];
      return rows.map((r): MonthTotal => ({ month: r.month.slice(0, 7), user_id: r.user_id, total: Number(r.total), days: Number(r.days) }));
    },

    async addEntry(e) {
      check(await sb.rpc('add_entry', { p_reps: e.reps, p_day: e.day, p_video_url: e.videoUrl || null, p_user: e.userId ?? null }));
    },
    async updateEntry(id, reps, videoUrl) {
      check(await sb.rpc('update_entry', { p_id: id, p_reps: reps, p_video_url: videoUrl || null }));
    },
    async deleteEntry(id) { check(await sb.rpc('delete_entry', { p_id: id })); },
    async setStatus(id, status, reason) {
      check(await sb.rpc('set_entry_status', { p_id: id, p_status: status, p_reason: reason ?? null }));
    },
    async updateMyProfile(name, timezone) {
      check(await sb.rpc('update_my_profile', { p_display_name: name, p_timezone: timezone }));
    },
    async setMemberFlags(userId, isAdmin, isActive) {
      check(await sb.rpc('set_member_flags', { p_user: userId, p_is_admin: isAdmin, p_is_active: isActive }));
    },
    async invites() {
      return check(await sb.from('invites').select('*').order('created_at', { ascending: false })) as Invite[];
    },
    async createInvite(days, maxUses) {
      return check(await sb.rpc('create_invite', { p_days: days, p_max_uses: maxUses })) as Invite;
    },
    async revokeInvite(code) { check(await sb.rpc('revoke_invite', { p_code: code })); },
  };
}
