# 🌌 MILKYWAY ZALO MANAGER - HƯỚNG DẪN SỬ DỤNG VÀ VẬN HÀNH

Hệ thống quản lý Zalo đa tài khoản, tự động hóa kết bạn bằng số điện thoại, gửi tin nhắn hàng loạt theo mẫu kịch bản Spintax, quét thành viên nhóm cộng đồng và quản lý quan hệ khách hàng (CRM).

---

## 🚀 1. Cách Khởi Chạy Nhanh (1-Click)

Bạn có 2 chế độ khởi chạy tiện lợi:

### Cách 1: Chạy dưới dạng Ứng Dụng Web Local Daemon (Khuyên dùng)
- Nhấp đúp vào tệp **`Chay-Tool-Zalo.bat`**.
- Hệ thống sẽ:
  1. Khởi động tiến trình máy chủ cục bộ trên cổng `3000` (`http://localhost:3000`).
  2. Tự động mở trình duyệt và đưa bạn vào giao diện Milkyway Glassmorphism.
  3. Kết nối với động cơ **Multi-Profile Chrome Daemon** để khởi chạy độc lập từng tài khoản Zalo.

### Cách 2: Chạy dưới dạng Cửa Sổ Desktop Riêng Biệt (Electron)
- Nhấp đúp vào tệp **`Chay-Desktop-Electron.bat`**.
- Hệ thống sẽ mở ra một cửa sổ ứng dụng Windows độc lập (không cần thông qua trình duyệt).

---

## 📦 2. Đóng Gói Bộ Cài Đặt Windows (.exe)

Nếu bạn muốn tạo file `.exe` để cài đặt sang máy tính khác hoặc chia sẻ:
1. Nhấp đúp vào tệp **`Dong-Goi-Exe.bat`**.
2. Chọn hình thức đóng gói:
   - **Phím 1**: Tạo bộ cài đặt chuẩn Windows `Milkyway-Zalo-Manager-Setup-1.0.0.exe` (NSIS).
   - **Phím 2**: Tạo bộ chạy ngay `Milkyway-Zalo-Portable.exe` (không cần cài đặt, copy USB chạy ngay).
   - **Phím 3**: Tạo cả hai bản.
3. Sau khi hoàn tất, tệp `.exe` sẽ nằm trong thư mục `release/`.

---

## 🌟 3. Các Phân Hệ Tính Năng Chính

| Phân hệ | Mô tả & Công nghệ |
| :--- | :--- |
| **Quản Lý Dàn Tài Khoản** | Quản lý đồng thời nhiều tài khoản Zalo. Mỗi tài khoản sở hữu 1 Profile Chrome riêng biệt (`--user-data-dir`), tách biệt Cookie/Session chống xung đột và hỗ trợ gán Proxy riêng biệt chống khóa tài khoản. |
| **Quản Trị Tin Nhắn Trực Tiếp** | Giao diện Chat trực tiếp trên tool, quản lý tin nhắn chưa đọc, giả lập nhận tin nhắn, âm thanh thông báo. |
| **Gửi Lời Mời Kết Bạn Tự Động** | Nhập danh sách SĐT từ tệp `.txt` hoặc CRM, tự động lọc số trùng, số không hợp lệ, cơ chế điều tiết giãn cách ngẫu nhiên 25-45s chống checkpoint. |
| **Chiến Dịch Nhắn Tin & Spintax** | Gửi tin nhắn chăm sóc khách hàng hàng loạt với công nghệ Spintax `{Chào bạn\|Xin chào\|Hello} {name}` giúp mỗi tin gửi đi có nội dung khác nhau, tránh bộ lọc spam Zalo. |
| **Quét & Khai Thác Nhóm Zalo** | Quét thành viên từ nhóm công khai và nhóm cộng đồng (kể cả nhóm ẩn danh sách thành viên qua bóc tách tin nhắn/cảm xúc), trích xuất SĐT đưa thẳng vào CRM. |
| **Quản Trị Khách Hàng (CRM)** | Phân loại tag khách hàng, trạng thái kết bạn, danh sách Opt-out (chặn gửi lại), ghi chú lịch sử trao đổi. |
| **Nhật Ký Hệ Thống (Audit Logs)** | Ghi lại toàn bộ thao tác kết nối, gửi tin, lỗi, cảnh báo an toàn tài khoản theo thời gian thực. |

---

## 🛠️ 4. Kiến Trúc Vận Hành Đa Hồ Sơ Chrome (Multi-Profile)

- **Đường dẫn hồ sơ**: Mặc định lưu trữ tại `C:\MilkywayZalo\Profiles\profile_<phone>` (hoặc `./profiles/`).
- **Giao thức điều khiển**: Cổng CDP `9222+` mở sẵn cho phép tích hợp tự động hóa.
- **Tính an toàn**: Dữ liệu Cookie/Token Zalo được lưu trực tiếp trên máy cục bộ của bạn, không gửi qua máy chủ trung gian nào.
