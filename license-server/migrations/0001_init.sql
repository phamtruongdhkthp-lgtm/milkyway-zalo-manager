-- Khách dùng app (đăng nhập bằng Google)
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT,
  avatar TEXT,
  status TEXT NOT NULL DEFAULT 'pending',      -- pending | active | locked
  plan TEXT NOT NULL DEFAULT 'basic',
  max_devices INTEGER NOT NULL DEFAULT 1,
  max_zalo INTEGER NOT NULL DEFAULT 10,
  expires_at INTEGER,                           -- ms
  note TEXT,
  phone TEXT,
  created_at INTEGER NOT NULL,
  approved_at INTEGER,
  last_seen_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);

-- Máy tính đã đăng nhập
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  device_name TEXT,
  app_version TEXT,
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  UNIQUE(user_id, device_id)
);

-- Phiên đăng nhập của app (lưu mã băm, không lưu mã gốc)
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- Yêu cầu đăng nhập từ app (app hỏi máy chủ cho tới khi khách đăng nhập Google xong)
CREATE TABLE IF NOT EXISTS login_requests (
  id TEXT PRIMARY KEY,
  secret_hash TEXT NOT NULL,
  code TEXT NOT NULL,
  device_id TEXT NOT NULL,
  device_name TEXT,
  app_version TEXT,
  status TEXT NOT NULL DEFAULT 'pending',      -- pending | done | used
  user_id TEXT,
  token TEXT,
  created_at INTEGER NOT NULL
);

-- Nhật ký quản trị & đăng nhập
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  user_id TEXT,
  detail TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit(at);
