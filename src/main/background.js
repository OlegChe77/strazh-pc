// Работа в фоне: значок у часов, запуск вместе с Windows, предупреждения. Всё это есть, только пока пользователь включил наблюдение.
const { app, Tray, Menu, Notification, nativeImage } = require('electron');
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const names = require('./names');

const TRAY_ARG = names.TRAY_ARG;
const PORTABLE = process.env.PORTABLE_EXECUTABLE_FILE || null;

// ---------- запуск вместе с Windows (HKCU\…\Run, видно в «Диспетчере задач → Автозагрузка») ----------
// У portable-версии настоящий путь лежит в переменной: process.execPath указывает во временную папку.
const startCommand = () => ({ path: PORTABLE || process.execPath, args: [TRAY_ARG] });
const autostart = {
  supported: () => app.isPackaged,                 // из папки разработки в автозагрузку не прописываемся
  isOn() {
    if (!app.isPackaged) return false;
    // openAtLogin сравнивает и аргументы, а «--tray» Electron читает обратно как пустой список, поэтому ищем свою запись сами.
    // enabled = не отключено в «Диспетчере задач».
    const { path: exe } = startCommand();
    return app.getLoginItemSettings({ path: exe }).launchItems.some(i => i.name === names.RUN_NAME && i.enabled && i.path.toLowerCase() === exe.toLowerCase());
  },
  set(on) { if (app.isPackaged) app.setLoginItemSettings({ ...startCommand(), openAtLogin: !!on, enabled: !!on, name: names.RUN_NAME }); }
};

// ---------- значок у часов ----------
function createTray({ onOpen, onCamera, onQuit }) {
  let tray = null, onBalloon = null, tip = '';
  return {
    show(text) {
      if (!tray) {
        tray = new Tray(nativeImage.createFromPath(path.join(__dirname, '..', '..', 'build', 'icon.png')).resize({ width: 32, height: 32, quality: 'best' }));
        tray.on('click', onOpen);
        tray.on('balloon-click', () => { if (onBalloon) onBalloon(); });
        tray.setContextMenu(Menu.buildFromTemplate([
          { label: 'Открыть «Страж ПК»', click: onOpen },
          { label: 'Кто смотрит в камеру?', click: onCamera },
          { type: 'separator' },
          { label: 'Выход', click: onQuit }
        ]));
      }
      if (text !== tip) { tip = text; tray.setToolTip(text.slice(0, 120)); }
    },
    hide() { if (tray) { tray.destroy(); tray = null; tip = ''; } },
    balloon(title, content, onClick) { if (tray) { onBalloon = onClick; tray.displayBalloon({ title: title.slice(0, 62), content, iconType: 'info' }); } }
  };
}

// ---------- предупреждение ----------
// Обычное уведомление Windows требует ярлык программы в меню «Пуск» (Electron создаёт его сам). У portable-версии ярлык вёл бы
// во временную папку, поэтому там — подсказка от значка у часов: по нажатию откроется экран, где есть та же кнопка «Это моё».
// Windows показывает баннер только от программы, которую знает; иначе уведомление молча падает в центр уведомлений (проверено).
// Ярлыка в меню «Пуск» для этого бывает мало, поэтому записываем имя и значок программы и в реестр (так же делает Firefox).
// Запись убирает деинсталлятор (build/installer.nsh).
let registered = null;
function registerToasts() {
  if (PORTABLE || !(app.isPackaged || process.env.STRAZH_TEST_TOAST)) return Promise.resolve();
  if (registered) return registered;
  const key = 'HKCU\\Software\\Classes\\AppUserModelId\\' + names.APP_ID, icon = path.join(app.getPath('userData'), 'icon.png');
  try { fs.writeFileSync(icon, fs.readFileSync(path.join(__dirname, '..', '..', 'build', 'icon.png'))); } catch { /* без значка тоже работает */ }
  const add = (name, value) => new Promise(done => execFile('reg.exe', ['add', key, '/v', name, '/d', value, '/f'], { windowsHide: true }, () => done()));
  return (registered = add('DisplayName', 'Страж ПК').then(() => add('IconUri', icon)));
}

const live = new Set();                            // иначе уведомление соберёт сборщик мусора и нажатия пропадут
async function notify({ title, body, tray, onOpen, onTrust }) {
  if (PORTABLE || !Notification.isSupported()) return tray.balloon(title, body, onOpen);
  await registerToasts();
  const n = new Notification({ title, body, actions: [{ type: 'button', text: 'Это моё, не предупреждать' }, { type: 'button', text: 'Показать' }] });
  live.add(n); if (live.size > 20) live.delete(live.values().next().value);
  const done = () => live.delete(n);
  n.on('click', () => { done(); onOpen(); });
  n.on('action', (d, i) => { done(); const at = d && Number.isInteger(d.actionIndex) ? d.actionIndex : i; if (at === 0) onTrust(); else onOpen(); });
  n.on('failed', () => { done(); tray.balloon(title, body, onOpen); });
  n.show();
}

module.exports = { autostart, createTray, notify, registerToasts, TRAY_ARG, PORTABLE };
