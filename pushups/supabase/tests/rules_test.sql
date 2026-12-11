-- Перевірка правил на сервері. Кожен блок має або пройти, або впасти з
-- очікуваною помилкою; будь-яке відхилення зупиняє скрипт (ON_ERROR_STOP).
\set ON_ERROR_STOP on
set client_min_messages = warning;

insert into auth.users values
  ('00000000-0000-0000-0000-00000000000a'), -- адмін Аня
  ('00000000-0000-0000-0000-00000000000b'), -- адмін Богдан
  ('00000000-0000-0000-0000-00000000000c'), -- учасник Вова
  ('00000000-0000-0000-0000-00000000000d'); -- вимкнений учасник
insert into public.profiles (id, telegram_id, display_name, is_admin, is_active) values
  ('00000000-0000-0000-0000-00000000000a', 1, 'Аня',    true,  true),
  ('00000000-0000-0000-0000-00000000000b', 2, 'Богдан', true,  true),
  ('00000000-0000-0000-0000-00000000000c', 3, 'Вова',   false, true),
  ('00000000-0000-0000-0000-00000000000d', 4, 'Гліб',   false, false);

create or replace function pg_temp.act_as(u text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', u, false);
  execute 'set role authenticated';
end $$;

create or replace function pg_temp.expect_fail(sql text, needle text) returns void language plpgsql as $$
begin
  begin
    execute sql;
  exception when others then
    if position(needle in sqlerrm) = 0 then
      raise exception 'Очікував помилку «%», отримав «%» для: %', needle, sqlerrm, sql;
    end if;
    return;
  end;
  raise exception 'Очікував помилку «%», але запит пройшов: %', needle, sql;
end $$;

-- ── Учасник Вова ──
select pg_temp.act_as('00000000-0000-0000-0000-00000000000c');
select public.add_entry(20, (now() at time zone 'Europe/Kyiv')::date);
select public.add_entry(15, (now() at time zone 'Europe/Kyiv')::date - 1, 'https://t.me/c/123/456');
select pg_temp.expect_fail($q$ select public.add_entry(4, (now() at time zone 'Europe/Kyiv')::date) $q$, 'від 5');
select pg_temp.expect_fail($q$ select public.add_entry(201, (now() at time zone 'Europe/Kyiv')::date) $q$, '200');
select pg_temp.expect_fail($q$ select public.add_entry(20, (now() at time zone 'Europe/Kyiv')::date - 2) $q$, 'сьогодні або за вчора');
select pg_temp.expect_fail($q$ select public.add_entry(20, (now() at time zone 'Europe/Kyiv')::date + 1) $q$, 'майбутній');
select pg_temp.expect_fail($q$ select public.add_entry(20, (now() at time zone 'Europe/Kyiv')::date, null, '00000000-0000-0000-0000-00000000000a') $q$, 'тільки адміни');
select pg_temp.expect_fail($q$ select public.add_entry(20, (now() at time zone 'Europe/Kyiv')::date, 'https://evil.example/x') $q$, 'video_url');
select pg_temp.expect_fail($q$ insert into public.entries (user_id, day, reps, created_by) values ('00000000-0000-0000-0000-00000000000c', current_date, 999, '00000000-0000-0000-0000-00000000000c') $q$, 'permission denied');
select pg_temp.expect_fail($q$ update public.entries set status = 'approved' $q$, 'permission denied');
select pg_temp.expect_fail($q$ select public.set_entry_status(1, 'approved') $q$, 'тільки адміни');
select pg_temp.expect_fail($q$ select public.log_action('fake', null, '{}') $q$, 'permission denied');
select pg_temp.expect_fail($q$ select public.consume_invite('x') $q$, 'permission denied');
do $$ begin
  if (select count(*) from public.entries) <> 2 then raise exception 'Вова має бачити 2 записи'; end if;
  if (select count(*) from public.invites) <> 0 then raise exception 'Учасник не бачить запрошень'; end if;
  if (select count(*) from public.audit_log) <> 0 then raise exception 'Учасник не бачить журнал'; end if;
end $$;
select public.update_entry(1, 22, null);
reset role;

-- ── Вимкнений учасник нічого не бачить і не пише ──
select pg_temp.act_as('00000000-0000-0000-0000-00000000000d');
select pg_temp.expect_fail($q$ select public.add_entry(20, current_date) $q$, 'Немає доступу');
do $$ begin
  if (select count(*) from public.entries) <> 0 then raise exception 'Вимкнений не має бачити записи'; end if;
end $$;
reset role;

-- ── Адмін Аня ──
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select public.set_entry_status(1, 'approved');
select public.set_entry_status(2, 'rejected', 'На відео 10 повторів');
select public.add_entry(30, (now() at time zone 'Europe/Kyiv')::date - 10, null, '00000000-0000-0000-0000-00000000000c'); -- за іншого, давня дата
select public.add_entry(25, (now() at time zone 'Europe/Kyiv')::date);                                                 -- собі
select pg_temp.expect_fail($q$ select public.set_entry_status((select id from public.entries where user_id = '00000000-0000-0000-0000-00000000000a'), 'approved') $q$, 'інший адмін');
select public.create_invite(7, 5);
do $$ begin
  if (select count(*) from public.invites) <> 1 then raise exception 'Адмін бачить запрошення'; end if;
  if (select count(*) from public.audit_log) < 6 then raise exception 'Журнал має фіксувати дії'; end if;
end $$;
select pg_temp.expect_fail($q$ do $d$ begin
  perform public.set_member_flags('00000000-0000-0000-0000-00000000000b', false, true);
  perform public.set_member_flags('00000000-0000-0000-0000-00000000000a', false, true);
end $d$ $q$, 'хоча б один адмін');
reset role;

-- ── Богдан перевіряє запис Ані ──
select pg_temp.act_as('00000000-0000-0000-0000-00000000000b');
select public.set_entry_status((select id from public.entries where user_id = '00000000-0000-0000-0000-00000000000a'), 'approved');
reset role;

-- ── Вова: перевірений запис уже не змінити ──
select pg_temp.act_as('00000000-0000-0000-0000-00000000000c');
select pg_temp.expect_fail($q$ select public.delete_entry(1) $q$, 'уже перевірено');
select pg_temp.expect_fail($q$ select public.update_entry(1, 40, null) $q$, 'уже перевірено');
select pg_temp.expect_fail($q$ select public.update_my_profile('Вова', 'Mars/Base') $q$, 'часовий пояс');
select public.update_my_profile('Володимир', 'Europe/Warsaw');
reset role;

-- ── Запрошення ──
set role service_role;
do $$
declare c text := (select code from public.invites limit 1);
begin
  if not public.consume_invite(c) then raise exception 'Запрошення мало спрацювати'; end if;
  if public.consume_invite('nope') then raise exception 'Чуже запрошення не має спрацювати'; end if;
end $$;
reset role;

-- ── Підсумки місяців: відхилені не рахуються, вимкнений учасник нічого не бачить ──
select pg_temp.act_as('00000000-0000-0000-0000-00000000000c');
do $$
declare
  t date := (now() at time zone 'Europe/Kyiv')::date;
  expected bigint := 22 + (case when date_trunc('month', t - 10) = date_trunc('month', t) then 30 else 0 end);
  got bigint := (select total from public.month_totals()
                  where user_id = '00000000-0000-0000-0000-00000000000c' and month = date_trunc('month', t)::date);
begin
  if got is distinct from expected then raise exception 'Сума місяця: очікував %, отримав %', expected, got; end if;
end $$;
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-00000000000d');
do $$ begin
  if exists (select 1 from public.month_totals()) then raise exception 'Вимкнений не бачить підсумків'; end if;
end $$;
reset role;

select 'УСІ ПЕРЕВІРКИ ПРОЙДЕНО' as result;
