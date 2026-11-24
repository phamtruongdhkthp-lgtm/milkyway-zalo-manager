// Các lớp bảo vệ của máy chủ bản quyền:
// - Giới hạn tần suất gọi theo địa chỉ mạng (chống spam / dò mã)
// - Xác minh 2 bước (mã 6 số trên ứng dụng Google Authenticator) cho quản trị viên
// - Cài đặt chung (bản app tối thiểu)
// - Theo dõi địa chỉ mạng của phiên đăng nhập (phát hiện chia sẻ tài khoản)
// - Sao lưu cơ sở dữ liệu
import { json, sha256 } from './lib.js';

const enc = new TextEncoder();

// ---------------------------------------------------------------- Giới hạn tần suất
export const clientIp = request => request.headers.get('cf-connecting-ip') || 'local';

/** true = vượt giới hạn. Không có binding (chạy thử trên máy) thì bỏ qua */
export async function limited(binding, key) {
  if (!binding?.limit) return false;
  try {
    const { success } = await binding.limit({ key });
    return !success;
  } catch { return false; }
}
export const tooMany = () => json({ error: 'Bạn thao tác quá nhanh, hãy thử lại sau 1 phút.' }, 429, { 'retry-after': '60' });

// ---------------------------------------------------------------- Cài đặt chung
export async function getSetting(env, key) {
  const r = await env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first();
  return r ? r.value : null;
}
export async function setSetting(env, key, value) {
  if (value === null) return env.DB.prepare('DELETE FROM settings WHERE key = ?').bind(key).run();
  return env.DB.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .bind(key, String(value), Date.now()).run();
}

export function cmpVer(a, b) {
  const pa = String(a || '0').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b || '0').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
  }
  return 0;
}
export const isVersion = v => /^\d{1,3}\.\d{1,3}\.\d{1,4}$/.test(String(v || ''));

// ---------------------------------------------------------------- Xác minh 2 bước (TOTP, chuẩn RFC 6238)
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32Encode(bytes) {
  let bits = 0, value = 0, out = '';
  for (const b of bytes) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function base32Decode(s) {
  const clean = String(s).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, value = 0;
  const out = [];
  for (const c of clean) {
    value = (value << 5) | B32.indexOf(c); bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return new Uint8Array(out);
}
export function newTotpSecret() {
  const a = new Uint8Array(20);
  crypto.getRandomValues(a);
  return base32Encode(a);
}
async function hotp(secret, counter) {
  const key = await crypto.subtle.importKey('raw', base32Decode(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const buf = new ArrayBuffer(8);
  const view = new DataView(buf);
  view.setUint32(0, Math.floor(counter / 2 ** 32));
  view.setUint32(4, counter >>> 0);
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', key, buf));
  const off = h[h.length - 1] & 15;
  const bin = ((h[off] & 127) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(bin % 1e6).padStart(6, '0');
}
/** Trả về bước thời gian khớp (để chống dùng lại mã), hoặc -1 */
export async function totpMatch(secret, code, now = Date.now()) {
  const c = String(code || '').replace(/\D/g, '');
  if (c.length !== 6) return -1;
  const step = Math.floor(now / 30000);
  for (const d of [0, -1, 1]) {
    if (await hotp(secret, step + d) === c) return step + d;
  }
  return -1;
}
export const totpKey = email => 'totp:' + String(email).toLowerCase();
export async function getTotp(env, email) {
  try { return JSON.parse(await getSetting(env, totpKey(email)) || 'null'); } catch { return null; }
}
export const saveTotp = (env, email, rec) => setSetting(env, totpKey(email), rec ? JSON.stringify(rec) : null);
export function newRecoveryCode() {
  const a = new Uint8Array(10);
  crypto.getRandomValues(a);
  return base32Encode(a).slice(0, 16).replace(/(.{4})(?=.)/g, '$1-');
}
export const hashRecovery = code => sha256('mw-recovery:' + String(code || '').toUpperCase().replace(/[^A-Z2-7]/g, ''));

// ---------------------------------------------------------------- Phát hiện chia sẻ phiên đăng nhập
// Gom địa chỉ mạng theo dải rộng (IPv4 /16, IPv6 /32): khách dùng 4G đổi địa chỉ liên tục trong cùng nhà mạng
// không bị tính là nhiều nơi
export function ipPrefix(ip) {
  if (!ip || ip === 'local') return 'local';
  if (ip.includes(':')) return ip.split(':').slice(0, 2).join(':') + '::/32';
  return ip.split('.').slice(0, 2).join('.') + '.0.0/16';
}
export const SHARE_WINDOW = 24 * 60 * 60 * 1000;
export const SHARE_LIMIT = 5;   // >= 5 dải mạng khác nhau trong 24 giờ -> coi là chia sẻ, thu hồi phiên (khách chỉ cần đăng nhập lại)
/** Cập nhật nhật ký địa chỉ mạng của phiên. Trả về { log, distinct, countries } */
export function trackIp(ipLogJson, ip, country, now = Date.now()) {
  let log = [];
  try { log = JSON.parse(ipLogJson || '[]'); } catch {}
  const pre = ipPrefix(ip);
  log = log.filter(e => now - e.t < SHARE_WINDOW && e.p !== pre);
  log.push({ t: now, p: pre, c: country || '' });
  log = log.slice(-20);
  return { log, distinct: new Set(log.map(e => e.p)).size, countries: [...new Set(log.map(e => e.c).filter(Boolean))] };
}

// ---------------------------------------------------------------- Sao lưu cơ sở dữ liệu
const BACKUP_KEEP = 8;
const BACKUP_TABLES = ['users', 'devices', 'settings', 'audit'];
export async function makeBackup(env, reason = 'tu-dong') {
  if (!env.BACKUPS) throw new Error('Chưa cấu hình kho sao lưu');
  const data = { app: 'milkyway-zalo-license', version: 1, created_at: Date.now(), reason, tables: {} };
  for (const t of BACKUP_TABLES) {
    // Không sao lưu mã xác minh 2 bước (bí mật đăng nhập quản trị)
    const sql = t === 'settings' ? "SELECT * FROM settings WHERE key NOT LIKE 'totp:%'" : t === 'audit' ? 'SELECT * FROM audit ORDER BY at DESC LIMIT 5000' : `SELECT * FROM ${t}`;
    data.tables[t] = (await env.DB.prepare(sql).all()).results;
  }
  const body = JSON.stringify(data);
  const d = new Date(data.created_at + 7 * 3600 * 1000); // giờ Việt Nam
  const key = `backup:${d.toISOString().slice(0, 19).replace(/[:T]/g, '-')}_${reason}`;
  await env.BACKUPS.put(key, body, { metadata: { created_at: data.created_at, reason, size: body.length, users: data.tables.users.length } });
  // Giữ 8 bản mới nhất
  const list = await listBackups(env);
  for (const old of list.slice(BACKUP_KEEP)) await env.BACKUPS.delete(old.key);
  return { key, size: body.length, users: data.tables.users.length };
}
export async function listBackups(env) {
  if (!env.BACKUPS) return [];
  const out = [];
  let cursor;
  do {
    const r = await env.BACKUPS.list({ prefix: 'backup:', cursor });
    for (const k of r.keys) out.push({ key: k.name, ...(k.metadata || {}) });
    cursor = r.list_complete ? null : r.cursor;
  } while (cursor);
  return out.sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
}


