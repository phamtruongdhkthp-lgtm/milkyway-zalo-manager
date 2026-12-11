-- Trợ lý AI: đếm lượt dùng theo tháng cho từng khách (không lưu nội dung tin nhắn)
CREATE TABLE IF NOT EXISTS ai_usage (
  user_id TEXT NOT NULL,
  month TEXT NOT NULL,                 -- 'YYYY-MM' theo giờ Việt Nam
  replies INTEGER NOT NULL DEFAULT 0,  -- số lần soạn câu trả lời
  images INTEGER NOT NULL DEFAULT 0,   -- số ảnh đã cho AI mô tả
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read INTEGER NOT NULL DEFAULT 0,
  cache_write INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, month)
);

-- Hạn mức riêng cho từng khách (để trống = theo gói)
ALTER TABLE users ADD COLUMN ai_quota INTEGER;
