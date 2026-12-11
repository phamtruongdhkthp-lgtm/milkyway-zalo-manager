# GÓI QUY TRÌNH TỰ TRẢ LỜI KHÁCH + CHỐT PHÒNG — bản chuyển giao cho agent làm tool Facebook

Gói này mô tả **toàn bộ** quy trình AI tự trả lời khách và chốt phòng đến bước đặt cọc, đang chạy thật trên app
**Milkyway Zalo Manager 1.0.63** (Electron + Zalo cá nhân). Mục tiêu: agent làm tool **Facebook (Fanpage Messenger)**
dựng lại **đúng hành vi** này. Không cần chép mã Zalo; chỉ cần làm đúng luồng, quy tắc, ngưỡng thời gian, định dạng dữ liệu.

## Đọc theo thứ tự

| File | Nội dung | Ai dùng |
|---|---|---|
| `01_DAC_TA_QUY_TRINH.md` | Kiến trúc, luồng xử lý 1 tin nhắn, mọi quy tắc + con số, trạng thái đơn, 12 tính năng tự động, cài đặt mặc định, **bảng chuyển Zalo → Facebook** | Agent (bắt buộc đọc hết) |
| `02_PROMPT_AI.md` | Nguyên văn lời dặn AI (system prompt), khuôn JSON kết quả, cách ghép kho tài liệu / lịch / hội thoại, các "LƯU Ý HỆ THỐNG" app chèn thêm | Agent (chép gần như nguyên văn, đổi chữ "Zalo" → "Messenger") |
| `03_LICH_PHONG_VA_SHEET_CHUAN.md` | Định dạng lịch phòng đưa cho AI, sheet chuẩn Google, API Apps Script, giữ chỗ chống trùng | Agent |
| `04_KICH_BAN_KIEM_THU.md` | Các tình huống phải thử, kết quả đúng | Agent (dùng để tự kiểm tra trước khi giao) |
| `MAU_QUY_TRINH_CHOT_PHONG.txt` | Quy trình chốt phòng chủ shop soạn (dán vào ô cài đặt, AI làm theo) — đã che số tài khoản | Chủ shop + agent |
| `MilkywaySheetChuan.gs` | Mã Apps Script của sheet chuẩn lịch phòng (bản VERSION 2, dùng chung được cho cả tool Zalo và Facebook) | Agent |
| `HUONG_DAN_SHEET_CHUAN.txt` | Hướng dẫn người dùng tạo sheet chuẩn, triển khai web app | Chủ shop |

## Nguyên tắc quan trọng nhất (tóm tắt 1 phút)

1. AI nói chuyện **như chính chủ tài khoản**, chỉ trả lời công việc, chỉ dùng thông tin trong kho tài liệu + lịch phòng; không chắc → **chuyển người thật** (handoff) nhưng vẫn gửi 1 câu giữ chân.
2. **Gom tin 10 giây**, giả lập **đang soạn tin 5–20 giây**, tách tin dài (≤350 ký tự/tin, tối đa 4 tin).
3. Chủ tài khoản **tự nhắn khách** (kể cả từ điện thoại) → AI **nghỉ với khách đó 2 giờ**.
4. Chốt phòng: AI hỏi đủ thông tin → báo giá từng đêm → gửi số tài khoản (stage `cho_coc`) → khách gửi **ảnh bill** → tool chuyển bill cho **người xác nhận** → người xác nhận trả lời **"ok"** vào tin bill → tool tự gửi tin xác nhận cho khách + tô đỏ lịch. Trả lời **"hủy"** vào tin xác nhận → hủy đơn + gỡ tô.
5. **Chống trùng phòng**: khách đang chờ cọc/đã gửi bill = giữ chỗ; trước khi gửi số tài khoản phải đọc lại lịch mới nhất.
6. AI **không bao giờ** tự nói "đã nhận cọc / đã giữ phòng", không tự nhận là bot/AI, không lộ mã căn nội bộ.

## Khác biệt lớn khi sang Facebook (đọc kỹ mục 12 của file 01)

- Messenger có **cửa sổ 24 giờ**: ngoài 24h kể từ tin cuối của khách thì **không được gửi tin thường** → ảnh hưởng: trả lời bù 48 tiếng, nhắn lại khách im, nhắc khách trước ngày nhận phòng. Phải dùng **message tag** đúng chính sách Meta hoặc bỏ tính năng đó.
- "Người xác nhận" trên Facebook: nên báo qua kênh khác (Zalo / Telegram / email) hoặc qua Messenger nếu người đó đã nhắn Page trong 24h.
- "Chủ tự nhắn khách" = tin **echo** (`is_echo: true`) không do app của mình gửi (so `app_id`) → AI nghỉ 2 giờ.
- Thẻ phân loại Zalo ≈ nhãn khách (Page labels / Business Suite) — kiểm tra API hiện hành của Meta trước khi làm.

Chỗ nào chính sách / API của Meta đã đổi so với mô tả ở đây: **ưu tiên tài liệu Meta mới nhất**, giữ nguyên hành vi nghiệp vụ.
