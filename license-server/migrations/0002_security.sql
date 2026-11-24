-- Cài đặt chung (bản app tối thiểu, xác minh 2 bước của quản trị viên...)
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at INTEGER
);

-- Theo dõi địa chỉ mạng của từng phiên đăng nhập (phát hiện chia sẻ tài khoản)
ALTER TABLE sessions ADD COLUMN ip_log TEXT;
