# Máy chủ bản quyền Milkyway Zalo Manager

- Trang quản trị: https://zalo.phamtruong.pro.vn (đăng nhập Google, chỉ email trong `ADMIN_EMAILS`)
- Chạy trên Cloudflare Worker `milkyway-zalo` + cơ sở dữ liệu D1 `milkyway-license` (tài khoản Cloudflare phamtruongdhkthp@gmail.com)
- Google OAuth: dự án Google Cloud `milkyway-zalo-manager`, client "Milkyway Zalo Web"

## Lệnh
- Chạy thử trên máy: `npm run dev` → http://localhost:8799 (dùng `.dev.vars`, đăng nhập thử không cần Google)
- Đưa lên mạng: `npx wrangler deploy`
- Thêm bảng/cột mới: tạo file trong `migrations/` rồi `npx wrangler d1 migrations apply milkyway-license --remote`

## Bí mật (Cloudflare secrets, không nằm trong mã)
`LICENSE_PRIVATE_JWK`, `SESSION_SECRET`, `ADMIN_EMAILS`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.
Bản sao lưu nằm trong thư mục `.secrets/` — **giữ kín, không gửi cho ai**. Mất `license-private.jwk.json` thì phải tạo khoá mới và build lại app với khoá công khai mới (`license-public-key.pem` → `electron/license.cjs`).

## Gói (sửa trong `src/lib.js` → `PLANS`)
- Cơ bản: 1 máy, 10 Zalo · Chuyên nghiệp: 2 máy, 30 Zalo · Đại lý: 5 máy, 100 Zalo
- Hết hạn: khoá gửi/kết bạn/quét nhóm, 3 ngày báo lưu dữ liệu, sau đó khoá hoàn toàn.
