// Экран «Кто смотрит в камеру?»: кто пользуется камерой и микрофоном сейчас, журнал, включение предупреждений.
const CAM = { st: null, all: false };
const CAM_DEV = { camera: { e: '📷', n: 'камера', a: 'камеру' }, mic: { e: '🎤', n: 'микрофон', a: 'микрофон' } };
const CAM_SHORT = 20;

const camTime = ms => new Date(ms).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
function camDay(ms) {
  const d = new Date(ms), day = x => new Date(x).setHours(0, 0, 0, 0), diff = Math.round((day(Date.now()) - day(ms)) / 864e5);
  if (diff === 0) return 'сегодня'; if (diff === 1) return 'вчера';
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
}
function camLong(e) {
  if (e.lost || e.end === null) return 'сколько времени — неизвестно';
  const s = Math.round((e.end - e.start) / 1000);
  if (s < 2) return 'одно мгновение';
  if (s < 60) return `${s} ${plural(s, 'секунду', 'секунды', 'секунд')}`;
  const m = Math.round(s / 60); if (m < 60) return `${m} ${plural(m, 'минуту', 'минуты', 'минут')}`;
  const h = Math.floor(m / 60); return `${h} ${plural(h, 'час', 'часа', 'часов')}${m % 60 ? ' ' + (m % 60) + ' мин' : ''}`;
}
const camMine = e => !e.id ? '' : e.trusted ? '<span class="note" style="margin:0">Привычная</span>' : `<button class="btn sm" data-cam="trust" data-id="${esc(e.id)}" type="button">Это моё</button>`;

function camNowHtml(st) {
  if (st.error) return `<div class="card row c-warn"><span class="dot"></span><div class="tx"><b>Не получилось проверить</b><span>${esc(st.error)}</span></div></div>`;
  if (!st.now.length) return '<div class="card row c-ok"><span class="dot"></span><div class="tx"><b>Никто</b><span>Камера и микрофон сейчас свободны</span></div></div>';
  return st.now.map(e => `<div class="card row c-${e.trusted ? 'ok' : 'warn'}"><span class="dot"></span><div class="tx"><b>${CAM_DEV[e.device].e} ${esc(e.name)}</b><span>Использует ${CAM_DEV[e.device].a}: ${camDay(e.start)} с ${camTime(e.start)}</span></div>${camMine(e)}</div>`).join('')
    + (st.now.some(e => !e.trusted) ? '<p class="note">Звоните или записываете — всё в порядке. Если нет, закройте эту программу. Если она вам незнакома, проверьте компьютер на главном экране.</p>' : '');
}

function camSwitchHtml(st) {
  if (!st.enabled) return `<div class="card x"><span class="e">👁️</span><b>Предупреждать, когда включают камеру или микрофон</b>
    <p>Пока это выключено. Включите — и я сразу скажу, какая программа начала смотреть или слушать, и запишу это в журнал.</p>
    <button class="btn pri" data-cam="on" type="button">Включить предупреждения…</button></div>`;
  const a = st.autostart;
  return `<div class="card x work"><b class="glow">Предупреждения включены</b>
    <p>Я сижу значком у часов и слежу. Окно можно закрыть, я продолжу. Совсем выйти: правой кнопкой по значку → «Выход».</p>
    <label class="chk"><input type="checkbox" id="camAuto"${a.on ? ' checked' : ''}${a.supported ? '' : ' disabled'}> Запускаться вместе с Windows${a.supported ? '' : ' (работает в установленной программе)'}</label>
    ${a.supported && !a.on ? '<p class="note">Без этого после перезагрузки я начну следить, только когда вы меня откроете.</p>' : ''}
    <button class="btn" data-cam="off" type="button">Выключить предупреждения</button></div>`;
}

function camLogHtml(st) {
  if (!st.log.length) return `<div class="card empty"><b>Журнал пуст</b>${st.enabled ? 'Как только программа включит камеру или микрофон, здесь появится запись.' : 'Записи появятся, когда вы включите предупреждения.'}</div>`;
  const rows = (CAM.all ? st.log : st.log.slice(0, CAM_SHORT)).map(e => `<div class="cl"><span class="e">${CAM_DEV[e.device].e}</span><div class="tx"><b>${esc(e.name)}</b><span>${CAM_DEV[e.device].n} · ${camDay(e.start)} в ${camTime(e.start)} · ${camLong(e)}${e.missed ? ' · меня тогда не было' : e.before ? ' · до включения предупреждений' : ''}</span>
    ${e.path ? `<details><summary>Для знающих</summary><code>${esc(e.path)}</code><button class="link n" data-cam="reveal" data-id="${esc(e.id)}" type="button">Показать файл</button></details>` : ''}</div>${camMine(e)}</div>`).join('');
  return `<div class="card camlog">${rows}</div><div class="acts">${!CAM.all && st.log.length > CAM_SHORT ? `<button class="btn" data-cam="all" type="button">Показать все (${st.log.length})</button>` : ''}<button class="btn" data-cam="clear" type="button">Очистить</button></div>`;
}

function drawCam() {
  const box = $('#camBody'), st = CAM.st; if (!box || !st) return;
  box.innerHTML = `${camSwitchHtml(st)}
   <div class="stepnum">КТО ПОЛЬЗУЕТСЯ СЕЙЧАС</div>${camNowHtml(st)}
   <div class="stepnum">ЖУРНАЛ</div>${camLogHtml(st)}
   ${st.trusted.length ? `<div class="stepnum">ПРИВЫЧНЫЕ ПРОГРАММЫ</div><p class="note" style="margin:0">О них не предупреждаю, но в журнал записываю. Нажмите ✕, чтобы снова предупреждать.</p>
    <div class="chips">${st.trusted.map(t => `<span class="chip">${(CAM_DEV[t.device] || CAM_DEV.mic).e} ${esc(t.name)}<button data-cam="untrust" data-id="${esc(t.key)}" type="button" title="Снова предупреждать" aria-label="Снова предупреждать: ${esc(t.name)}">✕</button></span>`).join('')}</div>` : ''}
   <div class="stepnum">ЗАПРЕТИТЬ СОВСЕМ</div><div class="card x"><b>Решить, кому можно</b><p>В настройках Windows можно запретить камеру или микрофон всем программам сразу или некоторым из них.</p>
    <div class="acts"><button class="btn" data-cam="setcamera" type="button">Настройки камеры</button><button class="btn" data-cam="setmic" type="button">Настройки микрофона</button></div></div>
   <p class="note">Сам я камеру и микрофон не включаю и ничего не слышу: читаю записи, которые ведёт Windows. Журнал хранится только на этом компьютере. Если камеру включил сайт, в журнале будет название браузера. Очень хитрая вредная программа может обойти эти записи, поэтому проверку компьютера они не заменяют.</p>`;
}
async function renderCam() {
  const r = await call('cam:get');
  if (!r.ok) { $('#camBody').innerHTML = `<div class="card err">${esc(r.error)}</div>`; return; }
  CAM.st = r; drawCam();
}
async function camDo(ch, ...a) {
  const r = await call(ch, ...a);
  if (!r.ok) { info('Не получилось', `<p class="err">${esc(r.error)}</p>`); return false; }
  if (r.log) { CAM.st = r; drawCam(); }
  return true;
}

function camEnable() {
  const auto = CAM.st.autostart.supported;
  const on = autostart => async () => { if (await camDo('cam:set', { enabled: true, ...(auto ? { autostart } : {}) })) toast('Предупреждения включены'); };
  modal({ title: 'Включить предупреждения?', html: `<p>Чтобы предупреждать вовремя, я должен работать, даже когда окно закрыто. Поэтому:</p>
     <ul><li>у часов появится мой значок, закрытие окна меня не остановит;</li>${auto ? '<li>по вашему желанию я буду сам запускаться вместе с Windows.</li>' : ''}</ul><p class="note">Выключить можно здесь же в любой момент.</p>`,
  buttons: auto ? [{ t: 'Да, и запускаться с Windows', k: 'btn pri', f: on(true) }, { t: 'Да, но без автозапуска', f: on(false) }, { t: 'Отмена' }] : [{ t: 'Отмена' }, { t: 'Да, включить', k: 'btn pri', f: on(false) }] });
}

window.api.on('cam', () => { if ($('#cam').classList.contains('on')) renderCam(); });
window.api.on('goto', id => go(id));

document.addEventListener('click', async ev => {
  const e = ev.target.closest('[data-cam]');
  if (ev.target.closest('#contact')) return void call('contact:open');
  if (ev.target.closest('#camAuto')) return void camDo('cam:set', { autostart: ev.target.checked });
  if (!e) return;
  const id = e.dataset.id;
  switch (e.dataset.cam) {
    case 'on': return camEnable();
    case 'off': if (await camDo('cam:set', { enabled: false })) toast('Предупреждения выключены'); return;
    case 'trust': if (await camDo('cam:trust', id)) toast('Больше не буду о ней предупреждать'); return;
    case 'untrust': return void camDo('cam:untrust', id);
    case 'reveal': return void camDo('cam:reveal', id);
    case 'all': CAM.all = true; return drawCam();
    case 'setcamera': return void call('cam:settings', 'camera');
    case 'setmic': return void call('cam:settings', 'mic');
    case 'clear': return confirmBox('Очистить журнал?', '<p>Все записи о камере и микрофоне исчезнут, вернуть их будет нельзя. Список привычных программ останется.</p>', 'Да, очистить', async () => { CAM.all = false; if (await camDo('cam:clear')) toast('Журнал очищен'); });
  }
});
