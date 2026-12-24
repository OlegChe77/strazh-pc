// Сквозная проверка «Кто съел интернет?» в настоящей программе: node scripts/e2e-net.js
// Качает в никуда (на диск не пишет) файл известного размера копией curl и сверяет цифру на экране. Прав администратора не нужно.
// Идёт до полутора минут: Windows записывает расход по программам раз в минуту, быстрее не проверить.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { spawn, execFile } = require('child_process');
const electron = require('electron');

const root = path.join(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strazh-net-'));
const shots = process.env.E2E_SHOTS || null, PORT = 9446, MB = 1e6;
const env = { ...process.env, STRAZH_TEST_DIR: dir }; delete env.ELECTRON_RUN_AS_NODE; delete env.STRAZH_DEMO;
const wait = ms => new Promise(r => setTimeout(r, ms));
let okc = 0;
const t = async (name, fn) => { try { await fn(); okc++; console.log('  OK  ', name); } catch (e) { console.log('  FAIL', name, '\n      ', e.message); process.exitCode = 1; } };
async function until(fn, what, ms = 12000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch { /* ещё грузится */ } await wait(250); } throw new Error('не дождался: ' + what); }
async function connect() {
  const page = await until(async () => (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find(x => x.type === 'page'), 'окно');
  const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => (ws.onopen = r));
  let id = 0; const cb = new Map(); ws.onmessage = m => { const d = JSON.parse(m.data); if (cb.has(d.id)) { cb.get(d.id)(d); cb.delete(d.id); } };
  const send = (method, params = {}) => new Promise(r => { cb.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async js => { const r = await send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception.description); return r.result.result.value; };
  await until(() => ev("typeof renderNet === 'function'"), 'страница');
  return { ev, click: s => ev(`document.querySelector(${JSON.stringify(s)}).click()`), text: s => ev(`document.querySelector(${JSON.stringify(s)}).innerText`),
    shot: async n => { if (!shots) return; fs.mkdirSync(shots, { recursive: true }); const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(shots, n + '.png'), Buffer.from(r.result.data, 'base64')); } };
}
const curl = (exe, ...a) => new Promise(r => execFile(exe, ['-s', '-o', 'NUL', '-w', '%{size_download} %{size_upload}', '--max-time', '40', ...a], (_e, out) => r(String(out).split(' ').map(Number))));

(async () => {
  for (const d of ['pictures', 'videos', 'documents', 'desktop', 'downloads', 'music', 'data']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  // имя уникально для запуска: в учёте Windows не будет старых цифр этого файла
  const tag = 'nt' + Date.now().toString(36), exe = k => path.join(dir, `${tag}-${k}.exe`), sys = path.join(process.env.SystemRoot, 'System32', 'curl.exe');
  for (const k of ['down', 'up', 'local']) fs.copyFileSync(sys, exe(k));
  const srv = require('http').createServer((q, r) => r.end(Buffer.alloc(30 * MB))).listen(0, '127.0.0.1');
  const app = spawn(electron, ['.', `--remote-debugging-port=${PORT}`], { cwd: root, env, stdio: 'ignore' });
  const done = new Promise(r => app.on('exit', r));
  try {
    const c = await connect();
    const row = async (period, k) => { const s = await c.ev(`window.api.call('net:get', '${period}')`); assert(s.ok && !s.error, s.error); return s.rows.find(r => r.path && r.path.toLowerCase().includes(`${tag}-${k}`)); };
    await t('экран открывается из «Ещё», скорость и сегодняшний расход показаны', async () => {
      await c.click('[data-go=more]'); await until(() => c.ev("!!document.querySelector('[data-go=net]')"), 'карточка'); await c.click('[data-go=net]');
      await until(async () => /скачивается/.test(await c.text('#netSpeed')), 'скорость'); await until(async () => /Всего с полуночи/.test(await c.text('#netList')), 'итог');
      assert(await c.ev('document.documentElement.scrollWidth <= innerWidth'), 'экран шире окна');
    });
    const [[down], [, up], [local]] = await Promise.all([curl(exe('down'), 'https://speed.cloudflare.com/__down?bytes=40000000'),
      (async () => { const f = path.join(dir, 'up.bin'); fs.writeFileSync(f, Buffer.alloc(8 * MB)); return curl(exe('up'), '-X', 'POST', '--data-binary', '@' + f, 'https://speed.cloudflare.com/__up'); })(),
      curl(exe('local'), `http://127.0.0.1:${srv.address().port}/`)]);
    console.log(`        скачано ${down}, отдано ${up}, внутри компьютера ${local}`);
    await t('скачано и отдано совпадает с настоящим размером (со служебными данными)', async () => {
      assert(down === 40 * MB && up === 8 * MB, 'сервер отдал не всё — повторите проверку');
      await until(async () => (await row('watch', 'down')) && row('watch', 'up'), 'минутная запись Windows', 80000);
      for (const p of ['watch', 'today']) {
        const d = await row(p, 'down'), u = await row(p, 'up');
        console.log(`        ${p}: скачано ${d.rx} (×${(d.rx / down).toFixed(3)}), отдано ${u.tx} (×${(u.tx / up).toFixed(3)})`);
        assert(d.rx >= down && d.rx < down * 1.35, 'скачивание'); assert(u.tx >= up && u.tx < up * 1.2, 'отдача');
      }
    });
    await t('обмен внутри компьютера интернетом не считается', async () => { assert.strictEqual(local, 30 * MB); assert(!(await row('watch', 'local'))); });
    await t('«кто качает сейчас» показывает программу, чужой код в имени не выполняется', async () => {
      await until(async () => /за последнюю минуту/.test(await c.text('#netNow')), 'последняя минута');
      await c.ev("NET.st.rows[0].name = '<img src=x onerror=window.bad=1>'; drawNet()"); await wait(200); assert(!(await c.ev('window.bad || document.querySelector("#netList img")')));
    });
    await t('периоды переключаются, путь к файлу окно передать не может', async () => {
      await c.click('[data-net=period][data-id=month]'); await until(async () => /Всего с \d/.test(await c.text('#netList')), '30 дней', 20000); await c.shot('net-month');
      assert.strictEqual((await c.ev("window.api.call('net:reveal', 'C:\\\\Windows\\\\notepad.exe')")).ok, false);
      assert((await c.ev("window.api.call('net:get', '__proto__')")).error);
    });
    await c.ev('window.close()');
    await t('после закрытия окна программа завершается', async () => { assert.strictEqual(await Promise.race([done, wait(8000).then(() => 'висит')]), 0); });
  } catch (e) { console.log('  FAIL', e.message); process.exitCode = 1; } finally {
    if (app.exitCode === null) app.kill(); srv.close(); await wait(500);
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* антивирус ещё держит файл */ }
    console.log(`\nУспешно: ${okc}`);
  }
})();
