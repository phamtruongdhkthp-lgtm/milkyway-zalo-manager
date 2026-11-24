// ===== Mã hoá dữ liệu khách trên máy (danh bạ, nhóm, chiến dịch, danh sách đã gửi, tài khoản, sao lưu tự động) =====
// Dùng bảo mật của Windows (DPAPI qua safeStorage): chỉ đúng tài khoản Windows trên đúng máy này mới đọc được.
// - File cũ dạng chữ thường vẫn đọc bình thường, lần ghi sau tự được mã hoá.
// - Không giải mã được (VD: chép thư mục sang máy khác) -> KHÔNG ghi đè: file cũ được cất sang tên khác trước khi ghi.
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');

const MARK = 'milkywayVault';
const unreadable = new Set();

function ready() {
  try { return app.isReady() && safeStorage.isEncryptionAvailable(); } catch { return false; }
}

/** Chuỗi gốc -> chuỗi lưu file (đã mã hoá nếu máy hỗ trợ) */
function seal(text) {
  const s = String(text);
  if (!ready()) return s;
  try {
    const enc = safeStorage.encryptString(s).toString('base64');
    if (safeStorage.decryptString(Buffer.from(enc, 'base64')) !== s) return s;
    return JSON.stringify({ [MARK]: 1, enc });
  } catch { return s; }
}

const isSealed = (raw) => raw.length > 20 && raw.charCodeAt(0) === 123 /* { */ && raw.startsWith(`{"${MARK}":1,`);

/** Chuỗi trong file -> chuỗi gốc. Ném lỗi nếu file đã mã hoá mà không giải mã được */
function open(raw, file = '') {
  let s = String(raw);
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  if (!isSealed(s)) return s;
  if (!ready()) { if (file) unreadable.add(path.resolve(file)); throw new Error('Chưa sẵn sàng giải mã dữ liệu'); }
  try {
    const { enc } = JSON.parse(s);
    return safeStorage.decryptString(Buffer.from(enc, 'base64'));
  } catch (e) {
    if (file) unreadable.add(path.resolve(file));
    throw new Error('Không giải mã được dữ liệu (file mã hoá của máy / tài khoản Windows khác)');
  }
}

function readText(file) {
  return open(fs.readFileSync(file, 'utf8'), file);
}

/** Ghi an toàn (ghi file tạm rồi đổi tên). Nếu file hiện tại không giải mã được thì cất nó đi trước */
function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const abs = path.resolve(file);
  if (unreadable.has(abs) && fs.existsSync(file)) {
    try { fs.renameSync(file, file + '.khong-giai-ma-' + Date.now()); } catch {}
    unreadable.delete(abs);
  }
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, seal(text), 'utf8');
  fs.renameSync(tmp, file);
}

module.exports = { seal, open, isSealed, readText, writeText, ready };
