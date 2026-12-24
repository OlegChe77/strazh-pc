// Прямые вызовы Windows (koffi) без запуска сторонних программ: чтение реестра, список запущенных программ, название из файла.
// Только чтение. Нужны наблюдению за камерой: опрос идёт раз в 2 секунды, PowerShell или reg.exe для этого слишком тяжелы.
const koffi = require('koffi');

const HKCU = -2147483647, HKLM = -2147483646;     // 0x80000001, 0x80000002 (со знаком — так их расширяет Windows)
const KEY_READ64 = 0x20019 | 0x0100;              // только чтение, 64-битная ветка
const TH32CS_SNAPPROCESS = 0x2;

let api = null;
function load() {
  if (api) return api;
  const adv = koffi.load('advapi32.dll'), ker = koffi.load('kernel32.dll'), ver = koffi.load('version.dll');
  api = {
    open: adv.func('long __stdcall RegOpenKeyExW(intptr_t key, str16 sub, uint32_t opt, uint32_t sam, _Out_ intptr_t *out)'),
    enumKey: adv.func('long __stdcall RegEnumKeyExW(intptr_t key, uint32_t i, _Out_ uint8_t *name, _Inout_ uint32_t *len, void *r, void *cls, void *clsLen, void *time)'),
    query: adv.func('long __stdcall RegQueryValueExW(intptr_t key, str16 name, void *r, _Out_ uint32_t *type, _Out_ uint8_t *data, _Inout_ uint32_t *size)'),
    close: adv.func('long __stdcall RegCloseKey(intptr_t key)'),
    snapshot: ker.func('intptr_t __stdcall CreateToolhelp32Snapshot(uint32_t flags, uint32_t pid)'),
    first: ker.func('int __stdcall Process32FirstW(intptr_t snap, _Inout_ uint8_t *entry)'),
    next: ker.func('int __stdcall Process32NextW(intptr_t snap, _Inout_ uint8_t *entry)'),
    closeHandle: ker.func('int __stdcall CloseHandle(intptr_t h)'),
    verSize: ver.func('uint32_t __stdcall GetFileVersionInfoSizeW(str16 file, void *zero)'),
    verInfo: ver.func('int __stdcall GetFileVersionInfoW(str16 file, uint32_t zero, uint32_t size, _Out_ uint8_t *data)')
  };
  return api;
}

const wide = (buf, chars) => buf.toString('utf16le', 0, chars * 2);

function openKey(root, sub) {
  const out = [0];
  return load().open(root, sub, 0, KEY_READ64, out) === 0 ? out[0] : null;
}
function subKeys(h) {
  const a = load(), names = [], buf = Buffer.alloc(512 * 2);
  for (let i = 0; i < 5000; i++) {
    const len = [512];
    if (a.enumKey(h, i, buf, len, null, null, null, null) !== 0) break;
    names.push(wide(buf, len[0]));
  }
  return names;
}
// Число QWORD (время) или null, если такого значения нет.
function qword(h, name) {
  const buf = Buffer.alloc(8), size = [8], type = [0];
  if (load().query(h, name, null, type, buf, size) !== 0 || size[0] !== 8) return null;
  return buf.readBigUInt64LE(0);
}

// Имена запущенных программ («firefox.exe») в нижнем регистре.
function runningNames() {
  const a = load(), set = new Set();
  const snap = a.snapshot(TH32CS_SNAPPROCESS, 0);
  if (snap === -1) return null;
  try {
    const e = Buffer.alloc(568); e.writeUInt32LE(568, 0);          // PROCESSENTRY32W (x64), имя файла с 44-го байта
    for (let ok = a.first(snap, e); ok; ok = a.next(snap, e)) set.add(wide(e.subarray(44), 260).split('\0')[0].toLowerCase());
  } finally { a.closeHandle(snap); }
  return set;
}

// Понятное название программы, записанное в самом файле (FileDescription), или ''.
function fileDescription(file) {
  try {
    const a = load(), size = a.verSize(file, null);
    if (!size || size > 4e6) return '';
    const buf = Buffer.alloc(size);
    if (!a.verInfo(file, 0, size, buf)) return '';
    const key = Buffer.from('FileDescription\0', 'utf16le'), at = buf.indexOf(key);
    if (at < 6) return '';
    const chars = buf.readUInt16LE(at - 4);                        // String.wValueLength
    const from = (at + key.length + 3) & ~3;                       // значение выровнено на 4 байта
    return wide(buf.subarray(from), chars).split('\0')[0].trim().slice(0, 80);
  } catch { return ''; }
}

module.exports = { HKCU, HKLM, openKey, closeKey: h => load().close(h), subKeys, qword, runningNames, fileDescription };
