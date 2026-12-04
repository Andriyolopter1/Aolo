// Тести чистої логіки з scriptable/Aolo.js (регіон `core`), без API Scriptable.
// Запуск: node --test
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const src = fs.readFileSync(path.join(__dirname, "..", "scriptable", "Aolo.js"), "utf8");
const core = src.slice(src.indexOf("// #region core"), src.indexOf("// #endregion core"));
const names = [
  "DEFAULT_DATA", "parseHM", "parseLocal", "expandEvents", "pickNow", "relativeDayLabel",
  "planNotifications", "nextRefresh", "parseDays", "parseRemind", "agendaText", "timeRange",
  "formatDays", "formatRemind", "parseUserDate", "formatUserDate", "parseDateList", "formatDateList",
  "describeScheduleItem",
];
const A = new Function(`${core}\nreturn { ${names.join(", ")} };`)();

// Четвер, 3 грудня 2026, 09:40
const NOW = new Date(2026, 11, 3, 9, 40);

const data = {
  settings: { remindBefore: [10, 0], taskRemindBefore: [60] },
  schedule: [
    { title: "Стендап", tag: "🗣", days: [1, 2, 3, 4, 5], start: "09:30", end: "09:45", place: "Zoom" },
    { title: "Глибока робота", days: [1, 2, 3, 4, 5], start: "10:00", end: "12:00" },
    { title: "Спорт", days: [6], start: "11:00" },
  ],
  tasks: [
    { id: "a", title: "Звіт", due: "2026-12-03 15:00" },
    { id: "b", title: "Прострочене", due: "2026-12-02" },
    { id: "c", title: "Готово", due: "2026-12-03 11:00", done: true },
    { id: "d", title: "Далеко", due: "2027-01-20 10:00" },
  ],
};

test("parseHM / parseLocal", () => {
  assert.equal(A.parseHM("09:35"), 575);
  assert.equal(A.parseHM("24:00"), null);
  assert.equal(A.parseHM("abc"), null);
  assert.deepEqual(A.parseLocal("2026-12-05 18:30"), new Date(2026, 11, 5, 18, 30));
  assert.deepEqual(A.parseLocal("2026-12-05T08:05"), new Date(2026, 11, 5, 8, 5));
  assert.deepEqual(A.parseLocal("2026-12-05", "07:15"), new Date(2026, 11, 5, 7, 15));
  assert.equal(A.parseLocal("2026-02-31"), null);
  assert.equal(A.parseLocal("завтра"), null);
});

test("expandEvents: розклад по днях тижня, завдання, done і горизонт", () => {
  const ev = A.expandEvents(data, NOW, 7);
  const titles = ev.map((e) => e.title);
  assert.ok(!titles.includes("Готово"));
  assert.ok(!titles.includes("Далеко"));
  assert.ok(titles.includes("Прострочене"));
  // Спорт лише в суботу 5.12
  const sport = ev.filter((e) => e.title === "Спорт");
  assert.equal(sport.length, 1);
  assert.deepEqual(sport[0].start, new Date(2026, 11, 5, 11, 0));
  assert.deepEqual(sport[0].end, new Date(2026, 11, 5, 11, 30)); // defaultDuration 30
  // Стендап: Чт, Пт, Пн, Вт, Ср = 5 разів за 7 днів
  assert.equal(ev.filter((e) => e.title === "Стендап").length, 5);
  // відсортовано
  for (let i = 1; i < ev.length; i++) assert.ok(ev[i - 1].start <= ev[i].start);
});

test("expandEvents: offDays, from/until, skip", () => {
  const d = {
    settings: { offDays: ["2026-12-04"] },
    schedule: [
      { title: "X", start: "10:00", end: "11:00", until: "2026-12-06" },
      { title: "Y", start: "12:00", skip: ["2026-12-03"] },
    ],
    tasks: [],
  };
  const ev = A.expandEvents(d, NOW, 7);
  const xDays = ev.filter((e) => e.title === "X").map((e) => e.start.getDate());
  assert.deepEqual(xDays, [3, 5, 6]);
  const yDays = ev.filter((e) => e.title === "Y").map((e) => e.start.getDate());
  assert.deepEqual(yDays, [5, 6, 7, 8, 9]);
});

test("pickNow: поточна подія, далі, прострочені", () => {
  const ev = A.expandEvents(data, NOW, 7);
  const p = A.pickNow(ev, NOW);
  assert.equal(p.isCurrent, true);
  assert.equal(p.primary.title, "Стендап");
  assert.equal(p.next.title, "Глибока робота");
  assert.deepEqual(p.overdue.map((e) => e.title), ["Прострочене"]);

  const later = new Date(2026, 11, 3, 12, 30);
  const p2 = A.pickNow(ev, later);
  assert.equal(p2.isCurrent, false);
  assert.equal(p2.primary.title, "Звіт");
  assert.equal(p2.next.title, "Стендап"); // п’ятниця, 09:30
  assert.deepEqual(p2.next.start, new Date(2026, 11, 4, 9, 30));
});

test("relativeDayLabel", () => {
  assert.equal(A.relativeDayLabel(new Date(2026, 11, 3, 23), NOW), "Сьогодні");
  assert.equal(A.relativeDayLabel(new Date(2026, 11, 4, 1), NOW), "Завтра");
  assert.equal(A.relativeDayLabel(new Date(2026, 11, 7), NOW), "Понеділок");
  assert.equal(A.relativeDayLabel(new Date(2026, 11, 20), NOW), "20.12");
});

test("planNotifications: лише майбутні, з текстом і лімітом", () => {
  const ev = A.expandEvents(data, NOW, 7);
  const plan = A.planNotifications(ev, NOW, 60);
  assert.ok(plan.every((p) => p.at > NOW));
  assert.ok(plan.length <= 60);
  const first = plan[0];
  assert.equal(first.title, "🔔 Через 10 хв: Глибока робота");
  assert.deepEqual(first.at, new Date(2026, 11, 3, 9, 50));
  const task = plan.find((p) => p.id === "aolo:t:a:60");
  assert.equal(task.title, "⏳ 1 год до дедлайну: Звіт");
  assert.equal(task.body, "до 15:00");
  assert.equal(new Set(plan.map((p) => p.id)).size, plan.length, "унікальні id");
  assert.equal(A.planNotifications(ev, NOW, 3).length, 3);
});

test("nextRefresh не пізніше кінця поточної події", () => {
  const ev = A.expandEvents(data, NOW, 7);
  const p = A.pickNow(ev, NOW);
  assert.deepEqual(A.nextRefresh(p, NOW), new Date(2026, 11, 3, 9, 45));
});

test("parseDays / parseRemind", () => {
  assert.deepEqual(A.parseDays("1, 3,5"), [1, 3, 5]);
  assert.deepEqual(A.parseDays("пн-пт"), [1, 2, 3, 4, 5]);
  assert.deepEqual(A.parseDays("Пн–Пт, Нд"), [1, 2, 3, 4, 5, 7]);
  assert.deepEqual(A.parseDays("пн, ср, пт"), [1, 3, 5]);
  assert.deepEqual(A.parseDays("пт-пн"), [1, 5, 6, 7]);
  assert.deepEqual(A.parseDays("щодня"), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(A.parseDays("вихідні"), [6, 7]);
  assert.equal(A.parseDays("пн-хз"), null);
  assert.equal(A.parseDays("0,8"), null);
  assert.equal(A.parseDays(""), null);
  assert.deepEqual(A.parseRemind("30, 0"), [30, 0]);
  assert.deepEqual(A.parseRemind(""), []);
  assert.equal(A.parseRemind("-5"), null);
  assert.deepEqual(A.parseRemind("1 год, 15 хв, 0"), [60, 15, 0]);
  assert.deepEqual(A.parseRemind("2г; 1д"), [120, 1440]);
  assert.deepEqual(A.parseRemind("ні"), []);
  assert.equal(A.parseRemind("скоро"), null);
});

test("DEFAULT_DATA дає валідні події", () => {
  const ev = A.expandEvents(A.DEFAULT_DATA, NOW, 7);
  assert.ok(ev.length > 0);
  assert.ok(A.agendaText(ev, NOW, 7).includes("Сьогодні"));
});

test("formatDays / formatRemind — зворотні до парсерів", () => {
  assert.equal(A.formatDays([1, 2, 3, 4, 5]), "Пн–Пт");
  assert.equal(A.formatDays([1, 3, 5]), "Пн, Ср, Пт");
  assert.equal(A.formatDays([1, 2, 4, 5, 6, 7]), "Пн, Вт, Чт–Нд");
  assert.equal(A.formatDays([]), "щодня");
  for (const d of [[1, 2, 3, 4, 5], [1, 3, 5], [6, 7], [1, 2, 4, 5, 6, 7], [2]]) {
    assert.deepEqual(A.parseDays(A.formatDays(d)), d);
  }
  assert.equal(A.formatRemind([60, 15, 0, 1440]), "1 год, 15 хв, 0, 1 д");
  assert.deepEqual(A.parseRemind(A.formatRemind([90, 60, 0])), [90, 60, 0]);
});

test("parseUserDate: зручні формати дат", () => {
  // NOW = Чт 03.12.2026 09:40
  const p = (s) => A.parseUserDate(s, NOW, "09:00");
  assert.equal(p("10.12 18:00"), "2026-12-10 18:00");
  assert.equal(p("10.12.2026 18.30"), "2026-12-10 18:30");
  assert.equal(p("10.12"), "2026-12-10 09:00");
  assert.equal(p("01.01"), "2027-01-01 09:00"); // минула дата → наступний рік
  assert.equal(p("5/1/27"), "2027-01-05 09:00");
  assert.equal(p("2026-12-24 07:05"), "2026-12-24 07:05");
  assert.equal(p("завтра"), "2026-12-04 09:00");
  assert.equal(p("сьогодні 20:00"), "2026-12-03 20:00");
  assert.equal(p("Сьогодні о 20:00"), "2026-12-03 20:00");
  assert.equal(p("післязавтра 8:15"), "2026-12-05 08:15");
  assert.equal(p("пт 14:00"), "2026-12-04 14:00");
  assert.equal(p("чт 09:00"), "2026-12-10 09:00"); // сьогоднішній час уже минув
  assert.equal(p("чт 18:00"), "2026-12-03 18:00");
  assert.equal(p("18:00"), "2026-12-03 18:00");
  assert.equal(p("31.02"), null);
  assert.equal(p("колись"), null);
  assert.equal(p("10.12 25:00"), null);
  // те, що показуємо в полі редагування, читається назад
  assert.equal(p(A.formatUserDate("2026-12-10 18:00")), "2026-12-10 18:00");
});

test("parseDateList / formatDateList: відпустки й свята", () => {
  assert.deepEqual(A.parseDateList("25.12, 31.12–02.01", NOW), ["2026-12-25", "2026-12-31", "2027-01-01", "2027-01-02"]);
  assert.deepEqual(A.parseDateList("28.12-30.12", NOW), ["2026-12-28", "2026-12-29", "2026-12-30"]);
  assert.deepEqual(A.parseDateList("", NOW), []);
  assert.equal(A.parseDateList("25.12, якось", NOW), null);
  const keys = ["2026-12-25", "2026-12-31", "2027-01-01", "2027-01-02"];
  assert.equal(A.formatDateList(keys), "25.12.2026, 31.12.2026–02.01.2027");
  assert.deepEqual(A.parseDateList(A.formatDateList(keys), NOW), keys);
});

test("describeScheduleItem", () => {
  assert.equal(
    A.describeScheduleItem({ title: "Стендап", tag: "🗣", days: [1, 2, 3, 4, 5], start: "09:30", end: "09:45" }),
    "Пн–Пт 09:30–09:45 · 🗣 Стендап"
  );
});
