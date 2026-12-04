// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: deep-purple; icon-glyph: bell;

/**
 * Aolo — віджет «Моє наступне» + нагадування для роботи та завдань.
 *
 * Що вміє:
 *  - віджет (малий / середній / великий / на екрані блокування):
 *    поточна або наступна подія, блок «Далі», кількість прострочених завдань;
 *  - локальні сповіщення iOS за N хвилин до кожної події / дедлайну;
 *  - меню в застосунку: додати завдання, позначити виконаним,
 *    додати пункт розкладу, переглянути тиждень, оновити нагадування;
 *  - (опційно) підтягує «Нагадування» та «Календар» Apple.
 *
 * Дані зберігаються в iCloud Drive → Scriptable → aolo-data.json
 * (можна редагувати вручну в застосунку «Файли»).
 */

// #region core — чиста логіка без API Scriptable (покрита тестами в test/)

const DEFAULT_DATA = {
  settings: {
    title: "МОЄ НАСТУПНЕ",
    remindBefore: [10, 0], // хв до події: 10 хв і в момент початку
    taskRemindBefore: [60, 0], // хв до дедлайну завдання
    defaultTaskTime: "09:00", // якщо в завдання вказано лише дату
    defaultDuration: 30, // хв, якщо в пункті розкладу немає end
    daysAhead: 7, // на скільки днів уперед будувати події
    offDays: [], // вихідні / відпустка: ["2026-12-25", ...]
    includeAppleReminders: false,
    includeCalendar: false,
    colors: ["#8E5BD6", "#3B2C7E"],
  },
  // Регулярний розклад. days: 1=Пн … 7=Нд
  schedule: [
    { title: "Планування дня", tag: "📋", days: [1, 2, 3, 4, 5], start: "09:00", end: "09:15" },
    { title: "Глибока робота", tag: "💻", days: [1, 2, 3, 4, 5], start: "09:30", end: "12:00", place: "без месенджерів" },
    { title: "Пошта й повідомлення", tag: "✉️", days: [1, 2, 3, 4, 5], start: "12:00", end: "12:30" },
    { title: "Підсумок дня", tag: "✅", days: [1, 2, 3, 4, 5], start: "18:00", end: "18:15", remind: [5] },
  ],
  // Разові завдання з дедлайном. due: "YYYY-MM-DD HH:MM" або "YYYY-MM-DD"
  tasks: [],
};

const DAY_NAMES = ["Неділя", "Понеділок", "Вівторок", "Середа", "Четвер", "П’ятниця", "Субота"];
const MS_MIN = 60 * 1000;

function pad2(n) {
  return String(n).padStart(2, "0");
}

function parseHM(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || "").trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

function hm(d) {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function startOfDay(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function addDays(d, n) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes());
}

function atMinutes(day, minutes) {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutes);
}

function isoDow(d) {
  return d.getDay() === 0 ? 7 : d.getDay();
}

function dateKey(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** "2026-12-05 18:00" | "2026-12-05T18:00" | "2026-12-05" → Date (локальний час) */
function parseLocal(s, defaultTime) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2}))?$/.exec(String(s || "").trim());
  if (!m) return null;
  let minutes = m[4] !== undefined ? Number(m[4]) * 60 + Number(m[5]) : parseHM(defaultTime);
  if (minutes === null) minutes = 9 * 60;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, minutes);
  if (d.getMonth() !== Number(m[2]) - 1) return null; // 2026-02-31 тощо
  return d;
}

function mergeSettings(data) {
  return Object.assign({}, DEFAULT_DATA.settings, (data && data.settings) || {});
}

/**
 * Розгортає розклад і завдання в список конкретних подій.
 * extra — вже готові події (Нагадування / Календар Apple).
 */
function expandEvents(data, from, days, extra) {
  const s = mergeSettings(data);
  const out = [];
  const day0 = startOfDay(from);
  const offDays = new Set(s.offDays || []);

  for (let i = 0; i < days; i++) {
    const day = addDays(day0, i);
    const key = dateKey(day);
    if (offDays.has(key)) continue;
    (data.schedule || []).forEach((item, idx) => {
      const dows = item.days && item.days.length ? item.days : [1, 2, 3, 4, 5, 6, 7];
      if (!dows.includes(isoDow(day))) return;
      if (item.from && key < item.from) return;
      if (item.until && key > item.until) return;
      if (item.skip && item.skip.includes(key)) return;
      const startMin = parseHM(item.start);
      if (startMin === null) return;
      const endMin = parseHM(item.end);
      const start = atMinutes(day, startMin);
      const end = endMin !== null && endMin > startMin
        ? atMinutes(day, endMin)
        : new Date(start.getTime() + (s.defaultDuration || 30) * MS_MIN);
      out.push({
        kind: "event",
        key: `s${idx}:${key}`,
        title: item.title || "Без назви",
        tag: item.tag || "",
        place: item.place || "",
        start,
        end,
        remind: item.remind || s.remindBefore || [],
      });
    });
  }

  const horizon = addDays(day0, days);
  (data.tasks || []).forEach((t) => {
    if (t.done) return;
    const due = parseLocal(t.due, s.defaultTaskTime);
    if (!due || due >= horizon) return;
    out.push({
      kind: "task",
      key: `t:${t.id}`,
      id: t.id,
      title: t.title || "Завдання",
      tag: t.tag || "☑️",
      place: t.note || "",
      start: due,
      end: due,
      remind: t.remind || s.taskRemindBefore || [],
    });
  });

  for (const e of extra || []) {
    if (e.start < horizon) out.push(e);
  }

  out.sort((a, b) => a.start - b.start || (a.kind === "task") - (b.kind === "task"));
  return out;
}

/** Що показати у віджеті зараз. */
function pickNow(events, now) {
  const current = events.find((e) => e.kind !== "task" && e.start <= now && now < e.end);
  const upcoming = events.filter((e) => e.start > now);
  const overdue = events.filter((e) => e.kind === "task" && e.start <= now);
  const primary = current || upcoming[0] || null;
  const rest = upcoming.filter((e) => e !== primary);
  return { primary, isCurrent: !!current, next: rest[0] || null, rest, overdue };
}

function relativeDayLabel(date, now) {
  const diff = Math.round((startOfDay(date) - startOfDay(now)) / (24 * 60 * MS_MIN));
  if (diff === 0) return "Сьогодні";
  if (diff === 1) return "Завтра";
  if (diff === -1) return "Вчора";
  if (diff > 1 && diff < 7) return DAY_NAMES[date.getDay()];
  return `${pad2(date.getDate())}.${pad2(date.getMonth() + 1)}`;
}

function timeRange(e) {
  return e.kind === "task" || +e.start === +e.end ? `до ${hm(e.start)}` : `${hm(e.start)}–${hm(e.end)}`;
}

function minutesWord(m) {
  if (m % 60 === 0 && m >= 60) {
    const h = m / 60;
    return h === 1 ? "1 год" : `${h} год`;
  }
  return `${m} хв`;
}

/** План сповіщень (iOS тримає максимум 64 відкладених — беремо 60). */
function planNotifications(events, now, limit) {
  const plan = [];
  for (const e of events) {
    for (const m of e.remind || []) {
      const at = new Date(e.start.getTime() - m * MS_MIN);
      if (at <= now) continue;
      const isTask = e.kind === "task";
      let title;
      if (m === 0) title = isTask ? `⏰ Дедлайн: ${e.title}` : `▶️ Зараз: ${e.title}`;
      else title = isTask ? `⏳ ${minutesWord(m)} до дедлайну: ${e.title}` : `🔔 Через ${minutesWord(m)}: ${e.title}`;
      const body = [timeRange(e), e.place].filter(Boolean).join(" · ");
      plan.push({ id: `aolo:${e.key}:${m}`, at, title, body });
    }
  }
  plan.sort((a, b) => a.at - b.at);
  return plan.slice(0, limit || 60);
}

/** Коли віджету варто оновитися наступного разу. */
function nextRefresh(pick, now) {
  const candidates = [];
  if (pick.primary) candidates.push(pick.isCurrent ? pick.primary.end : pick.primary.start);
  candidates.push(new Date(now.getTime() + 30 * MS_MIN));
  return new Date(Math.min(...candidates.map((d) => d.getTime())));
}

function newTaskId(now) {
  return `${now.getTime().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

function parseDays(s) {
  const nums = String(s || "")
    .split(/[\s,;]+/)
    .filter(Boolean)
    .map(Number);
  if (!nums.length || nums.some((n) => !Number.isInteger(n) || n < 1 || n > 7)) return null;
  return [...new Set(nums)].sort();
}

function parseRemind(s) {
  const t = String(s || "").trim();
  if (!t) return [];
  const nums = t.split(/[\s,;]+/).map(Number);
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;
  return nums;
}

function agendaText(events, now, days) {
  const lines = [];
  let lastDay = "";
  for (const e of events) {
    if (e.start < startOfDay(now) && e.kind !== "task") continue;
    const dk = dateKey(e.start);
    if (dk !== lastDay) {
      lines.push("", `${relativeDayLabel(e.start, now)} (${dk})`);
      lastDay = dk;
    }
    const overdue = e.kind === "task" && e.start <= now ? " ⚠️ прострочено" : "";
    lines.push(`  ${timeRange(e)}  ${e.tag ? e.tag + " " : ""}${e.title}${e.place ? " · " + e.place : ""}${overdue}`);
  }
  return lines.length ? lines.join("\n").trim() : `Нічого не заплановано на ${days} дн.`;
}

// #endregion core

// ───────────────────────── Scriptable ─────────────────────────

const FILE_NAME = "aolo-data.json";
const STATE_FILE = "aolo-state.json";

function fileManager() {
  try {
    return FileManager.iCloud();
  } catch (e) {
    return FileManager.local();
  }
}

async function loadData() {
  const fm = fileManager();
  const path = fm.joinPath(fm.documentsDirectory(), FILE_NAME);
  if (!fm.fileExists(path)) {
    fm.writeString(path, JSON.stringify(DEFAULT_DATA, null, 2));
  }
  if (fm.isFileStoredIniCloud && fm.isFileStoredIniCloud(path) && !fm.isFileDownloaded(path)) {
    await fm.downloadFileFromiCloud(path);
  }
  const data = JSON.parse(fm.readString(path));
  data.schedule = data.schedule || [];
  data.tasks = data.tasks || [];
  return { data, path };
}

function saveData(data) {
  const fm = fileManager();
  fm.writeString(fm.joinPath(fm.documentsDirectory(), FILE_NAME), JSON.stringify(data, null, 2));
}

function readState() {
  const fm = FileManager.local();
  const p = fm.joinPath(fm.documentsDirectory(), STATE_FILE);
  try {
    return fm.fileExists(p) ? JSON.parse(fm.readString(p)) : {};
  } catch (e) {
    return {};
  }
}

function writeState(state) {
  const fm = FileManager.local();
  fm.writeString(fm.joinPath(fm.documentsDirectory(), STATE_FILE), JSON.stringify(state));
}

async function appleExtras(settings, from, days) {
  const extra = [];
  const to = addDays(startOfDay(from), days);
  if (settings.includeAppleReminders) {
    try {
      for (const r of await Reminder.allIncomplete()) {
        if (!r.dueDate) continue;
        extra.push({
          kind: "task", key: `r:${r.identifier}`, title: r.title, tag: "🍏",
          place: r.calendar ? r.calendar.title : "", start: r.dueDate, end: r.dueDate,
          remind: [], // «Нагадування» Apple сповіщають самі
        });
      }
    } catch (e) { console.warn(`Нагадування недоступні: ${e}`); }
  }
  if (settings.includeCalendar) {
    try {
      for (const ev of await CalendarEvent.between(from, to)) {
        if (ev.isAllDay) continue;
        extra.push({
          kind: "event", key: `c:${ev.identifier}`, title: ev.title, tag: "📅",
          place: ev.location || "", start: ev.startDate, end: ev.endDate,
          remind: [], // календар сповіщає сам
        });
      }
    } catch (e) { console.warn(`Календар недоступний: ${e}`); }
  }
  return extra;
}

async function buildEvents(data, now) {
  const s = mergeSettings(data);
  const extra = await appleExtras(s, now, s.daysAhead);
  return expandEvents(data, now, s.daysAhead, extra);
}

async function syncNotifications(events, now) {
  const pending = await Notification.allPending();
  const ours = pending.filter((n) => n.threadIdentifier === "aolo").map((n) => n.identifier);
  if (ours.length) await Notification.removePending(ours);
  const plan = planNotifications(events, now, 60);
  for (const p of plan) {
    const n = new Notification();
    n.identifier = p.id;
    n.threadIdentifier = "aolo";
    n.title = p.title;
    n.body = p.body;
    n.sound = "default";
    n.setTriggerDate(p.at);
    await n.schedule();
  }
  const state = readState();
  state.lastSync = now.getTime();
  writeState(state);
  return plan.length;
}

// ── Віджет ──

const WHITE = new Color("#FFFFFF");

function txt(stack, text, font, opacity, lines) {
  const t = stack.addText(text);
  t.font = font;
  t.textColor = WHITE;
  t.textOpacity = opacity === undefined ? 1 : opacity;
  t.lineLimit = lines || 1;
  t.minimumScaleFactor = 0.7;
  return t;
}

function buildWidget(data, events, now, family, param) {
  const s = mergeSettings(data);
  const pick = pickNow(events, now);
  const w = new ListWidget();
  w.refreshAfterDate = nextRefresh(pick, now);
  w.url = URLScheme.forRunningScript();

  // Екран блокування
  if (family === "accessoryInline") {
    w.addText(pick.primary ? `${hm(pick.primary.start)} ${pick.primary.title}` : "Вільно 🎉");
    return w;
  }
  if (family === "accessoryCircular") {
    w.addAccessoryWidgetBackground = true;
    const st = w.addStack(); st.layoutVertically(); st.centerAlignContent();
    st.addText(pick.primary ? hm(pick.primary.start) : "✓").font = Font.boldSystemFont(14);
    if (pick.overdue.length) st.addText(`⚠️${pick.overdue.length}`).font = Font.systemFont(10);
    return w;
  }
  if (family === "accessoryRectangular") {
    if (!pick.primary) { w.addText("Нічого не заплановано").font = Font.semiboldSystemFont(13); return w; }
    const p = pick.primary;
    w.addText(`${p.tag ? p.tag + " " : ""}${p.title}`).font = Font.boldSystemFont(14);
    w.addText(`${relativeDayLabel(p.start, now)} · ${timeRange(p)}`).font = Font.systemFont(12);
    if (pick.next) w.addText(`далі: ${hm(pick.next.start)} ${pick.next.title}`).font = Font.systemFont(11);
    return w;
  }

  const g = new LinearGradient();
  g.colors = (s.colors || DEFAULT_DATA.settings.colors).map((c) => new Color(c));
  g.locations = [0, 1];
  w.backgroundGradient = g;
  w.setPadding(14, 16, 12, 16);

  const header = param || (pick.isCurrent ? "ЗАРАЗ" : s.title);
  txt(w, header.toUpperCase(), Font.semiboldSystemFont(family === "small" ? 11 : 13), 0.85);
  w.addSpacer(8);

  if (!pick.primary) {
    txt(w, "Все вільно 🎉", Font.boldSystemFont(20));
    txt(w, `Найближчі ${s.daysAhead} дн. без подій`, Font.systemFont(12), 0.8);
    w.addSpacer();
    return w;
  }

  const p = pick.primary;
  const row = w.addStack();
  row.layoutHorizontally();
  row.topAlignContent();

  const left = row.addStack();
  left.layoutVertically();
  if (p.tag) txt(left, p.tag, Font.boldSystemFont(15));
  txt(left, p.title, Font.semiboldSystemFont(family === "small" ? 14 : 16), 0.95, 2);
  txt(left, timeRange(p), Font.boldRoundedSystemFont(family === "small" ? 20 : 28));
  if (p.place) txt(left, p.place, Font.systemFont(13), 0.9);

  if (family !== "small" && pick.next) {
    row.addSpacer();
    const box = row.addStack();
    box.layoutVertically();
    box.backgroundColor = new Color("#FFFFFF", 0.14);
    box.cornerRadius = 14;
    box.setPadding(8, 10, 8, 10);
    box.size = new Size(150, 0);
    const n = pick.next;
    txt(box, "ДАЛІ", Font.semiboldSystemFont(11), 0.85);
    box.addSpacer(3);
    txt(box, `${n.tag ? n.tag + " " : ""}${n.title}`, Font.semiboldSystemFont(12), 1, 2);
    txt(box, [hm(n.start), n.place].filter(Boolean).join(" · "), Font.systemFont(11), 0.85);
  }

  if (family === "large") {
    w.addSpacer(10);
    for (const e of pick.rest.slice(1, 6)) {
      const r = w.addStack();
      r.layoutHorizontally();
      txt(r, `${relativeDayLabel(e.start, now).slice(0, 3)} ${hm(e.start)}`, Font.mediumMonospacedSystemFont(12), 0.8);
      r.addSpacer(8);
      txt(r, `${e.tag ? e.tag + " " : ""}${e.title}`, Font.systemFont(13));
      w.addSpacer(4);
    }
  }

  w.addSpacer();
  const footer = [relativeDayLabel(p.start, now)];
  if (pick.overdue.length) footer.push(`⚠️ прострочено: ${pick.overdue.length}`);
  else footer.push(`оновлено о ${hm(now)}`);
  txt(w, footer.join("  ·  "), Font.systemFont(11), 0.8);
  return w;
}

// ── Меню в застосунку ──

async function ask(title, message, fields, ok) {
  const a = new Alert();
  a.title = title;
  if (message) a.message = message;
  for (const [ph, val] of fields) a.addTextField(ph, val || "");
  a.addAction(ok || "Зберегти");
  a.addCancelAction("Скасувати");
  if ((await a.presentAlert()) === -1) return null;
  return fields.map((_, i) => a.textFieldValue(i).trim());
}

async function oops(msg, title) {
  const a = new Alert();
  a.title = title || "Помилка";
  a.message = msg;
  a.addAction("OK");
  await a.presentAlert();
}

async function addTask(data, now) {
  const s = mergeSettings(data);
  const tomorrow = addDays(startOfDay(now), 1);
  const v = await ask("Нове завдання", "Дата: РРРР-ММ-ДД ГГ:ХХ. Нагадати: хвилини через кому.", [
    ["Що зробити", ""],
    ["Дедлайн", `${dateKey(tomorrow)} ${s.defaultTaskTime}`],
    ["Нагадати за (хв)", (s.taskRemindBefore || []).join(", ")],
    ["Примітка (необов’язково)", ""],
  ]);
  if (!v) return false;
  if (!v[0]) { await oops("Назва порожня"); return false; }
  if (!parseLocal(v[1], s.defaultTaskTime)) { await oops(`Не розумію дату «${v[1]}»`); return false; }
  const remind = parseRemind(v[2]);
  if (!remind) { await oops(`Не розумію «${v[2]}»`); return false; }
  data.tasks.push({ id: newTaskId(now), title: v[0], due: v[1], remind, note: v[3] || undefined, done: false });
  return true;
}

async function completeTask(data, now) {
  const s = mergeSettings(data);
  const open = data.tasks
    .filter((t) => !t.done)
    .sort((a, b) => (parseLocal(a.due, s.defaultTaskTime) || 0) - (parseLocal(b.due, s.defaultTaskTime) || 0));
  if (!open.length) { await oops("Відкритих завдань немає 🎉", "Aolo"); return false; }
  const a = new Alert();
  a.title = "Що виконано?";
  for (const t of open) {
    const due = parseLocal(t.due, s.defaultTaskTime);
    a.addAction(`${t.title} — ${due ? relativeDayLabel(due, now) + " " + hm(due) : t.due}`);
  }
  a.addCancelAction("Скасувати");
  const i = await a.presentSheet();
  if (i === -1) return false;
  open[i].done = true;
  open[i].doneAt = dateKey(now);
  return true;
}

async function addScheduleItem(data) {
  const v = await ask("Новий пункт розкладу", "Дні: 1=Пн … 7=Нд, напр. 1,3,5", [
    ["Назва", ""],
    ["Іконка / тег (напр. 💻 або 5Б)", ""],
    ["Дні тижня", "1,2,3,4,5"],
    ["Початок ГГ:ХХ", "10:00"],
    ["Кінець ГГ:ХХ", "11:00"],
    ["Місце / примітка", ""],
  ]);
  if (!v) return false;
  if (!v[0]) { await oops("Назва порожня"); return false; }
  const days = parseDays(v[2]);
  if (!days) { await oops(`Не розумію дні «${v[2]}»`); return false; }
  if (parseHM(v[3]) === null) { await oops(`Не розумію час «${v[3]}»`); return false; }
  if (v[4] && parseHM(v[4]) === null) { await oops(`Не розумію час «${v[4]}»`); return false; }
  const item = { title: v[0], days, start: v[3] };
  if (v[1]) item.tag = v[1];
  if (v[4]) item.end = v[4];
  if (v[5]) item.place = v[5];
  data.schedule.push(item);
  return true;
}

async function runMenu(data, path, now) {
  for (;;) {
    const events = await buildEvents(data, now);
    const pick = pickNow(events, now);
    const a = new Alert();
    a.title = "Aolo";
    a.message = pick.primary
      ? `${pick.isCurrent ? "Зараз" : "Далі"}: ${pick.primary.title}, ${relativeDayLabel(pick.primary.start, now).toLowerCase()} ${timeRange(pick.primary)}` +
        (pick.overdue.length ? `\n⚠️ Прострочено: ${pick.overdue.length}` : "")
      : "Нічого не заплановано";
    const actions = [
      ["➕ Додати завдання", () => addTask(data, now)],
      ["✅ Позначити виконаним", () => completeTask(data, now)],
      ["🗓 Додати пункт розкладу", () => addScheduleItem(data)],
      ["📋 Порядок денний на тиждень", async () => { await QuickLook.present(agendaText(events, now, mergeSettings(data).daysAhead), true); return false; }],
      ["👀 Перегляд віджета", async () => { await buildWidget(data, events, now, "medium").presentMedium(); return false; }],
      ["🔄 Оновити нагадування", async () => {
        const n = await syncNotifications(events, now);
        await oops(`Заплановано сповіщень: ${n}`, "Готово");
        return false;
      }],
      ["📄 Де лежить файл даних", async () => { await oops(path, "Файл даних"); return false; }],
    ];
    for (const [label] of actions) a.addAction(label);
    a.addCancelAction("Закрити");
    const i = await a.presentSheet();
    if (i === -1) break;
    if (await actions[i][1]()) {
      saveData(data);
      await syncNotifications(await buildEvents(data, now), now);
    }
  }
}

async function main() {
  const now = new Date();
  const { data, path } = await loadData();
  const events = await buildEvents(data, now);

  if (config.runsInWidget) {
    const state = readState();
    if (!state.lastSync || now.getTime() - state.lastSync > 3 * 60 * MS_MIN) {
      try { await syncNotifications(events, now); } catch (e) { console.warn(e); }
    }
    Script.setWidget(buildWidget(data, events, now, config.widgetFamily, args.widgetParameter));
  } else if (config.runsWithSiri || !config.runsInApp) {
    // Запуск зі «Швидких команд» (автоматизація) — тихо оновлюємо нагадування.
    const n = await syncNotifications(events, now);
    Script.setShortcutOutput(`Aolo: заплановано ${n} нагадувань.\n` + agendaText(events.slice(0, 8), now, 1));
  } else {
    await syncNotifications(events, now);
    await runMenu(data, path, now);
  }
  Script.complete();
}

if (typeof Script !== "undefined") await main();
