// ===================== CẬP NHẬT APP (nút Update góc dưới bên trái) =====================
// 1. Hỏi máy chủ zalo.phamtruong.pro.vn bản mới nhất. Thông tin bản mới được máy chủ KÝ SỐ (Ed25519),
//    app kiểm chữ ký bằng khoá công khai -> không ai giả được thông tin cập nhật.
// 2. Tải file về thư mục tạm, kiểm đúng dung lượng + mã băm SHA-256 ghi trong thông tin đã ký.
//    Sai một byte là bỏ, không cài.
// 3. Bấm "Khởi động lại": app thoát, file mới thay vào đúng chỗ file cũ rồi tự mở lại. Dữ liệu giữ nguyên
//    (dữ liệu nằm ở %APPDATA%, không nằm trong file .exe).
const { app } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const license = require('./license.cjs');

const CHECK_EVERY = 6 * 60 * 60 * 1000;
let storageRoot = '';
let onChange = null;
let quitApp = () => app.quit();
let manifest = null;         // thông tin bản mới đã kiểm chữ ký
let readyFile = '';          // file .exe mới đã tải + kiểm xong
let downloading = null;      // { ctrl }
let state = { status: 'idle', current: app.getVersion(), latest: null, progress: 0, error: '', checkedAt: 0 };

const exePath = () => process.env.PORTABLE_EXECUTABLE_FILE || '';
const supported = () => app.isPackaged && process.platform === 'win32' && !!exePath();
const updatesDir = () => path.join(storageRoot, 'updates');

function cmpVer(a, b) {
  const pa = String(a).split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
  }
  return 0;
}
const safeName = n => String(n || '').replace(/[\\/:*?"<>|]/g, '_');

function getState() {
  return { ...state, supported: supported() };
}
function set(patch) {
  state = { ...state, ...patch };
  try { onChange?.(getState()); } catch {}
}

async function check() {
  if (!supported()) { set({ status: 'unsupported' }); return getState(); }
  if (['downloading', 'ready', 'installing'].includes(state.status)) return getState();
  set({ status: 'checking', error: '' });
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 15000);
    const res = await fetch(license.SERVER + '/api/update/latest', { signal: ctrl.signal }).finally(() => clearTimeout(t));
    if (res.status === 404) { set({ status: 'latest', latest: null, checkedAt: Date.now() }); return getState(); }
    const data = await res.json();
    const m = license.verifySigned(data?.manifest);
    if (!m || m.kind !== 'mw-update' || !/^\d+\.\d+\.\d+$/.test(m.version) || !/^[0-9a-f]{64}$/.test(m.sha256) || !(m.size > 1e6)) {
      throw new Error('Thông tin bản cập nhật không có chữ ký hợp lệ');
    }
    manifest = m;
    const latest = { version: m.version, notes: m.notes || '', size: m.size, published_at: m.published_at };
    const newer = cmpVer(m.version, app.getVersion()) > 0;
    set({ status: newer ? 'available' : 'latest', latest, checkedAt: Date.now() });
  } catch (e) {
    set({ status: 'error', error: e?.name === 'AbortError' ? 'Không kết nối được máy chủ cập nhật' : (e?.message || String(e)), checkedAt: Date.now() });
  }
  return getState();
}

async function download() {
  if (!supported() || !manifest || cmpVer(manifest.version, app.getVersion()) <= 0) return getState();
  if (state.status === 'downloading' || state.status === 'ready') return getState();
  const m = manifest;
  fs.mkdirSync(updatesDir(), { recursive: true });
  // Dọn bản tải dở / bản cũ
  for (const f of fs.readdirSync(updatesDir())) { try { fs.rmSync(path.join(updatesDir(), f), { force: true }); } catch {} }
  const finalFile = path.join(updatesDir(), safeName(m.name || `Milkyway Zalo Manager ${m.version}.exe`));
  const partFile = finalFile + '.part';
  const ctrl = new AbortController();
  downloading = { ctrl };
  set({ status: 'downloading', progress: 0, error: '' });
  let out = null;
  try {
    const res = await fetch(new URL(m.url || '/download', license.SERVER), { signal: ctrl.signal });
    if (!res.ok || !res.body) throw new Error('Máy chủ trả lỗi ' + res.status);
    const hash = crypto.createHash('sha256');
    out = fs.createWriteStream(partFile);
    let got = 0, lastEmit = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.length;
      if (got > m.size) throw new Error('File tải về lớn hơn bản đã ký');
      hash.update(value);
      if (!out.write(Buffer.from(value))) await new Promise(r => out.once('drain', r));
      const now = Date.now();
      if (now - lastEmit > 250) { lastEmit = now; set({ progress: got / m.size }); }
    }
    await new Promise((r, j) => out.end(err => (err ? j(err) : r())));
    out = null;
    if (got !== m.size) throw new Error('File tải về bị thiếu, hãy thử lại');
    if (hash.digest('hex') !== m.sha256) throw new Error('File tải về không khớp chữ ký số, đã huỷ để an toàn');
    fs.renameSync(partFile, finalFile);
    readyFile = finalFile;
    set({ status: 'ready', progress: 1 });
  } catch (e) {
    try { out?.destroy(); } catch {}
    try { fs.rmSync(partFile, { force: true }); } catch {}
    const cancelled = ctrl.signal.aborted;
    set({ status: cancelled ? 'available' : 'error', progress: 0, error: cancelled ? '' : (e?.message || String(e)) });
  } finally {
    downloading = null;
  }
  return getState();
}

function cancel() {
  downloading?.ctrl.abort();
  return getState();
}

// Thoát app -> chờ app tắt hẳn -> chép file mới vào chỗ file cũ -> xoá file cũ -> mở bản mới
function install() {
  if (state.status !== 'ready' || !readyFile || !fs.existsSync(readyFile)) return getState();
  const oldExe = exePath();
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    "foreach($p in $env:MW_UPD_PIDS.Split(',')){ if($p){ Wait-Process -Id ([int]$p) -Timeout 90 } }",
    'Start-Sleep -Milliseconds 1500',
    '$new=$env:MW_UPD_NEW; $old=$env:MW_UPD_OLD',
    '$dest=Join-Path (Split-Path -Parent $old) (Split-Path -Leaf $new)',
    '$final=$new',
    'for($i=0;$i -lt 10;$i++){ try { Copy-Item -LiteralPath $new -Destination $dest -Force -ErrorAction Stop; $final=$dest; break } catch { Start-Sleep -Seconds 1 } }',
    'if($final -eq $dest){ Remove-Item -LiteralPath $new -Force; if($old -ne $dest){ for($i=0;$i -lt 15;$i++){ try { Remove-Item -LiteralPath $old -Force -ErrorAction Stop; break } catch { Start-Sleep -Seconds 1 } } } }',
    'Start-Process -FilePath $final',
  ].join('; ');
  const pids = [process.pid, process.ppid].filter(Boolean).join(',');
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: { ...process.env, MW_UPD_PIDS: pids, MW_UPD_NEW: readyFile, MW_UPD_OLD: oldExe },
  });
  child.unref();
  set({ status: 'installing' });
  setTimeout(() => quitApp(), 400);
  return getState();
}

function init(root, opts = {}) {
  storageRoot = root;
  onChange = opts.onChange || null;
  if (opts.quit) quitApp = opts.quit;
  if (!supported()) { state.status = 'unsupported'; return; }
  // Dọn file cập nhật còn sót từ lần trước
  try { for (const f of fs.readdirSync(updatesDir())) fs.rmSync(path.join(updatesDir(), f), { force: true }); } catch {}
  setTimeout(check, 20 * 1000);
  setInterval(() => { if (['idle', 'latest', 'error', 'available'].includes(state.status)) check(); }, CHECK_EVERY);
}

module.exports = { init, getState, check, download, cancel, install };
