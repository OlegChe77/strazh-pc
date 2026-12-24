// Сколько какая программа скачала и отдала — по учёту самой Windows (тот же, что в «Параметры → Сеть → Использование данных»).
// WinRT NetworkInformation → ConnectionProfile.GetAttributedNetworkUsageAsync, вызываем напрямую через koffi: без PowerShell,
// без прав администратора, только чтение. ETW и GetPerTcpConnectionEStats без прав администратора закрыты (проверено).
const koffi = require('koffi');

const IID = { statics: '5074f851-950d-4165-9c15-365619481eea', profile3: '578c2528-4cd9-4161-8045-201cfd5b115c', asyncInfo: '00000036-0000-0000-c000-000000000046' };
const guid = s => { const h = s.replace(/-/g, ''), b = Buffer.from(h, 'hex'); b.subarray(0, 4).reverse(); b.subarray(4, 6).reverse(); b.subarray(6, 8).reverse(); return b; };
const TIMEOUT = 20000, POLL = 15;

let api = null;
function load() {
  if (api) return api;
  const com = koffi.load('combase.dll'), ker = koffi.load('kernel32.dll');
  const P = (name, args) => koffi.proto(`int32_t __stdcall ${name}(intptr_t self${args ? ', ' + args : ''})`);
  api = {
    init: com.func('int32_t __stdcall RoInitialize(int32_t type)'),
    factory: com.func('int32_t __stdcall RoGetActivationFactory(intptr_t cls, uint8_t *iid, _Out_ intptr_t *out)'),
    newStr: com.func('int32_t __stdcall WindowsCreateString(str16 s, uint32_t len, _Out_ intptr_t *out)'),
    delStr: com.func('int32_t __stdcall WindowsDeleteString(intptr_t s)'),
    strBuf: com.func('str16 __stdcall WindowsGetStringRawBuffer(intptr_t s, void *len)'),
    ifTable: koffi.load('iphlpapi.dll').func('uint32_t __stdcall GetIfTable2(_Out_ intptr_t *out)'),
    ifFree: koffi.load('iphlpapi.dll').func('void __stdcall FreeMibTable(intptr_t t)'),
    dosDevice: ker.func('uint32_t __stdcall QueryDosDeviceW(str16 name, _Out_ uint8_t *buf, uint32_t max)'),
    qi: P('SQueryInterface', 'uint8_t *iid, _Out_ intptr_t *out'), release: P('SRelease'),
    outPtr: P('SOutPtr', '_Out_ intptr_t *out'), outU64: P('SOutU64', '_Out_ uint64_t *out'), outI32: P('SOutI32', '_Out_ int32_t *out'),
    at: P('SAt', 'uint32_t i, _Out_ intptr_t *out'), usage: P('SUsage', 'int64_t from, int64_t to, int64_t states, _Out_ intptr_t *out')
  };
  const hr = api.init(1);                                  // в окне Electron поток уже настроен (S_FALSE или RPC_E_CHANGED_MODE) — это нормально
  if (hr < 0 && (hr >>> 0) !== 0x80010106) { api = null; throw new Error('Windows не дала доступ к учёту интернета'); }
  return api;
}

// Вызов метода COM по его номеру в таблице объекта.
function vcall(self, index, proto, ...args) {
  const table = koffi.decode(BigInt(self), 'uint64_t');
  const fn = koffi.decode(BigInt(table) + BigInt(index * 8), 'uint64_t');
  return koffi.call(BigInt(fn), proto, self, ...args);
}
function check(hr, what) { if (hr < 0) throw new Error(`Windows не отдала учёт интернета (${what}, ${(hr >>> 0).toString(16)})`); }
const ptr = (self, index, what) => { const o = [0]; check(vcall(self, index, load().outPtr, o), what); return o[0]; };
const u64 = (self, index, what) => { const o = [0n]; check(vcall(self, index, load().outU64, o), what); return Number(o[0]); };
const free = o => { if (o) vcall(o, 2, load().release); };
function text(self, index) {
  const a = load(), h = ptr(self, index, 'имя'); if (!h) return '';
  try { return a.strBuf(h, null) || ''; } finally { a.delStr(h); }
}
function as(self, iid, what) { const o = [0]; check(vcall(self, 0, load().qi, guid(iid), o), what); return o[0]; }

function withStatics(fn) {
  const a = load(), cls = 'Windows.Networking.Connectivity.NetworkInformation', s = [0], f = [0];
  check(a.newStr(cls, cls.length, s), 'строка');
  try { check(a.factory(s[0], guid(IID.statics), f), 'сеть'); } finally { a.delStr(s[0]); }
  try { return fn(f[0]); } finally { free(f[0]); }
}
// Список объектов WinRT (IVectorView): fn вызывается для каждого, объект сразу освобождаем.
function each(view, fn) {
  const n = [0]; check(vcall(view, 7, load().outI32, n), 'список');
  for (let i = 0; i < n[0]; i++) { const o = [0]; check(vcall(view, 6, load().at, i, o), 'элемент'); try { fn(o[0]); } finally { free(o[0]); } }
}
// Время Windows Runtime: сотни наносекунд с 1601 года.
const winTime = ms => BigInt(Math.round(ms)) * 10000n + 116444736000000000n;

// Один сетевой профиль: [{ id, rx, tx }]. Ответ готовится в фоне Windows, мы только спрашиваем, готов ли.
async function queryProfile(profile, from, to) {
  const p3 = as(profile, IID.profile3, 'профиль'); let op = 0, info = 0;
  try {
    const o = [0]; check(vcall(p3, 6, load().usage, winTime(from), winTime(to), 0n, o), 'запрос'); op = o[0];
    info = as(op, IID.asyncInfo, 'ожидание');
    const t0 = Date.now(), st = [0];
    for (;;) {
      check(vcall(info, 7, load().outI32, st), 'ожидание'); if (st[0] !== 0) break;
      if (Date.now() - t0 > TIMEOUT) { vcall(info, 9, load().release); throw new Error('Windows слишком долго считает'); }
      await new Promise(r => setTimeout(r, POLL));
    }
    if (st[0] !== 1) { const e = [0]; vcall(info, 8, load().outI32, e); check(e[0] < 0 ? e[0] : -1, 'ответ'); }
    const list = ptr(op, 8, 'ответ'), rows = [];
    try { each(list, x => rows.push({ id: text(x, 8), rx: u64(x, 7, 'скачано'), tx: u64(x, 6, 'отдано') })); } finally { free(list); }
    return rows;
  } finally { free(info); free(op); free(p3); }
}

// По всем сетям компьютера (кабель, Wi-Fi, мобильная): Map id → { rx, tx }. from/to — миллисекунды.
async function usage(from, to = Date.now()) {
  const profiles = [];
  withStatics(s => { const v = ptr(s, 6, 'сети'); try { each(v, p => { vcall(p, 1, load().release); profiles.push(p); }); } finally { free(v); } });
  const sum = new Map(); let okCount = 0, err = null;
  try {
    for (const p of profiles) {
      let rows; try { rows = await queryProfile(p, from, to); okCount++; } catch (e) { err = e; continue; }
      for (const r of rows) { const s = sum.get(r.id) || { rx: 0, tx: 0 }; s.rx += r.rx; s.tx += r.tx; sum.set(r.id, s); }
    }
  } finally { profiles.forEach(free); }
  if (!okCount && err) throw err;
  return sum;
}

// «\device\harddiskvolume2\…» → «C:\…». Буквы дисков меняются редко, поэтому запоминаем.
let drives = null;
function dosPath(id) {
  if (!/^\\device\\/i.test(id)) return null;
  const look = () => { drives = []; for (let c = 65; c <= 90; c++) { const b = Buffer.alloc(1024), n = load().dosDevice(String.fromCharCode(c) + ':', b, 512); if (n) drives.push([b.toString('utf16le', 0, n * 2).split('\0')[0].toLowerCase() + '\\', String.fromCharCode(c) + ':\\']); } };
  const find = () => drives.find(([d]) => id.toLowerCase().startsWith(d));
  if (!drives) look();
  const hit = find();
  return hit ? hit[1] + id.slice(hit[0].length) : null;
}

// Общие счётчики сетевых карт (байты с включения компьютера) — для «скорость прямо сейчас». Только настоящие карты, без виртуальных.
const ROW = 1352;                                          // MIB_IF_ROW2 (x64)
function counters() {
  const a = load(), o = [0]; if (a.ifTable(o) !== 0) throw new Error('Windows не отдала счётчики сети');
  try {
    const n = koffi.decode(BigInt(o[0]), 'uint32_t'), b = Buffer.from(koffi.decode(BigInt(o[0]) + 8n, koffi.array('uint8_t', n * ROW)));
    let rx = 0, tx = 0, up = 0;
    for (let i = 0; i < n; i++) {
      const r = b.subarray(i * ROW, (i + 1) * ROW), flags = r[1152];
      if (!(flags & 1) || (flags & 2) || r.readUInt32LE(1156) !== 1) continue;   // не железо, служебный дубль или выключена
      up++; rx += Number(r.readBigUInt64LE(1208)); tx += Number(r.readBigUInt64LE(1280));
    }
    return { rx, tx, up, at: Date.now() };
  } finally { a.ifFree(o[0]); }
}

module.exports = { usage, dosPath, counters };
