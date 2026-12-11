// Trợ lý AI - Giai đoạn 1: kho tài liệu + kho ảnh riêng cho từng tài khoản Zalo, và chat thử.
// Dữ liệu nằm trên máy: <gốc>/data/ai_kb/<uid>/kb.json (mã hoá bằng vault) và thư mục images/.
// Gọi AI qua máy chủ bản quyền (license.aiApi); app không giữ khoá AI.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { nativeImage } = require('electron');

let ROOT = '';
let vault = null;
let license = null;

const MAX_IMAGES = 200;
const MAX_SIDE = 1600;      // ảnh lưu trong kho: cạnh dài tối đa
const AI_SIDE = 1280;       // ảnh gửi AI mô tả
const THUMB = 220;
const KB_FIELDS = ['shop_name', 'tone', 'about', 'products', 'faq', 'policies', 'notes'];
const MAX_FIELD = 150000;

// Lịch phòng trống (booking.cjs) gắn vào kho tài liệu khi AI trả lời
let availabilityProvider = null;
function setAvailabilityProvider(fn) { availabilityProvider = fn; }
let processProvider = null;
function setProcessProvider(fn) { processProvider = fn; }
function processFor(uid) { try { return processProvider ? String(processProvider(uid) || '') : ''; } catch { return ''; } }
// Kho ảnh/video theo thư mục (media.cjs): album = 1 "ảnh" trong danh sách gửi AI
let mediaProvider = null;
function setMediaProvider(p) { mediaProvider = p; }
function albumsFor(uid) { try { return mediaProvider ? mediaProvider.catalog(uid) || [] : []; } catch { return []; } }
function catalogFor(uid, data) {
  const kb = data.images.map(i => ({ id: i.id, title: i.title, description: i.description, tags: i.tags, send_when: i.send_when }));
  return [...albumsFor(uid).slice(0, Math.max(0, 200 - kb.length)), ...kb];
}
/** mã AI chọn -> [{ id, title, file }] (ảnh trong kho) hoặc [{ id, title, album: true, images: [...], videos: [...] }] */
function pickMedia(uid, data, ids, all) {
  return (ids || []).map(id => {
    const i = data.images.find(x => x.id === id);
    if (i) return { id: i.id, title: i.title, file: path.join(imgDir(uid), i.file) };
    try { return mediaProvider ? mediaProvider.resolve(uid, id, { all }) : null; } catch { return null; }
  }).filter(Boolean);
}
async function availabilityFor(uid, ctx) { try { return availabilityProvider ? String(await availabilityProvider(uid, ctx || {}) || '') : ''; } catch { return ''; } }

function init(storageRoot, deps) {
  ROOT = path.join(storageRoot, 'data', 'ai_kb');
  vault = deps.vault;
  license = deps.license;
}

function safeUid(uid) {
  const s = String(uid || '').replace(/^zacc-/, '');
  if (!/^\d{3,25}$/.test(s)) throw new Error('Mã tài khoản Zalo không hợp lệ');
  return s;
}
const dirOf = uid => path.join(ROOT, safeUid(uid));
const kbFile = uid => path.join(dirOf(uid), 'kb.json');
const imgDir = uid => path.join(dirOf(uid), 'images');

function emptyKb() {
  return {
    v: 1,
    kb: Object.fromEntries(KB_FIELDS.map(k => [k, ''])),
    images: [],
    settings: { enabled: false, mode: 'suggest' },
    updated_at: 0,
  };
}

function load(uid) {
  const f = kbFile(uid);
  if (!fs.existsSync(f)) return emptyKb();
  try {
    const d = JSON.parse(vault.readText(f));
    const base = emptyKb();
    return { ...base, ...d, kb: { ...base.kb, ...(d.kb || {}) }, images: Array.isArray(d.images) ? d.images : [], settings: { ...base.settings, ...(d.settings || {}) } };
  } catch (e) {
    console.warn('[AI] không đọc được kho', uid, e?.message);
    return emptyKb();
  }
}

function save(uid, data) {
  data.updated_at = Date.now();
  vault.writeText(kbFile(uid), JSON.stringify(data));
}

// Ảnh nhỏ để hiện trên giao diện (cache trong bộ nhớ)
const thumbCache = new Map();
function thumb(uid, img) {
  const key = `${uid}/${img.file}/${img.updated_at || 0}`;
  if (thumbCache.has(key)) return thumbCache.get(key);
  let url = '';
  try {
    const ni = nativeImage.createFromPath(path.join(imgDir(uid), img.file));
    if (!ni.isEmpty()) url = ni.resize({ width: THUMB, quality: 'good' }).toDataURL();
  } catch {}
  if (thumbCache.size > 600) thumbCache.clear();
  thumbCache.set(key, url);
  return url;
}

function view(uid, data) {
  return {
    uid: safeUid(uid),
    kb: data.kb,
    settings: data.settings,
    updated_at: data.updated_at,
    images: data.images.map(i => ({ ...i, thumb: thumb(uid, i) })),
  };
}

function resizeTo(ni, side) {
  const { width, height } = ni.getSize();
  if (Math.max(width, height) <= side) return ni;
  return width >= height ? ni.resize({ width: side, quality: 'best' }) : ni.resize({ height: side, quality: 'best' });
}

function shopHint(data) {
  return [data.kb.shop_name, String(data.kb.about || '').slice(0, 200)].filter(Boolean).join(' - ');
}

async function describe(uid, data, img) {
  const ni = nativeImage.createFromPath(path.join(imgDir(uid), img.file));
  if (ni.isEmpty()) return { error: 'Không mở được ảnh.' };
  const b64 = resizeTo(ni, AI_SIDE).toJPEG(85).toString('base64');
  const r = await license.aiApi('/api/ai/describe', { image_b64: b64, media_type: 'image/jpeg', hint: img.note || '', shop_hint: shopHint(data) });
  if (r.httpStatus !== 200 || !r.data?.ok) return { error: r.data?.error || `Máy chủ lỗi (${r.httpStatus})`, usage: r.data?.usage };
  return { result: r.data.result, usage: r.data.usage };
}

// ---------------------------------------------------------------------
// Các thao tác cho giao diện
// ---------------------------------------------------------------------
function getKb(uid) {
  return view(uid, load(uid));
}

function saveKb(uid, patch) {
  const data = load(uid);
  if (patch?.kb) for (const k of KB_FIELDS) if (typeof patch.kb[k] === 'string') data.kb[k] = patch.kb[k].slice(0, MAX_FIELD);
  if (patch?.settings) {
    if (typeof patch.settings.enabled === 'boolean') data.settings.enabled = patch.settings.enabled;
    if (['auto', 'approve', 'suggest'].includes(patch.settings.mode)) data.settings.mode = patch.settings.mode;
  }
  save(uid, data);
  return view(uid, data);
}

/** Thêm ảnh vào kho (đường dẫn do hộp chọn file của app trả về). autoDescribe: cho AI mô tả luôn */
async function addImages(uid, files, { autoDescribe = true, onProgress } = {}) {
  const data = load(uid);
  fs.mkdirSync(imgDir(uid), { recursive: true });
  const added = [];
  const errors = [];
  let usage = null;
  for (const [n, file] of (files || []).entries()) {
    onProgress?.({ done: n, total: files.length });
    if (data.images.length >= MAX_IMAGES) { errors.push(`Kho đã đủ ${MAX_IMAGES} ảnh.`); break; }
    const ni = nativeImage.createFromPath(file);
    if (ni.isEmpty()) { errors.push(`${path.basename(file)}: không đọc được (chỉ nhận JPG, PNG).`); continue; }
    const id = 'img_' + crypto.randomBytes(5).toString('hex');
    const isPng = /\.png$/i.test(file);
    const out = resizeTo(ni, MAX_SIDE);
    const name = id + (isPng ? '.png' : '.jpg');
    fs.writeFileSync(path.join(imgDir(uid), name), isPng ? out.toPNG() : out.toJPEG(88));
    const base = path.basename(file).replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
    const img = { id, file: name, title: base.slice(0, 120) || 'Ảnh', description: '', tags: [], send_when: '', note: '', source_name: path.basename(file), created_at: Date.now(), updated_at: Date.now(), described: false };
    if (autoDescribe) {
      const d = await describe(uid, data, img);
      if (d.usage) usage = d.usage;
      if (d.result) Object.assign(img, { title: d.result.title || img.title, description: d.result.description, tags: d.result.tags || [], send_when: d.result.send_when || '', described: true });
      else errors.push(`${path.basename(file)}: AI chưa mô tả được (${d.error}). Anh/chị có thể tự nhập mô tả.`);
    }
    data.images.push(img);
    added.push(img.id);
    save(uid, data); // lưu sau mỗi ảnh để không mất nếu đóng app giữa chừng
  }
  onProgress?.({ done: (files || []).length, total: (files || []).length });
  return { ...view(uid, data), added, errors, usage };
}

async function redescribe(uid, id) {
  const data = load(uid);
  const img = data.images.find(i => i.id === id);
  if (!img) throw new Error('Không tìm thấy ảnh');
  const d = await describe(uid, data, img);
  if (d.result) {
    Object.assign(img, { title: d.result.title || img.title, description: d.result.description, tags: d.result.tags || [], send_when: d.result.send_when || '', described: true, updated_at: Date.now() });
    save(uid, data);
  }
  return { ...view(uid, data), error: d.error || '', usage: d.usage || null };
}

function updateImage(uid, id, patch) {
  const data = load(uid);
  const img = data.images.find(i => i.id === id);
  if (!img) throw new Error('Không tìm thấy ảnh');
  if (typeof patch.title === 'string') img.title = patch.title.slice(0, 120);
  if (typeof patch.description === 'string') img.description = patch.description.slice(0, 600);
  if (typeof patch.send_when === 'string') img.send_when = patch.send_when.slice(0, 200);
  if (typeof patch.note === 'string') img.note = patch.note.slice(0, 300);
  if (Array.isArray(patch.tags)) img.tags = patch.tags.map(t => String(t).trim().slice(0, 40)).filter(Boolean).slice(0, 15);
  img.updated_at = Date.now();
  save(uid, data);
  return view(uid, data);
}

function deleteImage(uid, id) {
  const data = load(uid);
  const img = data.images.find(i => i.id === id);
  if (img) {
    try { fs.unlinkSync(path.join(imgDir(uid), img.file)); } catch {}
    data.images = data.images.filter(i => i.id !== id);
    save(uid, data);
  }
  return view(uid, data);
}

/** Chép kho từ tài khoản này sang tài khoản khác (ghi đè kho đích) */
function copyKb(fromUid, toUid) {
  const src = load(fromUid);
  if (safeUid(fromUid) === safeUid(toUid)) throw new Error('Hai tài khoản giống nhau');
  const dst = load(toUid);
  for (const i of dst.images) { try { fs.unlinkSync(path.join(imgDir(toUid), i.file)); } catch {} }
  fs.mkdirSync(imgDir(toUid), { recursive: true });
  const images = [];
  for (const i of src.images) {
    try {
      fs.copyFileSync(path.join(imgDir(fromUid), i.file), path.join(imgDir(toUid), i.file));
      images.push({ ...i });
    } catch {}
  }
  const out = { ...emptyKb(), kb: { ...src.kb }, images, settings: { ...dst.settings } };
  save(toUid, out);
  return view(toUid, out);
}

/** Danh sách tài khoản đã có kho (để hiện "đã có tài liệu" trong ô chọn) */
function summary() {
  const out = {};
  try {
    for (const d of fs.readdirSync(ROOT)) {
      if (!/^\d+$/.test(d)) continue;
      const data = load(d);
      const filled = KB_FIELDS.filter(k => String(data.kb[k] || '').trim()).length;
      out[d] = { fields: filled, images: data.images.length, enabled: !!data.settings.enabled, mode: data.settings.mode };
    }
  } catch {}
  return out;
}

/**
 * Chat thử: history = [{ from: 'customer'|'shop', text, image_ids? }]
 * Trả về câu trả lời AI soạn + ảnh AI chọn (kèm ảnh nhỏ) - KHÔNG gửi gì cho ai.
 */
// ---------------------------------------------------------------------
// Ảnh / ghi âm khách gửi -> chuẩn bị gửi AI xem/nghe
// ---------------------------------------------------------------------
const AUDIO_MAX = 4 * 1024 * 1024;
/** Nhận dạng định dạng ghi âm theo vài byte đầu ('' = AI không nghe được, vd AMR) */
function audioMime(buf) {
  if (!buf || buf.length < 12) return '';
  const head = n => buf.slice(0, n).toString('latin1');
  if (head(5) === '#!AMR') return '';
  if (buf.slice(4, 8).toString('latin1') === 'ftyp') return 'audio/mp4';
  if (head(4) === 'OggS') return 'audio/ogg';
  if (head(4) === 'RIFF') return 'audio/wav';
  if (head(3) === 'ID3') return 'audio/mpeg';
  if (buf[0] === 0x1A && buf[1] === 0x45 && buf[2] === 0xDF && buf[3] === 0xA3) return 'audio/webm';
  if (buf[0] === 0xFF && (buf[1] & 0xF6) === 0xF0) return 'audio/aac';
  if (buf[0] === 0xFF && (buf[1] & 0xE0) === 0xE0) return 'audio/mpeg';
  return '';
}
/** [{ kind: 'image'|'audio', buf }] -> [{ kind, mime, data(base64) } | null]. Ảnh thu nhỏ 1280px JPEG. */
function prepCustomerMedia(items) {
  return (items || []).map(it => {
    try {
      if (!it?.buf?.length) return null;
      if (it.kind === 'image') {
        const ni = nativeImage.createFromBuffer(it.buf);
        if (ni.isEmpty()) return null;
        return { kind: 'image', mime: 'image/jpeg', data: resizeTo(ni, AI_SIDE).toJPEG(80).toString('base64') };
      }
      const mime = audioMime(it.buf);
      return mime && it.buf.length <= AUDIO_MAX ? { kind: 'audio', mime, data: it.buf.toString('base64') } : null;
    } catch { return null; }
  });
}

async function testReply(uid, history) {
  const data = load(uid);
  const msgs = (Array.isArray(history) ? history : []).slice(-30).map(m => ({
    from: m.from === 'shop' ? 'shop' : 'customer',
    text: String(m.text || '').slice(0, 2000),
    image_ids: Array.isArray(m.image_ids) ? m.image_ids.slice(0, 5) : undefined,
  }));
  const t0 = Date.now();
  const r = await license.aiApi('/api/ai/reply', {
    kb: { ...data.kb, persona: String(data.settings?.persona || ''), availability: await availabilityFor(uid), booking_process: processFor(uid) },
    images: catalogFor(uid, data),
    history: msgs,
  });
  if (r.httpStatus !== 200 || !r.data?.ok) return { ok: false, error: r.data?.error || `Máy chủ lỗi (${r.httpStatus})`, quota: !!r.data?.quota };
  const res = r.data.result;
  const images = pickMedia(uid, data, res.image_ids, res.resend_images).map(i => i.album
    ? { id: i.id, title: `${i.title} (${[i.images.length && `${i.images.length} ảnh`, i.videos.length && `${i.videos.length} video`].filter(Boolean).join(' + ')})`, thumb: (() => { try { return mediaProvider.albumThumb(uid, i.id); } catch { return ''; } })() }
    : { id: i.id, title: i.title, thumb: thumb(uid, data.images.find(x => x.id === i.id)) });
  return { ok: true, result: res, images, usage: r.data.usage, model: r.data.model, ms: Date.now() - t0 };
}

// ---------------------------------------------------------------------
// Tự trả lời khách thật (Giai đoạn 2)
// ---------------------------------------------------------------------
const CATCHUP_CHOICES = [0.5, 3, 6, 12, 24, 48]; // giờ: khách nhắn lúc app tắt, AI trả lời bù trong khoảng này
const CATCHUP_DEFAULT = 12;
const REPORT_HOURS = [6, 7, 8, 9, 10];
const FOLLOWUP_CHOICES = [0, 2, 3, 6, 12];
const DEFAULT_REMIND = 'Dạ mai ({ngay_nhan}) bạn nhận phòng {ten_can} tại {toa_nha} rồi nhé. Bạn dự kiến mấy giờ đến để bên mình chuẩn bị phòng và gửi hướng dẫn nhận phòng ạ? Nhớ mang theo CCCD giúp mình nhé.';
const DEFAULT_HOLD = 'Dạ anh/chị chờ em một chút, em kiểm tra và phản hồi mình ngay ạ.';
function getAuto(uid) {
  const st = load(uid).settings || {};
  return {
    enabled: !!st.enabled,
    hold_message: String(st.hold_message || DEFAULT_HOLD),
    catchup_hours: CATCHUP_CHOICES.includes(Number(st.catchup_hours)) ? Number(st.catchup_hours) : CATCHUP_DEFAULT,
    excluded: Array.isArray(st.excluded) ? st.excluded.map(String) : [],
    persona: String(st.persona || ''),
    // thẻ phân loại Zalo: '' = không gắn
    label_customer: st.label_customer === undefined ? 'Khách hàng' : String(st.label_customer || ''),
    label_booked: String(st.label_booked || ''),
    // báo cáo buổi sáng qua Zalo cho người xác nhận
    report_on: st.report_on !== false,
    report_hour: REPORT_HOURS.includes(Number(st.report_hour)) ? Number(st.report_hour) : 8,
    // nhắc khách trước ngày nhận phòng (chiều hôm trước)
    remind_on: st.remind_on !== false,
    remind_template: st.remind_template === undefined ? DEFAULT_REMIND : String(st.remind_template || ''),
    // nhắn lại khách hỏi rồi im: 0 = tắt
    followup_hours: FOLLOWUP_CHOICES.includes(Number(st.followup_hours)) ? Number(st.followup_hours) : 3,
    // AI xem ảnh + nghe ghi âm khách gửi
    see_media: st.see_media !== false,
    // nhắn giống người thật: đánh dấu đã xem, gõ theo độ dài tin, thả tim/like khi khách cảm ơn
    human_on: st.human_on !== false,
    // 23h–6h trả lời chậm hơn 1–4 phút
    night_slow: st.night_slow !== false,
    // ghi chú giọng nhắn của chủ (AI bắt chước)
    style_note: String(st.style_note || ''),
  };
}
function setAuto(uid, patch = {}) {
  const data = load(uid);
  const st = { ...(data.settings || {}) };
  if (patch.enabled !== undefined) st.enabled = !!patch.enabled;
  if (patch.hold_message !== undefined) st.hold_message = String(patch.hold_message || '').slice(0, 500);
  if (patch.catchup_hours !== undefined) { const h = Number(patch.catchup_hours); if (!CATCHUP_CHOICES.includes(h)) throw new Error('Thời gian trả lời bù không hợp lệ'); st.catchup_hours = h; }
  if (patch.persona !== undefined) st.persona = String(patch.persona || '').slice(0, 1500);
  if (patch.label_customer !== undefined) st.label_customer = String(patch.label_customer || '').trim().slice(0, 60);
  if (patch.label_booked !== undefined) st.label_booked = String(patch.label_booked || '').trim().slice(0, 60);
  if (patch.report_on !== undefined) st.report_on = !!patch.report_on;
  if (patch.report_hour !== undefined) { const h = Number(patch.report_hour); if (!REPORT_HOURS.includes(h)) throw new Error('Giờ báo cáo không hợp lệ'); st.report_hour = h; }
  if (patch.remind_on !== undefined) st.remind_on = !!patch.remind_on;
  if (patch.remind_template !== undefined) st.remind_template = String(patch.remind_template || '').slice(0, 1500);
  if (patch.see_media !== undefined) st.see_media = !!patch.see_media;
  if (patch.human_on !== undefined) st.human_on = !!patch.human_on;
  if (patch.night_slow !== undefined) st.night_slow = !!patch.night_slow;
  if (patch.style_note !== undefined) st.style_note = String(patch.style_note || '').slice(0, 1500);
  if (patch.followup_hours !== undefined) { const h = Number(patch.followup_hours); if (!FOLLOWUP_CHOICES.includes(h)) throw new Error('Thời gian nhắn lại không hợp lệ'); st.followup_hours = h; }
  if (patch.excluded !== undefined) st.excluded = [...new Set((patch.excluded || []).map(String).filter(x => /^\d{3,25}$/.test(x)))].slice(0, 5000);
  st.mode = 'auto';
  data.settings = st;
  save(uid, data);
  return getAuto(uid);
}
function hasKnowledge(data, uid) {
  return KB_FIELDS.some(k => k !== 'tone' && k !== 'shop_name' && String(data.kb[k] || '').trim()) || data.images.length > 0 || albumsFor(uid).length > 0;
}
/** Soạn trả lời cho khách thật: trả về kết quả + đường dẫn file ảnh cần gửi */
async function replyFor(uid, history, sentImages, profile, customer, ctx) {
  const data = load(uid);
  const availability = await availabilityFor(uid, ctx);
  if (!hasKnowledge(data, uid) && !availability) return { ok: false, error: 'Kho tài liệu của tài khoản này đang trống' };
  const r = await license.aiApi('/api/ai/reply', {
    kb: { ...data.kb, persona: String(data.settings?.persona || ''), availability, booking_process: processFor(uid) },
    customer: customer && typeof customer === 'object' ? { name: String(customer.name || '').slice(0, 80), gender: customer.gender } : undefined,
    images: catalogFor(uid, data),
    history,
    sent_images: sentImages || [],
    profile: profile || '',
    media: Array.isArray(ctx?.media) && ctx.media.length ? ctx.media : undefined,
    style_samples: Array.isArray(ctx?.styleSamples) && ctx.styleSamples.length ? ctx.styleSamples : undefined,
    style_note: String(data.settings?.style_note || '') || undefined,
    can_react: ctx?.canReact === false ? false : undefined,
  }, ctx?.media?.length ? 120000 : undefined);
  if (r.httpStatus !== 200 || !r.data?.ok) return { ok: false, error: r.data?.error || `Máy chủ lỗi (${r.httpStatus})`, quota: !!r.data?.quota, retryAfter: r.data?.retry_after };
  const res = r.data.result;
  const images = pickMedia(uid, data, res.image_ids, res.resend_images).filter(i => i.album || fs.existsSync(i.file));
  return { ok: true, result: res, images, model: r.data.model };
}
/** Cập nhật hồ sơ khách (tóm tắt dài hạn) */
async function profileFor(uid, history, profile) {
  const data = load(uid);
  const r = await license.aiApi('/api/ai/profile', {
    history, profile: profile || '',
    persona: String(data.settings?.persona || ''), shop_name: data.kb.shop_name || '',
  });
  if (r.httpStatus !== 200 || !r.data?.ok) return { ok: false, error: r.data?.error || `Máy chủ lỗi (${r.httpStatus})` };
  return { ok: true, profile: r.data.profile || '' };
}
/** Chuyển tin nhóm: nhận biết bài thông tin + viết lại (check=false: chỉ viết lại kiểu khác) */
async function rewritePost(text, media, check) {
  const r = await license.aiApi('/api/ai/rewrite', { text: String(text || ''), media: Number(media) || 0, check: check !== false });
  if (r.httpStatus !== 200 || !r.data?.ok) return { ok: false, error: r.data?.error || `Máy chủ lỗi (${r.httpStatus})` };
  return { ok: true, is_post: !!r.data.is_post, reason: r.data.reason || '', text: r.data.text || '' };
}
function imageTitles(uid, ids) {
  const data = load(uid);
  return (ids || []).map(id => data.images.find(i => i.id === id)?.title).filter(Boolean);
}

// ---------------------------------------------------------------------
// Nạp tài liệu từ file: Word/Excel/TXT/CSV đọc chữ ngay trên máy; PDF và ảnh gửi AI đọc.
// AI xếp nội dung vào các mục của kho; trả về để giao diện điền vào (chủ shop xem rồi bấm Lưu).
// ---------------------------------------------------------------------
const DOC_EXT = {
  '.txt': 'text', '.md': 'text', '.csv': 'text', '.tsv': 'text', '.json': 'text', '.html': 'text', '.htm': 'text',
  '.docx': 'docx', '.xlsx': 'xlsx', '.pdf': 'pdf', '.jpg': 'image', '.jpeg': 'image', '.png': 'image',
};
const MAX_DOC_BYTES = 15 * 1024 * 1024;

function cellText(v) {
  if (v == null) return '';
  if (v instanceof Date) return v.toLocaleDateString('vi-VN');
  return String(v).replace(/\s+/g, ' ').trim();
}

async function readDoc(file) {
  const ext = path.extname(file).toLowerCase();
  const kind = DOC_EXT[ext];
  const name = path.basename(file);
  if (ext === '.doc' || ext === '.xls') throw new Error(`${name}: file Word/Excel đời cũ chưa đọc được. Hãy mở và "Lưu thành" .docx / .xlsx hoặc PDF.`);
  if (!kind) throw new Error(`${name}: chưa hỗ trợ loại file này.`);
  const size = fs.statSync(file).size;
  if (size > MAX_DOC_BYTES) throw new Error(`${name}: file quá lớn (tối đa 15 MB).`);
  if (kind === 'text') {
    return { type: 'text', name, text: fs.readFileSync(file, 'utf8').replace(/^﻿/, '') };
  }
  if (kind === 'docx') {
    const mammoth = require('mammoth');
    const r = await mammoth.extractRawText({ path: file });
    return { type: 'text', name, text: r.value || '' };
  }
  if (kind === 'xlsx') {
    const readXlsx = require('read-excel-file/node');
    const sheets = await (readXlsx.default || readXlsx)(file);
    const text = (sheets || []).map(s => {
      const rows = (s.data || []).map(r => r.map(cellText)).filter(r => r.some(Boolean)).map(r => r.join(' | '));
      return rows.length ? `### Trang tính: ${s.sheet}\n${rows.join('\n')}` : '';
    }).filter(Boolean).join('\n\n');
    return { type: 'text', name, text };
  }
  if (kind === 'pdf') {
    return { type: 'file', name, mime: 'application/pdf', b64: fs.readFileSync(file).toString('base64') };
  }
  // Ảnh (VD: ảnh chụp bảng giá): thu nhỏ cho nhẹ
  const ni = nativeImage.createFromPath(file);
  if (ni.isEmpty()) throw new Error(`${name}: không mở được ảnh.`);
  return { type: 'file', name, mime: 'image/jpeg', b64: resizeTo(ni, 2000).toJPEG(88).toString('base64') };
}

const DOC_FIELDS = ['about', 'products', 'faq', 'policies', 'notes'];
const MAX_IMPORT_FILES = 50;
const TEXT_CHUNK = 120000; // văn bản rất dài: chia đoạn, mỗi đoạn một lần hỏi AI

/**
 * Đọc từng file (mỗi file / mỗi đoạn dài một lần hỏi AI để không bị tóm tắt mất thông tin),
 * cộng dồn kết quả. onProgress({ done, total, name }) để giao diện hiện tiến độ.
 */
async function importDocs(uid, files, current, onProgress) {
  safeUid(uid);
  const list = (files || []).slice(0, MAX_IMPORT_FILES);
  const errors = [];
  if ((files || []).length > MAX_IMPORT_FILES) errors.push(`Chỉ đọc ${MAX_IMPORT_FILES} file đầu tiên mỗi lần; hãy nạp tiếp phần còn lại.`);
  const acc = Object.fromEntries(DOC_FIELDS.map(k => [k, '']));
  const done = [];
  let usage = null;
  let quotaHit = false;

  // Chia việc: mỗi file 1 phần, văn bản quá dài thì chia nhỏ
  const jobs = [];
  for (const f of list) {
    try {
      const d = await readDoc(f);
      if (d.type === 'text') {
        const text = d.text.trim();
        if (!text) { errors.push(`${d.name}: không có chữ nào để đọc.`); continue; }
        const n = Math.ceil(text.length / TEXT_CHUNK);
        for (let i = 0; i < n; i++) jobs.push({ name: n > 1 ? `${d.name} (phần ${i + 1}/${n})` : d.name, file: d.name, texts: [{ name: d.name, text: text.slice(i * TEXT_CHUNK, (i + 1) * TEXT_CHUNK) }] });
      } else {
        jobs.push({ name: d.name, file: d.name, files: [{ name: d.name, mime: d.mime, b64: d.b64 }] });
      }
    } catch (e) {
      errors.push(e?.message || String(e));
    }
  }

  for (const [i, job] of jobs.entries()) {
    onProgress?.({ done: i, total: jobs.length, name: job.name });
    // Kho hiện có + phần đã nạp ở các file trước -> AI không chép trùng
    const cur = {};
    for (const k of DOC_FIELDS) cur[k] = [String(current?.[k] || ''), acc[k]].filter(s => s.trim()).join('\n\n').slice(-40000);
    // Gói Gemini miễn phí giới hạn số lượt/lượng chữ mỗi phút: bị từ chối thì chờ rồi đọc lại file đó
    let r = null;
    let stopAll = false;
    for (let tryNo = 0; tryNo < 6; tryNo++) {
      r = await license.aiApi('/api/ai/organize', { texts: job.texts || [], files: job.files || [], current: cur }, 180000);
      if (r.httpStatus === 200 && r.data?.ok) break;
      if (r.data?.quota || r.data?.daily) { stopAll = true; break; }
      let wait = 0;
      if (r.httpStatus === 429 && r.data?.retry_after) wait = Math.min(120, Number(r.data.retry_after) + 2);
      else if ([0, 502, 503, 504].includes(r.httpStatus)) wait = 15;
      if (!wait || tryNo === 5) break;
      for (let s = wait; s > 0; s--) {
        onProgress?.({ done: i, total: jobs.length, name: `${job.name} — Google đang giới hạn, chờ ${s} giây rồi đọc tiếp...` });
        await new Promise(res => setTimeout(res, 1000));
      }
      onProgress?.({ done: i, total: jobs.length, name: job.name });
    }
    if (r.httpStatus !== 200 || !r.data?.ok) {
      errors.push(`${job.name}: ${r.data?.error || `máy chủ lỗi (${r.httpStatus})`}`);
      if (stopAll) {
        quotaHit = true;
        const left = jobs.slice(i + 1).map(j => j.name);
        if (left.length) errors.push(`Dừng nạp, chưa đọc: ${left.join(', ')}.`);
        break;
      }
      continue;
    }
    usage = r.data.usage || usage;
    for (const k of DOC_FIELDS) {
      const add = String(r.data.result?.[k] || '').trim();
      if (add) acc[k] = acc[k] ? `${acc[k]}\n\n${add}` : add;
    }
    if (!done.includes(job.file)) done.push(job.file);
  }
  onProgress?.({ done: jobs.length, total: jobs.length, name: '' });
  if (!done.length) return { ok: false, error: errors.join(' ') || 'Không đọc được file nào.', errors: [] };
  return { ok: true, result: acc, files: done, total: list.length, usage, errors, quotaHit };
}

async function usage() {
  const r = await license.aiApi('/api/ai/usage', {}, 15000);
  if (r.httpStatus !== 200 || !r.data?.ok) return { ok: false, error: r.data?.error || 'Không lấy được số lượt.' };
  return r.data;
}

module.exports = { prepCustomerMedia, audioMime, init, setAvailabilityProvider, setProcessProvider, setMediaProvider, getKb, saveKb, addImages, redescribe, updateImage, deleteImage, copyKb, summary, testReply, usage, importDocs, getAuto, setAuto, replyFor, profileFor, rewritePost, imageTitles, thumbFor: (uid, id) => { const i = load(uid).images.find(x => x.id === id); return i ? thumb(uid, i) : ''; } };
