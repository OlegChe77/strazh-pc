// Вымышленные данные для скриншотов в README (только при разработке: STRAZH_DEMO=1 и STRAZH_TEST_DIR).
// Настоящие находки, пути и файлы вашего ПК в публичные картинки не попадают.
const fs = require('fs');
const path = require('path');

const findings = [
  { level: 'bad', kind: 'process', title: 'Программа «sysupdate-helper» грузит процессор на 94% и ходит на адрес майнинга',
    what: 'Это маленькая программа, которая запустилась сама и целыми днями считает чужие криптомонеты на вашем компьютере. Лежит во временной папке, подписи разработчика у неё нет.',
    risk: 'Компьютер тормозит и греется, быстрее изнашивается, растёт счёт за электричество. Деньги от «добычи» получает чужой человек.',
    advice: 'Обезвредить: остановлю программу, отключу её запуск при включении Windows и уберу файл в карантин. Ничего не удаляется, вернуть можно в любой момент.',
    path: 'C:\Users\Anna\AppData\Local\Temp\svc_cache\sysupdate-helper.exe',
    reasons: ['Лежит во временной папке, а не в «Program Files»', 'Нет цифровой подписи разработчика', 'Соединение с адресом пула майнинга (порт 3333)', 'Процессор занят на 94% уже 40 минут'],
    actions: ['neutralize', 'reveal'] },
  { level: 'warn', kind: 'share', title: 'Папка «Семейные фото» открыта для всех в вашей сети',
    what: 'Эту папку по сети может открыть любой компьютер или телефон, подключённый к вашему Wi-Fi: пароль для входа не нужен.',
    risk: 'Если к сети подключится гость, сосед или заражённая техника, они смогут посмотреть и скопировать ваши фото.',
    advice: 'Если вы сами не открывали эту папку для семьи, закройте общий доступ. Сами фото останутся на месте.',
    path: 'D:\Семейные фото',
    reasons: ['Общий доступ включён для группы «Все»', 'Пароль для входа не требуется'],
    actions: ['closeshare', 'reveal'] },
  { level: 'warn', kind: 'secret', title: 'На рабочем столе лежит файл с паролями',
    what: 'В текстовом файле «пароли.txt» найдены строки вида «логин: … пароль: …» для почты и банка.',
    risk: 'Любая вредная программа или человек, севший за ваш компьютер, прочитает его за секунду.',
    advice: 'Перенесите пароли в защищённое место: «Ещё → Сейф для паролей». Могу убрать файл в защищённую папку, ничего не удаляется.',
    path: 'C:\Users\Anna\Desktop\пароли.txt',
    reasons: ['В имени файла слово «пароли»', 'Внутри 6 строк с логинами и паролями'],
    actions: ['quarantine', 'reveal'] },
  { level: 'ok', kind: 'cloud', title: 'Облачная папка Яндекс.Диска: паролей внутри не нашёл',
    what: 'Это папка, которая сама копируется в интернет. Я посмотрел её содержимое: личных данных и паролей на виду нет.',
    risk: 'Пока в папке нет ничего секретного, опасаться нечего. Следите, чтобы туда не попадали сканы документов без пароля.',
    advice: 'Ничего делать не нужно.',
    path: 'C:\Users\Anna\Yandex.Disk',
    reasons: ['Проверено файлов: 214', 'Паролей и ключей не найдено'],
    actions: ['reveal'] }
];
const stats = { startup: 18, processes: 142, connections: 37, shares: 2, ports: 3, files: 1842 };

function prepare(dir) {
  const sharp = require('sharp');
  for (const d of ['pictures', 'videos', 'documents', 'desktop', 'downloads', 'music', 'data']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  const mk = async (rel, w, h, q, seed, mtime) => {
    const raw = Buffer.alloc(w * h * 3); for (let i = 0; i < raw.length; i++) raw[i] = ((i * 7 + seed * 31 + (i >> 5) * 13) & 255) ^ (((i * 2654435761) >>> 24) & 31);
    const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true });
    await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: q }).toFile(f);
    if (mtime) fs.utimesSync(f, mtime, mtime);
  };
  return (async () => {
    const d = y => new Date(y, 6, 14);
    await mk('pictures/Отпуск/IMG_20230714_102301.jpg', 3000, 2000, 95, 1, d(2023));
    await mk('pictures/Отпуск/IMG_20230714_102355.jpg', 3000, 2000, 95, 2, d(2023));
    await mk('pictures/Отпуск/IMG_20230715_181200.jpg', 3000, 2000, 95, 3, d(2023));
    await mk('pictures/День рождения/IMG_20240302_193011.jpg', 2800, 1900, 96, 4, d(2024));
    await mk('pictures/Дача/IMG_20220521_120000.jpg', 2600, 1700, 94, 5, d(2022));
    fs.copyFileSync(path.join(dir, 'pictures/Отпуск/IMG_20230714_102301.jpg'), path.join(dir, 'downloads', 'IMG_20230714_102301 (1).jpg'));
    const inst = path.join(dir, 'downloads', 'Setup_VideoPlayer_4.2.exe'); fs.writeFileSync(inst, Buffer.alloc(48 * 1024 * 1024, 7));
    const old = new Date(Date.now() - 200 * 864e5); fs.utimesSync(inst, old, old);
  })();
}
// вымышленный журнал камеры и микрофона
function camera() {
  const at = (days, h, m) => { const d = new Date(); d.setDate(d.getDate() - days); d.setHours(h, m, 0, 0); return d.getTime(); };
  const row = (id, device, name, start, sec, trusted) => ({ id: 'c' + id, device, name, path: null, start, end: sec === null ? null : start + sec * 1000, lost: false, missed: false, before: false, trusted: !!trusted });
  return {
    ok: true, enabled: true, error: null, autostart: { supported: true, on: true },
    now: [{ ...row(9, 'mic', 'Программа для звонков', Date.now() - 6 * 60000, null, true) }],
    log: [row(8, 'camera', 'helper-tool', at(1, 23, 41), 38), row(7, 'camera', 'Программа для звонков', at(1, 19, 5), 1980, true), row(6, 'mic', 'Программа для звонков', at(1, 19, 5), 1980, true), row(5, 'mic', 'Браузер', at(3, 12, 17), 9)],
    trusted: [{ key: 'camera|call', name: 'Программа для звонков', device: 'camera' }, { key: 'mic|call', name: 'Программа для звонков', device: 'mic' }]
  };
}
// вымышленный расход интернета
function traffic(period) {
  const MB = 1024 ** 2, k = { watch: 0.02, today: 1, week: 5.5, month: 21 }[period] || 1, now = Date.now(), d = new Date(); d.setHours(0, 0, 0, 0);
  const row = (id, name, rx, tx, o = {}) => ({ id: 'n' + id, name, path: null, hint: '', sys: false, gone: false, unknown: false, rx: rx * MB, tx: tx * MB, ...o });
  const base = [[1, 'Браузер', 3480, 164], [2, 'Магазин игр', 2150, 48], [3, 'Облачный диск', 96, 612], [4, 'Службы Windows (обновления, время и другое)', 540, 12, { sys: true }], [5, 'Программа для звонков', 210, 185], [6, 'Музыка', 118, 3], [7, 'Антивирус', 64, 5]];
  const rows = base.map(([id, n, rx, tx, o]) => row(id, n, rx * k, tx * k, o));
  return { ok: true, period, error: null, waiting: false, since: now - 25 * 60000, from: period === 'watch' ? now - 25 * 60000 : d.getTime() - ({ week: 6, month: 29 }[period] || 0) * 864e5,
    total: { rx: rows.reduce((s, r) => s + r.rx, 0), tx: rows.reduce((s, r) => s + r.tx, 0) }, rows,
    now: { at: now, sec: 60, rows: [row(2, 'Магазин игр', 312, 6), row(1, 'Браузер', 41, 2), row(3, 'Облачный диск', 1, 18)] } };
}
const speed = () => { const s = Date.now() / 1000; return { ok: true, rx: Math.round(s % 1e5 * 6.1 * 1024 ** 2), tx: Math.round(s % 1e5 * 0.45 * 1024 ** 2), up: 1, at: s * 1000 }; };
module.exports = { findings, stats, prepare, camera, traffic, speed };
