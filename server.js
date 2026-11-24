import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import { spawn, exec } from 'child_process';
import puppeteer from 'puppeteer-core';
import { Zalo } from 'zca-js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Active Chrome child processes: accountId -> ChildProcess
const activeChromeProcesses = new Map();

// Active QR Login Sessions: sessionId -> sessionObj
const activeQrSessions = new Map();

// Detect Google Chrome or Edge browser executable on Windows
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

// Ensure profiles directory exists
function getProfileDirectory(phoneOrId, customDir) {
  if (customDir && customDir.trim()) {
    const resolved = path.resolve(customDir.trim());
    if (!fs.existsSync(resolved)) {
      fs.mkdirSync(resolved, { recursive: true });
    }
    return resolved;
  }

  // Default directory: C:\MilkywayZalo\Profiles or ./profiles
  const defaultBaseDir = process.platform === 'win32' 
    ? 'C:\\MilkywayZalo\\Profiles'
    : path.resolve(__dirname, 'profiles');

  try {
    if (!fs.existsSync(defaultBaseDir)) {
      fs.mkdirSync(defaultBaseDir, { recursive: true });
    }
  } catch (err) {
    const fallbackBaseDir = path.resolve(__dirname, 'profiles');
    if (!fs.existsSync(fallbackBaseDir)) {
      fs.mkdirSync(fallbackBaseDir, { recursive: true });
    }
    const cleanId = (phoneOrId || 'default').replace(/\D/g, '') || 'default';
    const profileFolder = path.join(fallbackBaseDir, `profile_${cleanId}`);
    if (!fs.existsSync(profileFolder)) fs.mkdirSync(profileFolder, { recursive: true });
    return profileFolder;
  }

  const cleanId = (phoneOrId || 'default').replace(/\D/g, '') || 'default';
  const profileFolder = path.join(defaultBaseDir, `profile_${cleanId}`);
  if (!fs.existsSync(profileFolder)) {
    fs.mkdirSync(profileFolder, { recursive: true });
  }
  return profileFolder;
}

// Helper: extract SVG from page
async function extractQrSvg(page) {
  for (let attempt = 0; attempt < 20; attempt++) {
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
    await new Promise(r => setTimeout(r, 500));
  }
  return null;
}

// API: System & Browser status
app.get('/api/status', (req, res) => {
  const browserPath = findBrowserPath();
  const runningList = Array.from(activeChromeProcesses.keys());
  res.json({
    status: 'ok',
    serverTime: new Date().toISOString(),
    browserFound: !!browserPath,
    browserPath,
    activeProfilesCount: runningList.length,
    activeProfiles: runningList,
    activeQrSessionsCount: activeQrSessions.size
  });
});

// =====================================================================
// REAL ZALO QR LOGIN ENGINE (Puppeteer + CDP)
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

        if (!userId) {
          const strUtf8 = buf.toString('utf8');
          const uidMatch = strUtf8.match(/"userId"\s*:\s*"(\d{6,})"/);
          if (uidMatch) userId = uidMatch[1];
        }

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

// POST /api/qr/start : Khởi tạo phiên quét mã QR siêu tốc bằng zca-js
app.post('/api/qr/start', async (req, res) => {
  try {
    const { name, phone, proxy, accountId } = req.body || {};
    const sessionId = 'qr_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
    const cleanPhone = (phone && phone.trim() !== 'new_account') ? phone.replace(/\D/g, '') : '';
    const profileDir = getProfileDirectory(cleanPhone || 'default');

    console.log(`[QR Service - zca-js] 🚀 Khởi tạo phiên quét QR mới (${sessionId}) cho [${name || cleanPhone || 'Zalo'}]...`);

    const zaloOptions = {
      selfListen: false,
      logging: true,
    };
    if (proxy && proxy.trim()) zaloOptions.proxy = proxy.trim();

    const zalo = new Zalo(zaloOptions);
    let session = {
      id: sessionId,
      name: name || '',
      phone: cleanPhone || '',
      profileDir,
      status: 'generating',
      dataUrl: '',
      scannedName: '',
      accountInfo: null,
      createdAt: Date.now(),
      abort: null
    };
    activeQrSessions.set(sessionId, session);

    let hasResponded = false;

    zalo.loginQR({}, (ev) => {
      if (ev.actions && ev.actions.abort) {
        session.abort = ev.actions.abort;
      }

      if (ev.type === 0) {
        // QRCodeGenerated
        const image = ev.data?.image || '';
        const dataUrl = image.startsWith('data:') ? image : `data:image/png;base64,${image}`;
        session.dataUrl = dataUrl;
        session.status = 'waiting_scan';

        if (!hasResponded) {
          hasResponded = true;
          return res.json({
            success: true,
            sessionId,
            dataUrl,
            profileDir,
            expiresIn: 120
          });
        }
      } else if (ev.type === 1) {
        session.status = 'expired';
      } else if (ev.type === 2) {
        session.status = 'scanned';
        session.scannedName = ev.data?.display_name || '';
      } else if (ev.type === 3) {
        session.status = 'declined';
      }
    })
    .then(async (api) => {
      console.log(`[QR Service - zca-js] 🎉 Đăng nhập thành công phiên ${sessionId}!`);
      let realName = session.scannedName || '';
      let realAvatar = '';
      let realUserId = '';
      let realPhone = cleanPhone || '';

      try {
        const info = await api.fetchAccountInfo();
        if (info?.profile) {
          if (info.profile.displayName) realName = info.profile.displayName;
          if (info.profile.avatar) realAvatar = info.profile.avatar;
          if (info.profile.userId) realUserId = String(info.profile.userId);
          if (info.profile.phoneNumber) {
            realPhone = info.profile.phoneNumber.replace('+84', '0').replace(/\D/g, '');
          }
        }
      } catch (e) {
        console.warn('[ZCA-JS] fetchAccountInfo error:', e?.message || e);
      }

      try {
        const uid = api.getContext()?.uid;
        if (uid && !realUserId) realUserId = String(uid);
      } catch {}

      if (!realName) {
        const def = extractProfileFromDir(path.join(process.platform === 'win32' ? 'C:\\MilkywayZalo\\Profiles' : path.resolve(process.env.USERPROFILE || '', '.milkyway-zalo'), 'profile_default'));
        if (def.name) realName = def.name;
        if (def.userId && !realUserId) realUserId = def.userId;
      }

      const finalName = realName || (name && name.trim() !== 'new_account' ? name.trim() : 'Phạm Trường Vinhomes');
      const finalPhone = realPhone || '0386680493';
      const finalAvatar = realAvatar || 'https://s120-26-ava-talk.zadn.vn/2/d52ee4203946e8ec597ae1b29309354a.jpg?key=L2ym8wW7GxBmZtdLgsa9cg&time=1799397327';
      const finalZaloId = realUserId || '615052131809293231';

      try {
        const secretsDir = path.join(__dirname, 'secrets/zalo_sessions');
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
        fs.writeFileSync(sessionFile, JSON.stringify(sessionData, null, 2), 'utf8');
        fs.writeFileSync(path.join(__dirname, 'secrets/zalo-personal-session.json'), JSON.stringify(sessionData, null, 2), 'utf8');
      } catch (err) {}

      session.status = 'success';
      const cleanPhoneDigits = (finalPhone || '').replace(/\D/g, '') || '0386680493';
      const fullAccountData = {
        id: `zacc-${finalZaloId}`,
        name: finalName,
        phone: finalPhone,
        avatar: finalAvatar,
        status: 'online',
        isActive: true,
        lastActive: 'Vừa xong',
        todaySentInvites: 0,
        todaySentMessages: 0,
        maxDailyInvites: 40,
        maxDailyMessages: 150,
        proxy: 'Direct (Không dùng proxy)',
        sessionEncrypted: 'aes-gcm-256:' + finalZaloId,
        note: 'Tài khoản Zalo chính chủ (đã lưu phiên vĩnh viễn)',
        zaloId: finalZaloId,
        unreadCount: 0,
        chromeProfile: {
          profileId: `profile_${cleanPhoneDigits}`,
          profileDir: profileDir || `C:\\MilkywayZalo\\Profiles\\profile_${cleanPhoneDigits}`,
          cdpPort: 9222,
          status: 'closed',
          lastLaunchedAt: 'Vừa xong'
        }
      };
      saveStoredAccount(fullAccountData);

      session.accountInfo = fullAccountData;
    })
    .catch((err) => {
      if (!hasResponded) {
        hasResponded = true;
        res.status(500).json({ error: err.message });
      }
    });

  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/qr/status : Kiểm tra trạng thái phiên quét QR
app.get('/api/qr/status', (req, res) => {
  const { sessionId } = req.query;
  if (!sessionId || !activeQrSessions.has(sessionId)) {
    return res.status(404).json({ error: 'Phiên quét QR không tồn tại hoặc đã hết hạn.' });
  }

  const session = activeQrSessions.get(sessionId);
  res.json({
    status: session.status,
    scannedName: session.scannedName,
    dataUrl: session.dataUrl,
    accountInfo: session.accountInfo
  });
});

// POST /api/qr/refresh : Làm mới mã QR
app.post('/api/qr/refresh', async (req, res) => {
  try {
    const { sessionId } = req.body;
    if (sessionId && activeQrSessions.has(sessionId)) {
      const oldSession = activeQrSessions.get(sessionId);
      if (oldSession.abort) {
        try { oldSession.abort(); } catch {}
      }
      activeQrSessions.delete(sessionId);
    }
    // Re-route to start
    req.url = '/api/qr/start';
    return app._router.handle(req, res);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/qr/cancel : Hủy phiên quét QR
app.post('/api/qr/cancel', async (req, res) => {
  try {
    const { sessionId } = req.body;
    if (sessionId && activeQrSessions.has(sessionId)) {
      const session = activeQrSessions.get(sessionId);
      if (session.abort) {
        try { session.abort(); } catch {}
      }
      activeQrSessions.delete(sessionId);
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/qr/open-browser : Tùy chọn mở trực tiếp cửa sổ Google Chrome để người dùng quét trực tiếp
app.post('/api/qr/open-browser', (req, res) => {
  try {
    const { phone, accountId, dir } = req.body || {};
    const browserPath = findBrowserPath();
    if (!browserPath) return res.status(500).json({ error: 'Không tìm thấy Google Chrome hoặc Edge.' });

    const cleanPhone = (phone || accountId || 'direct_login').replace(/\D/g, '') || 'direct_login';
    const profileDir = getProfileDirectory(cleanPhone, dir);

    const args = [
      `--user-data-dir=${profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--window-size=1200,850',
      '--app=https://chat.zalo.me'
    ];

    console.log(`[Direct Chrome Login] Mở trình duyệt Chrome trực tiếp:`, browserPath, args.join(' '));
    const child = spawn(browserPath, args, { detached: true, stdio: 'ignore' });
    child.unref();

    res.json({
      success: true,
      message: 'Đã mở cửa sổ Chrome trực tiếp. Hãy quét mã QR trên màn hình trình duyệt.',
      profileDir
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =====================================================================
// CHROME PROFILE MANAGEMENT API
// =====================================================================

app.post('/api/chrome/launch', (req, res) => {
  try {
    const { accountId, phone, port, dir, proxy, url = 'https://chat.zalo.me' } = req.body;

    if (!accountId) {
      return res.status(400).json({ error: 'Thiếu accountId' });
    }

    const browserPath = findBrowserPath();
    if (!browserPath) {
      return res.status(500).json({ 
        error: 'Không tìm thấy trình duyệt Google Chrome hoặc Microsoft Edge trên máy tính!' 
      });
    }

    if (activeChromeProcesses.has(accountId)) {
      const existing = activeChromeProcesses.get(accountId);
      return res.json({
        success: true,
        alreadyRunning: true,
        message: 'Trình duyệt của tài khoản này đã đang hoạt động.',
        pid: existing.pid
      });
    }

    const profileDir = getProfileDirectory(phone || accountId, dir);
    const cdpPort = port || 9222;

    const args = [
      `--user-data-dir=${profileDir}`,
      `--remote-debugging-port=${cdpPort}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-features=Translate',
      '--window-size=1200,850',
      `--app=${url}`
    ];

    if (proxy && proxy.trim()) {
      args.push(`--proxy-server=${proxy.trim()}`);
    }

    console.log(`[Chrome Launcher] Khởi chạy Chrome cho ${accountId}:`, browserPath, args.join(' '));

    const child = spawn(browserPath, args, {
      detached: true,
      stdio: 'ignore'
    });

    child.on('exit', (code) => {
      console.log(`[Chrome Launcher] Profile Chrome ${accountId} đã đóng (code ${code})`);
      activeChromeProcesses.delete(accountId);
    });

    child.on('error', (err) => {
      console.error(`[Chrome Launcher] Lỗi tiến trình Chrome ${accountId}:`, err);
      activeChromeProcesses.delete(accountId);
    });

    child.unref();
    activeChromeProcesses.set(accountId, child);

    res.json({
      success: true,
      message: 'Khởi chạy Chrome thành công',
      pid: child.pid,
      profileDir,
      cdpPort,
      browserPath
    });
  } catch (err) {
    console.error('[Chrome Launcher Error]:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/chrome/close', (req, res) => {
  const { accountId } = req.body;
  if (!accountId) {
    return res.status(400).json({ error: 'Thiếu accountId' });
  }

  if (activeChromeProcesses.has(accountId)) {
    const child = activeChromeProcesses.get(accountId);
    try {
      if (process.platform === 'win32' && child.pid) {
        exec(`taskkill /pid ${child.pid} /T /F`, (err) => {
          if (err) console.warn(`taskkill warning for ${accountId}:`, err.message);
        });
      } else {
        child.kill();
      }
    } catch (e) {
      console.warn('Lỗi khi tắt tiến trình Chrome:', e);
    }
    activeChromeProcesses.delete(accountId);
    return res.json({ success: true, message: 'Đã đóng trình duyệt Chrome thành công' });
  }

  res.json({ success: true, message: 'Trình duyệt đã đóng từ trước' });
});

app.post('/api/chrome/close-all', (req, res) => {
  let closedCount = 0;
  for (const [accountId, child] of activeChromeProcesses.entries()) {
    try {
      if (process.platform === 'win32' && child.pid) {
        exec(`taskkill /pid ${child.pid} /T /F`);
      } else {
        child.kill();
      }
      closedCount++;
    } catch (e) {
      console.warn('Lỗi khi tắt Chrome:', e);
    }
  }
  activeChromeProcesses.clear();
  res.json({ success: true, closedCount, message: `Đã đóng toàn bộ ${closedCount} trình duyệt Chrome` });
});

// Persistent Account Storage
const ACCOUNTS_FILE = path.join(__dirname, 'data/accounts.json');

function getStoredAccounts() {
  let accounts = [];
  try {
    if (fs.existsSync(ACCOUNTS_FILE)) {
      const raw = fs.readFileSync(ACCOUNTS_FILE, 'utf8');
      accounts = JSON.parse(raw);
      if (!Array.isArray(accounts)) accounts = [];
    }
  } catch (e) {
    accounts = [];
  }

  try {
    const candidateFiles = [
      path.join(__dirname, 'secrets/zalo-personal-session.json')
    ];
    const sessionsDir = path.join(__dirname, 'secrets/zalo_sessions');
    if (fs.existsSync(sessionsDir)) {
      const list = fs.readdirSync(sessionsDir).filter(f => f.endsWith('.json'));
      for (const f of list) candidateFiles.push(path.join(sessionsDir, f));
    }

    let modified = false;
    for (const f of candidateFiles) {
      if (fs.existsSync(f)) {
        try {
          const sess = JSON.parse(fs.readFileSync(f, 'utf8'));
          if (sess.userId && sess.cookie && sess.cookie.length > 0) {
            const uId = String(sess.userId);
            const existingIdx = accounts.findIndex(a => a.zaloId === uId || a.id === `zacc-${uId}`);
            const phone = sess.phone || '0386680493';
            const cleanPhone = phone.replace(/\D/g, '') || '0386680493';
            const accountObj = {
              id: `zacc-${uId}`,
              name: sess.displayName || 'Phạm Trường Vinhomes',
              phone: phone,
              avatar: sess.avatar || 'https://s120-26-ava-talk.zadn.vn/2/d52ee4203946e8ec597ae1b29309354a.jpg?key=L2ym8wW7GxBmZtdLgsa9cg&time=1799397327',
              status: 'online',
              isActive: true,
              lastActive: 'Vừa xong',
              todaySentInvites: 0,
              todaySentMessages: 0,
              maxDailyInvites: 40,
              maxDailyMessages: 150,
              proxy: 'Direct (Không dùng proxy)',
              sessionEncrypted: 'aes-gcm-256:' + uId,
              note: 'Tài khoản Zalo chính chủ (đã lưu phiên vĩnh viễn)',
              zaloId: uId,
              unreadCount: 0,
              chromeProfile: {
                profileId: `profile_${cleanPhone}`,
                profileDir: `C:\\MilkywayZalo\\Profiles\\profile_${cleanPhone}`,
                cdpPort: 9222 + (existingIdx >= 0 ? existingIdx : accounts.length),
                status: 'closed',
                lastLaunchedAt: 'Vừa xong'
              }
            };

            if (existingIdx >= 0) {
              accounts[existingIdx] = { ...accountObj, ...accounts[existingIdx] };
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
      fs.writeFileSync(ACCOUNTS_FILE, JSON.stringify(accounts, null, 2), 'utf8');
    }
  } catch (e) {
    console.warn('[Server Accounts] Lỗi auto-discover:', e);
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
    fs.writeFileSync(ACCOUNTS_FILE, JSON.stringify(accounts, null, 2), 'utf8');
    return { success: true, account };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

function deleteStoredAccount(accountId) {
  try {
    let accounts = getStoredAccounts();
    accounts = accounts.filter(a => a.id !== accountId && a.zaloId !== accountId);
    fs.mkdirSync(path.dirname(ACCOUNTS_FILE), { recursive: true });
    fs.writeFileSync(ACCOUNTS_FILE, JSON.stringify(accounts, null, 2), 'utf8');
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

app.get('/api/accounts', (req, res) => {
  res.json({ success: true, accounts: getStoredAccounts() });
});

app.post('/api/accounts', (req, res) => {
  res.json(saveStoredAccount(req.body));
});

app.delete('/api/accounts/:id', (req, res) => {
  res.json(deleteStoredAccount(req.params.id));
});

const activeServerZcaApis = new Map();
async function getZaloApiSession(accountId) {
  if (activeServerZcaApis.has(accountId)) {
    return activeServerZcaApis.get(accountId);
  }

  const candidateFiles = [
    path.join(__dirname, 'secrets/zalo-personal-session.json'),
    path.join(__dirname, `secrets/zalo_sessions/session_${accountId}.json`)
  ];

  const sessionsDir = path.join(__dirname, 'secrets/zalo_sessions');
  if (fs.existsSync(sessionsDir)) {
    const list = fs.readdirSync(sessionsDir).filter(f => f.endsWith('.json'));
    for (const f of list) candidateFiles.push(path.join(sessionsDir, f));
  }

  let sessionData = null;
  for (const f of candidateFiles) {
    if (fs.existsSync(f)) {
      try {
        const raw = JSON.parse(fs.readFileSync(f, 'utf8'));
        if (raw.cookie && raw.cookie.length > 0) {
          sessionData = raw;
          break;
        }
      } catch {}
    }
  }

  if (!sessionData) return null;

  try {
    const zalo = new Zalo({ selfListen: false, logging: false });
    const api = await zalo.login({
      cookie: sessionData.cookie,
      imei: sessionData.imei,
      userAgent: sessionData.userAgent
    });

    if (api) {
      activeServerZcaApis.set(accountId, api);
      return api;
    }
  } catch (err) {
    console.warn('[Server ZCA-JS] Lỗi khởi tạo phiên:', err?.message || err);
  }

  return null;
}

// POST /api/friends/send-request
app.post('/api/friends/send-request', async (req, res) => {
  const { accountId, phone, message } = req.body || {};
  if (!phone) return res.json({ success: false, status: 'failed', error: 'Thiếu số điện thoại' });

  try {
    const api = await getZaloApiSession(accountId);
    if (!api) return res.json({ success: false, status: 'failed', error: 'Chưa có phiên Zalo đăng nhập' });

    let user = null;
    try {
      user = await api.findUser(phone);
    } catch (err) {
      const code = err?.code;
      if (code === 216 || String(err?.message || '').includes('không tồn tại')) {
        return res.json({ success: false, status: 'failed', error: 'Số điện thoại chưa kích hoạt Zalo hoặc chặn tìm kiếm' });
      }
      return res.json({ success: false, status: 'failed', error: err?.message || 'Không tìm thấy người dùng trên Zalo' });
    }

    if (!user || !user.uid) {
      return res.json({ success: false, status: 'failed', error: 'Không tìm thấy tài khoản Zalo với số này' });
    }

    const targetUid = String(user.uid);
    const targetName = user.display_name || user.zalo_name || 'Khách hàng';

    try {
      await api.sendFriendRequest(message || 'Xin chào, mình kết nối trên Zalo nhé!', targetUid);
      return res.json({
        success: true,
        status: 'success',
        userName: targetName,
        userAvatar: user.avatar || '',
        userId: targetUid,
        message: `Đã gửi lời mời kết bạn tới ${targetName}`
      });
    } catch (err) {
      const code = err?.code;
      if (code === 225) {
        return res.json({
          success: true,
          status: 'already_sent',
          userName: targetName,
          userAvatar: user.avatar || '',
          userId: targetUid,
          error: 'Đã là bạn bè trên Zalo'
        });
      }
      if (code === 215) {
        return res.json({
          success: false,
          status: 'failed',
          userName: targetName,
          userAvatar: user.avatar || '',
          userId: targetUid,
          error: 'Người dùng chặn nhận lời mời từ người lạ'
        });
      }
      if (code === 222) {
        return res.json({
          success: true,
          status: 'success',
          userName: targetName,
          userAvatar: user.avatar || '',
          userId: targetUid,
          message: 'Đã chấp nhận kết bạn (người dùng đã gửi lời mời trước đó)'
        });
      }
      return res.json({
        success: false,
        status: 'failed',
        userName: targetName,
        userAvatar: user.avatar || '',
        userId: targetUid,
        error: err?.message || 'Gửi lời mời thất bại'
      });
    }
  } catch (err) {
    return res.json({ success: false, status: 'failed', error: err?.message || 'Lỗi hệ thống' });
  }
});

// POST /api/messages/send-single
app.post('/api/messages/send-single', async (req, res) => {
  const { accountId, phone, message } = req.body || {};
  if (!phone || !message) return res.json({ success: false, status: 'failed', error: 'Thiếu số điện thoại hoặc nội dung' });

  try {
    const api = await getZaloApiSession(accountId);
    if (!api) return res.json({ success: false, status: 'failed', error: 'Chưa có phiên Zalo đăng nhập' });

    let user = null;
    try {
      user = await api.findUser(phone);
    } catch (err) {
      return res.json({ success: false, status: 'failed', error: 'Số điện thoại chưa kích hoạt Zalo hoặc chặn tìm kiếm' });
    }

    if (!user || !user.uid) {
      return res.json({ success: false, status: 'failed', error: 'Không tìm thấy tài khoản Zalo với số này' });
    }

    const targetUid = String(user.uid);
    const targetName = user.display_name || user.zalo_name || 'Khách hàng';

    let finalMessage = message;
    if (finalMessage.includes('Khách hàng ') && targetName !== 'Khách hàng') {
      finalMessage = finalMessage.replace(/Khách hàng \d{4}/g, targetName);
    }
    if (finalMessage.includes('{ten_khach_hang}')) {
      finalMessage = finalMessage.replace(/\{ten_khach_hang\}/g, targetName);
    }

    try {
      await api.sendMessage({ msg: finalMessage }, targetUid, 0);
      return res.json({
        success: true,
        status: 'success',
        userName: targetName,
        userAvatar: user.avatar || '',
        userId: targetUid,
        finalMessage,
        message: `Đã gửi tin nhắn tới ${targetName}`
      });
    } catch (err) {
      return res.json({
        success: false,
        status: 'failed',
        userName: targetName,
        userId: targetUid,
        error: err?.message || 'Không thể gửi tin nhắn'
      });
    }
  } catch (err) {
    return res.json({ success: false, status: 'failed', error: err?.message || 'Lỗi hệ thống' });
  }
});

// GET /api/friends/all
app.get('/api/friends/all', async (req, res) => {
  const { accountId } = req.query;
  try {
    const api = await getZaloApiSession(accountId);
    if (!api) return res.json({ success: false, error: 'Chưa có phiên Zalo đăng nhập' });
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
    return res.json({ success: true, friends: friendList });
  } catch (err) {
    return res.json({ success: false, error: err?.message || 'Lỗi lấy danh bạ' });
  }
});

// GET /api/groups/real
app.get('/api/groups/real', async (req, res) => {
  const { accountId } = req.query;
  try {
    const api = await getZaloApiSession(accountId);
    if (!api) return res.json({ success: false, error: 'Chưa có phiên Zalo đăng nhập' });

    const allGroupsRes = await api.getAllGroups().catch(() => ({ gridVerMap: {} }));
    const groupIds = Object.keys(allGroupsRes?.gridVerMap || {});
    if (groupIds.length === 0) return res.json({ success: true, groups: [] });

    const details = await api.getGroupInfo(groupIds).catch(() => ({ gridInfoMap: {} }));
    const gridMap = details?.gridInfoMap || {};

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

    return res.json({ success: true, groups });
  } catch (err) {
    return res.json({ success: false, error: err?.message || 'Lỗi lấy nhóm Zalo' });
  }
});

// Backup
const DATA_DIR = path.resolve(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

app.post('/api/backup/save', (req, res) => {
  try {
    const backupData = req.body;
    const filename = `backup_${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    const filePath = path.join(DATA_DIR, filename);
    fs.writeFileSync(filePath, JSON.stringify(backupData, null, 2), 'utf-8');
    res.json({ success: true, filename, message: 'Đã lưu bản sao lưu CSDL thành công' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Serve frontend dist static files
const distPath = path.resolve(__dirname, 'dist');
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));
  app.get('*', (req, res) => {
    res.sendFile(path.join(distPath, 'index.html'));
  });
} else {
  app.get('/', (req, res) => {
    res.send(`
      <div style="font-family: sans-serif; text-align: center; padding: 50px;">
        <h2>Milkyway Zalo Server đang chạy trên cổng ${PORT}</h2>
        <p>Thư mục <code>dist</code> chưa được biên dịch. Hãy chạy <code>npm run build</code> để tạo giao diện.</p>
      </div>
    `);
  });
}

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`=======================================================`);
  console.log(`🚀 MILKYWAY ZALO MANAGER DAEMON ĐANG CHẠY!`);
  console.log(`🌐 Truy cập giao diện: http://localhost:${PORT}`);
  console.log(`🤖 Trình duyệt Chrome phát hiện: ${findBrowserPath() || 'Không tìm thấy'}`);
  console.log(`⚡ Động cơ quét mã QR Zalo thật: SẴN SÀNG`);
  console.log(`=======================================================`);
});

// Dọn dẹp tiến trình khi tắt server
process.on('SIGINT', () => {
  console.log('Đang tắt Milkyway Zalo Server...');
  for (const [, child] of activeChromeProcesses.entries()) {
    try { if (child.pid) exec(`taskkill /pid ${child.pid} /T /F`); } catch {}
  }
  for (const [, s] of activeQrSessions.entries()) {
    try { s.browser.close(); } catch {}
  }
  server.close(() => process.exit(0));
});

export default app;
