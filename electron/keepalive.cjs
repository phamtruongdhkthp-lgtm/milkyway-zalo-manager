// =====================================================================
// GIỮ PHIÊN ZALO: theo dõi "sức khoẻ" phiên đăng nhập của từng tài khoản + ghé thăm hằng ngày
// - Mỗi ngày 1 lần, giờ ngẫu nhiên trong khung giờ cài đặt, mở ngầm Zalo Web của từng tài khoản ~1 phút
//   (lần lượt, cách nhau vài phút) để Zalo thấy tài khoản có hoạt động thật, rồi lưu cookie mới.
// - Phát hiện phiên bị Zalo đá: đánh dấu "Cần đăng nhập lại", báo Windows, ngừng thử đăng nhập lại liên tục.
// Phần mở cửa sổ / đăng nhập thử nằm ở main.cjs (truyền vào qua deps).
// =====================================================================
const fs = require('fs');
const path = require('path');

const TICK_MS = 5 * 60 * 1000;        // 5 phút xem có tài khoản nào tới giờ ghé thăm
const GAP_MS = [3 * 60000, 6 * 60000]; // nghỉ 3–6 phút giữa 2 tài khoản
const DEAD_RETRY_MS = 10 * 60000;      // phiên đã chết: không thử đăng nhập lại quá 10 phút/lần (trừ khi phiên đổi)

const DEFAULTS = { enabled: true, fromHour: 8, toHour: 21 };

let D = null;           // deps
let FILE = '';
let data = { settings: { ...DEFAULTS }, accounts: {} };
let running = false;
let nextAllowedAt = 0;
let timer = null;

const dayKey = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
const atHour = (h, t = Date.now()) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime() + h * 3600000; };
const rand = (a, b) => a + Math.floor(Math.random() * (b - a));

function load() {
  try {
    const o = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    data = { settings: normSettings(o.settings), accounts: o.accounts || {} };
  } catch { data = { settings: { ...DEFAULTS }, accounts: {} }; }
}
function save() {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, FILE);
  } catch (e) { console.warn('[Giữ phiên] Không lưu được trạng thái:', e?.message || e); }
}
function normSettings(s) {
  s = { ...DEFAULTS, ...(s || {}) };
  s.enabled = s.enabled !== false;
  s.fromHour = Math.min(23, Math.max(0, Math.round(Number(s.fromHour) || 0)));
  s.toHour = Math.min(24, Math.max(s.fromHour + 1, Math.round(Number(s.toHour) || 24)));
  return s;
}
function acc(uid) {
  uid = String(uid);
  return data.accounts[uid] || (data.accounts[uid] = { status: 'unknown' });
}
function emit(uid) {
  try { D.broadcast('zalo:session-health', { uid: String(uid), ...publicOf(uid) }); } catch {}
}
function publicOf(uid) {
  const a = acc(uid);
  return { status: a.status, reason: a.reason || '', lastOkAt: a.lastOkAt || 0, lastCheckAt: a.lastCheckAt || 0, lastVisitAt: a.lastVisitAt || 0, deadAt: a.deadAt || 0, planAt: a.plan?.day === dayKey() && a.lastVisitDay !== dayKey() && data.settings.enabled ? a.plan.at : 0 };
}

// ---------------------------------------------------------------- trạng thái phiên
function markOk(uid, how = '') {
  const a = acc(uid);
  const wasDead = a.status === 'dead';
  a.status = 'ok'; a.reason = how; a.lastOkAt = Date.now(); a.lastCheckAt = Date.now();
  a.deadAt = 0; a.deadSek = ''; a.notified = false;
  save(); emit(uid);
  if (wasDead) console.log(`[Giữ phiên] UID ${uid} đã đăng nhập lại được`);
}
function markDead(uid, reason) {
  const a = acc(uid);
  const first = a.status !== 'dead';
  a.status = 'dead'; a.reason = reason || 'Zalo không chấp nhận phiên đăng nhập';
  a.lastCheckAt = Date.now();
  if (first) a.deadAt = Date.now();
  a.deadSek = D.currentSek(uid) || a.deadSek || '';
  save(); emit(uid);
  if (first) console.warn(`[Giữ phiên] ⛔ UID ${uid} cần đăng nhập lại: ${a.reason}`);
  if (!a.notified) {
    a.notified = true; save();
    try { D.notify(uid, a.reason); } catch {}
  }
}
function isDead(uid) {
  const a = data.accounts[String(uid)];
  if (!a || a.status !== 'dead') return false;
  // File phiên đã đổi (anh vừa quét QR lại) -> coi như chưa biết, cho thử lại
  const sek = D.currentSek(uid);
  if (sek && a.deadSek && sek !== a.deadSek) { a.status = 'unknown'; a.reason = 'Phiên mới, đang kiểm tra'; save(); emit(uid); return false; }
  return true;
}
// Có nên chặn đăng nhập zca-js lúc này không (phiên đã chết, chưa đổi, vừa thử chưa lâu)
function shouldSkipLogin(uid) {
  if (!isDead(uid)) return false;
  const a = acc(uid);
  if (Date.now() - (a.lastTryAt || 0) < DEAD_RETRY_MS) return true;
  a.lastTryAt = Date.now(); save();
  return false;
}
// Lỗi đăng nhập zca-js: chỉ lỗi Zalo từ chối phiên mới là "chết"; lỗi mạng thì bỏ qua
function isAuthError(err) {
  const m = String(err?.message || err || '');
  if (/fetch failed|ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN|socket|network|timeout|aborted/i.test(m)) return false;
  return /Đăng nhập thất bại|Khởi tạo ngữ cảnh thất bại|Failed to fetch server info/i.test(m);
}
function onLoginError(uid, err) {
  if (isAuthError(err)) markDead(uid, 'Zalo từ chối phiên đăng nhập (đã hết hạn hoặc bị đăng xuất)');
}

// ---------------------------------------------------------------- ghé thăm hằng ngày
function planFor(uid, s, now) {
  const a = acc(uid);
  const today = dayKey(now);
  if (a.plan?.day === today) return a.plan.at;
  const start = Math.max(now, atHour(s.fromHour, now));
  const end = atHour(s.toHour, now) - 10 * 60000;
  a.plan = { day: today, at: end > start ? rand(start, end) : 0 }; // 0 = hôm nay hết khung giờ, để mai
  save();
  return a.plan.at;
}

async function visitOne(account, why) {
  const uid = String(account.uid);
  const a = acc(uid);
  a.lastVisitAt = Date.now(); a.lastVisitDay = dayKey(); save();
  let r;
  try { r = await D.runVisit(account); }
  catch (e) { r = { ok: false, error: e?.message || String(e) }; }
  if (r?.dead) markDead(uid, r.reason || 'Zalo Web yêu cầu quét mã QR');
  else if (r?.ok) markOk(uid, why === 'manual' ? 'Kiểm tra thủ công' : 'Ghé thăm hằng ngày');
  else { a.lastCheckAt = Date.now(); a.reason = `Chưa kiểm tra được: ${r?.error || 'lỗi không rõ'}`; save(); emit(uid); }
  console.log(`[Giữ phiên] UID ${uid}: ${r?.dead ? 'CẦN ĐĂNG NHẬP LẠI' : r?.ok ? 'còn sống' : 'lỗi ' + (r?.error || '')} (${why})`);
  return publicOf(uid);
}

async function tick() {
  const s = data.settings;
  if (!s.enabled || running) return;
  const now = Date.now();
  if (now < nextAllowedAt) return;
  if (now < atHour(s.fromHour, now) || now >= atHour(s.toHour, now)) return;
  let list = [];
  try { list = D.listAccounts(); } catch {}
  const today = dayKey(now);
  const due = list.find(x => {
    const a = acc(x.uid);
    if (a.lastVisitDay === today) return false;
    if (isDead(x.uid)) return false;          // đã chết: chờ anh quét QR lại
    const at = planFor(x.uid, s, now);
    return at && now >= at;
  });
  if (!due) return;
  running = true;
  try { await visitOne(due, 'daily'); }
  finally { running = false; nextAllowedAt = Date.now() + rand(GAP_MS[0], GAP_MS[1]); }
}

async function runNow(uid) {
  if (running) return { ok: false, error: 'Đang ghé thăm tài khoản khác, thử lại sau 1–2 phút' };
  const account = D.listAccounts().find(x => String(x.uid) === String(uid));
  if (!account) return { ok: false, error: 'Không tìm thấy phiên đăng nhập của tài khoản này' };
  running = true;
  try { return { ok: true, health: await visitOne(account, 'manual') }; }
  finally { running = false; }
}

function init(storageRoot, deps) {
  D = deps;
  FILE = path.join(storageRoot, 'data', 'session_health.json');
  load();
  clearInterval(timer);
  timer = setInterval(() => tick().catch(e => console.warn('[Giữ phiên] Lỗi:', e?.message || e)), TICK_MS);
  setTimeout(() => tick().catch(() => {}), 90 * 1000); // mở app xong 1,5 phút mới bắt đầu
}
function getSettings() { return { ...data.settings }; }
function saveSettings(patch) { data.settings = normSettings({ ...data.settings, ...(patch || {}) }); for (const a of Object.values(data.accounts)) delete a.plan; save(); return getSettings(); }
function all() {
  const out = {};
  for (const uid of Object.keys(data.accounts)) { isDead(uid); out[uid] = publicOf(uid); }
  return out;
}

module.exports = { init, getSettings, saveSettings, all, runNow, markOk, markDead, isDead, shouldSkipLogin, onLoginError, isAuthError, tick, _internal: { data: () => data, planFor, dayKey, resetGap: () => { nextAllowedAt = 0; } } };
