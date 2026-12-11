// Chuyển tin nhóm: lấy bài đăng từ nhóm Zalo A -> AI nhận biết + viết lại -> gửi sang nhóm Zalo B.
// Luật (chủ tài khoản đã duyệt):
// - Mỗi tài khoản Zalo có quy tắc riêng: nhóm nguồn (A) -> nhóm đích (B), phần liên hệ riêng ở cuối bài.
// - Gom các tin liên tiếp của cùng 1 người trong cùng nhóm (album ảnh + chữ) thành 1 bài.
// - AI nhận biết bài thông tin (bỏ tán gẫu), viết lại cho dễ đọc, xoá liên hệ của người đăng gốc.
// - Ảnh giữ nguyên đủ và đúng thứ tự (tải bản HD), video và file gửi kèm.
// - Gửi tự động. Giới hạn mỗi tài khoản: X tin/ngày (mặc định 50), cách nhau tối thiểu Y phút (mặc định 3),
//   chỉ gửi trong khung giờ. 1 "tin" = 1 bài gửi vào 1 nhóm.
// - Gửi lại (đăng lặp): bài mới luôn được gửi trước; hết bài mới thì xoay vòng đăng lại các bài trong kho
//   (ít lần gửi nhất trước), mỗi bài vào cùng 1 nhóm cách nhau tối thiểu N phút, bài cũ quá M ngày thì thôi;
//   các lần đăng lại được rải đều trong ngày và mỗi lần AI viết một kiểu khác.
// Dữ liệu: <gốc>/data/group_relay/ (JSON mã hoá bằng vault; ảnh/video tải về nằm trong media/).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let DIR = '';
let D = null;

const GATHER_MS = 45 * 1000;          // chờ thêm tin của cùng người sau tin cuối
const GATHER_MAX_MS = 4 * 60 * 1000;  // bài gom tối đa 4 phút
const MAX_AGE_MS = 6 * 60 * 60 * 1000; // tin cũ hơn 6 giờ (bù tin khi mở app) thì không lấy
const TICK_MS = 20 * 1000;
const POSTS_KEEP = 300;
const LOG_KEEP = 1500;
const SEEN_KEEP = 4000;
const ALBUM_CHUNK = 30;
const PAIR_FAIL_BACKOFF = 15 * 60 * 1000;
const AI_RETRY_MS = 5 * 60 * 1000;

const DEFAULTS = {
  enabled: false,
  // Nguồn bài: 'groups' = chỉ tự lấy bài ở nhóm A; 'library' = chỉ gửi bài trong kho (bài thêm tay);
  // 'both' = cả hai, ưu tiên gửi hết bài trong kho trước
  sourceMode: 'both',
  contact: '',
  dailyLimit: 50,
  minGapMin: 3,
  fromHour: 7,
  toHour: 22,
  repost: { enabled: true, minMinutes: 30, keepDays: 3 },
  rules: [],
};

const settingsCache = new Map(); // uid -> settings
const postsCache = new Map();    // uid -> posts[]
const stateCache = new Map();    // uid -> { date, sent, lastSentAt, seen: [] }
const logsCache = new Map();     // uid -> logs[]
const seenSets = new Map();      // uid -> Set(msgId)
const buffers = new Map();       // `${uid}|${gid}|${sender}` -> { items, first, timer, gid, sender, name }
const sending = new Set();       // uid đang gửi
const processing = new Set();    // postId đang tải/AI
const webPausedLogged = new Map();
const pullWindow = new Map();    // uid -> { since, until }: "lấy lại bài cũ" theo yêu cầu
const lastBackfill = new Map();
const dirty = new Set();
let saveTimer = null;
let tickTimer = null;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const newId = () => crypto.randomBytes(6).toString('hex');
const clean = uid => String(uid || '').replace(/^zacc-/, '');
const vnNow = (t = Date.now()) => new Date(t + 7 * 3600000);
const vnDate = (t = Date.now()) => vnNow(t).toISOString().slice(0, 10);
const vnHour = (t = Date.now()) => { const d = vnNow(t); return d.getUTCHours() + d.getUTCMinutes() / 60; };

function readEnc(file, fallback) {
  try { return JSON.parse(D.vault.readText(file)); } catch { return fallback; }
}
function writeEnc(file, value) {
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); D.vault.writeText(file, JSON.stringify(value)); } catch (e) { console.warn('[Relay] lưu lỗi', e?.message); }
}
const fileOf = (kind, uid) => path.join(DIR, `${kind}_${uid}.json`);
const mediaDir = (uid, postId) => path.join(DIR, 'media', uid, postId);

function init(storageRoot, deps) {
  DIR = path.join(storageRoot, 'data', 'group_relay');
  D = deps;
  if (!tickTimer) tickTimer = setInterval(() => { tickAll().catch(e => console.warn('[Relay] tick lỗi', e?.message)); }, TICK_MS);
  setTimeout(cleanupAll, 60 * 1000);
  setInterval(cleanupAll, 6 * 3600 * 1000);
}

// ---------------------------------------------------------------- lưu trữ
function normSettings(s) {
  const o = { ...DEFAULTS, ...(s || {}) };
  o.repost = { ...DEFAULTS.repost, ...(s?.repost || {}) };
  o.dailyLimit = Math.max(1, Math.min(1000, Math.round(Number(o.dailyLimit) || DEFAULTS.dailyLimit)));
  o.minGapMin = Math.max(1, Math.min(600, Number(o.minGapMin) || DEFAULTS.minGapMin));
  o.fromHour = Math.max(0, Math.min(23, Math.round(Number(o.fromHour) || 0)));
  o.toHour = Math.max(1, Math.min(24, Math.round(Number(o.toHour) || 24)));
  if (o.toHour <= o.fromHour) o.toHour = Math.min(24, o.fromHour + 1);
  o.repost.enabled = !!o.repost.enabled;
  o.repost.minMinutes = Math.max(1, Math.min(10080, Math.round(Number(o.repost.minMinutes) || DEFAULTS.repost.minMinutes)));
  delete o.repost.minHours; // bản cũ tính theo giờ
  o.repost.keepDays = Math.max(1, Math.min(30, Number(o.repost.keepDays) || DEFAULTS.repost.keepDays));
  o.contact = String(o.contact || '').slice(0, 1500);
  o.enabled = !!o.enabled;
  if (!['groups', 'library', 'both'].includes(o.sourceMode)) o.sourceMode = 'both';
  const grp = a => (Array.isArray(a) ? a : []).map(g => ({ id: String(g?.id || ''), name: String(g?.name || '').slice(0, 200) })).filter(g => /^\d{3,30}$/.test(g.id));
  o.rules = (Array.isArray(o.rules) ? o.rules : []).slice(0, 50).map(r => ({
    id: String(r?.id || newId()),
    name: String(r?.name || '').slice(0, 100),
    enabled: r?.enabled !== false,
    sources: grp(r?.sources),
    targets: grp(r?.targets),
    includeKw: String(r?.includeKw || '').slice(0, 500),
    excludeKw: String(r?.excludeKw || '').slice(0, 500),
    onlySenders: String(r?.onlySenders || '').slice(0, 1000),
    minMedia: Math.max(0, Math.min(50, Math.round(Number(r?.minMedia) || 0))),
    createdAt: Number(r?.createdAt) || Date.now(),
  }));
  return o;
}
function getSettings(uid) {
  uid = clean(uid);
  if (!settingsCache.has(uid)) settingsCache.set(uid, normSettings(readEnc(fileOf('settings', uid), {})));
  return settingsCache.get(uid);
}
function posts(uid) {
  if (!postsCache.has(uid)) { const p = readEnc(fileOf('posts', uid), []); postsCache.set(uid, Array.isArray(p) ? p : []); }
  return postsCache.get(uid);
}
function state(uid) {
  if (!stateCache.has(uid)) {
    const s = readEnc(fileOf('state', uid), {}) || {};
    stateCache.set(uid, { date: s.date || '', sent: Number(s.sent) || 0, lastSentAt: Number(s.lastSentAt) || 0, seen: Array.isArray(s.seen) ? s.seen : [] });
    seenSets.set(uid, new Set(stateCache.get(uid).seen));
  }
  const st = stateCache.get(uid);
  if (st.date !== vnDate()) { st.date = vnDate(); st.sent = 0; markDirty(uid, 'state'); }
  return st;
}
function logs(uid) {
  if (!logsCache.has(uid)) { const l = readEnc(fileOf('log', uid), []); logsCache.set(uid, Array.isArray(l) ? l : []); }
  return logsCache.get(uid);
}
function markDirty(uid, kind) {
  dirty.add(`${kind}|${uid}`);
  if (!saveTimer) saveTimer = setTimeout(flush, 2000);
}
function flush() {
  clearTimeout(saveTimer); saveTimer = null;
  for (const k of dirty) {
    const [kind, uid] = k.split('|');
    if (kind === 'posts') writeEnc(fileOf('posts', uid), posts(uid));
    else if (kind === 'log') writeEnc(fileOf('log', uid), logs(uid));
    else if (kind === 'state') { const st = stateCache.get(uid); if (st) { st.seen = [...(seenSets.get(uid) || [])].slice(-SEEN_KEEP); writeEnc(fileOf('state', uid), st); } }
  }
  dirty.clear();
}
function addLog(uid, entry) {
  const l = logs(uid);
  const e = { id: newId(), at: Date.now(), ...entry };
  l.push(e);
  if (l.length > LOG_KEEP) l.splice(0, l.length - LOG_KEEP);
  markDirty(uid, 'log');
  try { D.broadcast('relay:update', { uid, log: e }); } catch {}
  return e;
}
function changed(uid) { markDirty(uid, 'posts'); try { D.broadcast('relay:update', { uid }); } catch {} }

// ---------------------------------------------------------------- đọc tin Zalo
function parseJson(s) { if (s && typeof s === 'object') return s; try { return JSON.parse(s); } catch { return {}; } }
const isUrl = s => typeof s === 'string' && /^https?:\/\//i.test(s);
const textish = s => (typeof s === 'string' && s.trim() && !isUrl(s.trim()) ? s.trim() : '');

/** Một tin Zalo -> { kind: 'text'|'image'|'video'|'file'|'ignore', text, media } */
function parseItem(d) {
  const type = String(d?.msgType || '');
  const c = d?.content;
  if (type === 'webchat' || typeof c === 'string') {
    const t = typeof c === 'string' ? c.trim() : '';
    return t ? { kind: 'text', text: t } : { kind: 'ignore' };
  }
  const o = c && typeof c === 'object' ? c : {};
  const p = parseJson(o.params);
  const caption = textish(o.title) || textish(o.description);
  if (type === 'chat.photo' || type === 'chat.gif') {
    const urls = [p.hd, p.hdUrl, p.rawUrl, p.oriUrl, o.href, p.normalUrl, o.thumb].filter(isUrl);
    if (!urls.length) return { kind: 'ignore' };
    return { kind: 'image', text: caption, media: { kind: 'image', urls: [...new Set(urls)], w: Number(p.width) || 0, h: Number(p.height) || 0, gif: type === 'chat.gif' } };
  }
  if (type === 'chat.video.msg') {
    if (!isUrl(o.href)) return { kind: 'ignore' };
    return { kind: 'video', text: caption, media: { kind: 'video', urls: [o.href], thumb: isUrl(o.thumb) ? o.thumb : '', duration: Number(p.duration) || 0, w: Number(p.video_width || p.width) || 0, h: Number(p.video_height || p.height) || 0 } };
  }
  if (type === 'share.file') {
    if (!isUrl(o.href)) return { kind: 'ignore' };
    return { kind: 'file', text: '', media: { kind: 'file', urls: [o.href], name: String(o.title || 'tep').slice(0, 200), size: Number(p.fileSize) || 0 } };
  }
  if (type === 'chat.recommended' || type === 'chat.link') {
    const parts = [textish(o.title), textish(o.description), isUrl(o.href) ? o.href : ''].filter(Boolean);
    return parts.length ? { kind: 'text', text: parts.join('\n') } : { kind: 'ignore' };
  }
  return { kind: 'ignore' };
}

function rulesForSource(s, gid) {
  return s.rules.filter(r => r.enabled && r.sources.some(g => g.id === gid) && r.targets.some(g => g.id !== gid));
}

/** Gọi từ bộ nghe tin (cả tin trực tiếp lẫn tin bù khi kết nối lại) */
function onMessage(uid, m, myUid, opts = {}) {
  try {
    uid = clean(uid);
    if (!m || m.type !== 1) return;
    const s = getSettings(uid);
    if (!s.enabled || !s.rules.length || s.sourceMode === 'library') return;
    const gid = String(m.threadId || m?.data?.idTo || '');
    const d = m.data || {};
    let sender = String(d.uidFrom || '');
    const self = !!m.isSelf || sender === '0' || sender === String(myUid);
    if (!gid || !sender) return;
    const rules = rulesForSource(s, gid);
    if (!rules.length) return;
    // Bài anh/chị tự đăng vào nhóm nguồn (kể cả từ điện thoại) cũng được lấy,
    // trừ khi nhóm đó cũng là nhóm đích của quy tắc khác (tránh vòng lặp gửi qua gửi lại).
    if (self) {
      if (s.rules.some(r => r.enabled && r.targets.some(g => g.id === gid))) return;
      sender = String(myUid);
    }
    const mid = String(d.msgId || '');
    const ts = Number(d.ts) || Date.now();
    const pull = pullWindow.get(uid);
    const pulling = pull && Date.now() < pull.until && ts >= pull.since;
    if (!pulling) {
      if (Date.now() - ts > MAX_AGE_MS) return;
      if (ts < Math.min(...rules.map(r => r.createdAt)) - 60 * 1000) return;
    }
    state(uid);
    const seen = seenSets.get(uid);
    if (mid) { if (seen.has(mid)) return; seen.add(mid); markDirty(uid, 'state'); }
    const it = parseItem(d);
    sample(uid, d, it);
    if (it.kind === 'ignore') return;
    const key = `${uid}|${gid}|${sender}`;
    let b = buffers.get(key);
    if (!b) { b = { uid, gid, sender, name: String(d.dName || ''), items: [], first: Date.now() }; buffers.set(key, b); }
    b.items.push({ ...it, ts, mid });
    if (d.dName) b.name = String(d.dName);
    clearTimeout(b.timer);
    const wait = opts.backfill ? 5000 : Math.max(1000, Math.min(GATHER_MS, b.first + GATHER_MAX_MS - Date.now()));
    b.timer = setTimeout(() => { buffers.delete(key); createPost(b).catch(e => console.warn('[Relay] tạo bài lỗi', e?.message)); }, wait);
  } catch (e) {
    console.warn('[Relay] onMessage lỗi', e?.message);
  }
}

// Lưu vài mẫu dữ liệu tin ảnh/video thật để kiểm tra cấu trúc (chỉ 40 mẫu gần nhất)
function sample(uid, d, it) {
  if (it.kind === 'text') return;
  try {
    const f = fileOf('samples', uid);
    const arr = readEnc(f, []);
    arr.push({ at: Date.now(), msgType: d.msgType, content: d.content, propertyExt: d.propertyExt, parsed: it.kind });
    writeEnc(f, arr.slice(-40));
  } catch {}
}

const norm = t => String(t || '').toLowerCase().normalize('NFC').replace(/\s+/g, ' ').trim();
const kwList = s => String(s || '').split(/[,;\n]/).map(x => norm(x)).filter(Boolean);

async function createPost(b) {
  const uid = b.uid;
  const s = getSettings(uid);
  const items = b.items.sort((x, y) => x.ts - y.ts);
  const texts = [];
  for (const it of items) if (it.text && !texts.includes(it.text)) texts.push(it.text);
  const text = texts.join('\n\n').slice(0, 6000);
  const media = items.filter(it => it.media).map(it => it.media);
  if (!text && !media.length) return;
  const nText = norm(text);
  const ruleIds = rulesForSource(s, b.gid).filter(r => {
    if (media.length < r.minMedia) return false;
    const inc = kwList(r.includeKw);
    if (inc.length && !inc.some(k => nText.includes(k))) return false;
    const exc = kwList(r.excludeKw);
    if (exc.length && exc.some(k => nText.includes(k))) return false;
    const only = String(r.onlySenders || '').split(/[,;\s]+/).filter(Boolean);
    if (only.length && !only.includes(b.sender)) return false;
    return true;
  }).map(r => r.id);
  const srcName = s.rules.flatMap(r => r.sources).find(g => g.id === b.gid)?.name || b.gid;
  if (!ruleIds.length) {
    addLog(uid, { action: 'skip_filter', sourceId: b.gid, sourceName: srcName, sender: b.name, note: 'Không khớp bộ lọc (từ khoá / số ảnh / người đăng)', text: text.slice(0, 300) });
    return;
  }
  // Cùng 1 bài bị đăng ở nhiều nhóm nguồn -> chỉ giữ 1
  const fp = crypto.createHash('sha1').update(`${nText}|${media.length}`).digest('hex').slice(0, 16);
  const list = posts(uid);
  if (nText.length > 40 && list.some(p => p.fp === fp && Date.now() - p.at < s.repost.keepDays * 86400000)) {
    addLog(uid, { action: 'skip_dup', sourceId: b.gid, sourceName: srcName, sender: b.name, note: 'Bài này đã có trong kho (đăng trùng ở nhóm nguồn)', text: text.slice(0, 300) });
    return;
  }
  const post = {
    id: newId(), at: Date.now(), fp, ruleIds,
    source: { id: b.gid, name: srcName }, sender: { id: b.sender, name: b.name },
    text, media: media.map((m, i) => ({ ...m, idx: i, file: '' })),
    status: 'new', reason: '', aiText: '', tries: 0, nextTryAt: 0, sends: {}, thumbs: [],
  };
  list.push(post);
  if (list.length > POSTS_KEEP) removePosts(uid, list.slice(0, list.length - POSTS_KEEP).map(p => p.id));
  changed(uid);
  addLog(uid, { action: 'captured', postId: post.id, sourceId: b.gid, sourceName: srcName, sender: b.name, note: `Lấy bài: ${media.filter(m => m.kind === 'image').length} ảnh, ${media.filter(m => m.kind === 'video').length} video, ${media.filter(m => m.kind === 'file').length} file`, text: text.slice(0, 300) });
  await preparePost(uid, post);
}

// ---------------------------------------------------------------- tải ảnh/video + AI
const EXT_BY_TYPE = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm' };
async function download(url, dest, { maxBytes, timeout, expect }) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeout);
  try {
    const r = await fetch(url, { signal: ac.signal, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36', Referer: 'https://chat.zalo.me/' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const ct = String(r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (expect && !ct.startsWith(expect) && ct !== 'application/octet-stream' && ct !== 'binary/octet-stream') throw new Error(`sai loại dữ liệu (${ct || 'không rõ'})`);
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length) throw new Error('tệp rỗng');
    if (buf.length > maxBytes) throw new Error('tệp quá lớn');
    let ext = EXT_BY_TYPE[ct] || '';
    if (!ext && expect === 'image') ext = buf[0] === 0x89 ? 'png' : buf[0] === 0x47 ? 'gif' : (buf.slice(8, 12).toString() === 'WEBP' ? 'webp' : 'jpg');
    const file = ext ? `${dest}.${ext}` : dest;
    fs.writeFileSync(file, buf);
    return { file, size: buf.length };
  } finally { clearTimeout(t); }
}

function thumbOf(file) {
  try {
    const { nativeImage } = require('electron');
    const img = nativeImage.createFromPath(file);
    if (img.isEmpty()) return '';
    const { width, height } = img.getSize();
    const r = 160 / Math.max(width, height, 1);
    return img.resize({ width: Math.max(1, Math.round(width * r)), height: Math.max(1, Math.round(height * r)) }).toJPEG(70).toString('base64');
  } catch { return ''; }
}

async function downloadMedia(uid, post) {
  const dir = mediaDir(uid, post.id);
  fs.mkdirSync(dir, { recursive: true });
  for (const m of post.media) {
    if (m.file && fs.existsSync(m.file)) continue;
    const base = path.join(dir, String(m.idx + 1).padStart(2, '0'));
    let lastErr = '';
    for (let attempt = 0; attempt < 3 && !m.file; attempt++) {
      for (const url of m.urls) {
        try {
          if (m.kind === 'image') {
            const r = await download(url, base, { maxBytes: 30 * 1024 * 1024, timeout: 60000, expect: 'image' });
            m.file = r.file;
          } else if (m.kind === 'video') {
            const r = await download(url, base, { maxBytes: 300 * 1024 * 1024, timeout: 10 * 60000, expect: 'video' });
            m.file = r.file;
          } else {
            const safe = String(m.name || 'tep').replace(/[\\/:*?"<>|]/g, '_').slice(0, 120) || 'tep';
            const r = await download(url, path.join(dir, `${String(m.idx + 1).padStart(2, '0')}_${safe}`), { maxBytes: 100 * 1024 * 1024, timeout: 5 * 60000 });
            m.file = r.file;
          }
          break;
        } catch (e) { lastErr = e?.message || String(e); }
      }
      if (!m.file) await sleep(4000);
    }
    if (!m.file && m.kind === 'video' && m.urls[0]) continue; // video vẫn gửi được bằng link gốc
    if (!m.file) throw new Error(`Không tải được ${m.kind === 'image' ? 'ảnh' : 'file'} số ${m.idx + 1}: ${lastErr}`);
  }
  post.thumbs = post.media.filter(m => m.kind === 'image' && m.file).slice(0, 6).map(m => thumbOf(m.file)).filter(Boolean);
}

async function preparePost(uid, post) {
  if (processing.has(post.id)) return;
  processing.add(post.id);
  try {
    post.status = 'preparing';
    changed(uid);
    try { await downloadMedia(uid, post); }
    catch (e) {
      post.status = 'error'; post.reason = e?.message || String(e);
      addLog(uid, { action: 'error', postId: post.id, sourceName: post.source.name, note: post.reason });
      changed(uid);
      return;
    }
    if (!post.text) {
      // Bài chỉ có ảnh/video: không có chữ để AI xét, vẫn chuyển kèm phần liên hệ
      post.status = 'ready'; post.reason = 'Bài chỉ có ảnh/video';
    } else {
      const r = await D.rewrite(post.text, post.media.length, true);
      if (!r.ok) {
        post.tries = (post.tries || 0) + 1;
        post.status = post.tries >= 6 ? 'error' : 'new';
        post.nextTryAt = Date.now() + AI_RETRY_MS;
        post.reason = `AI lỗi: ${r.error}`;
        addLog(uid, { action: 'error', postId: post.id, sourceName: post.source.name, note: post.status === 'error' ? `AI lỗi nhiều lần, bỏ bài: ${r.error}` : `AI lỗi, thử lại sau 5 phút: ${r.error}` });
        changed(uid);
        return;
      }
      if (!r.is_post) {
        post.status = 'skipped'; post.reason = r.reason || 'Không phải bài thông tin';
        addLog(uid, { action: 'skip_notpost', postId: post.id, sourceName: post.source.name, sender: post.sender.name, note: `AI: ${post.reason}`, text: post.text.slice(0, 300) });
        removeMedia(uid, post.id);
        changed(uid);
        return;
      }
      post.aiText = r.text; post.status = 'ready'; post.reason = '';
    }
    addLog(uid, { action: 'ready', postId: post.id, sourceName: post.source.name, sender: post.sender.name, note: 'Sẵn sàng gửi', text: (post.aiText || post.text).slice(0, 300) });
    changed(uid);
    setTimeout(() => tick(uid).catch(() => {}), 1000);
  } finally {
    processing.delete(post.id);
  }
}

// ---------------------------------------------------------------- chọn bài + gửi
function targetsOf(s, post) {
  const out = new Map();
  // Bài thêm tay: gửi vào đúng các nhóm anh/chị đã chọn
  if (Array.isArray(post.targets)) { for (const g of post.targets) out.set(g.id, g.name); return out; }
  for (const r of s.rules) {
    if (!r.enabled || !post.ruleIds.includes(r.id)) continue;
    for (const g of r.targets) if (g.id !== post.source.id) out.set(g.id, g.name);
  }
  return out;
}

/** Chọn cặp (bài, nhóm) tiếp theo. Trả về { post, gid, name, repost } hoặc null */
function pickNext(uid, s, now) {
  const mode = s.sourceMode || 'both';
  // chỉ bài được tick chọn đăng (p.active !== false)
  const list = posts(uid).filter(p => p.status === 'ready' && p.active !== false && (mode === 'both' || (mode === 'library' ? !!p.manual : !p.manual)));
  // 1) Bài mới chưa gửi vào nhóm nào đó: gửi trước, bài cũ trước
  // bài anh/chị tự thêm được ưu tiên trước bài lấy từ nhóm nguồn
  for (const p of list.slice().sort((a, b) => (b.manual ? 1 : 0) - (a.manual ? 1 : 0) || a.at - b.at)) {
    for (const [gid, name] of targetsOf(s, p)) {
      const sd = p.sends[gid];
      if (sd?.dead) continue;
      if (!sd?.count && !(sd?.failAt && now - sd.failAt < PAIR_FAIL_BACKOFF)) return { post: p, gid, name, repost: false };
    }
  }
  // 2) Đăng lại
  if (!s.repost.enabled) return null;
  let best = null;
  for (const p of list) {
    // Bài anh/chị tự thêm vào kho không hết hạn; chỉ bài lấy từ nhóm nguồn mới tính hạn N ngày
    if (!p.manual && now - p.at > s.repost.keepDays * 86400000) continue;
    for (const [gid, name] of targetsOf(s, p)) {
      const sd = p.sends[gid];
      if (!sd?.count || sd.dead) continue;
      if (now - (sd.lastAt || 0) < s.repost.minMinutes * 60000) continue;
      if (sd.failAt && now - sd.failAt < PAIR_FAIL_BACKOFF) continue;
      const c = { post: p, gid, name, repost: true, count: sd.count, lastAt: sd.lastAt || 0 };
      c.manual = !!p.manual;
      // cả hai nguồn: bài trong kho (thêm tay) được đăng lại trước, rồi mới tới bài lấy từ nhóm
      const better = !best || (c.manual !== best.manual ? c.manual : (c.count < best.count || (c.count === best.count && c.lastAt < best.lastAt)));
      if (better) best = c;
    }
  }
  return best;
}

function windowEndMs(s, now) {
  const h = vnHour(now);
  return now + Math.max(0, s.toHour - h) * 3600000;
}

/** Trạng thái lịch gửi của 1 tài khoản (để hiện trên màn hình) */
function status(uid) {
  uid = clean(uid);
  const s = getSettings(uid);
  const st = state(uid);
  const now = Date.now();
  const h = vnHour(now);
  const list = posts(uid);
  let pendingNew = 0;
  const mode = s.sourceMode || 'both';
  const inMode = p => mode === 'both' || (mode === 'library' ? !!p.manual : !p.manual);
  for (const p of list) if (p.status === 'ready' && p.active !== false && inMode(p)) for (const [gid] of targetsOf(s, p)) { const sd = p.sends[gid]; if (!sd?.count && !sd?.dead) pendingNew++; }
  return {
    date: st.date, sent: st.sent, limit: s.dailyLimit, lastSentAt: st.lastSentAt,
    inHours: h >= s.fromHour && h < s.toHour,
    sending: sending.has(uid),
    pendingNew,
    preparing: list.filter(p => p.status === 'new' || p.status === 'preparing').length,
    library: list.filter(p => p.status === 'ready' && (p.manual || now - p.at <= s.repost.keepDays * 86400000)).length,
  };
}

async function tickAll() {
  const uids = new Set([...settingsCache.keys()]);
  try { for (const f of fs.readdirSync(DIR)) { const m = f.match(/^settings_(\d+)\.json$/); if (m) uids.add(m[1]); } } catch {}
  for (const uid of uids) await tick(uid).catch(e => console.warn('[Relay] tick', uid, e?.message));
}

async function tick(uid) {
  uid = clean(uid);
  const s = getSettings(uid);
  if (!s.enabled) return;
  const now = Date.now();
  // Bài chờ AI thử lại
  for (const p of posts(uid)) if (p.status === 'new' && now >= (p.nextTryAt || 0) && !processing.has(p.id)) preparePost(uid, p).catch(() => {});
  if (sending.has(uid)) return;
  const st = state(uid);
  const h = vnHour(now);
  if (h < s.fromHour || h >= s.toHour) return;
  if (st.sent >= s.dailyLimit) return;
  const api = D.getApi(uid);
  if (!api) return;
  // Khung chat Zalo Web đang mở: vẫn gửi bình thường (gửi không cần bộ nghe), chỉ việc LẤY bài mới bị dừng
  if (D.isZaloWebOpen(uid) && now - (webPausedLogged.get(uid) || 0) > 60 * 60 * 1000) {
    webPausedLogged.set(uid, now);
    addLog(uid, { action: 'paused', note: 'Khung chat Zalo Web đang mở: tạm thời không lấy được bài mới từ nhóm nguồn (vẫn gửi bài trong kho). Đóng khung chat để app lấy bù.' });
  }
  const minGap = s.minGapMin * 60000;
  if (now - st.lastSentAt < minGap) return;
  const next = pickNext(uid, s, now);
  if (!next) return;
  if (next.repost) {
    // Rải đều các lần đăng lại cho hết khung giờ còn lại trong ngày
    const left = Math.max(1, s.dailyLimit - st.sent);
    const spread = (windowEndMs(s, now) - now) / left;
    if (now - st.lastSentAt < Math.max(minGap, spread)) return;
  }
  sending.add(uid);
  try { await sendPair(uid, api, s, next); }
  finally { sending.delete(uid); }
}

function finalText(body, contact) {
  return [String(body || '').trim(), String(contact || '').trim()].filter(Boolean).join('\n\n');
}

async function sendPair(uid, api, s, { post, gid, name, repost }) {
  const st = state(uid);
  const sd = post.sends[gid] || (post.sends[gid] = { count: 0, lastAt: 0, fails: 0 });
  // Mỗi lần gửi: lần đầu dùng bài AI đã viết, các lần sau xin AI viết kiểu khác
  let body = post.aiText || '';
  if (sd.partial && Date.now() - (sd.partial.at || 0) > 2 * 3600000) sd.partial = null;
  if (post.text && post.usedAiText && !post.noRewrite && !sd.partial?.msg) {
    const r = await D.rewrite(post.text, post.media.length, false);
    if (r.ok && r.text) body = r.text;
  }
  const msg = finalText(body, s.contact);
  const images = post.media.filter(m => m.kind === 'image' && m.file && fs.existsSync(m.file));
  const videos = post.media.filter(m => m.kind === 'video');
  const files = post.media.filter(m => m.kind === 'file' && m.file && fs.existsSync(m.file));
  const missing = post.media.filter(m => m.kind === 'image').length - images.length;
  if (missing > 0) {
    post.status = 'error'; post.reason = `Mất ${missing} ảnh đã tải (thư mục bị xoá?)`;
    addLog(uid, { action: 'error', postId: post.id, targetId: gid, targetName: name, note: post.reason });
    changed(uid);
    return;
  }
  const started = Date.now();
  // Gửi theo từng phần: ảnh -> video -> file -> chữ (chữ có SĐT nằm cuối, cũng là dòng hiện ở danh sách nhóm).
  // Trước đây zca-js gửi chữ trước rồi mới tải ảnh: ảnh lỗi thì nhóm chỉ còn chữ, lần thử lại còn gửi lặp chữ.
  // Giờ nhớ phần nào đã lên (trong 2 giờ) để lần thử lại chỉ gửi phần còn thiếu.
  if (!sd.partial || Date.now() - (sd.partial.at || 0) > 2 * 3600000) sd.partial = null;
  const done = new Set(sd.partial?.done || []);
  const sendMsg = sd.partial?.msg || msg; // thử lại giữ đúng bài viết lần trước để chữ khớp với phần đã gửi
  const step = async (key, fn) => {
    if (done.has(key)) return;
    try { await fn(); }
    catch (e) { await sleep(5000); await fn(); } // lỗi lẻ tẻ của Zalo: thử lại ngay 1 lần
    done.add(key);
    sd.partial = { at: Date.now(), done: [...done], msg: sendMsg };
    markDirty(uid, 'posts');
  };
  try {
    try { await api.sendTypingEvent?.(gid, 1); } catch {}
    for (let i = 0; i < images.length; i += ALBUM_CHUNK) {
      const chunk = images.slice(i, i + ALBUM_CHUNK).map(m => m.file);
      await step(`img${i}`, () => api.sendMessage({ msg: '', attachments: D.buildAttachmentSources(chunk) }, gid, 1));
      await sleep(2500);
    }
    for (let k = 0; k < videos.length; k++) {
      const v = videos[k];
      await step(`vid${k}`, async () => {
        if (!v.urls?.[0]) { await api.sendMessage({ msg: '', attachments: [v.file] }, gid, 1); return; } // video thêm tay: tải lên
        try {
          await api.sendVideo({ videoUrl: v.urls[0], thumbnailUrl: v.thumb || v.urls[0], duration: v.duration || undefined, width: v.w || undefined, height: v.h || undefined }, gid, 1);
        } catch (e) {
          if (!v.file || !fs.existsSync(v.file)) throw e;
          await api.sendMessage({ msg: '', attachments: [v.file] }, gid, 1);
        }
      });
      await sleep(2000);
    }
    for (let k = 0; k < files.length; k++) {
      await step(`file${k}`, () => api.sendMessage({ msg: '', attachments: [files[k].file] }, gid, 1));
      await sleep(2000);
    }
    if (sendMsg) await step('text', () => api.sendMessage({ msg: sendMsg }, gid, 1));
    sd.partial = null;
    sd.count += 1; sd.lastAt = Date.now(); sd.fails = 0; sd.failAt = 0;
    post.usedAiText = true;
    st.sent += 1; st.lastSentAt = Date.now() + Math.round(Math.random() * 60000); // thêm 0–60 giây ngẫu nhiên
    markDirty(uid, 'state');
    addLog(uid, { action: repost ? 'reposted' : 'sent', postId: post.id, sourceName: post.source.name, targetId: gid, targetName: name, note: `${repost ? `Đăng lại lần ${sd.count}` : 'Gửi lần đầu'} · ${images.length} ảnh${videos.length ? `, ${videos.length} video` : ''}${files.length ? `, ${files.length} file` : ''} · ${Math.round((Date.now() - started) / 1000)}s · hôm nay ${st.sent}/${s.dailyLimit}`, text: msg.slice(0, 1500) });
  } catch (e) {
    sd.fails = (sd.fails || 0) + 1; sd.failAt = Date.now();
    if (sd.fails >= 3) sd.dead = true;
    st.lastSentAt = Date.now(); // vẫn giữ khoảng cách sau lỗi
    markDirty(uid, 'state');
    const part = sd.partial?.done?.length ? ` (đã lên: ${sd.partial.done.map(k => k.startsWith('img') ? 'ảnh' : k.startsWith('vid') ? 'video' : k.startsWith('file') ? 'file' : 'chữ').join(', ')}; lần sau chỉ gửi phần còn thiếu)` : '';
    addLog(uid, { action: 'error', postId: post.id, sourceName: post.source.name, targetId: gid, targetName: name, note: `Gửi lỗi${sd.dead ? ' 3 lần, ngừng gửi bài này vào nhóm này' : ', thử lại sau 15 phút'}: ${e?.message || e}${e?.code != null ? ` [mã ${e.code}]` : ''}${part}` });
  }
  changed(uid);
}

// ---------------------------------------------------------------- dọn dẹp
function removeMedia(uid, postId) {
  try { fs.rmSync(mediaDir(uid, postId), { recursive: true, force: true }); } catch {}
}
function removePosts(uid, ids) {
  const set = new Set(ids);
  const list = posts(uid);
  for (const id of set) removeMedia(uid, id);
  postsCache.set(uid, list.filter(p => !set.has(p.id)));
  markDirty(uid, 'posts');
}
function cleanupAll() {
  try {
    const uids = new Set();
    for (const f of fs.readdirSync(DIR)) { const m = f.match(/^posts_(\d+)\.json$/); if (m) uids.add(m[1]); }
    for (const uid of uids) {
      const s = getSettings(uid);
      const keepMs = (s.repost.keepDays + 1) * 86400000;
      const now = Date.now();
      // Bài tự thêm vào kho không bao giờ tự xoá (chỉ xoá khi anh/chị bấm xoá)
      const old = posts(uid).filter(p => !p.manual && (now - p.at > keepMs || (p.status === 'skipped' && now - p.at > 86400000))).map(p => p.id);
      if (old.length) { removePosts(uid, old); console.log(`[Relay] Dọn ${old.length} bài cũ của ${uid}`); }
      // thư mục ảnh mồ côi
      const ids = new Set(posts(uid).map(p => p.id));
      try { for (const d of fs.readdirSync(path.join(DIR, 'media', uid))) if (!ids.has(d)) removeMedia(uid, d); } catch {}
    }
    flush();
  } catch {}
}

// ---------------------------------------------------------------- cho giao diện
function saveSettings(uid, patch) {
  uid = clean(uid);
  const cur = getSettings(uid);
  const next = normSettings({ ...cur, ...(patch || {}), repost: { ...cur.repost, ...(patch?.repost || {}) } });
  // Giữ nguyên ngày tạo của quy tắc cũ; quy tắc mới lấy bài từ bây giờ
  for (const r of next.rules) { const old = cur.rules.find(x => x.id === r.id); r.createdAt = old ? old.createdAt : Date.now(); }
  settingsCache.set(uid, next);
  writeEnc(fileOf('settings', uid), next);
  setTimeout(() => tick(uid).catch(() => {}), 500);
  return next;
}
function view(uid) {
  uid = clean(uid);
  const s = getSettings(uid);
  const list = posts(uid).slice().sort((a, b) => b.at - a.at).slice(0, 150).map(p => {
    const tg = targetsOf(s, p);
    return {
      id: p.id, at: p.at, status: p.status, reason: p.reason, active: p.active !== false,
      source: p.source, sender: p.sender,
      text: p.text.slice(0, 1500), aiText: (p.aiText || '').slice(0, 2000),
      images: p.media.filter(m => m.kind === 'image').length,
      videos: p.media.filter(m => m.kind === 'video').length,
      files: p.media.filter(m => m.kind === 'file').length,
      thumbs: p.thumbs || [],
      customTargets: Array.isArray(p.targets), manual: !!p.manual,
      sends: [...tg].map(([gid, name]) => ({ gid, name, count: p.sends[gid]?.count || 0, lastAt: p.sends[gid]?.lastAt || 0, dead: !!p.sends[gid]?.dead })),
    };
  });
  return { settings: s, status: status(uid), posts: list };
}
/** Tick / bỏ tick đăng cho nhiều bài cùng lúc (ids rỗng = mọi bài) */
function setActive(uid, ids, active) {
  uid = clean(uid);
  const set = Array.isArray(ids) && ids.length ? new Set(ids.map(String)) : null;
  let n = 0;
  for (const p of posts(uid)) if (!set || set.has(p.id)) { p.active = !!active; n++; }
  changed(uid);
  if (active) setTimeout(() => tick(uid).catch(() => {}), 300);
  return n;
}
// Đổi nhóm đăng của 1 bài bất cứ lúc nào (cả bài thêm tay lẫn bài lấy từ nhóm A).
// Nhóm bỏ đi: thôi đăng (giữ lịch sử đã gửi). Nhóm thêm vào: gửi như bài mới. Nhóm từng lỗi 3 lần mà chọn lại: cho thử lại.
// targets = null với bài nhóm A: quay về theo nhóm đích của quy tắc.
function setTargets(uid, postId, targets) {
  uid = clean(uid);
  const p = posts(uid).find(x => x.id === postId);
  if (!p) throw new Error('Không tìm thấy bài');
  if (targets === null && !p.manual) { delete p.targets; }
  else {
    const list = (Array.isArray(targets) ? targets : [])
      .map(g => ({ id: String(g?.id || '').trim(), name: String(g?.name || g?.id || '').trim() }))
      .filter((g, i, a) => /^\d{3,30}$/.test(g.id) && a.findIndex(x => x.id === g.id) === i);
    if (!list.length) throw new Error('Chọn ít nhất 1 nhóm để đăng (muốn thôi đăng bài này thì bỏ tick ở ảnh đại diện)');
    p.targets = list;
    for (const g of list) { const sd = p.sends[g.id]; if (sd?.dead) { sd.dead = false; sd.fails = 0; sd.failAt = 0; } }
  }
  changed(uid);
  setTimeout(() => tick(uid).catch(() => {}), 300);
  return [...targetsOf(getSettings(uid), p)].map(([id, name]) => ({ id, name }));
}
function getLogs(uid, limit = 300) { return logs(clean(uid)).slice(-limit).reverse(); }
function postAction(uid, postId, action) {
  uid = clean(uid);
  const p = posts(uid).find(x => x.id === postId);
  if (!p) return false;
  if (action === 'delete') { removePosts(uid, [postId]); changed(uid); return true; }
  if (action === 'activate' || action === 'deactivate') { p.active = action === 'activate'; changed(uid); setTimeout(() => tick(uid).catch(() => {}), 300); return true; }
  if (action === 'retry') {
    for (const sd of Object.values(p.sends)) { sd.dead = false; sd.fails = 0; sd.failAt = 0; }
    if (p.status === 'error' || p.status === 'skipped') { p.status = 'new'; p.tries = 0; p.nextTryAt = 0; p.reason = ''; preparePost(uid, p).catch(() => {}); }
    changed(uid); return true;
  }
  if (action === 'force') { // AI bảo không phải bài thông tin nhưng anh vẫn muốn gửi
    p.status = 'new'; p.tries = 0; p.nextTryAt = 0; p.reason = '';
    (async () => {
      try {
        await downloadMedia(uid, p);
        const r = p.text ? await D.rewrite(p.text, p.media.length, false) : { ok: true, text: '' };
        p.aiText = r.ok ? r.text : p.text; p.status = 'ready';
        addLog(uid, { action: 'ready', postId: p.id, sourceName: p.source.name, note: 'Anh/chị chọn vẫn gửi bài này', text: (p.aiText || '').slice(0, 300) });
      } catch (e) { p.status = 'error'; p.reason = e?.message || String(e); }
      changed(uid);
    })();
    changed(uid); return true;
  }
  return false;
}
async function testRewrite(uid, text) {
  const s = getSettings(uid);
  const r = await D.rewrite(String(text || '').slice(0, 6000), 0, true);
  if (!r.ok) return r;
  return { ok: true, is_post: r.is_post, reason: r.reason, text: r.is_post ? finalText(r.text, s.contact) : '' };
}

const IMG_EXT = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif']);
const VID_EXT = new Set(['mp4', 'mov', 'avi', 'mkv', 'webm', 'm4v', '3gp', 'wmv', 'flv', 'mpg', 'mpeg', 'ts']);
/** Anh/chị tự thêm bài vào kho: nội dung + ảnh/video/file từ máy, chọn nhóm đích, có/không cho AI viết lại */
async function addManualPost(uid, { text, files, targets, rewrite }) {
  uid = clean(uid);
  const s = getSettings(uid);
  text = String(text || '').trim().slice(0, 6000);
  files = (Array.isArray(files) ? files : []).map(String).filter(p => p && fs.existsSync(p)).slice(0, 100);
  targets = (Array.isArray(targets) ? targets : []).map(g => ({ id: String(g?.id || ''), name: String(g?.name || '').slice(0, 200) })).filter(g => /^\d{3,30}$/.test(g.id));
  if (!text && !files.length) throw new Error('Bài cần có nội dung hoặc ảnh/video');
  if (!targets.length) throw new Error('Hãy chọn ít nhất 1 nhóm đích');
  const id = newId();
  const dir = mediaDir(uid, id);
  fs.mkdirSync(dir, { recursive: true });
  const media = files.map((p, i) => {
    const ext = path.extname(p).slice(1).toLowerCase();
    // Zalo chỉ phát trực tiếp video .mp4. Video iPhone (.mov) và .m4v cùng họ định dạng -> gửi dưới đuôi .mp4;
    // các đuôi video khác (avi, mkv, wmv...) Zalo chỉ nhận dạng file đính kèm.
    const playable = ext === 'mp4' || ext === 'mov' || ext === 'm4v';
    const kind = IMG_EXT.has(ext) ? 'image' : playable ? 'video' : 'file';
    const name = path.basename(p);
    const n = String(i + 1).padStart(2, '0');
    const dest = path.join(dir, kind === 'file' ? `${n}_${name}` : kind === 'video' ? `${n}.mp4` : `${n}.${ext}`);
    return { kind, urls: [], idx: i, file: dest, name, thumb: '', src: p };
  });
  // chép bất đồng bộ để video lớn không làm đơ cửa sổ
  try { for (const m of media) { await fs.promises.copyFile(m.src, m.file); delete m.src; } }
  catch (e) { removeMedia(uid, id); throw new Error(`Không đọc được file: ${e?.message || e}`); }
  const post = {
    id, at: Date.now(), fp: '', ruleIds: [], manual: true, noRewrite: rewrite === false, targets,
    source: { id: 'manual', name: 'Thêm tay' }, sender: { id: '', name: '' },
    text, media, status: 'preparing', reason: '', aiText: '', tries: 0, nextTryAt: 0, sends: {}, thumbs: [],
  };
  post.thumbs = media.filter(m => m.kind === 'image').slice(0, 6).map(m => thumbOf(m.file)).filter(Boolean);
  posts(uid).push(post);
  changed(uid);
  if (!text || post.noRewrite) post.aiText = text;
  else {
    const r = await D.rewrite(text, media.length, false);
    if (!r.ok) { posts(uid).splice(posts(uid).indexOf(post), 1); removeMedia(uid, id); changed(uid); throw new Error(`AI lỗi: ${r.error}`); }
    post.aiText = r.text || text;
  }
  post.status = 'ready';
  addLog(uid, { action: 'manual', postId: id, note: `Thêm bài tay: ${media.filter(m => m.kind === 'image').length} ảnh, ${media.filter(m => m.kind === 'video').length} video, ${media.filter(m => m.kind === 'file').length} file → ${targets.map(g => g.name).join(', ')}${post.noRewrite ? ' (giữ nguyên chữ)' : ''}`, text: post.aiText.slice(0, 300) });
  changed(uid);
  setTimeout(() => tick(uid).catch(() => {}), 500);
  return view(uid).posts.find(p => p.id === id);
}

/** Bộ nghe vừa kết nối: có cần bù tin nhóm ngay (bỏ qua giới hạn 30 phút) để không sót bài không */
function wantsBackfill(uid) {
  uid = clean(uid);
  const s = getSettings(uid);
  if (!s.enabled || s.sourceMode === 'library' || !s.rules.some(r => r.enabled && r.sources.length)) return false;
  if (Date.now() - (lastBackfill.get(uid) || 0) < 3 * 60 * 1000) return false;
  lastBackfill.set(uid, Date.now());
  return true;
}
/** Lấy lại các bài đăng trong N giờ qua (bỏ qua mốc "chỉ lấy bài từ lúc tạo quy tắc") */
function startPull(uid, hours) {
  uid = clean(uid);
  const h = Math.max(1, Math.min(72, Number(hours) || 24));
  pullWindow.set(uid, { since: Date.now() - h * 3600000, until: Date.now() + 10 * 60 * 1000 });
  lastBackfill.set(uid, Date.now());
  addLog(uid, { action: 'pull', note: `Lấy lại bài đăng trong ${h} giờ qua ở các nhóm nguồn` });
  return h;
}

module.exports = { init, setActive, setTargets, wantsBackfill, startPull, addManualPost, onMessage, flush, getSettings, saveSettings, view, getLogs, postAction, testRewrite, status, parseItem, pickNext, tick, _internal: { posts, state, createPost, finalText } };
