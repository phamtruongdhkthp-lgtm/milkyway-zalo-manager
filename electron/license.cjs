// ===================== BẢN QUYỀN (đăng nhập Google qua máy chủ zalo.phamtruong.pro.vn) =====================
// - Đăng nhập: app xin mã đăng nhập -> mở trình duyệt -> khách đăng nhập Google & bấm xác nhận -> app hỏi máy chủ tới khi xong.
//   Không mở cổng mạng trên máy (không bị Windows Firewall hỏi).
// - Giấy phép do máy chủ ký bằng khoá riêng Ed25519; app chỉ có khoá công khai -> không tự sửa giấy phép được.
// - Mất mạng vẫn dùng được tới offline_until (tối đa 3 ngày) bằng giấy phép đã lưu.
const { app, safeStorage, shell } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

// Bản đã đóng gói luôn dùng máy chủ & khoá công khai cố định (không cho đổi qua biến môi trường để giả giấy phép)
const DEV_OVERRIDE = !app.isPackaged;
const SERVER = (DEV_OVERRIDE && process.env.MW_LICENSE_SERVER) || 'https://zalo.phamtruong.pro.vn';
const PUBLIC_KEY_PEM = (DEV_OVERRIDE && process.env.MW_LICENSE_PUBKEY) || `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEADKd/H+XvzSGnUjI06y8lKdiYkYFUxwcIVEkFZZ4yxag=
-----END PUBLIC KEY-----`;
const SUPPORT_EMAIL = 'phamtruongdhkthp@gmail.com';
const REFRESH_MS = 6 * 60 * 60 * 1000;
const DAY = 86400000;

// Trạng thái cho phép dùng app (mở được màn hình chính)
const USABLE = new Set(['active', 'expired_grace']);
// Trạng thái cho phép gửi tin / kết bạn / quét nhóm
const CAN_SEND = new Set(['active']);

let storageRoot = '';
let state = { status: 'signed_out', info: null, offline: false, message: '', checkedAt: 0 };
let store = null;           // { token, license }
let loginFlow = null;       // { lid, secret, code, url, startedAt, cancelled }
let refreshTimer = null;
const listeners = new Set();

function storeFile() { return path.join(storageRoot, 'secrets', 'license.json'); }

function loadStore() {
  if (store) return store;
  try {
    const raw = JSON.parse(fs.readFileSync(storeFile(), 'utf8'));
    if (raw.enc && safeStorage.isEncryptionAvailable()) store = JSON.parse(safeStorage.decryptString(Buffer.from(raw.enc, 'base64')));
    else store = raw.plain || {};
  } catch { store = {}; }
  return store;
}
function saveStore() {
  try {
    fs.mkdirSync(path.dirname(storeFile()), { recursive: true });
    const json = JSON.stringify(store || {});
    const out = safeStorage.isEncryptionAvailable()
      ? { enc: safeStorage.encryptString(json).toString('base64') }
      : { plain: store || {} };
    fs.writeFileSync(storeFile(), JSON.stringify(out));
  } catch (e) { console.warn('[BanQuyen] lỗi lưu:', e.message); }
}

// Mã máy: gắn với máy tính (MachineGuid của Windows), băm lại để không lộ mã gốc
let deviceIdCache = '';
function deviceId() {
  if (deviceIdCache) return deviceIdCache;
  let base = '';
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      base = (out.match(/MachineGuid\s+REG_SZ\s+([\w-]+)/i) || [])[1] || '';
    }
  } catch {}
  if (!base) {
    // Dự phòng: mã ngẫu nhiên lưu lại trong máy
    const f = path.join(storageRoot, 'data', 'device_id.txt');
    try { base = fs.readFileSync(f, 'utf8').trim(); } catch {}
    if (!base) { base = crypto.randomUUID(); try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, base); } catch {} }
  }
  deviceIdCache = crypto.createHash('sha256').update('milkyway-zalo:' + base).digest('hex').slice(0, 40);
  return deviceIdCache;
}
const deviceName = () => String(os.hostname() || 'Máy tính').slice(0, 60);

/** Kiểm chữ ký số của máy chủ (giấy phép, thông tin bản cập nhật). Sai chữ ký -> null */
function verifySigned(signed) {
  try {
    const [body, sig] = String(signed || '').split('.');
    if (!body || !sig) return null;
    const ok = crypto.verify(null, Buffer.from(body), crypto.createPublicKey(PUBLIC_KEY_PEM), Buffer.from(sig, 'base64url'));
    if (!ok) return null;
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch { return null; }
}
function verifyLicense(lic) {
  const info = verifySigned(lic);
  if (!info || info.kind || info.device_id !== deviceId()) return null;
  return info;
}

// Trạng thái hiệu lực tính lại theo giờ máy (khi mất mạng, hạn dùng vẫn trôi)
function localEffective(info, now = Date.now()) {
  if (!info) return 'signed_out';
  if (!['active', 'expired_grace', 'expired'].includes(info.status)) return info.status;
  if (!info.expires_at || now < info.expires_at) return 'active';
  if (info.lock_at && now < info.lock_at) return 'expired_grace';
  return 'expired';
}

function emit() {
  const s = getState();
  for (const l of listeners) { try { l(s); } catch {} }
}
function setState(patch) {
  state = { ...state, ...patch };
  emit();
}

function getState() {
  return {
    ...state,
    usable: USABLE.has(state.status),
    canSend: CAN_SEND.has(state.status),
    maxZalo: state.info?.admin ? 99999 : (state.info?.max_zalo || 0),
    login: loginFlow && !loginFlow.cancelled ? { code: loginFlow.code, url: loginFlow.url, startedAt: loginFlow.startedAt } : null,
    server: SERVER,
    supportEmail: SUPPORT_EMAIL,
    deviceName: deviceName(),
  };
}

async function api(pathname, body, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(SERVER + pathname, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body || {}),
      signal: ctrl.signal,
    });
    const data = await res.json().catch(() => ({}));
    return { httpStatus: res.status, data };
  } finally { clearTimeout(t); }
}

// Chống chỉnh lùi giờ máy để kéo dài hạn dùng khi không có mạng:
// nhớ mốc giờ lớn nhất từng thấy; giờ máy lùi quá 30 phút so với mốc đó -> không tin giấy phép đã lưu
const CLOCK_SLACK = 30 * 60 * 1000;
let lastSeenSaved = 0;
function noteClock() {
  const s = loadStore();
  const now = Date.now();
  if (!s.seen_max || now > s.seen_max) {
    s.seen_max = now;
    if (now - lastSeenSaved > 10 * 60 * 1000) { lastSeenSaved = now; saveStore(); }
  }
}
function clockRolledBack(info) {
  const s = loadStore();
  const now = Date.now();
  const floor = Math.max(s.seen_max || 0, info?.issued_at || info?.iat || 0);
  return floor && now + CLOCK_SLACK < floor;
}
const CLOCK_MSG = 'Giờ trên máy tính đang bị chỉnh lùi. Hãy chỉnh lại đúng ngày giờ và kết nối mạng để tiếp tục dùng.';

/** Dùng giấy phép đã lưu (khi chưa hỏi được máy chủ / mất mạng) */
function applyCached(offline) {
  const s = loadStore();
  const info = verifyLicense(s.license);
  if (!s.token || !info) { setState({ status: 'signed_out', info: null, offline: false }); return; }
  const now = Date.now();
  if (clockRolledBack(info)) {
    setState({ status: 'offline_expired', info, offline: true, message: CLOCK_MSG });
    return;
  }
  noteClock();
  if (offline && info.offline_until && now > info.offline_until) {
    setState({ status: 'offline_expired', info, offline: true, message: 'Đã quá 3 ngày không kết nối được máy chủ bản quyền. Hãy kết nối mạng để tiếp tục.' });
    return;
  }
  setState({ status: localEffective(info, now), info, offline: !!offline });
}

async function refresh() {
  const s = loadStore();
  if (!s.token) { setState({ status: 'signed_out', info: null, offline: false }); return getState(); }
  try {
    const r = await api('/api/desktop/license', { token: s.token, device_id: deviceId(), device_name: deviceName(), app_version: app.getVersion() });
    if (r.httpStatus === 401) {
      store = {}; saveStore();
      setState({ status: 'signed_out', info: null, offline: false, message: r.data?.error || 'Phiên đăng nhập đã hết, hãy đăng nhập lại.' });
      return getState();
    }
    const info = verifyLicense(r.data?.license);
    if (!info) throw new Error('Giấy phép trả về không hợp lệ');
    store = { ...s, license: r.data.license, seen_max: Math.max(s.seen_max || 0, Date.now()) };
    saveStore();
    setState({ status: info.status, info, offline: false, message: '', devices: r.data.devices || null, checkedAt: Date.now() });
  } catch (e) {
    console.warn('[BanQuyen] không hỏi được máy chủ:', e?.message || e);
    applyCached(true);
  }
  return getState();
}

async function startLogin() {
  if (loginFlow && !loginFlow.cancelled && Date.now() - loginFlow.startedAt < 14 * 60 * 1000) {
    shell.openExternal(loginFlow.url);
    return getState();
  }
  let r;
  try {
    r = await api('/api/desktop/login/start', { device_id: deviceId(), device_name: deviceName(), app_version: app.getVersion() });
  } catch (e) {
    setState({ message: 'Không kết nối được máy chủ bản quyền. Kiểm tra mạng rồi thử lại.' });
    return getState();
  }
  if (!r.data?.lid) { setState({ message: r.data?.error || 'Máy chủ bản quyền đang bận, thử lại sau.' }); return getState(); }
  const flow = { ...r.data, startedAt: Date.now(), cancelled: false };
  loginFlow = flow;
  setState({ message: '' });
  shell.openExternal(flow.url);
  pollLogin(flow);
  return getState();
}

async function pollLogin(flow) {
  while (!flow.cancelled && loginFlow === flow && Date.now() - flow.startedAt < 15 * 60 * 1000) {
    await new Promise(res => setTimeout(res, 2500));
    if (flow.cancelled || loginFlow !== flow) return;
    try {
      const r = await api('/api/desktop/login/poll', { lid: flow.lid, secret: flow.secret }, 10000);
      if (r.data?.status === 'done' && r.data.token) {
        loginFlow = null;
        store = { token: r.data.token, seen_max: Math.max(loadStore().seen_max || 0, Date.now()) };
        saveStore();
        await refresh();
        return;
      }
      if (r.data?.status === 'expired' || r.data?.status === 'invalid') break;
    } catch {}
  }
  if (loginFlow === flow) {
    loginFlow = null;
    setState({ message: flow.cancelled ? '' : 'Hết thời gian chờ đăng nhập. Bấm "Đăng nhập bằng Google" để thử lại.' });
  }
}

function cancelLogin() {
  if (loginFlow) loginFlow.cancelled = true;
  loginFlow = null;
  emit();
  return getState();
}

async function logout() {
  const s = loadStore();
  if (s.token) { try { await api('/api/desktop/logout', { token: s.token }, 8000); } catch {} }
  store = { seen_max: s.seen_max || 0 }; saveStore();
  setState({ status: 'signed_out', info: null, offline: false, message: '' });
  return getState();
}

/** Lỗi trả cho các lệnh gửi tin / kết bạn / quét nhóm khi bản quyền không cho phép (null = được phép) */
function sendBlockedError() {
  if (CAN_SEND.has(state.status)) return null;
  if (state.status === 'expired_grace') return 'Bản quyền đã hết hạn: chức năng gửi tin, kết bạn và quét nhóm đã khoá. Hãy gia hạn để dùng tiếp.';
  if (state.status === 'pending') return 'Tài khoản bản quyền đang chờ quản trị viên kích hoạt.';
  if (state.status === 'update_required') return 'Cần cập nhật app lên bản mới để tiếp tục dùng (bấm Update).';
  return 'Bản quyền không còn hiệu lực. Hãy đăng nhập / gia hạn bản quyền.';
}

function init(root, onChange) {
  storageRoot = root;
  if (onChange) listeners.add(onChange);
  applyCached(false);
  refresh();
  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = setInterval(refresh, REFRESH_MS);
  // Qua mốc hạn dùng / mốc khoá hẳn trong lúc đang mở app -> cập nhật ngay, không chờ 6 tiếng
  setInterval(() => {
    if (!state.info || !['active', 'expired_grace'].includes(state.status)) return;
    if (state.offline && clockRolledBack(state.info)) { setState({ status: 'offline_expired', offline: true, message: CLOCK_MSG }); return; }
    noteClock();
    const eff = localEffective(state.info);
    if (eff !== state.status) setState({ status: eff });
  }, 60 * 1000);
}

/** Gọi API Trợ lý AI trên máy chủ bằng phiên đăng nhập của máy này (app không giữ khoá AI) */
async function aiApi(pathname, body, timeoutMs = 90000) {
  const s = loadStore();
  if (!s.token) return { httpStatus: 401, data: { error: 'Chưa đăng nhập bản quyền.' } };
  try {
    return await api(pathname, { ...(body || {}), token: s.token, device_id: deviceId() }, timeoutMs);
  } catch (e) {
    return { httpStatus: 0, data: { error: e?.name === 'AbortError' ? 'Máy chủ AI phản hồi quá lâu, thử lại sau.' : 'Không kết nối được máy chủ, kiểm tra mạng.' } };
  }
}

module.exports = { verifySigned, SERVER, aiApi, init, getState, refresh, startLogin, cancelLogin, logout, sendBlockedError, onChange: l => listeners.add(l) };
