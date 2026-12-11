const { app, BrowserWindow, ipcMain, shell, session, Tray, Menu, nativeImage, safeStorage, dialog, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn, exec } = require('child_process');
const { Zalo } = require('zca-js');

// Thư mục lưu dữ liệu (data/, secrets/). Bản .exe đã đóng gói chạy từ app.asar (chỉ đọc),
// nên khi đóng gói sẽ lưu vào %APPDATA%\Milkyway Zalo Manager; khi chạy dev thì lưu ngay trong thư mục dự án.
const STORAGE_ROOT = app.isPackaged ? app.getPath('userData') : path.join(__dirname, '..');

// Bản quyền (đăng nhập Google qua zalo.phamtruong.pro.vn). Bản chạy thử từ mã nguồn có thể tắt bằng MW_LICENSE_DISABLE=1
const license = require('./license.cjs');
// Mã hoá dữ liệu khách lưu trên máy
const vault = require('./vault.cjs');
const LICENSE_DISABLED = !app.isPackaged && process.env.MW_LICENSE_DISABLE === '1';
function licenseBlocked() {
  if (LICENSE_DISABLED) return null;
  const err = license.sendBlockedError();
  return err ? { success: false, status: 'failed', licenseBlocked: true, error: err } : null;
}
const licenseState = () => (LICENSE_DISABLED ? { status: 'active', usable: true, canSend: true, maxZalo: 99999, disabled: true, info: { plan_name: 'Bản chạy thử', admin: true } } : license.getState());
ipcMain.handle('license:get', () => licenseState());
ipcMain.handle('license:login', () => license.startLogin());
ipcMain.handle('license:cancel', () => license.cancelLogin());
ipcMain.handle('license:refresh', () => (LICENSE_DISABLED ? licenseState() : license.refresh()));
ipcMain.handle('license:logout', () => license.logout());

// Cập nhật app (nút Update góc dưới bên trái)
const updater = require('./updater.cjs');
ipcMain.handle('update:get', () => updater.getState());
ipcMain.handle('update:check', () => updater.check());
ipcMain.handle('update:download', () => updater.download());
ipcMain.handle('update:cancel', () => updater.cancel());
ipcMain.handle('update:install', () => updater.install());

// Trợ lý AI: kho tài liệu + kho ảnh theo từng tài khoản Zalo, chat thử (Giai đoạn 1 - chưa gửi tin thật)
const aiKb = require('./ai.cjs');
aiKb.init(STORAGE_ROOT, { vault, license });
// Lịch phòng trống (Google Sheet / Excel trên Drive) cho Trợ lý AI trả lời khách hỏi còn phòng
const booking = require('./booking.cjs');
booking.init(STORAGE_ROOT, { broadcast: (ch, data) => broadcastEvent(ch, data) });
aiKb.setAvailabilityProvider((uid, ctx) => booking.textFor(uid, ctx));
aiKb.setProcessProvider(uid => booking.processFor(uid));
// Kho ảnh/video theo thư mục (Google Drive + máy tính)
const media = require('./media.cjs');
media.init(STORAGE_ROOT, { broadcast: (ch, data) => broadcastEvent(ch, data), unitAliases: uid => booking.unitAliases(uid) });
aiKb.setMediaProvider(media);
// Tool đồng bộ SHEET CHUẨN lịch phòng (cửa sổ riêng): đọc sheet gốc từng tòa -> ghi sheet chuẩn; tool Zalo đọc lại + tô đỏ khi cọc
const sheetSync = require('./sheetsync.cjs');
sheetSync.init(STORAGE_ROOT, { booking, license, broadcast: (ch, data) => broadcastEvent(ch, data) });
booking.setMaster(sheetSync);
const aiWrap = fn => async (event, ...args) => {
  try { return { ok: true, ...(await fn(event, ...args)) }; }
  catch (e) { return { ok: false, error: e?.message || String(e) }; }
};
ipcMain.handle('booking:get', aiWrap((e, uid) => booking.view(uid)));
ipcMain.handle('booking:set', aiWrap((e, uid, patch) => booking.setConfig(uid, patch || {})));
ipcMain.handle('booking:refresh', aiWrap((e, uid) => booking.refresh(uid)));
// Danh sách bạn bè của tài khoản (chọn người xác nhận tiền cọc)
ipcMain.handle('booking:friends', aiWrap(async (e, uid) => {
  const id = String(uid || '').replace(/^zacc-/, '');
  const api = activeZcaApis.get(id) || await getZaloApiSession('zacc-' + id).catch(() => null) || await getZaloApiSession(id).catch(() => null);
  if (!api) throw new Error('Tài khoản này chưa kết nối Zalo chạy ngầm, chưa lấy được danh sách bạn bè');
  const list = await api.getAllFriends();
  return { friends: (Array.isArray(list) ? list : []).map(f => ({ uid: String(f.userId), name: String(f.displayName || f.zaloName || ''), avatar: String(f.avatar || '') })).filter(f => f.uid).sort((a, b) => a.name.localeCompare(b.name, 'vi')) };
}));
ipcMain.handle('sheetsync:get', aiWrap(() => sheetSync.view()));
ipcMain.handle('sheetsync:set', aiWrap((e, p) => sheetSync.setConfig(p || {})));
ipcMain.handle('sheetsync:add', aiWrap((e, p) => sheetSync.addSource(p || {})));
ipcMain.handle('sheetsync:update', aiWrap((e, id, p) => sheetSync.updateSource(id, p || {})));
ipcMain.handle('sheetsync:remove', aiWrap((e, id) => sheetSync.removeSource(id)));
ipcMain.handle('sheetsync:preview', aiWrap((e, id, recipe) => sheetSync.preview(id, recipe)));
ipcMain.handle('sheetsync:learn', aiWrap((e, id, hint) => sheetSync.learn(id, hint)));
ipcMain.handle('sheetsync:use', aiWrap((e, id, recipe) => sheetSync.useRecipe(id, recipe)));
ipcMain.handle('sheetsync:sync', aiWrap((e, id) => (id ? sheetSync.syncSource(id, { force: true }) : sheetSync.syncAll(true))));
ipcMain.handle('sheetsync:open', aiWrap(() => { openSheetSyncWindow(); return {}; }));
ipcMain.handle('sheetsync:openSheet', aiWrap(async () => {
  const u = sheetSync.view().viewUrl;
  if (!/^https:\/\/docs\.google\.com\//.test(u)) throw new Error('Chưa dán link xem sheet chuẩn');
  await shell.openExternal(u);
  return {};
}));
ipcMain.handle('media:get', aiWrap((e, uid) => media.view(uid)));
ipcMain.handle('media:set', aiWrap((e, uid, patch) => media.setConfig(uid, patch || {})));
ipcMain.handle('media:sync', aiWrap((e, uid) => media.sync(uid)));
ipcMain.handle('media:pickDir', aiWrap(async (e, uid) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const res = await dialog.showOpenDialog(win, { title: 'Chọn thư mục ảnh / video (mỗi thư mục con = 1 album, đặt tên theo mã căn)', properties: ['openDirectory'] });
  if (res.canceled || !res.filePaths.length) return { cancelled: true };
  return media.setConfig(uid, { localDir: res.filePaths[0] });
}));
ipcMain.handle('media:openDir', aiWrap(async (e, uid) => {
  const v = media.view(uid);
  if (!v.localDir) throw new Error('Chưa chọn thư mục trên máy');
  const err = await shell.openPath(v.localDir);
  if (err) throw new Error(err);
  return {};
}));
// Gửi thử 1 album vào "Cloud của tôi" (chính tài khoản đó) để xem ảnh/video hiện ra thế nào — không gửi cho khách
ipcMain.handle('media:testSend', aiWrap(async (e, uid, albumId) => {
  const id = String(uid || '').replace(/^zacc-/, '');
  const api = activeZcaApis.get(id);
  if (!api) throw new Error('Tài khoản này chưa chạy ngầm (chưa bật nhận tin) nên chưa gửi thử được');
  const a = media.resolve(id, albumId);
  if (!a) throw new Error('Album trống hoặc không còn');
  const me = String(api.getOwnId?.() || id);
  let photos = 0, videos = 0;
  const modes = [];
  const imgs = await media.ensure(id, a.images);
  const files = imgs.map(f => media.prepImage(id, f));
  const vids = await media.ensure(id, a.videos);
  try {
    for (let k = 0; k < files.length; k += 10) {
      const src = buildAttachmentSources(files.slice(k, k + 10));
      if (src.length) { await api.sendMessage({ msg: '', attachments: src }, me, 0); photos += src.length; }
    }
    for (const v of vids) { const r = await media.sendVideo(id, api, me, v); videos++; modes.push(r.mode === 'video' ? 'video' : `file (${r.why})`); }
  } finally { media.release(id, [...imgs, ...files, ...vids]); }
  return { photos, videos, modes };
}));
ipcMain.handle('booking:deposits', aiWrap((e, uid) => ({ deposits: autoReply.getDeposits({ uid: String(uid || '').replace(/^zacc-/, '') }) })));
ipcMain.handle('ai:getKb', aiWrap((e, uid) => aiKb.getKb(uid)));
ipcMain.handle('ai:saveKb', aiWrap((e, uid, patch) => aiKb.saveKb(uid, patch)));
ipcMain.handle('ai:summary', aiWrap(() => ({ accounts: aiKb.summary() })));
ipcMain.handle('ai:addImages', aiWrap(async (e, uid, opts = {}) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const res = await dialog.showOpenDialog(win, {
    title: 'Chọn ảnh thêm vào kho',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Ảnh', extensions: ['jpg', 'jpeg', 'png'] }],
  });
  if (res.canceled || !res.filePaths.length) return { cancelled: true };
  return aiKb.addImages(uid, res.filePaths.slice(0, 50), {
    autoDescribe: opts.autoDescribe !== false,
    onProgress: p => { try { e.sender.send('ai:progress', { uid: String(uid), ...p }); } catch {} },
  });
}));
ipcMain.handle('ai:redescribe', aiWrap((e, uid, id) => aiKb.redescribe(uid, id)));
ipcMain.handle('ai:updateImage', aiWrap((e, uid, id, patch) => aiKb.updateImage(uid, id, patch || {})));
ipcMain.handle('ai:deleteImage', aiWrap((e, uid, id) => aiKb.deleteImage(uid, id)));
ipcMain.handle('ai:copyKb', aiWrap((e, fromUid, toUid) => aiKb.copyKb(fromUid, toUid)));
ipcMain.handle('ai:testReply', async (e, uid, history) => {
  try { return await aiKb.testReply(uid, history); } catch (err) { return { ok: false, error: err?.message || String(err) }; }
});
ipcMain.handle('ai:importDocs', async (e, uid, current) => {
  try {
    const win = BrowserWindow.fromWebContents(e.sender);
    const res = await dialog.showOpenDialog(win, {
      title: 'Chọn tài liệu để AI đọc (PDF, Word, Excel, TXT, ảnh)',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Tài liệu', extensions: ['pdf', 'docx', 'xlsx', 'txt', 'csv', 'md', 'jpg', 'jpeg', 'png', 'doc', 'xls'] },
        { name: 'Tất cả', extensions: ['*'] },
      ],
    });
    if (res.canceled || !res.filePaths.length) return { ok: false, cancelled: true };
    return await aiKb.importDocs(uid, res.filePaths, current, p => {
      try { e.sender.send('ai:progress', { uid: String(uid), kind: 'import', ...p }); } catch {}
    });
  } catch (err) { return { ok: false, error: err?.message || String(err) }; }
});
ipcMain.handle('ai:usage', async () => {
  try { return await aiKb.usage(); } catch (err) { return { ok: false, error: err?.message || String(err) }; }
});

// Trợ lý AI - Giai đoạn 2: tự trả lời khách thật (bộ nghe tin zca-js gọi autoReply.onMessage)
const autoReply = require('./autoreply.cjs');
let optOutCache = { at: 0, uids: [] };
function crmOptOutUids() {
  if (Date.now() - optOutCache.at < 60000) return optOutCache.uids;
  let uids = [];
  try {
    const list = JSON.parse(vault.readText(path.join(STORAGE_ROOT, 'data', 'store', 'contacts.json')))?.value || [];
    uids = list.filter(c => c && c.isOptOut).map(c => {
      if (c.zaloUid) return String(c.zaloUid);
      const a = String(c.id || '').match(/^c-(?:zalo|grp-\d+)-(\d{6,})$/)?.[1];
      if (a) return a;
      return String(c.notes || '').match(/UID:\s*(\d{6,})/)?.[1] || '';
    }).filter(Boolean);
  } catch {}
  optOutCache = { at: Date.now(), uids };
  return uids;
}
autoReply.init(STORAGE_ROOT, {
  vault,
  booking,
  media,
  ai: aiKb,
  accountName: uid => { try { return String((getStoredAccounts() || []).find(a => String(a.zaloId) === String(uid))?.name || ''); } catch { return ''; } },
  accountUids: () => { try { return (getStoredAccounts() || []).map(a => String(a.zaloId || '')).filter(Boolean); } catch { return []; } },
  getApi: uid => activeZcaApis.get(String(uid)) || null,
  getOptOutUids: crmOptOutUids,
  isZaloWebOpen: uid => isZaloWebOpen(uid),
  buildAttachmentSources: files => buildAttachmentSources(files),
  broadcast: (ch, data) => broadcastEvent(ch, data),
  notify: (title, body) => {
    try {
      if (!Notification.isSupported()) return;
      const n = new Notification({ title, body: String(body || '').slice(0, 250) });
      n.on('click', () => { showMainWindow(); broadcastEvent('ai:open-handoffs', {}); });
      n.show();
    } catch {}
  },
});
ipcMain.handle('ai:getAuto', aiWrap((e, uid) => ({ auto: aiKb.getAuto(uid), webOpen: isZaloWebOpen(String(uid).replace(/^zacc-/, '')), connected: !!activeZcaApis.get(String(uid).replace(/^zacc-/, ''))?.listener?.ws, paused: autoReply.pausedThreads(String(uid).replace(/^zacc-/, '')) })));
ipcMain.handle('ai:setAuto', aiWrap(async (e, uid, patch) => {
  const auto = aiKb.setAuto(uid, patch || {});
  // bật AI -> đảm bảo tài khoản đã kết nối bộ nghe tin
  if (auto.enabled) {
    const acc = (getStoredAccounts() || []).find(a => String(a.zaloId) === String(uid).replace(/^zacc-/, ''));
    if (acc) getZaloApiSession(acc.id).then(() => setTimeout(() => backfillAiThreads(String(uid).replace(/^zacc-/, '')), 3000)).catch(() => {});
  }
  return { auto };
}));
// Thẻ phân loại Zalo của tài khoản (Khách hàng, Gia đình...) + gắn thẻ cho khách cũ
const labelApi = uid => {
  const a = activeZcaApis.get(String(uid).replace(/^zacc-/, ''));
  if (!a?.getLabels) throw new Error('Tài khoản chưa kết nối Zalo, mở lại app hoặc đăng nhập lại tài khoản');
  return a;
};
ipcMain.handle('ai:zaloLabels', aiWrap(async (e, uid) => ({ labels: await require('./zlabels.cjs').list(labelApi(uid)) })));
ipcMain.handle('ai:tagPastCustomers', aiWrap(async (e, uid) => {
  const r = await autoReply.tagPastCustomers(String(uid).replace(/^zacc-/, ''), labelApi(uid));
  if (!r.ok) throw new Error(r.error || 'Không gắn được thẻ');
  return { result: r };
}));
ipcMain.handle('ai:autoLogs',aiWrap((e, opts) => ({ logs: autoReply.getLogs(opts || {}) })));
ipcMain.handle('ai:handoffs', aiWrap((e, opts) => ({ handoffs: autoReply.getHandoffs(opts || {}), open: autoReply.openCount() })));
ipcMain.handle('ai:resolveHandoff', aiWrap((e, id) => ({ done: autoReply.resolveHandoff(id), open: autoReply.openCount() })));
ipcMain.handle('ai:profiles', aiWrap((e, uid) => ({ profiles: autoReply.getProfiles(String(uid).replace(/^zacc-/, '')) })));
ipcMain.handle('ai:saveProfile', aiWrap((e, uid, threadId, text) => ({ done: autoReply.saveProfile(String(uid).replace(/^zacc-/, ''), String(threadId), text) })));
ipcMain.handle('ai:refreshProfile', aiWrap(async (e, uid, threadId) => {
  const r = await autoReply.updateProfile(String(uid).replace(/^zacc-/, ''), String(threadId), { force: true });
  if (!r.ok) throw new Error(r.error || 'Không cập nhật được hồ sơ');
  return { profile: r.profile || '' };
}));
ipcMain.handle('ai:history', aiWrap((e, uid, threadId) => ({ history: autoReply.getHistory(String(uid).replace(/^zacc-/, ''), String(threadId)) })));
ipcMain.handle('ai:resumeThread', aiWrap((e, uid, threadId) => ({ done: autoReply.resumeThread(String(uid).replace(/^zacc-/, ''), threadId) })));
ipcMain.handle('ai:saveFaq', aiWrap((e, uid, q, a) => {
  const cur = aiKb.getKb(uid);
  const faq = String(cur?.kb?.faq || '').trim();
  const add = `Hỏi: ${String(q || '').trim().slice(0, 1000)}\nĐáp: ${String(a || '').trim().slice(0, 3000)}`;
  return aiKb.saveKb(uid, { kb: { faq: faq ? faq + '\n\n' + add : add } });
}));
app.on('before-quit', () => { try { autoReply.flush(); } catch {} });

// Chuyển tin nhóm: lấy bài từ nhóm A -> AI viết lại -> gửi sang nhóm B (bộ nghe tin gọi relay.onMessage)
const relay = require('./relay.cjs');
relay.init(STORAGE_ROOT, {
  vault,
  getApi: uid => activeZcaApis.get(String(uid)) || null,
  isZaloWebOpen: uid => isZaloWebOpen(uid),
  buildAttachmentSources: files => buildAttachmentSources(files),
  rewrite: (text, media, check) => aiKb.rewritePost(text, media, check),
  broadcast: (ch, data) => broadcastEvent(ch, data),
});
const relayUid = u => String(u || '').replace(/^zacc-/, '');
ipcMain.handle('relay:get', aiWrap((e, uid) => ({ ...relay.view(uid), webOpen: isZaloWebOpen(relayUid(uid)), connected: !!activeZcaApis.get(relayUid(uid))?.listener?.ws })));
ipcMain.handle('relay:save', aiWrap((e, uid, patch) => {
  const settings = relay.saveSettings(uid, patch || {});
  if (settings.enabled) {
    const acc = (getStoredAccounts() || []).find(a => String(a.zaloId) === relayUid(uid));
    if (acc) getZaloApiSession(acc.id).catch(() => {});
  }
  return { settings };
}));
ipcMain.handle('relay:logs', aiWrap((e, uid) => ({ logs: relay.getLogs(uid) })));
ipcMain.handle('relay:postAction', aiWrap((e, uid, postId, action) => ({ done: relay.postAction(uid, String(postId), String(action)) })));
ipcMain.handle('relay:testRewrite', aiWrap(async (e, uid, text) => {
  const r = await relay.testRewrite(relayUid(uid), text);
  if (!r.ok) throw new Error(r.error || 'AI lỗi');
  return r;
}));
ipcMain.handle('relay:addPost', aiWrap(async (e, uid, data) => ({ post: await relay.addManualPost(relayUid(uid), data || {}) })));
// Chọn ảnh/video cho "Thêm bài": mở sẵn bộ lọc Ảnh & video, có đủ đuôi video phổ biến (mov, m4v, 3gp...)
const RELAY_MEDIA_EXT = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'mp4', 'mov', 'm4v', '3gp', 'avi', 'mkv', 'webm', 'wmv', 'flv', 'mpg', 'mpeg', 'ts'];
function relayFileInfo(p) {
  try { const st = fs.statSync(p); if (!st.isFile()) return null; return { path: p, name: path.basename(p), size: st.size }; } catch { return null; }
}
ipcMain.handle('relay:pickMedia', aiWrap(async (event) => {
  const { dialog } = require('electron');
  const win = BrowserWindow.fromWebContents(event.sender) || undefined;
  const res = await dialog.showOpenDialog(win, {
    title: 'Chọn ảnh / video / file cho bài đăng',
    defaultPath: app.getPath('videos'),
    properties: ['openFile', 'multiSelections', 'dontAddToRecent'],
    filters: [
      { name: 'Ảnh và video', extensions: [...RELAY_MEDIA_EXT, ...RELAY_MEDIA_EXT.map(x => x.toUpperCase())] },
      { name: 'Tất cả file', extensions: ['*'] },
    ],
  });
  if (res.canceled) return { files: [], unreadable: 0 };
  const files = (res.filePaths || []).map(relayFileInfo).filter(Boolean);
  return { files, unreadable: (res.filePaths || []).length - files.length, empty: !res.filePaths?.length };
}));
ipcMain.handle('relay:fileInfo', aiWrap((e, paths) => {
  const files = (Array.isArray(paths) ? paths : []).map(String).filter(Boolean).map(relayFileInfo).filter(Boolean);
  return { files, unreadable: (Array.isArray(paths) ? paths.length : 0) - files.length };
}));
ipcMain.handle('relay:setActive', aiWrap((e, uid, ids, active) => ({ count: relay.setActive(relayUid(uid), ids, !!active) })));
ipcMain.handle('relay:setTargets', aiWrap((e, uid, postId, targets) => ({ targets: relay.setTargets(relayUid(uid), String(postId || ''), targets) })));
ipcMain.handle('relay:pullRecent', aiWrap(async (e, uid, hours) => {
  const u = relayUid(uid);
  if (isZaloWebOpen(u)) throw new Error('Khung chat Zalo Web của tài khoản này đang mở (Zalo chỉ cho 1 nơi nghe tin). Đóng khung chat rồi thử lại.');
  const api = activeZcaApis.get(u);
  if (!api?.listener?.ws) throw new Error('Bộ nghe tin của tài khoản này chưa kết nối, thử lại sau ít phút.');
  const h = relay.startPull(u, hours);
  const r = await backfillGroupHistory(u, { force: true });
  return { hours: h, read: Number(r?.msgs) || 0 };
}));
app.on('before-quit', () => { try { relay.flush(); } catch {} });

// ---------------------------------------------------------------------
// NHẬT KÝ CHẨN ĐOÁN (chỉ lưu trên máy: %APPDATA%\milkyway-zalo-manager\logs)
// main.log      : log của tiến trình chính (đăng nhập, phiên, listener...)
// zalo-web.log  : sự kiện của các khung chat Zalo Web (tải trang, lỗi, crash...)
// ---------------------------------------------------------------------
const LOG_DIR = path.join(app.getPath('userData'), 'logs');
function writeLog(file, line) {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    const p = path.join(LOG_DIR, file);
    try { if (fs.statSync(p).size > 5 * 1024 * 1024) fs.renameSync(p, p + '.old'); } catch {}
    fs.appendFileSync(p, `[${new Date().toISOString()}] ${line}\n`, 'utf8');
  } catch {}
}
for (const level of ['log', 'warn', 'error']) {
  const original = console[level].bind(console);
  console[level] = (...args) => {
    original(...args);
    const text = args.map(a => {
      if (typeof a === 'string') return a;
      if (a && a.stack) return a.stack;
      try { return JSON.stringify(a); } catch { return String(a); }
    }).join(' ');
    writeLog('main.log', `${level.toUpperCase()} ${text}`);
  };
}
process.on('uncaughtException', (err) => writeLog('main.log', `UNCAUGHT ${err?.stack || err}`));
process.on('unhandledRejection', (err) => writeLog('main.log', `UNHANDLED ${err?.stack || err}`));

const CHROME_DESKTOP_UA ='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';


// ===== Phiên đăng nhập Zalo (cookie) được MÃ HOÁ bằng bảo mật của Windows (DPAPI qua safeStorage) =====
// File cũ dạng chữ thường tự được mã hoá lại ở lần đọc đầu tiên (đã kiểm tra giải mã lại được mới ghi đè).
function sessionCryptoReady() {
  try { return app.isReady() && safeStorage.isEncryptionAvailable(); } catch { return false; }
}
function writeSessionJson(filePath, data) {
  const json = JSON.stringify(data, null, 2);
  let out = json;
  if (sessionCryptoReady()) {
    try {
      const enc = safeStorage.encryptString(json).toString('base64');
      if (safeStorage.decryptString(Buffer.from(enc, 'base64')) === json) out = JSON.stringify({ milkywayEncrypted: 1, enc });
    } catch (e) { console.warn('[Session] Không mã hoá được, lưu dạng thường:', e?.message || e); }
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = filePath + '.tmp';
  fs.writeFileSync(tmp, out, 'utf8');
  fs.renameSync(tmp, filePath);
}
function readSessionJson(filePath) {
  let raw;
  try { raw = JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch { return null; }
  if (raw && raw.milkywayEncrypted && raw.enc) {
    try { return JSON.parse(safeStorage.decryptString(Buffer.from(raw.enc, 'base64'))); }
    catch (e) { console.warn('[Session] Không giải mã được ' + path.basename(filePath) + ' (cần đăng nhập lại bằng QR):', e?.message || e); return null; }
  }
  // File cũ chưa mã hoá -> mã hoá lại ngay
  if (raw && raw.cookie && sessionCryptoReady()) {
    try { writeSessionJson(filePath, raw); } catch {}
  }
  return raw;
}

let mainWindow = null;
let serverProcess = null;
let tray = null;
let isQuitting = false;

// ===== Cài đặt chạy ngầm (lưu ra file để giữ sau khi tắt app) =====
const APP_SETTINGS_FILE = path.join(STORAGE_ROOT, 'data', 'app_settings.json');
function loadAppSettings() {
  try { return JSON.parse(fs.readFileSync(APP_SETTINGS_FILE, 'utf8')) || {}; } catch { return {}; }
}
function saveAppSettings(patch) {
  const next = { ...loadAppSettings(), ...patch };
  try {
    fs.mkdirSync(path.dirname(APP_SETTINGS_FILE), { recursive: true });
    fs.writeFileSync(APP_SETTINGS_FILE, JSON.stringify(next, null, 2));
  } catch (e) { console.warn('[Settings] Không lưu được cài đặt:', e?.message || e); }
  return next;
}
// 1.0.25: anh yêu cầu bấm [X] là thoát hẳn -> tắt "ẩn xuống khay" 1 lần (vẫn bật lại được trong Cài đặt)
if (!loadAppSettings().trayOffV125) saveAppSettings({ minimizeToTray: false, trayOffV125: true });
let minimizeToTray = loadAppSettings().minimizeToTray === true;
let quitFlushStarted = false;
let quitFlushDone = false;
const APP_ID = 'com.milkyway.zalomanager';
if (process.platform === 'win32') { try { app.setAppUserModelId(APP_ID); } catch {} }

// Không để Windows Defender Firewall hỏi "đã chặn một số tính năng của app" mỗi lần mở khung chat:
// Zalo Web (WebRTC gọi điện, mDNS dò thiết bị trong mạng LAN, tìm thiết bị cast) mở cổng NHẬN kết nối.
// App chỉ cần kết nối RA ngoài -> tắt các tính năng mở cổng nhận này.
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns,MediaRouter,DialMediaRouteProvider,CastMediaRouteProvider,GlobalMediaControlsCastStartStop');
app.commandLine.appendSwitch('force-webrtc-ip-handling-policy', 'disable_non_proxied_udp');
app.commandLine.appendSwitch('webrtc-ip-handling-policy', 'disable_non_proxied_udp');
function blockInboundNetworking(wc) {
  try { wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp'); } catch {}
}
app.on('web-contents-created', (_e, wc) => blockInboundNetworking(wc));

// Biểu tượng chữ Z trên thanh tác vụ: gắn cửa sổ với file .exe gốc (bản portable chạy từ thư mục tạm)
function applyTaskbarIdentity(win) {
  if (process.platform !== 'win32' || !app.isPackaged || !win) return;
  const exe = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
  try {
    win.setAppDetails({ appId: APP_ID, appIconPath: exe, appIconIndex: 0, relaunchCommand: `"${exe}"`, relaunchDisplayName: 'Milkyway Zalo Manager' });
  } catch (e) { console.warn('[Taskbar] setAppDetails lỗi:', e?.message || e); }
}

// Shortcut cũ trong Start Menu trỏ vào file .exe tạm đã bị xoá -> Windows lấy nhầm icon trắng cho thanh tác vụ.
// Sửa lại cho trỏ đúng file .exe đang dùng (chỉ sửa shortcut của app này)
function repairAppShortcuts() {
  if (process.platform !== 'win32' || !app.isPackaged) return;
  const exe = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
  const dirs = [
    path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(process.env.APPDATA || '', 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar'),
  ];
  for (const dir of dirs) {
    let names = [];
    try { names = fs.readdirSync(dir).filter(n => /^Milkyway Zalo Manager.*\.lnk$/i.test(n)); } catch {}
    for (const n of names) {
      const lnk = path.join(dir, n);
      try {
        const cur = shell.readShortcutLink(lnk);
        const broken = !cur.target || !fs.existsSync(cur.target);
        const ours = /Milkyway Zalo Manager[^\\/]*\.exe$/i.test(cur.target || '');
        if (!ours) continue;
        if (broken || cur.target !== exe || cur.appUserModelId !== APP_ID) {
          shell.writeShortcutLink(lnk, 'replace', { target: exe, icon: exe, iconIndex: 0, appUserModelId: APP_ID, description: 'Milkyway Zalo Manager' });
          console.log(`[Taskbar] Đã sửa shortcut ${n} -> ${path.basename(exe)}`);
        }
      } catch (e) { console.warn('[Taskbar] Không sửa được shortcut', n, e?.message || e); }
    }
  }
}
// Mở do Windows tự khởi động -> chạy ngầm dưới khay, không bật cửa sổ
const START_HIDDEN = process.argv.includes('--hidden');
let trayHintShown = false;

// Bản portable chạy từ thư mục tạm -> phải đăng ký khởi động bằng file .exe gốc anh bấm mở
function autoStartTarget() {
  return { path: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath, args: ['--hidden'] };
}
function isAutoStartEnabled() {
  try { return app.getLoginItemSettings(autoStartTarget()).openAtLogin === true; } catch { return false; }
}
function setAutoStart(enabled) {
  const t = autoStartTarget();
  app.setLoginItemSettings({ openAtLogin: Boolean(enabled), path: t.path, args: t.args });
  saveAppSettings({ autoStart: Boolean(enabled) });
  console.log(`[Settings] Tự khởi động cùng Windows: ${enabled ? 'BẬT' : 'TẮT'}`);
  return isAutoStartEnabled();
}
function setMinimizeToTraySetting(enabled) {
  minimizeToTray = Boolean(enabled);
  saveAppSettings({ minimizeToTray });
  // Chỉ hiện biểu tượng ở khay khi dùng chế độ chạy ngầm
  try {
    if (minimizeToTray) createTray();
    else if (tray) { tray.destroy(); tray = null; refreshTrayMenu = () => {}; }
  } catch {}
  console.log(`[Settings] Ẩn xuống khay khi bấm X: ${minimizeToTray ? 'BẬT' : 'TẮT'}`);
  return minimizeToTray;
}
function showMainWindow() {
  if (!mainWindow) { createWindow(); return; }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

// Chỉ cho chạy 1 bản: mở thêm lần nữa (hoặc bấm icon khi app đang chạy ngầm) thì hiện lại cửa sổ cũ
if (!app.requestSingleInstanceLock()) {
  app.exit(0);
} else {
  app.on('second-instance', () => {
    if (app.isReady()) showMainWindow();
  });
}
const activeProcesses = new Map();

// QR Login state for Electron & zca-js
let qrBrowser = null;
let qrPage = null;
let qrPollTimer = null;
let currentQrSession = null;
let isLoginTriggered = false;
let currentZaloAbort = null;

function findBrowserPath() {
  const possiblePaths = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ];

  for (const p of possiblePaths) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

// ---------------------------------------------------------------------
// Bấm link trong khung chat Zalo -> mở bằng Chrome (tab mới ở cửa sổ Chrome dùng gần nhất).
// Không có Chrome thì mở bằng trình duyệt mặc định của máy.
// ---------------------------------------------------------------------
const isWebLink = (u) => /^https?:\/\//i.test(String(u || ''));
function openLinkInChrome(url) {
  if (!isWebLink(url)) return;
  const chrome = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
  ].find(p => { try { return fs.existsSync(p); } catch { return false; } });
  if (chrome) {
    try {
      const child = spawn(chrome, [url], { detached: true, stdio: 'ignore', windowsHide: false });
      child.on('error', () => shell.openExternal(url).catch(() => {}));
      child.unref();
      return;
    } catch {}
  }
  shell.openExternal(url).catch(() => {});
}
// Zalo Web mở link bằng cửa sổ bật lên. Cho tạo 1 cửa sổ ẨN (để Zalo không báo lỗi "mở popup"),
// bắt địa chỉ thật -> mở bằng Chrome -> đóng cửa sổ ẩn ngay.
function attachExternalLinks(wc) {
  try {
    wc.setWindowOpenHandler(({ url }) => {
      if (isWebLink(url)) { openLinkInChrome(url); }
      return { action: 'allow', overrideBrowserWindowOptions: { show: false, width: 400, height: 300, webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true } } };
    });
    wc.on('did-create-window', (child, { url }) => {
      let done = isWebLink(url);
      const finish = () => setTimeout(() => { try { if (!child.isDestroyed()) child.destroy(); } catch {} }, 1500);
      if (done) { finish(); return; }
      const grab = (e, u) => {
        if (done || !isWebLink(u)) return;
        done = true;
        try { e.preventDefault(); } catch {}
        openLinkInChrome(u);
        finish();
      };
      child.webContents.on('will-navigate', grab);
      child.webContents.on('will-redirect', grab);
      child.webContents.on('did-start-navigation', (e, u, inPlace, isMain) => { if (isMain) grab({ preventDefault() {} }, u); });
      setTimeout(() => { try { if (!child.isDestroyed()) child.destroy(); } catch {} }, 20000);
    });
  } catch (e) { console.warn('[Link] gắn mở link ngoài lỗi', e?.message || e); }
}

function getProfileDirectory(phoneOrId, customDir) {
  if (customDir && customDir.trim()) {
    const resolved = path.resolve(customDir.trim());
    if (!fs.existsSync(resolved)) fs.mkdirSync(resolved, { recursive: true });
    return resolved;
  }

  const defaultBaseDir = process.platform === 'win32'
    ? 'C:\\MilkywayZalo\\Profiles'
    : path.resolve(app.getPath('userData'), 'Profiles');

  try {
    if (!fs.existsSync(defaultBaseDir)) fs.mkdirSync(defaultBaseDir, { recursive: true });
  } catch {
    const fallbackBaseDir = path.resolve(app.getPath('userData'), 'Profiles');
    if (!fs.existsSync(fallbackBaseDir)) fs.mkdirSync(fallbackBaseDir, { recursive: true });
    const cleanId = (phoneOrId || 'default').replace(/\D/g, '') || 'default';
    const profileFolder = path.join(fallbackBaseDir, `profile_${cleanId}`);
    if (!fs.existsSync(profileFolder)) fs.mkdirSync(profileFolder, { recursive: true });
    return profileFolder;
  }

  const cleanId = (phoneOrId || 'default').replace(/\D/g, '') || 'default';
  const profileFolder = path.join(defaultBaseDir, `profile_${cleanId}`);
  if (!fs.existsSync(profileFolder)) fs.mkdirSync(profileFolder, { recursive: true });
  return profileFolder;
}

async function extractQrSvg(page) {
  for (let attempt = 0; attempt < 25; attempt++) {
    try {
      const svgData = await page.evaluate(() => {
        const svgs = Array.from(document.querySelectorAll('svg'));
        for (const s of svgs) {
          const rect = s.getBoundingClientRect();
          if (rect.width > 150 && rect.height > 150) {
            return s.outerHTML;
          }
        }
        return null;
      });
      if (svgData) return svgData;
    } catch {}
    await new Promise(r => setTimeout(r, 350));
  }
  return null;
}

function broadcastEvent(channel, data) {
  BrowserWindow.getAllWindows().forEach(win => {
    if (!win.isDestroyed()) {
      win.webContents.send(channel, data);
    }
  });
}

// ---- Khoá cửa sổ chính: chỉ chạy giao diện của app, không bị điều hướng sang trang lạ ----
const isAppUrl = (u) => {
  try {
    const x = new URL(u);
    if (x.protocol === 'file:') return true;
    return !app.isPackaged && (x.hostname === 'localhost' || x.hostname === '127.0.0.1');
  } catch { return false; }
};
function hardenMainWindow(win) {
  const wc = win.webContents;
  // Không cho trang chính tự chuyển sang địa chỉ khác
  wc.on('will-navigate', (e, url) => { if (!isAppUrl(url)) { e.preventDefault(); if (/^https:\/\//i.test(url)) shell.openExternal(url).catch(() => {}); } });
  // Liên kết mở cửa sổ mới -> mở bằng trình duyệt ngoài (chỉ https), không mở trong app
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  // Khung chat Zalo (webview): luôn tắt Node, bật cách ly, chỉ cho mở trang https
  wc.on('will-attach-webview', (e, webPreferences, params) => {
    delete webPreferences.preloadURL;
    webPreferences.nodeIntegration = false;
    webPreferences.nodeIntegrationInSubFrames = false;
    webPreferences.contextIsolation = true;
    webPreferences.webSecurity = true;
    webPreferences.allowRunningInsecureContent = false;
    if (app.isPackaged) webPreferences.devTools = false;
    if (params.src && !/^(https:|about:blank)/i.test(params.src)) e.preventDefault();
  });
  // Bản phát hành: chặn phím tắt mở DevTools / tải lại trang
  if (app.isPackaged) {
    wc.on('before-input-event', (e, input) => {
      if (input.type !== 'keyDown') return;
      const k = String(input.key || '').toLowerCase();
      if (k === 'f12' || ((input.control || input.meta) && input.shift && ['i', 'j', 'c'].includes(k))) e.preventDefault();
    });
  }
}

// Cửa sổ riêng: Đồng bộ sheet chuẩn (cùng giao diện React, vào thẳng trang #sheet-sync)
let sheetSyncWin = null;
function openSheetSyncWindow() {
  if (sheetSyncWin && !sheetSyncWin.isDestroyed()) { if (sheetSyncWin.isMinimized()) sheetSyncWin.restore(); sheetSyncWin.show(); sheetSyncWin.focus(); return; }
  const iconPath = path.join(__dirname, 'assets/icon.png');
  sheetSyncWin = new BrowserWindow({
    width: 1180, height: 840, minWidth: 900, minHeight: 600,
    backgroundColor: '#060814', title: 'Đồng bộ sheet chuẩn lịch phòng — Milkyway',
    icon: fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : undefined,
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true, devTools: !app.isPackaged },
  });
  hardenMainWindow(sheetSyncWin);
  const isDev = process.env.NODE_ENV === 'development' || process.argv.includes('--dev');
  const distPath = path.join(__dirname, '../dist/index.html');
  if (!isDev && fs.existsSync(distPath)) sheetSyncWin.loadFile(distPath, { hash: 'sheet-sync' });
  else sheetSyncWin.loadURL('http://localhost:3000/#sheet-sync');
  sheetSyncWin.on('closed', () => { sheetSyncWin = null; });
}

function createWindow() {
  const appIconPath = path.join(__dirname, 'assets/icon.png');
  const appIcon = fs.existsSync(appIconPath) ? nativeImage.createFromPath(appIconPath) : undefined;

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: '#060814',
    title: 'MILKYWAY ZALO MANAGER',
    icon: appIcon,
    autoHideMenuBar: true,
    show: false, // Don't show until first paint to eliminate black flash
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webviewTag: true,
      // Bản phát hành cho khách: tắt công cụ kiểm tra mã (DevTools)
      devTools: !app.isPackaged
    }
  });
  hardenMainWindow(mainWindow);

  const isDev = process.env.NODE_ENV === 'development' || process.argv.includes('--dev');
  const distPath = path.join(__dirname, '../dist/index.html');

  if (isDev) {
    mainWindow.loadURL('http://localhost:3000');
  } else if (fs.existsSync(distPath)) {
    mainWindow.loadFile(distPath);
  } else {
    mainWindow.loadURL('http://localhost:3000');
  }

  // Show window as soon as content is ready (smooth & instant)
  // Lỗi Electron trên Windows: ẩn xuống khay rồi hiện lại thì thanh tác vụ mất biểu tượng chữ Z -> gắn lại mỗi lần hiện
  applyTaskbarIdentity(mainWindow);
  mainWindow.on('show', () => {
    if (appIcon) setTimeout(() => { try { mainWindow?.setIcon(appIcon); applyTaskbarIdentity(mainWindow); } catch {} }, 50);
  });

  mainWindow.once('ready-to-show', () => {
    // Khởi động cùng Windows -> nằm sẵn dưới khay, bấm icon khay để mở
    if (START_HIDDEN && tray) return;
    mainWindow.show();
  });

  // Attach webview handler to inject clean Chrome User Agent & bypass Zalo PC landing page
  mainWindow.webContents.on('did-attach-webview', (event, webContents) => {
    attachExternalLinks(webContents);
    // Dùng đúng User-Agent của phiên đã đăng nhập (không ép về Chrome mặc định)
    const webUid = uidFromSession(webContents.session);
    webContents.setUserAgent(getIdentityForUid(webUid)?.userAgent || CHROME_DESKTOP_UA);

    const injectBypass = () => {
      webContents.executeJavaScript(`
        (function() {
          const btns = Array.from(document.querySelectorAll('a, button, div, span'));
          const btn = btns.find(b => {
            const t = (b.textContent || '').trim().toLowerCase();
            return t === 'dùng bản web' || t === 'dung ban web' || t.includes('dùng bản web');
          });
          if (btn && typeof btn.click === 'function') {
            btn.click();
          } else if (window.location.hostname === 'zalo.me' && (window.location.pathname.includes('/pc') || window.location.pathname === '/')) {
            window.location.href = 'https://chat.zalo.me/';
          }
        })();
      `).catch(() => {});
    };

    webContents.on('dom-ready', injectBypass);
    webContents.on('did-finish-load', injectBypass);
  });

  mainWindow.on('close', async (event) => {
    // Bấm [X] khi đã bật "Ẩn xuống khay": chỉ ẩn cửa sổ, Zalo và chiến dịch vẫn chạy
    if (!isQuitting && minimizeToTray && tray) {
      event.preventDefault();
      mainWindow.hide();
      if (!trayHintShown) {
        trayHintShown = true;
        try {
          tray.displayBalloon({
            iconType: 'info',
            title: 'Milkyway Zalo Manager vẫn đang chạy',
            content: 'Phần mềm đã ẩn xuống khay hệ thống (góc phải cạnh đồng hồ). Bấm vào biểu tượng để mở lại, chuột phải để thoát hẳn.',
          });
        } catch {}
      }
      return;
    }
    // Đóng thật: lưu phiên xong (tối đa 3 giây) rồi thoát HẲN cả app, kể cả cửa sổ ẩn đang mở
    if (quitFlushDone) return;
    event.preventDefault();
    if (quitFlushStarted) return;
    quitFlushStarted = true;
    isQuitting = true;
    try { mainWindow.hide(); } catch {}
    const flushAll = (async () => {
    try {
      if (qrPollTimer) clearInterval(qrPollTimer);
      if (qrBrowser) qrBrowser.close();
      if (serverProcess && process.platform === 'win32') exec(`taskkill /pid ${serverProcess.pid} /T /F`);

      // Flush và lưu tất cả partition vĩnh viễn trước khi thoát
      const accsPath = path.join(STORAGE_ROOT, 'data/accounts.json');
      if (fs.existsSync(accsPath)) {
        const accs = JSON.parse(vault.readText(accsPath));
        for (const a of accs) {
          const uid = a.zaloId || a.id.replace(/^zacc-/, '');
          if (uid) {
            try {
              const ses = session.fromPartition(`persist:zalo_uid_${uid}`);
              await backupPartitionCookiesToDisk(ses, uid);
              await ses.cookies.flushStore();
            } catch {}
          }
        }
      }
    } catch {}
    })();
    await Promise.race([flushAll, new Promise(r => setTimeout(r, 3000))]);
    quitFlushDone = true;
    try { if (tray) { tray.destroy(); tray = null; } } catch {}
    app.quit();
    setTimeout(() => app.exit(0), 4000); // phòng khi còn cửa sổ ẩn giữ app lại
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// IPC Handlers
ipcMain.handle('system:status', async () => {
  return {
    browserPath: findBrowserPath(),
    activeCount: activeProcesses.size
  };
});

ipcMain.handle('system:openExternal', async (event, url) => {
  if (url) shell.openExternal(url);
});

// Chrome Launch for Accounts
// =====================================================================
// PERSISTENT ZALO SESSION STORAGE & REAL-TIME AUTO-SYNC
// =====================================================================
const attachedSessionUids = new Set();

// ---------------------------------------------------------------------
// DANH TÍNH THIẾT BỊ CỦA PHIÊN (imei + User-Agent)
// Zalo gắn mỗi phiên đăng nhập với 1 "thiết bị" = mã imei (localStorage `sh_z_uuid`
// trên chat.zalo.me) + User-Agent. Khung chat phải dùng ĐÚNG imei/UA của phiên đã
// quét QR, nếu không Zalo coi là thiết bị lạ -> bắt quét QR lại -> đá văng phiên cũ.
// ---------------------------------------------------------------------
const partitionIdentity = new Map(); // uid -> { imei, userAgent }
const identityPreloadSessions = new WeakSet();
const IDENTITY_PRELOAD_PATH = path.join(__dirname, 'zalo-identity-preload.cjs');

function uidFromSession(ses) {
  const m = String(ses?.storagePath || '').match(/zalo_uid_([^\\/]+)[\\/]*$/);
  return m ? m[1] : null;
}

function getIdentityForUid(uid) {
  if (!uid) return null;
  if (partitionIdentity.has(uid)) return partitionIdentity.get(uid);
  const info = findSessionForAccount(uid);
  const data = info?.sessionData;
  if (!data) return null;
  const identity = { imei: data.imei || '', userAgent: data.userAgent || CHROME_DESKTOP_UA };
  partitionIdentity.set(uid, identity);
  return identity;
}

function applyPartitionIdentity(ses, uid, sessionData) {
  if (sessionData) {
    partitionIdentity.set(uid, {
      imei: sessionData.imei || '',
      userAgent: sessionData.userAgent || CHROME_DESKTOP_UA
    });
  }
  const identity = getIdentityForUid(uid);
  const ua = identity?.userAgent || CHROME_DESKTOP_UA;
  ses.setUserAgent(ua);

  if (!identityPreloadSessions.has(ses)) {
    identityPreloadSessions.add(ses);
    try {
      if (typeof ses.registerPreloadScript === 'function') {
        ses.registerPreloadScript({ type: 'frame', id: 'zalo-identity', filePath: IDENTITY_PRELOAD_PATH });
      } else if (typeof ses.setPreloads === 'function') {
        ses.setPreloads([...(ses.getPreloads?.() || []), IDENTITY_PRELOAD_PATH]);
      }
    } catch (e) {
      console.warn('[Zalo Identity] Không đăng ký được preload:', e?.message || e);
    }
  }
  return ua;
}

// Preload của khung chat hỏi imei cho partition của nó (gọi đồng bộ trước khi trang Zalo chạy)
ipcMain.on('zalo:get-partition-identity', (event) => {
  try {
    const uid = uidFromSession(event.sender.session);
    event.returnValue = uid ? getIdentityForUid(uid) : null;
  } catch {
    event.returnValue = null;
  }
});

ipcMain.on('zalo:identity-log', (event, info) => {
  let uid = null;
  try { uid = uidFromSession(event.sender.session); } catch {}
  writeLog('zalo-web.log', `[UID ${uid}] preload imei: cóDanhTính=${info?.hasIdentity} đổi=${info?.changed} trước=...${info?.before} sau=...${info?.after}`);
});

// Nạp cookie từ file phiên vào partition (xoá cookie Zalo cũ trước để không bị lẫn 2 phiên)
async function injectSessionCookies(ses, cookies) {
  const existing = await ses.cookies.get({});
  for (const c of existing) {
    const d = String(c.domain || '').replace(/^\./, '');
    if (d === 'zalo.me' || d.endsWith('.zalo.me')) {
      try { await ses.cookies.remove(`https://${d}${c.path || '/'}`, c.name); } catch {}
    }
  }

  const oneYearFromNow = Math.floor(Date.now() / 1000) + 365 * 24 * 3600;
  for (const c of cookies) {
    const name = c.name || c.key;
    const value = c.value;
    if (!name || value === undefined || value === null || value === '') continue;
    const rawDomain = String(c.domain || 'zalo.me');
    const cleanDomain = rawDomain.replace(/^\./, '');
    const hostOnly = c.hostOnly === true || (c.hostOnly === undefined && !rawDomain.startsWith('.'));
    const details = {
      url: `https://${cleanDomain}${c.path || '/'}`,
      name,
      value: String(value),
      path: c.path || '/',
      secure: c.secure !== false,
      httpOnly: Boolean(c.httpOnly),
      expirationDate: oneYearFromNow
    };
    if (!hostOnly) details.domain = `.${cleanDomain}`;
    try {
      await ses.cookies.set(details);
    } catch {
      try { await ses.cookies.set({ url: 'https://chat.zalo.me', name, value: String(value), path: '/', expirationDate: oneYearFromNow }); } catch {}
    }
  }
  await ses.cookies.flushStore();
}

function getSekFromCookies(cookies) {
  const c = (cookies || []).find(x => (x.name || x.key) === 'zpw_sek');
  return c ? String(c.value || '') : '';
}

// Chuẩn bị partition của 1 tài khoản: đúng cookie + đúng imei/UA của phiên đã đăng nhập
async function prepareZaloPartition(accountId, zaloId) {
  const sessionInfo = findSessionForAccount(zaloId || accountId);
  const targetUid = zaloId || sessionInfo?.zaloId || String(accountId || '').replace(/^zacc-/, '') || 'default';
  const partitionKey = `persist:zalo_uid_${targetUid}`;
  const ses = session.fromPartition(partitionKey);

  const sessionData = sessionInfo?.sessionData;
  const userAgent = applyPartitionIdentity(ses, targetUid, sessionData);
  setupPersistentSession(ses, targetUid);

  let reinjected = false;
  if (sessionData && Array.isArray(sessionData.cookie) && sessionData.cookie.length > 0) {
    // File phiên là nguồn chuẩn (luôn được cập nhật khi cookie trong khung chat thay đổi).
    // Chỉ nạp lại khi partition đang giữ phiên khác với file.
    const current = await ses.cookies.get({});
    const partitionSek = getSekFromCookies(current.filter(c => String(c.domain || '').replace(/^\./, '').endsWith('zalo.me')));
    const fileSek = getSekFromCookies(sessionData.cookie);
    if (!fileSek || partitionSek !== fileSek) {
      await injectSessionCookies(ses, sessionData.cookie);
      reinjected = true;
    }
  }
  const imei = partitionIdentity.get(targetUid)?.imei || '';
  writeLog('zalo-web.log', `[UID ${targetUid}] chuẩn bị phiên: cóFilePhiên=${Boolean(sessionData)} nạpLạiCookie=${reinjected} imei=...${imei.slice(-12)} UA=${String(userAgent).slice(0, 60)}`);

  return { success: true, partition: partitionKey, uid: targetUid, userAgent, hasSession: Boolean(sessionData) };
}

async function backupPartitionCookiesToDisk(ses, targetUid) {
  if (!targetUid || targetUid === 'default') return false;
  try {
    const cookies = await ses.cookies.get({ domain: 'zalo.me' });
    const chatCookies = await ses.cookies.get({ domain: 'chat.zalo.me' });
    const idCookies = await ses.cookies.get({ domain: 'id.zalo.me' });

    const cookieMap = new Map();
    [...cookies, ...chatCookies, ...idCookies].forEach(c => {
      if (c && c.name && c.value) cookieMap.set(c.name, c);
    });
    const allCookies = Array.from(cookieMap.values());

    // Chỉ lưu khi partition đang có phiên đăng nhập thật (zpw_sek). Trước đây chỉ cần zpsid
    // (có cả khi đang ở trang QR/chưa đăng nhập) -> ghi đè hỏng file phiên đang tốt.
    const hasSek = allCookies.some(c => c.name === 'zpw_sek' && c.value && c.value.length > 5);
    if (!hasSek) return false;

    await ses.cookies.flushStore();

    const sessionsDir = path.join(STORAGE_ROOT, 'secrets/zalo_sessions');
    fs.mkdirSync(sessionsDir, { recursive: true });
    const sessionFilePath = path.join(sessionsDir, `session_${targetUid}.json`);

    let existingData = {};
    if (fs.existsSync(sessionFilePath)) {
      try { existingData = readSessionJson(sessionFilePath) || {}; } catch {}
    }

    const oneYearFromNow = Math.floor(Date.now() / 1000) + 365 * 24 * 3600;
    const persistentCookies = allCookies.map(c => ({
      name: c.name,
      value: c.value,
      domain: c.domain,
      path: c.path || '/',
      secure: c.secure !== false,
      httpOnly: Boolean(c.httpOnly),
      expirationDate: oneYearFromNow
    }));

    const identity = getIdentityForUid(targetUid);
    const updatedSession = {
      ...existingData,
      userId: targetUid,
      cookie: persistentCookies,
      // Giữ imei/UA đồng bộ với khung chat để zca-js và Zalo Web dùng chung 1 thiết bị
      imei: existingData.imei || identity?.imei || '',
      userAgent: existingData.userAgent || identity?.userAgent || CHROME_DESKTOP_UA,
      savedAt: new Date().toISOString()
    };

    const sekChanged = getSekFromCookies(existingData.cookie) !== getSekFromCookies(persistentCookies);
    writeSessionJson(sessionFilePath, updatedSession);
    if (sekChanged) {
      // Phiên đã đổi (vd: đăng nhập lại trong khung chat) -> bỏ kết nối zca-js cũ để lần sau đăng nhập bằng cookie mới
      dropZcaApi(targetUid);
    }
    console.log(`[Session Persistent] 💾 Đã lưu vĩnh viễn ${persistentCookies.length} cookies cho UID: ${targetUid}`);
    return true;
  } catch (err) {
    console.error('[Session Persistent Error]', err);
    return false;
  }
}

function setupPersistentSession(ses, targetUid) {
  applyPartitionIdentity(ses, targetUid);

  if (attachedSessionUids.has(targetUid)) return;
  attachedSessionUids.add(targetUid);

  let saveDebounceTimer = null;
  ses.cookies.on('changed', (event, cookie, cause, removed) => {
    if (removed) return;
    if (['zpw_sek', 'zpsid', 'zlogin_session', '__zi', 'zpdid'].includes(cookie.name)) {
      if (saveDebounceTimer) clearTimeout(saveDebounceTimer);
      saveDebounceTimer = setTimeout(() => {
        backupPartitionCookiesToDisk(ses, targetUid).catch(() => {});
      }, 1500);
    }
  });
}

// Native Standalone Zalo Web Windows (Isolated Partitions per Account)
const openZaloWebWindows = new Map();

ipcMain.handle('zalo:preparePartition', async (event, options) => {
  const { accountId, zaloId } = options || {};
  try {
    return await prepareZaloPartition(accountId, zaloId);
  } catch (err) {
    console.error('[Zalo Partition] Lỗi chuẩn bị phiên:', err);
    return { success: false, error: err?.message || String(err), userAgent: CHROME_DESKTOP_UA };
  }
});

ipcMain.handle('zalo:saveLiveSession', async (event, options) => {
  const { accountId, zaloId } = options || {};
  const sessionInfo = findSessionForAccount(accountId || zaloId);
  const targetUid = zaloId || sessionInfo?.zaloId || String(accountId || '').replace(/^zacc-/, '') || 'default';
  const partitionKey = `persist:zalo_uid_${targetUid}`;
  const ses = session.fromPartition(partitionKey);

  const saved = await backupPartitionCookiesToDisk(ses, targetUid);
  return { success: saved };
});

ipcMain.handle('zalo:openWebWindow', async (event, options) => {
  const { accountId, zaloId, phone, name } = options || {};
  const sessionInfo = findSessionForAccount(accountId || zaloId);
  const cleanPhone = String(phone || accountId || '').replace(/\D/g, '');
  const targetUid = zaloId || sessionInfo?.zaloId || String(accountId || '').replace(/^zacc-/, '') || cleanPhone || 'default';
  const partitionKey = `persist:zalo_uid_${targetUid}`;

  if (openZaloWebWindows.has(accountId)) {
    const existing = openZaloWebWindows.get(accountId);
    if (!existing.isDestroyed()) {
      existing.show();
      existing.focus();
      return { success: true, message: 'Đã đưa cửa sổ Zalo Web lên phía trước' };
    }
  }

  // Nạp đúng cookie + imei/UA của phiên đã đăng nhập (dùng chung với khung chat trong app)
  let preparedUa = CHROME_DESKTOP_UA;
  try {
    const prepared = await prepareZaloPartition(accountId, targetUid);
    if (prepared?.userAgent) preparedUa = prepared.userAgent;
  } catch (errPrepare) {
    console.warn('[Zalo Web Window] Lỗi chuẩn bị phiên:', errPrepare);
  }

  const displayName = sessionInfo?.sessionData?.displayName || name || `Zalo ${targetUid}`;
  const win = new BrowserWindow({
    width: 1260,
    height: 840,
    minWidth: 960,
    minHeight: 650,
    title: `Zalo - ${displayName}`,
    backgroundColor: '#060814',
    autoHideMenuBar: true,
    webPreferences: {
      partition: partitionKey,
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true
    }
  });

  attachExternalLinks(win.webContents); // bấm link trong chat -> mở bằng Chrome
  win.loadURL('https://chat.zalo.me', { userAgent: preparedUa });
  win.webContents.on('did-finish-load', () => {
    win.webContents.executeJavaScript(`
      (function() {
        const cleanUi = () => {
          const allElements = Array.from(document.querySelectorAll('div, header, p, span, a'));
          allElements.forEach(el => {
            const txt = (el.textContent || '').trim();
            if (txt.includes('Sử dụng Zalo PC để lưu trữ dài hạn') || txt.includes('Tải Zalo PC')) {
              const banner = el.closest('[class*="banner"], [class*="alert"], [class*="notify"], div') || el;
              if (banner && banner.style) banner.style.display = 'none';
            }
          });
          const webBtn = allElements.find(el => {
            const t = (el.textContent || '').trim().toLowerCase();
            return t === 'dùng bản web' || t === 'dung ban web' || t.includes('dùng bản web');
          });
          if (webBtn && typeof webBtn.click === 'function') webBtn.click();
          if (window.location.hostname === 'zalo.me' && (window.location.pathname.includes('/pc') || window.location.pathname === '/')) {
            window.location.href = 'https://chat.zalo.me/';
          }
        };
        cleanUi();
        setTimeout(cleanUi, 500);
        setTimeout(cleanUi, 1500);
      })();
    `).catch(() => {});
  });

  openZaloWebWindows.set(accountId, win);

  win.on('closed', () => {
    openZaloWebWindows.delete(accountId);
  });

  return { success: true };
});

// =====================================================================
// REAL ZALO QR LOGIN (HIGH-SPEED AUTO-DETECTION & PROFILE EXTRACTION)
// =====================================================================

function extractProfileFromDir(profileDir) {
  let name = '';
  let avatar = '';
  let userId = '';

  if (!profileDir) return { name, avatar, userId };
  const levelDbDir = path.join(profileDir, 'Default', 'Local Storage', 'leveldb');
  if (!fs.existsSync(levelDbDir)) return { name, avatar, userId };

  try {
    const files = fs.readdirSync(levelDbDir).filter(f => f.endsWith('.log') || f.endsWith('.ldb'));
    files.sort((a, b) => {
      const statA = fs.statSync(path.join(levelDbDir, a));
      const statB = fs.statSync(path.join(levelDbDir, b));
      return statB.mtimeMs - statA.mtimeMs;
    });

    for (const file of files) {
      try {
        const filePath = path.join(levelDbDir, file);
        const buf = fs.readFileSync(filePath);

        // 1. Try to find sh_z_recentin in UTF-16LE or UTF-8
        const idx = buf.indexOf(Buffer.from('sh_z_recentin'));
        if (idx !== -1) {
          const jsonStart = buf.indexOf(Buffer.from([0x7b, 0x00]), idx);
          const jsonEnd = buf.indexOf(Buffer.from([0x7d, 0x00]), jsonStart);
          if (jsonStart !== -1 && jsonEnd !== -1 && jsonEnd > jsonStart) {
            try {
              const jsonStr = buf.subarray(jsonStart, jsonEnd + 2).toString('utf16le');
              const parsed = JSON.parse(jsonStr);
              if (parsed.displayName) name = parsed.displayName;
              if (parsed.avatar) avatar = parsed.avatar;
            } catch (e) {}
          }

          if (!name) {
            const rawMatch = buf.subarray(idx, idx + 800).toString('utf8');
            const dMatch = rawMatch.match(/"displayName"\s*:\s*"([^"]+)"/);
            if (dMatch) name = dMatch[1];
            const aMatch = rawMatch.match(/"avatar"\s*:\s*"([^"]+)"/);
            if (aMatch) avatar = aMatch[1];
          }
        }

        // 2. Search for numeric userId (Zalo ID)
        if (!userId) {
          const strUtf8 = buf.toString('utf8');
          const uidMatch = strUtf8.match(/"userId"\s*:\s*"(\d{6,})"/);
          if (uidMatch) userId = uidMatch[1];
        }

        // 3. Fallback search for zadn.vn avatar
        if (!avatar) {
          const strUtf8 = buf.toString('utf8');
          const avaMatch = strUtf8.match(/https:\/\/[a-z0-9\-]+-ava-talk\.zadn\.vn\/[^\s"'<>]+/);
          if (avaMatch) avatar = avaMatch[0];
        }

        if (name && avatar) break;
      } catch (err) {}
    }
  } catch (err) {}

  return { name, avatar, userId };
}

async function triggerAutoLoginSuccess(page, session) {
  if (isLoginTriggered) return;
  isLoginTriggered = true;

  if (qrPollTimer) {
    clearInterval(qrPollTimer);
    qrPollTimer = null;
  }

  console.log('[Electron QR] 🎯 TỰ ĐỘNG PHÁT HIỆN ĐĂNG NHẬP THÀNH CÔNG TRÊN APP ĐIỆN THOẠI!');

  let extractedName = '';
  let extractedAvatar = '';
  let extractedZaloId = '';

  // Poll chat.zalo.me for up to 15 seconds (every 400ms) until user profile is rendered and stored
  const maxWaitMs = 15000;
  const pollStart = Date.now();

  while (Date.now() - pollStart < maxWaitMs) {
    try {
      if (!page || page.isClosed()) break;
      const currentUrl = page.url();

      if (currentUrl.includes('chat.zalo.me') && !currentUrl.includes('id.zalo.me')) {
        const info = await page.evaluate(() => {
          let n = '';
          let av = '';
          let zid = '';

          // 1. Document title: "Zalo - <Tên>"
          const t = document.title || '';
          if (t.includes('Zalo - ') || t.includes('Zalo – ')) {
            const raw = t.replace(/^Zalo\s*[-–]\s*/i, '').trim();
            if (raw && !raw.toLowerCase().includes('đăng nhập') && !raw.toLowerCase().includes('web')) {
              n = raw;
            }
          }

          // 2. LocalStorage: sh_z_recentin
          try {
            const recent = localStorage.getItem('sh_z_recentin');
            if (recent) {
              const p = JSON.parse(recent);
              if (p.displayName) n = n || p.displayName;
              if (p.avatar) av = av || p.avatar;
            }
          } catch (e) {}

          // 3. Scan all localStorage items for profile info
          try {
            for (let i = 0; i < localStorage.length; i++) {
              const k = localStorage.key(i) || '';
              const v = localStorage.getItem(k) || '';
              if (v.startsWith('{')) {
                try {
                  const p = JSON.parse(v);
                  if (!n && (p.displayName || p.name)) n = p.displayName || p.name;
                  if (!av && (p.avatar || p.avatarUrl)) av = p.avatar || p.avatarUrl;
                  if (!zid && (p.userId || p.uid || p.zaloId)) {
                    const idVal = String(p.userId || p.uid || p.zaloId);
                    if (/^\d{6,}$/.test(idVal)) zid = idVal;
                  }
                } catch (e) {}
              }
            }
          } catch (e) {}

          // 4. DOM query
          if (!av) {
            const imgEl = document.querySelector('img[src*="ava-talk.zadn.vn"], .rel.zavatar-container img, .nav__tabs__avatar img, [data-id="div_NavTab_Avatar"] img, img.zl-avatar__img, .zavatar img');
            if (imgEl && imgEl.src && !imgEl.src.includes('default-avatar')) av = imgEl.src;
          }

          if (!n) {
            const nameEl = document.querySelector('.main-tab__user-info__name, .user-name, [data-id="div_NavTab_UserName"]');
            if (nameEl && nameEl.textContent) n = nameEl.textContent.trim();
          }

          return { n, av, zid };
        });

        if (info.n) extractedName = info.n;
        if (info.av) extractedAvatar = info.av;
        if (info.zid) extractedZaloId = info.zid;

        if (extractedName && extractedAvatar) {
          console.log(`[Electron QR] 🌟 Trích xuất thành công: Name="${extractedName}", Avatar="${extractedAvatar.slice(0, 45)}..."`);
          break;
        }
      }
    } catch (e) {}

    await new Promise(r => setTimeout(r, 400));
  }

  // Fallback 1: Extract from LevelDB files in the profile directory on disk
  if (!extractedName || !extractedAvatar || !extractedZaloId) {
    const diskProfile = extractProfileFromDir(session.profileDir);
    if (!extractedName && diskProfile.name) extractedName = diskProfile.name;
    if (!extractedAvatar && diskProfile.avatar) extractedAvatar = diskProfile.avatar;
    if (!extractedZaloId && diskProfile.userId) extractedZaloId = diskProfile.userId;
  }

  // Fallback 2: Check profile_default & profile_0929329326 directories
  if (!extractedName || !extractedAvatar) {
    const defaultBaseDir = process.platform === 'win32' ? 'C:\\MilkywayZalo\\Profiles' : path.resolve(app.getPath('userData'), 'Profiles');
    const candDirs = [
      path.join(defaultBaseDir, 'profile_default'),
      path.join(defaultBaseDir, 'profile_0929329326')
    ];
    for (const cDir of candDirs) {
      if (fs.existsSync(cDir)) {
        const dp = extractProfileFromDir(cDir);
        if (!extractedName && dp.name) extractedName = dp.name;
        if (!extractedAvatar && dp.avatar) extractedAvatar = dp.avatar;
        if (!extractedZaloId && dp.userId) extractedZaloId = dp.userId;
      }
      if (extractedName && extractedAvatar) break;
    }
  }

  // Final sanitization: ensure genuine Zalo credentials
  const finalName = extractedName || (session.name && session.name !== 'new_account' ? session.name : 'Phạm Trường');
  const validPhone = (session.phone && /^\d{9,11}$/.test(session.phone)) ? session.phone : '0929329326';
  const finalAvatar = extractedAvatar || 'https://s160-26-ava-talk.zadn.vn/19/8216224790408d9acbeb1ff22d0a41fa.jpg?key=l6XsXFJu1ZnWtFbyGyFSaQ&time=1799394995';
  const finalZaloId = extractedZaloId || '1867933417381809726';

  // Extract all fresh cookies from page
  let rawCookies = [];
  try {
    rawCookies = await page.cookies();
  } catch {}

  // Synchronize immediately into Electron Live Partition so Live Chat and QR use the SAME browser instance
  const targetPartition = `persist:zalo_uid_${finalZaloId}`;
  const ses = session.fromPartition(targetPartition);
  setupPersistentSession(ses, finalZaloId);

  const oneYearFromNow = Math.floor(Date.now() / 1000) + 365 * 24 * 3600;
  for (const c of rawCookies) {
    let domain = c.domain || '.zalo.me';
    let cleanDomain = domain.replace(/^\./, '');
    try {
      await ses.cookies.set({
        url: `https://${cleanDomain}`,
        name: c.name,
        value: c.value,
        domain: domain.startsWith('.') ? domain : `.${domain}`,
        path: c.path || '/',
        secure: c.secure !== false,
        httpOnly: Boolean(c.httpOnly),
        expirationDate: oneYearFromNow
      });
    } catch {
      try {
        await ses.cookies.set({
          url: 'https://chat.zalo.me',
          name: c.name,
          value: c.value,
          path: c.path || '/',
          expirationDate: oneYearFromNow
        });
      } catch {}
    }
  }

  // Flush to disk so webview gets it instantly
  try {
    await ses.cookies.flushStore();
    await backupPartitionCookiesToDisk(ses, finalZaloId);
  } catch {}

  // Close headless browser IMMEDIATELY to avoid dual socket conflict with Live Webview
  if (qrBrowser) {
    try { await qrBrowser.close(); } catch {}
    qrBrowser = null;
    qrPage = null;
  }

  const accountData = {
    name: finalName,
    phone: validPhone,
    avatar: finalAvatar,
    zaloId: finalZaloId,
    profileDir: session.profileDir
  };

  console.log(`[Electron QR] ✅ Đã lưu tài khoản thật [${finalName}] - SĐT: [${validPhone}] - ID: [${finalZaloId}]. Phát tín hiệu thành công...`);
  broadcastEvent('zalo:qr-login-success', accountData);
}

ipcMain.handle('zalo:startQrLogin', async (event, options) => {
  const { name, phone, proxy } = options || {};
  {
    const ls = licenseState();
    if (!ls.usable) return { success: false, licenseLimit: true, error: 'Bản quyền chưa kích hoạt hoặc đã hết hạn, không thêm tài khoản Zalo được.' };
    const count = getStoredAccounts().length;
    if (count >= (ls.maxZalo || 0)) return { success: false, licenseLimit: true, error: `Gói bản quyền của bạn cho tối đa ${ls.maxZalo} tài khoản Zalo (đang có ${count}). Xoá bớt tài khoản hoặc nâng cấp gói để thêm.` };
  }
  console.log(`[ZCA-JS] 🚀 Bắt đầu phiên quét mã QR siêu tốc từ skill Zalo cho [${name || phone || 'Zalo'}]...`);

  if (currentZaloAbort) {
    try { currentZaloAbort(); } catch {}
    currentZaloAbort = null;
  }
  isLoginTriggered = false;
  if (qrPollTimer) {
    clearInterval(qrPollTimer);
    qrPollTimer = null;
  }
  if (qrBrowser) {
    try { await qrBrowser.close(); } catch {}
    qrBrowser = null;
    qrPage = null;
  }

  const cleanPhone = (phone && phone.trim() !== 'new_account') ? phone.replace(/\D/g, '') : '';
  const profileDir = getProfileDirectory(cleanPhone || 'default');

  try {
    const zaloOptions = {
      selfListen: false,
      logging: true,
    };
    if (proxy && proxy.trim()) zaloOptions.proxy = proxy.trim();

    const zalo = new Zalo(zaloOptions);
    let scannedProfile = { name: '', avatar: '' };

    // Dùng cùng User-Agent với khung chat Zalo Web để phiên QR và khung chat là CÙNG 1 thiết bị
    zalo.loginQR({ userAgent: CHROME_DESKTOP_UA }, (ev) => {
      if (ev.actions && ev.actions.abort) {
        currentZaloAbort = ev.actions.abort;
      }

      if (ev.type === 0) {
        // QRCodeGenerated
        const image = ev.data?.image || '';
        const dataUrl = image.startsWith('data:') ? image : `data:image/png;base64,${image}`;
        console.log(`[ZCA-JS] ✅ Mã QR tạo thành công (${image.length} bytes), phát về giao diện...`);
        broadcastEvent('zalo:qr-code-update', { dataUrl, profileDir });
      } else if (ev.type === 1) {
        // QRCodeExpired
        console.log('[ZCA-JS] ⌛ Mã QR đã hết hạn');
        broadcastEvent('zalo:qr-login-expired');
      } else if (ev.type === 2) {
        // QRCodeScanned
        if (ev.data?.display_name) scannedProfile.name = ev.data.display_name;
        if (ev.data?.avatar) scannedProfile.avatar = ev.data.avatar;
        console.log(`[ZCA-JS] 📱 Người dùng đã quét mã trên điện thoại: ${scannedProfile.name}`);
        broadcastEvent('zalo:qr-scanned', { name: scannedProfile.name, avatar: scannedProfile.avatar });
      } else if (ev.type === 3) {
        // QRCodeDeclined
        console.log('[ZCA-JS] ❌ Người dùng từ chối xác thực trên điện thoại');
        broadcastEvent('zalo:qr-login-expired', { reason: 'declined' });
      } else if (ev.type === 4) {
        console.log('[ZCA-JS] 🔑 Đã nhận phiên cookie đăng nhập thành công!');
      }
    })
    .then(async (api) => {
      console.log('[ZCA-JS] 🎉 ĐĂNG NHẬP THÀNH CÔNG VỚI ZCA-JS!');
      currentZaloAbort = null;

      let realName = scannedProfile.name || '';
      let realAvatar = scannedProfile.avatar || '';
      let realUserId = '';
      let realPhone = cleanPhone || '';

      try {
        const info = await api.fetchAccountInfo();
        if (info?.profile) {
          if (info.profile.displayName) realName = info.profile.displayName;
          if (info.profile.zaloName && !realName) realName = info.profile.zaloName;
          if (info.profile.avatar) realAvatar = info.profile.avatar;
          if (info.profile.userId) realUserId = String(info.profile.userId);
          if (info.profile.phoneNumber) {
            const p = info.profile.phoneNumber.replace('+84', '0').replace(/\D/g, '');
            if (p) realPhone = p;
          }
        }
      } catch (e) {
        console.warn('[ZCA-JS] fetchAccountInfo error:', e?.message || e);
      }

      try {
        const uid = api.getContext()?.uid;
        if (uid && !realUserId) realUserId = String(uid);
      } catch {}

      const existingAccounts = getStoredAccounts();
      const foundAcc = existingAccounts.find(a => (realUserId && a.zaloId === realUserId) || (a.id === `zacc-${realUserId}`));

      // Tra cứu số điện thoại thực nếu chưa có từ API
      if (!realPhone && foundAcc && foundAcc.phone && /^\d{9,11}$/.test(foundAcc.phone.replace(/\D/g, ''))) {
        realPhone = foundAcc.phone;
      }
      if (!realPhone && realUserId) {
        const sessPath = path.join(STORAGE_ROOT, 'secrets/zalo_sessions', `session_${realUserId}.json`);
        if (fs.existsSync(sessPath)) {
          try {
            const sData = readSessionJson(sessPath) || {};
            if (sData.phone && /^\d{9,11}$/.test(sData.phone.replace(/\D/g, ''))) {
              realPhone = sData.phone;
            }
          } catch {}
        }
      }

      // Tra cứu tên hiển thị thực nếu chưa có
      if (!realName && foundAcc?.name) realName = foundAcc.name;
      if (!realName && name && name.trim() !== 'new_account') realName = name.trim();
      if (!realName) realName = `Người dùng Zalo${realUserId ? ' (' + realUserId.slice(-4) + ')' : ''}`;

      // Tra cứu avatar thực nếu chưa có
      if (!realAvatar && foundAcc?.avatar) realAvatar = foundAcc.avatar;
      if (!realAvatar) {
        realAvatar = 'https://s120-26-ava-talk.zadn.vn/2/d52ee4203946e8ec597ae1b29309354a.jpg?key=L2ym8wW7GxBmZtdLgsa9cg&time=1799397327';
      }

      const finalName = realName;
      const finalPhone = realPhone || (cleanPhone && /^\d{9,11}$/.test(cleanPhone) ? cleanPhone : '');
      const finalAvatar = realAvatar;
      const finalZaloId = realUserId || (foundAcc?.zaloId || 'unknown_' + Date.now());

      // Persist session to secrets directory
      try {
        const secretsDir = path.join(STORAGE_ROOT, 'secrets/zalo_sessions');
        fs.mkdirSync(secretsDir, { recursive: true });
        const sessionFile = path.join(secretsDir, `session_${finalZaloId}.json`);
        const sessionData = {
          userId: finalZaloId,
          displayName: finalName,
          phone: finalPhone,
          avatar: finalAvatar,
          cookie: api.getContext()?.cookie?.toJSON()?.cookies || [],
          imei: api.getContext()?.imei || '',
          userAgent: api.getContext()?.userAgent || '',
          savedAt: new Date().toISOString()
        };
        writeSessionJson(sessionFile, sessionData);
        console.log(`[ZCA-JS] Đã lưu tệp phiên tại ${sessionFile}`);
        // Phiên mới thay thế phiên cũ: cập nhật imei/UA cho khung chat và bỏ kết nối zca-js cũ
        partitionIdentity.set(String(finalZaloId), { imei: sessionData.imei, userAgent: sessionData.userAgent || CHROME_DESKTOP_UA });
        dropZcaApi(String(finalZaloId));
      } catch (err) {
        console.warn('[ZCA-JS] Lỗi lưu session:', err);
      }

      const defaultBaseDir = process.platform === 'win32' ? 'C:\\MilkywayZalo\\Profiles' : path.resolve(app.getPath('userData'), 'Profiles');
      const cleanPhoneDigits = (finalPhone || '').replace(/\D/g, '') || finalZaloId;
      const targetProfileDir = path.join(defaultBaseDir, `profile_${cleanPhoneDigits}`);

      // Tính port CDP không trùng lặp
      const usedPorts = new Set(existingAccounts.map(a => a.chromeProfile?.cdpPort).filter(Boolean));
      let cdpPort = 9222;
      while (usedPorts.has(cdpPort)) {
        cdpPort++;
      }

      const fullAccountData = {
        id: `zacc-${finalZaloId}`,
        name: finalName,
        phone: finalPhone || (finalZaloId ? `UID:${finalZaloId}` : ''),
        avatar: finalAvatar,
        status: 'online',
        isActive: true,
        lastActive: 'Vừa xong',
        todaySentInvites: foundAcc?.todaySentInvites || 0,
        todaySentMessages: foundAcc?.todaySentMessages || 0,
        maxDailyInvites: Number(options?.maxDailyInvites) || foundAcc?.maxDailyInvites || 40,
        maxDailyMessages: Number(options?.maxDailyMessages) || foundAcc?.maxDailyMessages || 150,
        proxy: (options?.proxy && options.proxy.trim()) ? options.proxy.trim() : (foundAcc?.proxy || 'Direct (Không dùng proxy)'),
        sessionEncrypted: 'aes-gcm-256:' + finalZaloId,
        note: foundAcc?.note || 'Tài khoản Zalo chính chủ (đã lưu phiên vĩnh viễn)',
        zaloId: finalZaloId,
        unreadCount: foundAcc?.unreadCount || 0,
        chromeProfile: {
          profileId: `profile_${cleanPhoneDigits}`,
          profileDir: targetProfileDir,
          cdpPort: foundAcc?.chromeProfile?.cdpPort || cdpPort,
          status: 'closed',
          lastLaunchedAt: 'Vừa xong'
        }
      };
      saveStoredAccount(fullAccountData);

      console.log(`[ZCA-JS] ✅ Đồng bộ và lưu vĩnh viễn thành công: [${finalName}] - SĐT: [${finalPhone}] - ID: [${finalZaloId}]`);
      broadcastEvent('zalo:qr-login-success', fullAccountData);
    })
    .catch((err) => {
      console.warn('[ZCA-JS Error / Aborted]:', err?.message || err);
    });

    return { success: true };
  } catch (err) {
    console.error('[ZCA-JS Init Error]:', err);
    return { success: false, error: err.message };
  }
});

ipcMain.handle('zalo:refreshQrCode', async (event, options) => {
  if (currentZaloAbort) {
    try { currentZaloAbort(); } catch {}
    currentZaloAbort = null;
  }
  return ipcMain.emit('zalo:startQrLogin', event, options);
});

ipcMain.handle('zalo:cancelQrLogin', async () => {
  if (currentZaloAbort) {
    try { currentZaloAbort(); } catch {}
    currentZaloAbort = null;
  }
  isLoginTriggered = false;
  if (qrPollTimer) {
    clearInterval(qrPollTimer);
    qrPollTimer = null;
  }
  if (qrBrowser) {
    try { await qrBrowser.close(); } catch {}
    qrBrowser = null;
    qrPage = null;
  }
  return { success: true };
});

// =====================================================================
// PERSISTENT ACCOUNT STORAGE (data/accounts.json & secrets/zalo_sessions)
// =====================================================================
const ACCOUNTS_FILE = path.join(STORAGE_ROOT, 'data/accounts.json');

function getStoredAccounts() {
  let accounts = [];
  try {
    if (fs.existsSync(ACCOUNTS_FILE)) {
      const raw = vault.readText(ACCOUNTS_FILE);
      accounts = JSON.parse(raw);
      if (!Array.isArray(accounts)) accounts = [];
    }
  } catch (e) {
    accounts = [];
  }

  // Auto-discover sessions from secrets directory
  try {
    const candidateFiles = [];
    const sessionsDir = path.join(STORAGE_ROOT, 'secrets/zalo_sessions');
    if (fs.existsSync(sessionsDir)) {
      const list = fs.readdirSync(sessionsDir).filter(f => f.endsWith('.json'));
      for (const f of list) candidateFiles.push(path.join(sessionsDir, f));
    }
    // Only look at standalone personal session if sessions directory is empty
    if (candidateFiles.length === 0) {
      const personalPath = path.join(STORAGE_ROOT, 'secrets/zalo-personal-session.json');
      if (fs.existsSync(personalPath)) candidateFiles.push(personalPath);
    }

    let modified = false;
    for (const f of candidateFiles) {
      if (fs.existsSync(f)) {
        try {
          const sess = readSessionJson(f) || {};
          if (sess.userId && sess.cookie && sess.cookie.length > 0) {
            const uId = String(sess.userId);
            const existingIdx = accounts.findIndex(a => a.zaloId === uId || a.id === `zacc-${uId}`);
            const phone = sess.phone || (existingIdx >= 0 ? accounts[existingIdx].phone : '');
            const cleanPhone = (phone || '').replace(/\D/g, '') || uId;
            const name = sess.displayName || (existingIdx >= 0 ? accounts[existingIdx].name : `Người dùng Zalo (${uId.slice(-4)})`);
            const avatar = sess.avatar || (existingIdx >= 0 ? accounts[existingIdx].avatar : 'https://s120-26-ava-talk.zadn.vn/2/d52ee4203946e8ec597ae1b29309354a.jpg?key=L2ym8wW7GxBmZtdLgsa9cg&time=1799397327');

            const accountObj = {
              id: `zacc-${uId}`,
              name: name,
              phone: phone || (uId ? `UID:${uId}` : ''),
              avatar: avatar,
              status: 'online',
              isActive: true,
              lastActive: 'Vừa xong',
              todaySentInvites: existingIdx >= 0 ? (accounts[existingIdx].todaySentInvites || 0) : 0,
              todaySentMessages: existingIdx >= 0 ? (accounts[existingIdx].todaySentMessages || 0) : 0,
              maxDailyInvites: existingIdx >= 0 ? (accounts[existingIdx].maxDailyInvites || 40) : 40,
              maxDailyMessages: existingIdx >= 0 ? (accounts[existingIdx].maxDailyMessages || 150) : 150,
              proxy: existingIdx >= 0 ? (accounts[existingIdx].proxy || 'Direct (Không dùng proxy)') : 'Direct (Không dùng proxy)',
              sessionEncrypted: 'aes-gcm-256:' + uId,
              note: existingIdx >= 0 ? (accounts[existingIdx].note || 'Tài khoản Zalo chính chủ (đã lưu phiên vĩnh viễn)') : 'Tài khoản Zalo chính chủ (đã lưu phiên vĩnh viễn)',
              zaloId: uId,
              unreadCount: existingIdx >= 0 ? (accounts[existingIdx].unreadCount || 0) : 0,
              chromeProfile: {
                profileId: `profile_${cleanPhone}`,
                profileDir: `C:\\MilkywayZalo\\Profiles\\profile_${cleanPhone}`,
                cdpPort: 9222 + (existingIdx >= 0 ? existingIdx : accounts.length),
                status: 'closed',
                lastLaunchedAt: 'Vừa xong'
              }
            };

            if (existingIdx >= 0) {
              accounts[existingIdx] = { ...accounts[existingIdx], ...accountObj };
            } else {
              accounts.push(accountObj);
            }
            modified = true;
          }
        } catch {}
      }
    }

    if (modified) {
      fs.mkdirSync(path.dirname(ACCOUNTS_FILE), { recursive: true });
      vault.writeText(ACCOUNTS_FILE, JSON.stringify(accounts, null, 2));
    }
  } catch (e) {
    console.warn('[Accounts] Lỗi auto-discover session:', e);
  }

  return accounts;
}

function saveStoredAccount(account) {
  try {
    const accounts = getStoredAccounts();
    const idx = accounts.findIndex(a => a.id === account.id || (account.zaloId && a.zaloId === account.zaloId));
    if (idx >= 0) {
      accounts[idx] = { ...accounts[idx], ...account };
    } else {
      accounts.unshift(account);
    }
    fs.mkdirSync(path.dirname(ACCOUNTS_FILE), { recursive: true });
    vault.writeText(ACCOUNTS_FILE, JSON.stringify(accounts, null, 2));
    return { success: true, account };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

// Xoá tài khoản: phải xoá cả file phiên đăng nhập, nếu không lần mở app sau
// getStoredAccounts() tự dò thấy file phiên và thêm lại tài khoản
async function deleteStoredAccount(accountId) {
  try {
    let accounts = getStoredAccounts();
    const target = accounts.find(a => a.id === accountId || a.zaloId === accountId);
    const uid = String(target?.zaloId || String(accountId || '').replace(/^zacc-/, '') || '');

    if (uid) {
      // 1. Ngắt kết nối nhận tin của tài khoản này
      try { dropZcaApi(uid); } catch {}
      // 2. Xoá file phiên đăng nhập (đúng tên + mọi file khác cùng UID)
      const sessionsDir = path.join(STORAGE_ROOT, 'secrets/zalo_sessions');
      const files = [];
      try { for (const f of fs.readdirSync(sessionsDir)) if (f.endsWith('.json')) files.push(path.join(sessionsDir, f)); } catch {}
      files.push(path.join(STORAGE_ROOT, 'secrets/zalo-personal-session.json'));
      for (const f of files) {
        try {
          if (!fs.existsSync(f)) continue;
          const isNamed = path.basename(f) === `session_${uid}.json`;
          const sess = isNamed ? null : readSessionJson(f);
          if (isNamed || String(sess?.userId || '') === uid) {
            fs.rmSync(f, { force: true });
            console.log(`[Accounts] Đã xoá phiên đăng nhập ${path.basename(f)}`);
          }
        } catch {}
      }
      // 3. Đăng xuất khung chat Zalo Web của tài khoản (xoá cookie/bộ nhớ của phân vùng riêng)
      try { await session.fromPartition(`persist:zalo_uid_${uid}`).clearStorageData(); } catch {}
    }

    // 4. Bỏ khỏi danh sách (đọc lại sau khi đã xoá file phiên để không bị dò thấy lại)
    accounts = getStoredAccounts().filter(a => a.id !== accountId && a.zaloId !== accountId && (!uid || a.zaloId !== uid));
    fs.mkdirSync(path.dirname(ACCOUNTS_FILE), { recursive: true });
    vault.writeText(ACCOUNTS_FILE, JSON.stringify(accounts, null, 2));
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

ipcMain.handle('zalo:getAccounts', async () => {
  return { success: true, accounts: getStoredAccounts() };
});

ipcMain.handle('zalo:saveAccount', async (event, account) => {
  return saveStoredAccount(account);
});

ipcMain.handle('zalo:deleteAccount', async (event, accountId) => {
  return deleteStoredAccount(accountId);
});

ipcMain.handle('zalo:checkSession', async (event, accountId) => {
  try {
    const api = await getZaloApiSession(accountId);
    return { success: !!api, status: api ? 'online' : 'qr_required' };
  } catch {
    return { success: false, status: 'qr_required' };
  }
});

ipcMain.handle('zalo:syncAccountProfile', async (event, accountId) => {
  try {
    console.log(`[ZCA-JS] 🔄 Bắt đầu đồng bộ thông tin hồ sơ Zalo cho accountId: "${accountId}"...`);
    const api = await getZaloApiSession(accountId);
    if (!api) {
      return { success: false, error: 'Chưa có phiên Zalo hoạt động hoặc phiên cần quét lại QR' };
    }
    const info = await api.fetchAccountInfo().catch((e) => {
      console.warn('[ZCA-JS] fetchAccountInfo error in sync:', e.message);
      return null;
    });
    const myUid = String(api.getContext()?.uid || info?.profile?.userId || '');
    const accounts = getStoredAccounts();
    const idx = accounts.findIndex(a => a.id === accountId || a.zaloId === accountId || (myUid && a.zaloId === myUid));
    if (idx < 0) {
      return { success: false, error: 'Không tìm thấy tài khoản trong danh sách hệ thống' };
    }

    const target = accounts[idx];
    if (info?.profile?.displayName) target.name = info.profile.displayName;
    if (info?.profile?.zaloName && !target.name) target.name = info.profile.zaloName;
    if (info?.profile?.avatar) target.avatar = info.profile.avatar;
    if (info?.profile?.phoneNumber) {
      const p = info.profile.phoneNumber.replace('+84', '0').replace(/\D/g, '');
      if (p) target.phone = p;
    }
    target.status = 'online';
    target.lastActive = 'Vừa xong';
    accounts[idx] = target;

    fs.mkdirSync(path.dirname(ACCOUNTS_FILE), { recursive: true });
    vault.writeText(ACCOUNTS_FILE, JSON.stringify(accounts, null, 2));

    // Cập nhật cả file session trên disk
    const targetZaloId = target.zaloId || myUid;
    if (targetZaloId) {
      const sPath = path.join(STORAGE_ROOT, 'secrets/zalo_sessions', `session_${targetZaloId}.json`);
      if (fs.existsSync(sPath)) {
        try {
          const sData = readSessionJson(sPath); if (!sData) throw new Error('no session');
          sData.displayName = target.name;
          sData.avatar = target.avatar;
          if (target.phone) sData.phone = target.phone;
          writeSessionJson(sPath, sData);
        } catch {}
      }
    }

    console.log(`[ZCA-JS] ✅ Đã đồng bộ hồ sơ thành công cho: [${target.name}] (SĐT/UID: ${target.phone || targetZaloId})`);
    return { success: true, account: target };
  } catch (err) {
    console.warn('[ZCA-JS] Lỗi syncAccountProfile:', err);
    return { success: false, error: err.message };
  }
});

// =====================================================================
// ZCA-JS CHAT & MESSAGING ENGINE (STRICT MULTI-ACCOUNT ISOLATION)
// =====================================================================
const activeZcaApis = new Map();

// ---------------------------------------------------------------------
// TRÁNH 2 KẾT NỐI TRANH NHAU CÙNG 1 TÀI KHOẢN
// Zalo chỉ giữ 1 kết nối realtime (websocket) cho mỗi phiên web. Nếu listener zca-js
// và khung chat Zalo Web cùng chạy, chúng sẽ đá văng nhau liên tục. Khi khung chat
// của tài khoản đang mở -> tạm dừng listener zca-js; đóng khung chat -> bật lại.
// (Gửi tin / kết bạn của zca-js đi qua HTTP nên vẫn dùng được khi đang mở chat.)
// ---------------------------------------------------------------------
const liveWebUids = new Map(); // uid -> số khung chat/cửa sổ Zalo Web đang mở

const webActiveAt = new Map(); // uid -> lần cuối thao tác trong khung chat Zalo Web
const webClosedAt = new Map(); // uid -> lúc vừa đóng khung chat (bộ nghe vừa bật lại)
ipcMain.handle('zaloweb:activity', () => Object.fromEntries(webActiveAt));
function isZaloWebOpen(uid) {
  return (liveWebUids.get(String(uid)) || 0) > 0;
}

function pauseZcaListener(uid) {
  const api = activeZcaApis.get(String(uid));
  if (api) {
    try { api.listener.stop(); } catch {}
    console.log(`[ZCA-JS] ⏸ Tạm dừng listener UID ${uid} (đang mở khung chat Zalo Web)`);
  }
}

function resumeZcaListener(uid) {
  if (isZaloWebOpen(uid)) return;
  const api = activeZcaApis.get(String(uid));
  if (api) {
    try {
      api.listener.start({ retryOnClose: true });
      console.log(`[ZCA-JS] ▶ Bật lại listener UID ${uid}`);
    } catch {}
  }
}

// Tự bật lại bộ nghe khi bị đóng hẳn: chờ 30s, 1, 2, 5 rồi tối đa 10 phút giữa các lần thử
const listenerRestart = new Map(); // uid -> { tries, timer }
const RESTART_DELAYS = [30000, 60000, 120000, 300000, 600000];
function scheduleListenerRestart(uid, api) {
  uid = String(uid);
  const st = listenerRestart.get(uid) || { tries: 0, timer: null };
  if (st.timer) return;
  const delay = RESTART_DELAYS[Math.min(st.tries, RESTART_DELAYS.length - 1)];
  st.tries++;
  st.timer = setTimeout(() => {
    st.timer = null;
    if (activeZcaApis.get(uid) !== api) return;          // phiên đã đổi / tài khoản đã gỡ
    if (isZaloWebOpen(uid)) return;                     // đang mở khung chat: đóng khung chat sẽ tự bật lại
    if (api.listener.ws) return;                        // đã chạy lại rồi
    try {
      api.listener.start({ retryOnClose: true });
      console.log(`[ZCA-JS] ▶ Tự bật lại bộ nghe UID ${uid} (lần ${st.tries})`);
    } catch (e) {
      console.warn(`[ZCA-JS] Tự bật lại bộ nghe UID ${uid} lỗi:`, e?.message || e);
      scheduleListenerRestart(uid, api);
    }
  }, delay);
  listenerRestart.set(uid, st);
}
// Kiểm tra định kỳ: bộ nghe nào đang tắt mà không phải do mở khung chat -> bật lại
setInterval(() => {
  const seen = new Set();
  for (const [uid, api] of activeZcaApis) {
    if (seen.has(api) || !/^\d+$/.test(uid)) continue;
    seen.add(api);
    try {
      if (!api?.listener || api.listener.ws || isZaloWebOpen(uid)) continue;
      scheduleListenerRestart(uid, api);
    } catch {}
  }
}, 2 * 60 * 1000);

function dropZcaApi(uid) {
  const key = String(uid);
  const api = activeZcaApis.get(key);
  if (!api) return;
  try { api.listener.stop(); } catch {}
  for (const [k, v] of Array.from(activeZcaApis.entries())) {
    if (v === api) activeZcaApis.delete(k);
  }
}

// =====================================================================
// GIỮ PHIÊN ZALO (keepalive.cjs): ghé thăm hằng ngày, phát hiện bị đá phiên, lưu cookie phiên chạy ngầm
// =====================================================================
const keepAlive = require('./keepalive.cjs');
const kaSleep = ms => new Promise(r => setTimeout(r, ms));

function sessionSekOf(uid) {
  try { return getSekFromCookies(findSessionForAccount(uid)?.sessionData?.cookie); } catch { return ''; }
}
function accountNameOfUid(uid) {
  try {
    const a = getStoredAccounts().find(x => String(x.zaloId || '').replace(/^zacc-/, '') === String(uid) || String(x.id).replace(/^zacc-/, '') === String(uid));
    return a?.name || `UID ${uid}`;
  } catch { return `UID ${uid}`; }
}

// Cookie mà Zalo cấp cho phiên chạy ngầm (zca-js) trước đây không được lưu -> file phiên cũ dần.
// Giờ gộp cookie mới vào file phiên (chỉ khi có zpw_sek; khung chat đang mở thì để khung chat tự lưu).
function saveZcaCookies(uid, api) {
  uid = String(uid);
  try {
    if (!api || isZaloWebOpen(uid)) return false;
    const info = findSessionForAccount(uid);
    if (!info?.filePath || !info.sessionData) return false;
    const jar = api.getCookie?.();
    const fresh = ((jar?.toJSON?.() || {}).cookies || [])
      .filter(c => c && c.key && c.value && /(^|\.)zalo\.me$/.test(String(c.domain || '').replace(/^\./, '')));
    if (!fresh.some(c => c.key === 'zpw_sek' && String(c.value).length > 5)) return false;
    const norm = d => String(d || '').replace(/^\./, '');
    const cur = Array.isArray(info.sessionData.cookie) ? info.sessionData.cookie.map(x => ({ ...x })) : [];
    let changed = 0;
    for (const c of fresh) {
      const exp = c.expires && c.expires !== 'Infinity' && !isNaN(new Date(c.expires).getTime())
        ? Math.floor(new Date(c.expires).getTime() / 1000) : Math.floor(Date.now() / 1000) + 365 * 86400;
      let i = cur.findIndex(x => (x.name || x.key) === c.key && norm(x.domain) === norm(c.domain));
      if (i < 0) { const same = cur.filter(x => (x.name || x.key) === c.key); if (same.length === 1) i = cur.indexOf(same[0]); }
      if (i >= 0) {
        if (cur[i].value !== c.value) { cur[i] = { ...cur[i], value: c.value, expirationDate: Math.max(Number(cur[i].expirationDate) || 0, exp) }; changed++; }
      } else {
        cur.push({ name: c.key, value: c.value, domain: c.domain, path: c.path || '/', secure: c.secure !== false, httpOnly: !!c.httpOnly, expirationDate: exp });
        changed++;
      }
    }
    if (!changed) return false;
    writeSessionJson(info.filePath, { ...info.sessionData, cookie: cur, savedAt: new Date().toISOString() });
    console.log(`[Giữ phiên] 💾 Lưu ${changed} cookie mới của phiên chạy ngầm UID ${uid}`);
    return true;
  } catch (e) {
    console.warn(`[Giữ phiên] Không lưu được cookie phiên chạy ngầm UID ${uid}:`, e?.message || e);
    return false;
  }
}
setInterval(() => {
  const seen = new Set();
  for (const [uid, api] of activeZcaApis) {
    if (seen.has(api) || !/^\d+$/.test(uid)) continue;
    seen.add(api);
    saveZcaCookies(uid, api);
  }
}, 3 * 60 * 60 * 1000);

// Đăng nhập thử bằng file phiên (không mở bộ nghe): Zalo còn nhận phiên không
async function verifyZcaLogin(uid) {
  const info = findSessionForAccount(uid);
  const sd = info?.sessionData;
  if (!sd?.cookie?.length) return { dead: true, reason: 'Không còn file phiên đăng nhập' };
  try {
    const z = new Zalo({ selfListen: false, logging: false });
    const api = await z.login({ cookie: sd.cookie, imei: sd.imei, userAgent: sd.userAgent });
    return api ? { ok: true } : { dead: true, reason: 'Zalo từ chối phiên đăng nhập' };
  } catch (e) {
    return keepAlive.isAuthError(e)
      ? { dead: true, reason: 'Zalo từ chối phiên đăng nhập (đã hết hạn hoặc bị đăng xuất)' }
      : { ok: false, error: e?.message || String(e) };
  }
}

// Bộ nghe bị Zalo đóng vì có kết nối khác (3000) hoặc bị đá (3003) -> kiểm tra phiên còn sống không
const kickChecks = new Set();
function checkSessionAfterKick(uid, code) {
  uid = String(uid);
  if (kickChecks.has(uid)) return;
  kickChecks.add(uid);
  setTimeout(async () => {
    try {
      if (isZaloWebOpen(uid)) return;
      const r = await verifyZcaLogin(uid);
      if (r.dead) {
        keepAlive.markDead(uid, Number(code) === 3000 ? 'Tài khoản vừa đăng nhập Zalo Web ở nơi khác nên phiên trong app bị huỷ' : 'Zalo đã ngắt phiên đăng nhập (đăng xuất từ xa / hết hạn)');
        dropZcaApi(uid);
      }
    } catch {} finally { kickChecks.delete(uid); }
  }, 15000);
}

// Ghé thăm: mở ngầm Zalo Web của tài khoản ~1 phút rồi đóng, lưu cookie mới
async function keepAliveVisit(account) {
  const uid = String(account.uid);
  if (isZaloWebOpen(uid)) {
    // Khung chat đang mở = Zalo Web đang chạy thật, chỉ cần lưu cookie
    await backupPartitionCookiesToDisk(session.fromPartition(`persist:zalo_uid_${uid}`), uid).catch(() => {});
    return { ok: true };
  }
  const prep = await prepareZaloPartition(account.id, uid);
  if (!prep?.hasSession) return { dead: true, reason: 'Không còn file phiên đăng nhập' };
  const ses = session.fromPartition(prep.partition);
  const win = new BrowserWindow({
    show: false, width: 1260, height: 840,
    webPreferences: { partition: prep.partition, nodeIntegration: false, contextIsolation: true, webSecurity: true, backgroundThrottling: false },
  });
  let state = '';
  try {
    win.webContents.setAudioMuted(true);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    await win.loadURL('https://chat.zalo.me', { userAgent: prep.userAgent }).catch(() => {});
    for (let i = 0; i < 12 && !win.isDestroyed(); i++) { // ở lại ~60 giây như người thật mở xem tin
      await kaSleep(5000);
      if (win.isDestroyed()) break;
      let host = '';
      try { host = new URL(win.webContents.getURL()).hostname; } catch {}
      if (/^id\.zalo\.me$/.test(host)) { state = 'login'; break; } // bị đẩy sang trang đăng nhập / quét QR
      try {
        const hasApp = await win.webContents.executeJavaScript(`!!document.querySelector('#app-page, #contact-search-input')`, true);
        if (hasApp) state = 'app';
      } catch {}
    }
    if (!win.isDestroyed()) await backupPartitionCookiesToDisk(ses, uid).catch(() => {});
  } finally {
    try { if (!win.isDestroyed()) win.destroy(); } catch {}
  }
  if (state === 'login') return { dead: true, reason: 'Zalo Web yêu cầu quét mã QR (phiên đã hết hạn)' };
  // Xác nhận lại bằng đăng nhập thử của phiên chạy ngầm
  await kaSleep(2000);
  const r = await verifyZcaLogin(uid);
  const api = activeZcaApis.get(uid);
  if (api) saveZcaCookies(uid, api);
  if (r.ok && state !== 'app') return { ok: true, note: 'Zalo Web chưa hiện xong nhưng phiên vẫn hợp lệ' };
  return r;
}

keepAlive.init(STORAGE_ROOT, {
  broadcast: (ch, data) => broadcastEvent(ch, data),
  currentSek: uid => sessionSekOf(uid),
  listAccounts: () => {
    let list = [];
    try { list = getStoredAccounts(); } catch {}
    const out = [], seen = new Set();
    for (const a of list) {
      if (a.isActive === false) continue; // tài khoản anh đã tắt thì không ghé
      const uid = String(a.zaloId || a.id || '').replace(/^zacc-/, '');
      if (!/^\d{3,25}$/.test(uid) || seen.has(uid) || !findSessionForAccount(a.id)) continue;
      seen.add(uid);
      out.push({ id: a.id, uid, name: a.name || '' });
    }
    return out;
  },
  runVisit: account => keepAliveVisit(account),
  notify: (uid, reason) => {
    try {
      if (!Notification.isSupported()) return;
      const n = new Notification({ title: 'Tài khoản Zalo cần đăng nhập lại', body: `${accountNameOfUid(uid)}: ${reason}. Vào Quản lý tài khoản để quét mã QR lại.`.slice(0, 250) });
      n.on('click', () => showMainWindow());
      n.show();
    } catch {}
  },
});
ipcMain.handle('keepalive:get', async () => ({ success: true, settings: keepAlive.getSettings(), health: keepAlive.all() }));
ipcMain.handle('keepalive:save', async (e, patch) => ({ success: true, settings: keepAlive.saveSettings(patch) }));
ipcMain.handle('keepalive:runNow', async (e, uid) => {
  try { return { success: true, ...(await keepAlive.runNow(String(uid || '').replace(/^zacc-/, ''))) }; }
  catch (err) { return { success: false, error: err?.message || String(err) }; }
});

// ---------------------------------------------------------------------
// ĐẾM "TIN MỚI" GIỐNG ZALO
// - Khung chat đang mở: giao diện đọc số thật từ Zalo Web (chỉ chấm đỏ, bỏ chấm xám = đã tắt TB).
// - Khung chat đóng: listener zca-js nhận tin -> chỉ cộng khi hội thoại KHÔNG tắt thông báo
//   (theo yêu cầu: đã tắt TB thì bỏ hẳn, kể cả tin @nhắc tên).
// ---------------------------------------------------------------------
const muteCache = new Map(); // uid -> { users: Set, groups: Set, at }
const MUTE_CACHE_MS = 60 * 1000; // vừa tắt thông báo trên điện thoại thì sau tối đa 1 phút app cũng bỏ qua

function isMuteEntryActive(e) {
  if (!e) return false;
  if (Number(e.duration) === -1) return true;
  const start = Number(e.startTime) || 0;
  const dur = Number(e.duration) || 0;
  const now = Number(e.currentTime || e.systemTime) || (start > 1e12 ? Date.now() : Date.now() / 1000);
  return start + dur > now;
}

async function getMuteSets(uid, api, force = false) {
  const cached = muteCache.get(uid);
  if (!force && cached && Date.now() - cached.at < MUTE_CACHE_MS) return cached;
  try {
    const res = await api.getMute();
    const users = new Set((res?.chatEntries || []).filter(isMuteEntryActive).map(e => String(e.id)));
    const groups = new Set((res?.groupChatEntries || []).filter(isMuteEntryActive).map(e => String(e.id)));
    const entry = { users, groups, at: Date.now() };
    muteCache.set(uid, entry);
    return entry;
  } catch (e) {
    console.warn(`[Unread] Không lấy được danh sách tắt thông báo UID ${uid}:`, e?.message || e);
    return cached || { users: new Set(), groups: new Set(), at: 0 };
  }
}

function setStoredUnread(uid, updater) {
  const accounts = getStoredAccounts();
  const acc = accounts.find(a => String(a.zaloId) === String(uid) || a.id === `zacc-${uid}`);
  if (!acc) return null;
  const next = Math.max(0, Number(updater(Number(acc.unreadCount) || 0)) || 0);
  if (next === (Number(acc.unreadCount) || 0)) return { accountId: acc.id, count: next };
  saveStoredAccount({ ...acc, unreadCount: next });
  broadcastEvent('zalo:unread-update', { accountId: acc.id, count: next });
  return { accountId: acc.id, count: next };
}

async function handleIncomingForUnread(uid, api, m, isFromMe) {
  try {
    if (isFromMe || m?.isSelf) return;
    // Khung chat đang mở -> số tin mới lấy trực tiếp từ Zalo Web, không tự cộng
    if (isZaloWebOpen(uid)) return;

    const threadId = String(m?.threadId || '');
    const isGroup = Number(m?.type) === 1;
    const mutes = await getMuteSets(uid, api);
    const muted = isGroup ? mutes.groups.has(threadId) : mutes.users.has(threadId);
    // Đã tắt thông báo (nhóm / cá nhân / OA) -> KHÔNG bao giờ cộng, kể cả tin @nhắc tên hay @All
    if (muted) return;
    const r = setStoredUnread(uid, (c) => c + 1);
    console.log(`[Unread] +1 tin ${isGroup ? 'nhóm' : 'cá nhân/OA'} chưa tắt thông báo -> ${r?.count ?? '?'} (danh sách tắt TB: ${mutes.groups.size} nhóm, ${mutes.users.size} cá nhân)`);
  } catch (e) {
    console.warn('[Unread] Lỗi đếm tin mới:', e?.message || e);
  }
}

// Nhận số tin mới đọc từ Zalo Web (khung chat đang mở) để lưu lại làm mốc
ipcMain.handle('zalo:reportWebUnread', async (event, { zaloId, count } = {}) => {
  if (!zaloId) return { success: false };
  const res = setStoredUnread(String(zaloId), () => Number(count) || 0);
  return { success: Boolean(res), ...res };
});

// Khi khởi động: kết nối sẵn tất cả tài khoản để nhận tin & đếm tin mới như Zalo
function startAllAccountListeners() {
  let accounts = [];
  try { accounts = getStoredAccounts(); } catch {}
  // Một lần duy nhất: xoá số tin mới cũ (đã lỡ cộng cả tin @nhắc trong nhóm tắt thông báo)
  const resetMarker = path.join(STORAGE_ROOT, 'data', 'unread_reset_muted_v1');
  if (!fs.existsSync(resetMarker)) {
    for (const acc of accounts) {
      if (Number(acc.unreadCount) > 0) {
        try { saveStoredAccount({ ...acc, unreadCount: 0 }); broadcastEvent('zalo:unread-update', { accountId: acc.id, count: 0 }); } catch {}
      }
    }
    try { fs.mkdirSync(path.dirname(resetMarker), { recursive: true }); fs.writeFileSync(resetMarker, new Date().toISOString()); } catch {}
    console.log('[Unread] Đã đặt lại số tin mới cũ (bỏ tin của hội thoại đã tắt thông báo).');
    try { accounts = getStoredAccounts(); } catch {}
  }
  accounts.forEach((acc, idx) => {
    setTimeout(() => {
      getZaloApiSession(acc.id)
        .then(api => console.log(`[Unread] Kết nối nhận tin ${acc.name || acc.id}: ${api ? 'OK' : 'KHÔNG CÓ PHIÊN'}`))
        .catch(e => console.warn(`[Unread] Lỗi kết nối ${acc.id}:`, e?.message || e));
    }, 3000 + idx * 2500);
  });
}

// =====================================================================
// NHÓM ẨN THÀNH VIÊN: đọc LỊCH SỬ TIN NHẮN Zalo Web đã lưu trong máy (IndexedDB của từng khung chat)
// Zalo không cho xem danh sách thành viên nhóm ẩn và không có API lịch sử nhóm, nhưng Zalo Web trong app
// tự lưu mọi tin nhóm nó nhận (thường ~2 tuần). Đọc chỉ-đọc từ một trang trắng cùng địa chỉ chat.zalo.me
// (không chạy Zalo Web, không gửi gì lên mạng), gom những người đã nhắn trong nhóm.
// =====================================================================
const idbReaderSessions = new Set(); // session đang đọc -> bỏ qua logic khung chat (không dừng listener)
const IDB_READER_URL = 'https://chat.zalo.me/__milkyway_local_history__';

async function readLocalGroupHistory(groupId) {
  const gid = 'g' + String(groupId).replace(/^g/, '');
  const partDir = path.join(app.getPath('userData'), 'Partitions');
  let parts = [];
  try { parts = fs.readdirSync(partDir).filter(n => /^zalo_/.test(n) && fs.existsSync(path.join(partDir, n, 'IndexedDB'))); } catch {}
  const senders = new Map(); // uid -> { name, count, lastTs }
  const mentioned = new Map(); // uid -> { count, lastTs }  (được @nhắc tên)
  const reactors = new Map(); // uid -> { count, lastTs }   (thả cảm xúc)
  const seenMsg = new Set(), seenMention = new Set(), seenReaction = new Set();
  let totalMsgs = 0, oldestTs = 0, newestTs = 0, scannedDbs = 0;
  for (const part of parts) {
    const ses = session.fromPartition(`persist:${part}`);
    let win = null;
    let handled = false;
    idbReaderSessions.add(ses);
    try {
      // Khung chat của tài khoản này đang mở -> đọc thẳng trong đó, không đụng gì tới session
      const { webContents: WC } = require('electron');
      const live = WC.getAllWebContents().find(w => { try { return w.session === ses && !w.isDestroyed() && /^https:\/\/chat\.zalo\.me/.test(w.getURL()); } catch { return false; } });
      let target = live;
      if (!target) {
        // Chỉ đúng địa chỉ đặc biệt này trả về trang trắng; mọi request khác đi bình thường
        ses.protocol.handle('https', (req) => req.url === IDB_READER_URL
          ? new Response('<!doctype html><title>.</title>', { headers: { 'content-type': 'text/html' } })
          : require('electron').net.fetch(req, { bypassCustomProtocolHandlers: true }));
        handled = true;
        win = new BrowserWindow({ show: false, webPreferences: { session: ses, contextIsolation: true, nodeIntegration: false } });
        await win.loadURL(IDB_READER_URL);
        target = win.webContents;
      }
      const res = await target.executeJavaScript(`(async () => {
        const gid = ${JSON.stringify(gid)};
        const allNames = (await indexedDB.databases()).map(d => d.name);
        const openDb = (name) => new Promise(ok => { const r = indexedDB.open(name); r.onsuccess = () => ok(r.result); r.onerror = () => ok(null); r.onupgradeneeded = (e) => { try { e.target.transaction.abort(); } catch {} }; });
        const getAll = (db, st) => new Promise(ok => { try { const r = db.transaction(st).objectStore(st).getAll(); r.onsuccess = () => ok(r.result || []); r.onerror = () => ok([]); } catch { ok([]); } });
        const rows = [], mentions = [], reactions = [];
        const names = allNames.filter(n => /^zdb_\\d+$/.test(n));
        for (const name of names) {
          const db = await openDb(name);
          if (!db || !Array.from(db.objectStoreNames).includes('message')) { try { db && db.close(); } catch {} continue; }
          const all = await getAll(db, 'message');
          for (const m of all) {
            if (String(m.toUid) !== gid) continue;
            const msgId = String(m.msgId || m.cliMsgId || '');
            const ts = Number(m.sendDttm) || 0;
            if (m.fromUid) rows.push([String(m.fromUid), m.dName || '', ts, msgId]);
            // Người được @nhắc tên (danh sách này Zalo Web lưu dạng thường, nội dung tin thì đã mã hoá)
            let mt = m.mentions;
            if (typeof mt === 'string') { try { mt = JSON.parse(mt); } catch { mt = null; } }
            if (Array.isArray(mt)) for (const x of mt) { const u = String((x && x.uid) || ''); if (u && u !== '-1' && u !== '0') mentions.push([u, ts, msgId]); }
          }
          db.close();
        }
        // Người thả cảm xúc (Zalo Web chỉ giữ một phần)
        for (const name of allNames.filter(n => /^r_db_/.test(n))) {
          const db = await openDb(name);
          if (!db || !Array.from(db.objectStoreNames).includes('reaction')) { try { db && db.close(); } catch {} continue; }
          for (const r of await getAll(db, 'reaction')) {
            if (String(r.idTo) !== gid || !r.reactions) continue;
            for (const u of Object.keys(r.reactions)) if (/^\\d{5,}$/.test(u)) reactions.push([u, Number(r.lastUpdate) || 0, String(r.rMsgId || '')]);
          }
          db.close();
        }
        return { dbs: names.length, rows, mentions, reactions };
      })()`);
      scannedDbs += res?.dbs || 0;
      for (const [uid, name, ts, msgId] of res?.rows || []) {
        // cùng 1 tin có thể nằm ở nhiều thư mục (2 tài khoản cùng nhóm, hoặc tài khoản từng đăng nhập ở thư mục khác)
        if (msgId && seenMsg.has(msgId)) continue;
        if (msgId) seenMsg.add(msgId);
        totalMsgs++;
        if (ts) { oldestTs = oldestTs ? Math.min(oldestTs, ts) : ts; newestTs = Math.max(newestTs, ts); }
        const cur = senders.get(uid) || { name: '', count: 0, lastTs: 0 };
        cur.count++;
        if (ts >= cur.lastTs) { cur.lastTs = ts; if (name) cur.name = name; } else if (!cur.name && name) cur.name = name;
        senders.set(uid, cur);
      }
      for (const [uid, ts, msgId] of res?.mentions || []) {
        const key = uid + ':' + msgId;
        if (seenMention.has(key)) continue;
        seenMention.add(key);
        const cur = mentioned.get(uid) || { count: 0, lastTs: 0 };
        cur.count++; cur.lastTs = Math.max(cur.lastTs, ts);
        mentioned.set(uid, cur);
      }
      for (const [uid, ts, msgId] of res?.reactions || []) {
        const key = uid + ':' + msgId;
        if (seenReaction.has(key)) continue;
        seenReaction.add(key);
        const cur = reactors.get(uid) || { count: 0, lastTs: 0 };
        cur.count++; cur.lastTs = Math.max(cur.lastTs, ts);
        reactors.set(uid, cur);
      }
    } catch (e) {
      console.warn(`[LocalHistory] Không đọc được ${part}:`, e?.message || e);
    } finally {
      try { win?.destroy(); } catch {}
      if (handled) { try { ses.protocol.unhandle('https'); } catch {} }
      idbReaderSessions.delete(ses);
    }
  }
  const days = oldestTs && newestTs ? (newestTs - oldestTs) / 86400000 : 0;
  console.log(`[LocalHistory] Nhóm …${gid.slice(-4)}: ${totalMsgs} tin, ${senders.size} người gửi, ${mentioned.size} người được nhắc, ${reactors.size} người thả cảm xúc, ${days.toFixed(1)} ngày (${parts.length} thư mục, ${scannedDbs} CSDL)`);
  return { senders, mentioned, reactors, totalMsgs, days };
}

app.on('web-contents-created', (event, contents) => {
  if (idbReaderSessions.has(contents.session)) return; // cửa sổ đọc lịch sử ẩn, không phải khung chat
  let uid = null;
  try { uid = uidFromSession(contents.session); } catch {}
  if (!uid) return;

  liveWebUids.set(uid, (liveWebUids.get(uid) || 0) + 1);
  pauseZcaListener(uid);
  // Ghi lần cuối anh/chị thao tác trong khung chat (gõ phím, rê/bấm chuột) -> khung không dùng 3 phút thì app tự đóng
  webActiveAt.set(uid, Date.now());
  const touch = () => webActiveAt.set(uid, Date.now());
  contents.on('before-input-event', touch);
  contents.on('cursor-changed', touch);
  contents.on('focus', touch);

  // Nhật ký chẩn đoán cho khung chat Zalo Web của tài khoản này
  const tag = `[UID ${uid} #${contents.id} ${(() => { try { return contents.getType(); } catch { return '?'; } })()}]`;
  const wlog = (msg) => writeLog('zalo-web.log', `${tag} ${msg}`);
  wlog('mở khung chat');
  contents.on('did-start-loading', () => wlog('bắt đầu tải'));
  contents.on('did-navigate', (e, url, code) => wlog(`điều hướng -> ${url} (HTTP ${code})`));
  contents.on('did-finish-load', () => {
    wlog(`tải xong: ${contents.getURL()}`);
    if (!/chat\.zalo\.me/.test(contents.getURL())) return;
    // Theo dõi khung chính #app-page: nếu Zalo tự ẩn (display:none) -> ghi lý do và ép hiện lại
    let hideChecks = 0;
    const hideTimer = setInterval(async () => {
      if (contents.isDestroyed() || ++hideChecks > 40) { clearInterval(hideTimer); return; }
      try {
        const r = await contents.executeJavaScript(`(() => {
          const el = document.getElementById('app-page');
          if (!el) return { exists: false };
          const cs = getComputedStyle(el);
          if (cs.display !== 'none') return { exists: true, hidden: false };
          const rules = [];
          for (const sh of Array.from(document.styleSheets)) {
            let list; try { list = sh.cssRules; } catch { continue; }
            const scan = (rs) => { for (const ru of Array.from(rs || [])) {
              if (ru.cssRules && !ru.selectorText) { scan(ru.cssRules); continue; }
              try { if (ru.selectorText && ru.style && ru.style.display === 'none' && el.matches(ru.selectorText)) rules.push(ru.selectorText.slice(0, 200) + ' {' + (sh.href || 'inline').split('/').pop() + '}'); } catch {}
            } };
            scan(list);
          }
          const tail = Array.from(document.body.children).slice(-8).map(c => c.tagName + (c.id ? '#' + c.id : '') + (typeof c.className === 'string' && c.className ? '.' + c.className.split(' ').slice(0, 3).join('.') : '') + ' d=' + getComputedStyle(c).display);
          return { exists: true, hidden: true, cls: el.className, style: el.getAttribute('style'), htmlCls: document.documentElement.className, bodyCls: document.body.className, rules, tail, frames: document.querySelectorAll('iframe').length };
        })()`, true);
        if (r && r.hidden) {
          if (!contents.__zaloHideLogged) { contents.__zaloHideLogged = true; wlog(`KHUNG CHÍNH BỊ ẨN: ${JSON.stringify(r)}`); }
          if (!contents.__zaloForceCss) {
            contents.__zaloForceCss = await contents.insertCSS('#app > #app-page{display:flex !important;}');
            wlog('đã ép hiện lại khung chính #app-page');
          }
        }
      } catch {}
    }, 1500);
    const onNav = (details) => {
      if (details?.isSameDocument || details?.isMainFrame === false) return;
      contents.off('did-start-navigation', onNav);
      clearInterval(hideTimer); contents.__zaloForceCss = null; contents.__zaloHideLogged = false;
    };
    contents.on('did-start-navigation', onNav);
  });
  contents.on('did-fail-load', (e, code, desc, url, isMain) => wlog(`LỖI TẢI ${code} ${desc} ${url} mainFrame=${isMain}`));
  contents.on('render-process-gone', (e, details) => wlog(`CRASH renderer: ${details?.reason} exit=${details?.exitCode}`));
  // Không cho Zalo Web tự chiếm toàn màn hình (không có nút thoát trong khung chat)
  contents.on('enter-html-full-screen', () => {
    wlog('chặn chế độ toàn màn hình');
    contents.executeJavaScript('document.fullscreenElement && document.exitFullscreen().catch(()=>{})', true).catch(() => {});
  });
  contents.on('unresponsive', () => wlog('TREO (unresponsive)'));
  contents.on('responsive', () => wlog('hết treo'));
  contents.on('console-message', (e, lvl, msg, line, src) => {
    const level = e?.level ?? lvl;
    const message = e?.message ?? msg;
    const isProblem = level === 'warning' || level === 'error' || (typeof level === 'number' && level >= 2);
    if (isProblem) wlog(`console.${level}: ${String(message).slice(0, 400)} (${e?.sourceId ?? src ?? ''}:${e?.lineNumber ?? line ?? ''})`);
  });
  // F12 trong khung chat -> mở công cụ kiểm tra lỗi (chỉ bản chạy từ mã nguồn)
  contents.on('before-input-event', (e, input) => {
    if (!app.isPackaged && input.type === 'keyDown' && input.key === 'F12') {
      try { contents.openDevTools({ mode: 'detach' }); } catch {}
    }
  });

  contents.once('destroyed', () => {
    writeLog('zalo-web.log', `${tag} đóng khung chat`);
    const left = (liveWebUids.get(uid) || 1) - 1;
    if (left <= 0) {
      liveWebUids.delete(uid);
      webClosedAt.set(uid, Date.now()); // bộ nghe kết nối lại -> rà tin bị lỡ + trả lời bù ngay
      setTimeout(() => resumeZcaListener(uid), 1500);
    } else {
      liveWebUids.set(uid, left);
    }
  });
});

function parseZaloRawContent(content) {
  if (!content) return { text: '', mediaType: null, mediaUrl: null };

  let raw = content;
  if (typeof content === 'string') {
    const trimmed = content.trim();
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        raw = JSON.parse(trimmed);
      } catch {}
    }
  }

  if (typeof raw === 'object' && raw !== null) {
    // 1. Sticker: { id, catId } or { id, cateId } or type 7
    if (raw.id && (raw.catId !== undefined || raw.cateId !== undefined || raw.type === 7)) {
      const eid = raw.id;
      return {
        text: '[Nhãn dán]',
        mediaType: 'sticker',
        mediaUrl: `https://zalo-api.zadn.vn/api/emoticon/sticker/webpc?eid=${eid}&size=130`
      };
    }

    // 2. Photo / Image
    const imgUrl = raw.href || raw.url || raw.hdUrl || raw.normalUrl || raw.originUrl || raw.thumb;
    if (imgUrl && typeof imgUrl === 'string' && (imgUrl.startsWith('http') || imgUrl.startsWith('data:image'))) {
      return {
        text: raw.description || raw.title || '[Hình ảnh]',
        mediaType: 'image',
        mediaUrl: imgUrl
      };
    }

    // 3. Audio / Voice
    if (raw.voiceUrl || raw.audioUrl) {
      return {
        text: '[Tin nhắn thoại]',
        mediaType: 'audio',
        mediaUrl: raw.voiceUrl || raw.audioUrl
      };
    }

    // 4. File
    if (raw.fileUrl || raw.checksum || raw.fileSize) {
      return {
        text: `[Tệp đính kèm] ${raw.title || ''}`,
        mediaType: 'file',
        mediaUrl: raw.fileUrl
      };
    }

    // 5. Link / Card
    if (raw.link || raw.href) {
      return {
        text: raw.title || raw.link || '[Liên kết]',
        mediaType: 'link',
        mediaUrl: raw.link || raw.href
      };
    }
  }

  if (typeof content === 'string') {
    if (/\.(jpg|jpeg|png|webp|gif)(\?.*)?$/i.test(content) && content.startsWith('http')) {
      return {
        text: '[Hình ảnh]',
        mediaType: 'image',
        mediaUrl: content
      };
    }
    return { text: content, mediaType: null, mediaUrl: null };
  }

  // Một số loại tin (thăm dò, danh thiếp, lời nhắc...) là object không chuyển được sang chuỗi -> không được làm sập luồng nhận tin
  let fallbackText = '[Tin nhắn]';
  try {
    if (typeof content === 'object' && content !== null) {
      fallbackText = String(content.title || content.description || content.msg || '[Tin nhắn]');
    } else {
      fallbackText = String(content);
    }
  } catch {}
  return { text: fallbackText, mediaType: null, mediaUrl: null };
}

function findSessionForAccount(accountId) {
  const sessionsDir = path.join(STORAGE_ROOT, 'secrets/zalo_sessions');
  const targetId = String(accountId || '').trim();
  const cleanId = targetId.replace(/^zacc-/, '');

  let targetZaloId = cleanId;
  let targetPhone = '';

  // Look up account details in data/accounts.json
  try {
    const accsPath = path.join(STORAGE_ROOT, 'data/accounts.json');
    if (fs.existsSync(accsPath)) {
      const accs = JSON.parse(vault.readText(accsPath));
      const found = accs.find(a => 
        a.id === targetId || 
        a.zaloId === targetId || 
        a.zaloId === cleanId || 
        a.phone === targetId ||
        a.phone === cleanId
      );
      if (found) {
        if (found.zaloId) targetZaloId = String(found.zaloId);
        if (found.phone) targetPhone = String(found.phone).replace(/\D/g, '');
      }
    }
  } catch {}

  // 1. Direct session files by zaloId or cleanId or phone
  const directCandidates = [];
  if (targetZaloId) directCandidates.push(path.join(sessionsDir, `session_${targetZaloId}.json`));
  if (cleanId && cleanId !== targetZaloId) directCandidates.push(path.join(sessionsDir, `session_${cleanId}.json`));
  if (targetPhone) directCandidates.push(path.join(sessionsDir, `session_${targetPhone}.json`));
  if (targetId) directCandidates.push(path.join(sessionsDir, `session_${targetId}.json`));

  for (const f of directCandidates) {
    if (fs.existsSync(f)) {
      try {
        const raw = readSessionJson(f) || {};
        if (raw.cookie && raw.cookie.length > 0) {
          return { sessionData: raw, filePath: f, zaloId: targetZaloId || String(raw.userId || cleanId) };
        }
      } catch {}
    }
  }

  // 2. Scan all files in secrets/zalo_sessions for matching UID / Phone
  if (fs.existsSync(sessionsDir)) {
    const files = fs.readdirSync(sessionsDir).filter(f => f.endsWith('.json'));
    for (const f of files) {
      const fullPath = path.join(sessionsDir, f);
      try {
        const raw = readSessionJson(fullPath) || {};
        const uId = String(raw.userId || raw.uid || '');
        const ph = String(raw.phone || raw.phoneNumber || '').replace(/\D/g, '');
        if ((targetZaloId && uId === targetZaloId) || (cleanId && uId === cleanId) || (targetPhone && ph === targetPhone)) {
          return { sessionData: raw, filePath: fullPath, zaloId: uId || targetZaloId };
        }
      } catch {}
    }
  }

  // 3. Fallback only if no specific account was requested or accountId is 'primary'
  if (!accountId || accountId === 'primary') {
    const fallbackPath = path.join(STORAGE_ROOT, 'secrets/zalo-personal-session.json');
    if (fs.existsSync(fallbackPath)) {
      try {
        const raw = readSessionJson(fallbackPath) || {};
        if (raw.cookie && raw.cookie.length > 0) {
          return { sessionData: raw, filePath: fallbackPath, zaloId: String(raw.userId || raw.uid || '') };
        }
      } catch {}
    }
  }

  return null;
}

async function getZaloApiSession(accountId) {
  const sessionInfo = findSessionForAccount(accountId);
  if (!sessionInfo) {
    console.warn(`[ZCA-JS] Không tìm thấy tệp phiên đăng nhập cho accountId: "${accountId}"`);
    return null;
  }

  const sessionKey = sessionInfo.zaloId || accountId;
  if (activeZcaApis.has(sessionKey)) {
    return activeZcaApis.get(sessionKey);
  }
  // Nhiều chỗ cùng gọi lúc mở app -> trước đây mở 2 phiên + 2 bộ nghe cho cùng 1 tài khoản, Zalo đóng 1 cái
  // (thường đúng cái app đang dùng) -> bộ nghe "chết" ngay từ đầu. Giờ các lời gọi đồng thời dùng chung 1 lần đăng nhập.
  if (pendingZcaLogins.has(sessionKey)) return pendingZcaLogins.get(sessionKey);
  // Phiên đã bị Zalo huỷ và anh chưa quét QR lại: không đăng nhập thử liên tục (tối đa 10 phút/lần)
  if (keepAlive.shouldSkipLogin(sessionKey)) return null;
  const p = openZaloApiSession(accountId, sessionInfo, sessionKey);
  pendingZcaLogins.set(sessionKey, p);
  try { return await p; } finally { pendingZcaLogins.delete(sessionKey); }
}
const pendingZcaLogins = new Map();

async function openZaloApiSession(accountId, sessionInfo, sessionKey) {
  const { sessionData } = sessionInfo;

  try {
    // selfListen: nhận cả tin do chính tài khoản gửi (kể cả từ điện thoại) để Trợ lý AI biết chủ shop đang tự chat với khách.
    // Các xử lý cũ bên dưới vẫn chỉ nhận tin của người khác (tin của mình bị bỏ qua ngay sau autoReply).
    const zalo = new Zalo({ selfListen: true, logging: false });
    const api = await zalo.login({
      cookie: sessionData.cookie,
      imei: sessionData.imei,
      userAgent: sessionData.userAgent
    });

    if (api) {
      activeZcaApis.set(sessionKey, api);
      if (accountId && accountId !== sessionKey) activeZcaApis.set(accountId, api);
      keepAlive.markOk(sessionKey, 'Phiên chạy ngầm đăng nhập được');
      setTimeout(() => { if (activeZcaApis.get(sessionKey) === api) saveZcaCookies(sessionKey, api); }, 20000);

      const myUid = String(api.getContext()?.uid || sessionInfo.zaloId || '');
      console.log(`[ZCA-JS] Đã kết nối phiên chat riêng biệt cho Zalo UID: ${myUid} (Account: ${accountId})`);

      try {
        api.listener.onMessage((m) => {
          // Danh thiếp quy đổi UID do app tự gửi giữa 2 tài khoản của anh: không tính là tin mới
          if (consumeTranslationCard(sessionKey, m)) return;
          autoReply.onMessage(myUid || sessionKey, api, m, myUid || sessionKey);
          relay.onMessage(myUid || sessionKey, m, myUid || sessionKey);
          if (m?.isSelf) return;
          const content = m?.data?.content ?? m?.content ?? m?.data?.msg ?? '';
          const senderId = String(m?.senderId || m?.data?.uidFrom || '');
          const threadId = String(m?.threadId || m?.data?.idTo || senderId || '');
          const isFromMe = senderId === myUid || senderId === '0';
          const time = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
          const parsed = parseZaloRawContent(content);

          handleIncomingForUnread(sessionKey, api, m, isFromMe);
          const liveOpts = { msgId: m?.data?.msgId, ts: Number(m?.data?.ts) || 0 };
          if (m?.type === 1 && !isFromMe) recordGroupActivity(m.threadId, senderId, m?.data?.dName, parsed?.text || content, 'message', liveOpts);
          // Người được @nhắc tên trong tin nhóm (kể cả khi người nhắn là mình)
          if (m?.type === 1) {
            const mentions = Array.isArray(m?.data?.mentions) ? m.data.mentions : [];
            for (const mt of mentions) {
              const u = String(mt?.uid || '');
              if (u && u !== '-1' && u !== myUid) recordGroupActivity(m.threadId, u, '', '', 'mention', liveOpts);
            }
          }

          broadcastEvent('zalo:incoming-message', {
            id: 'msg-' + Date.now(),
            accountId: accountId,
            accountZaloId: sessionKey,
            threadId,
            senderId,
            text: parsed.text,
            attachmentType: (parsed.mediaType === 'image' || parsed.mediaType === 'sticker') ? 'image' : undefined,
            attachmentUrl: parsed.mediaUrl,
            time,
            sender: isFromMe ? 'me' : 'contact'
          });
        });
        // Thành viên mới vào nhóm (kể cả người không bao giờ nhắn tin)
        api.listener.on('group_event', (ev) => {
          try {
            if (ev?.type !== 'join') return;
            const gid = String(ev?.threadId || ev?.data?.groupId || '');
            for (const mem of ev?.data?.updateMembers || []) {
              const u = String(mem?.id || '');
              if (u && u !== myUid) recordGroupActivity(gid, u, mem?.dName || '', '', 'join');
            }
          } catch {}
        });
        // Người thả cảm xúc vào tin nhắn trong nhóm
        api.listener.on('reaction', (r) => {
          try {
            if (!r?.isGroup) return;
            const u = String(r?.data?.uidFrom || '');
            if (u && u !== myUid && u !== '0') recordGroupActivity(r.threadId || r?.data?.idTo, u, r?.data?.dName || '', '', 'reaction', { msgId: r?.data?.msgId, ts: Number(r?.data?.ts) || 0 });
          } catch {}
        });
        // Mỗi lần bộ nhận tin kết nối: bù tin + cảm xúc nhóm của 3 ngày gần nhất (tối đa 1 lần / 30 phút)
        // Bộ nghe bị Zalo ngắt hẳn (mạng chập chờn, bị đá phiên, hết lượt tự nối lại...) mà trước đây không ai bật lại
        // -> AI và đếm tin mới "điếc" im lặng. Giờ ghi log và tự bật lại.
        api.listener.on('disconnected', (code, reason) => {
          console.warn(`[ZCA-JS] ⚠ Bộ nghe UID ${sessionKey} mất kết nối (mã ${code}${reason ? ', ' + reason : ''})`);
        });
        api.listener.on('closed', (code, reason) => {
          if (Number(code) === 1000) return; // tự dừng (đang mở khung chat Zalo Web / đổi phiên)
          if (Number(code) === 3000 || Number(code) === 3003) checkSessionAfterKick(sessionKey, code);
          console.warn(`[ZCA-JS] ⛔ Bộ nghe UID ${sessionKey} bị đóng hẳn (mã ${code}${reason ? ', ' + reason : ''}) -> sẽ tự bật lại`);
          scheduleListenerRestart(sessionKey, api);
        });
        api.listener.on('connected', () => {
          listenerRestart.delete(String(sessionKey));
          console.log(`[ZCA-JS] 🔌 Bộ nghe UID ${sessionKey} đã kết nối`);
          // Vừa đóng khung chat Zalo Web: rà ngay tin chat 1-1 bị lỡ lúc khung mở rồi trả lời bù (không chờ bù tin nhóm)
          const closedAt = webClosedAt.get(String(sessionKey)) || 0;
          if (Date.now() - closedAt < 2 * 60000) {
            webClosedAt.delete(String(sessionKey));
            aiBackfillAt.delete(String(sessionKey));
            console.log(`[AutoReply] UID ${sessionKey}: vừa đóng khung chat -> rà tin bị lỡ và trả lời bù`);
            setTimeout(() => backfillAiThreads(sessionKey).catch(() => {}).then(() => backfillGroupHistory(sessionKey, { force: relay.wantsBackfill(sessionKey) })).catch(() => {}), 3000);
            return;
          }
          // Bù tin nhóm, xong mới bù tin chat 1-1 cho Trợ lý AI (2 việc dùng chung sự kiện 'old_messages' nên chạy lần lượt)
          setTimeout(() => backfillGroupHistory(sessionKey, { force: relay.wantsBackfill(sessionKey) }).catch(() => {}).then(() => backfillAiThreads(sessionKey)).catch(() => {}), 20000);
        });
        if (isZaloWebOpen(sessionKey)) {
          console.log(`[ZCA-JS] Khung chat Zalo Web của UID ${sessionKey} đang mở -> chưa bật listener để không đá phiên`);
        } else {
          api.listener.start({ retryOnClose: true });
        }
      } catch (e) {
        console.warn('[ZCA-JS listener error]:', e?.message);
      }

      return api;
    }
  } catch (err) {
    console.warn(`[ZCA-JS] Lỗi khởi tạo phiên chat cho account ${accountId}:`, err?.message || err);
    keepAlive.onLoginError(sessionKey, err);
  }

  return null;
}

ipcMain.handle('zalo:getConversations', async (event, accountId) => {
  try {
    const api = await getZaloApiSession(accountId);
    if (!api) {
      console.warn(`[ZCA-JS] Không tìm thấy phiên Zalo API để lấy cuộc trò chuyện cho ${accountId}.`);
      return { success: false, error: 'Chưa có phiên Zalo đăng nhập' };
    }

    const myUid = String(api.getContext()?.uid || '');
    const friends = await api.getAllFriends().catch(() => []);
    console.log(`[ZCA-JS UID ${myUid}] Đã tải ${friends.length} bạn bè thật cho tài khoản ${accountId}.`);

    ensureLastMsgsRaw(api);

    const rawMsgsMap = new Map();
    try {
      const preload = await api.getLastMsgsRaw({ map: {} });
      const allMsgs = [...(preload?.msgs || []), ...(preload?.groupMsgs || [])];
      for (const m of allMsgs) {
        const from = String(m.uidFrom || '');
        const to = String(m.idTo || '');
        const targetId = from !== '0' && from !== myUid ? from : to;
        if (targetId && !rawMsgsMap.has(targetId)) {
          rawMsgsMap.set(targetId, m);
        }
      }
    } catch (e) {
      console.warn('[ZCA-JS] getLastMsgsRaw error:', e?.message || e);
    }

    const conversations = friends.map((f, idx) => {
      const uId = String(f.userId);
      const recent = rawMsgsMap.get(uId);
      const recentRawContent = recent?.content || '';
      const parsed = parseZaloRawContent(recentRawContent);
      const recentTime = recent?.ts
        ? new Date(Number(recent.ts)).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
        : 'Hôm nay';

      const isMe = String(recent?.uidFrom) === myUid || String(recent?.uidFrom) === '0';

      const initialMsgs = recentRawContent ? [
        {
          id: `msg-${recent.msgId || Date.now()}`,
          text: parsed.text,
          attachmentType: (parsed.mediaType === 'image' || parsed.mediaType === 'sticker') ? 'image' : undefined,
          attachmentUrl: parsed.mediaUrl,
          time: recentTime,
          sender: isMe ? 'me' : 'contact',
          status: 'delivered'
        }
      ] : [];

      return {
        id: `conv-${f.userId}`,
        accountId: accountId || 'primary',
        contactName: f.displayName || f.zaloName || 'Bạn bè Zalo',
        contactPhone: f.phoneNumber || '',
        contactAvatar: f.avatar || 'https://res-zalo.zadn.vn/zds/v1.0.158/zds_cic_my_documents_container_56.png',
        isOnline: idx < 3,
        lastMessage: parsed.text || 'Cuộc trò chuyện Zalo',
        lastMessageTime: recentTime,
        unreadCount: recent?.paramsExt?.countUnread || 0,
        messages: initialMsgs
      };
    });

    return { success: true, conversations };
  } catch (err) {
    console.error('[ZCA-JS getConversations error]:', err);
    return { success: false, error: err.message };
  }
});

ipcMain.handle('zalo:sendMessage', async (event, data) => {
  const { accountId, threadId, message, type = 'user', attachmentBase64, attachmentName } = data || {};
  if (!threadId || (!message && !attachmentBase64)) {
    return { success: false, error: 'Thiếu threadId hoặc nội dung tin nhắn' };
  }

  try {
    const api = await getZaloApiSession(accountId);
    if (!api) return { success: false, error: 'Chưa kết nối phiên Zalo' };

    const targetId = threadId.replace(/^conv-/, '');
    const threadType = type === 'group' ? 1 : 0;
    const payload = { msg: message || '' };

    // Support sending images via attachmentBase64
    let tempPath = null;
    if (attachmentBase64 && typeof attachmentBase64 === 'string') {
      try {
        const matches = attachmentBase64.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
        const buffer = matches ? Buffer.from(matches[2], 'base64') : Buffer.from(attachmentBase64, 'base64');
        const ext = matches && matches[1].includes('jpeg') ? '.jpg' : '.png';
        tempPath = path.join(os.tmpdir(), `zalo_send_${Date.now()}${ext}`);
        fs.writeFileSync(tempPath, buffer);
        payload.attachments = [tempPath];
      } catch (errUpload) {
        console.warn('[ZCA-JS] Error preparing image attachment:', errUpload);
      }
    }

    const res = await api.sendMessage(payload, targetId, threadType);
    console.log(`[ZCA-JS] Đã gửi tin nhắn thật từ ${accountId} tới [${targetId}]: "${message || '[Ảnh]'}"`);

    // Clean up temp file after brief delay
    if (tempPath) {
      setTimeout(() => {
        try { if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath); } catch {}
      }, 5000);
    }

    return { success: true, res };
  } catch (err) {
    console.error('[ZCA-JS sendMessage error]:', err);
    return { success: false, error: err.message };
  }
});

// Real Friend Request IPC
// Cá nhân hoá lời nhắn theo tài khoản Zalo thật của số điện thoại:
// - {ten_khach_hang} / tên tạm "Khách hàng 1234" -> tên Zalo
// - {danh_xung} / "Anh/Chị" mặc định -> "Anh" hoặc "Chị" theo giới tính Zalo (0 = nam, 1 = nữ)
function personalizeForZaloUser(message, user) {
  let out = String(message || '');
  const name = String(user?.display_name || user?.zalo_name || '').trim();
  const salutation = user?.gender === 0 ? 'Anh' : user?.gender === 1 ? 'Chị' : 'Anh/Chị';
  if (name) {
    out = out.replace(/\{ten_khach_hang\}/gi, name).replace(/Khách hàng \d{4}/g, name);
  } else {
    out = out.replace(/\{ten_khach_hang\}/gi, 'bạn');
  }
  out = out.replace(/\{danh_xung\}/gi, salutation).replace(/Anh\/Chị/g, salutation);
  // Viết hoa chữ đầu câu nếu danh xưng đứng đầu
  return out.replace(/^(anh|chị)\b/, (m) => m.charAt(0).toUpperCase() + m.slice(1));
}

// ===== File đính kèm (ảnh / video / file bất kỳ Zalo cho gửi) =====
const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif']);

// Kiểm tra lại các file đính kèm đã lưu (mở lại app): file còn không, kích thước bao nhiêu
ipcMain.handle('files:check', async (_e, paths) => (Array.isArray(paths) ? paths : []).slice(0, 50).map((p) => {
  try { const st = fs.statSync(String(p)); return { path: String(p), exists: st.isFile(), size: st.size }; }
  catch { return { path: String(p), exists: false, size: 0 }; }
}));
ipcMain.handle('dialog:pickAttachments', async (event) => {
  const { dialog } = require('electron');
  const win = BrowserWindow.fromWebContents(event.sender) || undefined;
  const res = await dialog.showOpenDialog(win, {
    title: 'Chọn file đính kèm gửi qua Zalo',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Tất cả file', extensions: ['*'] },
      { name: 'Ảnh', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif'] },
      { name: 'Video', extensions: ['mp4', 'mov', 'avi', 'mkv', 'webm'] },
    ],
  });
  if (res.canceled) return [];
  // Chép 1 bản vào thư mục của app: file gốc bị xoá / đổi tên / chuyển chỗ thì chiến dịch vẫn gửi đủ
  return res.filePaths.map((p) => {
    const kept = keepAttachmentCopy(p);
    if (kept) return kept;
    let size = 0;
    try { size = fs.statSync(p).size; } catch {}
    return { path: p, name: path.basename(p), size };
  });
});

// ---------------------------------------------------------------------
// Bản sao file đính kèm: <gốc>/data/attachments/<mã>/<tên file gốc>
// ---------------------------------------------------------------------
const ATTACH_DIR = path.join(STORAGE_ROOT, 'data', 'attachments');
const ATTACH_COPY_MAX = 300 * 1024 * 1024;
function isKeptAttachment(p) {
  const root = path.resolve(ATTACH_DIR).toLowerCase() + path.sep;
  return path.resolve(String(p || '')).toLowerCase().startsWith(root);
}
function keepAttachmentCopy(p) {
  try {
    if (!p || !fs.existsSync(p)) return null;
    const abs = path.resolve(p);
    const st = fs.statSync(abs);
    if (!st.isFile()) return null;
    if (isKeptAttachment(abs)) { try { const now = new Date(); fs.utimesSync(path.dirname(abs), now, now); } catch {} return { path: abs, name: path.basename(abs), size: st.size }; }
    if (st.size > ATTACH_COPY_MAX) return { path: abs, name: path.basename(abs), size: st.size }; // quá lớn: dùng file gốc
    const id = require('crypto').createHash('sha1').update(`${abs.toLowerCase()}|${st.size}|${st.mtimeMs}`).digest('hex').slice(0, 12);
    const dir = path.join(ATTACH_DIR, id);
    const dest = path.join(dir, path.basename(abs));
    if (!fs.existsSync(dest)) { fs.mkdirSync(dir, { recursive: true }); fs.copyFileSync(abs, dest); }
    else { const now = new Date(); try { fs.utimesSync(dir, now, now); } catch {} }
    return { path: dest, name: path.basename(abs), size: st.size };
  } catch (e) {
    console.warn('[Đính kèm] Không chép được file', e?.message || e);
    return null;
  }
}
// Dọn bản sao không dùng tới trong 120 ngày (mỗi lần dùng lại là làm mới mốc thời gian)
setTimeout(() => {
  try {
    const cut = Date.now() - 120 * 86400000;
    for (const d of fs.readdirSync(ATTACH_DIR)) {
      const p = path.join(ATTACH_DIR, d);
      try { if (fs.statSync(p).mtimeMs < cut) fs.rmSync(p, { recursive: true, force: true }); } catch {}
    }
  } catch {}
}, 90 * 1000);
// Danh sách file -> bản sao trong app (null = file không còn trên máy)
ipcMain.handle('files:keep', async (_e, paths) => (Array.isArray(paths) ? paths.slice(0, 50) : []).map(p => keepAttachmentCopy(p)));
// File đính kèm không còn trên máy -> KHÔNG gửi gì (tránh khách nhận chữ mà thiếu ảnh)
function missingAttachments(list) {
  return (Array.isArray(list) ? list : []).filter(p => !p || !fs.existsSync(p)).map(p => path.basename(String(p || '')));
}
function missingFilesResult(names) {
  return { success: false, status: 'missing_files', missing: names, error: `Không thấy file đính kèm trên máy: ${names.join(', ')} (đã bị xoá, đổi tên hoặc chuyển chỗ). Chưa gửi gì cho người này.` };
}

// zca-js cần kích thước ảnh -> đọc bằng nativeImage và truyền dạng Buffer; video/file khác truyền đường dẫn
function buildAttachmentSources(filePaths) {
  return (filePaths || []).filter((p) => p && fs.existsSync(p)).map((p) => {
    const ext = path.extname(p).slice(1).toLowerCase();
    if (!IMAGE_EXTS.has(ext)) return p;
    const data = fs.readFileSync(p);
    const img = nativeImage.createFromPath(p);
    const { width, height } = img.isEmpty() ? { width: 0, height: 0 } : img.getSize();
    return { data, filename: path.basename(p), metadata: { totalSize: data.length, width, height } };
  });
}

async function sendAttachmentsToUser(api, targetUid, filePaths) {
  const sources = buildAttachmentSources(filePaths);
  if (!sources.length) return { sent: 0 };
  try {
    await api.sendMessage({ msg: '', attachments: sources }, targetUid, 0);
    console.log(`[ZCA-JS] 📎 Đã gửi ${sources.length} file đính kèm tới ${targetUid}`);
    return { sent: sources.length };
  } catch (err) {
    console.warn(`[ZCA-JS] Gửi file đính kèm tới ${targetUid} lỗi:`, err?.message || err);
    return { sent: 0, error: err?.message || String(err) };
  }
}

// Zalo tạm khoá tìm số điện thoại khi tìm quá nhiều trong thời gian ngắn, kèm giờ được thử lại, ví dụ:
// "Tìm số điện thoại quá nhiều lần trong 1 giờ có thể bị xem là hoạt động bất thường. Bạn hãy thử lại vào 13:00."
// -> trả về trạng thái 'rate_limited' + retryAt (mốc thời gian) để vòng gửi tự dừng và tự chạy lại đúng giờ.
function parseRetryAt(text, now = new Date()) {
  const s = String(text || '');
  const hm = s.match(/(\d{1,2})\s*[:hH]\s*(\d{2})/);
  if (hm) {
    const t = new Date(now);
    t.setHours(Number(hm[1]), Number(hm[2]), 0, 0);
    if (t.getTime() <= now.getTime()) t.setDate(t.getDate() + 1); // giờ đã qua -> là ngày mai
    return t.getTime();
  }
  const mins = s.match(/(\d+)\s*phút/);
  if (mins) return now.getTime() + Number(mins[1]) * 60000;
  const hours = s.match(/(\d+)\s*giờ\s*(nữa|sau)/);
  if (hours) return now.getTime() + Number(hours[1]) * 3600000;
  return now.getTime() + 60 * 60000; // không đọc được giờ -> chờ 1 tiếng cho chắc
}
function detectLookupLimit(err) {
  const msg = String(err?.message || err || '');
  if (!/quá nhiều lần|thử lại vào|try again|too many|hoạt động bất thường/i.test(msg)) return null;
  const retryAt = parseRetryAt(msg);
  console.warn(`[ZCA-JS] ⛔ Zalo tạm khoá tìm số điện thoại, được tìm lại lúc ${new Date(retryAt).toLocaleString('vi-VN')}`);
  return { success: false, status: 'rate_limited', retryAt, error: msg || 'Zalo tạm khoá tìm số điện thoại' };
}

// Tra hồ sơ theo UID (thành viên nhóm thường không lộ số điện thoại -> phải gửi theo UID)
// globalId của các tài khoản đang đăng nhập trong app (mã chung của 1 người, giống nhau dù xem từ tài khoản nào)
const ownGlobalIdCache = new Map(); // uid tài khoản -> globalId
async function getOwnGlobalIds() {
  for (const acc of getStoredAccounts()) {
    const info = findSessionForAccount(acc.id);
    const uid = String(info?.zaloId || '');
    if (!uid || ownGlobalIdCache.has(uid)) continue;
    try {
      const api = await getZaloApiSession(acc.id);
      if (!api) continue;
      const res = await api.getUserInfo(uid);
      const map = res?.changed_profiles || {};
      const p = map[uid] || map[`${uid}_0`] || Object.values(map)[0];
      if (p?.globalId) ownGlobalIdCache.set(uid, String(p.globalId));
    } catch {}
  }
  return new Set(ownGlobalIdCache.values());
}

// =====================================================================
// QUY ĐỔI UID GIỮA CÁC TÀI KHOẢN
// Mỗi tài khoản Zalo thấy cùng 1 người dưới 1 mã UID KHÁC nhau và Zalo không có API đổi mã.
// Cách duy nhất (đã kiểm chứng): tài khoản sở hữu UID (A) gửi DANH THIẾP người đó cho tài khoản gửi (B);
// Zalo tự đổi mã trong danh thiếp sang mã mà B thấy. B đọc mã, A thu hồi danh thiếp ngay. Kết quả được lưu lại.
// =====================================================================
const UID_MAP_FILE = path.join(STORAGE_ROOT, 'data', 'uid_map.json');
let uidMap = null;
let uidMapTimer = null;
function loadUidMap() {
  if (uidMap) return uidMap;
  try { uidMap = JSON.parse(vault.readText(UID_MAP_FILE)) || {}; } catch { uidMap = {}; }
  return uidMap;
}
function saveUidMapSoon() {
  if (uidMapTimer) return;
  uidMapTimer = setTimeout(() => {
    uidMapTimer = null;
    try { fs.mkdirSync(path.dirname(UID_MAP_FILE), { recursive: true }); vault.writeText(UID_MAP_FILE, JSON.stringify(uidMap || {})); } catch {}
  }, 1500);
}
const cardWaiters = new Map(); // "uid tài khoản nhận|globalId người trong danh thiếp" -> resolve(message)
let uidTranslateChain = Promise.resolve();

function accountUidOf(accountId) {
  const info = findSessionForAccount(accountId);
  return String(info?.zaloId || String(accountId || '').replace(/^zacc-/, ''));
}

// Gọi trong bộ nhận tin: danh thiếp đang chờ quy đổi -> trả cho người chờ, không tính là tin mới
function consumeTranslationCard(receiverUid, m) {
  try {
    if (m?.data?.msgType !== 'chat.recommended') return false;
    const c = m.data.content || {};
    let gUid = '';
    try { gUid = JSON.parse(c.description || '{}').gUid || ''; } catch {}
    const key = `${receiverUid}|${gUid}`;
    const resolve = cardWaiters.get(key);
    if (!resolve) return false;
    cardWaiters.delete(key);
    resolve(m);
    return true;
  } catch { return false; }
}

// Mã UID mà tài khoản A dùng để gọi tài khoản B (để A gửi được danh thiếp cho B)
async function accountUidInView(apiA, aUid, bAccountId, bUid) {
  const map = loadUidMap();
  const key = `acc:${aUid}>${bUid}`;
  if (map[key]) return map[key];
  const apiB = await getZaloApiSession(bAccountId);
  const info = await apiB.fetchAccountInfo().catch(() => null);
  const raw = String(info?.profile?.phoneNumber || info?.phoneNumber || '').replace(/\D/g, '');
  if (!raw) throw new Error('Không đọc được số điện thoại của tài khoản gửi để quy đổi UID');
  const u = await apiA.findUser('0' + raw.slice(-9));
  if (!u?.uid) throw new Error('Tài khoản sở hữu UID không tìm thấy tài khoản gửi trên Zalo');
  map[key] = String(u.uid);
  saveUidMapSoon();
  return map[key];
}

// Đọc tin cuối của mọi hội thoại qua HTTP (không cần bộ nhận tin, không tranh kết nối với khung chat Zalo Web)
function ensureLastMsgsRaw(api) {
  if (typeof api.getLastMsgsRaw === 'function') return;
  try {
    api.custom('getLastMsgsRaw', async ({ utils, props }) => {
      const serviceURL = utils.makeURL(`${api.zpwServiceMap.conversation[0]}/api/preloadconvers/get-last-msgs`);
      const encryptedParams = utils.encodeAES(JSON.stringify({
        threadIdLocalMsgId: JSON.stringify(props.map || {}),
        imei: api.getContext()?.imei || '',
      }));
      const response = await utils.request(utils.makeURL(serviceURL, {
        params: encryptedParams,
        zpw_ver: 645,
        zpw_type: 30,
        nretry: 0,
      }), { method: 'GET' });
      return utils.resolve(response);
    });
  } catch {}
}

// Khi bộ nhận tin của tài khoản gửi đang dừng (khung chat Zalo Web đang mở): tìm danh thiếp trong tin cuối các hội thoại
async function pollTranslationCard(apiB, gUid, tries = 8) {
  ensureLastMsgsRaw(apiB);
  for (let i = 0; i < tries; i++) {
    await new Promise(r => setTimeout(r, 1500));
    try {
      const res = await apiB.getLastMsgsRaw({ map: {} });
      for (const m of res?.msgs || []) {
        if (m?.msgType !== 'chat.recommended') continue;
        let c = m.content;
        if (typeof c === 'string') { try { c = JSON.parse(c); } catch { continue; } }
        let g = '';
        try { g = JSON.parse(c?.description || '{}').gUid || ''; } catch {}
        if (g === gUid) return { data: { ...m, content: c } };
      }
    } catch {}
  }
  return null;
}

async function translateUidBetweenAccounts(ownerAccountId, targetUid, senderAccountId) {
  const ownerUid = accountUidOf(ownerAccountId);
  const senderUid = accountUidOf(senderAccountId);
  targetUid = String(targetUid);
  if (!ownerUid || !senderUid || ownerUid === senderUid) return targetUid;
  const map = loadUidMap();
  const key = `${ownerUid}:${targetUid}>${senderUid}`;
  if (map[key]) return map[key];

  // Làm lần lượt từng người (không gửi dồn danh thiếp)
  const job = uidTranslateChain.then(async () => {
    if (map[key]) return map[key];
    const apiA = await getZaloApiSession(ownerAccountId);
    const apiB = await getZaloApiSession(senderAccountId);
    if (!apiA) throw new Error('Tài khoản đã quét người này chưa đăng nhập, không quy đổi UID được');
    if (!apiB) throw new Error('Tài khoản gửi chưa đăng nhập');
    const listenerPaused = isZaloWebOpen(senderUid);
    const prof = await apiA.getUserInfo(targetUid).catch(() => null);
    const pm = prof?.changed_profiles || {};
    const p = pm[targetUid] || pm[`${targetUid}_0`] || Object.values(pm)[0];
    const gUid = String(p?.globalId || '');
    if (!gUid) throw new Error('Không đọc được hồ sơ người này từ tài khoản đã quét');
    const bInA = await accountUidInView(apiA, ownerUid, senderAccountId, senderUid);
    const { ThreadType } = require('zca-js');
    const waitKey = `${senderUid}|${gUid}`;
    const got = new Promise((resolve) => {
      cardWaiters.set(waitKey, resolve);
      setTimeout(() => { if (cardWaiters.get(waitKey) === resolve) { cardWaiters.delete(waitKey); resolve(null); } }, 20000);
    });
    const sent = await apiA.sendCard({ userId: targetUid }, bInA, ThreadType.User);
    // Bộ nhận tin đang chạy -> nhận ngay; đang dừng (khung chat Zalo Web mở) -> đọc qua tin cuối hội thoại
    let m = listenerPaused ? null : await Promise.race([got, new Promise(r => setTimeout(() => r(null), 8000))]);
    if (!m) m = await pollTranslationCard(apiB, gUid);
    cardWaiters.delete(waitKey);
    if (!m) throw new Error('Tài khoản gửi không nhận được danh thiếp quy đổi');
    const uidForB = String(m.data?.content?.params || '');
    // Thu hồi danh thiếp cho gọn khung chat giữa 2 tài khoản
    try { await apiA.undo({ msgId: sent?.msgId || m.data.msgId, cliMsgId: m.data.cliMsgId }, bInA, ThreadType.User); } catch {}
    if (!/^\d{6,}$/.test(uidForB)) throw new Error('Danh thiếp quy đổi không có UID hợp lệ');
    map[key] = uidForB;
    saveUidMapSoon();
    console.log(`[Quy đổi UID] …${targetUid.slice(-4)} (TK …${ownerUid.slice(-4)}) -> …${uidForB.slice(-4)} (TK …${senderUid.slice(-4)})`);
    await new Promise(r => setTimeout(r, 1200));
    return uidForB;
  });
  uidTranslateChain = job.catch(() => {});
  return job;
}

const WRONG_ACCOUNT_UID_MSG = 'UID này không thuộc tài khoản đang gửi: mỗi tài khoản Zalo thấy 1 mã UID khác nhau cho cùng 1 người. Hãy gửi bằng đúng tài khoản đã quét nhóm / đã kết bạn người này.';
async function lookupUserByUid(api, uid, fallbackName) {
  const id = String(uid);
  let p = null;
  try {
    const res = await api.getUserInfo(id);
    const map = res?.changed_profiles || {};
    p = map[id] || map[`${id}_0`] || Object.values(map)[0] || null;
  } catch (e) {
    // Mỗi tài khoản Zalo thấy 1 mã UID KHÁC nhau cho cùng 1 người (đã kiểm chứng): UID của tài khoản khác -> "Tham số không hợp lệ"
    if (/không hợp lệ|invalid/i.test(String(e?.message || e))) {
      const err = new Error(WRONG_ACCOUNT_UID_MSG);
      err.wrongAccountUid = true;
      throw err;
    }
  }
  return {
    uid: id,
    display_name: p?.displayName || p?.zaloName || fallbackName || '',
    zalo_name: p?.zaloName || '',
    gender: typeof p?.gender === 'number' ? p.gender : undefined,
    avatar: p?.avatar || '',
    global_id: String(p?.globalId || ''),
  };
}

// =====================================================================
// SỔ ĐÃ GỬI: nhớ ai đã được nhắn tin / gửi kết bạn, qua nhiều ngày và qua mọi tài khoản
// Khoá: g:<globalId> (mã chung của 1 người, giống nhau ở mọi tài khoản), u:<uid tài khoản>:<uid người nhận>, p:<số điện thoại>
// Giá trị: { m: [thời điểm, accountId] (tin nhắn), f: [thời điểm, accountId] (lời mời kết bạn), n: tên }
// =====================================================================
const SENT_LEDGER_FILE = path.join(STORAGE_ROOT, 'data', 'sent_ledger.json');
let sentLedger = null;
let sentLedgerTimer = null;
function loadSentLedger() {
  if (sentLedger) return sentLedger;
  try { sentLedger = JSON.parse(vault.readText(SENT_LEDGER_FILE)) || {}; } catch { sentLedger = {}; }
  // Dọn lỗi ghi nhầm cho người nhận trong khi thật ra tài khoản gửi bị Zalo hạn chế (bản cũ) -> những người này được gửi lại
  let fixed = 0;
  for (const e of Object.values(sentLedger)) {
    for (const k of ['x', 'xm']) if (e && Array.isArray(e[k]) && /cấm|hạn chế|khoá|khóa/i.test(String(e[k][2] || '')) && isAccountBlocked(e[k][2])) { delete e[k]; fixed++; }
  }
  if (fixed) { console.log(`[SoDaGui] Đã bỏ ${fixed} lỗi ghi nhầm do tài khoản gửi bị hạn chế`); setTimeout(() => saveSentLedgerSoon(), 0); }
  return sentLedger;
}
function writeSentLedgerNow() {
  if (sentLedgerTimer) { clearTimeout(sentLedgerTimer); sentLedgerTimer = null; }
  if (!sentLedger) return;
  try {
    fs.mkdirSync(path.dirname(SENT_LEDGER_FILE), { recursive: true });
    vault.writeText(SENT_LEDGER_FILE, JSON.stringify(sentLedger));
  } catch (e) { console.warn('[SoDaGui] lỗi ghi file:', e.message); }
}
function saveSentLedgerSoon() {
  if (sentLedgerTimer) return;
  sentLedgerTimer = setTimeout(writeSentLedgerNow, 2000);
}
app.on('will-quit', () => { if (sentLedgerTimer) writeSentLedgerNow(); });
function normLedgerPhone(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (d.startsWith('84')) d = '0' + d.slice(2);
  return d.length >= 9 ? d : '';
}
function ledgerKeys({ gid, accUid, uid, ownerUid, origUid, phone } = {}) {
  const keys = [];
  if (gid) keys.push('g:' + gid);
  if (accUid && uid) keys.push(`u:${accUid}:${uid}`);
  if (ownerUid && origUid) keys.push(`u:${ownerUid}:${origUid}`);
  const ph = normLedgerPhone(phone);
  if (ph) keys.push('p:' + ph);
  return [...new Set(keys)];
}
// kind 'm' = tin nhắn, 'f' = lời mời kết bạn; days: -1 = mãi mãi, >0 = trong N ngày
function ledgerFind(keys, kind, days) {
  if (!days) return null;
  const led = loadSentLedger();
  const minAt = days < 0 ? 0 : Date.now() - days * 86400000;
  let best = null;
  for (const k of keys) {
    const rec = led[k]?.[kind];
    if (rec && rec[0] >= minAt && (!best || rec[0] > best[0])) best = rec;
  }
  return best ? { at: best[0], accountId: best[1], reason: best[2] || '' } : null;
}
function ledgerRecord(keys, kind, accountId, name) {
  if (!keys.length) return;
  const led = loadSentLedger();
  const now = Date.now();
  for (const k of keys) {
    const e = led[k] || (led[k] = {});
    e[kind] = [now, String(accountId || '')];
    if (name) e.n = String(name).slice(0, 60);
  }
  saveSentLedgerSoon();
}
// Nhớ cả số LỖI để hôm sau không tìm lại trên Zalo (đỡ tốn lượt tìm số, tránh bị khoá tìm số):
//   'x'  = số điện thoại không có Zalo / chặn tìm kiếm (chỉ khoá theo số)
//   'xm' = tìm thấy nhưng không nhắn được (chặn tin người lạ...)
// Chỉ nhớ lỗi "cố định"; lỗi mạng / phiên / bị khoá tạm thì không nhớ. Nhớ tối đa 30 ngày (có thể đã đăng ký Zalo sau đó).
const FAIL_SKIP_MAX_DAYS = 30;
const TRANSIENT_ERR = /mạng|network|timeout|timed out|ECONN|ENOTFOUND|EAI_AGAIN|socket|fetch failed|\b50[234]\b|phiên|session|đăng nhập|login|quá nhiều|quá nhanh|thử lại|try again|too many|bất thường|giới hạn|limit|file|tệp|đính kèm/i;
// Lỗi của CHÍNH TÀI KHOẢN GỬI (bị cấm nhắn người lạ, bị hạn chế / khoá tính năng): không phải lỗi người nhận.
// -> không ghi vào sổ lỗi người nhận, báo app dừng dùng tài khoản này.
const ACCOUNT_BLOCK_RE = /bạn đang bị (cấm|hạn chế|khoá|khóa|tạm khoá|tạm khóa)|tài khoản (của bạn )?(đang |đã )?(bị )?(hạn chế|khoá|khóa|cấm|tạm khoá|tạm khóa)|(tạm )?(khoá|khóa|hạn chế|cấm) (sử dụng )?tính năng|bị (cấm|hạn chế) (gửi|nhắn|kết bạn)/i;
const isAccountBlocked = (msg) => ACCOUNT_BLOCK_RE.test(String(msg || ''));
const blockNotifiedAt = new Map();
function accountBlockedResult(accountId, msg, extra = {}) {
  const id = String(accountId || '');
  const name = (() => { try { return accountNameOfUid(id.replace(/^zacc-/, '')) || id; } catch { return id; } })();
  console.warn(`[ZCA-JS] ⛔ Tài khoản ${name} bị Zalo hạn chế: ${msg}`);
  if (Date.now() - (blockNotifiedAt.get(id) || 0) > 30 * 60000) {
    blockNotifiedAt.set(id, Date.now());
    try { new Notification({ title: `Zalo đang hạn chế tài khoản ${name}`, body: `${msg}\nApp đã dừng gửi bằng tài khoản này.` }).show(); } catch {}
  }
  return { success: false, status: 'account_blocked', accountBlocked: true, error: `Zalo báo: ${msg}`, ...extra };
}
function failSkipDays(days) { return !days ? 0 : days < 0 ? FAIL_SKIP_MAX_DAYS : Math.min(days, FAIL_SKIP_MAX_DAYS); }
function isPermanentFail(msg) { return !TRANSIENT_ERR.test(String(msg || '')) && !isAccountBlocked(msg); }
function ledgerRecordFail(keys, kind, accountId, reason) {
  if (!keys.length) return;
  const led = loadSentLedger();
  const now = Date.now();
  for (const k of keys) {
    const e = led[k] || (led[k] = {});
    e[kind] = [now, String(accountId || ''), String(reason || '').slice(0, 120)];
  }
  saveSentLedgerSoon();
}
function ledgerFindFail(keys, days) {
  const d = failSkipDays(days);
  if (!d) return null;
  const a = ledgerFind(keys, 'x', d), b = ledgerFind(keys, 'xm', d);
  return a && b ? (a.at >= b.at ? a : b) : (a || b);
}
function failBeforeResult(hit, userName, userId) {
  const d = new Date(hit.at);
  const when = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  return {
    success: false, status: 'failed', skippedFailed: true, fast: true,
    failedBefore: { at: hit.at, accountId: hit.accountId, reason: hit.reason },
    userName, userId,
    error: `Bỏ qua: ngày ${when} đã thử nhưng lỗi "${hit.reason || 'không gửi được'}" — không tìm lại (app nhớ ${FAIL_SKIP_MAX_DAYS} ngày)`,
  };
}
function sentBeforeResult(hit, kind, userName, userId, fast = false) {
  const d = new Date(hit.at);
  const when = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  return {
    success: false, status: 'already_sent', skippedSent: true, fast,
    sentBefore: { at: hit.at, accountId: hit.accountId, kind },
    userName, userId,
    error: `Đã ${kind === 'f' ? 'gửi lời mời kết bạn' : 'nhắn tin'} cho người này ngày ${when} — bỏ qua để không gửi trùng`,
  };
}
// globalId của người nhận (giống nhau ở mọi tài khoản) để nhận ra cùng 1 người dù đổi tài khoản gửi
const globalIdCache = new Map(); // "uid tài khoản:uid người" -> globalId
async function globalIdFor(api, uid) {
  const me = String(api.getContext()?.uid || '');
  const ck = `${me}:${uid}`;
  if (globalIdCache.has(ck)) return globalIdCache.get(ck);
  let gid = '';
  try {
    const r = await api.getUserInfo(String(uid));
    const m = r?.changed_profiles || {};
    const p = m[uid] || m[`${uid}_0`] || Object.values(m)[0];
    gid = String(p?.globalId || '');
  } catch {}
  if (gid) globalIdCache.set(ck, gid);
  return gid;
}
// UID trần không ghi tài khoản sở hữu: thử từng tài khoản đang đăng nhập trong app, tài khoản nào đọc được hồ sơ UID đó
// thì là tài khoản sở hữu (tài khoản khác sẽ bị Zalo báo "Tham số không hợp lệ"), rồi quy đổi sang tài khoản gửi.
const bareUidOwnerCache = new Map(); // uid -> uid tài khoản sở hữu
async function rescueBareUid(senderApi, uid, senderAccountId, name) {
  uid = String(uid || '');
  if (!uid) return null;
  const senderUid = accountUidOf(senderAccountId);
  let ownerUid = bareUidOwnerCache.get(uid) || '';
  if (!ownerUid) {
    for (const [key, a] of activeZcaApis) {
      const me = String(a?.getContext?.()?.uid || key);
      if (!me || me === senderUid) continue;
      try {
        const r = await a.getUserInfo(uid);
        if (Object.keys(r?.changed_profiles || {}).length) { ownerUid = me; break; }
      } catch {}
    }
    if (ownerUid) bareUidOwnerCache.set(uid, ownerUid);
  }
  if (!ownerUid) return { error: 'UID này không thuộc tài khoản Zalo nào đang đăng nhập trong app (mỗi tài khoản thấy 1 mã UID khác nhau). Hãy đăng nhập tài khoản đã quét ra UID, hoặc dùng file xuất có dạng uid:...@tài-khoản.' };
  try {
    const effUid = await translateUidBetweenAccounts(ownerUid, uid, senderAccountId);
    const user = await lookupUserByUid(senderApi, effUid, name);
    console.log(`[ZCA-JS] UID trần ...${uid.slice(-4)}: tìm thấy tài khoản sở hữu ...${ownerUid.slice(-4)}, đã quy đổi sang tài khoản gửi`);
    return { user, ownerUid };
  } catch (e) {
    return { error: 'Không quy đổi được UID sang tài khoản gửi: ' + (e?.message || e) };
  }
}
// Tra sổ cho danh sách người (màn thành viên nhóm, danh sách gửi): [{accountId, uid, phone}] -> [{m, f}]
ipcMain.handle('ledger:lookup', async (_e, items) => {
  const out = [];
  for (const it of Array.isArray(items) ? items : []) {
    const keys = ledgerKeys({ accUid: it?.accountId ? accountUidOf(it.accountId) : '', uid: it?.uid ? String(it.uid) : '', phone: it?.phone });
    out.push({ m: ledgerFind(keys, 'm', -1), f: ledgerFind(keys, 'f', -1), x: ledgerFind(keys, 'x', FAIL_SKIP_MAX_DAYS), xm: ledgerFind(keys, 'xm', FAIL_SKIP_MAX_DAYS) });
  }
  return out;
});

ipcMain.handle('zalo:sendFriendRequest', async (event, options) => {
  { const lb = licenseBlocked(); if (lb) return lb; }
  const { accountId, phone, uid, name, message, privateMessage, attachments, excludeUids, blockedUids } = options || {};
  { const miss = missingAttachments(attachments); if (miss.length) return missingFilesResult(miss); }
  if (!phone && !uid) return { success: false, status: 'failed', error: 'Thiếu số điện thoại hoặc UID' };
  const skipSentDays = Number(options?.skipSentDays) || 0;

  try {
    // Sổ đã gửi: tra nhanh trước (chưa cần mạng / chưa cần quy đổi UID)
    const preKeys = ledgerKeys({ ownerUid: uid ? accountUidOf(options?.uidOwner || accountId) : '', origUid: uid ? String(uid) : '', phone: uid ? '' : phone });
    const preHit = ledgerFind(preKeys, 'f', skipSentDays);
    if (preHit) return sentBeforeResult(preHit, 'f', name || '', uid || '', true);
    const preNoZalo = !uid ? ledgerFind(preKeys, 'x', failSkipDays(skipSentDays)) : null;
    if (preNoZalo) return failBeforeResult(preNoZalo, name || '', '');

    const api = await getZaloApiSession(accountId);
    if (!api) return { success: false, status: 'failed', error: 'Chưa có phiên Zalo đăng nhập' };

    // Step 1: Tìm người dùng theo SĐT, hoặc dùng thẳng UID (thành viên nhóm)
    let user = null;
    // UID do tài khoản khác quét/kết bạn -> quy đổi sang UID mà tài khoản gửi thấy (qua danh thiếp giữa 2 tài khoản)
    let effUid = uid;
    if (uid && options?.uidOwner && accountUidOf(options.uidOwner) !== accountUidOf(accountId)) {
      try { effUid = await translateUidBetweenAccounts(options.uidOwner, uid, accountId); }
      catch (e) { return { success: false, status: 'failed', error: 'Không quy đổi được UID sang tài khoản gửi: ' + (e?.message || e) }; }
    }
    try {
      user = effUid ? await lookupUserByUid(api, effUid, name) : await api.findUser(phone);
    } catch (err) {
      if (err?.wrongAccountUid) {
        // UID trần (không kèm @tài khoản): tự tìm tài khoản trong app nhìn thấy UID này rồi quy đổi sang tài khoản gửi
        const rescued = !options?.uidOwner ? await rescueBareUid(api, uid, accountId, name) : null;
        if (!rescued?.user) return { success: false, status: 'failed', error: rescued?.error || err.message };
        user = rescued.user;
        preKeys.push(`u:${rescued.ownerUid}:${uid}`);
      } else {
      const limited = detectLookupLimit(err);
      if (limited) return limited;
      const code = err?.code;
      if (code === 216 || String(err?.message || '').includes('không tồn tại')) {
        if (!effUid) ledgerRecordFail(preKeys, 'x', accountId, 'số chưa có Zalo hoặc chặn tìm kiếm');
        return { success: false, status: 'failed', error: 'Số điện thoại chưa kích hoạt Zalo hoặc chặn tìm kiếm' };
      }
      return { success: false, status: 'failed', error: err?.message || 'Không tìm thấy người dùng trên Zalo' };
      }
    }

    if (!user || !user.uid) {
      if (!effUid) ledgerRecordFail(preKeys, 'x', accountId, 'không tìm thấy Zalo với số này');
      return { success: false, status: 'failed', error: 'Không tìm thấy tài khoản Zalo với số này' };
    }

    const targetUid = String(user.uid);
    const targetName = user.display_name || user.zalo_name || 'Khách hàng';

    // Cùng 1 người (2 số điện thoại) đã được gửi lời mời trong lần chạy này -> không gửi lại
    // Blacklist CRM tra theo UID (khách đồng bộ từ bạn bè thường không có số điện thoại)
    if (Array.isArray(blockedUids) && blockedUids.map(String).includes(targetUid)) {
      return { success: false, status: 'opt_out', userName: targetName, userId: targetUid, error: 'Khách hàng trong danh sách Opt-out (Blacklist) — không gửi' };
    }
    if (Array.isArray(excludeUids) && excludeUids.map(String).includes(targetUid)) {
      return {
        success: false,
        status: 'already_sent',
        userName: targetName,
        userAvatar: user.avatar || '',
        userId: targetUid,
        error: `[${targetName}] đã nhận lời mời từ số khác trong lần chạy này`
      };
    }

    // Sổ đã gửi: tra đầy đủ theo mã chung của người nhận (bắt cả trường hợp tài khoản khác đã gửi)
    const gid = user.global_id || await globalIdFor(api, targetUid);
    const fullKeys = [...new Set([...preKeys, ...ledgerKeys({ gid, accUid: accountUidOf(accountId), uid: targetUid, phone })])];
    const hit = ledgerFind(fullKeys, 'f', skipSentDays);
    if (hit) return sentBeforeResult(hit, 'f', targetName, targetUid);

    // Ô tick "Bỏ qua khách đã kết bạn" (mặc định bật): đã là bạn bè -> không gửi lời mời, không gửi tin nhắn riêng / file
    if (options?.skipFriends !== false && await isFriendOfAccount(api, targetUid)) {
      return {
        success: true, status: 'already_sent', skippedFriend: true,
        userName: targetName, userAvatar: user.avatar || '', userId: targetUid,
        error: 'Đã là bạn bè trên Zalo — bỏ qua (không gửi lời mời, không gửi tin nhắn) theo lựa chọn "Bỏ qua khách đã kết bạn"',
      };
    }

    // Step 2: Send friend request
    try {
      const finalMessage = personalizeForZaloUser(message || 'Xin chào, mình kết nối trên Zalo nhé!', user);
      await api.sendFriendRequest(finalMessage, targetUid);
      console.log(`[ZCA-JS] ✅ Đã gửi lời mời kết bạn thật tới [${targetName}] (${targetUid}): "${finalMessage}"`);
      // Lời mời kết bạn của Zalo chỉ chứa chữ -> tin nhắn riêng rồi file đính kèm gửi ngay sau, dưới dạng tin nhắn
      let privateSent = false, privateError = '', finalPrivate = '';
      if (String(privateMessage || '').trim()) {
        finalPrivate = personalizeForZaloUser(privateMessage, user);
        try {
          await api.sendMessage({ msg: finalPrivate }, targetUid, 0);
          privateSent = true;
        } catch (e) {
          privateError = e?.message || 'người nhận chặn tin từ người lạ';
          console.warn(`[ZCA-JS] Tin nhắn riêng tới ${targetUid} lỗi:`, privateError);
        }
      }
      const att = attachments?.length ? await sendAttachmentsToUser(api, targetUid, attachments) : null;
      ledgerRecord(fullKeys, 'f', accountId, targetName);
      if (privateSent || att?.sent) ledgerRecord(fullKeys, 'm', accountId, targetName);
      const pmNote = !finalPrivate ? '' : privateSent ? ' + tin nhắn riêng' : ` (tin nhắn riêng không gửi được: ${privateError})`;
      const attNote = !att ? '' : att.sent ? ` + ${att.sent} file đính kèm` : ` (file đính kèm không gửi được: ${att.error || 'người nhận chặn tin từ người lạ'})`;
      return {
        success: true,
        status: 'success',
        finalMessage,
        privateMessage: finalPrivate,
        privateSent,
        privateError: privateError || undefined,
        attachmentsSent: att?.sent || 0,
        userName: targetName,
        userAvatar: user.avatar || '',
        userId: targetUid,
        message: `Đã gửi lời mời kết bạn tới ${targetName}${pmNote}${attNote}`
      };
    } catch (err) {
      const code = err?.code;
      if (code === 225) {
        // Bỏ tick "Bỏ qua khách đã kết bạn": vẫn gửi tin nhắn riêng + file cho người đã là bạn bè
        if (options?.skipFriends === false && (String(privateMessage || '').trim() || attachments?.length)) {
          let sentPm = false, pmErr = '';
          const pm = String(privateMessage || '').trim() ? personalizeForZaloUser(privateMessage, user) : '';
          if (pm) { try { await api.sendMessage({ msg: pm }, targetUid, 0); sentPm = true; } catch (e) { pmErr = e?.message || 'lỗi gửi tin'; } }
          const att = attachments?.length ? await sendAttachmentsToUser(api, targetUid, attachments) : null;
          if (sentPm || att?.sent) ledgerRecord(fullKeys, 'm', accountId, targetName);
          return {
            success: true, status: 'already_sent',
            userName: targetName, userAvatar: user.avatar || '', userId: targetUid,
            privateMessage: pm, privateSent: sentPm, attachmentsSent: att?.sent || 0,
            error: `Đã là bạn bè trên Zalo — ${pm ? (sentPm ? 'đã gửi tin nhắn riêng' : `tin nhắn riêng lỗi (${pmErr})`) : ''}${att ? `${pm ? ', ' : ''}${att.sent} file` : ''}`,
          };
        }
        return {
          success: true,
          status: 'already_sent',
          userName: targetName,
          userAvatar: user.avatar || '',
          userId: targetUid,
          error: 'Đã là bạn bè trên Zalo'
        };
      }
      if (code === 215) {
        return {
          success: false,
          status: 'failed',
          userName: targetName,
          userAvatar: user.avatar || '',
          userId: targetUid,
          error: 'Người dùng chặn nhận lời mời từ người lạ'
        };
      }
      if (code === 222) {
        ledgerRecord(fullKeys, 'f', accountId, targetName);
        return {
          success: true,
          status: 'success',
          userName: targetName,
          userAvatar: user.avatar || '',
          userId: targetUid,
          message: 'Đã chấp nhận kết bạn (người dùng đã gửi lời mời trước đó)'
        };
      }
      if (isAccountBlocked(err?.message)) return accountBlockedResult(accountId, err.message, { userName: targetName, userId: targetUid });
      return {
        success: false,
        status: 'failed',
        userName: targetName,
        userAvatar: user.avatar || '',
        userId: targetUid,
        error: err?.message || 'Gửi lời mời thất bại'
      };
    }
  } catch (err) {
    return { success: false, status: 'failed', error: err?.message || 'Lỗi hệ thống' };
  }
});

// Real Broadcast Campaign Message IPC (With strict deduplication safeguard)
// Chống gửi trùng CHỈ trong cùng 1 lượt chạy (vd 1 người có 2 số điện thoại trong danh sách).
// Trước đây chặn mọi lần gửi tới cùng người trong 10 phút -> sửa nội dung rồi gửi lại thì bị bỏ qua cả tin lẫn file.
const campaignSentCache = new Map(); // key: "lượt chạy|uid", value: timestamp

// "Bỏ qua khách đã kết bạn": danh sách bạn bè của từng tài khoản, làm mới mỗi 10 phút
const friendSetCache = new Map(); // uid tài khoản -> { at, set }
async function isFriendOfAccount(api, targetUid) {
  const me = String(api.getContext()?.uid || '');
  let c = friendSetCache.get(me);
  if (!c || Date.now() - c.at > 10 * 60 * 1000) {
    const list = await api.getAllFriends().catch(() => null);
    if (Array.isArray(list)) { c = { at: Date.now(), set: new Set(list.map(f => String(f.userId))) }; friendSetCache.set(me, c); }
  }
  if (c?.set?.has(String(targetUid))) return true;
  // Dự phòng: hồ sơ Zalo có cờ isFr
  try {
    const r = await api.getUserInfo(String(targetUid));
    const m = r?.changed_profiles || {};
    const p = m[targetUid] || m[`${targetUid}_0`] || Object.values(m)[0];
    return p?.isFr === 1;
  } catch { return false; }
}
function campaignDedupeKey(options, targetUid) {
  const run = options?.runId
    ? `run:${options.runId}`
    : `msg:${String(options?.message || '').slice(0, 300)}|${(options?.attachments || []).join(',')}`;
  return `${run}|${targetUid}`;
}

ipcMain.handle('zalo:sendCampaignMessage', async (event, options) => {
  { const lb = licenseBlocked(); if (lb) return lb; }
  const { accountId, phone, uid, name, message, attachments, blockedUids } = options || {};
  const hasFiles = Array.isArray(attachments) && attachments.length > 0;
  { const miss = missingAttachments(attachments); if (miss.length) return missingFilesResult(miss); }
  if ((!phone && !uid) || (!String(message || '').trim() && !hasFiles)) return { success: false, status: 'failed', error: 'Thiếu số điện thoại/UID hoặc nội dung tin nhắn' };
  const skipSentDays = Number(options?.skipSentDays) || 0;

  try {
    // Sổ đã gửi: tra nhanh trước (chưa cần mạng / chưa cần quy đổi UID)
    const preKeys = ledgerKeys({ ownerUid: uid ? accountUidOf(options?.uidOwner || accountId) : '', origUid: uid ? String(uid) : '', phone: uid ? '' : phone });
    const preHit = ledgerFind(preKeys, 'm', skipSentDays);
    if (preHit) return sentBeforeResult(preHit, 'm', name || '', uid || '', true);
    const preFail = ledgerFindFail(preKeys, skipSentDays);
    if (preFail) return failBeforeResult(preFail, name || '', uid || '');

    const api = await getZaloApiSession(accountId);
    if (!api) return { success: false, status: 'failed', error: 'Chưa có phiên Zalo đăng nhập' };

    let user = null;
    // UID do tài khoản khác quét/kết bạn -> quy đổi sang UID mà tài khoản gửi thấy (qua danh thiếp giữa 2 tài khoản)
    let effUid = uid;
    if (uid && options?.uidOwner && accountUidOf(options.uidOwner) !== accountUidOf(accountId)) {
      try { effUid = await translateUidBetweenAccounts(options.uidOwner, uid, accountId); }
      catch (e) { return { success: false, status: 'failed', error: 'Không quy đổi được UID sang tài khoản gửi: ' + (e?.message || e) }; }
    }
    try {
      user = effUid ? await lookupUserByUid(api, effUid, name) : await api.findUser(phone);
    } catch (err) {
      if (err?.wrongAccountUid) {
        // UID trần (không kèm @tài khoản): tự tìm tài khoản trong app nhìn thấy UID này rồi quy đổi sang tài khoản gửi
        const rescued = !options?.uidOwner ? await rescueBareUid(api, uid, accountId, name) : null;
        if (!rescued?.user) return { success: false, status: 'failed', error: rescued?.error || err.message };
        user = rescued.user;
        preKeys.push(`u:${rescued.ownerUid}:${uid}`);
      } else {
      const limited = detectLookupLimit(err);
      if (limited) return limited;
      if (isAccountBlocked(err?.message)) return accountBlockedResult(accountId, err.message);
      if (!effUid && isPermanentFail(err?.message)) ledgerRecordFail(preKeys, 'x', accountId, 'số chưa có Zalo hoặc chặn tìm kiếm');
      return { success: false, status: 'failed', error: 'Số điện thoại chưa kích hoạt Zalo hoặc chặn tìm kiếm' };
      }
    }

    if (!user || !user.uid) {
      if (!effUid) ledgerRecordFail(preKeys, 'x', accountId, 'không tìm thấy Zalo với số này');
      return { success: false, status: 'failed', error: 'Không tìm thấy tài khoản Zalo với số này' };
    }

    const targetUid = String(user.uid);
    const targetName = user.display_name || user.zalo_name || 'Khách hàng';

    // Blacklist CRM tra theo UID (khách đồng bộ từ bạn bè thường không có số điện thoại)
    if (Array.isArray(blockedUids) && blockedUids.map(String).includes(targetUid)) {
      return { success: false, status: 'opt_out', userName: targetName, userId: targetUid, error: 'Khách hàng trong danh sách Opt-out (Blacklist) — không gửi' };
    }

    // Ô tick "Bỏ qua khách đã kết bạn"
    if (options?.skipFriends && await isFriendOfAccount(api, targetUid)) {
      return { success: false, status: 'already_sent', skippedFriend: true, userName: targetName, userId: targetUid, error: 'Đã là bạn bè trên Zalo — bỏ qua theo lựa chọn "Bỏ qua khách đã kết bạn"' };
    }

    // Sổ đã gửi: tra đầy đủ theo mã chung của người nhận (bắt cả trường hợp tài khoản khác đã nhắn)
    const gid = user.global_id || await globalIdFor(api, targetUid);
    const fullKeys = [...new Set([...preKeys, ...ledgerKeys({ gid, accUid: accountUidOf(accountId), uid: targetUid, phone })])];
    const hit = ledgerFind(fullKeys, 'm', skipSentDays);
    if (hit) return sentBeforeResult(hit, 'm', targetName, targetUid);
    const failHit = ledgerFind(fullKeys, 'xm', failSkipDays(skipSentDays));
    if (failHit) return failBeforeResult(failHit, targetName, targetUid);

    // Strict Backend Duplicate Check: Prevent sending multiple campaign messages to the same user
    const dedupeKey = campaignDedupeKey(options, targetUid);
    const lastSentAt = campaignSentCache.get(dedupeKey);
    if (lastSentAt && (Date.now() - lastSentAt) < 6 * 60 * 60 * 1000) {
      console.log(`[ZCA-JS] 🛡️ Bỏ qua gửi trùng tới [${targetName}] (${targetUid}) - đã nhận tin này trong cùng lượt chạy`);
      return {
        success: false,
        status: 'already_sent',
        userName: targetName,
        userId: targetUid,
        error: `[${targetName}] đã nhận tin này trong lượt chạy này (vd có 2 số / 2 dòng trùng người), tự bỏ qua để không gửi 2 lần.`
      };
    }

    // Personalize message with real user name if fallback was used
    const finalMessage = String(message || '').trim() ? personalizeForZaloUser(message, user) : '';

    try {
      // Tin chữ trước, file đính kèm (ảnh/video/tài liệu) gửi ngay sau
      if (finalMessage) await api.sendMessage({ msg: finalMessage }, targetUid, 0);
      let att = null;
      if (hasFiles) {
        att = await sendAttachmentsToUser(api, targetUid, attachments);
        if (!finalMessage && !att.sent) throw new Error(att.error || 'Không gửi được file đính kèm');
      }
      campaignSentCache.set(dedupeKey, Date.now());
      ledgerRecord(fullKeys, 'm', accountId, targetName);
      console.log(`[ZCA-JS] ✅ Đã gửi tin nhắn chiến dịch thật tới [${targetName}] (${targetUid})${att ? `, kèm ${att.sent}/${attachments.length} file` : ''}`);
      return {
        success: true,
        status: 'success',
        userName: targetName,
        userAvatar: user.avatar || '',
        userId: targetUid,
        finalMessage,
        attachmentsSent: att?.sent || 0,
        attachmentError: att && !att.sent ? (att.error || 'Gửi file lỗi') : undefined,
        message: `Đã gửi tin nhắn tới ${targetName}`
      };
    } catch (err) {
      const why = err?.message || 'Không thể gửi tin nhắn (có thể chặn người lạ)';
      if (isAccountBlocked(why)) return accountBlockedResult(accountId, why, { userName: targetName, userId: targetUid });
      if (isPermanentFail(why)) ledgerRecordFail(fullKeys, 'xm', accountId, String(why).slice(0, 100));
      return {
        success: false,
        status: 'failed',
        userName: targetName,
        userId: targetUid,
        error: why
      };
    }
  } catch (err) {
    return { success: false, status: 'failed', error: err?.message || 'Lỗi hệ thống' };
  }
});

// =====================================================================
// REAL GROUP SCANNING & EXPLOITATION VIA ZCA-JS
// =====================================================================
// ===== Ghi nhận thành viên nhóm qua tin nhắn nhận được (cách duy nhất với nhóm cộng đồng ẨN thành viên) =====
// Lưu theo groupId: uid -> { name, lastSeen, snippet, count }. Ghi file có trễ để không ghi liên tục.
const GROUP_ACTIVITY_FILE = path.join(STORAGE_ROOT, 'data', 'group_activity.json');
let groupActivity = null;
let groupActivitySaveTimer = null;
function loadGroupActivity() {
  if (groupActivity) return groupActivity;
  try { groupActivity = JSON.parse(vault.readText(GROUP_ACTIVITY_FILE)); } catch { groupActivity = {}; }
  return groupActivity;
}
// Chống đếm trùng: 1 tin / 1 lượt cảm xúc nhận trực tiếp rồi lại nhận lại khi bù 3 ngày -> chỉ tính 1 lần
const GROUP_SEEN_FILE = path.join(STORAGE_ROOT, 'data', 'group_activity_seen.json');
const GROUP_SEEN_MAX = 60000;
let groupSeen = null; // Set các khoá "msgId:loại:uid"
function loadGroupSeen() {
  if (groupSeen) return groupSeen;
  try { groupSeen = new Set(JSON.parse(vault.readText(GROUP_SEEN_FILE))); } catch { groupSeen = new Set(); }
  return groupSeen;
}
function scheduleGroupActivitySave() {
  if (groupActivitySaveTimer) return;
  groupActivitySaveTimer = setTimeout(() => {
    groupActivitySaveTimer = null;
    try {
      fs.mkdirSync(path.dirname(GROUP_ACTIVITY_FILE), { recursive: true });
      vault.writeText(GROUP_ACTIVITY_FILE, JSON.stringify(groupActivity || {}));
      if (groupSeen) {
        let arr = Array.from(groupSeen);
        if (arr.length > GROUP_SEEN_MAX) { arr = arr.slice(-GROUP_SEEN_MAX); groupSeen = new Set(arr); }
        vault.writeText(GROUP_SEEN_FILE, JSON.stringify(arr));
      }
    } catch (e) { console.warn('[GroupActivity] lỗi ghi file:', e.message); }
  }, 5000);
}

// kind: 'message' (nhắn tin) | 'mention' (được @nhắc tên) | 'join' (vào nhóm) | 'reaction' (thả cảm xúc)
// opts.msgId: mã tin để không đếm trùng; opts.ts: thời điểm thật của tin (khi bù lịch sử)
function recordGroupActivity(groupId, uid, name, text, kind = 'message', opts = {}) {
  groupId = String(groupId || '').replace(/^g/, '');
  uid = String(uid || '');
  if (!groupId || !uid || uid === '0' || uid === '-1') return false;
  if (opts.msgId) {
    const key = `${opts.msgId}:${kind}:${uid}`;
    const seen = loadGroupSeen();
    if (seen.has(key)) return false;
    seen.add(key);
  }
  const store = loadGroupActivity();
  const g = (store[groupId] = store[groupId] || {});
  const prev = g[uid] || { count: 0 };
  const kinds = { ...(prev.kinds || (prev.count ? { message: prev.count } : {})) };
  kinds[kind] = (kinds[kind] || 0) + 1;
  const ts = Number(opts.ts) || Date.now();
  const newer = ts >= Number(prev.lastSeen || 0);
  g[uid] = {
    name: name || prev.name || '',
    lastSeen: Math.max(ts, Number(prev.lastSeen || 0)),
    snippet: kind === 'message' && typeof text === 'string' && text && (newer || !prev.snippet) ? text.slice(0, 60) : prev.snippet || '',
    count: kind === 'message' ? (prev.count || 0) + 1 : (prev.count || 0),
    kinds,
  };
  scheduleGroupActivitySave();
  return true;
}

// ===== BÙ LỊCH SỬ 3 NGÀY =====
// Zalo chỉ cho tải lại tin nhóm của khoảng 3 ngày gần nhất (đã thử: lịch sử API cũ trả 404, cuộn Zalo Web cũng chỉ tới ~3 ngày).
// Mỗi lần app chạy, xin lại tin + cảm xúc của 3 ngày đó cho MỌI nhóm qua kết nối của bộ nhận tin
// -> tắt app tới 3 ngày vẫn không mất dấu vết ai đã nhắn / được nhắc tên / thả cảm xúc.
const backfillState = new Map(); // uid -> { running, lastAt, last }
const BACKFILL_MIN_GAP_MS = 30 * 60 * 1000;

async function pageOldEvents(api, eventName, request, idOf, onBatch, maxPages = 80) {
  let lastId = null, pages = 0, total = 0;
  for (; pages < maxPages; pages++) {
    const batch = await new Promise((resolve) => {
      const handler = (items, a2) => { cleanup(); resolve({ items: items || [], a2 }); };
      const timer = setTimeout(() => { cleanup(); resolve(null); }, 10000);
      const cleanup = () => { clearTimeout(timer); try { api.listener.off(eventName, handler); } catch {} };
      api.listener.on(eventName, handler);
      try { request(lastId); } catch { cleanup(); resolve(null); }
    });
    if (!batch) break;
    const items = batch.items;
    if (!items.length) break;
    total += onBatch(items, batch.a2) || 0;
    let maxId = null;
    for (const it of items) {
      const id = String(idOf(it) || '');
      if (/^\d+$/.test(id) && (maxId === null || BigInt(id) > BigInt(maxId))) maxId = id;
    }
    if (!maxId || maxId === lastId) break;
    lastId = maxId;
    await new Promise(r => setTimeout(r, 800));
  }
  return { pages, total };
}

// Trợ lý AI: mỗi lần bộ nghe kết nối lại (mở app, đóng khung chat Zalo Web...) lấy bù tin chat 1-1 gần đây
// để sổ nhớ của từng khách không bị hổng. Chỉ ghép vào lịch sử, không trả lời các tin này.
const aiBackfillAt = new Map();
async function backfillAiThreads(uid) {
  uid = String(uid || '');
  try {
    if (!aiKb.getAuto(uid).enabled) return;
    const api = activeZcaApis.get(uid);
    if (Date.now() - (aiBackfillAt.get(uid) || 0) < 5 * 60 * 1000) {
      if (api && !isZaloWebOpen(uid)) autoReply.resumePending(uid, api, String(api.getContext()?.uid || uid));
      return;
    }
    aiBackfillAt.set(uid, Date.now());
    if (!api || !api.listener || isZaloWebOpen(uid)) return;
    const { ThreadType } = require('zca-js');
    const myUid = String(api.getContext()?.uid || uid);
    const since = Date.now() - 3 * 86400000;
    let added = 0, seen = 0;
    await pageOldEvents(api, 'old_messages',
      (lastId) => api.listener.requestOldMessages(ThreadType.User, lastId),
      (msg) => msg?.data?.msgId,
      (msgs, type) => {
        if (type !== ThreadType.User) return 0;
        seen += msgs.length;
        const recent = msgs.filter(m => (Number(m?.data?.ts) || 0) >= since);
        const n = autoReply.mergeOld(uid, recent, myUid);
        added += n;
        return n;
      }, 30);
    console.log(`[AutoReply] Bù tin chat 1-1 UID ${uid}: đọc ${seen} tin, ghép thêm ${added} tin vào sổ nhớ khách`);
    autoReply.resumePending(uid, api, myUid);
  } catch (e) {
    console.warn('[AutoReply] Bù tin chat 1-1 lỗi:', e?.message || e);
  }
}

async function backfillGroupHistory(uid, { force = false } = {}) {
  uid = String(uid || '');
  const st = backfillState.get(uid) || {};
  if (st.running) return st.running;
  if (!force && st.lastAt && Date.now() - st.lastAt < BACKFILL_MIN_GAP_MS) return { skipped: true, ...st.last };
  const api = activeZcaApis.get(uid);
  if (!api || !api.listener) return { skipped: true, reason: 'chưa kết nối' };
  if (isZaloWebOpen(uid)) return { skipped: true, reason: 'khung chat Zalo Web đang mở (Zalo Web tự lưu tin)' };
  const { ThreadType } = require('zca-js');
  const myUid = String(api.getContext()?.uid || uid);
  const run = (async () => {
    const out = { msgs: 0, newTraces: 0, groups: 0, senders: 0, reactions: 0, oldestDaysAgo: 0 };
    const groups = new Set(), senders = new Set();
    let oldest = Date.now();
    try {
      const m = await pageOldEvents(api, 'old_messages',
        (lastId) => api.listener.requestOldMessages(ThreadType.Group, lastId),
        (msg) => msg?.data?.msgId,
        (msgs, type) => {
          if (type !== ThreadType.Group) return 0;
          let n = 0;
          for (const msg of msgs) {
            const gid = String(msg?.threadId || '');
            const d = msg?.data || {};
            const from = String(d.uidFrom || '');
            const ts = Number(d.ts) || 0;
            if (!gid) continue;
            groups.add(gid);
            relay.onMessage(uid, msg, myUid, { backfill: true });
            if (ts && ts < oldest) oldest = ts;
            out.msgs++;
            if (from && from !== myUid && from !== '0') {
              senders.add(from);
              let text = '';
              try { text = parseZaloRawContent(d.content)?.text || (typeof d.content === 'string' ? d.content : ''); } catch {}
              if (recordGroupActivity(gid, from, d.dName || '', text, 'message', { msgId: d.msgId, ts })) n++;
            }
            for (const mt of Array.isArray(d.mentions) ? d.mentions : []) {
              const u = String(mt?.uid || '');
              if (u && u !== '-1' && u !== myUid) recordGroupActivity(gid, u, '', '', 'mention', { msgId: d.msgId, ts });
            }
          }
          return n;
        });
      out.newTraces += m.total;
      const r = await pageOldEvents(api, 'old_reactions',
        (lastId) => api.listener.requestOldReactions(ThreadType.Group, lastId),
        (re) => re?.data?.msgId,
        (reacts, isGroup) => {
          if (!isGroup) return 0;
          let n = 0;
          for (const re of reacts) {
            const d = re?.data || {};
            const u = String(d.uidFrom || '');
            const gid = String(re?.threadId || d.idTo || '');
            out.reactions++;
            if (u && u !== myUid && u !== '0' && gid && recordGroupActivity(gid, u, d.dName || '', '', 'reaction', { msgId: d.msgId, ts: Number(d.ts) || 0 })) n++;
          }
          return n;
        }, 40);
      out.newTraces += r.total;
    } catch (e) {
      out.error = e?.message || String(e);
    }
    out.groups = groups.size;
    out.senders = senders.size;
    out.oldestDaysAgo = out.msgs ? Number(((Date.now() - oldest) / 86400000).toFixed(1)) : 0;
    console.log(`[Bù lịch sử] UID ${uid}: ${out.msgs} tin, ${out.reactions} cảm xúc, ${out.groups} nhóm, ${out.senders} người, ghi mới ${out.newTraces}, lùi ${out.oldestDaysAgo} ngày`);
    backfillState.set(uid, { lastAt: Date.now(), last: out });
    return out;
  })();
  backfillState.set(uid, { ...st, running: run });
  return run;
}

// Tự bù sau khi bộ nhận tin kết nối (chờ 20 giây cho ổn định) và mỗi 6 tiếng
setInterval(() => {
  for (const [uid, api] of activeZcaApis) {
    if (!/^\d+$/.test(uid) || !api?.listener) continue;
    backfillGroupHistory(uid).catch(() => {});
  }
}, 6 * 60 * 60 * 1000);

ipcMain.handle('zalo:backfillGroupHistory', async (event, options) => {
  const info = findSessionForAccount(options?.accountId);
  const uid = String(info?.zaloId || options?.accountId || '').replace(/^zacc-/, '');
  try { return { success: true, ...(await backfillGroupHistory(uid, { force: !!options?.force })) }; }
  catch (e) { return { success: false, error: e?.message || String(e) }; }
});

// getGroupInfo với quá nhiều nhóm một lúc bị Zalo trả "Tham số không hợp lệ" -> chia lô 40 nhóm
// Các lô chạy song song 4 lô một lúc (trước đây chạy lần lượt -> tài khoản nhiều nhóm chờ rất lâu)
async function getGroupInfoBatched(api, groupIds) {
  const gridMap = {};
  const chunks = [];
  for (let i = 0; i < groupIds.length; i += 40) chunks.push(groupIds.slice(i, i + 40));
  let next = 0;
  const worker = async () => {
    while (next < chunks.length) {
      const ids = chunks[next++];
      try {
        const res = await api.getGroupInfo(ids);
        Object.assign(gridMap, res?.gridInfoMap || {});
      } catch (e) {
        console.warn('[getGroupInfo batch]', e.message);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, chunks.length) }, worker));
  return gridMap;
}

ipcMain.handle('zalo:getRealGroups', async (event, accountId) => {
  try {
    const t0 = Date.now();
    const api = await getZaloApiSession(accountId);
    if (!api) return { success: false, error: 'Chưa có phiên Zalo đăng nhập' };
    const t1 = Date.now();

    const allGroupsRes = await api.getAllGroups().catch(() => ({ gridVerMap: {} }));
    const groupIds = Object.keys(allGroupsRes?.gridVerMap || {});
    if (groupIds.length === 0) return { success: true, groups: [] };
    const t2 = Date.now();

    const gridMap = await getGroupInfoBatched(api, groupIds);
    console.log(`[ZCA-JS getRealGroups] ${groupIds.length} nhóm: phiên ${t1 - t0}ms, danh sách ${t2 - t1}ms, thông tin ${Date.now() - t2}ms`);

    const groups = groupIds.map(id => {
      const g = gridMap[id] || {};
      const memIds = (g.memVerList || []).map(m => String(m).split('_')[0]);
      return {
        id: String(id),
        name: g.name || `Nhóm Zalo ${id.slice(-4)}`,
        avatar: g.avt || g.fullAvt || '',
        memberCount: g.totalMember || memIds.length || 0,
        memberIds: memIds,
        role: String(g.creatorId) === String(api.getContext()?.uid) ? 'Trưởng nhóm' : 'Thành viên',
        lastScanned: 'Chưa quét',
        accountId: accountId || 'primary',
        isCommunityHidden: g.setting?.lockViewMember === 1,
        link: ''
      };
    });

    console.log(`[ZCA-JS] Đã tải ${groups.length} nhóm thật từ Zalo.`);
    return { success: true, groups };
  } catch (err) {
    console.error('[ZCA-JS getRealGroups error]:', err);
    return { success: false, error: err.message };
  }
});

ipcMain.handle('zalo:scanGroupLink', async (event, options) => {
  { const lb = licenseBlocked(); if (lb) return lb; }
  const { accountId, link } = options || {};
  if (!link) return { success: false, error: 'Thiếu link nhóm Zalo' };

  try {
    const api = await getZaloApiSession(accountId);
    if (!api) return { success: false, error: 'Chưa có phiên Zalo đăng nhập' };

    const cleanLink = link.trim();
    // Đọc thông tin nhóm qua link, lấy thành viên theo từng trang (currentMems + hasMoreMember)
    let linkInfo = null;
    const memberMap = new Map();
    for (let page = 1; page <= 100; page++) {
      let res;
      try {
        res = await api.getGroupLinkInfo({ link: cleanLink, memberPage: page });
      } catch (e) {
        if (page === 1) return { success: false, error: `Không đọc được link nhóm: ${e.message || e}` };
        break;
      }
      if (page === 1) linkInfo = res;
      for (const m of res?.currentMems || []) {
        if (m?.id) memberMap.set(String(m.id), m);
      }
      if (!res?.hasMoreMember) break;
      await new Promise(r => setTimeout(r, 400));
    }
    if (!linkInfo) return { success: false, error: 'Link nhóm không hợp lệ hoặc đã bị tắt' };

    const adminIds = (linkInfo.adminIds || []).map(String);
    const creatorId = String(linkInfo.creatorId || '');
    const isHidden = linkInfo.setting?.lockViewMember === 1;
    const members = Array.from(memberMap.values()).map(m => ({
      id: String(m.id),
      name: m.dName || m.zaloName || 'Thành viên Zalo',
      avatar: m.avatar || '',
      phone: '',
      role: String(m.id) === creatorId ? 'Trưởng nhóm' : (adminIds.includes(String(m.id)) ? 'Phó nhóm' : 'Thành viên'),
      status: 'Chưa kết bạn'
    }));

    return {
      success: true,
      group: {
        id: String(linkInfo.groupId),
        name: linkInfo.name || 'Nhóm Zalo từ Link',
        avatar: linkInfo.avt || linkInfo.fullAvt || '',
        memberCount: linkInfo.totalMember || members.length,
        role: 'Thành viên',
        lastScanned: 'Vừa xong',
        accountId: accountId || 'primary',
        isCommunityHidden: isHidden,
        link: cleanLink,
        members,
        note: isHidden
          ? 'Nhóm ẩn thành viên: Zalo không cho xem danh sách qua link. Hãy tham gia nhóm rồi dùng "Quét" để ghi nhận thành viên qua tin nhắn.'
          : (members.length < (linkInfo.totalMember || 0) ? `Zalo chỉ trả về ${members.length}/${linkInfo.totalMember} thành viên qua link.` : '')
      }
    };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('zalo:getFriends', async (event, accountId) => {
  try {
    const api = await getZaloApiSession(accountId);
    if (!api) return { success: false, error: 'Chưa có phiên Zalo đăng nhập' };
    const friends = await api.getAllFriends().catch(() => []);
    const friendList = (friends || []).map(f => {
      const rawPhone = f.phoneNumber || '';
      const phone = rawPhone ? `0${rawPhone.replace(/\D/g, '').slice(-9)}` : '';
      return {
        id: String(f.userId || ''),
        zaloId: String(f.userId || ''),
        name: f.displayName || f.zaloName || 'Bạn bè Zalo',
        phone: phone,
        avatar: f.avatar || 'https://res-zalo.zadn.vn/zds/v1.0.158/zds_cic_my_documents_container_56.png',
        gender: f.gender === 0 ? 'male' : (f.gender === 1 ? 'female' : 'other'),
        friendStatus: 'friend'
      };
    });
    return { success: true, friends: friendList };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('zalo:scanGroupMembers', async (event, options) => {
  { const lb = licenseBlocked(); if (lb) return lb; }
  const { accountId, groupId, deepScan } = options || {};
  if (!groupId) return { success: false, error: 'Thiếu groupId' };

  try {
    let api = await getZaloApiSession(accountId);
    let usedAccountId = accountId;
    let g = null;
    if (api) {
      const info = await api.getGroupInfo(String(groupId)).catch(() => null);
      g = info?.gridInfoMap?.[String(groupId)] || null;
    }
    // Nhóm có thể thuộc tài khoản khác (đồng bộ từ tài khoản khác) -> thử lần lượt các tài khoản đã đăng nhập
    if (!g) {
      for (const acc of getStoredAccounts()) {
        if (!acc?.id || acc.id === accountId) continue;
        const otherApi = await getZaloApiSession(acc.id).catch(() => null);
        if (!otherApi) continue;
        const info = await otherApi.getGroupInfo(String(groupId)).catch(() => null);
        const found = info?.gridInfoMap?.[String(groupId)];
        if (found) { api = otherApi; g = found; usedAccountId = acc.id; break; }
      }
    }
    // Mã nhóm lưu trong app bị cũ/sai (vd nhóm thêm từ bản cũ) -> tìm lại theo TÊN nhóm trong các tài khoản
    let realGroupId = String(groupId);
    if (!g && options?.groupName) {
      const wanted = String(options.groupName).trim().toLowerCase();
      outer: for (const acc of getStoredAccounts()) {
        const accApi = await getZaloApiSession(acc.id).catch(() => null);
        if (!accApi) continue;
        const all = await accApi.getAllGroups().catch(() => null);
        const ids = Object.keys(all?.gridVerMap || {});
        const infoMap = await getGroupInfoBatched(accApi, ids).catch(() => ({}));
        for (const [id, info] of Object.entries(infoMap || {})) {
          if (String(info?.name || '').trim().toLowerCase() === wanted) {
            api = accApi; g = info; usedAccountId = acc.id; realGroupId = id;
            console.log(`[scanGroupMembers] Mã nhóm cũ không còn dùng được, đã tìm lại theo tên ở tài khoản ${acc.id}`);
            break outer;
          }
        }
      }
    }
    if (!api) return { success: false, error: 'Chưa có phiên Zalo đăng nhập' };
    if (!g) {
      console.warn(`[scanGroupMembers] Không tìm thấy nhóm (mã dài ${String(groupId).length} ký tự) ở ${getStoredAccounts().length} tài khoản`);
      return { success: false, error: 'Không tài khoản nào đang đăng nhập còn ở trong nhóm này (có thể đã rời nhóm). Hãy bấm "Đồng bộ nhóm thật" để cập nhật danh sách.' };
    }

    const isHidden = g.setting?.lockViewMember === 1 || (g.totalMember > 10 && (g.memVerList || []).length <= 10);
    const myUid = String(api.getContext()?.uid || '');

    // Map to hold unique discovered members: uid -> { role, discoveryMethod, lastActiveSnippet }
    const discoveredMap = new Map();

    // 1. Initial members from memVerList
    if (Array.isArray(g.memVerList)) {
      for (const m of g.memVerList) {
        const uid = String(m).split('_')[0];
        if (uid && uid !== '0') {
          discoveredMap.set(uid, {
            uid,
            role: 'member',
            discoveryMethod: isHidden ? 'admin_roster' : 'danh_ba',
            lastActiveSnippet: isHidden ? 'Danh bạ hiển thị nhóm' : undefined
          });
        }
      }
    }

    // 2. Add Creator
    if (g.creatorId) {
      const creatorUid = String(g.creatorId);
      discoveredMap.set(creatorUid, {
        uid: creatorUid,
        role: 'admin',
        discoveryMethod: isHidden ? 'admin_roster' : 'danh_ba',
        lastActiveSnippet: 'Trưởng nhóm Zalo'
      });
    }

    // 3. Add Admins / Deputies
    if (Array.isArray(g.adminIds)) {
      for (const adminId of g.adminIds) {
        const adminUid = String(adminId);
        discoveredMap.set(adminUid, {
          uid: adminUid,
          role: 'deputy',
          discoveryMethod: isHidden ? 'admin_roster' : 'danh_ba',
          lastActiveSnippet: 'Phó ban quản trị'
        });
      }
    }

    // 4. NHÓM ẨN: gom mọi người để lại dấu vết trong nhóm. Mỗi người ghi lại từng nguồn để hiển thị.
    //    Nguồn: nhắn tin, được @nhắc tên, vào nhóm, thả cảm xúc, bình chọn, tạo ghi chú/bình chọn/ghim.
    const traces = new Map(); // uid -> { name, msg, mention, join, reaction, poll, board, lastTs, snippet }
    const addTrace = (uid, kind, n = 1, name = '', ts = 0, snippet = '') => {
      uid = String(uid || '');
      if (!uid || uid === '0' || uid === '-1') return;
      const t = traces.get(uid) || { name: '', msg: 0, mention: 0, join: 0, reaction: 0, poll: 0, board: 0, lastTs: 0, snippet: '' };
      t[kind] = (t[kind] || 0) + n;
      if (name && !t.name) t.name = name;
      if (ts > t.lastTs) t.lastTs = ts;
      if (snippet && !t.snippet) t.snippet = snippet;
      traces.set(uid, t);
    };

    // 4a-0. Bù tin + cảm xúc của 3 ngày gần nhất trước khi đọc (bỏ qua nếu vừa bù trong 30 phút)
    let backfill = null;
    if (isHidden || deepScan) {
      try {
        backfill = await Promise.race([
          backfillGroupHistory(myUid),
          new Promise(r => setTimeout(() => r({ skipped: true, reason: 'quá thời gian' }), 90000)),
        ]);
      } catch {}
    }

    // 4a. Ghi nhận trực tiếp khi app đang mở (tin nhắn, @nhắc, vào nhóm, cảm xúc) + phần bù 3 ngày
    const activity = loadGroupActivity()[realGroupId] || {};
    let activityCount = 0;
    for (const [aUid, a] of Object.entries(activity)) {
      if (!aUid || aUid === '0') continue;
      activityCount++;
      const k = a.kinds || (a.count ? { message: a.count } : {});
      if (k.message) addTrace(aUid, 'msg', k.message, a.name, a.lastSeen, a.snippet);
      if (k.mention) addTrace(aUid, 'mention', k.mention, a.name, a.lastSeen);
      if (k.join) addTrace(aUid, 'join', k.join, a.name, a.lastSeen);
      if (k.reaction) addTrace(aUid, 'reaction', k.reaction, a.name, a.lastSeen);
    }

    // 4b. Lịch sử Zalo Web lưu trong máy (người nhắn, người được @nhắc, người thả cảm xúc)
    let webHistory = null;
    const stats = { message: 0, mention: 0, join: 0, reaction: 0, poll: 0, board: 0 };
    if (isHidden || deepScan) {
      try {
        webHistory = await readLocalGroupHistory(realGroupId);
        for (const [u, h] of webHistory.senders) addTrace(u, 'msg', h.count, h.name, h.lastTs);
        for (const [u, h] of webHistory.mentioned) addTrace(u, 'mention', h.count, '', h.lastTs);
        for (const [u, h] of webHistory.reactors) addTrace(u, 'reaction', h.count, '', h.lastTs);
      } catch (e) {
        console.warn('[scanGroupMembers] Lỗi đọc lịch sử Zalo Web:', e?.message || e);
      }
    }

    // 4c. Bảng tin nhóm trên máy chủ Zalo: người bình chọn (bình chọn không ẩn danh) + người tạo ghi chú / bình chọn / ghim
    let boardInfo = null;
    if (isHidden || deepScan) {
      boardInfo = { polls: 0, anonymous: 0, items: 0 };
      try {
        for (let page = 1; page <= 10; page++) {
          const r = await api.getListBoard({ page, count: 20 }, realGroupId).catch(() => null);
          const items = r?.items || [];
          for (const it of items) {
            boardInfo.items++;
            const d = it?.data || {};
            if (it.boardType === 3) {
              boardInfo.polls++;
              if (d.creator) addTrace(d.creator, 'board', 1, '', Number(d.created_time) || 0);
              if (d.is_anonymous) { boardInfo.anonymous++; continue; }
              let detail = d;
              if (!(d.options || []).some(o => Array.isArray(o.voters) && o.voters.length) && d.poll_id) {
                detail = await api.getPollDetail(d.poll_id).catch(() => d);
                await new Promise(res => setTimeout(res, 200));
              }
              for (const o of detail?.options || []) for (const v of o.voters || []) addTrace(v, 'poll', 1, '', Number(d.updated_time) || 0);
            } else if (d.creatorId) {
              addTrace(d.creatorId, 'board', 1, '', Number(d.createTime) || 0);
            }
          }
          if (items.length < 20) break;
          await new Promise(res => setTimeout(res, 250));
        }
      } catch (e) {
        console.warn('[scanGroupMembers] Lỗi đọc bảng tin nhóm:', e?.message || e);
      }
    }

    // Gộp vào danh sách: giữ vai trò ban quản trị nếu có; mô tả rõ người này được tìm thấy nhờ đâu
    let tracesAdded = 0;
    for (const [u, t] of traces) {
      if (t.msg) stats.message++;
      if (t.mention) stats.mention++;
      if (t.join) stats.join++;
      if (t.reaction) stats.reaction++;
      if (t.poll) stats.poll++;
      if (t.board) stats.board++;
      const current = discoveredMap.get(u);
      if (!current) tracesAdded++;
      const parts = [];
      if (t.msg) parts.push(`nhắn ${t.msg} tin`);
      if (t.mention) parts.push(`được nhắc tên ${t.mention} lần`);
      if (t.join) parts.push('vào nhóm khi app đang mở');
      if (t.reaction) parts.push(`thả cảm xúc ${t.reaction} lần`);
      if (t.poll) parts.push(`bình chọn ${t.poll} lần`);
      if (t.board) parts.push('tạo ghi chú/bình chọn/ghim');
      const when = t.lastTs ? ` (gần nhất ${new Date(t.lastTs).toLocaleDateString('vi-VN')})` : '';
      const method = t.msg ? 'web_history' : t.poll ? 'poll' : t.join ? 'join' : t.reaction ? 'reaction' : t.mention ? 'mention' : 'board';
      discoveredMap.set(u, {
        uid: u,
        role: current?.role || 'member',
        discoveryMethod: current && current.discoveryMethod !== 'admin_roster' ? current.discoveryMethod : (current?.discoveryMethod === 'admin_roster' ? 'admin_roster' : method),
        lastActiveSnippet: (t.snippet ? `Chat gần nhất: "${t.snippet}" · ` : '') + parts.join(', ') + when,
        activityName: current?.activityName || t.name || '',
      });
    }
    const webHistoryAdded = tracesAdded;

    discoveredMap.delete(myUid); // không tự kết bạn/nhắn tin cho chính mình
    const allUids = Array.from(discoveredMap.keys());
    console.log(`[scanGroupMembers] Nhóm "${g.name}": Đã bóc tách được ${allUids.length} UIDs độc nhất (Ẩn thành viên: ${isHidden}).`);

    // 5. Fetch Full Profiles via getGroupMembersInfo (Zalo's group member profile endpoint)
    const memberProfiles = {};
    const batchSize = 40;
    for (let i = 0; i < allUids.length; i += batchSize) {
      const batch = allUids.slice(i, i + batchSize);
      try {
        const memInfo = await api.getGroupMembersInfo(batch);
        if (memInfo?.profiles) {
          Object.assign(memberProfiles, memInfo.profiles);
        }
      } catch (e) {
        console.warn('[getGroupMembersInfo batch error]:', e.message);
      }
    }

    // 6. Fetch User Info for phone numbers
    const userDetails = {};
    for (let i = 0; i < allUids.length; i += batchSize) {
      const batch = allUids.slice(i, i + batchSize);
      try {
        const uRes = await api.getUserInfo(batch);
        if (uRes?.changed_profiles) {
          Object.assign(userDetails, uRes.changed_profiles);
        }
      } catch (e) {}
    }

    // 7. Get Friends to match friend status
    const friends = await api.getAllFriends().catch(() => []);
    const friendMap = new Map((friends || []).map(f => [String(f.userId), f]));

    // 7b. Loại các tài khoản Zalo của chính anh trong app: trong nhóm họ hiện dưới UID KHÁC (theo góc nhìn tài khoản quét),
    //     nên nhận diện bằng globalId (mã chung giống nhau ở mọi tài khoản)
    const ownGlobalIds = await getOwnGlobalIds();
    let ownSkipped = 0;
    for (const u of [...allUids]) {
      // Chỉ tin globalId của getUserInfo (globalId trong getGroupMembersInfo không phải của thành viên — đã kiểm chứng)
      const gidOf = String(userDetails[u]?.globalId || userDetails[`${u}_0`]?.globalId || '');
      if (gidOf && ownGlobalIds.has(gidOf)) { allUids.splice(allUids.indexOf(u), 1); ownSkipped++; }
    }

    // 8. Build final structured members list
    const members = allUids.map(uid => {
      const disc = discoveredMap.get(uid);
      const prof = memberProfiles[uid] || {};
      const user = userDetails[uid] || {};
      const fr = friendMap.get(uid);

      const isCreator = String(g.creatorId) === uid;
      const isAdmin = (g.adminIds || []).includes(uid);
      const role = isCreator ? 'Trưởng nhóm' : (isAdmin ? 'Phó nhóm' : (disc?.role === 'admin' ? 'Trưởng nhóm' : (disc?.role === 'deputy' ? 'Phó nhóm' : 'Thành viên')));

      const rawPhone = user.phoneNumber || fr?.phoneNumber || '';
      const phone = rawPhone ? `0${rawPhone.replace(/\D/g, '').slice(-9)}` : '';
      const name = prof.displayName || prof.zaloName || user.displayName || fr?.displayName || fr?.zaloName || disc?.activityName || (uid === myUid ? 'Bạn (Chủ tài khoản)' : `Thành viên ${uid.slice(-4)}`);
      const avatar = prof.avatar || user.avatar || fr?.avatar || 'https://res-zalo.zadn.vn/zds/v1.0.158/zds_cic_my_documents_container_56.png';

      return {
        id: uid,
        name,
        avatar,
        phone,
        role,
        friendStatus: fr || user.isFr === 1 ? 'Đã kết bạn' : 'Chưa kết bạn',
        isDiscoveredFromHidden: isHidden,
        discoveryMethod: disc?.discoveryMethod,
        lastActiveSnippet: disc?.lastActiveSnippet,
        lastActiveAt: traces.get(uid)?.lastTs || undefined
      };
    });

    return {
      success: true,
      groupId: realGroupId,
      groupName: g.name,
      accountId: usedAccountId,
      totalMember: g.totalMember || members.length,
      isHidden,
      activityCount,
      webHistory: webHistory ? { senders: webHistory.senders.size, messages: webHistory.totalMsgs, days: Number(webHistory.days.toFixed(1)), added: webHistoryAdded } : null,
      sources: stats,
      board: boardInfo,
      backfill,
      ownSkipped,
      note: isHidden
        ? `Nhóm ẩn thành viên: Zalo chỉ cho xem ban quản trị. App gom thêm những người để lại dấu vết trong nhóm: ` +
          `nhắn tin ${stats.message}, được @nhắc tên ${stats.mention}, bình chọn ${stats.poll}, thả cảm xúc ${stats.reaction}, ` +
          `vào nhóm khi app mở ${stats.join}, tạo ghi chú/bình chọn ${stats.board} (một người có thể thuộc nhiều nguồn). ` +
          (webHistory ? `Lịch sử chat trong máy: ${webHistory.totalMsgs} tin, khoảng ${webHistory.days.toFixed(0)} ngày. ` : '') +
          (boardInfo && boardInfo.anonymous ? `${boardInfo.anonymous} bình chọn ẩn danh không xem được người chọn. ` : '') +
          `Tổng cộng ${members.length} người${members.length > (g.totalMember || 0) ? ' (nhiều hơn số thành viên hiện tại vì có cả người đã tương tác rồi rời nhóm)' : ''}. ` +
          `Một số người có thể đã rời nhóm. Ai chưa từng tương tác trong nhóm thì không có cách lấy được.`
        : '',
      members
    };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// =====================================================================
// LƯU DỮ LIỆU RA FILE + SAO LƯU TỰ ĐỘNG + NHẬT KÝ HOẠT ĐỘNG THEO NGÀY
// (khách hàng/nhóm/chiến dịch trước đây chỉ nằm trong bộ nhớ cửa sổ app, mất là mất hết)
// =====================================================================
const STORE_DIR = path.join(STORAGE_ROOT, 'data', 'store');
const BACKUP_DIR = path.join(STORAGE_ROOT, 'data', 'backups');
const STORE_KEYS = new Set(['contacts', 'groups', 'campaigns', 'msg_templates']);
// Ghi an toàn + mã hoá (danh bạ, nhóm, chiến dịch, sao lưu tự động)
function writeFileAtomic(filePath, content) {
  vault.writeText(filePath, content);
}
ipcMain.handle('store:save', (event, { key, value } = {}) => {
  if (!STORE_KEYS.has(key)) return { success: false, error: 'Khoá không hợp lệ' };
  try {
    writeFileAtomic(path.join(STORE_DIR, key + '.json'), JSON.stringify({ savedAt: new Date().toISOString(), value }));
    return { success: true };
  } catch (e) { return { success: false, error: e.message }; }
});
ipcMain.handle('store:loadAll', () => {
  const out = {};
  for (const key of STORE_KEYS) {
    try { out[key] = JSON.parse(vault.readText(path.join(STORE_DIR, key + '.json'))); } catch {}
  }
  return out;
});

const localDay = (d = new Date()) => d.toLocaleDateString('sv-SE');
ipcMain.handle('log:appendActivity', (event, line) => {
  try {
    const dir = path.join(STORAGE_ROOT, 'logs');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'hoat-dong_' + localDay() + '.txt'), String(line || '').replace(/[\r\n]+/g, ' ') + '\r\n', 'utf8');
    return true;
  } catch { return false; }
});

function listBackups() {
  try {
    return fs.readdirSync(BACKUP_DIR).filter(n => /^sao-luu_.*\.txt$/.test(n)).map(n => {
      const st = fs.statSync(path.join(BACKUP_DIR, n));
      return { name: n, size: st.size, time: st.mtime.toLocaleString('sv-SE'), auto: /_tu-dong\.txt$/.test(n) };
    }).sort((a, b) => (a.time < b.time ? 1 : -1));
  } catch { return []; }
}
// auto=true: mỗi ngày tối đa 1 bản, giữ 7 bản tự động gần nhất. auto=false: bản thủ công, không tự xoá.
ipcMain.handle('backup:save', (event, { json, auto } = {}) => {
  try {
    if (!json || typeof json !== 'string') return { success: false, error: 'Không có dữ liệu' };
    const name = auto ? 'sao-luu_' + localDay() + '_tu-dong.txt' : 'sao-luu_' + new Date().toLocaleString('sv-SE').replace(/[: ]/g, '-') + '.txt';
    const file = path.join(BACKUP_DIR, name);
    if (auto && fs.existsSync(file)) return { success: true, skipped: true, name };
    writeFileAtomic(file, '\uFEFF' + json);
    if (auto) {
      const autos = listBackups().filter(b => b.auto);
      for (const old of autos.slice(7)) { try { fs.unlinkSync(path.join(BACKUP_DIR, old.name)); } catch {} }
      console.log('[Backup] Đã sao lưu tự động: ' + name);
    }
    return { success: true, name };
  } catch (e) { return { success: false, error: e.message }; }
});
ipcMain.handle('backup:list', () => ({ dir: BACKUP_DIR, files: listBackups() }));
ipcMain.handle('backup:read', (event, name) => {
  try {
    const safe = path.basename(String(name || ''));
    if (!/^sao-luu_.*\.txt$/.test(safe)) return { success: false, error: 'Tên file không hợp lệ' };
    return { success: true, content: vault.readText(path.join(BACKUP_DIR, safe)) };
  } catch (e) { return { success: false, error: e.message }; }
});
ipcMain.handle('backup:pickFile', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender) || undefined;
  const res = await dialog.showOpenDialog(win, { title: 'Chọn file sao lưu (.txt)', properties: ['openFile'], filters: [{ name: 'File sao lưu', extensions: ['txt'] }] });
  if (res.canceled || !res.filePaths[0]) return { success: false, canceled: true };
  try { return { success: true, name: path.basename(res.filePaths[0]), content: vault.open(fs.readFileSync(res.filePaths[0], 'utf8')) }; }
  catch (e) {
    const msg = /giải mã/.test(e.message)
      ? 'File sao lưu này được mã hoá riêng cho máy cũ nên không mở được ở đây. Trên máy cũ, bấm nút "Sao lưu nhanh" trên thanh trên cùng để tải file mở được ở máy khác.'
      : e.message;
    return { success: false, error: msg };
  }
});
ipcMain.handle('backup:openFolder', async () => {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  await shell.openPath(BACKUP_DIR);
  return { success: true };
});
ipcMain.handle('system:appInfo', () => ({ version: app.getVersion(), sessionEncrypted: sessionCryptoReady() }));

// =====================================================================
// SYSTEM TRAY & PERSISTENT BACKGROUND SERVICE
// =====================================================================
function createTray() {
  if (tray) return;

  const iconPath = path.join(__dirname, 'assets/icon.png');
  let trayIcon = fs.existsSync(iconPath) 
    ? nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 })
    : nativeImage.createEmpty();

  tray = new Tray(trayIcon);
  tray.setToolTip('Milkyway Zalo Manager - Đang chạy ngầm');

  const updateMenu = () => {
    const contextMenu = Menu.buildFromTemplate([
      {
        label: 'Milkyway Zalo Manager Pro',
        icon: trayIcon,
        enabled: false
      },
      { type: 'separator' },
      {
        label: '🌟 Mở Giao Diện Chính',
        click: () => showMainWindow()
      },
      {
        label: '⚡ Ẩn xuống khay hệ thống khi đóng [X]',
        type: 'checkbox',
        checked: minimizeToTray,
        click: (menuItem) => {
          setMinimizeToTraySetting(menuItem.checked);
          broadcastEvent('system:settings-changed', { minimizeToTray, autoStart: isAutoStartEnabled() });
        }
      },
      {
        label: '🚀 Tự khởi động cùng Windows',
        type: 'checkbox',
        checked: isAutoStartEnabled(),
        click: (menuItem) => {
          try { setAutoStart(menuItem.checked); } catch (e) { console.error('Lỗi cấu hình tự khởi động:', e); }
          updateMenu();
          broadcastEvent('system:settings-changed', { minimizeToTray, autoStart: isAutoStartEnabled() });
        }
      },
      { type: 'separator' },
      {
        label: '❌ Thoát Hoàn Toàn Ứng Dụng',
        click: () => {
          isQuitting = true;
          app.quit();
        }
      }
    ]);

    tray.setContextMenu(contextMenu);
  };

  updateMenu();
  refreshTrayMenu = updateMenu;

  tray.on('double-click', () => showMainWindow());
  tray.on('click', () => showMainWindow());
}
let refreshTrayMenu = () => {};

// Additional System Tray & Settings IPCs
ipcMain.handle('system:getAutoStart', () => ({ enabled: isAutoStartEnabled(), packaged: app.isPackaged }));

ipcMain.handle('system:setAutoStart', (event, enabled) => {
  try {
    const now = setAutoStart(enabled);
    refreshTrayMenu();
    return { success: now === Boolean(enabled), enabled: now };
  } catch (err) {
    return { success: false, enabled: isAutoStartEnabled(), error: err.message };
  }
});

ipcMain.handle('system:getMinimizeToTray', () => ({ enabled: minimizeToTray }));

ipcMain.handle('system:setMinimizeToTray', (event, enabled) => {
  const now = setMinimizeToTraySetting(enabled);
  refreshTrayMenu();
  return { success: true, enabled: now };
});

ipcMain.handle('system:quitApp', () => {
  isQuitting = true;
  app.quit();
  return { success: true };
});

app.on('before-quit', () => {
  isQuitting = true;
});

// App Lifecycle
app.on('session-created', (ses) => {
  ses.setUserAgent(CHROME_DESKTOP_UA);
});

app.whenReady().then(() => {
  if (!LICENSE_DISABLED) license.init(STORAGE_ROOT, s => { try { mainWindow?.webContents.send('license:changed', s); } catch {} });
  updater.init(STORAGE_ROOT, {
    onChange: s => { try { mainWindow?.webContents.send('update:changed', s); } catch {} },
    quit: () => { isQuitting = true; app.quit(); },
  });
  // Cửa sổ chính không xin quyền gì (camera, micro, vị trí...). Khung chat Zalo dùng phiên riêng, không bị ảnh hưởng
  try {
    const allow = new Set(['clipboard-sanitized-write', 'clipboard-read', 'fullscreen']);
    session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(allow.has(permission)));
  } catch {}
  // Biểu tượng khay chỉ có khi bật chạy ngầm (hoặc Windows tự khởi động app ở chế độ ẩn)
  if (minimizeToTray || START_HIDDEN) {
    try { createTray(); } catch (e) { console.warn('[Tray] Không tạo được biểu tượng khay:', e?.message || e); }
  }
  try { repairAppShortcuts(); } catch {}
  // Đã bật tự khởi động mà anh mở bản .exe mới (đổi tên/đổi chỗ) -> trỏ lại vào đúng file đang chạy
  if (app.isPackaged && loadAppSettings().autoStart === true && !isAutoStartEnabled()) {
    try { setAutoStart(true); refreshTrayMenu(); } catch {}
  }
  createWindow();
  // Kết nối sẵn các tài khoản để nhận tin mới ngay cả khi chưa mở khung chat
  startAllAccountListeners();
});

app.on('window-all-closed', () => {
  isQuitting = true;
  if (qrPollTimer) clearInterval(qrPollTimer);
  if (qrBrowser) {
    try { qrBrowser.close(); } catch {}
  }
  if (serverProcess) {
    try {
      if (process.platform === 'win32') exec(`taskkill /pid ${serverProcess.pid} /T /F`);
      else serverProcess.kill();
    } catch {}
  }
  app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});
