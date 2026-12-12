// Click-through of the Claude artifact page (../index.html) with a mocked runtime:
// owner, a participant who can write, and a view-only viewer share one in-memory store.
// Run: node pushups/claude-app/e2e/click-through.cjs  (needs Playwright with Chromium)
const { chromium } = require('playwright');
const path = require('path');
const http = require('http');
const fs = require('fs');
const os = require('os');

const ROOT = path.resolve(__dirname, '..');
const MOCK = path.join(__dirname, 'mock-runtime.js');
const SHOTS = process.env.SHOTS || path.join(os.tmpdir(), 'vidzh-shots');
fs.mkdirSync(SHOTS, { recursive: true });

// Місяці відносно сьогодні за Києвом, щоб тест не залежав від дати запуску
const MONTHS = ['Січень', 'Лютий', 'Березень', 'Квітень', 'Травень', 'Червень', 'Липень', 'Серпень', 'Вересень', 'Жовтень', 'Листопад', 'Грудень'];
const kyivMonth = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);
const addMonths = (m, n) => { const [y, mm] = m.split('-').map(Number); const x = new Date(Date.UTC(y, mm - 1 + n, 1)); return `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, '0')}`; };
const title = m => `${MONTHS[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;
const P1 = addMonths(kyivMonth, -1), P2 = addMonths(kyivMonth, -2);

const server = http.createServer((req, res) => {
  const f = path.join(ROOT, req.url.split('?')[0] === '/' ? 'index.html' : req.url.split('?')[0]);
  if (!f.startsWith(ROOT) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(fs.readFileSync(f));
});

const logs = [];
let step = 0;
const ok = msg => console.log(`ok ${++step} - ${msg}`);
function assert(c, msg) { if (!c) throw new Error('ASSERT: ' + msg); ok(msg); }

async function open(ctx, me, { mock = true } = {}) {
  const page = await ctx.newPage();
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  if (mock) {
    await page.addInitScript(`window.__ME = ${JSON.stringify(me)};`);
    await page.addInitScript({ path: MOCK });
  }
  page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/ERR_FAILED|fonts/.test(m.text())) logs.push(`[${me.id}] ${m.type()}: ${m.text()}`); });
  page.on('pageerror', e => logs.push(`[${me.id}] pageerror: ${e.message}`));
  await page.goto('http://127.0.0.1:8765/');
  return page;
}
const tab = (p, name) => p.locator('nav button', { hasText: name }).click();
const toast = (p, text) => p.locator('#toast', { hasText: text }).waitFor({ timeout: 5000 });
const rows = p => p.$$eval('.row', rs => rs.map(r => [r.querySelector('.pl').textContent, r.querySelector('.nm').childNodes[0].textContent.trim(), r.querySelector('.sum b').textContent, r.querySelector('.nm .pill')?.textContent || ''].join('|')));
const shot = (p, name) => p.screenshot({ path: path.join(SHOTS, name + '.png'), fullPage: false });

(async () => {
  await new Promise(r => server.listen(8765, '127.0.0.1', r));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });
  try {
    // ── без середовища Claude ──
    const N = await open(ctx, { id: 'none' }, { mock: false });
    await N.getByText('Дані недоступні в цьому перегляді').waitFor();
    ok('без window.claude показує пояснення');
    await N.close();

    // ── власник створює групу ──
    const O = await open(ctx, { id: 'u_owner', isOwner: true, level: 'owner', can: true });
    await O.getByText('Створіть групу').first().waitFor();
    await shot(O, '01-owner-first');
    await O.fill('#jn', 'Андрій');
    await O.getByRole('button', { name: 'Створити групу і приєднатися' }).click();
    await toast(O, 'Ви в рейтингу');
    await O.locator('.row .nm', { hasText: 'Андрій' }).waitFor();
    ok('власник створив групу і приєднався');

    await tab(O, 'Ще');
    await O.fill('#nn', 'Петро');
    await O.getByRole('button', { name: 'Додати', exact: true }).click();
    await toast(O, 'Петро — у списку');
    await O.fill('#nn', 'Іра');
    await O.getByRole('button', { name: 'Додати', exact: true }).click();
    await toast(O, 'Іра — у списку');
    ok('додано двох людей без акаунта');

    await tab(O, 'Внести');
    await O.selectOption('#who', { label: 'Петро' });
    await O.fill('#reps', '30');
    assert(await O.isChecked('[data-f=ok]'), 'прапорець «одразу зарахувати» увімкнений за замовчуванням');
    await O.getByRole('button', { name: 'Записати підхід' }).click();
    await toast(O, 'Записано й зараховано 30');
    await O.selectOption('#who', { label: 'Андрій (я)' });
    assert(!(await O.$('[data-f=ok]')), 'для себе прапорця немає');
    await O.fill('#reps', '25');
    await O.getByRole('button', { name: 'Записати підхід' }).click();
    await toast(O, 'Записано 25');
    await tab(O, 'Рейтинг');
    await O.waitForTimeout(150);
    let r = await rows(O);
    assert(JSON.stringify(r) === JSON.stringify(['1|Петро|30|', '2|Андрій|25|1 чекає', '3|Іра|0|']), 'рейтинг після внесення: ' + r.join(', '));
    await shot(O, '02-owner-rating');

    // ── учасниця з правом запису ──
    const B = await open(ctx, { id: 'u_olya', isOwner: false, level: 'interact', can: true });
    await B.getByText('Приєднатися до рейтингу').waitFor();
    await B.fill('#jn', 'Оля');
    await B.getByRole('button', { name: 'Приєднатися', exact: true }).click();
    await toast(B, 'Ви в рейтингу');
    await tab(B, 'Внести');
    assert(!(await B.$('#who')), 'звичайний учасник не обирає, за кого вносити');
    await B.fill('#reps', '4');
    await B.getByRole('button', { name: 'Записати підхід' }).click();
    await B.locator('#err', { hasText: 'від 5 повторів' }).waitFor();
    ok('4 повтори відхилено з поясненням');
    await B.fill('#url', 'http://evil.example');
    await B.fill('#reps', '35');
    await B.getByRole('button', { name: 'Записати підхід' }).click();
    await B.locator('#err', { hasText: 'https://t.me/' }).waitFor();
    ok('посилання не з t.me відхилено');
    await B.fill('#url', 'https://t.me/c/123/456');
    await B.getByRole('button', { name: 'Записати підхід' }).click();
    await toast(B, 'Записано 35');
    await B.getByRole('button', { name: 'Змінити' }).click();
    await B.fill('#er', '40');
    await B.getByRole('button', { name: 'Зберегти' }).click();
    await toast(B, 'Запис змінено');
    await B.fill('#reps', '10');
    await B.getByRole('button', { name: 'Записати підхід' }).click();
    await toast(B, 'Записано 10');
    const card10 = B.locator('.card', { has: B.locator('.ent > b', { hasText: /^10$/ }) });
    await card10.getByRole('button', { name: 'Видалити' }).click();
    await card10.getByRole('button', { name: 'Точно видалити?' }).click();
    await toast(B, 'Запис видалено');
    await B.waitForTimeout(100);
    const vals = await B.$$eval('.ent > b', bs => bs.map(b => b.textContent));
    assert(JSON.stringify(vals) === '["40"]', 'лишився один запис 40: ' + vals);
    assert((await B.locator('a', { hasText: 'Відео в Telegram' }).getAttribute('href')) === 'https://t.me/c/123/456', 'посилання на відео збережене');
    await shot(B, '03-member-add');
    await tab(B, 'Місяць');
    const todayCell = await B.$eval('.cell.now b', b => b.textContent);
    assert(todayCell === '40', 'у календарі сьогодні 40');
    await shot(B, '04-member-month');

    // ── власник перевіряє (живе оновлення з іншої вкладки) ──
    await tab(O, 'Перевірка');
    const olyaCard = O.locator('.card', { hasText: 'Оля' });
    await olyaCard.waitFor();
    await shot(O, '05-owner-review');
    await olyaCard.getByRole('button', { name: 'Зарахувати' }).click();
    await toast(O, 'Зараховано.');
    await O.getByText('Ваш запис — його перевіряє інший адмін').waitFor();
    ok('власник не може перевірити свій запис');

    // фокус у полі не губиться, коли приходять чужі зміни
    await tab(B, 'Внести');
    await B.click('#url');
    await B.keyboard.type('https://t.me/abc');
    await tab(O, 'Ще');
    await O.locator('.mem', { hasText: 'Оля' }).getByRole('button', { name: 'Зробити адміном' }).click();
    await toast(O, 'Оля тепер адмін');
    await B.waitForTimeout(300);
    assert(await B.evaluate(() => document.activeElement?.id === 'url' && document.activeElement.value === 'https://t.me/abc'), 'поле посилання зберегло фокус і текст під час оновлення');
    await B.locator('#reps').click();
    await B.waitForTimeout(400);
    assert(await B.locator('nav button', { hasText: 'Перевірка' }).count() === 1, 'у Олі з\'явилася вкладка «Перевірка»');

    await tab(B, 'Перевірка');
    const andr = B.locator('.card', { hasText: 'Андрій' });
    await andr.getByRole('button', { name: 'Відхилити' }).click();
    await B.getByRole('button', { name: 'Немає відео' }).click();
    await andr.getByRole('button', { name: 'Відхилити' }).click();
    await toast(B, 'Відхилено.');
    await tab(O, 'Рейтинг');
    await O.waitForTimeout(200);
    r = await rows(O);
    assert(JSON.stringify(r) === JSON.stringify(['1|Оля|40|', '2|Петро|30|', '3|Андрій|0|', '3|Іра|0|']), 'рейтинг після перевірок: ' + r.join(', '));
    await tab(O, 'Внести');
    await O.getByText('Причина: Немає відео').waitFor();
    ok('власник бачить причину відхилення');

    // ── глядач без права запису ──
    const V = await open(ctx, { id: 'u_view', isOwner: false, level: 'view', can: false });
    await V.getByText('доступ лише для перегляду').waitFor();
    assert(await V.locator('nav button', { hasText: 'Внести' }).count() === 0, 'глядач не бачить вкладку «Внести»');
    await V.selectOption('#pick', { label: 'Петро' });
    await V.getByText('Петро — місце').waitFor();
    ok('глядач обрав себе і бачить своє місце');
    await shot(V, '06-viewer-rating');

    // ── об'єднання запису без акаунта з учасницею ──
    await tab(O, 'Ще');
    await O.locator('.mem', { hasText: 'Петро' }).getByRole('button', { name: 'Об\'єднати…' }).click();
    await O.selectOption('#mgs', { label: 'Оля' });
    await O.getByRole('button', { name: 'Об\'єднати', exact: true }).click();
    await toast(O, 'тепер рахуються для Оля');
    await tab(O, 'Рейтинг');
    await O.waitForTimeout(150);
    r = await rows(O);
    assert(JSON.stringify(r) === JSON.stringify(['1|Оля|70|', '2|Андрій|0|', '2|Іра|0|']), 'після об\'єднання: ' + r.join(', '));
    await V.waitForTimeout(300);
    await V.getByText('Оля — місце').waitFor();
    ok('у глядача вибір «Петро» тепер веде до Олі');
    await tab(O, 'Ще');
    await O.locator('.mem', { hasText: 'Петро' }).getByRole('button', { name: 'Роз\'єднати' }).click();
    await toast(O, 'Роз\'єднано');
    await shot(O, '07-owner-more');

    // ── зняття адміна не скасовує його попередні перевірки ──
    await O.locator('.mem', { hasText: 'Оля' }).getByRole('button', { name: 'Зняти адміна' }).click();
    await toast(O, 'Оля більше не адмін');
    await tab(O, 'Рейтинг');
    await O.waitForTimeout(150);
    r = await rows(O);
    assert(r.includes('3|Андрій|0|') || r.includes('2|Андрій|0|'), 'відхилення від колишньої адмінки лишилося в силі: ' + r.join(', '));

    // ── CSV ──
    await tab(O, 'Ще');
    await O.getByRole('button', { name: 'Файл CSV' }).click();
    await O.waitForFunction(() => window.__dl);
    const dl = await O.evaluate(() => window.__dl);
    const lines = dl.data.replace('﻿', '').split('\n');
    assert(/^vidzhymannia-\d{4}-\d{2}\.csv$/.test(dl.filename) && lines[0].startsWith('"Дата","Учасник"') && lines.length === 4, 'CSV: ' + dl.filename + ', рядків ' + lines.length);

    // ── архів минулих місяців ──
    await O.evaluate(([p1, p2]) => {
      const s = JSON.parse(localStorage.getItem('mockdb'));
      s[`entries/u_olya/months/${p1}`] = { month: p1, entries: { a1: { day: `${p1}-05`, reps: 50, at: `${p1}-05T10:00:00Z` }, a2: { day: `${p1}-06`, reps: 60, at: `${p1}-06T10:00:00Z` }, bad: { day: `${p1}-07`, reps: 500, at: `${p1}-07T10:00:00Z` } } };
      s[`entries/u_owner/months/${p1}`] = { month: p1, entries: { b2: { day: `${p1}-10`, reps: 40, at: `${p1}-10T10:00:00Z` } } };
      s[`entries/u_owner/months/${p2}`] = { month: p2, entries: { b1: { day: `${p2}-10`, reps: 20, at: `${p2}-10T10:00:00Z` } } };
      localStorage.setItem('mockdb', JSON.stringify(s));
    }, [P1, P2]);
    await O.reload();
    await O.locator('.row').first().waitFor();
    await O.getByLabel('Попередній місяць').click();
    await O.getByText('Підсумки місяця').waitFor();
    await O.waitForTimeout(300);
    r = await rows(O);
    assert(JSON.stringify(r) === JSON.stringify(['1|Оля|110|2 чекає', '2|Андрій|40|1 чекає']), 'минулий місяць (запис на 500 проігноровано): ' + r.join(', '));
    const noms = await O.$$eval('.card .between', bs => bs.map(b => b.textContent.replace(/\s+/g, ' ').trim()));
    assert(noms.some(t => t.includes('Найкращий прогрес') && t.includes('Андрій') && t.includes('+100%')), 'номінації: ' + noms.join(' / '));
    await shot(O, '08-owner-last-month');
    await O.getByLabel('Попередній місяць').click();
    await O.getByText(title(P2)).waitFor();
    assert(await O.getByLabel('Попередній місяць').isDisabled(), 'далі найстаршого місяця з записами назад не гортає');
    await tab(O, 'Місяць');
    await O.getByText(title(P1)).waitFor();
    await O.getByText(title(P2)).waitFor();
    ok('архів на вкладці «Місяць»');
    await shot(O, '09-owner-month');
    await O.emulateMedia({ colorScheme: 'dark' });
    await tab(O, 'Рейтинг');
    await O.waitForTimeout(200);
    await shot(O, '10-dark-rating');
    await tab(O, 'Внести');
    await O.waitForTimeout(200);
    await shot(O, '11-dark-add');
  } catch (e) {
    console.error('FAIL:', e.message);
    for (const p of ctx.pages()) await p.screenshot({ path: path.join(SHOTS, 'fail-' + ctx.pages().indexOf(p) + '.png') }).catch(() => {});
    process.exitCode = 1;
  } finally {
    console.log(logs.length ? 'CONSOLE:\n' + logs.join('\n') : 'console: чисто');
    await browser.close();
    server.close();
  }
})();
