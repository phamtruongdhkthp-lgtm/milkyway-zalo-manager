// Trợ lý AI - Giai đoạn 2: tự nghe tin nhắn Zalo 1-1 và tự trả lời khách.
// Luật (chủ shop đã duyệt):
// - Chỉ hội thoại 1-1; bỏ nhóm, sticker, cuộc gọi, tin hệ thống. Chỉ trả lời công việc (tán gẫu -> im lặng).
// - Gom tin 10 giây sau tin cuối; tin cũ hơn 30 phút -> không trả lời, đưa vào "Cần anh xem".
// - Chủ shop tự nhắn khách (kể cả từ điện thoại) -> AI nghỉ với khách đó 2 giờ.
// - Ảnh / ghi âm khách gửi: AI xem & nghe rồi trả lời (tắt được). Ảnh chuyển khoản: AI đọc bill, chuyển người xác nhận.
// - Video/file/vị trí, đòi gặp người thật, khiếu nại... -> gửi tin giữ chân, báo màn hình,
//   thêm vào "Cần anh xử lý"; AI vẫn tiếp tục trả lời khách đó (chỉ nghỉ khi chủ shop tự nhắn).
// - Nhắn giống người thật: đã xem -> đọc -> gõ theo độ dài tin; 1–3 tin ngắn; thả tim/like; học giọng chủ; ban đêm chậm hơn.
// - Không gửi lại ảnh đã gửi cho khách (nhắc khách ảnh đã gửi).
// Dữ liệu: <gốc>/data/ai_auto/ (mã hoá bằng vault).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let DIR = '';
let D = null; // phụ thuộc truyền từ main

const GATHER_MS = 10 * 1000;
const OLD_MS = 30 * 60 * 1000;
const CATCHUP_GAP_MS = 35000;   // trả lời bù: mỗi khách cách nhau ~35–50 giây (không gửi dồn)
const catchMs = uid => { const h = Number(D.ai?.getAuto?.(uid)?.catchup_hours); return (h > 0 ? h : OLD_MS / 3600000) * 3600000; };
const hoursLabel = ms => (ms < 3600000 ? `${Math.round(ms / 60000)} phút` : `${Math.round(ms / 3600000)} tiếng`);
const OWNER_PAUSE_MS = 2 * 60 * 60 * 1000;
const HISTORY_KEEP = 200;        // tin lưu cho mỗi khách
const HISTORY_SEND = 60;         // tin gần nhất gửi AI đọc mỗi lần trả lời
const PROFILE_IDLE_MS = 10 * 60 * 1000; // ngừng trò chuyện 10 phút -> cập nhật hồ sơ khách
const profileTimers = new Map();
const profileBusy = new Set();
const LOG_KEEP = 2000;
const HANDOFF_KEEP = 500;

const threads = new Map();   // `${uid}|${threadId}` -> trạng thái hội thoại
const timers = new Map();    // key -> setTimeout gom tin
const busy = new Set();      // key đang soạn/gửi
const catchQueue = new Set(); // key đang xếp hàng trả lời bù
const aiSentIds = new Set(); // msgId tin do AI gửi (để không nhầm là chủ shop nhắn)
const seenIds = new Set();   // chống xử lý trùng 1 tin
const lastRaw = new Map();   // key -> tin cuối của khách (để đánh dấu đã xem / thả cảm xúc)
const styleCache = new Map(); // uid -> { at, list } tin chủ tự nhắn (mẫu giọng nhắn)
let logs = [];
let handoffs = [];
let deposits = []; // bill cọc đã chuyển cho người xác nhận
let dirty = new Set();
let saveTimer = null;
const errNotifyAt = new Map();

const rand = (a, b) => a + Math.random() * (b - a);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const keyOf = (uid, t) => `${uid}|${t}`;
const newId = () => crypto.randomBytes(6).toString('hex');

// ---------------------------------------------------------------------
// Thẻ phân loại Zalo: AI xác định là khách (hỏi giá/hỏi phòng/đặt...) -> gắn thẻ "Khách hàng";
// người xác nhận báo đã nhận cọc -> chuyển sang thẻ "Đã cọc" (nếu anh/chị chọn)
// ---------------------------------------------------------------------
const zlabels = require('./zlabels.cjs');
const CUSTOMER_INTENTS = new Set(['hoi_gia', 'hoi_san_pham', 'hoi_giao_hang', 'dat_hang', 'khieu_nai']);
const LABEL_RETRY_MS = 30 * 60 * 1000;
const isCustomerSignal = (res = {}) => CUSTOMER_INTENTS.has(res.intent) || ['tu_van', 'cho_coc', 'da_coc'].includes(res.booking?.stage);
async function tagThread(uid, api, threadId, t, kind) {
  try {
    if (!api?.getLabels || !api?.updateLabels) return;
    const auto = D.ai.getAuto(uid);
    const target = kind === 'booked' ? auto.label_booked : auto.label_customer;
    if (!target) return;
    const cur = t.zlabel || {};
    if (cur.kind === 'manual' && Date.now() - (cur.at || 0) < 7 * 86400000) return; // khách đã có thẻ anh/chị tự gắn
    if (cur.text === target && cur.ok) return;
    if (kind === 'customer' && cur.ok && cur.kind === 'booked') return;           // đã cọc rồi thì giữ thẻ đã cọc
    if (!cur.ok && cur.text === target && Date.now() - (cur.at || 0) < LABEL_RETRY_MS) return; // vừa lỗi, chờ thử lại
    const r = await zlabels.assign(uid, api, [threadId], target, [auto.label_customer, auto.label_booked]);
    if (r.ok && r.manual.length) {
      t.zlabel = { kind: 'manual', text: r.manual[0].label, at: Date.now(), ok: false };
      addLog({ uid, threadId, name: t.name, action: 'label_skip', note: `Khách đang ở thẻ "${r.manual[0].label}" (anh/chị tự gắn) nên không chuyển sang "${target}"` });
    } else if (r.ok) {
      t.zlabel = { kind, text: target, at: Date.now(), ok: true };
      if (r.added.length) addLog({ uid, threadId, name: t.name, action: 'labeled', note: `Đã gắn thẻ Zalo "${target}"` });
    } else {
      t.zlabel = { kind, text: target, at: Date.now(), ok: false };
      addLog({ uid, threadId, name: t.name, action: 'label_error', note: `Chưa gắn được thẻ "${target}": ${r.error}` });
    }
    markDirty('t:' + uid);
  } catch (e) {
    t.zlabel = { kind, text: '', at: Date.now(), ok: false };
    addLog({ uid, threadId, name: t.name, action: 'label_error', note: `Chưa gắn được thẻ Zalo: ${e?.message || e}` });
  }
}

// ---------------------------------------------------------------------
// (1) Chống trùng phòng: khách đang chờ cọc / đã gửi bill = đang GIỮ CHỖ -> khách khác thấy căn đó đã có khách;
//     ngay trước khi gửi số tài khoản: đọc lại lịch mới nhất, căn vừa có người đặt -> AI xin lỗi + mời căn khác
// ---------------------------------------------------------------------
const HOLD_WAIT_MS = 2 * 3600000;   // khách đã nhận số tài khoản: giữ chỗ 2 tiếng chờ chuyển khoản
const HOLD_BILL_MS = 24 * 3600000;  // đã gửi bill, chờ người xác nhận
function currentHolds() {
  const out = [];
  if (!D?.booking?.holdKeyFor) return out;
  const now = Date.now();
  const push = (uid, threadId, b) => {
    try { const hk = D.booking.holdKeyFor(uid, b); if (hk) out.push({ uid: String(uid), master: hk.master, key: hk.key, thread: keyOf(uid, threadId), days: hk.days }); } catch {}
  };
  for (const [k, t] of threads) {
    const b = t?.booking;
    if (!b?.stage) continue;
    const age = now - (b.at || 0);
    const uid = k.slice(0, k.indexOf('|'));
    if ((b.stage === 'cho_coc' && age < HOLD_WAIT_MS) || (b.stage === 'da_gui_bill' && age < HOLD_BILL_MS) || (b.stage === 'da_coc' && age < HOLD_BILL_MS && !D.booking.usesMaster?.(uid))) push(uid, t.threadId, b);
  }
  for (const d of deposits) if (d.status === 'waiting' && now - d.at < 3 * 86400000) push(d.uid, d.threadId, d.booking || {});
  return out;
}
const sameUnit = (a, b) => !a?.unit_code || !b?.unit_code || String(a.unit_code).toLowerCase() === String(b.unit_code).toLowerCase();
/** AI sắp gửi số tài khoản -> kiểm tra lại lịch. Trả null (ổn) hoặc { note, prompt } */
async function guardDouble(uid, t, k, res) {
  const b = res?.booking;
  if (!b || b.stage !== 'cho_coc' || res.handoff || !D.booking?.checkFree) return null;
  const cur = t.booking && Date.now() - (t.booking.at || 0) < 3 * 86400000 ? t.booking : {};
  const m = { ...cur };
  for (const [kk, v] of Object.entries(b)) if (v !== '' && v !== 0 && v != null) m[kk] = v;
  if (!m.unit_code || !m.checkin) return null;
  const sig = [m.unit_code, m.checkin, m.nights || '', m.checkout || ''].join('|').toLowerCase();
  if (t.dblCheck?.sig === sig && Date.now() - t.dblCheck.at < HOLD_WAIT_MS) return null; // đã kiểm tra đơn này
  let chk = null;
  try { chk = await D.booking.checkFree(uid, m, k); } catch { chk = null; }
  if (!chk) return null;
  if (!chk.booked.length && !chk.held.length) { t.dblCheck = { sig, at: Date.now() }; markDirty('t:' + uid); return null; }
  const note = chk.booked.length
    ? `căn ${m.unit_code} đã có khách đêm ${chk.booked.join(', ')} (lịch vừa đọc lại)`
    : `căn ${m.unit_code} đang có khách khác giữ chỗ chờ chuyển cọc đêm ${chk.held.join(', ')}`;
  const hm = new Date(Date.now() + 7 * 3600000).toISOString().slice(11, 16);
  return {
    note,
    prompt: `LƯU Ý HỆ THỐNG (vừa kiểm tra lại lịch lúc ${hm}): ${note}. Căn này KHÔNG nhận được cho các đêm đó. TUYỆT ĐỐI KHÔNG gửi thông tin chuyển khoản và không chốt căn này. Xin lỗi khách thật ngắn gọn (vd "Dạ em vừa kiểm tra lại thì căn này vừa có khách đặt mất rồi ạ"), rồi gợi ý căn khác CÒN TRỐNG đúng các đêm khách cần theo LỊCH PHÒNG (nếu có); không còn căn nào thì nói rõ và hỏi khách có đổi ngày được không. Mục booking: stage = "tu_van".`,
  };
}

// ---------------------------------------------------------------------
// (2) Người xác nhận trả lời "hủy" vào tin xác nhận cọc / tin bill -> hủy đơn, sheet chuẩn ghi Hủy + xóa ô Z
// ---------------------------------------------------------------------
const CANCEL = /(^|[\s,.!])(huy|huy coc|huy phong|huy don|khach huy|cancel)([\s,.!]|$)/;
async function cancelDeposit(uid, api, target, confId, text) {
  const ct = getThread(uid, target.threadId);
  const wasConfirmed = target.status === 'confirmed';
  target.status = 'cancelled'; target.cancelAt = Date.now(); target.cancelBy = String(confId);
  if (ct.booking && (!target.booking?.checkin || ct.booking.checkin === target.booking.checkin)) ct.booking = { ...ct.booking, stage: 'huy', at: Date.now() };
  for (const h of handoffs) if (h.status === 'open' && h.uid === uid && h.threadId === target.threadId && h.kind === 'deposit') { h.status = 'done'; h.doneAt = Date.now(); h.doneBy = 'deposit_cancelled'; }
  markDirty('deposits'); markDirty('handoffs'); markDirty('t:' + uid);
  let sheetNote = '';
  if (wasConfirmed) {
    try {
      const sr = await D.booking.cancelBooked?.(uid, target);
      if (sr?.ok) sheetNote = `\n🟩 Đã ghi "Hủy" trên sheet chuẩn, xóa ${sr.cleared} ô Z đỏ của căn ${sr.code}. Nếu sheet gốc của tòa đã tô thì nhớ xóa tô ở đó nữa.`;
      else if (sr) sheetNote = `\n⚠️ Chưa sửa được sheet chuẩn (${sr.error}). Bạn vào trang "Đặt qua Zalo" đổi Trạng thái thành "Hủy" giúp mình.`;
    } catch (e) { sheetNote = `\n⚠️ Chưa sửa được sheet chuẩn (${e?.message || e}).`; }
    if (D.ai.getAuto(uid).label_booked && ct.zlabel?.kind === 'booked') { ct.zlabel = null; await tagThread(uid, api, target.threadId, ct, 'customer'); }
  }
  addLog({ uid, threadId: target.threadId, name: ct.name, action: 'deposit_cancelled', note: `Người xác nhận hủy đơn ("${String(text).slice(0, 80)}")${wasConfirmed ? '' : ' — bill chưa xác nhận'}` + sheetNote.replace(/\s+/g, ' ') });
  const r = await api.sendMessage({ msg: `Đã hủy đơn của khách ${target.name || ''} ❎${wasConfirmed ? '' : ' (bill chưa xác nhận nên chưa ghi sheet)'}. Tool KHÔNG nhắn gì cho khách, bạn tự báo khách nhé.${sheetNote}` }, String(confId), 0).catch(() => null);
  rememberSent(r);
}

// ---------------------------------------------------------------------
// (3) Báo cáo buổi sáng qua Zalo  (4) Nhắc khách trước ngày nhận phòng  (5) Nhắn lại khách hỏi rồi im
// Chạy mỗi phút; giờ theo Việt Nam
// ---------------------------------------------------------------------
let sched = { report: {}, lastFollow: {} };
const vnParts = ms => { const d = new Date(ms + 7 * 3600000); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), dow: d.getUTCDay(), key: d.toISOString().slice(0, 10) }; };
const vnDayStart = ms => { const p = vnParts(ms); return Date.UTC(p.y, p.m - 1, p.d) - 7 * 3600000; };
const dayKeyOfDMY = s => { const m = String(s || '').match(/(\d{1,2})\s*[\/.-]\s*(\d{1,2})(?:\s*[\/.-]\s*(\d{2,4}))?/); if (!m) return ''; let y = m[3] ? +m[3] : vnParts(Date.now()).y; if (y < 100) y += 2000; return `${y}-${String(+m[2]).padStart(2, '0')}-${String(+m[1]).padStart(2, '0')}`; };
const unitLabel = (uid, b = {}) => { const loc = (D.booking?.unitAliases?.(uid) || []).find(a => a.code === b.unit_code); return [b.unit_name || loc?.alias || b.unit_code || '?', b.unit_code && (b.unit_name || loc) ? `(mã ${b.unit_code})` : ''].filter(Boolean).join(' '); };
function accountUids() {
  const set = new Set();
  try { for (const u of D.accountUids?.() || []) set.add(String(u)); } catch {}
  for (const k of threads.keys()) set.add(k.slice(0, k.indexOf('|')));
  return [...set].filter(Boolean);
}
function buildReport(uid, now = Date.now()) {
  const today = vnDayStart(now), yStart = today - 86400000;
  const inY = at => at >= yStart && at < today;
  const L = logs.filter(l => l.uid === uid && inY(l.at || 0));
  const talked = new Set(L.filter(l => ['replied', 'handoff'].includes(l.action) && l.threadId).map(l => l.threadId));
  const asked = new Set(L.filter(l => CUSTOMER_INTENTS.has(l.intent)).map(l => l.threadId));
  const dep = deposits.filter(d => d.uid === uid);
  const billsY = dep.filter(d => inY(d.at)).length;
  const confY = dep.filter(d => d.status === 'confirmed' && inY(d.doneAt || 0));
  const cancY = dep.filter(d => d.status === 'cancelled' && inY(d.cancelAt || 0)).length;
  const waiting = dep.filter(d => d.status === 'waiting' && now - d.at < 3 * 86400000);
  const open = handoffs.filter(h => h.uid === uid && h.status === 'open');
  const tk = vnParts(now).key, tmr = vnParts(now + 86400000).key;
  const live = dep.filter(d => d.status === 'confirmed');
  const inToday = live.filter(d => dayKeyOfDMY(d.booking?.checkin) === tk);
  const inTmr = live.filter(d => dayKeyOfDMY(d.booking?.checkin) === tmr);
  const p = vnParts(now), py = vnParts(yStart);
  const lines = [`☀️ BÁO CÁO SÁNG ${p.d}/${p.m} — tài khoản ${D.accountName?.(uid) || uid}`, '', `Hôm qua (${py.d}/${py.m}):`,
    `• AI đã trao đổi với ${talked.size} khách, ${asked.size} khách hỏi giá / hỏi phòng`,
    `• Bill cọc nhận: ${billsY} — đã xác nhận: ${confY.length}${cancY ? ` — hủy: ${cancY}` : ''}`];
  if (confY.length) lines.push(...confY.slice(0, 8).map(d => `   ✅ ${d.name || 'Khách'}: ${unitLabel(uid, d.booking)}, nhận ${d.booking?.checkin || '?'}${d.booking?.nights ? ` (${d.booking.nights} đêm)` : ''}`));
  lines.push('', `Hôm nay nhận phòng: ${inToday.length ? '' : 'không có'}`);
  lines.push(...inToday.slice(0, 15).map(d => `   🏠 ${d.name || 'Khách'}: ${unitLabel(uid, d.booking)}${d.booking?.nights ? `, ${d.booking.nights} đêm` : ''}${d.booking?.arrival ? `, đến khoảng ${d.booking.arrival}` : ''}`));
  if (inTmr.length) { lines.push(`Ngày mai nhận phòng: ${inTmr.length} khách`); lines.push(...inTmr.slice(0, 15).map(d => `   📅 ${d.name || 'Khách'}: ${unitLabel(uid, d.booking)}`)); }
  lines.push('');
  lines.push(waiting.length ? `⏳ Bill chờ xác nhận: ${waiting.length} (${waiting.slice(0, 5).map(d => d.name || 'khách').join(', ')}) — trả lời "ok" vào tin bill khi tiền về` : '⏳ Không có bill nào chờ xác nhận');
  lines.push(open.length ? `📌 Việc cần anh/chị xử lý: ${open.length}` : '📌 Không có việc nào đang chờ');
  if (open.length) lines.push(...open.slice(-5).map(h => `   • ${h.name || 'Khách'}: ${String(h.reason || '').slice(0, 90)}`));
  if (p.dow === 1) {
    const wk = handoffs.filter(h => h.uid === uid && h.kind === 'handoff' && h.at >= today - 7 * 86400000 && h.lastText).length;
    if (wk) lines.push('', `💡 Tuần qua có ${wk} câu khách hỏi AI phải chuyển cho anh/chị. Vào app → Trợ lý AI → "Cần xử lý", bấm "Dạy AI câu này" để AI tự trả lời lần sau.`);
  }
  return lines.join('\n');
}
async function sendToConfirmers(uid, api, msg) {
  let ok = 0;
  for (const cf of D.booking?.confirmCfg?.(uid)?.confirmers || []) {
    try { const r = await api.sendMessage({ msg }, String(cf.uid), 0); rememberSent(r); ok++; } catch (e) { console.warn('[AutoReply] gửi báo cáo lỗi', e?.message || e); }
  }
  return ok;
}
async function remindCheckins(uid, api, auto, now) {
  const tmr = vnParts(now + 86400000).key;
  for (const d of deposits) {
    if (d.uid !== uid || d.status !== 'confirmed' || d.reminded || dayKeyOfDMY(d.booking?.checkin) !== tmr) continue;
    d.reminded = now; markDirty('deposits');
    const t = getThread(uid, d.threadId);
    const tpl = String(auto.remind_template || '').trim();
    if (!tpl) continue;
    if (now < (t.pausedUntil || 0) && t.pauseReason === 'owner') { addLog({ uid, threadId: d.threadId, name: t.name, action: 'remind_skip', note: 'Anh/chị đang tự nhắn khách này nên tool không gửi tin nhắc nhận phòng' }); continue; }
    const msg = fillTemplate(tpl, d.booking, uid);
    try {
      await sendText(uid, api, d.threadId, t, msg);
      pushHistory(uid, t, { from: 'shop', text: msg });
      addLog({ uid, threadId: d.threadId, name: t.name, action: 'remind_sent', reply: msg, note: `Nhắc khách mai nhận phòng (${d.booking?.checkin || ''})` });
    } catch (e) { addLog({ uid, threadId: d.threadId, name: t.name, action: 'error', note: 'Gửi tin nhắc nhận phòng lỗi: ' + (e?.message || e) }); }
    await sleep(rand(20000, 40000));
  }
}
const FOLLOW_SKIP = new Set(['da_gui_bill', 'da_coc', 'huy']);
function followCandidate(uid, auto, now) {
  const win = auto.followup_hours * 3600000;
  const ex = new Set([...(auto.excluded || []), ...(D.getOptOutUids() || [])]);
  let best = null;
  for (const [k, t] of threads) {
    if (!k.startsWith(uid + '|') || !t?.history?.length || busy.has(k) || timers.has(k)) continue;
    if (ex.has(t.threadId) || D.booking?.isConfirmer?.(uid, t.threadId) || now < (t.pausedUntil || 0)) continue;
    if (!t.custAt || now - t.custAt > 3 * 86400000 || FOLLOW_SKIP.has(t.booking?.stage)) continue;
    const last = t.history[t.history.length - 1];
    if (last.from !== 'shop' || last.owner || !last.at) continue;           // tin cuối phải là AI nhắn
    const lc = [...t.history].reverse().find(h => h.from === 'customer');
    if (!lc?.at || t.followedAfter === lc.at) continue;                    // mỗi lượt khách im chỉ nhắn lại 1 lần
    const quiet = now - last.at;
    if (quiet < win || quiet > 48 * 3600000) continue;
    if (!best || last.at < best.lastAt) best = { k, t, lastAt: last.at, lcAt: lc.at };
  }
  return best;
}
async function followUp(uid, api, auto, myUid, now) {
  const c = followCandidate(uid, auto, now);
  if (!c) return false;
  const { k, t } = c;
  t.followedAfter = c.lcAt; t.followedAt = now; markDirty('t:' + uid);
  busy.add(k);
  try {
    const hrs = Math.round((now - c.lastAt) / 3600000);
    const prompt = `LƯU Ý HỆ THỐNG: khách chưa trả lời từ tin cuối của shop (đã khoảng ${hrs} tiếng). Viết MỘT tin nhắn ngắn (1–2 câu), tự nhiên như người thật, hỏi lại nhẹ nhàng đúng chuyện đang bàn (vd căn khách hỏi hiện vẫn còn trống, khách có cần giữ phòng không). Kiểm tra LỊCH PHÒNG: căn đó đã hết thì nói nhẹ và gợi ý căn khác. Không lặp lại bảng giá, không gửi ảnh, không gửi lại thông tin chuyển khoản, không xin lỗi, không hối thúc. Nếu cuộc trò chuyện đã kết thúc tự nhiên (khách đã cảm ơn/chào, hẹn tự liên hệ sau, đã chốt xong, không muốn thuê) thì để reply rỗng.`;
    const who = await customerInfo(api, uid, t, t.threadId).catch(() => null);
    const r = await D.ai.replyFor(uid, histForAi(t.history.slice(-HISTORY_SEND)), t.sentImages, (t.profile || '') + '\n\n' + prompt, who, { threadKey: k, canReact: false });
    const reply = r.ok && !r.result.handoff && r.result.intent !== 'tan_gau' ? hideUnitCodes(uid, String(r.result.reply || '').trim()) : '';
    if (!reply) { addLog({ uid, threadId: t.threadId, name: t.name, action: 'followup_skip', note: r.ok ? 'AI thấy không cần nhắn lại' : 'AI lỗi: ' + r.error }); return true; }
    const parts = splitReply(reply);
    const out = await deliver(uid, api, t.threadId, t, parts, [], Date.now());
    if (out.sentParts) pushHistory(uid, t, { from: 'shop', text: parts.slice(0, out.sentParts).join('\n') });
    addLog({ uid, threadId: t.threadId, name: t.name, action: 'followup', reply: parts.slice(0, out.sentParts || 0).join('\n'), note: `Khách im ${hrs} tiếng — nhắn lại 1 lần` });
    return true;
  } finally { busy.delete(k); }
}
let schedRunning = false;
async function tickSchedule(now = Date.now()) {
  if (schedRunning || !D) return;
  schedRunning = true;
  try {
    const p = vnParts(now);
    for (const uid of accountUids()) {
      const auto = D.ai.getAuto(uid);
      if (!auto.enabled) continue;
      const api = D.getApi?.(uid);
      if (!api?.sendMessage) continue;
      loadThreads(uid);
      // (3) báo cáo sáng
      if (auto.report_on && p.h >= auto.report_hour && p.h < 12 && sched.report[uid] !== p.key && D.booking?.confirmCfg?.(uid)?.confirmers?.length) {
        sched.report[uid] = p.key; markDirty('sched');
        const n = await sendToConfirmers(uid, api, buildReport(uid, now));
        if (n) addLog({ uid, threadId: '', name: '', action: 'report_sent', note: 'Đã nhắn báo cáo buổi sáng cho người xác nhận' });
      }
      // (4) nhắc khách mai nhận phòng: 17h–21h hôm trước
      if (auto.remind_on && p.h >= 17 && p.h < 21) await remindCheckins(uid, api, auto, now);
      // (5) nhắn lại khách im lặng: 8h–21h, mỗi tài khoản tối đa 1 khách / 2 phút
      if (auto.followup_hours > 0 && p.h >= 8 && p.h < 21 && now - (sched.lastFollow[uid] || 0) > 110000 && !D.isZaloWebOpen?.(uid)) {
        if (await followUp(uid, api, auto, uid, now)) { sched.lastFollow[uid] = now; }
      }
    }
  } catch (e) { console.warn('[AutoReply] lịch hẹn lỗi', e?.message || e); }
  finally { schedRunning = false; }
}

/** Gắn thẻ "Khách hàng" cho các khách AI đã trao đổi trước đây (1 lần gọi Zalo) */
async function tagPastCustomers(uid, api) {
  uid = String(uid);
  const auto = D.ai.getAuto(uid);
  if (!auto.label_customer) return { ok: false, error: 'Chưa chọn thẻ cho khách' };
  loadThreads(uid);
  const ids = new Set();
  for (const l of logs) if (l.uid === uid && l.threadId && (CUSTOMER_INTENTS.has(l.intent) || ['bill_forwarded', 'deposit_confirmed'].includes(l.action))) ids.add(String(l.threadId));
  for (const [k, t] of threads) if (k.startsWith(uid + '|') && t?.booking?.stage && t.booking.stage !== 'khong') ids.add(String(t.threadId));
  for (const id of [...ids]) if (D.booking?.isConfirmer?.(uid, id) || auto.excluded.includes(id) || D.getOptOutUids().includes(id)) ids.delete(id);
  if (!ids.size) return { ok: true, added: 0, already: 0, manual: 0, total: 0 };
  const r = await zlabels.assign(uid, api, [...ids], auto.label_customer, [auto.label_customer]);
  if (!r.ok) return r;
  for (const id of [...r.added, ...r.already]) { const t = threads.get(keyOf(uid, id)); if (t && !(t.zlabel?.ok && t.zlabel.kind === 'booked')) t.zlabel = { kind: 'customer', text: auto.label_customer, at: Date.now(), ok: true }; }
  markDirty('t:' + uid);
  addLog({ uid, threadId: '', name: '', action: 'labeled', note: `Gắn thẻ "${auto.label_customer}" cho khách cũ: thêm ${r.added.length}, đã có ${r.already.length}, bỏ qua ${r.manual.length} khách đang ở thẻ khác` });
  return { ok: true, added: r.added.length, already: r.already.length, manual: r.manual.length, total: ids.size };
}

function readEnc(file, fallback) {
  try { return JSON.parse(D.vault.readText(file)); } catch { return fallback; }
}
function writeEnc(file, value) {
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); D.vault.writeText(file, JSON.stringify(value)); } catch (e) { console.warn('[AutoReply] lưu lỗi', e?.message); }
}
const threadFile = uid => path.join(DIR, `threads_${uid}.json`);

function init(storageRoot, deps) {
  DIR = path.join(storageRoot, 'data', 'ai_auto');
  D = deps;
  // Nhật ký mã hoá chỉ đọc được khi app đã sẵn sàng (đọc sớm -> tưởng file hỏng -> bị cất đi, mất nhật ký cũ)
  const loadAll = () => {
    const l = readEnc(path.join(DIR, 'log.json'), []);
    const h = readEnc(path.join(DIR, 'handoffs.json'), []);
    const dp = readEnc(path.join(DIR, 'deposits.json'), []);
    deposits = [...(Array.isArray(dp) ? dp : []), ...deposits];
    logs = [...(Array.isArray(l) ? l : []), ...logs];
    handoffs = [...(Array.isArray(h) ? h : []), ...handoffs];
    const sc = readEnc(path.join(DIR, 'sched.json'), null);
    if (sc && typeof sc === 'object') sched = { report: { ...(sc.report || {}), ...sched.report }, lastFollow: { ...(sc.lastFollow || {}), ...sched.lastFollow } };
    stateLoaded = true;
    if (dirty.size && !saveTimer) saveTimer = setTimeout(flush, 3000);
  };
  if (D.vault?.ready && !D.vault.ready()) require('electron').app.whenReady().then(loadAll);
  else loadAll();
  D.booking?.setHoldProvider?.(currentHolds);
  clearInterval(schedTimer);
  if (!deps.noSchedule) { schedTimer = setInterval(() => { if (stateLoaded) tickSchedule().catch(() => {}); }, 60000); schedTimer.unref?.(); }
}
let schedTimer = null;
let stateLoaded = false;

function loadThreads(uid) {
  if (threads.has(`__loaded_${uid}`)) return;
  threads.set(`__loaded_${uid}`, true);
  const saved = readEnc(threadFile(uid), {});
  for (const [t, v] of Object.entries(saved || {})) {
    // bản cũ: chuyển chủ shop thì AI nghỉ 30 phút -> nay bỏ, AI trả lời tiếp
    if (v && v.pauseReason === 'handoff') { v.pausedUntil = 0; v.pauseReason = ''; }
    if (v && typeof v === 'object') v.threadId = t;
    threads.set(keyOf(uid, t), v);
  }
  // Hội thoại có tin mới chưa vào hồ sơ (vd tắt app giữa chừng) -> cập nhật dần sau khi mở app
  let n = 0;
  for (const [t, v] of Object.entries(saved || {})) {
    const last = v?.history?.[v.history.length - 1]?.at || 0;
    if (last > (v?.profileAt || 0)) scheduleProfile(uid, t, 2 * 60 * 1000 + (n++) * 20000);
  }
}
function getThread(uid, threadId, name) {
  loadThreads(uid);
  const k = keyOf(uid, threadId);
  let t = threads.get(k);
  if (!t) { t = { name: '', history: [], sentImages: [], pausedUntil: 0, pauseReason: '', pending: [], aiSendingUntil: 0, aiTexts: [], profile: '', profileAt: 0 }; threads.set(k, t); }
  t.threadId = String(threadId);
  if (!Array.isArray(t.pending)) t.pending = [];
  if (!Array.isArray(t.aiTexts)) t.aiTexts = [];
  if (name) t.name = String(name).slice(0, 80);
  return t;
}
function markDirty(what) {
  dirty.add(what);
  if (saveTimer) return;
  saveTimer = setTimeout(flush, 3000);
}
function flush() {
  saveTimer = null;
  const d = dirty; dirty = new Set();
  for (const w of d) {
    if (!stateLoaded && (w === 'log' || w === 'handoffs' || w === 'deposits' || w === 'sched')) { dirty.add(w); continue; } // chờ đọc xong nhật ký cũ
    if (w === 'log') writeEnc(path.join(DIR, 'log.json'), logs.slice(-LOG_KEEP));
    else if (w === 'handoffs') writeEnc(path.join(DIR, 'handoffs.json'), handoffs.slice(-HANDOFF_KEEP));
    else if (w === 'deposits') writeEnc(path.join(DIR, 'deposits.json'), deposits.slice(-500));
    else if (w === 'sched') writeEnc(path.join(DIR, 'sched.json'), sched);
    else if (w.startsWith('t:')) {
      const uid = w.slice(2);
      const out = {};
      for (const [k, v] of threads) {
        if (!k.startsWith(uid + '|')) continue;
        const { pending, aiTexts, aiSendingUntil, ...keep } = v;
        out[k.slice(uid.length + 1)] = keep;
      }
      writeEnc(threadFile(uid), out);
    }
  }
}

function pushHistory(uid, t, item) {
  t.history.push({ ...item, at: item.at || Date.now() });
  if (t.history.length > HISTORY_KEEP) t.history = t.history.slice(-HISTORY_KEEP);
  markDirty('t:' + uid);
  if (t.threadId) scheduleProfile(uid, t.threadId, PROFILE_IDLE_MS);
}

// ---------------------------------------------------------------------
// Hồ sơ khách: AI tóm tắt dài hạn (nhu cầu, ngân sách, đã gửi/hứa gì...) để nhớ qua nhiều ngày
// ---------------------------------------------------------------------
function scheduleProfile(uid, threadId, delay) {
  const k = keyOf(uid, threadId);
  clearTimeout(profileTimers.get(k));
  profileTimers.set(k, setTimeout(() => {
    profileTimers.delete(k);
    updateProfile(uid, threadId).catch(e => console.warn('[AutoReply] cập nhật hồ sơ khách lỗi', e?.message || e));
  }, delay));
}
function histForAi(list) {
  return list.map(h => ({
    from: h.from === 'shop' ? 'shop' : 'customer',
    text: String(h.text || '').slice(0, 2000),
    image_ids: Array.isArray(h.image_ids) && h.image_ids.length ? h.image_ids.slice(0, 5) : undefined,
    kind: ['sticker', 'image', 'voice'].includes(h.kind) ? h.kind : undefined,
    note: h.note ? String(h.note).slice(0, 600) : undefined,
    at: h.at || undefined,
  }));
}
async function updateProfile(uid, threadId, { force = false } = {}) {
  const k = keyOf(uid, threadId);
  if (profileBusy.has(k)) return { ok: false, error: 'Đang cập nhật' };
  const t = getThread(uid, threadId);
  const last = t.history[t.history.length - 1]?.at || 0;
  if (!last || (!force && last <= (t.profileAt || 0))) return { ok: true, unchanged: true };
  if (!force && !D.ai.getAuto(uid).enabled) return { ok: true, skipped: true };
  // Tin chưa vào hồ sơ + vài tin trước đó làm ngữ cảnh
  const idx = t.history.findIndex(h => (h.at || 0) > (t.profileAt || 0));
  const from = force || idx < 0 ? 0 : Math.max(0, idx - 6);
  const slice = t.history.slice(from).slice(-120);
  profileBusy.add(k);
  try {
    const r = await D.ai.profileFor(uid, histForAi(slice), t.profile || '');
    if (!r.ok) return r;
    t.profile = r.profile || t.profile || '';
    t.profileAt = last;
    t.profileUpdatedAt = Date.now();
    markDirty('t:' + uid);
    D.broadcast('ai:auto-log', { kind: 'profile', uid, threadId });
    return { ok: true, profile: t.profile };
  } finally {
    profileBusy.delete(k);
  }
}

// Tin cũ lấy bù từ Zalo (lúc bộ nghe tạm dừng / tắt app): ghép vào lịch sử, KHÔNG trả lời
function mergeOld(uid, msgs, myUid) {
  uid = String(uid);
  if (!D.ai.getAuto(uid).enabled) return 0;
  let added = 0;
  const touched = new Set();
  for (const m of msgs || []) {
    if (Number(m?.type) !== 0) continue;
    // Tin cũ do chính mình gửi: Zalo trả uidFrom = UID của mình (không phải "0") nên zca-js không đánh dấu isSelf
    // và đặt threadId = UID mình -> trước đây bị bỏ qua, AI mất các câu chủ tài khoản đã tự nhắn khách.
    const self = !!m?.isSelf || (!!myUid && String(m?.data?.uidFrom || '') === String(myUid));
    const threadId = String((self && !m?.isSelf ? m?.data?.idTo : m?.threadId) || '');
    if (!threadId || threadId === String(myUid)) continue;
    const info = classify(m);
    if (info.kind === 'system') continue;
    const mid = String(m?.data?.msgId || '');
    const at = Number(m?.data?.ts) || 0;
    if (!at) continue;
    const t = getThread(uid, threadId, self ? '' : m?.data?.dName);
    const from = self ? 'shop' : 'customer';
    const text = from === 'shop' ? asShop(info) : (info.text || '');
    // đã có: trùng mã tin, hoặc cùng người gửi + cùng nội dung trong vòng 3 phút
    // (AI ghi câu trả lời gộp nhiều tin thành 1 dòng -> tin shop nằm trong dòng gộp cũng là đã có)
    const near = h => Math.abs((h.at || 0) - at) < 180000;
    const dup = t.history.some(h => (mid && h.mid === mid)
      || (h.from === from && near(h) && (h.text || '') === text)
      || (from === 'shop' && text && h.from === 'shop' && !h.backfill && Math.abs((h.at || 0) - at) < 10 * 60000 && (h.text || '').includes(text.trim()))
      || (from === 'shop' && info.kind === 'image' && h.from === 'shop' && near(h) && Array.isArray(h.image_ids) && h.image_ids.length));
    if (dup) continue;
    t.history.push({ from, text, kind: from === 'customer' ? info.kind : undefined, at, mid: mid || undefined, backfill: true });
    touched.add(t);
    added++;
  }
  for (const t of touched) {
    t.history.sort((a, b) => (a.at || 0) - (b.at || 0));
    if (t.history.length > HISTORY_KEEP) t.history = t.history.slice(-HISTORY_KEEP);
    scheduleProfile(uid, t.threadId, 60000);
  }
  if (added) markDirty('t:' + uid);
  return added;
}

function addLog(entry) {
  const e = { id: newId(), at: Date.now(), ...entry };
  logs.push(e);
  if (logs.length > LOG_KEEP + 200) logs = logs.slice(-LOG_KEEP);
  markDirty('log');
  D.broadcast('ai:auto-log', e);
  return e;
}
function addHandoff(entry, api) {
  // Mỗi khách chỉ giữ 1 mục đang mở: cập nhật mục cũ thay vì thêm trùng
  const open = handoffs.find(h => h.status === 'open' && h.uid === entry.uid && h.threadId === entry.threadId);
  if (open) Object.assign(open, entry, { at: Date.now(), count: (open.count || 1) + 1 });
  else handoffs.push({ id: newId(), at: Date.now(), status: 'open', count: 1, ...entry });
  markDirty('handoffs');
  D.broadcast('ai:auto-handoff', { open: handoffs.filter(h => h.status === 'open').length });
  // Mục mới -> nhắn Zalo cho người xác nhận (chủ không ngồi máy vẫn biết). Bill cọc đã có luồng riêng.
  if (!open && api && entry.kind !== 'deposit') alertConfirmers(entry, api).catch(e => console.warn('[AutoReply] nhắn báo người xác nhận lỗi', e?.message || e));
}

// ---------------------------------------------------------------------
// Báo việc cần xử lý qua Zalo cho người xác nhận
// ---------------------------------------------------------------------
const ALERT_WINDOW_MS = 10 * 60000, ALERT_MAX = 8;
const alertIds = new Set();          // msgId các tin báo (người xác nhận trả lời vào đây thì không hiểu là xác nhận cọc)
const alertAt = new Map();           // "uid|người xác nhận" -> lúc báo gần nhất
const alertTimes = new Map();        // uid -> [lúc báo] trong 10 phút
const alertSkipped = new Map();      // uid -> số việc bỏ báo vì quá nhiều
const KIND_ALERT = { handoff: 'AI chuyển cho anh/chị', old: 'Tin nhắn cũ AI không trả lời', error: 'AI lỗi, chưa trả lời được' };
async function alertConfirmers(h, api) {
  const cc = D.booking?.confirmCfg?.(h.uid);
  if (!cc || cc.alertZalo === false || !cc.confirmers?.length) return;
  const now = Date.now();
  const times = (alertTimes.get(h.uid) || []).filter(x => now - x < ALERT_WINDOW_MS);
  if (times.length >= ALERT_MAX) { alertSkipped.set(h.uid, (alertSkipped.get(h.uid) || 0) + 1); alertTimes.set(h.uid, times); return; }
  times.push(now); alertTimes.set(h.uid, times);
  const skipped = alertSkipped.get(h.uid) || 0; alertSkipped.delete(h.uid);
  const acc = D.accountName?.(h.uid) || '';
  const clip = (x, n) => { x = String(x || '').replace(/\s+/g, ' ').trim(); return x.length > n ? x.slice(0, n) + '…' : x; };
  const msg = [
    `🔔 CẦN XỬ LÝ${acc ? ` — tài khoản ${acc}` : ''}`,
    `Khách: ${h.name || h.threadId}`,
    `Việc: ${KIND_ALERT[h.kind] || 'Cần xử lý'} — ${clip(h.reason, 300)}`,
    h.lastText ? `Khách nhắn: "${clip(h.lastText, 300)}"` : '',
    h.reply ? `AI đã nhắn khách: "${clip(h.reply, 200)}"` : '',
    skipped ? `(Còn ${skipped} việc khác chưa báo, xem mục "Cần anh/chị xử lý" trong app)` : '',
    `👉 Vào Zalo${acc ? ` ${acc}` : ''} nhắn khách. Chủ tài khoản tự nhắn thì AI nghỉ với khách đó 2 giờ.`,
  ].filter(Boolean).join('\n');
  for (const cf of cc.confirmers) {
    if (String(cf.uid) === String(h.threadId)) continue;
    try {
      const r = await api.sendMessage({ msg }, String(cf.uid), 0);
      rememberSent(r); sentIdsOf(r).forEach(id => alertIds.add(id));
      alertAt.set(`${h.uid}|${cf.uid}`, Date.now());
    } catch (e) { console.warn('[AutoReply] báo người xác nhận lỗi', cf.uid, e?.message || e); }
  }
  if (alertIds.size > 2000) { const a = [...alertIds].slice(-1000); alertIds.clear(); a.forEach(x => alertIds.add(x)); }
  addLog({ uid: h.uid, threadId: h.threadId, name: h.name, action: 'alert_sent', note: `Đã nhắn Zalo báo ${cc.confirmers.map(c => c.name || c.uid).join(', ')}: ${clip(h.reason, 120)}` });
}

// ---------------------------------------------------------------------
// Phân loại tin Zalo
// ---------------------------------------------------------------------
/** Nhãn tin do shop gửi: '[khách gửi file]' -> '[shop gửi file]', ảnh -> '[shop gửi ảnh]' */
function asShop(info) {
  if (info.kind === 'image') return info.text ? '[shop gửi ảnh] ' + info.text : '[shop gửi ảnh]';
  return String(info.text || '').replace(/^\[khách gửi/, '[shop gửi');
}
function classify(m) {
  const d = m?.data || {};
  const type = String(d.msgType || '');
  const c = d.content;
  if (type === 'webchat' || (typeof c === 'string' && !type)) return { kind: 'text', text: String(c || '').trim() };
  if (type === 'chat.photo') {
    const o = c && typeof c === 'object' ? c : {};
    let p = {}; try { p = typeof o.params === 'string' ? JSON.parse(o.params) : (o.params || {}); } catch {}
    const isUrl = s => typeof s === 'string' && /^https?:\/\//i.test(s);
    const urls = [...new Set([p.hd, p.hdUrl, p.rawUrl, p.oriUrl, o.href, p.normalUrl, o.thumb].filter(isUrl))];
    return { kind: 'image', text: o.title ? String(o.title) : '', urls };
  }
  if (type === 'chat.sticker' || type === 'chat.gif') return { kind: 'sticker', text: '' };
  if (type === 'chat.voice') {
    const o = c && typeof c === 'object' ? c : {};
    let p = {}; try { p = typeof o.params === 'string' ? JSON.parse(o.params) : (o.params || {}); } catch {}
    const isUrl = s => typeof s === 'string' && /^https?:\/\//i.test(s);
    const urls = [...new Set([p.m4aUrl, o.href, p.voiceUrl, p.url].filter(isUrl))];
    return { kind: 'voice', text: '[khách gửi tin nhắn thoại]', urls };
  }
  if (type === 'chat.video.msg') return { kind: 'video', text: '[khách gửi video]' };
  if (type === 'share.file') return { kind: 'file', text: `[khách gửi file${c?.title ? ': ' + c.title : ''}]` };
  if (type === 'chat.location.new') return { kind: 'location', text: '[khách gửi vị trí]' };
  if (type === 'chat.recommended' || type === 'chat.link') {
    const title = c && typeof c === 'object' ? [c.title, c.href].filter(Boolean).join(' ') : String(c || '');
    return { kind: 'text', text: title ? `[khách gửi liên kết/danh thiếp] ${title}` : '' };
  }
  return { kind: 'system', text: '' }; // cuộc gọi, thu hồi, tin hệ thống...
}
const NEEDS_OWNER = new Set(['image', 'video', 'voice', 'file', 'location']);
const KIND_LABEL = { image: 'ảnh', video: 'video', voice: 'tin nhắn thoại', file: 'file', location: 'vị trí' };

// ---------------------------------------------------------------------
// Nghe tin
// ---------------------------------------------------------------------
function onMessage(uid, api, m, myUid) {
  try {
    uid = String(uid);
    if (Number(m?.type) !== 0) return;              // chỉ chat 1-1
    const threadId = String(m?.threadId || '');
    if (!threadId || threadId === String(myUid)) return; // Cloud của tôi
    const msgId = String(m?.data?.msgId || '');
    if (msgId) {
      if (seenIds.has(msgId)) return;
      seenIds.add(msgId);
      if (seenIds.size > 5000) { const arr = [...seenIds].slice(-2500); seenIds.clear(); arr.forEach(x => seenIds.add(x)); }
    }
    const auto = D.ai.getAuto(uid);
    if (!auto.enabled) return;
    // Người xác nhận tiền cọc: không trả lời như khách, chỉ nghe "ok / đã nhận / chưa nhận"
    if (D.booking?.isConfirmer?.(uid, threadId)) { onConfirmerMessage(uid, api, m, threadId).catch(e => console.warn('[AutoReply] xác nhận cọc lỗi', e?.message || e)); return; }
    const info = classify(m);
    if (info.kind === 'system') return;
    const name = m?.isSelf ? '' : (m?.data?.dName || '');
    const t = getThread(uid, threadId, name);
    const ts = Number(m?.data?.ts) || Date.now();

    if (m?.isSelf) {
      // Tin do AI vừa gửi quay về -> bỏ qua
      if (msgId && aiSentIds.has(msgId)) return;
      if (Date.now() < t.aiSendingUntil && (info.kind !== 'text' || t.aiTexts.includes(info.text))) return;
      // Chủ shop tự nhắn khách -> AI nghỉ với khách này 2 giờ
      pushHistory(uid, t, { from: 'shop', text: asShop(info), owner: true, at: ts, mid: msgId || undefined });
      t.pausedUntil = Date.now() + OWNER_PAUSE_MS;
      t.pauseReason = 'owner';
      t.pending = [];
      clearTimeout(timers.get(keyOf(uid, threadId))); timers.delete(keyOf(uid, threadId));
      // chủ shop đã trả lời -> các mục "cần xử lý" của khách này coi như xong
      let changed = false;
      for (const h of handoffs) if (h.status === 'open' && h.uid === uid && h.threadId === threadId) { h.status = 'done'; h.doneAt = Date.now(); h.doneBy = 'owner_reply'; changed = true; }
      if (changed) { markDirty('handoffs'); D.broadcast('ai:auto-handoff', { open: handoffs.filter(h => h.status === 'open').length }); }
      addLog({ uid, threadId, name: t.name, action: 'owner_reply', note: 'Anh/chị tự nhắn khách -> AI nghỉ với khách này 2 giờ' });
      return;
    }

    const blocked = new Set([...(auto.excluded || []), ...(D.getOptOutUids() || [])]);
    if (msgId && t.history.some(h => h.mid === msgId)) return; // đã có (lấy bù từ trước)
    pushHistory(uid, t, { from: 'customer', text: info.text, kind: info.kind, at: ts, mid: msgId || undefined, urls: info.urls?.length ? info.urls.slice(0, 4) : undefined });
    const md = m?.data || {};
    if (msgId) lastRaw.set(keyOf(uid, threadId), { msgId, cliMsgId: String(md.cliMsgId || ''), uidFrom: String(md.uidFrom || ''), idTo: String(md.idTo || ''), msgType: String(md.msgType || ''), st: Number(md.st) || 0, at: Number(md.at) || 0, cmd: Number(md.cmd) || 0, ts: md.ts });
    if (blocked.has(threadId)) { addLog({ uid, threadId, name: t.name, action: 'skip_excluded', customer: info.text }); return; }
    if (Date.now() - ts > catchMs(uid)) {
      addLog({ uid, threadId, name: t.name, action: 'skip_old', customer: info.text });
      addHandoff({ uid, threadId, name: t.name, kind: 'old', reason: `Tin nhắn cũ hơn ${hoursLabel(catchMs(uid))} (quá thời gian AI trả lời bù)`, lastText: info.text || `[${KIND_LABEL[info.kind] || info.kind}]` }, api);
      return;
    }
    if (Date.now() < (t.pausedUntil || 0)) {
      addLog({ uid, threadId, name: t.name, action: 'skip_paused', customer: info.text, note: t.pauseReason === 'owner' ? 'Anh/chị đang tự chat với khách này' : 'Đang chờ anh/chị xử lý' });
      return;
    }
    t.pending.push({ ...info, at: ts, mid: msgId || undefined });
    arm(uid, api, threadId, myUid);
  } catch (e) {
    console.warn('[AutoReply] lỗi nhận tin', e?.message || e);
  }
}

function arm(uid, api, threadId, myUid, delay = GATHER_MS) {
  const k = keyOf(uid, threadId);
  clearTimeout(timers.get(k));
  timers.set(k, setTimeout(() => { timers.delete(k); processThread(uid, api, threadId, myUid).catch(e => console.warn('[AutoReply] lỗi xử lý', e?.message || e)); }, delay));
}

// ---------------------------------------------------------------------
// Nhắn giống người thật: đã xem, thả cảm xúc, giọng nhắn của chủ, ảnh/ghi âm khách gửi
// ---------------------------------------------------------------------
const isNightVN = () => { const h = vnParts(Date.now()).h; return h >= 23 || h < 6; };
async function markSeen(api, uid, threadId) {
  const raw = lastRaw.get(keyOf(uid, threadId));
  if (!raw?.msgId || !api?.sendSeenEvent) return;
  try { await api.sendSeenEvent([raw], 0); } catch {}
}
async function react(api, uid, threadId, kind) {
  const raw = lastRaw.get(keyOf(uid, threadId));
  if (!raw?.msgId || !raw.cliMsgId || !api?.addReaction) return false;
  try { await api.addReaction(kind === 'heart' ? '/-heart' : '/-strong', { data: { msgId: raw.msgId, cliMsgId: raw.cliMsgId }, threadId: String(threadId), type: 0 }); return true; } catch { return false; }
}
/** Mẫu giọng nhắn: các tin chủ tài khoản tự nhắn khách gần đây (bỏ tin có số dài: STK, SĐT) */
function styleSamples(uid) {
  const c = styleCache.get(uid);
  if (c && Date.now() - c.at < 10 * 60 * 1000) return c.list;
  loadThreads(uid);
  const all = [];
  for (const [k, v] of threads) {
    if (!k.startsWith(uid + '|')) continue;
    for (const h of v.history || []) {
      if (!h.owner || h.from !== 'shop' || typeof h.text !== 'string') continue;
      const x = h.text.trim();
      if (x.length >= 2 && x.length <= 300 && !/^\[/.test(x) && !/\d[\d .]{7,}\d/.test(x)) all.push({ x, at: h.at || 0 });
    }
  }
  all.sort((a, b) => b.at - a.at);
  const seen = new Set(), list = [];
  for (const { x } of all) { const key = x.toLowerCase(); if (seen.has(key)) continue; seen.add(key); list.push(x); if (list.length >= 15) break; }
  styleCache.set(uid, { at: Date.now(), list });
  return list;
}
/** Tải ảnh/ghi âm khách gửi về bộ nhớ (không lưu ra đĩa) */
async function fetchMedia(urls, maxMb) {
  for (const url of urls || []) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 30000);
    try {
      const r = await fetch(url, { signal: ac.signal, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36', Referer: 'https://chat.zalo.me/' } });
      if (!r.ok) continue;
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length && buf.length <= maxMb * 1024 * 1024) return buf;
    } catch {} finally { clearTimeout(timer); }
  }
  return null;
}
const fmtVnd = n => `${Number(n || 0).toLocaleString('vi-VN')}đ`;

// ---------------------------------------------------------------------
// Soạn & gửi
// ---------------------------------------------------------------------
function splitReply(text) {
  const s = String(text || '').trim();
  if (s.length <= 350) return s ? [s] : [];
  const paras = s.split(/\n{2,}/).map(x => x.trim()).filter(Boolean);
  const out = [];
  let cur = '';
  const push = part => {
    if ((cur + '\n' + part).trim().length <= 350) cur = (cur ? cur + '\n' : '') + part;
    else { if (cur) out.push(cur); cur = part; }
  };
  for (const p of paras) {
    if (p.length <= 350) { push(p); continue; }
    for (const sen of p.split(/(?<=[.!?…])\s+/)) push(sen);
  }
  if (cur) out.push(cur);
  // tối đa 4 tin: phần dư gộp vào tin cuối
  if (out.length > 4) return [...out.slice(0, 3), out.slice(3).join('\n')];
  return out;
}

async function typing(api, threadId) {
  try { await api.sendTypingEvent(threadId, 0, 3); } catch {}
}
function stillAllowed(uid, threadId) {
  const t = getThread(uid, threadId);
  return D.ai.getAuto(uid).enabled && Date.now() >= (t.pausedUntil || 0);
}
function rememberSent(res) {
  const ids = [res?.message?.msgId, ...(Array.isArray(res?.attachment) ? res.attachment.map(a => a?.msgId) : [])].filter(Boolean).map(String);
  ids.forEach(id => aiSentIds.add(id));
  if (aiSentIds.size > 3000) { const arr = [...aiSentIds].slice(-1500); aiSentIds.clear(); arr.forEach(x => aiSentIds.add(x)); }
}
async function sendText(uid, api, threadId, t, text) {
  t.aiSendingUntil = Date.now() + 20000;
  t.aiTexts = [...t.aiTexts.slice(-5), text];
  const res = await api.sendMessage({ msg: text }, threadId, 0);
  rememberSent(res);
}

async function deliver(uid, api, threadId, t, parts, images, startedAt, opts = {}) {
  // Nhắn giống người thật: đọc xong (readDone) mới gõ, thời gian gõ theo độ dài tin đầu (~6–9 ký tự/giây).
  // Tắt chế độ này: trễ ngẫu nhiên 5–20 giây như cũ. Luôn hiện "đang soạn tin" trước khi gửi.
  const human = D.ai.getAuto(uid).human_on;
  const firstLen = String(parts[0] || '').length;
  const target = human && opts.readDone
    ? Math.max(Date.now() + 1500, opts.readDone + Math.min(22000, 1500 + firstLen * rand(110, 170)))
    : startedAt + rand(5000, 20000);
  while (Date.now() < target) {
    await typing(api, threadId);
    await sleep(Math.min(4000, Math.max(0, target - Date.now())));
    if (!stillAllowed(uid, threadId)) return { aborted: true };
  }
  let sentParts = 0;
  for (let i = 0; i < parts.length; i++) {
    if (!stillAllowed(uid, threadId)) return { aborted: true, sentParts };
    if (i > 0) { await typing(api, threadId); await sleep(human ? Math.min(14000, rand(1200, 2500) + parts[i].length * rand(90, 140)) : rand(1500, Math.min(6000, 800 + parts[i].length * 30))); }
    await sendText(uid, api, threadId, t, parts[i]);
    sentParts++;
  }
  let sentImages = 0;
  if (images.length && stillAllowed(uid, threadId)) {
    await sleep(rand(1000, 2500));
    // ảnh trong kho + ảnh của album (thư mục) -> gộp tin (tối đa 10 ảnh / tin); video của album gửi riêng từng cái
    const prep = f => (D.media?.prepImage ? D.media.prepImage(uid, f) : f);
    // Ảnh/video Drive chỉ tải về lúc gửi (ensure), gửi xong xoá (release) -> không đầy ổ máy
    const rawImgs = images.flatMap(i => (i.album ? i.images : []));
    const okImgs = D.media?.ensure ? await D.media.ensure(uid, rawImgs) : rawImgs;
    const preppedImgs = okImgs.map(prep);
    const files = [...images.filter(i => !i.album).map(i => i.file), ...preppedImgs];
    const rawVids = images.flatMap(i => (i.album ? i.videos : []));
    const videos = D.media?.ensure ? await D.media.ensure(uid, rawVids) : rawVids;
    try {
    for (let k = 0; k < files.length; k += 10) {
      if (!stillAllowed(uid, threadId)) break;
      const sources = D.buildAttachmentSources(files.slice(k, k + 10));
      if (!sources.length) continue;
      t.aiSendingUntil = Date.now() + 60000;
      const res = await api.sendMessage({ msg: '', attachments: sources }, threadId, 0);
      rememberSent(res);
      sentImages += sources.length;
    }
    for (const v of videos) {
      if (!stillAllowed(uid, threadId) || !D.media?.sendVideo) break;
      t.aiSendingUntil = Date.now() + 6 * 60000;
      try {
        const r = await D.media.sendVideo(uid, api, threadId, v);
        rememberSent(r.res);
        if (r.res?.msgId) aiSentIds.add(String(r.res.msgId));
        sentImages++;
        if (r.mode !== 'video') addLog({ uid, threadId, name: t.name, action: 'video_as_file', note: 'Gửi video dạng file vì: ' + r.why });
      } catch (e) {
        addLog({ uid, threadId, name: t.name, action: 'error', note: 'Gửi video lỗi: ' + (e?.message || e) });
      }
      t.aiSendingUntil = Date.now() + 30000;
    }
    } finally { D.media?.release?.(uid, [...okImgs, ...preppedImgs, ...videos]); }
  }
  return { sentParts, sentImages };
}

async function doHandoff(uid, api, threadId, myUid, t, { reason, reply, parts, startedAt, customer, readDone }) {
  const auto = D.ai.getAuto(uid);
  const msg = (reply && reply.trim()) || auto.hold_message;
  let sent = false;
  try {
    const r = await deliver(uid, api, threadId, t, reply && reply.trim() && Array.isArray(parts) && parts.length ? parts : splitReply(msg), [], startedAt, { readDone });
    sent = !r.aborted;
    if (sent) pushHistory(uid, t, { from: 'shop', text: msg });
  } catch (e) { console.warn('[AutoReply] gửi tin giữ chân lỗi', e?.message); }
  // AI KHÔNG im lặng sau khi chuyển: khách nhắn tiếp vẫn trả lời bình thường.
  // Chỉ báo màn hình 1 lần cho mỗi lượt "cần xử lý" đang mở (không báo dồn dập).
  const alreadyOpen = handoffs.some(h => h.status === 'open' && h.uid === uid && h.threadId === threadId);
  addHandoff({ uid, threadId, name: t.name, kind: 'handoff', reason, lastText: customer, reply: sent ? msg : '' }, api);
  addLog({ uid, threadId, name: t.name, action: 'handoff', customer, reply: sent ? msg : '', note: reason });
  if (!alreadyOpen) D.notify('Khách cần anh/chị xử lý', `${t.name || 'Khách'}: ${reason}`);
}

async function processThread(uid, api, threadId, myUid) {
  const k = keyOf(uid, threadId);
  if (busy.has(k)) { arm(uid, api, threadId, myUid); return; }
  const t = getThread(uid, threadId);
  if (!t.pending.length) return;
  if (!stillAllowed(uid, threadId)) {
    addLog({ uid, threadId, name: t.name, action: 'skip_paused', customer: t.pending.map(b => b.text).join(' / ').slice(0, 1000), note: D.ai.getAuto(uid).enabled ? 'Anh/chị vừa tự nhắn khách này' : 'Tự trả lời đang tắt' });
    t.pending = []; return;
  }
  if (D.isZaloWebOpen(uid)) {
    // khung chat Zalo Web đang mở -> chờ đóng rồi trả lời (ghi 1 lần)
    if (!t.waitWebLogged) { t.waitWebLogged = true; addLog({ uid, threadId, name: t.name, action: 'skip_paused', note: 'Đang mở khung chat Zalo Web trong tool, AI chờ đóng khung chat rồi trả lời' }); }
    arm(uid, api, threadId, myUid); return;
  }
  t.waitWebLogged = false;
  const auto = D.ai.getAuto(uid);
  // Ban đêm (23h–6h): người thật trả lời chậm hơn -> chờ thêm 1–4 phút (khách nhắn thêm thì gom chung)
  if (auto.night_slow && isNightVN()) {
    if (!t.nightUntil) t.nightUntil = Date.now() + rand(60000, 240000);
    if (Date.now() < t.nightUntil) { arm(uid, api, threadId, myUid, Math.max(1000, t.nightUntil - Date.now())); return; }
  }
  t.nightUntil = 0;
  busy.add(k);
  const startedAt = Date.now();
  const batch = t.pending; t.pending = [];
  const label = b => b.note ? `[${b.kind === 'voice' ? 'ghi âm' : 'ảnh'}: ${b.note}]` : (b.kind === 'voice' || !b.text ? (b.kind === 'sticker' ? '[sticker]' : `[${KIND_LABEL[b.kind] || b.kind}]`) : b.text);
  let customer = batch.map(label).join(' / ').slice(0, 1000);
  try {
    // Chỉ có sticker -> không trả lời
    if (batch.every(b => b.kind === 'sticker')) { addLog({ uid, threadId, name: t.name, action: 'skip_sticker', customer }); return; }
    // Nhắn giống người thật: đánh dấu "đã xem" rồi đọc (thời gian đọc theo độ dài tin), sau đó mới gõ
    let readDone = 0;
    if (auto.human_on) {
      await sleep(rand(600, 2200));
      markSeen(api, uid, threadId);
      const chars = batch.reduce((n, b) => n + (b.kind === 'text' ? String(b.text || '').length : 40), 0);
      readDone = Date.now() + Math.min(8000, 1000 + chars * 35);
    }
    const bk = t.booking;
    const inDeposit = !!(bk && ['cho_coc', 'da_gui_bill'].includes(bk.stage) && Date.now() - (bk.at || 0) < 24 * 3600000);
    const hasConfirmers = !!D.booking?.confirmCfg?.(uid)?.confirmers?.length;
    // Cách cũ (AI không xem được ảnh): khách đang chờ cọc gửi ảnh = bill -> chuyển người xác nhận; còn lại chuyển chủ shop
    const fallbackMedia = async why => {
      const bills = batch.filter(b => b.kind === 'image' && b.urls?.length);
      if (bills.length && inDeposit && hasConfirmers) { await forwardBill(uid, api, threadId, t, bills, startedAt, customer); return; }
      const media = batch.find(b => NEEDS_OWNER.has(b.kind));
      await doHandoff(uid, api, threadId, myUid, t, { reason: `Khách gửi ${KIND_LABEL[media.kind]} (${why})`, reply: '', startedAt, customer, readDone });
    };
    // Ảnh / ghi âm: AI xem & nghe (nếu bật). Video, file, vị trí vẫn chuyển chủ shop.
    const seeable = b => (b.kind === 'image' || b.kind === 'voice') && b.urls?.length;
    const other = batch.find(b => NEEDS_OWNER.has(b.kind) && !(auto.see_media && seeable(b)));
    if (other) { await fallbackMedia('AI chưa xem được'); return; }
    let mediaItems = [];
    if (auto.see_media) {
      const want = [...batch.filter(b => b.kind === 'image' && seeable(b)).slice(-3), ...batch.filter(b => b.kind === 'voice' && seeable(b)).slice(-2)];
      if (want.length) {
        const bufs = await Promise.all(want.map(b => fetchMedia(b.urls, b.kind === 'voice' ? 4 : 20)));
        const prepped = D.ai.prepCustomerMedia(want.map((b, i) => ({ kind: b.kind === 'voice' ? 'audio' : 'image', buf: bufs[i] })));
        if (prepped.some(x => !x)) {
          const bad = want.find((b, i) => !prepped[i]);
          await fallbackMedia(bad.kind === 'voice' ? 'không tải được hoặc AI chưa nghe được định dạng ghi âm này' : 'không tải được ảnh');
          return;
        }
        mediaItems = want.map((item, i) => ({ item, prep: prepped[i] }));
      }
    }
    // Tin cũ đã trôi khỏi khung 60 tin mà chưa vào hồ sơ khách -> cập nhật hồ sơ trước để AI không quên
    const windowStart = t.history.length > HISTORY_SEND ? t.history[t.history.length - HISTORY_SEND].at || 0 : 0;
    if (windowStart && t.history.some(h => (h.at || 0) < windowStart && (h.at || 0) > (t.profileAt || 0))) {
      try { await updateProfile(uid, threadId); } catch {}
    }
    const history = histForAi(t.history.slice(-HISTORY_SEND));
    if (readDone) setTimeout(() => { if (busy.has(k)) typing(api, threadId); }, Math.max(0, readDone - Date.now()));
    else typing(api, threadId);
    const t0 = Date.now();
    const who = await customerInfo(api, uid, t, threadId);
    const ctx = { threadKey: k, media: mediaItems.map(x => x.prep), styleSamples: styleSamples(uid), canReact: auto.human_on };
    let r = await D.ai.replyFor(uid, history, t.sentImages, t.profile || '', who, ctx);
    if (!r.ok && r.retryAfter && r.retryAfter <= 40) { await sleep((r.retryAfter + 1) * 1000); r = await D.ai.replyFor(uid, history, t.sentImages, t.profile || '', who, ctx); }
    const ms = Date.now() - t0;
    if (!r.ok) {
      addLog({ uid, threadId, name: t.name, action: 'error', customer, note: r.error });
      addHandoff({ uid, threadId, name: t.name, kind: 'error', reason: `AI lỗi: ${r.error}`, lastText: customer }, api);
      const last = errNotifyAt.get(uid) || 0;
      if (Date.now() - last > 10 * 60 * 1000) { errNotifyAt.set(uid, Date.now()); D.notify('Trợ lý AI không trả lời được', r.error); }
      return;
    }
    let res = r.result;
    // Ảnh / ghi âm AI đã xem: ghi chú vào lịch sử để lần sau AI vẫn nhớ (không cần gửi lại tệp)
    if (mediaItems.length) {
      for (const n of Array.isArray(res.media_notes) ? res.media_notes : []) {
        const it = mediaItems[(Number(n.index) || 1) - 1]?.item;
        if (!it) continue;
        it.mkind = n.kind;
        if (!n.note) continue;
        it.note = String(n.note).slice(0, 600);
        const h = it.mid ? t.history.find(x => x.mid === it.mid) : null;
        if (h) { h.note = it.note; h.mkind = n.kind; }
      }
      markDirty('t:' + uid);
      customer = batch.map(label).join(' / ').slice(0, 1000);
      // Ảnh chuyển khoản
      const billImgs = mediaItems.filter(x => x.item.kind === 'image' && x.item.mkind === 'chuyen_khoan').map(x => x.item);
      if (billImgs.length || res.bill?.is_bill) {
        const imgs = billImgs.length ? billImgs : mediaItems.filter(x => x.item.kind === 'image').map(x => x.item);
        if (inDeposit && hasConfirmers && imgs.length) { await forwardBill(uid, api, threadId, t, imgs, startedAt, customer, { bill: res.bill }); return; }
        // chưa tới bước chờ cọc / chưa có người xác nhận -> chủ shop kiểm tra (AI đã được dặn không xác nhận đã nhận tiền)
        const bl = res.bill?.is_bill ? res.bill : {};
        res.handoff = true;
        res.handoff_reason = `Khách gửi ảnh chuyển khoản${bl.amount_vnd ? ` ${fmtVnd(bl.amount_vnd)}` : ''}${bl.time ? ` lúc ${bl.time}` : ''} — anh/chị kiểm tra tiền về`;
      }
    }
    // Chống trùng phòng: sắp gửi số tài khoản -> đọc lại lịch mới nhất + khách khác đang giữ chỗ
    const dbl = await guardDouble(uid, t, k, res);
    if (dbl) {
      addLog({ uid, threadId, name: t.name, action: 'double_block', customer, note: `Chặn chốt trùng: ${dbl.note} -> AI mời khách căn khác` });
      const r2 = await D.ai.replyFor(uid, history, t.sentImages, (t.profile || '') + '\n\n' + dbl.prompt, who, { ...ctx, media: undefined });
      if (!r2.ok || (r2.result.booking?.stage === 'cho_coc' && sameUnit(r2.result.booking, res.booking))) {
        await doHandoff(uid, api, threadId, myUid, t, { reason: `Chống trùng phòng: ${dbl.note}. AI chưa đổi được sang căn khác, anh/chị xử lý giúp`, reply: '', startedAt, customer });
        return;
      }
      r = r2; res = r2.result;
      if (t.booking?.stage === 'cho_coc') { t.booking = { ...t.booking, stage: 'tu_van', at: Date.now() }; markDirty('t:' + uid); }
    }
    // Không lộ mã căn nội bộ (nếu AI lỡ viết) + ghi nhớ đơn đặt phòng đang bàn
    res.reply = hideUnitCodes(uid, res.reply);
    if (Array.isArray(res.messages)) res.messages = res.messages.map(x => hideUnitCodes(uid, x)).filter(x => String(x || '').trim());
    rememberBooking(uid, t, res.booking);
    // Không gửi lại ảnh đã gửi cho khách này (máy chủ cũng đã lọc, đây là lớp chặn thứ 2)
    // khách đòi gửi lại / gửi toàn bộ (resend_images) thì được gửi cả ảnh đã gửi
    if (!res.resend_images) r.images = (r.images || []).filter(i => !(t.sentImages || []).includes(i.id));
    // Khách cảm ơn / ok: thả tim / like như người thật (có thể không cần nhắn gì thêm)
    let reacted = false;
    if (auto.human_on && ['heart', 'like'].includes(res.reaction) && res.intent !== 'tan_gau') {
      await sleep(rand(1500, 4000));
      reacted = await react(api, uid, threadId, res.reaction);
      if (reacted && !res.reply && !r.images.length && !res.handoff) {
        addLog({ uid, threadId, name: t.name, action: 'reacted', customer, intent: res.intent, model: r.model, ms, note: res.reaction === 'heart' ? 'Thả tim ❤️ vào tin của khách' : 'Thả like 👍 vào tin của khách' });
        return;
      }
    }
    if (res.intent === 'tan_gau' || (!res.reply && !r.images.length && !res.handoff)) {
      addLog({ uid, threadId, name: t.name, action: 'skip_chitchat', customer, intent: res.intent, model: r.model, ms, note: res.intent === 'tan_gau' ? 'Tán gẫu, không liên quan công việc' : 'Không cần trả lời' });
      return;
    }
    if (isCustomerSignal(res)) { t.custAt = Date.now(); markDirty('t:' + uid); }
    if (isCustomerSignal(res)) tagThread(uid, api, threadId, t, res.booking?.stage === 'da_coc' ? 'booked' : 'customer');
    if (res.handoff) {
      await doHandoff(uid, api, threadId, myUid, t, { reason: res.handoff_reason || 'AI không chắc câu trả lời', reply: res.reply, parts: res.messages, startedAt, customer, readDone });
      return;
    }
    // Máy chủ mới trả về sẵn các tin ngắn (mỗi tin một ý); máy chủ cũ chỉ có reply -> tự tách
    const parts = Array.isArray(res.messages) && res.messages.length ? res.messages.slice(0, 4) : splitReply(res.reply);
    const out = await deliver(uid, api, threadId, t, parts, r.images, startedAt, { readDone });
    if (out.sentParts) pushHistory(uid, t, { from: 'shop', text: parts.slice(0, out.sentParts).join('\n') });
    if (out.sentImages) {
      const ids = r.images.map(i => i.id);
      pushHistory(uid, t, { from: 'shop', text: '', image_ids: ids });
      t.sentImages = [...new Set([...(t.sentImages || []), ...ids])].slice(-300);
      markDirty('t:' + uid);
    }
    addLog({
      uid, threadId, name: t.name, action: out.aborted && !out.sentParts ? 'aborted' : 'replied', customer,
      reply: parts.slice(0, out.sentParts || 0).join('\n'), images: out.sentImages ? r.images.map(i => i.title) : [], image_ids: out.sentImages ? r.images.map(i => i.id) : [],
      intent: res.intent, confidence: res.confidence, model: r.model, ms,
      note: out.aborted ? 'Dừng gửi vì anh/chị vừa nhắn khách hoặc tắt AI' : '',
    });
  } catch (e) {
    addLog({ uid, threadId, name: t.name, action: 'error', customer, note: e?.message || String(e) });
  } finally {
    busy.delete(k);
    if (t.pending.length) arm(uid, api, threadId, myUid);
  }
}

// ---------------------------------------------------------------------
// Chốt phòng: ghi nhớ đơn, ẩn mã căn, chuyển bill cọc, người xác nhận báo "ok" -> tự gửi xác nhận cho khách
// ---------------------------------------------------------------------
const plain = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/\s+/g, ' ').trim();
const escRe = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** AI lỡ viết mã căn (A1504, [mã A1504]) -> thay bằng tên gọi "căn Studio tầng 15 tòa A" */
function hideUnitCodes(uid, text) {
  let s = String(text || '');
  if (!s) return s;
  for (const a of D.booking?.unitAliases?.(uid) || []) {
    if (!a.code) continue;
    s = s.replace(new RegExp(`(?:căn\\s+(?:hộ\\s+)?)?\\[?(?:mã\\s*)?${escRe(a.code)}\\]?`, 'gi'), a.alias);
  }
  return s;
}

/** Lưu đơn đặt phòng AI đang bàn với khách (để nhận ra bill cọc và điền tin xác nhận) */
function rememberBooking(uid, t, b) {
  if (!b || !b.stage || b.stage === 'khong') return;
  const cur = t.booking && Date.now() - (t.booking.at || 0) < 3 * 86400000 ? t.booking : {};
  const next = { ...cur };
  for (const [k, v] of Object.entries(b)) if (v !== '' && v !== 0 && v != null) next[k] = v;
  // đã gửi bill / đã cọc mà AI vẫn đang "chờ cọc" cho cùng đơn -> giữ trạng thái cao hơn
  if (['da_gui_bill', 'da_coc'].includes(cur.stage) && b.stage === 'cho_coc' && (!b.checkin || b.checkin === cur.checkin)) next.stage = cur.stage;
  next.at = Date.now();
  t.booking = next;
  markDirty('t:' + uid);
}

/** Tên Zalo + giới tính của khách (lưu 7 ngày) */
async function customerInfo(api, uid, t, threadId) {
  if (!t.zinfoAt || Date.now() - t.zinfoAt > 7 * 86400000) {
    try {
      const r = await api.getUserInfo(String(threadId));
      const m = r?.changed_profiles || {};
      const p = m[threadId] || m[`${threadId}_0`] || Object.values(m)[0];
      if (p) { t.zname = String(p.displayName || p.zaloName || '').slice(0, 80); t.gender = typeof p.gender === 'number' ? p.gender : undefined; }
    } catch {}
    t.zinfoAt = Date.now();
    markDirty('t:' + uid);
  }
  return { name: t.zname || t.name || '', gender: t.gender };
}

/** Dòng "AI đọc bill" gửi kèm cho người xác nhận: số tiền, giờ, người nhận + so với tiền cọc */
function billCheckLine(bill, b = {}) {
  if (!bill?.is_bill) return '';
  const amt = Number(bill.amount_vnd) || 0;
  const dep = (Number(b.deposit_k) || 0) * 1000;
  const check = !amt || !dep ? '' : Math.abs(amt - dep) < 1000 ? ' — ✅ khớp tiền cọc' : ` — ⚠ KHÁC tiền cọc (cọc cần ${fmtVnd(dep)})`;
  return `🤖 AI đọc bill: ${amt ? fmtVnd(amt) : 'không rõ số tiền'}${bill.time ? ` lúc ${bill.time}` : ''}${bill.to_account ? `, người/TK nhận: ${bill.to_account}` : ''}${bill.content ? `, ND: "${bill.content}"` : ''}${check}. Anh/chị vẫn kiểm tra tài khoản trước khi trả lời "ok".`;
}
const fmtK = n => (Number(n) >= 1000 ? `${(Number(n) / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 3 })} triệu` : `${Number(n) || 0}k`);
function fillTemplate(tpl, b = {}, uid) {
  const loc = (D.booking?.unitAliases?.(uid) || []).find(a => a.code === b.unit_code);
  const toa = b.building || (loc?.location || '').replace(/^tầng \d+\s*/, '') || '';
  const map = {
    ngay_nhan: b.checkin || '', ngay_tra: b.checkout || '', toa_nha: toa, ten_can: b.unit_name || loc?.alias || '',
    so_dem: b.nights ? String(b.nights) : '', so_nguoi: b.guests ? String(b.guests) : '', gio_den: b.arrival || '',
    tong_tien: b.total_k ? fmtK(b.total_k) : '', tien_coc: b.deposit_k ? fmtK(b.deposit_k) : '',
  };
  return String(tpl || '').replace(/\{(\w+)\}/g, (all, k) => (k in map ? map[k] : all)).replace(/\s+([,.])/g, '$1').replace(/ {2,}/g, ' ').trim();
}

/** Tải ảnh bill khách gửi về máy (để gửi lại cho người xác nhận) */
async function downloadImage(urls, dest) {
  for (const url of urls || []) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 45000);
    try {
      const r = await fetch(url, { signal: ac.signal, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36', Referer: 'https://chat.zalo.me/' } });
      if (!r.ok) continue;
      const buf = Buffer.from(await r.arrayBuffer());
      if (!buf.length || buf.length > 30 * 1024 * 1024) continue;
      const ext = buf[0] === 0x89 ? 'png' : buf[0] === 0x47 ? 'gif' : buf.slice(8, 12).toString() === 'WEBP' ? 'webp' : 'jpg';
      const file = `${dest}.${ext}`;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, buf);
      return file;
    } catch {} finally { clearTimeout(timer); }
  }
  return '';
}
const sentIdsOf = res => [res?.message?.msgId, ...(Array.isArray(res?.attachment) ? res.attachment.map(a => a?.msgId) : [])].filter(Boolean).map(String);

async function forwardBill(uid, api, threadId, t, bills, startedAt, customer, opts = {}) {
  const cc = D.booking.confirmCfg(uid);
  const b = t.booking || {};
  // 1) Nhắn khách chờ kiểm tra
  try {
    const out = await deliver(uid, api, threadId, t, splitReply(cc.billHold), [], startedAt);
    if (out.sentParts) pushHistory(uid, t, { from: 'shop', text: cc.billHold });
  } catch (e) { console.warn('[AutoReply] nhắn khách chờ kiểm tra bill lỗi', e?.message); }
  // 2) Tải ảnh bill
  const dir = path.join(DIR, 'bills', String(uid));
  const files = [];
  for (let i = 0; i < bills.length; i++) {
    const f = await downloadImage(bills[i].urls, path.join(dir, `${Date.now()}_${threadId}_${i + 1}`));
    if (f) files.push(f);
  }
  // 3) Gửi tóm tắt + ảnh cho người xác nhận
  const loc = (D.booking.unitAliases?.(uid) || []).find(a => a.code === b.unit_code);
  const summary = [
    '📩 BILL ĐẶT CỌC CẦN KIỂM TRA',
    `Khách: ${t.zname || t.name || threadId}`,
    `Căn: ${b.unit_name || loc?.alias || '?'}${b.unit_code ? ` (mã ${b.unit_code})` : ''}${b.building ? ` - ${b.building}` : ''}`,
    `Nhận phòng: ${b.checkin || '?'} → Trả phòng: ${b.checkout || '?'}${b.nights ? ` (${b.nights} đêm)` : ''}${b.guests ? `, ${b.guests} người` : ''}${b.arrival ? `, đến khoảng ${b.arrival}` : ''}`,
    `Tổng tiền: ${b.total_k ? fmtK(b.total_k) : '?'} | Tiền cọc: ${b.deposit_k ? fmtK(b.deposit_k) : '?'}`,
    customer && !/^\[/.test(customer) ? `Khách nhắn: "${customer.slice(0, 200)}"` : '',
    files.length ? '' : '(Không tải được ảnh bill, vào Zalo xem ảnh khách gửi)',
    billCheckLine(opts.bill, b),
    '👉 Tiền về rồi thì TRẢ LỜI tin này: "ok" hoặc "đã nhận" -> tool tự nhắn xác nhận cho khách. Chưa thấy tiền thì trả lời "chưa nhận".',
    b.unit_code && b.checkin ? (D.booking.usesMaster?.(uid) ? `Trả lời "ok" xong tool tự tô đỏ căn ${b.unit_code} từ đêm ${b.checkin}${b.nights ? ` (${b.nights} đêm)` : ''} trên sheet chuẩn.` : `Nhớ tô đỏ lịch căn ${b.unit_code} từ đêm ${b.checkin}${b.nights ? ` (${b.nights} đêm)` : ''}.`) : '',
  ].filter(Boolean).join('\n');
  const sentTo = [], ids = [], errs = [];
  for (const cf of cc.confirmers) {
    try {
      const r1 = await api.sendMessage({ msg: summary }, String(cf.uid), 0);
      rememberSent(r1); ids.push(...sentIdsOf(r1));
      const sources = files.length ? D.buildAttachmentSources(files) : [];
      if (sources.length) { const r2 = await api.sendMessage({ msg: '', attachments: sources }, String(cf.uid), 0); rememberSent(r2); ids.push(...sentIdsOf(r2)); }
      sentTo.push(String(cf.uid));
    } catch (e) { errs.push(`${cf.name || cf.uid}: ${e?.message || e}`); }
  }
  if (!sentTo.length) {
    addHandoff({ uid, threadId, name: t.name, kind: 'deposit', reason: `Khách gửi bill cọc nhưng không chuyển được cho người xác nhận (${errs.join('; ') || 'lỗi'})`, lastText: customer });
    D.notify('Khách gửi bill đặt cọc', `${t.name || 'Khách'}: không chuyển được bill, anh/chị kiểm tra giúp`);
    addLog({ uid, threadId, name: t.name, action: 'error', customer, note: 'Chuyển bill cọc lỗi: ' + errs.join('; ') });
    return;
  }
  deposits.push({ id: newId(), uid, threadId, name: t.zname || t.name || '', confirmers: sentTo, sentIds: ids, booking: { ...b }, files, at: Date.now(), status: 'waiting' });
  if (deposits.length > 500) deposits = deposits.slice(-500);
  t.booking = { ...b, stage: 'da_gui_bill', at: Date.now() };
  markDirty('deposits'); markDirty('t:' + uid);
  tagThread(uid, api, threadId, t, 'customer');
  addLog({ uid, threadId, name: t.name, action: 'bill_forwarded', customer, note: `Đã chuyển bill cọc cho ${cc.confirmers.filter(c => sentTo.includes(String(c.uid))).map(c => c.name || c.uid).join(', ')}${errs.length ? ` (lỗi: ${errs.join('; ')})` : ''}` });
  D.notify('Khách gửi bill đặt cọc', `${t.name || 'Khách'}: đã chuyển cho người xác nhận`);
  D.broadcast('ai:auto-log', { kind: 'deposit', uid, threadId });
}

const POSITIVE = /(^|[\s,.!])(ok|oke|okay|okie|oki|okela|da nhan|nhan roi|nhan duoc|nhan du|co roi|ve roi|tien ve|xong|done|chuan|dung roi|ting ting|xac nhan|confirmed?)([\s,.!]|$)|👍|✅|👌/;
const NEGATIVE = /(chua|khong thay|ko thay|k thay|kh thay|khong co|ko co|sai|thieu|khong nhan|ko nhan)/;
async function onConfirmerMessage(uid, api, m, threadId) {
  if (m?.isSelf) return;
  const info = classify(m);
  const txt = plain(info.text);
  if (!txt) return;
  if (CANCEL.test(txt)) {
    const q0 = m?.data?.quote || {};
    const qs = [q0.globalMsgId, q0.msgId, q0.cliMsgId].filter(Boolean).map(String);
    const cand = deposits.filter(d => d.uid === uid && ['waiting', 'confirmed'].includes(d.status) && d.confirmers.includes(String(threadId)) && Date.now() - (d.doneAt || d.at) < 60 * 86400000);
    const tg = qs.length ? cand.find(d => [...(d.sentIds || []), ...(d.doneIds || [])].some(id => qs.includes(id))) : null;
    if (tg) { await cancelDeposit(uid, api, tg, threadId, info.text); return; }
    if (cand.length) {
      const r = await api.sendMessage({ msg: 'Muốn hủy đơn nào thì bấm "Trả lời" vào tin "Đã gửi xác nhận cọc" (hoặc tin BILL) của khách đó rồi nhắn "hủy" giúp mình nhé.' }, String(threadId), 0).catch(() => null);
      rememberSent(r);
    }
    return;
  }
  const neg = NEGATIVE.test(txt), pos = !neg && POSITIVE.test(txt);
  if (!neg && !pos) return;
  const waiting = deposits.filter(d => d.uid === uid && d.status === 'waiting' && d.confirmers.includes(String(threadId)) && Date.now() - d.at < 3 * 86400000);
  if (!waiting.length) return;
  const q = m?.data?.quote || {};
  const qids = [q.globalMsgId, q.msgId, q.cliMsgId].filter(Boolean).map(String);
  if (qids.some(id => alertIds.has(id))) return; // trả lời vào tin báo việc, không phải tin bill
  let target = qids.length ? waiting.find(d => d.sentIds.some(id => qids.includes(id))) : null;
  if (!target) {
    // tin báo việc gửi sau bill: "ok" không trả lời vào đâu có thể là cho tin báo -> bắt trả lời đúng vào tin bill
    const lastAlert = alertAt.get(`${uid}|${threadId}`) || 0;
    if (waiting.length === 1 && lastAlert > waiting[0].at) {
      const r = await api.sendMessage({ msg: `Bạn bấm "Trả lời" vào đúng tin BILL của khách ${waiting[0].name || ''} rồi nhắn "ok" giúp mình nhé (để không lẫn với tin báo việc).` }, String(threadId), 0).catch(() => null);
      rememberSent(r);
      return;
    }
    if (waiting.length === 1) target = waiting[0];
    else {
      const r = await api.sendMessage({ msg: `Đang có ${waiting.length} bill cọc chờ xác nhận (${waiting.map(d => d.name || 'khách').join(', ')}). Bạn bấm "Trả lời" vào đúng tin bill rồi nhắn "ok" giúp mình nhé.` }, String(threadId), 0).catch(() => null);
      rememberSent(r);
      return;
    }
  }
  const ct = getThread(uid, target.threadId);
  if (neg) {
    target.status = 'rejected'; target.doneAt = Date.now(); target.by = String(threadId);
    markDirty('deposits');
    addHandoff({ uid, threadId: target.threadId, name: ct.name, kind: 'deposit', reason: `Người xác nhận báo CHƯA nhận được tiền cọc ("${info.text.slice(0, 100)}")`, lastText: '' });
    D.notify('Chưa nhận được tiền cọc', `${ct.name || 'Khách'}: người xác nhận báo chưa thấy tiền`);
    addLog({ uid, threadId: target.threadId, name: ct.name, action: 'deposit_rejected', note: `Người xác nhận: "${info.text.slice(0, 100)}"` });
    const r = await api.sendMessage({ msg: `Ok, mình CHƯA xác nhận cho khách ${target.name || ''}. Chủ tài khoản sẽ xử lý tiếp.` }, String(threadId), 0).catch(() => null);
    rememberSent(r);
    return;
  }
  const cc = D.booking.confirmCfg(uid);
  const msg = fillTemplate(cc.confirmTemplate, target.booking, uid);
  try {
    await sendText(uid, api, target.threadId, ct, msg);
  } catch (e) {
    addLog({ uid, threadId: target.threadId, name: ct.name, action: 'error', note: 'Gửi tin xác nhận cọc lỗi: ' + (e?.message || e) });
    const r = await api.sendMessage({ msg: `Mình chưa gửi được tin xác nhận cho khách ${target.name || ''} (lỗi Zalo). Bạn nhắn khách giúp mình nhé.` }, String(threadId), 0).catch(() => null);
    rememberSent(r);
    return;
  }
  pushHistory(uid, ct, { from: 'shop', text: msg });
  target.status = 'confirmed'; target.doneAt = Date.now(); target.by = String(threadId);
  ct.booking = { ...(ct.booking || target.booking), stage: 'da_coc', at: Date.now() };
  for (const h of handoffs) if (h.status === 'open' && h.uid === uid && h.threadId === target.threadId && h.kind === 'deposit') { h.status = 'done'; h.doneAt = Date.now(); h.doneBy = 'deposit_confirmed'; }
  markDirty('deposits'); markDirty('handoffs'); markDirty('t:' + uid);
  // Thẻ Zalo: chuyển khách sang thẻ "Đã cọc" (nếu đã chọn), chưa chọn thì đảm bảo có thẻ "Khách hàng"
  await tagThread(uid, api, target.threadId, ct, D.ai.getAuto(uid).label_booked ? 'booked' : 'customer');
  // Sheet chuẩn: ghi sổ + tô đỏ căn đã cọc
  let sheetNote = '';
  try {
    const sr = await D.booking.markBooked?.(uid, target, D.accountName?.(uid) || '');
    if (sr) {
      target.sheet = sr; markDirty('deposits');
      if (sr.ok && !sr.duplicate) sheetNote = `
🟥 Đã tô đỏ căn ${sr.code} (${sr.building}) ${sr.painted} đêm từ ${sr.checkin.split('-').reverse().join('/')} trên sheet chuẩn${sr.missing?.length ? ` — chưa có lịch các ngày ${sr.missing.join(', ')}, tô tay giúp mình` : ''}. Nhớ tô cả sheet gốc của tòa nhé.`;
      else if (!sr.ok) sheetNote = `
⚠️ Chưa tô được sheet chuẩn (${sr.error}). Bạn tô tay giúp mình nhé.`;
    }
  } catch (e) { sheetNote = `
⚠️ Chưa tô được sheet chuẩn (${e?.message || e}). Bạn tô tay giúp mình nhé.`; }
  addLog({ uid, threadId: target.threadId, name: ct.name, action: 'deposit_confirmed', reply: msg, note: 'Người xác nhận báo đã nhận cọc -> đã gửi xác nhận cho khách' + (sheetNote ? ' |' + sheetNote.replace(/\s+/g, ' ') : '') });
  D.notify('Đã xác nhận cọc', `${ct.name || 'Khách'}: đã gửi tin xác nhận`);
  const r = await api.sendMessage({ msg: `Đã gửi xác nhận cọc cho khách ${target.name || ''} ✅${sheetNote}\n(Khách hủy thì trả lời tin này: "hủy")` }, String(threadId), 0).catch(() => null);
  rememberSent(r);
  target.doneIds = sentIdsOf(r); markDirty('deposits');
}
function getDeposits({ uid, limit = 100 } = {}) {
  return deposits.filter(d => !uid || d.uid === String(uid)).slice(-limit).reverse().map(({ files, ...d }) => d);
}

// ---------------------------------------------------------------------
// Dành cho giao diện
// ---------------------------------------------------------------------
function getLogs({ uid, limit = 300 } = {}) {
  const list = uid ? logs.filter(l => l.uid === String(uid)) : logs;
  return list.slice(-limit).reverse();
}
function getHandoffs({ uid, all = false } = {}) {
  let list = handoffs;
  if (uid) list = list.filter(h => h.uid === String(uid));
  if (!all) list = list.filter(h => h.status === 'open');
  return list.slice(-300).reverse();
}
function resolveHandoff(id) {
  const h = handoffs.find(x => x.id === id);
  if (!h) return false;
  h.status = 'done'; h.doneAt = Date.now(); h.doneBy = 'manual';
  // đã xử lý xong -> AI trả lời lại khách này ngay (trừ khi chủ shop đang tự chat)
  const t = getThread(h.uid, h.threadId);
  if (t.pauseReason === 'handoff') { t.pausedUntil = 0; t.pauseReason = ''; markDirty('t:' + h.uid); }
  markDirty('handoffs');
  D.broadcast('ai:auto-handoff', { open: handoffs.filter(x => x.status === 'open').length });
  return true;
}
function resumeThread(uid, threadId) {
  const t = getThread(String(uid), String(threadId));
  t.pausedUntil = 0; t.pauseReason = '';
  markDirty('t:' + uid);
  return true;
}
function pausedThreads(uid) {
  loadThreads(String(uid));
  const out = [];
  for (const [k, v] of threads) {
    if (!k.startsWith(uid + '|') || !v || typeof v !== 'object') continue;
    if ((v.pausedUntil || 0) > Date.now()) out.push({ threadId: k.slice(String(uid).length + 1), name: v.name, until: v.pausedUntil, reason: v.pauseReason });
  }
  return out;
}
function openCount() { return handoffs.filter(h => h.status === 'open').length; }

// Mở lại app / bộ nghe kết nối lại (sau khi lấy bù tin): khách nhắn lúc app tắt mà chưa ai trả lời
// - trong thời gian trả lời bù (mặc định 12 tiếng): AI trả lời LẦN LƯỢT từng khách (ai nhắn trước trả lời trước), cách nhau ~35–50 giây
// - cũ hơn: đưa vào "Cần anh/chị xử lý" (+ nhắn Zalo người xác nhận), mỗi tin chỉ báo 1 lần
function resumePending(uid, api, myUid) {
  uid = String(uid);
  const auto = D.ai.getAuto(uid);
  if (!auto.enabled) return 0;
  const win = catchMs(uid);
  loadThreads(uid);
  const list = [];
  for (const [k, t] of threads) {
    if (!k.startsWith(uid + '|') || !t || !Array.isArray(t.history) || !t.history.length) continue;
    if (busy.has(k) || timers.has(k) || catchQueue.has(k) || Date.now() < (t.pausedUntil || 0)) continue;
    let i = t.history.length;
    while (i > 0 && t.history[i - 1].from === 'customer') i--;
    if (i === t.history.length) continue; // tin cuối là của shop: đã trả lời
    const tail = t.history.slice(i).filter(h => h.kind !== 'system');
    if (!tail.length) continue;
    if (D.getOptOutUids().includes(t.threadId) || auto.excluded.includes(t.threadId)) continue;
    if (D.booking?.isConfirmer?.(uid, t.threadId)) continue;
    const waiting = tail.filter(h => Date.now() - (h.at || 0) < win);
    if (!waiting.length) {
      const last = tail[tail.length - 1], lastAt = last.at || 0;
      if (lastAt && Date.now() - lastAt < 7 * 86400000 && t.oldNotified !== lastAt) {
        t.oldNotified = lastAt; markDirty('t:' + uid);
        addLog({ uid, threadId: t.threadId, name: t.name, action: 'skip_old', customer: last.text || '' });
        addHandoff({ uid, threadId: t.threadId, name: t.name, kind: 'old', reason: `Tin nhắn cũ hơn ${hoursLabel(win)} (quá thời gian AI trả lời bù)`, lastText: last.text || `[${KIND_LABEL[last.kind] || last.kind || 'tin'}]` }, api);
      }
      continue;
    }
    list.push({ k, t, waiting, firstAt: waiting[0].at || 0 });
  }
  list.sort((a, b) => a.firstAt - b.firstAt); // ai nhắn trước trả lời trước
  // trả lời xong khách này mới chờ ~35–50 giây rồi sang khách sau (không gửi dồn)
  const queue = list.map(({ k, t, waiting }) => { t.pending = waiting.map(h => ({ kind: h.kind || 'text', text: h.text || '', at: h.at, mid: h.mid, urls: h.urls })); catchQueue.add(k); return { k, tid: t.threadId }; });
  if (queue.length) (async () => {
    await sleep(GATHER_MS);
    for (let i = 0; i < queue.length; i++) {
      const { k, tid } = queue[i];
      catchQueue.delete(k);
      if (!getThread(uid, tid).pending.length) continue; // khách nhắn thêm -> đã được trả lời theo đường thường
      await processThread(uid, api, tid, myUid).catch(e => console.warn('[AutoReply] lỗi xử lý', e?.message || e));
      if (i < queue.length - 1) await sleep(CATCHUP_GAP_MS + Math.floor(Math.random() * 15000));
    }
  })();
  if (list.length) {
    console.log(`[AutoReply] UID ${uid}: trả lời bù ${list.length} khách đang chờ (lần lượt, khoảng ${Math.ceil(list.length * 70000 / 60000)} phút)`);
    addLog({ uid, threadId: '', name: '', action: 'catchup', note: `Trả lời bù ${list.length} khách nhắn lúc app tắt (trong ${hoursLabel(win)} gần nhất), lần lượt từng khách` });
  }
  return list.length;
}

// Danh sách khách + hồ sơ (cho giao diện)
function getProfiles(uid) {
  uid = String(uid);
  loadThreads(uid);
  const out = [];
  for (const [k, v] of threads) {
    if (!k.startsWith(uid + '|') || !v || typeof v !== 'object' || !Array.isArray(v.history)) continue;
    const last = v.history[v.history.length - 1];
    out.push({
      threadId: k.slice(uid.length + 1), name: v.name || '', profile: v.profile || '', profileUpdatedAt: v.profileUpdatedAt || 0,
      messages: v.history.length, lastAt: last?.at || 0, lastText: String(last?.text || '').slice(0, 120), lastFrom: last?.from || '',
      pending: (last?.at || 0) > (v.profileAt || 0),
    });
  }
  return out.sort((a, b) => b.lastAt - a.lastAt);
}
function saveProfile(uid, threadId, text) {
  const t = getThread(String(uid), String(threadId));
  t.profile = String(text || '').slice(0, 3000);
  t.profileUpdatedAt = Date.now();
  markDirty('t:' + uid);
  return true;
}
function getHistory(uid, threadId) {
  const t = getThread(String(uid), String(threadId));
  return t.history.slice(-HISTORY_KEEP);
}

module.exports = { getDeposits, tagPastCustomers, tickSchedule, buildReport, _test: { hideUnitCodes, fillTemplate, rememberBooking, POSITIVE, NEGATIVE, plain }, init, onMessage, mergeOld, resumePending, updateProfile, getProfiles, saveProfile, getHistory, getLogs, getHandoffs, resolveHandoff, resumeThread, pausedThreads, openCount, flush, splitReply, classify };
