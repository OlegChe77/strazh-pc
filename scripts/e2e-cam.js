// Сквозная проверка «Кто смотрит в камеру?» в настоящей программе: node scripts/e2e-cam.js
// Камеру и микрофон не включает: записи Windows подменяются временным разделом HKCU\Software\StrazhPC-e2e, данные — во временной папке.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { spawn, execFileSync } = require('child_process');
const electron = require('electron');

const root = path.join(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strazh-cam-'));
const shots = process.env.E2E_SHOTS || null;
const REG = 'Software\\StrazhPC-e2e\\', PORT = 9445;
const env = { ...process.env, STRAZH_TEST_DIR: dir, STRAZH_TEST_CAM_KEY: REG };
delete env.ELECTRON_RUN_AS_NODE;
const wait = ms => new Promise(r => setTimeout(r, ms));
let okc = 0;
const t = async (name, fn) => { try { await fn(); okc++; console.log('  OK  ', name); } catch (e) { console.log('  FAIL', name, '\n      ', e.message); process.exitCode = 1; } };

const reg = (...a) => execFileSync('reg.exe', a, { stdio: 'ignore' });
const ft = ms => '0x' + (ms ? BigInt(ms) * 10000n + 116444736000000000n : 0n).toString(16);
const APP = electron.replace(/\\/g, '#');     // эта программа точно запущена
function use(cap, name, start, stop) {
  const k = `HKCU\\${REG}${cap}\\NonPackaged\\${name}`;
  reg('add', k, '/v', 'LastUsedTimeStop', '/t', 'REG_QWORD', '/d', ft(stop), '/f'); reg('add', k, '/v', 'LastUsedTimeStart', '/t', 'REG_QWORD', '/d', ft(start), '/f');
}
const run = (...args) => { const p = spawn(electron, ['.', `--remote-debugging-port=${PORT}`, ...args], { cwd: root, env, stdio: 'ignore' }); p.done = new Promise(r => p.on('exit', c => { p.over = true; r(c); })); return p; };
const pages = async () => { try { return (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter(x => x.type === 'page'); } catch { return []; } };
async function until(fn, what, ms = 12000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await fn()) return; } catch { /* ещё грузится */ } await wait(200); } throw new Error('не дождался: ' + what); }
async function connect() {
  await until(async () => (await pages()).length, 'окно');
  const ws = new WebSocket((await pages())[0].webSocketDebuggerUrl); await new Promise(r => (ws.onopen = r));
  let id = 0; const cb = new Map(); ws.onmessage = m => { const d = JSON.parse(m.data); if (cb.has(d.id)) { cb.get(d.id)(d); cb.delete(d.id); } };
  const send = (method, params = {}) => new Promise(r => { cb.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const c = { ev: async js => { const r = await send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception.description); return r.result.result.value; },
    shot: async n => { if (!shots) return; fs.mkdirSync(shots, { recursive: true }); const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(shots, n + '.png'), Buffer.from(r.result.data, 'base64')); },
    text: () => c.ev("document.querySelector('#camBody').innerText"), has: s => until(async () => (await c.text()).includes(s), s),
    click: s => c.ev(`document.querySelector(${JSON.stringify(s)}).click()`), yes: s => c.ev(`[...document.querySelectorAll('#modal button')].find(b => b.textContent.includes(${JSON.stringify(s)})).click()`) };
  await until(() => c.ev("typeof renderCam === 'function' && document.title.includes('Страж ПК ')"), 'страница');
  return c;
}
const alerts = () => { try { return fs.readFileSync(path.join(dir, 'data', 'test-alerts.txt'), 'utf8').trim().split('\n'); } catch { return []; } };
const openCam = async c => { await c.click('[data-go=more]'); await until(() => c.ev("!!document.querySelector('[data-go=cam]')"), 'карточка'); await c.click('[data-go=cam]'); };

(async () => {
  for (const d of ['pictures', 'videos', 'documents', 'desktop', 'downloads', 'music', 'data']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  const T = Date.now(); let app;
  try {
    use('webcam', 'C:#Old#<b>old.exe', T - 86400e3, T - 86400e3 + 65000); use('microphone', 'C:#Old#talk.exe', T - 7200e3, T - 7100e3);
    app = run(); let c = await connect();
    await t('шапка: синяя кнопка «Контакты» рядом с «Помощь проекту»', async () => {
      const r = await c.ev("(() => { const h = document.querySelector('#help').getBoundingClientRect(), b = document.querySelector('#contact'), k = b.getBoundingClientRect(); return { gap: k.left - h.right, dy: Math.abs(k.top - h.top), bg: getComputedStyle(b).backgroundColor, svg: !!b.querySelector('svg'), w: document.documentElement.scrollWidth - innerWidth }; })()");
      assert(r.gap > 0 && r.gap < 20 && r.dy < 4 && r.svg && r.w <= 0 && r.bg === 'rgb(34, 158, 217)', JSON.stringify(r));
    });
    await t('по умолчанию выключено, журнал пуст', async () => {
      await openCam(c); await c.has('Включить предупреждения'); await c.has('Журнал пуст'); await c.shot('cam-off');
      assert(!fs.existsSync(path.join(dir, 'data', 'camera-log.json')));
    });
    await t('включается только после «Да»; прошлые записи без предупреждений', async () => {
      await c.click('[data-cam=on]'); await until(() => c.ev("!!document.querySelector('#modal.on')"), 'вопрос'); await c.yes('Отмена');
      assert(!(await c.text()).includes('Предупреждения включены'));
      await c.click('[data-cam=on]'); await c.yes('Да, включить'); await c.has('Предупреждения включены'); await c.has('<b>old'); await c.has('1 минуту');
      assert.deepStrictEqual(alerts(), []); assert.strictEqual(await c.ev("document.querySelectorAll('.cl .tx > b > b').length"), 0, 'имя программы вставилось как код');
    });
    await t('программа включила камеру → экран и предупреждение за несколько секунд', async () => {
      use('webcam', APP, Date.now(), 0); await c.has('Использует камеру'); await until(() => alerts().length === 1, 'предупреждение');
      assert(/включила камеру/.test(alerts()[0]), alerts()[0]); await c.shot('cam-now');
    });
    await t('«Это моё» → привычная; следующее включение без предупреждения, но в журнале', async () => {
      await c.click('.row [data-cam=trust]'); await c.has('ПРИВЫЧНЫЕ ПРОГРАММЫ');
      use('webcam', APP, Date.now() - 9000, Date.now()); await c.has('Камера и микрофон сейчас свободны');
      use('webcam', APP, Date.now(), 0); await c.has('Использует камеру'); assert.strictEqual(alerts().length, 1);
    });
    await t('окно закрыто → программа работает, повторный запуск открывает окно', async () => {
      await c.ev('setTimeout(() => window.close(), 50)'); await until(async () => !(await pages()).length, 'закрытие окна'); await wait(1500); assert(!app.over, 'программа вышла');
      use('microphone', APP, Date.now(), 0); await until(() => alerts().length === 2, 'предупреждение без окна'); assert(/микрофон/.test(alerts()[1]));
      for (const a of ['--tray', '--weekly']) { await run(a).done; await wait(700); assert.strictEqual((await pages()).length, 0, a + ' открыл окно'); }
      await run().done; c = await connect(); await openCam(c); await c.has('Использует микрофон');
    });
    await t('очистка журнала — с вопросом; то, что идёт сейчас, остаётся', async () => {
      await c.click('[data-cam=clear]'); await c.yes('Да, очистить'); await c.has('Журнал пуст'); await c.has('Использует микрофон');
    });
    await t('наблюдение выключено → закрытие окна завершает программу', async () => {
      await c.click('[data-cam=off]'); await c.has('Включить предупреждения'); await c.ev('setTimeout(() => window.close(), 50)');
      await until(() => app.over, 'выход программы');
    });
    await t('запуск вместе с Windows: выключено — сразу выходит, включено — без окна', async () => {
      const off = run('--tray'); await until(() => off.over, 'выход');
      const f = path.join(dir, 'data', 'settings.json'), s = JSON.parse(fs.readFileSync(f, 'utf8')); s.camwatch.enabled = true; fs.writeFileSync(f, JSON.stringify(s));
      app = run('--tray'); await wait(4000); assert(!app.over, 'вышла'); assert.strictEqual((await pages()).length, 0, 'открылось окно');
    });
  } finally {
    if (app && !app.over) { app.kill(); await app.done; }
    try { reg('delete', 'HKCU\\Software\\StrazhPC-e2e', '/f'); } catch { /* нет раздела */ }
    await wait(500); try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ещё закрывается */ }
  }
  console.log(`\nУспешно: ${okc}`);
})();
