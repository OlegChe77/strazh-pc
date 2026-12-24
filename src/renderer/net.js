// Экран «Кто съел интернет?»: скорость прямо сейчас, кто качал последнюю минуту, сколько всего за период.
const NET = { st: null, period: 'today', all: false, prev: null, open: new Set(), timer: null, seq: 0 };
const NET_P = { watch: 'С открытия экрана', today: 'Сегодня', week: '7 дней', month: '30 дней' };
const NET_SHORT = 10;

const netShown = () => $('#net').classList.contains('on');
const netSpeed = b => b < 1024 ? '0 КБ/с' : fmtBytes(b) + '/с';
// Разница двух показаний сетевой карты → байт в секунду. Сеть переключили или счётчик сброшен — числа нет.
function netRate(a, b) {
  if (!a || !b || a.up !== b.up || b.rx < a.rx || b.tx < a.tx || b.at <= a.at) return null;
  const s = (b.at - a.at) / 1000; return { rx: (b.rx - a.rx) / s, tx: (b.tx - a.tx) / s };
}
const netTitle = r => esc(r.name) + (r.hint ? ` <small>· папка «${esc(r.hint)}»</small>` : '');
const netAmount = r => `↓ ${fmtBytes(r.rx)} · ↑ ${fmtBytes(r.tx)}`;

function netNowHtml(st) {
  if (st.waiting) return '<div class="card row c-ok"><span class="dot"></span><div class="tx"><b>Собираю цифры…</b><span>Windows записывает расход по программам раз в минуту. Подождите немного.</span></div></div>';
  const big = st.now ? st.now.rows.filter(r => r.rx + r.tx >= 100 * 1024) : [];
  if (!big.length) return '<div class="card row c-ok"><span class="dot"></span><div class="tx"><b>Почти никто</b><span>За последнюю минуту программы интернетом почти не пользовались</span></div></div>';
  return big.slice(0, 5).map(r => `<div class="card row c-ok"><span class="dot"></span><div class="tx"><b>${netTitle(r)}</b><span>${netAmount(r)} за последнюю минуту</span></div><b class="netr">${netSpeed((r.rx + r.tx) / st.now.sec)}</b></div>`).join('');
}
function netWhat(r) {
  if (r.unknown) return 'Windows не записала, какой программе принадлежит этот обмен. Обычно это её собственные службы.';
  if (r.gone) return 'Этой программы на прежнем месте уже нет: удалена, перенесена или обновилась.';
  return r.sys ? 'Это часть Windows.' : '';
}
function netListHtml(st) {
  if (st.error) return `<div class="card row c-warn"><span class="dot"></span><div class="tx"><b>Не получилось узнать</b><span>${esc(st.error)}</span></div></div>`;
  if (!st.rows.length) return `<div class="card empty"><b>Пока пусто</b>${st.period === 'watch' ? 'Первые цифры появятся в течение минуты.' : 'Windows ничего не записала за это время.'}</div>`;
  const all = st.total.rx + st.total.tx || 1, top = st.rows[0].rx + st.rows[0].tx || 1;
  const list = (NET.all ? st.rows : st.rows.slice(0, NET_SHORT)).map(r => {
    const sum = r.rx + r.tx, pc = Math.round(sum / all * 100), what = netWhat(r);
    return `<div class="nt"><div class="nh"><b>${netTitle(r)}</b>${r.sys ? '<span class="nsys">часть Windows</span>' : ''}<span class="ns">${fmtBytes(sum)}</span></div>
     <div class="nb"><i style="width:${Math.max(0.5, sum / top * 100).toFixed(1)}%"></i></div>
     <div class="nd">↓ скачала ${fmtBytes(r.rx)} · ↑ отдала ${fmtBytes(r.tx)} · ${pc < 1 ? 'меньше 1' : pc}% всего</div>
     ${what || r.path ? `<details data-net-d="${esc(r.id)}"${NET.open.has(r.id) ? ' open' : ''}><summary>Для знающих</summary>${what ? `<p class="note" style="margin:4px 0">${esc(what)}</p>` : ''}${r.path ? `<code>${esc(r.path)}</code>` : ''}${r.path && !r.gone ? `<button class="link n" data-net="reveal" data-id="${esc(r.id)}" type="button">Показать файл</button>` : ''}</details>` : ''}</div>`;
  }).join('');
  return `<div class="card camlog">${list}</div>${st.rows.length > NET_SHORT ? `<div class="acts"><button class="btn" data-net="all" type="button">${NET.all ? 'Показать только главное' : `Показать все (${st.rows.length})`}</button></div>` : ''}`;
}
function netTotalHtml(st) {
  if (st.error) return '';
  const from = st.from ? new Date(st.from) : null;
  const when = !from ? '' : st.period === 'watch' ? 'с ' + camTime(st.from) : st.period === 'today' ? 'с полуночи' : 'с ' + from.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  return `<p class="nettot">Всего ${when}: <b class="glow">${fmtBytes(st.total.rx + st.total.tx)}</b> — скачано ${fmtBytes(st.total.rx)}, отдано ${fmtBytes(st.total.tx)}</p>`;
}

function drawNet() {
  const st = NET.st; if (!st) return;
  $('#netNow').innerHTML = netNowHtml(st);
  $('#netTabs').innerHTML = Object.entries(NET_P).map(([k, t]) => `<button class="btn sm${k === NET.period ? ' pri' : ''}" data-net="period" data-id="${k}" type="button" aria-pressed="${k === NET.period}">${t}</button>`).join('');
  $('#netList').innerHTML = netTotalHtml(st) + netListHtml(st);
}
async function renderNet() {
  const n = ++NET.seq, r = await call('net:get', NET.period);
  if (n !== NET.seq) return;                               // успели выбрать другой период
  if (!r.ok) { $('#netList').innerHTML = `<div class="card err">${esc(r.error)}</div>`; return; }
  NET.st = r; drawNet();
}
async function netTickSpeed() {
  if (!netShown()) { clearInterval(NET.timer); NET.timer = NET.prev = null; return; }
  const c = await call('net:speed'); if (!c.ok) { $('#netSpeed').textContent = 'Скорость узнать не получилось'; return; }
  const v = netRate(NET.prev, c); NET.prev = c;
  if (v) $('#netSpeed').innerHTML = `<span>↓ <b class="glow">${netSpeed(v.rx)}</b><small>скачивается</small></span><span>↑ <b class="glow">${netSpeed(v.tx)}</b><small>отдаётся</small></span>`;
}
function openNet() {
  renderNet(); netTickSpeed();
  if (!NET.timer) NET.timer = setInterval(netTickSpeed, 2000);
}

window.api.on('net', () => { if (netShown()) renderNet(); });
document.addEventListener('toggle', ev => { const id = ev.target.dataset && ev.target.dataset.netD; if (id) NET.open[ev.target.open ? 'add' : 'delete'](id); }, true);
document.addEventListener('click', async ev => {
  const e = ev.target.closest('[data-net]'); if (!e) return;
  switch (e.dataset.net) {
    case 'period': NET.period = e.dataset.id; NET.all = false; $('#netList').innerHTML = '<p class="note">Считаю…</p>'; return renderNet();
    case 'all': NET.all = !NET.all; return drawNet();
    case 'reveal': { const r = await call('net:reveal', e.dataset.id); if (!r.ok) info('Не получилось', `<p class="err">${esc(r.error)}</p>`); }
  }
});
