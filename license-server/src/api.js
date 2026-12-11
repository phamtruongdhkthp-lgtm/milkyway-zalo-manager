// API bản quyền Milkyway Zalo Manager
// - /api/auth/*     : đăng nhập Google (trang quản trị + app trên máy khách)
// - /api/desktop/*  : app trên máy khách (bắt đầu đăng nhập, hỏi kết quả, lấy giấy phép)
// - /api/admin/*    : trang quản trị (chỉ email quản trị)
import {
  PLANS, DAY, GRACE_DAYS, OFFLINE_DAYS, LOGIN_REQUEST_TTL,
  json, html, b64urlDecode, randomId, randomCode, sha256, signToken, verifyToken, signLicense,
  getCookie, setCookie, adminEmails, audit, effectiveStatus, escapeHtml, messagePage,
} from './lib.js';
import {
  clientIp, limited, tooMany, getSetting, setSetting, cmpVer, isVersion,
  newTotpSecret, totpMatch, getTotp, saveTotp, newRecoveryCode, hashRecovery,
  trackIp, SHARE_LIMIT, makeBackup, listBackups,
} from './security.js';
import { aiReply, aiDescribe, aiUsage, aiOrganize, aiProfile, aiRewrite, aiSheetRecipe, adminAiOverview, isModelName, THINKING_LEVELS } from './ai.js';

const ADMIN_COOKIE = 'mw_admin';
const STATE_COOKIE = 'mw_state';
const PRE_COOKIE = 'mw_admin_pre';            // đã qua Google, chưa nhập mã xác minh 2 bước
const ADMIN_HOURS = 12;                        // phiên quản trị hết hạn sau 12 giờ
// Các đường dẫn nhạy cảm (đăng nhập, nhập mã): giới hạn chặt hơn
const AUTH_PATHS = new Set(['/api/auth/google/start', '/api/auth/google/callback', '/api/auth/desktop/confirm', '/api/desktop/login/start', '/api/auth/2fa/verify', '/api/auth/2fa/setup', '/api/auth/dev']);

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '');
  const method = request.method;
  try {
    // ---------- Giới hạn tần suất theo địa chỉ mạng ----------
    const ip = clientIp(request);
    if (AUTH_PATHS.has(path) ? await limited(env.RL_AUTH, 'a:' + ip) : await limited(env.RL_API, 'p:' + ip)) {
      if (AUTH_PATHS.has(path)) await audit(env, ip, 'rate_limited', null, path);
      return tooMany();
    }

    // ---------- Xác minh 2 bước của quản trị viên ----------
    if (path === '/api/auth/2fa/status' && method === 'GET') return twoFaStatus(request, env);
    if (path === '/api/auth/2fa/setup' && method === 'POST') return twoFaSetup(request, env, url);
    if (path === '/api/auth/2fa/verify' && method === 'POST') return twoFaVerify(request, env, url);

    // ---------- Đăng nhập Google ----------
    if (path === '/api/auth/google/start' && method === 'GET') return googleStart(request, env, url);
    if (path === '/api/auth/google/callback' && method === 'GET') return googleCallback(request, env, url);
    if (path === '/api/auth/dev' && method === 'GET') return devLogin(request, env, url);
    if (path === '/api/auth/desktop/confirm' && method === 'POST') return desktopConfirm(request, env);
    if (path === '/api/auth/logout' && method === 'POST') {
      const h = new Headers({ 'content-type': 'application/json' });
      h.append('set-cookie', setCookie(ADMIN_COOKIE, '', 0, isSecure(url)));
      h.append('set-cookie', setCookie(PRE_COOKIE, '', 0, isSecure(url)));
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: h });
    }

    // ---------- Cập nhật app (thông tin bản mới có chữ ký số, app kiểm chữ ký trước khi cài) ----------
    if (path === '/api/update/latest' && method === 'GET') return updateLatest(request, env);

    // ---------- App trên máy khách ----------
    if (path === '/api/desktop/login/start' && method === 'POST') return desktopLoginStart(request, env, url);
    if (path === '/api/desktop/login/poll' && method === 'POST') return desktopLoginPoll(request, env);
    if (path === '/api/desktop/license' && method === 'POST') return desktopLicense(request, env);
    if (path === '/api/desktop/logout' && method === 'POST') return desktopLogout(request, env);
    // Trợ lý AI cho app
    if (path === '/api/ai/reply' && method === 'POST') return aiReply(request, env);
    if (path === '/api/ai/profile' && method === 'POST') return aiProfile(request, env);
    if (path === '/api/ai/rewrite' && method === 'POST') return aiRewrite(request, env);
    if (path === '/api/ai/describe' && method === 'POST') return aiDescribe(request, env);
    if (path === '/api/ai/sheet-recipe' && method === 'POST') return aiSheetRecipe(request, env);
    if (path === '/api/ai/usage' && method === 'POST') return aiUsage(request, env);
    if (path === '/api/ai/organize' && method === 'POST') return aiOrganize(request, env);

    // ---------- Quản trị ----------
    if (path.startsWith('/api/admin/')) {
      const admin = await requireAdmin(request, env, method);
      if (admin instanceof Response) return admin;
      return adminRoutes(request, env, url, path, method, admin);
    }
    return json({ error: 'Không tìm thấy' }, 404);
  } catch (e) {
    console.error('API lỗi', path, e?.stack || e);
    return json({ error: 'Lỗi máy chủ' }, 500);
  }
}

const isSecure = url => url.protocol === 'https:';
const isLocal = url => ['localhost', '127.0.0.1'].includes(url.hostname);

async function readJson(request) {
  try { return await request.json(); } catch { return {}; }
}
const clip = (s, n = 120) => (s == null ? null : String(s).slice(0, n));

// =====================================================================
// GOOGLE OAUTH
// =====================================================================
async function googleStart(request, env, url) {
  const mode = url.searchParams.get('mode') === 'desktop' ? 'desktop' : 'admin';
  const lid = url.searchParams.get('lid') || '';
  if (mode === 'desktop') {
    const lr = await env.DB.prepare('SELECT * FROM login_requests WHERE id = ?').bind(lid).first();
    if (!lr || lr.status !== 'pending' || Date.now() - lr.created_at > LOGIN_REQUEST_TTL) {
      return html(messagePage('Liên kết đăng nhập đã hết hạn', '<p>Hãy quay lại app Milkyway Zalo Manager và bấm <b>Đăng nhập bằng Google</b> lần nữa.</p>', false), 410);
    }
  }
  if (!env.GOOGLE_CLIENT_ID) return html(messagePage('Chưa cấu hình đăng nhập Google', '<p>Quản trị viên chưa cài mã Google OAuth cho máy chủ.</p>', false), 503);
  const nonce = randomId(12);
  const state = await signToken({ mode, lid, n: nonce, exp: Date.now() + 15 * 60 * 1000 }, env.SESSION_SECRET);
  const g = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  g.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
  g.searchParams.set('redirect_uri', `${url.origin}/api/auth/google/callback`);
  g.searchParams.set('response_type', 'code');
  g.searchParams.set('scope', 'openid email profile');
  g.searchParams.set('state', state);
  g.searchParams.set('prompt', 'select_account');
  return new Response(null, { status: 302, headers: { location: g.toString(), 'set-cookie': setCookie(STATE_COOKIE, nonce, 900, isSecure(url)) } });
}

async function googleCallback(request, env, url) {
  const state = await verifyToken(url.searchParams.get('state'), env.SESSION_SECRET);
  if (!state || state.n !== getCookie(request, STATE_COOKIE)) {
    return html(messagePage('Phiên đăng nhập không hợp lệ', '<p>Vui lòng thử đăng nhập lại.</p>', false), 400);
  }
  const code = url.searchParams.get('code');
  if (!code) return html(messagePage('Đã huỷ đăng nhập', '<p>Bạn chưa chọn tài khoản Google.</p>', false), 400);
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${url.origin}/api/auth/google/callback`,
      grant_type: 'authorization_code',
    }),
  });
  const tok = await tokenRes.json().catch(() => ({}));
  if (!tok.id_token) return html(messagePage('Google không xác nhận được tài khoản', '<p>Vui lòng thử lại.</p>', false), 400);
  // id_token nhận trực tiếp từ Google qua HTTPS -> đọc thông tin, kiểm tra đúng ứng dụng & email đã xác minh
  const claims = JSON.parse(new TextDecoder().decode(b64urlDecode(tok.id_token.split('.')[1])));
  if (claims.aud !== env.GOOGLE_CLIENT_ID || !claims.email || claims.email_verified === false) {
    return html(messagePage('Tài khoản Google không hợp lệ', '<p>Email chưa được Google xác minh.</p>', false), 400);
  }
  const profile = { email: String(claims.email).toLowerCase(), name: claims.name || '', avatar: claims.picture || '' };
  return finishLogin(env, url, state, profile);
}

/** Đăng nhập thử khi chạy trên máy (chỉ localhost + DEV_LOGIN=1), để kiểm tra mà không cần Google */
async function devLogin(request, env, url) {
  if (env.DEV_LOGIN !== '1' || !isLocal(url)) return json({ error: 'Không tìm thấy' }, 404);
  const email = String(url.searchParams.get('email') || '').toLowerCase();
  if (!email) return json({ error: 'thiếu email' }, 400);
  const state = { mode: url.searchParams.get('mode') === 'desktop' ? 'desktop' : 'admin', lid: url.searchParams.get('lid') || '' };
  return finishLogin(env, url, state, { email, name: url.searchParams.get('name') || email.split('@')[0], avatar: '' });
}

async function finishLogin(env, url, state, profile) {
  const clearState = setCookie(STATE_COOKIE, '', 0, isSecure(url));
  if (state.mode === 'admin') {
    if (!adminEmails(env).includes(profile.email)) {
      await audit(env, profile.email, 'admin_login_denied', null, 'Email không có quyền quản trị');
      return html(messagePage('Không có quyền quản trị', `<p>Tài khoản <b>${escapeHtml(profile.email)}</b> không phải quản trị viên.</p><p><a href="/">Quay lại</a></p>`, false), 403, { 'set-cookie': clearState });
    }
    // Bước 1 xong (Google). Chưa cấp quyền quản trị: phải nhập mã xác minh 2 bước
    const pre = await signToken({ email: profile.email, name: profile.name, avatar: profile.avatar, exp: Date.now() + 10 * 60 * 1000 }, env.SESSION_SECRET);
    await audit(env, profile.email, 'admin_google_ok', null, null);
    const headers = new Headers({ location: '/' });
    headers.append('set-cookie', setCookie(PRE_COOKIE, pre, 600, isSecure(url)));
    headers.append('set-cookie', clearState);
    return new Response(null, { status: 302, headers });
  }

  // Đăng nhập từ app: tạo/cập nhật khách, rồi hỏi xác nhận đúng máy (chống bị lừa bấm link đăng nhập của người khác)
  const lr = await env.DB.prepare('SELECT * FROM login_requests WHERE id = ?').bind(state.lid).first();
  if (!lr || lr.status !== 'pending' || Date.now() - lr.created_at > LOGIN_REQUEST_TTL) {
    return html(messagePage('Liên kết đăng nhập đã hết hạn', '<p>Hãy quay lại app và bấm <b>Đăng nhập bằng Google</b> lần nữa.</p>', false), 410, { 'set-cookie': clearState });
  }
  const user = await upsertUser(env, profile);
  const ct = await signToken({ lid: lr.id, uid: user.id, exp: Date.now() + 10 * 60 * 1000 }, env.SESSION_SECRET);
  return html(messagePage('Xác nhận đăng nhập', `
    <p>Tài khoản <b>${escapeHtml(profile.email)}</b> đang đăng nhập <b>Milkyway Zalo Manager</b> trên máy:</p>
    <p class="device">${escapeHtml(lr.device_name || 'Máy tính')}</p>
    <p>Mã hiển thị trong app phải là: <span class="code">${escapeHtml(lr.code)}</span></p>
    <form method="post" action="/api/auth/desktop/confirm">
      <input type="hidden" name="ct" value="${escapeHtml(ct)}">
      <button class="btn gold" type="submit">Đúng, đăng nhập trên máy này</button>
    </form>
    <p class="muted">Nếu mã không khớp hoặc bạn không tự bấm đăng nhập trong app, hãy đóng trang này.</p>`), 200, { 'set-cookie': clearState });
}

async function upsertUser(env, profile) {
  const now = Date.now();
  let user = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(profile.email).first();
  const isAdmin = adminEmails(env).includes(profile.email);
  if (!user) {
    const id = randomId(9);
    if (isAdmin) {
      // Quản trị viên: dùng không giới hạn, không hết hạn
      await env.DB.prepare(`INSERT INTO users (id, email, name, avatar, status, plan, max_devices, max_zalo, expires_at, created_at, approved_at, last_seen_at, note)
        VALUES (?, ?, ?, ?, 'active', 'agency', 99, 9999, NULL, ?, ?, ?, 'Quản trị viên')`).bind(id, profile.email, profile.name, profile.avatar, now, now, now).run();
    } else {
      const p = PLANS.basic;
      await env.DB.prepare(`INSERT INTO users (id, email, name, avatar, status, plan, max_devices, max_zalo, created_at, last_seen_at)
        VALUES (?, ?, ?, ?, 'pending', 'basic', ?, ?, ?, ?)`).bind(id, profile.email, profile.name, profile.avatar, p.max_devices, p.max_zalo, now, now).run();
    }
    await audit(env, profile.email, 'user_signup', id, isAdmin ? 'Quản trị viên' : 'Chờ duyệt');
  } else {
    await env.DB.prepare('UPDATE users SET name = ?, avatar = ?, last_seen_at = ? WHERE id = ?').bind(profile.name || user.name, profile.avatar || user.avatar, now, user.id).run();
  }
  return env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(profile.email).first();
}

async function desktopConfirm(request, env) {
  const form = await request.formData().catch(() => null);
  const ct = await verifyToken(form?.get('ct'), env.SESSION_SECRET);
  if (!ct) return html(messagePage('Hết thời gian xác nhận', '<p>Hãy quay lại app và đăng nhập lại.</p>', false), 400);
  const lr = await env.DB.prepare('SELECT * FROM login_requests WHERE id = ?').bind(ct.lid).first();
  if (!lr || lr.status !== 'pending' || Date.now() - lr.created_at > LOGIN_REQUEST_TTL) {
    return html(messagePage('Liên kết đăng nhập đã hết hạn', '<p>Hãy quay lại app và bấm <b>Đăng nhập bằng Google</b> lần nữa.</p>', false), 410);
  }
  const token = randomId(32);
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO sessions (token_hash, user_id, device_id, created_at, last_seen) VALUES (?, ?, ?, ?, ?)').bind(await sha256(token), ct.uid, lr.device_id, now, now),
    env.DB.prepare("UPDATE login_requests SET status = 'done', user_id = ?, token = ? WHERE id = ?").bind(ct.uid, token, lr.id),
  ]);
  const user = await env.DB.prepare('SELECT email FROM users WHERE id = ?').bind(ct.uid).first();
  await audit(env, user?.email || ct.uid, 'desktop_login', ct.uid, lr.device_name);
  return html(messagePage('Đăng nhập thành công', '<p>Bạn có thể đóng trang này và quay lại app <b>Milkyway Zalo Manager</b>.</p>'));
}

// =====================================================================
// APP TRÊN MÁY KHÁCH
// =====================================================================
async function desktopLoginStart(request, env, url) {
  const b = await readJson(request);
  const deviceId = clip(b.device_id, 80);
  if (!deviceId) return json({ error: 'Thiếu mã máy' }, 400);
  const lid = randomId(18);
  const secret = randomId(24);
  const code = randomCode();
  await env.DB.prepare('INSERT INTO login_requests (id, secret_hash, code, device_id, device_name, app_version, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(lid, await sha256(secret), code, deviceId, clip(b.device_name, 80), clip(b.app_version, 20), Date.now()).run();
  // Dọn yêu cầu cũ
  await env.DB.prepare('DELETE FROM login_requests WHERE created_at < ?').bind(Date.now() - DAY).run();
  return json({ lid, secret, code, url: `${url.origin}/api/auth/google/start?mode=desktop&lid=${encodeURIComponent(lid)}`, expires_in: LOGIN_REQUEST_TTL / 1000 });
}

async function desktopLoginPoll(request, env) {
  const b = await readJson(request);
  const lr = await env.DB.prepare('SELECT * FROM login_requests WHERE id = ?').bind(String(b.lid || '')).first();
  if (!lr || lr.secret_hash !== await sha256(String(b.secret || ''))) return json({ status: 'invalid' }, 404);
  if (lr.status === 'done' && lr.token) {
    await env.DB.prepare("UPDATE login_requests SET status = 'used', token = NULL WHERE id = ?").bind(lr.id).run();
    return json({ status: 'done', token: lr.token });
  }
  if (lr.status === 'used') return json({ status: 'invalid' }, 404);
  if (Date.now() - lr.created_at > LOGIN_REQUEST_TTL) return json({ status: 'expired' }, 410);
  return json({ status: 'pending' });
}

async function sessionFrom(env, token) {
  if (!token) return null;
  const s = await env.DB.prepare('SELECT * FROM sessions WHERE token_hash = ?').bind(await sha256(String(token))).first();
  return s && !s.revoked ? s : null;
}

async function desktopLicense(request, env) {
  const b = await readJson(request);
  const s = await sessionFrom(env, b.token);
  if (!s) return json({ status: 'signed_out', error: 'Phiên đăng nhập không còn hiệu lực, hãy đăng nhập lại.' }, 401);
  const deviceId = clip(b.device_id, 80);
  const user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(s.user_id).first();
  if (!user) return json({ status: 'signed_out', error: 'Tài khoản không còn tồn tại.' }, 401);
  const now = Date.now();
  const ip = clientIp(request);
  const country = request.cf?.country || '';
  // Phiên đăng nhập bị chép sang máy khác -> thu hồi ngay
  if (deviceId !== s.device_id) {
    await env.DB.prepare('UPDATE sessions SET revoked = 1 WHERE token_hash = ?').bind(s.token_hash).run();
    await audit(env, user.email, 'session_device_mismatch', user.id, `Máy "${clip(b.device_name, 60) || '?'}" dùng phiên của máy khác · ${ip} ${country}`);
    return json({ status: 'signed_out', error: 'Phiên đăng nhập thuộc máy khác nên đã bị thu hồi. Hãy đăng nhập lại.' }, 401);
  }
  // Một phiên dùng từ quá nhiều nơi trong 24 giờ -> coi là chia sẻ tài khoản, thu hồi
  const tr = trackIp(s.ip_log, ip, country, now);
  if (tr.distinct >= SHARE_LIMIT && !adminEmails(env).includes(user.email)) {
    await env.DB.prepare('UPDATE sessions SET revoked = 1, ip_log = ? WHERE token_hash = ?').bind(JSON.stringify(tr.log), s.token_hash).run();
    await audit(env, user.email, 'session_shared', user.id, `${tr.distinct} nơi khác nhau trong 24 giờ (${tr.countries.join(', ') || '?'}) · máy ${clip(b.device_name, 60) || '?'}`);
    return json({ status: 'signed_out', error: 'Tài khoản đang được dùng ở quá nhiều nơi nên phiên đăng nhập đã bị thu hồi. Hãy đăng nhập lại.' }, 401);
  }
  {
    let prev = [];
    try { prev = JSON.parse(s.ip_log || '[]'); } catch {}
    const prevCountries = new Set(prev.map(e => e.c).filter(Boolean));
    if (country && prevCountries.size && !prevCountries.has(country)) await audit(env, user.email, 'session_new_country', user.id, `Dùng app từ ${country} (trước đó: ${[...prevCountries].join(', ')})`);
  }

  // Máy tính: đã đăng ký thì cập nhật, chưa thì kiểm tra giới hạn số máy
  let status = effectiveStatus(user, now);
  const dev = await env.DB.prepare('SELECT * FROM devices WHERE user_id = ? AND device_id = ?').bind(user.id, deviceId).first();
  let devices = null;
  if (dev?.revoked) {
    status = 'device_revoked';
  } else if (dev) {
    await env.DB.prepare('UPDATE devices SET last_seen = ?, app_version = ?, device_name = ? WHERE id = ?').bind(now, clip(b.app_version, 20), clip(b.device_name, 80) || dev.device_name, dev.id).run();
  } else {
    const cnt = await env.DB.prepare('SELECT COUNT(*) AS n FROM devices WHERE user_id = ? AND revoked = 0').bind(user.id).first();
    if ((cnt?.n || 0) >= (user.max_devices || 1)) {
      status = 'device_limit';
      devices = (await env.DB.prepare('SELECT device_name, last_seen FROM devices WHERE user_id = ? AND revoked = 0 ORDER BY last_seen DESC').bind(user.id).all()).results;
    } else {
      await env.DB.prepare('INSERT INTO devices (id, user_id, device_id, device_name, app_version, first_seen, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(randomId(9), user.id, deviceId, clip(b.device_name, 80), clip(b.app_version, 20), now, now).run();
      await audit(env, user.email, 'device_added', user.id, b.device_name);
    }
  }
  // Bản app quá cũ (dưới bản tối thiểu quản trị đặt) -> buộc cập nhật
  const minVersion = await getSetting(env, 'min_version');
  const appVersion = clip(b.app_version, 20) || '0.0.0';
  if (minVersion && cmpVer(appVersion, minVersion) < 0 && !['device_revoked', 'device_limit'].includes(status)) status = 'update_required';
  await env.DB.batch([
    env.DB.prepare('UPDATE sessions SET last_seen = ?, ip_log = ? WHERE token_hash = ?').bind(now, JSON.stringify(tr.log), s.token_hash),
    env.DB.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').bind(now, user.id),
  ]);

  const lockAt = user.expires_at ? user.expires_at + GRACE_DAYS * DAY : null;
  const payload = {
    v: 1,
    uid: user.id,
    email: user.email,
    name: user.name,
    avatar: user.avatar,
    status,
    plan: user.plan,
    plan_name: PLANS[user.plan]?.name || user.plan,
    max_devices: user.max_devices,
    max_zalo: user.max_zalo,
    expires_at: user.expires_at,
    lock_at: lockAt,
    device_id: deviceId,
    iat: now,
    offline_until: Math.min(now + OFFLINE_DAYS * DAY, lockAt || Infinity),
    admin: adminEmails(env).includes(user.email),
    min_version: minVersion || null,
  };
  return json({ status, license: await signLicense(payload, env), info: payload, devices });
}

async function desktopLogout(request, env) {
  const b = await readJson(request);
  const s = await sessionFrom(env, b.token);
  if (s) await env.DB.prepare('UPDATE sessions SET revoked = 1 WHERE token_hash = ?').bind(s.token_hash).run();
  return json({ ok: true });
}

// =====================================================================
// QUẢN TRỊ
// =====================================================================
async function requireAdmin(request, env, method) {
  const sess = await verifyToken(getCookie(request, ADMIN_COOKIE), env.SESSION_SECRET);
  if (!sess || sess.mfa !== 1 || !adminEmails(env).includes(sess.email)) return json({ error: 'Chưa đăng nhập quản trị' }, 401);
  // Chống giả mạo từ trang khác: mọi thao tác thay đổi phải kèm header riêng (trình duyệt không cho trang lạ tự gửi)
  if (method !== 'GET' && request.headers.get('x-mw-admin') !== '1') return json({ error: 'Yêu cầu không hợp lệ' }, 403);
  return sess;
}

function userView(u, now = Date.now()) {
  return { ...u, plan_name: PLANS[u.plan]?.name || u.plan, effective: effectiveStatus(u, now), lock_at: u.expires_at ? u.expires_at + GRACE_DAYS * DAY : null };
}

function addMonths(ts, months) {
  const d = new Date(ts);
  const day = d.getDate();
  d.setMonth(d.getMonth() + months);
  if (d.getDate() < day) d.setDate(0); // 31/01 + 1 tháng -> 28/02
  return d.getTime();
}

async function adminRoutes(request, env, url, path, method, admin) {
  const now = Date.now();
  if (path === '/api/admin/me') return json({ email: admin.email, name: admin.name, avatar: admin.avatar });
  if (path === '/api/admin/plans') return json({ plans: PLANS, grace_days: GRACE_DAYS });

  if (path === '/api/admin/stats') {
    const rows = (await env.DB.prepare('SELECT * FROM users').all()).results;
    const st = { total: rows.length, pending: 0, active: 0, expiring7: 0, expired_grace: 0, expired: 0, locked: 0, seen_today: 0 };
    const startToday = new Date(); startToday.setHours(0, 0, 0, 0);
    for (const u of rows) {
      const e = effectiveStatus(u, now);
      st[e] = (st[e] || 0) + 1;
      if (e === 'active' && u.expires_at && u.expires_at - now < 7 * DAY) st.expiring7++;
      if (u.last_seen_at && u.last_seen_at >= startToday.getTime()) st.seen_today++;
    }
    return json(st);
  }

  if (path === '/api/admin/users' && method === 'GET') {
    const rows = (await env.DB.prepare('SELECT u.*, (SELECT COUNT(*) FROM devices d WHERE d.user_id = u.id AND d.revoked = 0) AS device_count FROM users u ORDER BY u.created_at DESC').all()).results;
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const f = url.searchParams.get('status') || '';
    const list = rows.map(u => userView(u, now)).filter(u => {
      if (q && !`${u.email} ${u.name || ''} ${u.phone || ''} ${u.note || ''}`.toLowerCase().includes(q)) return false;
      if (!f) return true;
      if (f === 'expiring') return u.effective === 'active' && u.expires_at && u.expires_at - now < 7 * DAY;
      if (f === 'expired') return u.effective === 'expired' || u.effective === 'expired_grace';
      return u.effective === f;
    });
    return json({ users: list });
  }

  const m = path.match(/^\/api\/admin\/users\/([\w-]+)(?:\/devices\/([\w-]+))?$/);
  if (m) {
    const user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(m[1]).first();
    if (!user) return json({ error: 'Không tìm thấy khách' }, 404);

    if (m[2] && method === 'DELETE') {
      const dev = await env.DB.prepare('SELECT * FROM devices WHERE id = ? AND user_id = ?').bind(m[2], user.id).first();
      if (!dev) return json({ error: 'Không tìm thấy máy' }, 404);
      // Gỡ máy: xoá khỏi danh sách (khách được đăng nhập máy khác) và đăng xuất phiên trên máy đó
      await env.DB.batch([
        env.DB.prepare('DELETE FROM devices WHERE id = ?').bind(dev.id),
        env.DB.prepare('UPDATE sessions SET revoked = 1 WHERE user_id = ? AND device_id = ?').bind(user.id, dev.device_id),
      ]);
      await audit(env, admin.email, 'device_removed', user.id, dev.device_name);
      return json({ ok: true });
    }

    if (method === 'GET') {
      const devices = (await env.DB.prepare('SELECT * FROM devices WHERE user_id = ? ORDER BY last_seen DESC').bind(user.id).all()).results;
      const logs = (await env.DB.prepare('SELECT * FROM audit WHERE user_id = ? ORDER BY at DESC LIMIT 50').bind(user.id).all()).results;
      return json({ user: userView(user, now), devices, logs });
    }

    if (method === 'DELETE') {
      await env.DB.batch([
        env.DB.prepare('DELETE FROM devices WHERE user_id = ?').bind(user.id),
        env.DB.prepare('UPDATE sessions SET revoked = 1 WHERE user_id = ?').bind(user.id),
        env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
      ]);
      await audit(env, admin.email, 'user_deleted', user.id, user.email);
      return json({ ok: true });
    }

    if (method === 'PATCH') {
      const b = await readJson(request);
      const upd = {};
      const notes = [];
      const months = Math.max(1, Math.min(36, Number(b.months) || 1));
      if (b.action === 'approve' || b.action === 'extend') {
        const base = user.expires_at && user.expires_at > now ? user.expires_at : now;
        upd.expires_at = addMonths(base, months);
        upd.status = 'active';
        if (b.action === 'approve' && !user.approved_at) upd.approved_at = now;
        notes.push(`${b.action === 'approve' ? 'Duyệt' : 'Gia hạn'} ${months} tháng → hết hạn ${new Date(upd.expires_at).toISOString().slice(0, 10)}`);
      }
      if (b.action === 'lock') { upd.status = 'locked'; notes.push('Khoá tài khoản'); }
      if (b.action === 'unlock') { upd.status = 'active'; notes.push('Mở khoá'); }
      if (b.plan && PLANS[b.plan]) {
        upd.plan = b.plan;
        if (b.apply_plan_limits !== false) { upd.max_devices = PLANS[b.plan].max_devices; upd.max_zalo = PLANS[b.plan].max_zalo; }
        notes.push(`Gói ${PLANS[b.plan].name}`);
      }
      if (b.max_devices != null) { upd.max_devices = Math.max(1, Math.min(999, Number(b.max_devices) || 1)); notes.push(`Số máy ${upd.max_devices}`); }
      if (b.max_zalo != null) { upd.max_zalo = Math.max(1, Math.min(99999, Number(b.max_zalo) || 1)); notes.push(`Số Zalo ${upd.max_zalo}`); }
      if (b.expires_at !== undefined) {
        upd.expires_at = b.expires_at === null ? null : Number(b.expires_at);
        notes.push(`Hạn dùng ${upd.expires_at ? new Date(upd.expires_at).toISOString().slice(0, 10) : 'vĩnh viễn'}`);
      }
      if (b.ai_quota !== undefined) {
        upd.ai_quota = b.ai_quota === null || b.ai_quota === '' ? null : Math.max(0, Math.min(1000000, Number(b.ai_quota) || 0));
        notes.push(`Hạn mức AI ${upd.ai_quota == null ? 'theo gói' : upd.ai_quota + ' lượt/tháng'}`);
      }
      if (b.note !== undefined) upd.note = clip(b.note, 500);
      if (b.phone !== undefined) upd.phone = clip(b.phone, 30);
      const keys = Object.keys(upd);
      if (!keys.length) return json({ error: 'Không có thay đổi' }, 400);
      await env.DB.prepare(`UPDATE users SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE id = ?`).bind(...keys.map(k => upd[k]), user.id).run();
      if (notes.length) await audit(env, admin.email, b.action || 'update', user.id, notes.join('; '));
      else if (b.note !== undefined || b.phone !== undefined) await audit(env, admin.email, 'update', user.id, 'Sửa ghi chú / SĐT');
      const fresh = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
      return json({ user: userView(fresh, now) });
    }
  }

  if (path === '/api/admin/settings' && method === 'GET') {
    const latest = await env.ASSETS.fetch(new URL('/dl/latest.json', request.url)).then(r => (r.ok ? r.json() : null)).catch(() => null);
    const versions = (await env.DB.prepare('SELECT app_version AS v, COUNT(*) AS n FROM devices WHERE revoked = 0 AND last_seen > ? GROUP BY app_version').bind(now - 30 * DAY).all()).results
      .sort((a, b) => cmpVer(b.v, a.v));
    return json({ min_version: await getSetting(env, 'min_version'), latest_version: latest?.version || null, latest_notes: latest?.notes || '', versions });
  }
  if (path === '/api/admin/settings' && method === 'PATCH') {
    const b = await readJson(request);
    if (b.min_version !== undefined) {
      const v = b.min_version ? String(b.min_version).trim() : '';
      if (v && !isVersion(v)) return json({ error: 'Phiên bản phải có dạng 1.0.39' }, 400);
      await setSetting(env, 'min_version', v || null);
      await audit(env, admin.email, 'set_min_version', null, v ? `Bắt buộc từ bản ${v}` : 'Bỏ bắt buộc bản tối thiểu');
    }
    if (b.ai_model !== undefined) {
      if (!isModelName(b.ai_model)) return json({ error: 'Tên model Gemini không hợp lệ (dạng gemini-...)' }, 400);
      await setSetting(env, 'ai_model', b.ai_model);
      await audit(env, admin.email, 'set_ai', null, `Model AI: ${b.ai_model}`);
    }
    if (b.ai_thinking !== undefined) {
      if (!THINKING_LEVELS.includes(b.ai_thinking)) return json({ error: 'Mức suy nghĩ không hợp lệ' }, 400);
      await setSetting(env, 'ai_thinking', b.ai_thinking);
      await audit(env, admin.email, 'set_ai', null, `Mức suy nghĩ AI: ${b.ai_thinking}`);
    }
    if (b.ai_doc_model !== undefined) {
      const v = String(b.ai_doc_model || 'auto');
      if (v !== 'auto' && !isModelName(v)) return json({ error: 'Tên model đọc tài liệu không hợp lệ' }, 400);
      await setSetting(env, 'ai_doc_model', v === 'auto' ? null : v);
      await audit(env, admin.email, 'set_ai', null, `Model đọc tài liệu: ${v === 'auto' ? 'tự chọn mạnh nhất' : v}`);
    }
    if (b.ai_doc_thinking !== undefined) {
      if (!THINKING_LEVELS.includes(b.ai_doc_thinking)) return json({ error: 'Mức suy nghĩ không hợp lệ' }, 400);
      await setSetting(env, 'ai_doc_thinking', b.ai_doc_thinking);
    }
    if (b.ai_enabled !== undefined) {
      await setSetting(env, 'ai_enabled', b.ai_enabled ? null : '0');
      await audit(env, admin.email, 'set_ai', null, b.ai_enabled ? 'Bật Trợ lý AI' : 'Tắt Trợ lý AI');
    }
    return json({ ok: true, min_version: await getSetting(env, 'min_version') });
  }
  if (path === '/api/admin/ai' && method === 'GET') return json(await adminAiOverview(env));
  if (path === '/api/admin/backups' && method === 'GET') return json({ backups: await listBackups(env) });
  if (path === '/api/admin/backups' && method === 'POST') {
    const r = await makeBackup(env, 'thu-cong');
    await audit(env, admin.email, 'backup_manual', null, `${r.users} khách`);
    return json({ ok: true, ...r });
  }
  if (path === '/api/admin/backups/download' && method === 'GET') {
    const key = url.searchParams.get('key') || '';
    if (!key.startsWith('backup:')) return json({ error: 'Không hợp lệ' }, 400);
    const body = await env.BACKUPS?.get(key);
    if (!body) return json({ error: 'Không tìm thấy bản sao lưu' }, 404);
    return new Response(body, { headers: { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="milkyway-ban-quyen_${key.slice(7)}.json"`, 'cache-control': 'no-store' } });
  }

  if (path === '/api/admin/logs') {
    const rows = (await env.DB.prepare('SELECT a.*, u.email AS user_email FROM audit a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.at DESC LIMIT 300').all()).results;
    return json({ logs: rows });
  }
  return json({ error: 'Không tìm thấy' }, 404);
}

async function updateLatest(request, env) {
  const r = await env.ASSETS.fetch(new URL('/dl/latest.json', request.url));
  if (!r.ok) return json({ error: 'Chưa có bản phát hành.' }, 404);
  const m = await r.json();
  const payload = {
    kind: 'mw-update',
    name: m.name, version: m.version, size: m.size, sha256: m.sha256,
    notes: m.notes || '', published_at: m.published_at, url: '/download',
  };
  return json({ manifest: await signLicense(payload, env) }, 200, { 'cache-control': 'no-store' });
}

// =====================================================================
// XÁC MINH 2 BƯỚC CỦA QUẢN TRỊ VIÊN (ứng dụng Google Authenticator / Microsoft Authenticator)
// =====================================================================
async function preSession(request, env) {
  const pre = await verifyToken(getCookie(request, PRE_COOKIE), env.SESSION_SECRET);
  return pre && adminEmails(env).includes(pre.email) ? pre : null;
}
async function twoFaStatus(request, env) {
  const pre = await preSession(request, env);
  if (!pre) return json({ stage: 'login' });
  const rec = await getTotp(env, pre.email);
  return json({ stage: rec?.confirmed ? 'verify' : 'setup', email: pre.email });
}
async function twoFaSetup(request, env) {
  if (request.headers.get('x-mw-admin') !== '1') return json({ error: 'Yêu cầu không hợp lệ' }, 403);
  const pre = await preSession(request, env);
  if (!pre) return json({ error: 'Hết thời gian, hãy đăng nhập Google lại.' }, 401);
  let rec = await getTotp(env, pre.email);
  if (rec?.confirmed) return json({ error: 'Đã cài xác minh 2 bước.' }, 400);
  if (!rec?.secret) { rec = { secret: newTotpSecret(), confirmed: false, created_at: Date.now() }; await saveTotp(env, pre.email, rec); }
  const label = encodeURIComponent(`Milkyway Zalo:${pre.email}`);
  const otpauth = `otpauth://totp/${label}?secret=${rec.secret}&issuer=${encodeURIComponent('Milkyway Zalo')}&algorithm=SHA1&digits=6&period=30`;
  return json({ secret: rec.secret, otpauth, email: pre.email });
}
async function twoFaVerify(request, env, url) {
  if (request.headers.get('x-mw-admin') !== '1') return json({ error: 'Yêu cầu không hợp lệ' }, 403);
  const pre = await preSession(request, env);
  if (!pre) return json({ error: 'Hết thời gian, hãy đăng nhập Google lại.' }, 401);
  if (await limited(env.RL_AUTH, '2fa:' + pre.email)) return tooMany();
  const b = await readJson(request);
  const rec = await getTotp(env, pre.email);
  if (!rec?.secret) return json({ error: 'Chưa cài xác minh 2 bước.' }, 400);
  let ok = false, recovery = null, usedRecovery = false;
  if (b.recovery && rec.confirmed) {
    ok = !!rec.recovery_hash && rec.recovery_hash === await hashRecovery(b.recovery);
    usedRecovery = ok;
  } else {
    const step = await totpMatch(rec.secret, b.code);
    ok = step >= 0 && step > (rec.last_step || 0);
    if (ok) rec.last_step = step;
  }
  if (!ok) {
    await audit(env, pre.email, 'admin_2fa_failed', null, clientIp(request));
    return json({ error: b.recovery ? 'Mã khôi phục không đúng.' : 'Mã không đúng hoặc đã hết hạn. Hãy nhập mã mới trên điện thoại.' }, 400);
  }
  if (!rec.confirmed || usedRecovery) {
    // Lần đầu cài (hoặc vừa dùng mã khôi phục): cấp mã khôi phục mới, chỉ hiện 1 lần
    recovery = newRecoveryCode();
    rec.recovery_hash = await hashRecovery(recovery);
    rec.confirmed = true;
    rec.confirmed_at = rec.confirmed_at || Date.now();
  }
  await saveTotp(env, pre.email, rec);
  await audit(env, pre.email, usedRecovery ? 'admin_login_recovery' : 'admin_login', null, clientIp(request));
  const cookie = await signToken({ email: pre.email, name: pre.name, avatar: pre.avatar, mfa: 1, exp: Date.now() + ADMIN_HOURS * 3600 * 1000 }, env.SESSION_SECRET);
  const h = new Headers({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  h.append('set-cookie', setCookie(ADMIN_COOKIE, cookie, ADMIN_HOURS * 3600, isSecure(url)));
  h.append('set-cookie', setCookie(PRE_COOKIE, '', 0, isSecure(url)));
  return new Response(JSON.stringify({ ok: true, recovery }), { status: 200, headers: h });
}

/** Sao lưu tự động mỗi tuần (gọi từ lịch chạy của Cloudflare) */
export async function scheduledBackup(env) {
  const r = await makeBackup(env, 'tu-dong');
  await audit(env, 'he-thong', 'backup_auto', null, `${r.users} khách`);
}
