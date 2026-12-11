// Kho ảnh / video theo THƯ MỤC cho AI tự trả lời (từ 1.0.58)
// - Nguồn: 1 thư mục Google Drive công khai ("Bất kỳ ai có đường liên kết") và/hoặc 1 thư mục trên máy.
// - Mỗi thư mục con cấp 1 = 1 ALBUM (đặt tên theo mã căn, vd "A1504", hoặc "Chung", "Tiện ích"...).
//   File nằm ngay ở thư mục gốc -> album "Chung". Thư mục con sâu hơn gộp vào album cấp 1.
// - AI thấy danh sách album (không thấy từng file); chọn album -> app gửi ảnh (gộp 1 tin) + video (từng video).
// - Drive (từ 1.0.74): chỉ đọc DANH SÁCH file theo chu kỳ, KHÔNG tải về máy. Khách hỏi album nào thì tải đúng
//   album đó (ensure), gửi xong xoá ngay (release) -> không chiếm bộ nhớ máy.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const IMG_EXT = new Set(['jpg', 'jpeg', 'png', 'webp']);
const VID_EXT = new Set(['mp4']);
const EVERY_CHOICES = [15, 30, 60, 180, 360];
const EVERY_DEFAULT = 60;
const LIMIT = {
  files: 500,                    // tối đa file / tài khoản (mỗi nguồn)
  imageBytes: 25 * 1024 * 1024,
  videoBytes: 100 * 1024 * 1024,
  driveBytes: 4 * 1024 * 1024 * 1024,
  albums: 60,                    // album gửi AI
  perSendImages: 10,
  perSendVideos: 2,
  allImages: 30,                 // khách đòi gửi lại / gửi toàn bộ
  allVideos: 4,
  depth: 3,
};
const FETCH_TIMEOUT = 20000;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

let ROOT = '';
let FILE = '';
let state = {};
let broadcast = () => {};
let unitAliases = () => [];
let timer = null;
const syncing = new Map();
const localCache = new Map(); // uid -> { at, dir, files, skipped }

const clean = uid => {
  const s = String(uid || '').replace(/^zacc-/, '');
  if (!/^\d{3,25}$/.test(s)) throw new Error('Mã tài khoản Zalo không hợp lệ');
  return s;
};
const everyMs = c => (EVERY_CHOICES.includes(c?.every) ? c.every : EVERY_DEFAULT) * 60000;
const extOf = n => path.extname(String(n || '')).slice(1).toLowerCase();
const kindOf = n => (IMG_EXT.has(extOf(n)) ? 'image' : VID_EXT.has(extOf(n)) ? 'video' : '');
const hash = s => crypto.createHash('sha1').update(String(s)).digest('hex');
const albumKey = n => String(n || '').normalize('NFC').trim().toLowerCase();
const codeKey = n => String(n || '').normalize('NFC').toUpperCase().replace(/[\s._-]/g, '');
const natural = (a, b) => a.localeCompare(b, 'vi', { numeric: true, sensitivity: 'base' });
const decodeHtml = s => String(s || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
const userDir = uid => path.join(ROOT, uid);
const driveDir = uid => path.join(userDir(uid), 'drive');
const cacheDir = (uid, sub) => path.join(userDir(uid), 'cache', sub);

function load() {
  try { state = JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch { state = {}; }
}
function save() {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE + '.tmp', JSON.stringify(state));
    fs.renameSync(FILE + '.tmp', FILE);
  } catch (e) { console.warn('[Kho ảnh/video] lưu lỗi', e?.message); }
}
const cfg = uid => state[uid] || (state[uid] = { every: EVERY_DEFAULT, drive: {} });

// ---------------------------------------------------------------------------
// Google Drive (thư mục công khai) — đọc qua trang "embeddedfolderview", tải qua drive.usercontent
// ---------------------------------------------------------------------------
function folderIdOf(url) {
  const s = String(url || '').trim();
  const m = s.match(/\/folders\/([\w-]{10,})/) || s.match(/[?&]id=([\w-]{10,})/);
  return m ? m[1] : '';
}
async function fetchT(url, opts = {}, ms = FETCH_TIMEOUT) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ctl.signal, headers: { 'User-Agent': UA, ...(opts.headers || {}) }, redirect: 'follow' }); }
  finally { clearTimeout(t); }
}
/** Đọc 1 thư mục Drive: [{ id, name, folder: bool }] */
function parseFolderHtml(html) {
  const out = [];
  const re = /<div class="flip-entry" id="entry-([\w-]+)"[\s\S]*?<a href="([^"]+)"[\s\S]*?<div class="flip-entry-title">([\s\S]*?)<\/div>/g;
  let m;
  while ((m = re.exec(html))) {
    const href = decodeHtml(m[2]);
    out.push({ id: m[1], name: decodeHtml(m[3]).trim(), folder: /\/folders\//.test(href) });
  }
  return out;
}
async function listFolder(id) {
  const r = await fetchT(`https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(id)}`);
  if (r.status === 404) throw new Error('Không thấy thư mục Drive (link sai hoặc đã xoá)');
  if (!r.ok) throw new Error(`Google Drive trả lỗi ${r.status}`);
  const html = await r.text();
  if (/ServiceLogin|accounts\.google\.com\/v3\/signin/.test(html) && !/flip-entry/.test(html)) throw new Error('Thư mục Drive chưa chia sẻ công khai: bấm Chia sẻ → "Bất kỳ ai có đường liên kết" → Người xem');
  return parseFolderHtml(html);
}
/** Liệt kê đệ quy: [{ id, name, album }] */
async function listDrive(rootId) {
  const files = [];
  const walk = async (id, album, depth) => {
    const entries = await listFolder(id);
    for (const e of entries) {
      if (files.length >= LIMIT.files) return;
      if (e.folder) { if (depth < LIMIT.depth) await walk(e.id, album || e.name, depth + 1); continue; }
      files.push({ id: e.id, name: e.name, album: album || 'Chung' });
    }
  };
  await walk(rootId, '', 0);
  return files;
}
async function downloadDrive(id, dest, maxBytes) {
  const r = await fetchT(`https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`, {}, 10 * 60000);
  if (!r.ok) throw new Error(`tải lỗi ${r.status}`);
  if (/text\/html/i.test(r.headers.get('content-type') || '')) throw new Error('file chưa chia sẻ công khai hoặc Drive chặn tải');
  const len = Number(r.headers.get('content-length') || 0);
  if (len && len > maxBytes) throw new Error(`file quá lớn (${Math.round(len / 1048576)} MB)`);
  const tmp = dest + '.part';
  const out = fs.createWriteStream(tmp);
  let size = 0;
  try {
    for await (const chunk of r.body) {
      size += chunk.length;
      if (size > maxBytes) throw new Error(`file quá lớn (> ${Math.round(maxBytes / 1048576)} MB)`);
      if (!out.write(chunk)) await new Promise(res => out.once('drain', res));
    }
    await new Promise((res, rej) => out.end(err => (err ? rej(err) : res())));
    fs.renameSync(tmp, dest);
  } catch (e) {
    out.destroy();
    try { fs.unlinkSync(tmp); } catch {}
    throw e;
  }
  return size;
}
// Chỉ đọc danh sách file trên Drive (không tải). File đã tải từ bản cũ -> xoá để trả lại bộ nhớ.
async function syncDrive(uid) {
  const c = cfg(uid);
  const fid = folderIdOf(c.driveUrl);
  if (!fid) return;
  const list = await listDrive(fid);
  const next = {};
  const skipped = [];
  for (const f of list) {
    const kind = kindOf(f.name);
    if (!kind) { skipped.push(`${f.album}/${f.name}: không phải ảnh JPG/PNG/WEBP hoặc video MP4`); continue; }
    next[f.id] = { name: f.name, album: f.album, kind, file: f.id + '.' + extOf(f.name), at: c.drive?.[f.id]?.at || Date.now() };
  }
  c.drive = next;
  c.driveSkipped = skipped.slice(0, 50);
  purgeDriveDir(uid);
}
// Xoá mọi file Drive đang nằm trên máy (trừ file đang được gửi dở)
const inUse = new Map(); // đường dẫn -> số lượt đang gửi
function purgeDriveDir(uid) {
  const dir = driveDir(uid);
  let n = 0;
  try { for (const f of fs.readdirSync(dir)) { const p = path.join(dir, f); if (inUse.get(p)) continue; try { fs.unlinkSync(p); n++; } catch {} } } catch {}
  if (n) console.log(`[Kho ảnh/video] ${uid}: đã xoá ${n} file Drive trên máy (chỉ tải khi gửi khách)`);
}
/** Tải về đúng các file Drive cần gửi (file trên máy giữ nguyên). Trả lại danh sách file có sẵn để gửi. */
async function ensure(uid, files) {
  uid = clean(uid);
  const c = cfg(uid);
  const dir = driveDir(uid);
  const byFile = new Map(Object.entries(c.drive || {}).map(([id, v]) => [path.join(dir, v.file), { id, ...v }]));
  const out = [];
  for (const f of files || []) {
    const d = byFile.get(f);
    if (!d) { if (fs.existsSync(f)) out.push(f); continue; }
    inUse.set(f, (inUse.get(f) || 0) + 1);
    if (!fs.existsSync(f)) {
      try {
        fs.mkdirSync(dir, { recursive: true });
        await downloadDrive(d.id, f, d.kind === 'video' ? LIMIT.videoBytes : LIMIT.imageBytes);
      } catch (e) {
        console.warn(`[Kho ảnh/video] tải ${d.album}/${d.name} từ Drive lỗi:`, e?.message || e);
        inUse.set(f, inUse.get(f) - 1);
        continue;
      }
    }
    out.push(f);
  }
  return out;
}
/** Gửi xong: xoá bản Drive vừa tải + ảnh thu nhỏ tạm. Không bao giờ xoá file trong thư mục trên máy của anh/chị. */
function release(uid, files) {
  try { uid = clean(uid); } catch { return; }
  const safe = [path.resolve(driveDir(uid)), path.resolve(cacheDir(uid, 'img'))].map(p => p.toLowerCase() + path.sep);
  for (const f of new Set(files || [])) {
    if (!f) continue;
    const abs = path.resolve(f);
    if (!safe.some(r => abs.toLowerCase().startsWith(r))) continue;
    const left = (inUse.get(abs) || inUse.get(f) || 0) - 1;
    if (left > 0) { inUse.set(f, left); continue; }
    inUse.delete(f); inUse.delete(abs);
    try { fs.unlinkSync(abs); } catch {}
  }
}

// ---------------------------------------------------------------------------
// Thư mục trên máy
// ---------------------------------------------------------------------------
function scanLocal(uid, force) {
  const c = cfg(uid);
  const dir = c.localDir;
  if (!dir) return { files: [], skipped: [] };
  const hit = localCache.get(uid);
  if (!force && hit && hit.dir === dir && Date.now() - hit.at < 60000) return hit;
  const files = [];
  const skipped = [];
  if (!fs.existsSync(dir)) {
    const r = { at: Date.now(), dir, files, skipped, error: 'Không thấy thư mục trên máy (đã đổi tên / xoá / ổ đĩa chưa cắm?)' };
    localCache.set(uid, r);
    return r;
  }
  const walk = (d, album, depth) => {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (files.length >= LIMIT.files) return;
      if (e.name.startsWith('.') || e.name.startsWith('~$')) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (depth < LIMIT.depth) walk(p, album || e.name, depth + 1); continue; }
      const kind = kindOf(e.name);
      const a = album || 'Chung';
      if (!kind) { if (!/\.(ini|db|txt|json)$/i.test(e.name)) skipped.push(`${a}/${e.name}: không phải ảnh JPG/PNG/WEBP hoặc video MP4`); continue; }
      let st;
      try { st = fs.statSync(p); } catch { continue; }
      const max = kind === 'video' ? LIMIT.videoBytes : LIMIT.imageBytes;
      if (st.size > max) { skipped.push(`${a}/${e.name}: file quá lớn (${Math.round(st.size / 1048576)} MB, tối đa ${max / 1048576} MB)`); continue; }
      files.push({ name: e.name, album: a, kind, size: st.size, file: p, mtime: st.mtimeMs });
    }
  };
  walk(dir, '', 0);
  const r = { at: Date.now(), dir, files, skipped: skipped.slice(0, 50) };
  localCache.set(uid, r);
  return r;
}

// ---------------------------------------------------------------------------
// Album
// ---------------------------------------------------------------------------
function albumsOf(uid) {
  const c = cfg(uid);
  let aliases = [];
  try { aliases = unitAliases(uid) || []; } catch {}
  const byCode = new Map(aliases.map(a => [codeKey(a.code), a]));
  const map = new Map();
  const add = (f, src) => {
    // "A1504", "a 1504", "A-1504" cùng 1 căn -> chung 1 album
    const unit = byCode.get(codeKey(f.album));
    const k = unit ? 'unit:' + codeKey(unit.code) : albumKey(f.album);
    if (!map.has(k)) map.set(k, { key: k, name: unit ? unit.code : String(f.album).trim(), unit, images: [], videos: [], sources: new Set() });
    const a = map.get(k);
    a.sources.add(src);
    (f.kind === 'video' ? a.videos : a.images).push({ name: f.name, file: f.file, size: f.size, src });
  };
  for (const f of scanLocal(uid).files) add(f, 'may');
  const dd = driveDir(uid);
  for (const v of Object.values(c.drive || {})) add({ ...v, file: path.join(dd, v.file) }, 'drive');
  const out = [];
  for (const a of map.values()) {
    a.images.sort((x, y) => natural(x.name, y.name));
    a.videos.sort((x, y) => natural(x.name, y.name));
    const unit = a.unit;
    out.push({
      id: 'al' + hash(a.key).slice(0, 12),
      name: a.name,
      unit: unit ? { code: unit.code, alias: unit.alias } : null,
      images: a.images,
      videos: a.videos,
      sources: [...a.sources],
    });
  }
  return out.sort((x, y) => (x.unit ? 0 : 1) - (y.unit ? 0 : 1) || natural(x.name, y.name));
}
const stem = n => String(n).replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
const meaningful = n => !/^(img|dsc|vid|video|pxl|mvimg|photo|image|z\d+|screenshot|\d+)[\s_\-]*\d*$/i.test(stem(n));
/** Danh sách album gửi cho AI (giống ảnh trong kho: id, title, description, tags, send_when) */
function catalog(uid) {
  try { uid = clean(uid); } catch { return []; }
  return albumsOf(uid).filter(a => a.images.length || a.videos.length).slice(0, LIMIT.albums).map(a => {
    const what = a.unit ? a.unit.alias : `"${a.name}"`;
    const names = [...a.images, ...a.videos].map(f => f.name).filter(meaningful).slice(0, 15).map(stem);
    const count = [a.images.length && `${Math.min(a.images.length, LIMIT.perSendImages)} ảnh`, a.videos.length && `${Math.min(a.videos.length, LIMIT.perSendVideos)} video`].filter(Boolean).join(' + ');
    return {
      id: a.id,
      title: a.unit ? `ALBUM ảnh/video ${a.unit.alias}` : `ALBUM ảnh/video ${a.name}`,
      description: `Chọn mã này thì app gửi cả album: ${count} của ${what}.${names.length ? ` Gồm: ${names.join('; ')}.` : ''}`,
      tags: a.unit ? [a.unit.alias, 'ảnh căn', 'video căn'] : [a.name],
      send_when: a.unit
        ? `khách muốn xem ảnh / video / hình thực tế của ${a.unit.alias} (hoặc AI đang giới thiệu căn này và khách chưa xem ảnh)`
        : `khách muốn xem ảnh / video về ${a.name}`,
    };
  });
}
/** Đổi mã album -> file cần gửi */
function resolve(uid, id, opts = {}) {
  try { uid = clean(uid); } catch { return null; }
  const a = albumsOf(uid).find(x => x.id === id);
  if (!a) return null;
  const all = !!opts.all;
  // File Drive chưa có trên máy: vẫn trả về, lúc gửi mới tải (ensure)
  const ok = f => f.src === 'drive' || fs.existsSync(f.file);
  const images = a.images.slice(0, all ? LIMIT.allImages : LIMIT.perSendImages).filter(ok).map(f => f.file);
  const videos = a.videos.slice(0, all ? LIMIT.allVideos : LIMIT.perSendVideos).filter(ok).map(f => f.file);
  if (!images.length && !videos.length) return null;
  return { id: a.id, title: a.unit ? `Album ${a.unit.alias}` : `Album ${a.name}`, album: true, images, videos };
}
function thumbOf(file, w = 160) {
  try {
    const { nativeImage } = require('electron');
    const ni = nativeImage.createFromPath(file);
    return ni.isEmpty() ? '' : ni.resize({ width: w, quality: 'good' }).toDataURL();
  } catch { return ''; }
}
function albumThumb(uid, id) {
  const r = resolve(uid, id);
  return r?.images[0] ? thumbOf(r.images[0]) : '';
}

// ---------------------------------------------------------------------------
// Chuẩn bị gửi: thu nhỏ ảnh lớn, đọc thông tin + ảnh bìa video
// ---------------------------------------------------------------------------
function prepImage(uid, file) {
  try {
    const st = fs.statSync(file);
    const { nativeImage } = require('electron');
    const ni = nativeImage.createFromPath(file);
    if (ni.isEmpty()) return file;
    const { width, height } = ni.getSize();
    if (st.size <= 3 * 1024 * 1024 && Math.max(width, height) <= 2560 && extOf(file) !== 'webp') return file;
    const out = path.join(cacheDir(uid, 'img'), hash(file + st.size + st.mtimeMs).slice(0, 20) + '.jpg');
    if (!fs.existsSync(out)) {
      fs.mkdirSync(path.dirname(out), { recursive: true });
      const r = width >= height ? ni.resize({ width: Math.min(width, 2048), quality: 'best' }) : ni.resize({ height: Math.min(height, 2048), quality: 'best' });
      fs.writeFileSync(out, r.toJPEG(88));
    }
    return out;
  } catch { return file; }
}
async function probeVideo(uid, file) {
  const st = fs.statSync(file);
  const key = hash(file + st.size + st.mtimeMs).slice(0, 20);
  const dir = cacheDir(uid, 'vid');
  const metaF = path.join(dir, key + '.json');
  const thumbF = path.join(dir, key + '.jpg');
  try { const m = JSON.parse(fs.readFileSync(metaF, 'utf8')); if (fs.existsSync(thumbF)) return { ...m, thumb: thumbF }; } catch {}
  const { BrowserWindow, nativeImage } = require('electron');
  const { pathToFileURL } = require('url');
  const win = new BrowserWindow({ show: false, width: 400, height: 300, webPreferences: { webSecurity: false, sandbox: false, backgroundThrottling: false } });
  try {
    await win.loadURL('about:blank');
    const src = JSON.stringify(pathToFileURL(file).href);
    const r = await Promise.race([
      win.webContents.executeJavaScript(`new Promise((res, rej) => {
        const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.src = ${src};
        v.onerror = () => rej(new Error('không đọc được video (cần MP4 H.264)'));
        v.onloadedmetadata = () => { v.currentTime = Math.min(1, (v.duration || 2) / 3); };
        v.onseeked = () => {
          const w = v.videoWidth, h = v.videoHeight, k = Math.min(1, 1280 / Math.max(w, h));
          const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
          c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
          res({ duration: v.duration, width: w, height: h, jpg: c.toDataURL('image/jpeg', 0.85) });
        };
      })`),
      new Promise((_, rej) => setTimeout(() => rej(new Error('đọc video quá lâu')), 25000)),
    ]);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(thumbF, nativeImage.createFromDataURL(r.jpg).toJPEG(85));
    const meta = { duration: r.duration, width: r.width, height: r.height };
    fs.writeFileSync(metaF, JSON.stringify(meta));
    return { ...meta, thumb: thumbF };
  } finally { try { win.destroy(); } catch {} }
}
const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} quá ${Math.round(ms / 1000)} giây`)), ms))]);
function imageSource(file) {
  const { nativeImage } = require('electron');
  const data = fs.readFileSync(file);
  const ni = nativeImage.createFromPath(file);
  const { width, height } = ni.isEmpty() ? { width: 0, height: 0 } : ni.getSize();
  return { data, filename: path.basename(file), metadata: { totalSize: data.length, width, height } };
}
/**
 * Gửi 1 video: tải video + ảnh bìa lên Zalo rồi gửi dạng VIDEO xem ngay trong khung chat.
 * Không được thì gửi dạng file MP4 (khách bấm vào vẫn xem được).
 */
async function sendVideo(uid, api, threadId, file, type = 0) {
  uid = clean(uid);
  let why = '';
  try {
    const p = await probeVideo(uid, file);
    const up = (await withTimeout(api.uploadAttachment([file], String(threadId), type), 5 * 60000, 'tải video lên Zalo'))?.[0];
    if (!up?.fileUrl) throw new Error('Zalo không trả link video');
    const th = (await withTimeout(api.uploadAttachment([imageSource(p.thumb)], String(threadId), type), 60000, 'tải ảnh bìa'))?.[0];
    const thumbUrl = th?.hdUrl || th?.normalUrl || th?.thumbUrl;
    if (!thumbUrl) throw new Error('Zalo không trả link ảnh bìa');
    const res = await api.sendVideo({ videoUrl: up.fileUrl, thumbnailUrl: thumbUrl, duration: Math.round((p.duration || 0) * 1000), width: p.width || 1280, height: p.height || 720 }, String(threadId), type);
    return { ok: true, mode: 'video', res };
  } catch (e) { why = e?.message || String(e); }
  console.warn('[Kho ảnh/video] gửi dạng video lỗi, chuyển gửi dạng file:', why);
  const res = await withTimeout(api.sendMessage({ msg: '', attachments: [file] }, String(threadId), type), 5 * 60000, 'gửi file video');
  return { ok: true, mode: 'file', why, res };
}

// ---------------------------------------------------------------------------
// Cấu hình / đồng bộ / giao diện
// ---------------------------------------------------------------------------
function view(uid) {
  uid = clean(uid);
  const c = cfg(uid);
  const local = scanLocal(uid);
  const albums = albumsOf(uid);
  return {
    driveUrl: c.driveUrl || '', localDir: c.localDir || '', every: everyMs(c) / 60000,
    lastSyncAt: c.lastSyncAt || 0, lastTryAt: c.lastTryAt || 0, lastError: c.lastError || '',
    syncing: syncing.has(uid),
    localError: local.error || '',
    skipped: [...(local.skipped || []), ...(c.driveSkipped || [])].slice(0, 60),
    driveFiles: Object.keys(c.drive || {}).length, localFiles: local.files.length,
    limits: { perSendImages: LIMIT.perSendImages, perSendVideos: LIMIT.perSendVideos, imageMB: LIMIT.imageBytes / 1048576, videoMB: LIMIT.videoBytes / 1048576 },
    albums: albums.map(a => ({
      id: a.id, name: a.name, unit: a.unit, images: a.images.length, videos: a.videos.length, sources: a.sources,
      thumbs: a.images.slice(0, 4).map(f => thumbOf(f.file, 96)).filter(Boolean),
      videoNames: a.videos.slice(0, 4).map(f => f.name),
    })),
  };
}
async function setConfig(uid, patch = {}) {
  uid = clean(uid);
  const c = cfg(uid);
  let driveChanged = false;
  if (patch.driveUrl !== undefined) {
    const u = String(patch.driveUrl || '').trim();
    if (u && !folderIdOf(u)) throw new Error('Link không đúng dạng link THƯ MỤC Google Drive (…/drive/folders/…)');
    if (folderIdOf(u) !== folderIdOf(c.driveUrl)) {
      driveChanged = true;
      purgeDriveDir(uid);
      c.drive = {}; c.driveSkipped = []; c.lastSyncAt = 0; c.lastError = '';
    }
    c.driveUrl = u;
  }
  if (patch.localDir !== undefined) { c.localDir = String(patch.localDir || '').trim(); localCache.delete(uid); }
  if (patch.every !== undefined) {
    const e = Number(patch.every);
    if (!EVERY_CHOICES.includes(e)) throw new Error('Thời gian đồng bộ không hợp lệ');
    c.every = e;
  }
  save();
  if (driveChanged && c.driveUrl) sync(uid).catch(() => {});
  broadcast('media:update', { uid });
  return view(uid);
}
async function sync(uid) {
  uid = clean(uid);
  if (syncing.has(uid)) return syncing.get(uid);
  const c = cfg(uid);
  const job = (async () => {
    localCache.delete(uid);
    if (!c.driveUrl) { broadcast('media:update', { uid }); return view(uid); }
    c.lastTryAt = Date.now();
    broadcast('media:update', { uid });
    try {
      await syncDrive(uid);
      c.lastSyncAt = Date.now(); c.lastError = '';
      console.log(`[Kho ảnh/video] ${uid}: Drive ${Object.keys(c.drive || {}).length} file`);
    } catch (e) {
      c.lastError = e?.name === 'AbortError' ? 'Google Drive phản hồi quá lâu' : (e?.message || String(e));
    }
    save();
    return view(uid);
  })().finally(() => { syncing.delete(uid); broadcast('media:update', { uid }); });
  syncing.set(uid, job);
  return job;
}
function init(storageRoot, deps = {}) {
  ROOT = path.join(storageRoot, 'data', 'media');
  FILE = path.join(ROOT, 'config.json');
  broadcast = deps.broadcast || (() => {});
  if (deps.unitAliases) unitAliases = deps.unitAliases;
  load();
  clearInterval(timer);
  timer = setInterval(() => {
    const now = Date.now();
    for (const [uid, c] of Object.entries(state)) {
      if (!c.driveUrl || syncing.has(uid)) continue;
      const last = Math.max(c.lastSyncAt || 0, c.lastTryAt || 0);
      const wait = c.lastError ? Math.min(everyMs(c), 10 * 60000) : everyMs(c);
      if (now - last >= wait) sync(uid).catch(() => {});
    }
  }, 60000);
  // mở app: đồng bộ sau 20 giây
  setTimeout(() => { for (const [uid, c] of Object.entries(state)) if (c.driveUrl) sync(uid).catch(() => {}); }, 20000);
}

module.exports = { init, view, setConfig, sync, catalog, resolve, ensure, release, albumThumb, prepImage, sendVideo, _probe: probeVideo, _internal: { folderIdOf, parseFolderHtml, listDrive, albumsOf, scanLocal, kindOf, codeKey, state: () => state, LIMIT } };
