# Prompt: Viết lại Milkyway Zalo Manager bằng Rust

> Copy toàn bộ phần dưới đường kẻ và gửi cho agent. Nhớ cấp cho agent quyền đọc repo GitHub (private), hoặc gửi kèm thư mục mã nguồn.

---

Bạn là kỹ sư phần mềm cấp cao. Nhiệm vụ: **viết lại từ đầu** ứng dụng desktop "Milkyway Zalo Manager" bằng **Rust**, giữ nguyên toàn bộ tính năng và dữ liệu của bản hiện tại, rồi chạy song song được với bản cũ để so sánh.

## 1. Mã nguồn bản hiện tại (đọc kỹ trước khi làm)

- Repo: https://github.com/phamtruongdhkthp-lgtm/milkyway-zalo-manager (private, nhánh `main`).
- Công nghệ hiện tại: Electron 45 + React 19 + TypeScript + Tailwind 4 + Vite; thư viện Zalo không chính thức `zca-js` 2.x; đọc Excel bằng `read-excel-file`, Word bằng `mammoth`.
- Máy chủ bản quyền + AI: `license-server/` (Cloudflare Worker + D1, tên miền riêng). **Không viết lại máy chủ** — app Rust gọi đúng các API hiện có.
- Các file chính cần đọc để hiểu nghiệp vụ:
  - `electron/main.cjs` (~4.700 dòng): quản lý tài khoản, phiên đăng nhập QR, listener zca-js, gửi tin / kết bạn / nhắn nhóm, sổ "đã gửi" (sent ledger), quản lý webview Zalo Web theo từng tài khoản.
  - `electron/autoreply.cjs`: AI tự trả lời khách 1-1, hàng đợi trả lời bù, chuyển cho người (handoff).
  - `electron/booking.cjs`, `electron/sheetsync.cjs`: lịch phòng / giá phòng từ Google Sheet, tạo ngữ cảnh cho AI.
  - `electron/media.cjs`: ảnh/video từ Google Drive, chỉ tải khi cần gửi rồi xoá.
  - `electron/relay.cjs`: chuyển tin giữa các nhóm. `electron/keepalive.cjs`: giữ phiên sống. `electron/zlabels.cjs`: nhãn Zalo.
  - `electron/license.cjs`, `electron/updater.cjs`, `electron/vault.cjs` (mã hoá dữ liệu lưu trên máy).
  - `src/components/modules/*View.tsx`: từng màn hình (Chiến dịch nhắn tin, Kết bạn, Nhắn nhóm, CRM khách, Trợ lý AI, Đồng bộ Sheet, Nhật ký…).
  - `src/utils/chatHost.ts` + `src/components/ChatHost.tsx`: khung chat Zalo Web nhúng.
  - `license-server/src/api.js`, `ai.js`: hợp đồng API (đăng nhập Google, gói/hạn dùng, `/api/ai/reply`…).
- Lưu ý: bản trên GitHub có thể cũ hơn bản trên máy. Nếu được đưa thêm thư mục mã nguồn mới hơn, lấy thư mục đó làm chuẩn.

## 2. Kiến trúc mong muốn

- **Tauri 2** (lõi Rust) để ra một file `.exe` portable cho Windows 10/11, tên cố định `Milkyway Zalo Manager.exe`.
- Giao diện: được phép **giữ lại React/TypeScript hiện có** (chuyển `window.electronAPI.*` thành `invoke()` của Tauri). Đừng viết lại giao diện nếu không cần; trọng tâm là chuyển toàn bộ logic trong `electron/*.cjs` sang Rust.
- Rust: `tokio`, `reqwest`, `serde`, `tokio-tungstenite` (WebSocket), `rusqlite` hoặc file JSON mã hoá, `tracing` để ghi log.
- Chia crate/module rõ ràng: `zalo_client` (giao thức Zalo), `campaign` (gửi tin/kết bạn/nhóm), `autoreply`, `booking`, `media`, `relay`, `license`, `storage`, `updater`.

## 3. Rủi ro lớn nhất — phải xử lý trước tiên

1. **Giao thức Zalo**: không có thư viện Rust tương đương `zca-js`. Giai đoạn 1 được phép chạy `zca-js` trong một **tiến trình Node phụ (sidecar)** giao tiếp qua stdin/stdout JSON-RPC. Sau đó mới port dần sang Rust thuần (đăng nhập QR, mã hoá tham số, listener WebSocket, `sendMessage`, `sendFriendRequest`, `findUser`, gửi ảnh/file, lấy tin cũ). Phải có bộ test so khớp dữ liệu gửi đi giữa bản Node và bản Rust trước khi bỏ sidecar.
2. **Khung chat Zalo Web nhúng**: mỗi tài khoản một phiên riêng (bản cũ dùng partition `persist:zalo_uid_<uid>`). Với WebView2 phải tách thư mục dữ liệu / profile cho từng tài khoản, và tiêm được script danh tính (xem `electron/zalo-identity-preload.cjs`).
3. **Zalo chỉ cho 1 kết nối web mỗi tài khoản**: khi khung chat Zalo Web của một tài khoản đang mở thì tạm dừng listener; khung đó 3 phút không thao tác thì tự đóng; đóng xong thì bật lại listener, rà tin chat 1-1 bị lỡ và cho AI trả lời bù ngay.

## 4. Hành vi bắt buộc giữ nguyên (đã từng sửa lỗi, không được làm mất)

- **Dữ liệu cũ**: đọc được thư mục dữ liệu hiện tại (`%APPDATA%\milkyway-zalo-manager\`: `data/accounts.json`, phiên đăng nhập, sổ đã gửi mã hoá bằng vault, cấu hình AI, nhật ký). Viết công cụ chuyển đổi dữ liệu; tuyệt đối không ghi đè dữ liệu gốc.
- **Chiến dịch**: giãn cách mỗi người tối đa 5 phút, giới hạn tin/ngày/tài khoản, xoay vòng nhiều tài khoản, tạm dừng / tiếp tục.
- **Lỗi tài khoản gửi** (vd "Bạn đang bị cấm nhắn tin cho người lạ", bị hạn chế / khoá tính năng): không ghi là lỗi của khách; ngừng dùng tài khoản đó, chuyển sang tài khoản khác; hết tài khoản thì tạm dừng, có thông báo Windows và ghi nhật ký.
- **Bị Zalo giới hạn tìm số**: chờ đến giờ rồi tự chạy tiếp.
- **File đính kèm**: lưu bản sao trong `data/attachments`. Thiếu file thì tạm dừng và báo, không gửi thiếu.
- **Sổ đã gửi / sổ lỗi**: không gửi trùng; nhớ lỗi cố định tối đa 30 ngày, không nhớ lỗi tạm thời (mạng, phiên, giới hạn).
- **Link trong khung chat** mở bằng Chrome ngoài.
- **AI tự trả lời**: gọi `/api/ai/reply` của máy chủ. Trả lời bù khách nhắn lúc app tắt, theo thứ tự ai nhắn trước trả lời trước, cách nhau ~35–50 giây. Tin quá cũ thì đưa vào "Cần anh/chị xử lý". Gemini quá tải (503) thì thử lại theo `retryAfter`.
- **Lịch phòng**: có cột "Tòa nhà"; ghi chú cho AI hiểu tên viết tắt (vd "À La Carte" → alc, alacarte), không gọi tòa nhà đã xây xong là "dự án".
- **Ảnh/video Drive**: chỉ đọc danh sách, tải đúng file cần gửi, gửi xong xoá.
- **Bản quyền**: đăng nhập Google qua máy chủ; kiểm tra gói và hạn dùng như `electron/license.cjs`.
- Giao diện, nhật ký, thông báo đều bằng **tiếng Việt**.

## 5. Cách làm và bàn giao

1. Đọc mã nguồn, viết tài liệu `docs/ARCHITECTURE.md`: liệt kê mọi IPC handler trong `main.cjs` và `preload.cjs`, mọi file dữ liệu, mọi API máy chủ đang dùng. Gửi tôi duyệt trước khi code.
2. Làm theo từng giai đoạn, mỗi giai đoạn chạy được:
   - (a) khung Tauri + giao diện cũ + lưu trữ;
   - (b) sidecar zca-js + đăng nhập QR + listener;
   - (c) chiến dịch nhắn tin / kết bạn / nhóm;
   - (d) AI tự trả lời + lịch phòng + media;
   - (e) khung chat Zalo Web nhúng;
   - (f) port giao thức Zalo sang Rust thuần.
3. Mỗi module có unit test. Logic nhận diện lỗi, xoay tài khoản và hàng đợi trả lời bù phải có test bằng dữ liệu giả, không gửi tin thật.
4. **Khi thử nghiệm không nhắn tin cho người thật**, chỉ dùng tài khoản test do tôi cung cấp.
5. **Không đưa vào mã nguồn hay log**: cookie, khoá API, token, file trong `license-server/.secrets/`.
6. Khi bàn giao, báo rõ cái gì đã làm, cái gì đã kiểm tra trên app thật, cái gì chưa.
