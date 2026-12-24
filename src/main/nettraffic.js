// «Кто съел интернет?» — сколько какая программа скачала и отдала. Источник — учёт самой Windows (lib/netusage.js), только чтение.
// Windows записывает расход по программам раз в минуту, а раз в час переносит записи в архив: на несколько минут часть цифр
// пропадает и потом возвращается (проверено). Поэтому показанное за период никогда не уменьшаем и прибавляем к нему минутные записи.
const fs = require('fs');
const path = require('path');
const { appName } = require('./camwatch');

const POLL_MS = 5000;
const GUARD_MS = 1500;
const PERIODS = { today: 0, week: 6, month: 29 };          // сколько дней до сегодняшнего захватываем (от полуночи)
const FRESH_MS = 100 * 1000;                               // минутная запись старше — уже не «сейчас»

const midnight = (now, daysBack = 0) => { const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - daysBack); return d.getTime(); };
const winDir = () => (process.env.SystemRoot || 'C:\\Windows').toLowerCase().replace(/\\+$/, '') + '\\';

// ---------- что это за программа ----------
// Ключ — путь, где номер версии и хеш в папке заменены на «*»: иначе после каждого обновления программа считалась бы новой.
// Одинаковые имена из РАЗНЫХ мест не склеиваем: подделка «chrome.exe» во временной папке должна быть видна отдельной строкой.
function groupKey(p) {
  const s = p.toLowerCase().split('\\');
  return s.map((x, i) => i > 0 && i < s.length - 1 && (/^(app-|v)?\d+(\.\d+)+([-_.]\w+)*$/.test(x) || (/^[0-9a-f]{8,}$/.test(x) && /\d/.test(x))) ? '*' : x).join('\\');
}
// Части Windows: всё из папки Windows, ядро и встроенные приложения. Их нельзя отключать от интернета.
const SYS_PKG = /^(MicrosoftWindows\.|Microsoft\.Windows\.|Microsoft\.LockApp|Microsoft\.AAD|windows\.)/i;
const PKG_NAMES = [[/^MicrosoftWindows\.Client\.CBS/i, 'Поиск и меню Windows'], [/^windows\.immersivecontrolpanel/i, 'Параметры Windows']];
const SYS_FILES = { 'svchost.exe': 'Службы Windows (обновления, время и другое)', 'lsass.exe': 'Вход и защита Windows', 'dashost.exe': 'Поиск устройств в домашней сети', 'taskhostw.exe': 'Задания Windows', 'explorer.exe': 'Проводник Windows', 'curl.exe': 'curl (загрузка файлов)' };

function identify(id, { dosPath, describe, real } = {}) {
  if (!id) return { key: '?', name: 'Без названия', path: null, sys: true, unknown: true };
  if (/^system(\\|$)/i.test(id)) return { key: 'system', name: 'Сама Windows', path: null, sys: true };
  const p = /^\\device\\/i.test(id) ? dosPath && dosPath(id) : /^[a-z]:\\/i.test(id) ? id : null;
  if (!p) {
    if (id.includes('\\')) return { key: id.toLowerCase(), name: path.win32.basename(id).replace(/\.exe$/i, ''), path: null, sys: false, gone: true };   // диск отключён
    const hit = PKG_NAMES.find(([re]) => re.test(id));
    return { key: id.toLowerCase(), name: hit ? hit[1] : appName({ path: null, pkg: id }), path: null, sys: SYS_PKG.test(id) };
  }
  const shown = real ? real(p) : p, base = path.win32.basename(p).toLowerCase(), sys = p.toLowerCase().startsWith(winDir());
  const name = (sys && SYS_FILES[base]) || appName({ path: shown || p }, describe);
  return { key: groupKey(p), name, path: shown || p, sys, gone: real ? !shown : false };
}

// Когда в списке несколько «Python», уточняем папкой, чей он.
const DULL = /^(bin|python|application|app|x64|x86|lib|scripts|site-packages|\.venv|venv|dist|current|cef|.*\d+(\.\d+)+.*|[0-9a-f]{8,})$/i;
function folderHint(p) { return p ? p.split('\\').slice(1, -1).reverse().find(x => !DULL.test(x)) || '' : ''; }

// ---------- подсчёт ----------
function addTo(map, usage) { for (const [id, v] of usage) { const s = map.get(id) || { rx: 0, tx: 0 }; s.rx += v.rx; s.tx += v.tx; map.set(id, s); } return map; }
const total = m => { let rx = 0, tx = 0; for (const v of m.values()) { rx += v.rx; tx += v.tx; } return { rx, tx }; };
// Новый ответ Windows поверх уже показанного: каждая цифра только растёт.
function merge(shown, fresh) {
  const out = new Map(shown);
  for (const [id, v] of fresh) { const s = out.get(id); out.set(id, s ? { rx: Math.max(s.rx, v.rx), tx: Math.max(s.tx, v.tx) } : { rx: v.rx, tx: v.tx }); }
  return out;
}

function create({ source = null, onChange = () => {}, now = Date.now, pollMs = POLL_MS } = {}) {
  const S = () => source || require('./lib/netusage');
  const win = () => require('./lib/win');
  const known = new Map(), ids = new Map(), byId = new Map(), names = new Map();
  const real = p => { try { return fs.realpathSync.native(p); } catch (e) { return e.code === 'ENOENT' ? null : p; } };   // настоящие большие и маленькие буквы
  const describe = p => { if (!names.has(p)) names.set(p, win().fileDescription(p)); return names.get(p); };
  const who = id => { if (!known.has(id)) known.set(id, identify(id, { dosPath: S().dosPath, describe, real })); return known.get(id); };

  let timer = null, gen = 0, since = 0, seen = 0, last = null, watched = new Map(), error = null, running = null;
  const cache = new Map();                                 // период → { from, map }

  // Названия читаются из самих файлов; в первый раз их бывает полторы сотни — делаем паузы, чтобы окно не замирало.
  async function learn(map) {
    let t = Date.now();
    for (const id of map.keys()) { if (known.has(id)) continue; who(id); if (Date.now() - t > 25) { await new Promise(r => setImmediate(r)); t = Date.now(); } }
  }
  // Строки для экрана: одна программа — одна строка, даже если Windows записала её под несколькими путями.
  function rows(map) {
    const g = new Map();
    for (const [id, v] of map) {
      if (!v.rx && !v.tx) continue;
      const w = who(id), r = g.get(w.key);
      if (r) { r.rx += v.rx; r.tx += v.tx; if (r.gone && !w.gone) Object.assign(r, { path: w.path, name: w.name, gone: false }); continue; }
      if (!ids.has(w.key)) ids.set(w.key, 'n' + (ids.size + 1));
      g.set(w.key, { id: ids.get(w.key), name: w.name, path: w.path, sys: w.sys, gone: !!w.gone, unknown: !!w.unknown, rx: v.rx, tx: v.tx });
    }
    const list = [...g.values()].sort((a, b) => b.rx + b.tx - a.rx - a.tx);
    const seenNames = new Map(); for (const r of list) seenNames.set(r.name, (seenNames.get(r.name) || 0) + 1);
    for (const r of list) { r.hint = seenNames.get(r.name) > 1 ? folderHint(r.path) : ''; byId.set(r.id, r); }
    return list;
  }

  // Окно начинается сразу после прошлой записи, поэтому ни одна минута не считается дважды. Запись может появиться, пока Windows
  // готовит ответ, и быть НОВЕЕ начала запроса — отсчитываем от времени ответа с запасом (следующая будет лишь через минуту).
  async function step() {
    const g = gen, t = now(), from = seen;
    if (t <= from) return;
    try {
      const u = await S().usage(from, t);
      if (g !== gen) return;
      const sum = total(u), had = error; error = null;
      if (sum.rx + sum.tx > 0) {
        const got = now(); last = { from, to: got, map: u }; seen = got + GUARD_MS;
        addTo(watched, u);
        for (const c of cache.values()) addTo(c.map, u);
        onChange();
      } else if (had) onChange();
    } catch (e) { if (g === gen && error !== e.message) { error = e.message; onChange(); } }
  }
  const tick = () => running || (running = step().finally(() => { running = null; }));

  const freshTick = async () => { while (running) await running; await tick(); };

  async function period(name) {
    if (name === 'watch') return { from: since, map: watched };
    if (!Object.hasOwn(PERIODS, name)) throw new Error('Неизвестный период');
    // Если минутная запись пришла между запросом и слиянием, она посчиталась бы дважды: тогда спрашиваем заново.
    let from, fresh, mark;
    await freshTick();
    for (let i = 0; i < 3; i++) { mark = seen; from = midnight(now(), PERIODS[name]); fresh = await S().usage(from, now()); await freshTick(); if (mark === seen) break; }
    const old = cache.get(name), c = { from, map: old && old.from === from ? merge(old.map, fresh) : merge(new Map(), fresh) };
    cache.set(name, c);
    return c;
  }

  return {
    start() { if (timer) return; gen++; since = seen = now(); last = null; watched = new Map(); cache.clear(); error = null; timer = setInterval(tick, pollMs); },
    stop() { clearInterval(timer); timer = null; gen++; },
    isOn: () => !!timer,
    tick,
    get: id => byId.get(id) || null,
    async state(name = 'today') {
      let p = null, err = error;
      try { p = await period(name); } catch (e) { err = e.message; }
      if (p) await learn(p.map);
      if (last) await learn(last.map);
      const fresh = last && now() - last.to < FRESH_MS;
      const list = p ? rows(p.map) : [];
      return { ok: true, period: Object.hasOwn(PERIODS, name) ? name : 'watch', error: err, since, from: p ? p.from : null, total: p ? total(p.map) : { rx: 0, tx: 0 }, rows: list,
        now: fresh ? { at: last.to, sec: Math.max(1, Math.round((last.to - last.from) / 1000)), rows: rows(last.map) } : null, waiting: !last };
    }
  };
}

module.exports = { create, identify, groupKey, folderHint, merge, addTo, total, midnight, PERIODS };
