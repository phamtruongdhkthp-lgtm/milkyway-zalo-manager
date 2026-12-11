// Thư viện dùng chung cho API bản quyền Milkyway Zalo Manager (Cloudflare Pages Functions + D1)

export const PLANS = {
  // ai_replies: số lần AI soạn trả lời mỗi tháng; ai_images: số ảnh AI mô tả mỗi tháng
  basic: { name: 'Cơ bản', max_devices: 1, max_zalo: 10, ai_replies: 1000, ai_images: 300 },
  pro: { name: 'Chuyên nghiệp', max_devices: 2, max_zalo: 30, ai_replies: 5000, ai_images: 1000 },
  agency: { name: 'Đại lý', max_devices: 5, max_zalo: 100, ai_replies: 20000, ai_images: 3000 },
};

export const DAY = 86400000;
export const GRACE_DAYS = 3;          // hết hạn: 3 ngày để khách lưu dữ liệu, sau đó khoá hoàn toàn
export const OFFLINE_DAYS = 3;        // mất mạng vẫn dùng được tối đa 3 ngày (giấy phép có chữ ký)
export const LOGIN_REQUEST_TTL = 15 * 60 * 1000;

const enc = new TextEncoder();

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

export function html(body, status = 200, headers = {}) {
  return new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...headers } });
}

export function b64url(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (const b of arr) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function b64urlDecode(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function randomId(bytes = 16) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return b64url(a);
}
export function randomCode() {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return String(a[0] % 10000).padStart(4, '0');
}

export async function sha256(s) {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(s));
  return b64url(d);
}

async function hmacKey(secret) {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
/** Ký 1 đối tượng nhỏ bằng HMAC (cookie quản trị, tham số state của Google) */
export async function signToken(obj, secret) {
  const body = b64url(enc.encode(JSON.stringify(obj)));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(body));
  return `${body}.${b64url(sig)}`;
}
export async function verifyToken(token, secret) {
  if (!token || !secret) return null;
  const [body, sig] = String(token).split('.');
  if (!body || !sig) return null;
  const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), b64urlDecode(sig), enc.encode(body));
  if (!ok) return null;
  try {
    const obj = JSON.parse(new TextDecoder().decode(b64urlDecode(body)));
    if (obj.exp && Date.now() > obj.exp) return null;
    return obj;
  } catch { return null; }
}

/** Ký giấy phép bằng khoá riêng Ed25519 (app chỉ có khoá công khai -> không tự sửa giấy phép được) */
let licenseKeyCache = null;
export async function signLicense(payload, env) {
  if (!licenseKeyCache) {
    const jwk = JSON.parse(env.LICENSE_PRIVATE_JWK);
    licenseKeyCache = await crypto.subtle.importKey('jwk', jwk, { name: 'Ed25519' }, false, ['sign']);
  }
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign({ name: 'Ed25519' }, licenseKeyCache, enc.encode(body));
  return `${body}.${b64url(sig)}`;
}

export function getCookie(request, name) {
  const c = request.headers.get('cookie') || '';
  for (const part of c.split(/;\s*/)) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i) === name) return decodeURIComponent(part.slice(i + 1));
  }
  return '';
}
export function setCookie(name, value, maxAgeSec, secure = true) {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? '; Secure' : ''}`;
}

export function adminEmails(env) {
  return String(env.ADMIN_EMAILS || '').split(/[,;\s]+/).map(s => s.trim().toLowerCase()).filter(Boolean);
}

export async function audit(env, actor, action, userId, detail) {
  try {
    await env.DB.prepare('INSERT INTO audit (at, actor, action, user_id, detail) VALUES (?, ?, ?, ?, ?)')
      .bind(Date.now(), actor, action, userId || null, detail ? String(detail).slice(0, 500) : null).run();
  } catch {}
}

/** Trạng thái hiệu lực của 1 khách tại thời điểm now */
export function effectiveStatus(user, now = Date.now()) {
  if (!user) return 'unknown';
  if (user.status === 'locked') return 'locked';
  if (user.status !== 'active') return 'pending';
  if (!user.expires_at || now < user.expires_at) return 'active';
  if (now < user.expires_at + GRACE_DAYS * DAY) return 'expired_grace';
  return 'expired';
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Trang thông báo đơn giản (sau khi đăng nhập Google từ app) */
export function messagePage(title, bodyHtml, ok = true) {
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)} · Milkyway Zalo Manager</title>
<link rel="stylesheet" href="/style.css"></head>
<body class="center-page"><div class="card msg ${ok ? 'ok' : 'bad'}">
<div class="brand">MILKYWAY <span>ZALO MANAGER</span></div>
<h1>${escapeHtml(title)}</h1>${bodyHtml}</div></body></html>`;
}
