-- Віджимання: схема бази, правила на сервері і права доступу.
-- Усі зміни даних ідуть тільки через функції нижче: так правила
-- («сьогодні або вчора», «від 5 до 200», «адмін не перевіряє сам себе»)
-- неможливо обійти з телефона.

create extension if not exists pgcrypto;

-- ───────────────────────── Таблиці ─────────────────────────

create table public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  telegram_id   bigint unique,
  display_name  text not null check (char_length(btrim(display_name)) between 1 and 40),
  timezone      text not null default 'Europe/Kyiv',
  is_admin      boolean not null default false,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now()
);

create table public.invites (
  code        text primary key default encode(gen_random_bytes(8), 'hex'),
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '14 days',
  max_uses    int not null default 30 check (max_uses between 1 and 500),
  uses        int not null default 0,
  revoked     boolean not null default false
);

create table public.entries (
  id             bigint generated always as identity primary key,
  user_id        uuid not null references public.profiles (id) on delete cascade,
  exercise       text not null default 'pushups',
  day            date not null,
  reps           int  not null check (reps between 5 and 200),
  status         text not null default 'pending'
                   check (status in ('pending', 'approved', 'rejected')),
  video_url      text check (video_url is null or video_url ~ '^https://t\.me/[^\s]+$'),
  reject_reason  text check (reject_reason is null or char_length(reject_reason) <= 200),
  created_by     uuid not null references public.profiles (id),
  created_at     timestamptz not null default now(),
  verified_by    uuid references public.profiles (id),
  verified_at    timestamptz
);
create index entries_day_idx on public.entries (day);
create index entries_user_day_idx on public.entries (user_id, day);

create table public.audit_log (
  id        bigint generated always as identity primary key,
  at        timestamptz not null default now(),
  actor     uuid,
  action    text not null,
  entry_id  bigint,
  details   jsonb not null default '{}'::jsonb
);

-- ───────────────────────── Допоміжні ─────────────────────────

create or replace function public.me_profile()
returns public.profiles
language sql stable security definer set search_path = public as $$
  select p.* from public.profiles p where p.id = auth.uid() and p.is_active
$$;

create or replace function public.is_member()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and is_active)
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and is_active and is_admin)
$$;

-- «Сьогодні» за часовим поясом конкретного учасника.
create or replace function public.local_today(p_user uuid)
returns date language sql stable security definer set search_path = public as $$
  select (now() at time zone coalesce(
            (select timezone from public.profiles where id = p_user), 'Europe/Kyiv'))::date
$$;

create or replace function public.log_action(p_action text, p_entry bigint, p_details jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.audit_log (actor, action, entry_id, details)
  values (auth.uid(), p_action, p_entry, coalesce(p_details, '{}'::jsonb))
$$;

-- ───────────────────────── Записи ─────────────────────────

-- Новий підхід. Учасник: тільки за себе, тільки сьогодні або вчора.
-- Адмін: за будь-кого, за будь-який минулий день (усе пишеться в журнал).
create or replace function public.add_entry(
  p_reps int, p_day date, p_video_url text default null, p_user uuid default null)
returns public.entries
language plpgsql security definer set search_path = public as $$
declare
  me      public.profiles := public.me_profile();
  target  uuid := coalesce(p_user, auth.uid());
  today   date;
  row     public.entries;
begin
  if me.id is null then raise exception 'Немає доступу' using errcode = '42501'; end if;
  if target <> me.id and not me.is_admin then
    raise exception 'Вносити за інших можуть тільки адміни' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles where id = target and is_active) then
    raise exception 'Учасника не знайдено' using errcode = 'P0002';
  end if;
  if p_reps is null or p_reps < 5 then raise exception 'Підхід зараховується від 5 повторів'; end if;
  if p_reps > 200 then raise exception 'Більше 200 за підхід — перевірте число'; end if;

  today := public.local_today(target);
  if p_day > today then raise exception 'Не можна вписати майбутній день'; end if;
  if not me.is_admin and p_day < today - 1 then
    raise exception 'Можна вписати тільки за сьогодні або за вчора';
  end if;

  insert into public.entries (user_id, day, reps, video_url, created_by)
  values (target, p_day, p_reps, nullif(btrim(p_video_url), ''), me.id)
  returning * into row;

  perform public.log_action('add', row.id,
    jsonb_build_object('user', target, 'day', p_day, 'reps', p_reps));
  return row;
end $$;

-- Змінити кількість або посилання на відео.
create or replace function public.update_entry(p_id bigint, p_reps int, p_video_url text default null)
returns public.entries
language plpgsql security definer set search_path = public as $$
declare
  me   public.profiles := public.me_profile();
  old  public.entries;
  row  public.entries;
begin
  if me.id is null then raise exception 'Немає доступу' using errcode = '42501'; end if;
  select * into old from public.entries where id = p_id for update;
  if old.id is null then raise exception 'Запис не знайдено' using errcode = 'P0002'; end if;
  if not me.is_admin then
    if old.user_id <> me.id then raise exception 'Це не ваш запис' using errcode = '42501'; end if;
    if old.status <> 'pending' then raise exception 'Запис уже перевірено — змінити може тільки адмін'; end if;
    if old.day < public.local_today(me.id) - 1 then raise exception 'Час на зміну цього запису минув'; end if;
  end if;
  if p_reps < 5 or p_reps > 200 then raise exception 'Кількість має бути від 5 до 200'; end if;

  update public.entries
     set reps = p_reps, video_url = nullif(btrim(p_video_url), '')
   where id = p_id returning * into row;

  perform public.log_action('update', p_id, jsonb_build_object(
    'reps', jsonb_build_array(old.reps, p_reps),
    'video_url', jsonb_build_array(old.video_url, row.video_url)));
  return row;
end $$;

create or replace function public.delete_entry(p_id bigint)
returns void
language plpgsql security definer set search_path = public as $$
declare
  me   public.profiles := public.me_profile();
  old  public.entries;
begin
  if me.id is null then raise exception 'Немає доступу' using errcode = '42501'; end if;
  select * into old from public.entries where id = p_id for update;
  if old.id is null then raise exception 'Запис не знайдено' using errcode = 'P0002'; end if;
  if not me.is_admin then
    if old.user_id <> me.id then raise exception 'Це не ваш запис' using errcode = '42501'; end if;
    if old.status <> 'pending' then raise exception 'Запис уже перевірено — видалити може тільки адмін'; end if;
    if old.day < public.local_today(me.id) - 1 then raise exception 'Час на видалення цього запису минув'; end if;
  end if;
  delete from public.entries where id = p_id;
  perform public.log_action('delete', p_id, to_jsonb(old));
end $$;

-- Перевірка адміном. Свої записи адмін не перевіряє.
create or replace function public.set_entry_status(p_id bigint, p_status text, p_reason text default null)
returns public.entries
language plpgsql security definer set search_path = public as $$
declare
  me   public.profiles := public.me_profile();
  old  public.entries;
  row  public.entries;
begin
  if me.id is null or not me.is_admin then
    raise exception 'Перевіряти можуть тільки адміни' using errcode = '42501';
  end if;
  if p_status not in ('pending', 'approved', 'rejected') then raise exception 'Невідомий статус'; end if;
  select * into old from public.entries where id = p_id for update;
  if old.id is null then raise exception 'Запис не знайдено' using errcode = 'P0002'; end if;
  if old.user_id = me.id then
    raise exception 'Свої записи перевіряє інший адмін' using errcode = '42501';
  end if;

  update public.entries set
    status        = p_status,
    reject_reason = case when p_status = 'rejected' then nullif(btrim(p_reason), '') end,
    verified_by   = case when p_status = 'pending' then null else me.id end,
    verified_at   = case when p_status = 'pending' then null else now() end
  where id = p_id returning * into row;

  perform public.log_action('status', p_id,
    jsonb_build_object('from', old.status, 'to', p_status, 'reason', row.reject_reason));
  return row;
end $$;

-- ───────────────────────── Профіль і учасники ─────────────────────────

create or replace function public.update_my_profile(p_display_name text, p_timezone text)
returns public.profiles
language plpgsql security definer set search_path = public as $$
declare row public.profiles;
begin
  if not public.is_member() then raise exception 'Немає доступу' using errcode = '42501'; end if;
  if not exists (select 1 from pg_timezone_names where name = p_timezone) then
    raise exception 'Невідомий часовий пояс';
  end if;
  update public.profiles set display_name = btrim(p_display_name), timezone = p_timezone
   where id = auth.uid() returning * into row;
  return row;
end $$;

create or replace function public.set_member_flags(p_user uuid, p_is_admin boolean, p_is_active boolean)
returns public.profiles
language plpgsql security definer set search_path = public as $$
declare row public.profiles;
begin
  if not public.is_admin() then raise exception 'Тільки для адмінів' using errcode = '42501'; end if;
  update public.profiles set is_admin = p_is_admin, is_active = p_is_active
   where id = p_user returning * into row;
  if row.id is null then raise exception 'Учасника не знайдено' using errcode = 'P0002'; end if;
  if not exists (select 1 from public.profiles where is_admin and is_active) then
    raise exception 'Має лишитися хоча б один адмін';
  end if;
  perform public.log_action('member', null,
    jsonb_build_object('user', p_user, 'is_admin', p_is_admin, 'is_active', p_is_active));
  return row;
end $$;

-- ───────────────────────── Запрошення ─────────────────────────

create or replace function public.create_invite(p_days int default 14, p_max_uses int default 30)
returns public.invites
language plpgsql security definer set search_path = public as $$
declare row public.invites;
begin
  if not public.is_admin() then raise exception 'Тільки для адмінів' using errcode = '42501'; end if;
  insert into public.invites (created_by, expires_at, max_uses)
  values (auth.uid(), now() + make_interval(days => greatest(1, least(p_days, 90))), p_max_uses)
  returning * into row;
  return row;
end $$;

create or replace function public.revoke_invite(p_code text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Тільки для адмінів' using errcode = '42501'; end if;
  update public.invites set revoked = true where code = p_code;
end $$;

-- Викликає тільки функція входу (service role): перевіряє і «гасить» запрошення.
create or replace function public.consume_invite(p_code text)
returns boolean
language plpgsql security definer set search_path = public as $$
declare ok boolean;
begin
  update public.invites set uses = uses + 1
   where code = p_code and not revoked and expires_at > now() and uses < max_uses
  returning true into ok;
  return coalesce(ok, false);
end $$;

-- ───────────────────────── Підсумки місяців ─────────────────────────

-- Суми по місяцях для архіву й рейтингу минулих місяців (відхилені не рахуються).
create or replace function public.month_totals()
returns table (month date, user_id uuid, total bigint, days bigint)
language sql stable security definer set search_path = public as $$
  select date_trunc('month', e.day)::date, e.user_id, sum(e.reps), count(distinct e.day)
    from public.entries e
   where e.status <> 'rejected' and public.is_member()
   group by 1, 2
$$;

-- ───────────────────────── Права доступу ─────────────────────────

alter table public.profiles  enable row level security;
alter table public.entries   enable row level security;
alter table public.invites   enable row level security;
alter table public.audit_log enable row level security;

-- Дашборд бачать тільки активні учасники. Писати напряму не можна нікому:
-- лише через функції вище.
create policy profiles_read on public.profiles for select to authenticated using (public.is_member());
create policy entries_read  on public.entries  for select to authenticated using (public.is_member());
create policy invites_read  on public.invites  for select to authenticated using (public.is_admin());
create policy audit_read    on public.audit_log for select to authenticated using (public.is_admin());

revoke all on public.profiles, public.entries, public.invites, public.audit_log from anon, authenticated;
grant select on public.profiles, public.entries, public.invites, public.audit_log to authenticated;

revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.add_entry(int, date, text, uuid),
  public.update_entry(bigint, int, text),
  public.delete_entry(bigint),
  public.set_entry_status(bigint, text, text),
  public.update_my_profile(text, text),
  public.set_member_flags(uuid, boolean, boolean),
  public.create_invite(int, int),
  public.revoke_invite(text),
  public.month_totals(),
  public.is_member(), public.is_admin()
to authenticated;
-- Внутрішні функції: Supabase за замовчуванням дає права на нові функції,
-- тому забираємо їх явно.
revoke execute on function
  public.consume_invite(text),
  public.log_action(text, bigint, jsonb),
  public.local_today(uuid),
  public.me_profile()
from authenticated;
grant execute on function public.consume_invite(text) to service_role;
