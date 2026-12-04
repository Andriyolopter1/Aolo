// Smoke-тест меню та форм із заглушками API Scriptable (Alert, FileManager, Notification, віджет).
// Імітує натискання користувача: кожна відповідь у черзі — номер кнопки
// або { fields: [...], pick } для форми з полями.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

function makeEnv() {
  const files = new Map();
  const queue = [];
  const shown = [];
  const pending = [];

  class Alert {
    constructor() { this.fields = []; this.actions = []; this.values = []; }
    addTextField(ph, v) { this.fields.push([ph, v]); }
    addAction(l) { this.actions.push(l); }
    addDestructiveAction(l) { this.actions.push(l); }
    addCancelAction() {}
    textFieldValue(i) { return this.values[i]; }
    async present() {
      shown.push({ title: this.title, message: this.message, actions: this.actions, fields: this.fields });
      if (!queue.length) throw new Error(`Немає відповіді для «${this.title}»`);
      const r = queue.shift();
      if (typeof r === "object") {
        this.values = this.fields.map((f, i) => (r.fields[i] === undefined ? f[1] : r.fields[i]));
        return r.pick || 0;
      }
      if (typeof r === "string") {
        const i = this.actions.findIndex((a) => a.includes(r));
        if (i === -1) throw new Error(`Немає кнопки «${r}» у «${this.title}»: ${this.actions.join(" | ")}`);
        return i;
      }
      return r;
    }
    presentAlert() { return this.present(); }
    presentSheet() { return this.present(); }
  }

  const fm = {
    documentsDirectory: () => "/docs",
    joinPath: (a, b) => `${a}/${b}`,
    fileExists: (p) => files.has(p),
    writeString: (p, s) => files.set(p, s),
    readString: (p) => files.get(p),
    isFileStoredIniCloud: () => false,
  };

  class Notification {
    static async allPending() { return [...pending]; }
    static async removePending(ids) { for (const id of ids) pending.splice(pending.findIndex((n) => n.identifier === id), 1); }
    setTriggerDate(d) { this.at = d; }
    async schedule() { pending.push(this); }
  }

  const stub = () => new Proxy(function () {}, {
    get: (t, k) => (k === "then" ? undefined : stub()),
    set: () => true,
    apply: () => stub(),
    construct: () => stub(),
  });
  class ListWidget {
    addText() { return {}; }
    addStack() { return Object.assign(new ListWidget(), { layoutHorizontally() {}, layoutVertically() {}, topAlignContent() {}, centerAlignContent() {}, setPadding() {} }); }
    addSpacer() {}
    setPadding() {}
    async presentMedium() {}
  }

  const globals = {
    Alert, Notification, ListWidget,
    FileManager: { iCloud: () => fm, local: () => fm },
    Color: class {}, LinearGradient: class {}, Size: class {}, Font: stub(),
    URLScheme: { forRunningScript: () => "scriptable:///run/Aolo" },
    QuickLook: { present: async (t) => shown.push({ quicklook: t }) },
    Reminder: { allIncomplete: async () => [] },
    CalendarEvent: { between: async () => [] },
    config: { runsInApp: true }, args: {}, Script: { complete() {}, setWidget() {}, setShortcutOutput() {} },
    console,
  };
  return { files, queue, shown, pending, globals };
}

function load(env) {
  const src = fs.readFileSync(path.join(__dirname, "..", "scriptable", "Aolo.js"), "utf8")
    .replace(/if \(typeof Script !== "undefined"\) await main\(\);\s*$/, "");
  const names = Object.keys(env.globals);
  const exportsList = "loadData, runMenu, buildEvents, buildWidget, main";
  return new Function(...names, `${src}\nreturn { ${exportsList} };`)(...names.map((n) => env.globals[n]));
}

const readData = (env) => JSON.parse(env.files.get("/docs/aolo-data.json"));

test("повний сценарій: розклад, завдання, налаштування", async () => {
  const env = makeEnv();
  const A = load(env);
  const { data, path: p } = await A.loadData();
  assert.equal(p, "/docs/aolo-data.json");

  const q = env.queue;
  q.push(
    // Налаштування → очистити розклад
    "Налаштування", "Почати з чистого", "Очистити",
    // заголовок + відпустка + колір
    "Заголовок", { fields: ["МОЯ РОБОТА"] },
    "Вихідні", { fields: ["25.12, 31.12–02.01"] },
    "Колір", "Синій",
    -1,
    // Розклад → новий пункт (спершу з помилкою в днях, потім виправлено)
    "Розклад", "Новий пункт",
    { fields: ["Стендап", "🗣", "пн-хз", "09:30", "09:45", "Zoom", "5 хв, 0"] },
    0, // OK на помилці
    { fields: [undefined, undefined, "пн-пт"] },
    // редагувати його: змінити час
    "Стендап", "Редагувати", { fields: [undefined, undefined, undefined, "10:00", "10:15"] },
    // дублювати й перейменувати
    "Стендап", "Дублювати", { fields: ["Ретро", undefined, "пт", "16:00", "17:00", "", ""] },
    // пропустити день у Ретро
    "Ретро", "Пропустити", { fields: ["25.12"] },
    // видалити Ретро
    "Ретро", "Видалити", 0,
    -1,
    // Швидко додати завдання
    "Швидко додати", { fields: ["Звіт", "10.12 18:00", "1 год, 0", "клієнту X"] },
    // Завдання → редагувати, перенести, виконати
    "Завдання", "Звіт", "Редагувати", { fields: ["Звіт за грудень"] },
    "Звіт за грудень", "Перенести",
    "Звіт за грудень", "Виконано",
    "Виконані", "Видалити всі", 0,
    -1,
    "План на тиждень",
    "Перегляд віджета",
    -1 // закрити
  );
  await A.runMenu(data, p);
  assert.equal(q.length, 0, "усі відповіді використані");

  const saved = readData(env);
  assert.equal(saved.settings.title, "МОЯ РОБОТА");
  assert.deepEqual(saved.settings.colors, ["#3A7BD5", "#1E3C72"]);
  assert.equal(saved.settings.offDays.length, 4);
  assert.equal(saved.schedule.length, 1);
  assert.deepEqual(saved.schedule[0], {
    title: "Стендап", tag: "🗣", days: [1, 2, 3, 4, 5], start: "10:00", end: "10:15", place: "Zoom", remind: [5, 0],
  });
  assert.equal(saved.tasks.length, 0, "виконані видалено");

  const err = env.shown.find((s) => s.title === "Помилка");
  assert.match(err.message, /пн-хз/);
  assert.ok(env.shown.some((s) => s.quicklook && s.quicklook.includes("Стендап")));
  // сповіщення заплановані для стендапу (5 хв і 0)
  assert.ok(env.pending.length > 0);
  assert.ok(env.pending.every((n) => n.threadIdentifier === "aolo"));
  assert.ok(env.pending.some((n) => n.title.startsWith("🔔 Через 5 хв: Стендап")));
});

test("завдання: повернути з виконаних і видалити", async () => {
  const env = makeEnv();
  const A = load(env);
  const { data, path: p } = await A.loadData();
  env.queue.push(
    "Швидко додати", { fields: ["Оплатити", "завтра", "ні"] },
    "Завдання", "Оплатити", "Виконано",
    "Виконані", "Оплатити", "Повернути",
    "Оплатити", "Видалити", 0,
    -1, -1
  );
  await A.runMenu(data, p);
  assert.equal(readData(env).tasks.length, 0);
});

test("віджет будується для всіх розмірів", async () => {
  const env = makeEnv();
  const A = load(env);
  const { data } = await A.loadData();
  const now = new Date(2026, 11, 3, 9, 40);
  const events = await A.buildEvents(data, now);
  for (const f of ["small", "medium", "large", "accessoryRectangular", "accessoryInline", "accessoryCircular"]) {
    assert.ok(A.buildWidget(data, events, now, f));
  }
  assert.ok(A.buildWidget({ schedule: [], tasks: [] }, [], now, "medium"));
});

test("дублювання зі скасуванням не залишає копії", async () => {
  const env = makeEnv();
  const A = load(env);
  const { data, path: p } = await A.loadData();
  const before = data.schedule.length;
  env.queue.push("Розклад", "Глибока робота", "Дублювати", -1, -1, -1);
  await A.runMenu(data, p);
  assert.equal(data.schedule.length, before);
});
