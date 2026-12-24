// «Кто смотрит в камеру?» — какие программы включают камеру и микрофон.
// Источник: Windows сама записывает в реестр, когда программа начала и закончила пользоваться камерой или микрофоном
// (CapabilityAccessManager\ConsentStore). Мы только читаем эти записи: саму камеру и микрофон не включаем и не слушаем.
const fs = require('fs');
const os = require('os');
const path = require('path');

const BASE = 'Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\';
const DEVICES = { camera: 'webcam', mic: 'microphone' };
const POLL_MS = 2000;
const MAX_ENTRIES = 1000;
const REPEAT_MS = 5 * 60 * 1000;   // об одной и той же программе не предупреждаем чаще, чем раз в 5 минут (в журнал пишем всё)

// ---------- разбор записей Windows ----------
// FILETIME (сотни наносекунд с 1601 года) → миллисекунды; 0 остаётся нулём («ещё пользуется»), нет значения → null
function fileTimeToMs(v) {
  if (v === null || v === undefined) return null;
  const n = BigInt(v);
  return n === 0n ? 0 : Number((n - 116444736000000000n) / 10000n);
}
// Имя раздела: у обычных программ — путь, где «\» заменён на «#»; у программ из Магазина — имя пакета.
function parseKey(name, nonPackaged) {
  if (!nonPackaged) return { key: name.toLowerCase(), path: null, pkg: name };
  const p = name.replace(/#/g, '\\');
  return { key: p.toLowerCase(), path: p, pkg: null };
}

// Чтение всех записей: [{ device, key, path, pkg, start, stop }]
function readRows(win = require('./lib/win'), base = BASE) {
  const rows = new Map();
  const add = (h, sub, device, name, nonPackaged) => {
    const k = win.openKey(h, sub + '\\' + name); if (k === null) return;
    let start, stop;
    try { start = fileTimeToMs(win.qword(k, 'LastUsedTimeStart')); stop = fileTimeToMs(win.qword(k, 'LastUsedTimeStop')); } finally { win.closeKey(k); }
    if (!start) return;                                  // разрешение есть, но программа ни разу не пользовалась
    const r = { device, ...parseKey(name, nonPackaged), start, stop }, id = device + '|' + r.key, old = rows.get(id);
    if (!old || r.start > old.start) rows.set(id, r);
  };
  let opened = 0;
  for (const root of [win.HKCU, win.HKLM]) for (const [device, cap] of Object.entries(DEVICES)) {
    const sub = base + cap, h = win.openKey(root, sub); if (h === null) continue;
    opened++;
    let names; try { names = win.subKeys(h); } finally { win.closeKey(h); }
    for (const n of names) if (n !== 'NonPackaged') add(root, sub, device, n, false);
    const np = win.openKey(root, sub + '\\NonPackaged'); if (np === null) continue;
    let apps; try { apps = win.subKeys(np); } finally { win.closeKey(np); }
    for (const n of apps) add(root, sub + '\\NonPackaged', device, n, true);
  }
  if (!opened) throw new Error('Windows на этом компьютере не ведёт записи о камере и микрофоне');
  return [...rows.values()];
}

// Пользуется ли программа прямо сейчас. После внезапного выключения ПК запись может навсегда остаться «незакрытой»,
// поэтому проверяем ещё и время включения компьютера, и что программа вообще запущена.
function isActive(r, { now, boot, running }) {
  if (r.stop !== 0) return false;
  if (r.start < boot - 60000 || r.start > now + 60000) return false;
  return !(r.path && running && !running.has(path.win32.basename(r.path).toLowerCase()));
}

// ---------- понятные названия ----------
const PKG_NAMES = [[/WindowsCamera/i, 'Камера (программа Windows)'], [/SoundRecorder/i, 'Запись голоса (программа Windows)'], [/SkypeApp/i, 'Skype'], [/WhatsApp/i, 'WhatsApp'],
  [/MSTeams|MicrosoftTeams/i, 'Microsoft Teams'], [/XboxGam/i, 'Xbox (игровая панель Windows)'], [/Win32WebViewHost/i, 'Окно с веб-страницей (Windows)'], [/Cortana|549981C3F5F10/i, 'Кортана'], [/Telegram/i, 'Telegram'], [/immersivecontrolpanel/i, 'Параметры Windows']];
function appName(r, describe) {
  if (r.path) return (describe && describe(r.path)) || path.win32.basename(r.path).replace(/\.exe$/i, '');
  const hit = PKG_NAMES.find(([re]) => re.test(r.pkg)); if (hit) return hit[1];
  return r.pkg.split('_')[0].split('.').pop() || r.pkg;
}
// «Это моё» запоминаем для пары «программа + устройство»: знакомая игра с микрофоном, внезапно включившая камеру, — повод предупредить.
// Папка с номером версии (Discord и подобные: app-1.0.9259) не учитывается, иначе после каждого обновления пришлось бы отвечать заново.
const trustKey = r => r.device + '|' + r.key.replace(/\\app-\d[\d.]*\\/g, '\\app-*\\');

// ---------- журнал ----------
// Запись: { id, device, key, path, name, start, end, lost, missed, before }
//   end = null и lost нет — пользуется сейчас; lost — когда закончила, неизвестно;
//   missed — было, пока «Страж ПК» не работал; before — было ещё до включения наблюдения.
function createJournal(file) {
  let d = { v: 1, seq: 0, seen: {}, entries: [] }, dirty = false;
  try { const x = JSON.parse(fs.readFileSync(file, 'utf8')); if (x && Array.isArray(x.entries) && x.seen) d = { ...d, ...x }; } catch { /* журнала ещё нет */ }
  const open = e => e.end === null && !e.lost;
  const glitch = new Set();

  // mode: 'first' — самое первое включение, 'catchup' — программа только что запустилась, 'live' — обычный опрос.
  // Возвращает, что началось и что закончилось; first ничего не «начинает» — это прошлое.
  function update(rows, { mode = 'live', now = Date.now(), boot = 0, running = null, describe = null } = {}) {
    const started = [], ended = [], present = new Set();
    const finish = (e, end) => { if (end && end >= e.start) e.end = end; else e.lost = true; dirty = true; ended.push(e); };
    for (const r of rows) {
      const k = r.device + '|' + r.key; present.add(k);
      const isNew = d.seen[k] !== r.start;
      // Windows пишет начало и конец по очереди: можно застать новое начало со старым концом. Перечитаем в следующий раз.
      const odd = r.stop !== 0 && r.stop !== null && r.stop < r.start;
      if (odd && mode === 'live' && isNew && !glitch.has(k + r.start)) { glitch.add(k + r.start); continue; }
      const active = isActive(r, { now, boot, running });
      const prev = d.entries.find(e => open(e) && e.device === r.device && e.key === r.key);
      if (prev && prev.start !== r.start) finish(prev, mode === 'live' ? r.start : null);
      else if (prev && !active) finish(prev, r.stop || (mode === 'live' ? now : null));
      if (!isNew) continue;
      d.seen[k] = r.start; dirty = true;
      const e = { id: 'c' + (++d.seq), device: r.device, key: r.key, path: r.path, name: appName(r, describe), start: r.start, end: null };
      if (!active) { if (r.stop && r.stop >= r.start) e.end = r.stop; else e.lost = true; }
      if (mode === 'first' && !active) e.before = true;
      if (mode === 'catchup' && !active) e.missed = true;
      d.entries.push(e);
      if (mode === 'live' || (mode === 'catchup' && active)) started.push(e);
    }
    // запись о программе исчезла из Windows (например, её удалили), а сеанс у нас открыт
    for (const e of d.entries) if (open(e) && !present.has(e.device + '|' + e.key)) finish(e, mode === 'live' ? now : null);
    if (mode !== 'live') d.entries.sort((a, b) => a.start - b.start);
    if (d.entries.length > MAX_ENTRIES) d.entries = d.entries.slice(-MAX_ENTRIES);
    save();
    return { started, ended };
  }
  function save() {
    if (!dirty) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(d)); fs.renameSync(file + '.tmp', file); dirty = false;
  }
  return {
    update,
    isEmpty: () => !Object.keys(d.seen).length,
    active: () => d.entries.filter(open),
    list: () => d.entries.filter(e => !open(e)).slice().reverse(),
    get: id => d.entries.find(e => e.id === id) || null,
    // Очистка не трогает то, что идёт сейчас, и не даёт старым записям вернуться из памяти Windows.
    clear() { d.entries = d.entries.filter(open); dirty = true; save(); }
  };
}

// ---------- наблюдение ----------
function create({ file, onChange, onStarted, read = readRows, win = null, pollMs = POLL_MS }) {
  const journal = createJournal(file);
  const W = () => win || require('./lib/win');
  const names = new Map();
  const describe = p => { if (!names.has(p)) names.set(p, W().fileDescription(p)); return names.get(p); };
  let timer = null, error = null;
  function context(rows) {
    const now = Date.now();
    const need = rows.some(r => r.stop === 0);           // список программ нужен, только если кто-то «ещё пользуется»
    return { now, boot: now - os.uptime() * 1000, running: need ? W().runningNames() : null, describe };
  }
  function tick(mode) {
    try {
      const rows = read(), r = journal.update(rows, { ...context(rows), mode });
      const had = error; error = null;
      if (r.started.length) onStarted(r.started);
      if (r.started.length || r.ended.length || had || mode !== 'live') onChange();
    } catch (e) { const changed = error !== e.message; error = e.message; if (changed) onChange(); }
  }
  return {
    journal,
    start() { if (timer) return; tick(journal.isEmpty() ? 'first' : 'catchup'); timer = setInterval(() => tick('live'), pollMs); },
    stop() { clearInterval(timer); timer = null; },
    isOn: () => !!timer,
    error: () => error,
    // Кто пользуется прямо сейчас — и при выключенном наблюдении (тогда ничего не записываем).
    now() {
      if (timer) return journal.active();
      const rows = read(), c = context(rows);
      return rows.filter(r => isActive(r, c)).map(r => ({ device: r.device, key: r.key, path: r.path, name: appName(r, describe), start: r.start, end: null }));
    }
  };
}

// О чём предупреждать: одна программа с камерой и микрофоном сразу — одно предупреждение; привычные и недавние пропускаем.
function pickAlerts(started, { trusted, lastShown, now = Date.now() }) {
  const byApp = new Map();
  for (const e of started) {
    const tk = trustKey(e);
    if (trusted.has(tk) || now - (lastShown.get(tk) || -Infinity) < REPEAT_MS) continue;
    lastShown.set(tk, now);
    if (!byApp.has(e.key)) byApp.set(e.key, []);
    byApp.get(e.key).push(e);
  }
  return [...byApp.values()];
}
function alertText(list) {
  const dev = list.length > 1 ? 'камеру и микрофон' : list[0].device === 'camera' ? 'камеру' : 'микрофон';
  const over = list.every(e => e.end !== null || e.lost);
  return {
    title: `Программа «${list[0].name}» ${over ? 'ненадолго включала' : 'включила'} ${dev}`,
    body: 'Если вы сейчас звоните или записываете, всё в порядке. Если нет — откройте меня, подскажу, что делать.'
  };
}

module.exports = { create, createJournal, readRows, fileTimeToMs, parseKey, isActive, appName, trustKey, pickAlerts, alertText, REPEAT_MS };
