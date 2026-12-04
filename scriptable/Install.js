// Установник Aolo: завантажує актуальний scriptable/Aolo.js з GitHub
// і зберігає його в Scriptable як скрипт «Aolo». Повторний запуск = оновлення.
const URL = "https://raw.githubusercontent.com/Andriyolopter1/Aolo/claude/exciting-euler-lsfi9r/scriptable/Aolo.js";

let fm;
try { fm = FileManager.iCloud(); } catch (e) { fm = FileManager.local(); }

const alert = new Alert();
try {
  const code = await new Request(URL).loadString();
  if (!code.includes("Aolo")) throw new Error("завантажено щось не те");
  fm.writeString(fm.joinPath(fm.documentsDirectory(), "Aolo.js"), code);
  alert.title = "✅ Aolo встановлено";
  alert.message = "Закрий цей скрипт. У списку скриптів з’явився «Aolo», запусти його.";
} catch (e) {
  alert.title = "Не вдалося завантажити";
  alert.message = `Перевір інтернет і спробуй ще раз.\n\n${e}`;
}
alert.addAction("OK");
await alert.presentAlert();
Script.complete();
