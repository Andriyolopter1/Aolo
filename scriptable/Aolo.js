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
    calendars: [], // назви календарів для віджета; порожньо — всі
    morningSummary: "08:00", // ранковий підсумок; "" — вимкнено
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

function fmtHM(minutes) {
  return `${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}`;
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
      repeat: t.repeat || "",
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
function planNotifications(events, now, limit, opts) {
  const o = opts || {};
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
      plan.push({ id: `aolo:${e.key}:${m}`, at, title, body, taskId: isTask && e.id ? e.id : undefined });
    }
  }
  if (o.summaryTime) plan.push(...planDailySummaries(events, now, o.summaryTime, o.days || 7));
  for (const sn of o.snoozes || []) {
    if (sn.at > now) plan.push({ id: sn.id, at: sn.at, title: sn.title, body: sn.body, taskId: sn.taskId || undefined });
  }
  plan.sort((a, b) => a.at - b.at);
  return plan.slice(0, limit || 60);
}

function plural(n, one, few, many) {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return `${n} ${one}`;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return `${n} ${few}`;
  return `${n} ${many}`;
}

/** Ранковий підсумок на кожен день: скільки справ, перша, дедлайни, прострочені. */
function planDailySummaries(events, now, time, days) {
  const min = parseHM(time);
  if (min === null) return [];
  const out = [];
  for (let i = 0; i < days; i++) {
    const day = addDays(startOfDay(now), i);
    const at = atMinutes(day, min);
    if (at <= now) continue;
    const dayEnd = addDays(day, 1);
    const items = events.filter((e) => e.start >= day && e.start < dayEnd);
    const meetings = items.filter((e) => e.kind !== "task");
    const deadlines = items.filter((e) => e.kind === "task");
    const overdue = events.filter((e) => e.kind === "task" && e.start < day).length;
    if (!items.length && !overdue) continue;
    const lines = [];
    if (meetings.length) {
      const first = meetings[0];
      lines.push(`🗓 ${plural(meetings.length, "справа", "справи", "справ")}, перша о ${hm(first.start)}: ${first.title}`);
    }
    if (deadlines.length) {
      const list = deadlines.slice(0, 3).map((d) => `${d.title} ${hm(d.start)}`).join(", ");
      lines.push(`⏰ Дедлайни: ${list}${deadlines.length > 3 ? ` і ще ${deadlines.length - 3}` : ""}`);
    }
    if (overdue) lines.push(`⚠️ Прострочено: ${overdue}`);
    out.push({ id: `aolo:sum:${dateKey(day)}`, at, title: "☀️ План на сьогодні", body: lines.join("\n"), summary: true });
  }
  return out;
}

const REPEATS = { daily: "щодня", weekdays: "по буднях", weekly: "щотижня", monthly: "щомісяця", yearly: "щороку" };

/** "щодня" | "по буднях" | "щотижня" | "щомісяця" | "щороку" | "" → ключ; null — не зрозуміло */
function parseRepeat(s) {
  const t = String(s || "").trim().toLowerCase();
  if (!t || /^(ні|немає|без|-|одноразово|один раз)$/.test(t)) return "";
  if (/^(щодня|щоденно|кожен день|день|daily)$/.test(t)) return "daily";
  if (/^(по буднях|будні|робочі|робочі дні|weekdays)$/.test(t)) return "weekdays";
  if (/^(щотижня|щотижнево|кожен тиждень|тиждень|weekly)$/.test(t)) return "weekly";
  if (/^(щомісяця|щомісячно|кожен місяць|місяць|monthly)$/.test(t)) return "monthly";
  if (/^(щороку|щорічно|кожен рік|рік|yearly)$/.test(t)) return "yearly";
  return null;
}

function formatRepeat(r) {
  return REPEATS[r] || "";
}

function stepRepeat(d, repeat, anchorDay) {
  if (repeat === "daily") return addDays(d, 1);
  if (repeat === "weekly") return addDays(d, 7);
  if (repeat === "weekdays") {
    let n = addDays(d, 1);
    while (isoDow(n) > 5) n = addDays(n, 1);
    return n;
  }
  if (repeat === "monthly" || repeat === "yearly") {
    const y = d.getFullYear() + (repeat === "yearly" ? 1 : 0);
    const m = d.getMonth() + (repeat === "monthly" ? 1 : 0);
    const last = new Date(y, m + 1, 0).getDate();
    return new Date(y, m, Math.min(anchorDay || d.getDate(), last), d.getHours(), d.getMinutes());
  }
  return null;
}

/**
 * Позначити завдання виконаним. Повторюване переноситься на наступний раз
 * (у майбутнє) і лишається відкритим. Повертає нову дату або null.
 */
function completeTask(task, now, defaultTime) {
  const due = parseLocal(task.due, defaultTime);
  if (task.repeat && REPEATS[task.repeat] && due) {
    const anchor = task.anchorDay || due.getDate();
    let next = stepRepeat(due, task.repeat, anchor);
    for (let i = 0; next <= now && i < 5000; i++) next = stepRepeat(next, task.repeat, anchor);
    if (task.repeat === "monthly" || task.repeat === "yearly") task.anchorDay = anchor;
    task.due = `${dateKey(next)} ${hm(next)}`;
    task.lastDone = dateKey(now);
    task.doneCount = (task.doneCount || 0) + 1;
    return next;
  }
  task.done = true;
  task.doneAt = dateKey(now);
  return null;
}

/** Відкладене сповіщення через N хвилин. */
function makeSnooze(now, minutes, title, body, taskId) {
  return {
    id: `aolo:snooze:${now.getTime()}`,
    at: new Date(now.getTime() + minutes * MS_MIN),
    title: title.replace(/^(⏰ Повтор: )?/, "⏰ Повтор: "),
    body: body || "",
    taskId: taskId || undefined,
  };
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

const DOW_SHORT = ["", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Нд"];
const DOW_ALIASES = {
  пн: 1, пон: 1, понеділок: 1, вт: 2, вів: 2, вівторок: 2, ср: 3, сер: 3, середа: 3,
  чт: 4, чет: 4, четвер: 4, пт: 5, "п'ят": 5, "п’ят": 5, "п'ятниця": 5, "п’ятниця": 5,
  сб: 6, суб: 6, субота: 6, нд: 7, нед: 7, неділя: 7,
  mo: 1, tu: 2, we: 3, th: 4, fr: 5, sa: 6, su: 7,
};

function dowToken(t) {
  if (/^[1-7]$/.test(t)) return Number(t);
  return DOW_ALIASES[t] || null;
}

/** "1,3,5" | "пн-пт" | "Пн–Пт, Нд" | "щодня" | "будні" | "вихідні" → [1..7] */
function parseDays(s) {
  const t = String(s || "").toLowerCase().trim();
  if (!t) return null;
  if (/^(щодня|кожен день|всі|усі|daily)$/.test(t)) return [1, 2, 3, 4, 5, 6, 7];
  if (/^(будні|робочі)$/.test(t)) return [1, 2, 3, 4, 5];
  if (/^вихідні$/.test(t)) return [6, 7];
  const out = new Set();
  for (const part of t.split(/[\s,;]+/).filter(Boolean)) {
    const r = part.split(/[-–—]/);
    if (r.length === 1) {
      const d = dowToken(r[0]);
      if (!d) return null;
      out.add(d);
    } else if (r.length === 2) {
      const a = dowToken(r[0]);
      const b = dowToken(r[1]);
      if (!a || !b) return null;
      for (let d = a; ; d = (d % 7) + 1) {
        out.add(d);
        if (d === b) break;
      }
    } else return null;
  }
  return [...out].sort((a, b) => a - b);
}

/** [1,2,3,4,5,7] → "Пн–Пт, Нд" */
function formatDays(days) {
  const ds = [...new Set(days && days.length ? days : [1, 2, 3, 4, 5, 6, 7])].sort((a, b) => a - b);
  if (ds.length === 7) return "щодня";
  const parts = [];
  for (let i = 0; i < ds.length; ) {
    let j = i;
    while (j + 1 < ds.length && ds[j + 1] === ds[j] + 1) j++;
    if (j - i >= 2) parts.push(`${DOW_SHORT[ds[i]]}–${DOW_SHORT[ds[j]]}`);
    else for (let k = i; k <= j; k++) parts.push(DOW_SHORT[ds[k]]);
    i = j + 1;
  }
  return parts.join(", ");
}

/** "30, 0" | "1 год, 15 хв" | "2г" | "1д" → хвилини. Порожньо → []. */
function parseRemind(s) {
  const t = String(s || "").trim().toLowerCase();
  if (!t || /^(ні|немає|без|-)$/.test(t)) return [];
  const out = [];
  for (const part of t.split(/[,;]+/)) {
    const m = /^(\d+)\s*(хв|хвилин[иа]?|m|min|г|год|години?|годин|h|д|дн|день|дні|d)?\.?$/.exec(part.trim());
    if (!m) return null;
    const n = Number(m[1]);
    const u = m[2] || "";
    out.push(/^(г|год|h)/.test(u) ? n * 60 : /^(д|d)/.test(u) ? n * 1440 : n);
  }
  return out;
}

function formatRemind(list) {
  return (list || []).map((m) => (m === 0 ? "0" : m % 1440 === 0 ? `${m / 1440} д` : m % 60 === 0 ? `${m / 60} год` : `${m} хв`)).join(", ");
}

/**
 * Дата від людини → "YYYY-MM-DD HH:MM".
 * "10.12 18:00" | "10.12.2026" | "2026-12-10 18:00" | "сьогодні 18:00" | "завтра" | "пт 14:00"
 */
function parseUserDate(s, now, defaultTime) {
  let t = String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!t) return null;
  let minutes = null;
  const tm = /(?:^|\s)(?:о\s)?(\d{1,2})[:.](\d{2})$/.exec(t);
  if (tm && !/^\d{1,2}\.\d{2}$/.test(t)) {
    minutes = parseHM(`${tm[1]}:${tm[2]}`);
    if (minutes === null) return null;
    t = t.slice(0, tm.index).trim();
  }
  if (minutes === null) minutes = parseHM(defaultTime);
  if (minutes === null) minutes = 9 * 60;
  const today = startOfDay(now);
  let day = null;
  let m;
  if (t === "" || t === "сьогодні") day = today;
  else if (t === "завтра") day = addDays(today, 1);
  else if (t === "післязавтра") day = addDays(today, 2);
  else if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t))) day = new Date(+m[1], m[2] - 1, +m[3]);
  else if ((m = /^(\d{1,2})[./](\d{1,2})(?:[./](\d{2}|\d{4}))?$/.exec(t))) {
    let y = m[3] ? Number(m[3]) : today.getFullYear();
    if (y < 100) y += 2000;
    day = new Date(y, m[2] - 1, +m[1]);
    if (day.getMonth() !== m[2] - 1 || day.getDate() !== +m[1]) return null;
    if (!m[3] && day < today) day = new Date(y + 1, m[2] - 1, +m[1]);
  } else if (dowToken(t)) {
    const diff = (dowToken(t) - isoDow(today) + 7) % 7;
    day = addDays(today, diff);
    if (diff === 0 && atMinutes(day, minutes) <= now) day = addDays(day, 7);
  }
  if (!day || isNaN(day)) return null;
  return `${dateKey(day)} ${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}`;
}

/** "2026-12-10 18:00" → "10.12.2026 18:00" для поля редагування */
function formatUserDate(due, defaultTime) {
  const d = parseLocal(due, defaultTime);
  if (!d) return String(due || "");
  return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()} ${hm(d)}`;
}

/** "25.12, 31.12–02.01" → ["2026-12-25", "2026-12-31", "2027-01-01", "2027-01-02"] */
function parseDateList(s, now) {
  const t = String(s || "").trim();
  if (!t) return [];
  const out = new Set();
  for (const part of t.split(/[,;]+/).map((p) => p.trim()).filter(Boolean)) {
    const r = part.replace(/(\d)\s*-\s*(\d{1,2}[./])/, "$1–$2").split(/\s*[–—]\s*/);
    const a = parseUserDate(r[0], now, "00:00");
    if (!a) return null;
    if (r.length === 1) { out.add(a.slice(0, 10)); continue; }
    if (r.length !== 2) return null;
    const b = parseUserDate(r[1], now, "00:00");
    if (!b) return null;
    let d = parseLocal(a.slice(0, 10), "00:00");
    let end = parseLocal(b.slice(0, 10), "00:00");
    if (end < d) end = new Date(end.getFullYear() + 1, end.getMonth(), end.getDate());
    if ((end - d) / 864e5 > 366) return null;
    for (; d <= end; d = addDays(d, 1)) out.add(dateKey(d));
  }
  return [...out].sort();
}

/** ["2026-12-31","2027-01-01","2027-01-02"] → "31.12.2026–02.01.2027" */
function formatDateList(keys) {
  const ds = [...new Set(keys || [])].sort().map((k) => parseLocal(k, "00:00")).filter(Boolean);
  const f = (d) => `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()}`;
  const parts = [];
  for (let i = 0; i < ds.length; ) {
    let j = i;
    while (j + 1 < ds.length && dateKey(addDays(ds[j], 1)) === dateKey(ds[j + 1])) j++;
    parts.push(j > i ? `${f(ds[i])}–${f(ds[j])}` : f(ds[i]));
    i = j + 1;
  }
  return parts.join(", ");
}

function describeScheduleItem(item) {
  const time = item.end ? `${item.start}–${item.end}` : item.start;
  return `${formatDays(item.days)} ${time} · ${item.tag ? item.tag + " " : ""}${item.title}`;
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
      let cals = [];
      if (settings.calendars && settings.calendars.length) {
        cals = (await Calendar.forEvents()).filter((c) => settings.calendars.includes(c.title));
        if (!cals.length) console.warn("Вибрані календарі не знайдено — показую всі");
      }
      for (const ev of await CalendarEvent.between(from, to, cals)) {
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

function actionUrl(params) {
  const q = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== "")
    .map((k) => `${k}=${encodeURIComponent(params[k])}`)
    .join("&");
  return `${URLScheme.forRunningScript()}?${q}`;
}

async function syncNotifications(data, events, now) {
  const s = mergeSettings(data);
  const state = readState();
  const snoozes = (state.snoozes || [])
    .map((x) => Object.assign({}, x, { at: new Date(x.at) }))
    .filter((x) => x.at > now);
  const pending = await Notification.allPending();
  const ours = pending.filter((n) => n.threadIdentifier === "aolo").map((n) => n.identifier);
  if (ours.length) await Notification.removePending(ours);
  const plan = planNotifications(events, now, 60, { summaryTime: s.morningSummary, days: s.daysAhead, snoozes });
  for (const p of plan) {
    const n = new Notification();
    n.identifier = p.id;
    n.threadIdentifier = "aolo";
    n.title = p.title;
    n.body = p.body;
    n.sound = "default";
    n.setTriggerDate(p.at);
    if (p.summary) {
      n.addAction("📋 Відкрити план", actionUrl({ aolo: "plan" }));
    } else {
      if (p.taskId) n.addAction("✅ Виконано", actionUrl({ aolo: "done", task: p.taskId }));
      for (const m of [10, 60]) {
        n.addAction(`⏰ ${minutesWord(m)}`, actionUrl({ aolo: "snooze", m, t: p.title, b: p.body, task: p.taskId }));
      }
    }
    await n.schedule();
  }
  state.snoozes = snoozes.map((x) => Object.assign({}, x, { at: x.at.getTime() }));
  state.lastSync = now.getTime();
  writeState(state);
  return plan.length;
}

/** Обробка кнопок зі сповіщень: scriptable:///run/Aolo?aolo=done|snooze|plan */
async function handleAction(q, data) {
  const now = new Date();
  const s = mergeSettings(data);
  if (q.aolo === "snooze") {
    const m = Math.max(1, Number(q.m) || 10);
    const sn = makeSnooze(now, m, q.t || "Нагадування", q.b, q.task);
    const state = readState();
    state.snoozes = [...(state.snoozes || []), Object.assign({}, sn, { at: sn.at.getTime() })];
    writeState(state);
    await syncNotifications(data, await buildEvents(data, now), now);
    await oops(`Нагадаю о ${hm(sn.at)}`, "⏰ Відкладено");
  } else if (q.aolo === "done") {
    const task = data.tasks.find((t) => t.id === q.task);
    if (!task || task.done) { await oops("Це завдання вже виконане або видалене.", "Aolo"); return; }
    const state = readState();
    state.snoozes = (state.snoozes || []).filter((x) => x.taskId !== task.id);
    writeState(state);
    const next = completeTask(task, now, s.defaultTaskTime);
    await commit(data);
    await oops(next ? `Наступного разу: ${relativeDayLabel(next, now).toLowerCase()} ${hm(next)}` : task.title, "✅ Виконано");
  } else if (q.aolo === "plan") {
    await QuickLook.present(agendaText(await buildEvents(data, now), now, s.daysAhead), true);
  }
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

async function choose(title, message, labels, destructive) {
  const a = new Alert();
  a.title = title;
  if (message) a.message = message;
  labels.forEach((l, i) => (destructive && destructive.includes(i) ? a.addDestructiveAction(l) : a.addAction(l)));
  a.addCancelAction("Назад");
  return a.presentSheet();
}

async function confirm(title, message, okLabel) {
  const a = new Alert();
  a.title = title;
  if (message) a.message = message;
  a.addDestructiveAction(okLabel || "Видалити");
  a.addCancelAction("Скасувати");
  return (await a.presentAlert()) === 0;
}

/** Зберегти файл і перепланувати сповіщення після кожної зміни. */
async function commit(data) {
  saveData(data);
  try {
    await syncNotifications(data, await buildEvents(data, new Date()), new Date());
  } catch (e) {
    console.warn(e);
  }
}

/**
 * Форма, яка при помилці відкривається знову з уже введеним текстом.
 * validate(values) → { error } | { ok: result }
 */
async function form(title, hint, fields, validate) {
  let vals = fields.map((f) => f[1]);
  for (;;) {
    const v = await ask(title, hint, fields.map((f, i) => [f[0], vals[i]]));
    if (!v) return null;
    vals = v;
    const r = validate(v);
    if (r.error) { await oops(r.error); continue; }
    return r.ok;
  }
}

// ── Завдання ──

function taskDue(t, s) {
  return parseLocal(t.due, s.defaultTaskTime);
}

function taskLabel(t, s, now) {
  const due = taskDue(t, s);
  const when = due ? `${relativeDayLabel(due, now)} ${hm(due)}` : t.due;
  const warn = !t.done && due && due <= now ? "⚠️ " : "";
  const rep = t.repeat && !t.done ? " 🔁" : "";
  return `${warn}${t.tag ? t.tag + " " : ""}${t.title} — ${when}${rep}`;
}

async function taskForm(data, task) {
  const s = mergeSettings(data);
  const now = new Date();
  const res = await form(
    task ? "Редагувати завдання" : "Нове завдання",
    "Дедлайн: «10.12 18:00», «завтра», «пт 14:00», «сьогодні 20:00».\nНагадати: «1 год, 15 хв, 0» (0 — у момент дедлайну, «ні» — без нагадувань).\nПовторювати: щодня, по буднях, щотижня, щомісяця, щороку або порожньо.",
    [
      ["Що зробити", task ? task.title : ""],
      ["Дедлайн", task ? formatUserDate(task.due, s.defaultTaskTime) : `завтра ${s.defaultTaskTime}`],
      ["Нагадати за", formatRemind(task && task.remind ? task.remind : s.taskRemindBefore)],
      ["Повторювати (необов’язково)", task ? formatRepeat(task.repeat) : ""],
      ["Примітка (необов’язково)", task ? task.note || "" : ""],
      ["Іконка (необов’язково)", task ? task.tag || "" : ""],
    ],
    (v) => {
      if (!v[0]) return { error: "Назва порожня" };
      const due = parseUserDate(v[1], now, s.defaultTaskTime);
      if (!due) return { error: `Не розумію дату «${v[1]}».\nПриклади: 10.12 18:00, завтра, пт 14:00` };
      const remind = parseRemind(v[2]);
      if (!remind) return { error: `Не розумію «${v[2]}».\nПриклад: 1 год, 15 хв, 0` };
      const repeat = parseRepeat(v[3]);
      if (repeat === null) return { error: `Не розумію «${v[3]}».\nМожна: щодня, по буднях, щотижня, щомісяця, щороку` };
      return { ok: { title: v[0], due, remind, repeat, note: v[4], tag: v[5] } };
    }
  );
  if (!res) return false;
  const t = task || { id: newTaskId(now), done: false };
  t.title = res.title;
  if (t.due !== res.due) delete t.anchorDay;
  t.due = res.due;
  t.remind = res.remind;
  if (res.repeat) t.repeat = res.repeat; else { delete t.repeat; delete t.anchorDay; }
  if (res.note) t.note = res.note; else delete t.note;
  if (res.tag) t.tag = res.tag; else delete t.tag;
  if (!task) data.tasks.push(t);
  await commit(data);
  return true;
}

async function taskActions(data, task) {
  const s = mergeSettings(data);
  const now = new Date();
  let doneLabel = "✅ Виконано";
  if (task.done) doneLabel = "↩︎ Повернути в роботу";
  else if (task.repeat) {
    const next = completeTask(JSON.parse(JSON.stringify(task)), now, s.defaultTaskTime);
    if (next) doneLabel = `✅ Виконано → наступне: ${relativeDayLabel(next, now).toLowerCase()} ${hm(next)}`;
  }
  const labels = [
    "✏️ Редагувати",
    doneLabel,
    "⏩ Перенести на +1 день",
    "🗑 Видалити",
  ];
  const i = await choose(task.title, taskLabel(task, s, now) + (task.note ? `\n${task.note}` : ""), labels, [3]);
  if (i === 0) return taskForm(data, task);
  if (i === 1) {
    if (task.done) { task.done = false; delete task.doneAt; } else completeTask(task, now, s.defaultTaskTime);
  } else if (i === 2) {
    const due = taskDue(task, s) || now;
    const moved = addDays(due, 1);
    task.due = `${dateKey(moved)} ${hm(moved)}`;
  } else if (i === 3) {
    if (!(await confirm("Видалити завдання?", task.title))) return false;
    data.tasks.splice(data.tasks.indexOf(task), 1);
  } else return false;
  await commit(data);
  return true;
}

async function manageTasks(data) {
  for (;;) {
    const s = mergeSettings(data);
    const now = new Date();
    const byDue = (a, b) => (taskDue(a, s) || 0) - (taskDue(b, s) || 0);
    const open = data.tasks.filter((t) => !t.done).sort(byDue);
    const done = data.tasks.filter((t) => t.done).sort(byDue).reverse();
    const labels = ["➕ Нове завдання", ...open.map((t) => taskLabel(t, s, now))];
    if (done.length) labels.push(`✔︎ Виконані (${done.length})`);
    const i = await choose("Завдання", open.length ? `Відкритих: ${open.length}` : "Відкритих завдань немає 🎉", labels);
    if (i === -1) return;
    if (i === 0) await taskForm(data, null);
    else if (i <= open.length) await taskActions(data, open[i - 1]);
    else await manageDone(data, done);
  }
}

async function manageDone(data, done) {
  const s = mergeSettings(data);
  const now = new Date();
  const labels = ["🧹 Видалити всі виконані", ...done.map((t) => taskLabel(t, s, now))];
  const i = await choose("Виконані", null, labels, [0]);
  if (i === -1) return;
  if (i === 0) {
    if (!(await confirm(`Видалити ${done.length} виконаних?`, null))) return;
    data.tasks = data.tasks.filter((t) => !t.done);
    await commit(data);
  } else await taskActions(data, done[i - 1]);
}

// ── Розклад ──

async function scheduleForm(data, item, template) {
  const now = new Date();
  const src = item || template;
  const res = await form(
    item ? "Редагувати пункт" : "Новий пункт розкладу",
    "Дні: «пн-пт», «пн, ср, пт», «щодня», «вихідні».\nНагадати: «10 хв, 0»; порожньо — як у налаштуваннях; «ні» — без нагадувань.\nДіє з / до — необов’язково, напр. 01.12 і 31.03.",
    [
      ["Назва", src ? src.title : ""],
      ["Іконка / тег (💻, 5Б…)", src ? src.tag || "" : ""],
      ["Дні тижня", src ? formatDays(src.days) : "пн-пт"],
      ["Початок ГГ:ХХ", src ? src.start : "10:00"],
      ["Кінець ГГ:ХХ (необов’язково)", src ? src.end || "" : "11:00"],
      ["Місце / примітка", src ? src.place || "" : ""],
      ["Нагадати за", src && src.remind ? formatRemind(src.remind) || "ні" : ""],
      ["Діє з", src && src.from ? formatUserDate(src.from).slice(0, 10) : ""],
      ["Діє до", src && src.until ? formatUserDate(src.until).slice(0, 10) : ""],
    ],
    (v) => {
      if (!v[0]) return { error: "Назва порожня" };
      const days = parseDays(v[2]);
      if (!days) return { error: `Не розумію дні «${v[2]}».\nПриклади: пн-пт, пн, ср, пт, щодня` };
      const start = parseHM(v[3]);
      if (start === null) return { error: `Не розумію час «${v[3]}»` };
      if (v[4] && (parseHM(v[4]) === null || parseHM(v[4]) <= start)) return { error: `Кінець «${v[4]}» має бути пізніше початку` };
      const remind = v[6] ? parseRemind(v[6]) : undefined;
      if (remind === null) return { error: `Не розумію «${v[6]}»` };
      const from = v[7] ? parseUserDate(v[7], now, "00:00") : "";
      if (from === null) return { error: `Не розумію дату «${v[7]}»` };
      const until = v[8] ? parseUserDate(v[8], now, "00:00") : "";
      if (until === null) return { error: `Не розумію дату «${v[8]}»` };
      const fmt = (x) => `${pad2(Math.floor(x / 60))}:${pad2(x % 60)}`;
      return {
        ok: {
          title: v[0], tag: v[1], days, start: fmt(start), end: v[4] ? fmt(parseHM(v[4])) : "",
          place: v[5], remind, from: from ? from.slice(0, 10) : "", until: until ? until.slice(0, 10) : "",
        },
      };
    }
  );
  if (!res) return false;
  const it = item || (template ? { skip: template.skip } : {});
  if (!it.skip || !it.skip.length) delete it.skip;
  for (const k of Object.keys(res)) {
    if (res[k] === undefined || res[k] === "") delete it[k];
    else it[k] = res[k];
  }
  if (!item) data.schedule.push(it);
  await commit(data);
  return true;
}

async function scheduleActions(data, item) {
  const now = new Date();
  const info = [describeScheduleItem(item), item.place, item.skip && item.skip.length ? `пропуски: ${formatDateList(item.skip)}` : ""]
    .filter(Boolean).join("\n");
  const labels = ["✏️ Редагувати", "⧉ Дублювати", "🚫 Пропустити один день", "🗑 Видалити"];
  const i = await choose(item.title, info, labels, [3]);
  if (i === 0) return scheduleForm(data, item);
  if (i === 1) {
    const copy = JSON.parse(JSON.stringify(item));
    copy.title = `${item.title} (копія)`;
    return scheduleForm(data, null, copy);
  }
  if (i === 2) {
    const d = await form("Пропустити день", "Напр. «завтра», «пт», «25.12»", [["Дата", "завтра"]], (v) => {
      const x = parseUserDate(v[0], now, "00:00");
      return x ? { ok: x.slice(0, 10) } : { error: `Не розумію дату «${v[0]}»` };
    });
    if (!d) return false;
    item.skip = [...new Set([...(item.skip || []), d])].sort();
  } else if (i === 3) {
    if (!(await confirm("Видалити пункт розкладу?", describeScheduleItem(item)))) return false;
    data.schedule.splice(data.schedule.indexOf(item), 1);
  } else return false;
  await commit(data);
  return true;
}

async function manageSchedule(data) {
  for (;;) {
    const items = [...data.schedule].sort(
      (a, b) => (parseHM(a.start) || 0) - (parseHM(b.start) || 0) || (a.days || [1])[0] - (b.days || [1])[0]
    );
    const labels = ["➕ Новий пункт", ...items.map(describeScheduleItem)];
    const i = await choose("Розклад", items.length ? "Регулярні справи, що повторюються щотижня" : "Розклад порожній", labels);
    if (i === -1) return;
    if (i === 0) await scheduleForm(data, null);
    else await scheduleActions(data, items[i - 1]);
  }
}

// ── Налаштування ──

const COLOR_PRESETS = [
  ["💜 Фіолетовий", ["#8E5BD6", "#3B2C7E"]],
  ["💙 Синій", ["#3A7BD5", "#1E3C72"]],
  ["💚 Зелений", ["#43A047", "#1B5E20"]],
  ["🧡 Помаранчевий", ["#F7971E", "#C0392B"]],
  ["🩶 Графіт", ["#485563", "#29323C"]],
  ["❤️ Червоний", ["#E53935", "#7B1F1F"]],
];

async function editSetting(data, key, title, hint, current, parse) {
  const v = await form(title, hint, [[title, current]], (x) => {
    const r = parse(x[0]);
    return r === null ? { error: `Не розумію «${x[0]}»` } : { ok: r };
  });
  if (v === null) return;
  data.settings[key] = v;
  await commit(data);
}

async function pickCalendars(data) {
  let all;
  try {
    all = await Calendar.forEvents();
  } catch (e) {
    await oops("Немає доступу до календаря.\nПараметри → Програми → Scriptable → Календарі → Повний доступ.");
    return;
  }
  for (;;) {
    const chosen = new Set(data.settings.calendars || []);
    const labels = [
      `${chosen.size ? "◻️" : "✅"} Усі календарі`,
      ...all.map((c) => `${chosen.has(c.title) ? "✅" : "◻️"} ${c.title}`),
    ];
    const i = await choose("Які календарі показувати", "Тапни, щоб увімкнути чи вимкнути", labels);
    if (i === -1) break;
    if (i === 0) chosen.clear();
    else {
      const t = all[i - 1].title;
      if (chosen.has(t)) chosen.delete(t); else chosen.add(t);
    }
    data.settings.calendars = [...chosen];
  }
  await commit(data);
}

async function manageSettings(data, path) {
  data.settings = data.settings || {};
  for (;;) {
    const s = mergeSettings(data);
    const now = new Date();
    const onOff = (b) => (b ? "увімк." : "вимк.");
    const remindParse = (x) => parseRemind(x);
    const cals = s.calendars && s.calendars.length ? s.calendars.join(", ") : "усі";
    const items = [
      [`📝 Заголовок: ${s.title}`, () => editSetting(data, "title", "Заголовок", "Напр. МОЯ РОБОТА", s.title, (x) => x || null)],
      [`☀️ Ранковий підсумок: ${s.morningSummary || "вимк."}`, () =>
        editSetting(data, "morningSummary", "Ранковий підсумок", "Час, напр. 08:00. Порожньо — вимкнути.", s.morningSummary || "",
          (x) => (!x ? "" : parseHM(x) === null ? null : fmtHM(parseHM(x))))],
      [`🔔 Нагадування про події: ${formatRemind(s.remindBefore) || "ні"}`, () =>
        editSetting(data, "remindBefore", "Нагадувати до подій", "«10 хв, 0» або «ні»", formatRemind(s.remindBefore), remindParse)],
      [`⏳ Нагадування про завдання: ${formatRemind(s.taskRemindBefore) || "ні"}`, () =>
        editSetting(data, "taskRemindBefore", "Нагадувати до дедлайнів", "«1 год, 0» або «ні»", formatRemind(s.taskRemindBefore), remindParse)],
      [`🕘 Час дедлайну без часу: ${s.defaultTaskTime}`, () =>
        editSetting(data, "defaultTaskTime", "Час дедлайну", "Якщо в завданні лише дата, напр. 09:00", s.defaultTaskTime, (x) => (parseHM(x) === null ? null : fmtHM(parseHM(x))))],
      [`🏖 Вихідні / відпустка: ${(s.offDays || []).length ? formatDateList(s.offDays) : "немає"}`, () =>
        editSetting(data, "offDays", "Вихідні / відпустка", "У ці дні розклад не діє.\nНапр. «25.12, 31.12–02.01». Порожньо — немає.",
          formatDateList(s.offDays), (x) => parseDateList(x, now))],
      [`📆 Показувати днів наперед: ${s.daysAhead}`, () =>
        editSetting(data, "daysAhead", "Днів наперед", "Від 1 до 30", String(s.daysAhead), (x) => {
          const n = Number(x);
          return Number.isInteger(n) && n >= 1 && n <= 30 ? n : null;
        })],
      ["🎨 Колір віджета", async () => {
        const c = await choose("Колір", null, [...COLOR_PRESETS.map((p) => p[0]), "✏️ Свій (два HEX)"]);
        if (c >= 0 && c < COLOR_PRESETS.length) data.settings.colors = COLOR_PRESETS[c][1];
        if (c === COLOR_PRESETS.length) {
          const v = await form("Свій колір", "HEX, напр. #8E5BD6 і #3B2C7E", [["Верх", s.colors[0]], ["Низ", s.colors[1]]], (x) =>
            x.every((h) => /^#?[0-9a-f]{6}$/i.test(h)) ? { ok: x.map((h) => (h[0] === "#" ? h : "#" + h)) } : { error: "Потрібно 6 HEX-символів" }
          );
          if (v) data.settings.colors = v;
        }
        if (c >= 0) await commit(data);
      }],
      [`🍏 «Нагадування» Apple у віджеті: ${onOff(s.includeAppleReminders)}`, async () => {
        data.settings.includeAppleReminders = !s.includeAppleReminders;
        await commit(data);
      }],
      [`📅 «Календар» Apple у віджеті: ${onOff(s.includeCalendar)}`, async () => {
        data.settings.includeCalendar = !s.includeCalendar;
        await commit(data);
      }],
    ];
    if (s.includeCalendar) items.push([`🗂 Які календарі: ${cals}`, () => pickCalendars(data)]);
    items.push(
      ["🧹 Почати з чистого розкладу", async () => {
        if (await confirm("Видалити весь розклад?", `Пунктів: ${data.schedule.length}. Завдання й налаштування залишаться.`, "Очистити")) {
          data.schedule = [];
          await commit(data);
        }
      }],
      ["📄 Де файл даних", () => oops(`${path}\n\nМожна редагувати в застосунку «Файли» → iCloud Drive → Scriptable.`, "Файл даних")]
    );
    const i = await choose("Налаштування", null, items.map((x) => x[0]), [items.length - 2]);
    if (i === -1) return;
    await items[i][1]();
  }
}

// ── Головне меню ──

async function runMenu(data, path) {
  for (;;) {
    const now = new Date();
    const events = await buildEvents(data, now);
    const pick = pickNow(events, now);
    const openTasks = data.tasks.filter((t) => !t.done).length;
    const msg = pick.primary
      ? `${pick.isCurrent ? "Зараз" : "Далі"}: ${pick.primary.title}, ${relativeDayLabel(pick.primary.start, now).toLowerCase()} ${timeRange(pick.primary)}` +
        (pick.overdue.length ? `\n⚠️ Прострочено: ${pick.overdue.length}` : "")
      : "Нічого не заплановано";
    const actions = [
      ["➕ Швидко додати завдання", () => taskForm(data, null)],
      [`☑️ Завдання (${openTasks})`, () => manageTasks(data)],
      [`🗓 Розклад (${data.schedule.length})`, () => manageSchedule(data)],
      ["📋 План на тиждень", () => QuickLook.present(agendaText(events, now, mergeSettings(data).daysAhead), true)],
      ["👀 Перегляд віджета", () => buildWidget(data, events, now, "medium").presentMedium()],
      ["⚙️ Налаштування", () => manageSettings(data, path)],
      ["🔄 Оновити нагадування", async () => oops(`Заплановано сповіщень: ${await syncNotifications(data, events, now)}`, "Готово")],
    ];
    const a = new Alert();
    a.title = "Aolo";
    a.message = msg;
    for (const [label] of actions) a.addAction(label);
    a.addCancelAction("Закрити");
    const i = await a.presentSheet();
    if (i === -1) break;
    await actions[i][1]();
  }
}

async function main() {
  const now = new Date();
  const { data, path } = await loadData();
  const q = args.queryParameters || {};
  if (q.aolo) {
    await handleAction(q, data);
    Script.complete();
    return;
  }
  const events = await buildEvents(data, now);

  if (config.runsInWidget) {
    const state = readState();
    if (!state.lastSync || now.getTime() - state.lastSync > 3 * 60 * MS_MIN) {
      try { await syncNotifications(data, events, now); } catch (e) { console.warn(e); }
    }
    Script.setWidget(buildWidget(data, events, now, config.widgetFamily, args.widgetParameter));
  } else if (config.runsWithSiri || !config.runsInApp) {
    // Запуск зі «Швидких команд» (автоматизація) — тихо оновлюємо нагадування.
    const n = await syncNotifications(data, events, now);
    Script.setShortcutOutput(`Aolo: заплановано ${n} нагадувань.\n` + agendaText(events.slice(0, 8), now, 1));
  } else {
    await syncNotifications(data, events, now);
    await runMenu(data, path);
  }
  Script.complete();
}

if (typeof Script !== "undefined") await main();
