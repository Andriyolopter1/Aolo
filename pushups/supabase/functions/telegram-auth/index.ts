// Supabase Edge Function: вхід через Telegram.
//
// 1. Перевіряє підпис даних від віджета Telegram.
// 2. Знаходить учасника за telegram_id або, для нового, вимагає дійсне
//    запрошення. Найперший учасник (коли база порожня) стає адміном без запрошення.
// 3. Повертає одноразовий token_hash; сайт обмінює його на сесію через
//    supabase.auth.verifyOtp({ type: 'magiclink', token_hash }).
//
// Секрети функції: TELEGRAM_BOT_TOKEN (від @BotFather).
// SUPABASE_URL і SUPABASE_SERVICE_ROLE_KEY Supabase підставляє сам.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { displayNameOf, verifyTelegramAuth, type TelegramAuthData } from './telegram.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'Тільки POST' });

  const botToken = Deno.env.get('TELEGRAM_BOT_TOKEN');
  if (!botToken) return reply(500, { error: 'На сервері не задано TELEGRAM_BOT_TOKEN' });

  let body: { telegram?: TelegramAuthData; invite?: string };
  try { body = await req.json(); } catch { return reply(400, { error: 'Некоректний запит' }); }
  const tg = body.telegram;
  if (!tg) return reply(400, { error: 'Немає даних Telegram' });

  const problem = await verifyTelegramAuth(tg, botToken);
  if (problem) return reply(401, { error: problem });

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const telegramId = Number(tg.id);
  const email = `tg${telegramId}@telegram.pushups`;

  const { data: existing, error: findErr } = await admin
    .from('profiles').select('id, is_active').eq('telegram_id', telegramId).maybeSingle();
  if (findErr) return reply(500, { error: findErr.message });

  if (existing && !existing.is_active) {
    return reply(403, { error: 'Ваш доступ вимкнено. Зверніться до адміна групи.' });
  }

  if (!existing) {
    const { count, error: countErr } = await admin.from('profiles').select('id', { count: 'exact', head: true });
    if (countErr) return reply(500, { error: countErr.message });
    const isFirst = (count ?? 0) === 0;

    if (!isFirst) {
      const code = (body.invite ?? '').trim();
      if (!code) return reply(403, { error: 'Потрібне посилання-запрошення від адміна.' });
      const { data: ok, error: invErr } = await admin.rpc('consume_invite', { p_code: code });
      if (invErr) return reply(500, { error: invErr.message });
      if (!ok) return reply(403, { error: 'Запрошення недійсне або прострочене. Попросіть у адміна нове.' });
    }

    let userId: string | undefined;
    const created = await admin.auth.admin.createUser({ email, email_confirm: true, user_metadata: { telegram_id: telegramId } });
    if (created.data.user) {
      userId = created.data.user.id;
    } else {
      // Користувач уже був в auth (наприклад, профіль видалили вручну) — знаходимо його.
      for (let page = 1; page <= 20 && !userId; page++) {
        const { data } = await admin.auth.admin.listUsers({ page, perPage: 100 });
        userId = data?.users.find((u) => u.email === email)?.id;
        if (!data || data.users.length < 100) break;
      }
      if (!userId) return reply(500, { error: created.error?.message ?? 'Не вдалося створити користувача' });
    }

    const { error: insErr } = await admin.from('profiles').insert({
      id: userId, telegram_id: telegramId, display_name: displayNameOf(tg), is_admin: isFirst,
    });
    if (insErr) return reply(500, { error: insErr.message });
  }

  const link = await admin.auth.admin.generateLink({ type: 'magiclink', email });
  const tokenHash = link.data?.properties?.hashed_token;
  if (!tokenHash) return reply(500, { error: link.error?.message ?? 'Не вдалося створити сесію' });
  return reply(200, { token_hash: tokenHash });
});
