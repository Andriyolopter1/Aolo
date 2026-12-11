// Перевірка даних, які повертає віджет «Увійти через Telegram».
// Алгоритм з документації Telegram: secret = SHA256(bot_token),
// hash = HMAC_SHA256(secret, "key=value\n..." за алфавітом, без hash).
// Тільки WebCrypto — працює і в Supabase Edge Functions (Deno), і в Node.

export interface TelegramAuthData {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  auth_date: number;
  hash: string;
  [key: string]: unknown;
}

const enc = new TextEncoder();

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function dataCheckString(data: Record<string, unknown>): string {
  return Object.keys(data)
    .filter((k) => k !== 'hash' && data[k] !== undefined && data[k] !== null)
    .sort()
    .map((k) => `${k}=${data[k]}`)
    .join('\n');
}

export async function telegramHash(data: Record<string, unknown>, botToken: string): Promise<string> {
  const secret = await crypto.subtle.digest('SHA-256', enc.encode(botToken));
  const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toHex(await crypto.subtle.sign('HMAC', key, enc.encode(dataCheckString(data))));
}

/** Повертає текст помилки або null, якщо дані справжні й свіжі. */
export async function verifyTelegramAuth(
  data: TelegramAuthData,
  botToken: string,
  nowSeconds = Math.floor(Date.now() / 1000),
  maxAgeSeconds = 24 * 60 * 60,
): Promise<string | null> {
  if (!data || typeof data.hash !== 'string' || !Number.isFinite(Number(data.id))) return 'Неповні дані входу';
  const expected = await telegramHash(data, botToken);
  if (!timingSafeEqual(expected, data.hash.toLowerCase())) return 'Підпис Telegram не збігається';
  const age = nowSeconds - Number(data.auth_date);
  if (!(age >= -60 && age <= maxAgeSeconds)) return 'Вхід застарів — увійдіть ще раз';
  return null;
}

export function displayNameOf(data: TelegramAuthData): string {
  const full = [data.first_name, data.last_name].filter(Boolean).join(' ').trim();
  return (full || data.username || `Учасник ${data.id}`).slice(0, 40);
}
