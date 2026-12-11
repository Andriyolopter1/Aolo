# Віджимання — спільний дашборд для Telegram-групи

Учасники вносять підходи, бачать рейтинг місяця, свій календар і архів;
адміни перевіряють відео з групи. Повне ТЗ — [docs/SPEC.md](docs/SPEC.md).

```
pushups/
├── web/                     сайт (React + Vite), працює і як іконка на телефоні
│   └── src/lib/             правила, підрахунки, дати + тести
├── supabase/
│   ├── migrations/          база: таблиці, правила, права доступу
│   ├── functions/telegram-auth/   вхід через Telegram
│   └── tests/               перевірка правил бази на локальному Postgres
└── docs/SPEC.md             технічне завдання
```

## Подивитися зараз (демо, без налаштувань)

```bash
cd pushups/web
npm install
npm run dev
```

Відкрийте адресу, яку покаже команда. Без налаштувань сайт працює в **демо-режимі**:
вигадані учасники, ви — адмін, дані зберігаються тільки у вашому браузері.

## Запуск по-справжньому (≈ 1 година, усе безкоштовно)

### 1. Бот для входу (Telegram, 5 хв)
1. Напишіть [@BotFather](https://t.me/BotFather) → `/newbot` → назва та ім'я, напр. `pushups_club_bot`.
2. Збережіть **токен** — це секрет, нікому не пересилайте.
3. Пізніше, коли буде адреса сайту: `/setdomain` → оберіть бота → вкажіть домен сайту.

### 2. База (Supabase, 15 хв)
1. Зареєструйтесь на [supabase.com](https://supabase.com) → **New project** (регіон: Frankfurt).
2. **SQL Editor** → вставте весь вміст `supabase/migrations/0001_init.sql` → **Run**.
3. **Authentication → Sign In / Providers → Email**: вимкніть «Allow new users to sign up»
   (учасники створюються тільки через вхід Telegram із запрошенням).
4. **Project Settings → API**: скопіюйте **Project URL** і **anon / publishable key**.
5. **Project Settings → Team**: додайте ще одного адміна групи, щоб не втратити доступ.

### 3. Функція входу (5 хв)
Потрібен [Supabase CLI](https://supabase.com/docs/guides/cli):
```bash
cd pushups
supabase login
supabase link --project-ref <ID проєкту з URL>
supabase secrets set TELEGRAM_BOT_TOKEN=<токен бота>
supabase functions deploy telegram-auth --no-verify-jwt
```
`--no-verify-jwt` потрібен, бо людина ще не увійшла; функція сама перевіряє підпис Telegram.

### 4. Сайт (Vercel / Netlify / Cloudflare Pages, 10 хв)
- Підключіть цей репозиторій, папка проєкту: `pushups/web`
- Команда збірки: `npm run build`, папка результату: `dist`
- Змінні середовища (див. `web/.env.example`):
  `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_TELEGRAM_BOT` (ім'я бота без @)
- Отриманий домен вкажіть боту через `/setdomain` (крок 1.3).

### 5. Перший вхід
1. Відкрийте сайт і увійдіть через Telegram **першим** — ви автоматично станете адміном.
2. «Ще» → «Запрошення» → «Нове посилання» → надішліть у групу.
3. «Ще» → «Учасники» → зробіть адмінами інших адмінів.

## Перевірки

```bash
cd pushups/web && npm test                 # правила, підрахунки, підпис Telegram
cd pushups && supabase/tests/run.sh        # правила бази на локальному Postgres
```

## Що ще не перевірено

Демо-режим, логіка й база перевірені тестами та в браузері. Зв'язку зі справжнім
Supabase і Telegram ще не було: це станеться під час кроків 2–5 вище. Якщо щось
не спрацює — надішліть текст помилки.
