# 01 — ĐẶC TẢ QUY TRÌNH TỰ TRẢ LỜI + CHỐT PHÒNG

Mọi con số dưới đây là giá trị đang chạy thật. Giờ luôn tính theo **giờ Việt Nam (UTC+7)**.

---------------------------------------------------------------------------------------------------
## 1. Kiến trúc

```
Khách nhắn ─► Bộ nghe tin (Zalo: zca-js listener | Facebook: Webhook Messenger)
            ─► autoreply (gom tin, lọc, trạng thái từng khách, gửi tin, cọc, lịch hẹn)
            ─► máy chủ AI riêng (Cloudflare Worker, gọi Gemini, prompt nằm ở máy chủ) ─► JSON kết quả
            ─► gửi tin cho khách (giả lập đang soạn) / chuyển người thật / chuyển bill
Lịch phòng: Google Sheet gốc từng tòa ─► tool đồng bộ ─► "Sheet chuẩn" (Apps Script web app) ─► tool đọc snapshot
Người xác nhận tiền cọc: 1 hoặc nhiều người, nhận bill/tin báo qua chat, trả lời "ok" / "chưa nhận" / "hủy"
```

Dữ liệu lưu theo **từng tài khoản** (Zalo: mỗi nick; Facebook: mỗi Page):
- Kho tài liệu (vai trò, tên shop, giọng văn, giới thiệu, sản phẩm & giá, câu hỏi thường gặp, chính sách, lưu ý) + kho ảnh (id, tiêu đề, mô tả, từ khoá, "gửi khi").
- Cài đặt tự trả lời (mục 11).
- Trạng thái từng khách (`thread`): lịch sử ≤200 tin, ảnh đã gửi, hồ sơ khách, đơn đang bàn (`booking`), tạm nghỉ đến lúc nào, thẻ, cờ đã nhắn lại...
- Nhật ký hành động (≤2000 dòng), danh sách "Cần xử lý" (≤500), danh sách bill cọc (≤500). Tất cả mã hoá khi lưu đĩa.

---------------------------------------------------------------------------------------------------
## 2. Luồng xử lý 1 tin nhắn đến

1. **Chỉ chat 1-1** với khách. Bỏ nhóm, tin hệ thống, tin của chính mình gửi ra từ AI (nhận diện theo msgId đã gửi / nội dung vừa gửi trong 20 giây).
2. **Chống trùng**: mỗi msgId chỉ xử lý 1 lần.
3. AI của tài khoản đang **tắt** → bỏ qua.
4. Người gửi là **người xác nhận tiền cọc** → không trả lời như khách, chuyển sang mục 6 (chỉ nghe "ok / chưa nhận / hủy").
5. **Tin do chủ tài khoản tự gửi** (từ app khác / điện thoại; Facebook: echo không phải app mình) → ghi vào lịch sử với cờ `owner`, **AI nghỉ với khách đó 2 giờ** (`pausedUntil = now + 2h`), đóng các mục "Cần xử lý" của khách đó. Tin AI đang soạn dở → huỷ gửi.
6. Khách nằm trong **danh sách loại trừ** hoặc **Opt-out/Blacklist CRM** → không trả lời (ghi nhật ký).
7. **Tin cũ hơn mốc trả lời bù** (mặc định 12 tiếng, mục 7.2) → không trả lời, đưa vào "Cần xử lý" + báo người xác nhận.
8. Phân loại tin: `text | sticker | image | video | voice | file | location | system`. Ảnh lưu kèm URL để chuyển bill.
9. Đưa vào `pending` của khách, **đặt hẹn 10 giây** (khách nhắn tiếp thì đếm lại 10 giây) → `processThread`.

### processThread (khi hết 10 giây)
1. Đang xử lý khách này rồi → hẹn lại. AI nghỉ (chủ vừa nhắn) → bỏ, ghi `skip_paused`. Đang mở khung chat khách đó trong tool → chờ đóng.
2. Chỉ có sticker → không trả lời.
3. **Bill cọc**: khách gửi **ảnh** khi đơn đang ở `cho_coc` hoặc `da_gui_bill` (trong 24h) và tài khoản có người xác nhận → **chuyển bill** (mục 5), không hỏi AI.
4. Ảnh/video/ghi âm/file/vị trí khác → **handoff** "Khách gửi ảnh (AI chưa xem được)" + tin giữ chân.
5. Lịch sử cũ trôi khỏi khung 60 tin mà chưa vào hồ sơ → cập nhật **hồ sơ khách** trước.
6. Gọi AI: 60 tin gần nhất (có giờ `[dd/mm HH:MM]`), ảnh đã gửi, hồ sơ khách, tên + giới tính khách, kho tài liệu, kho ảnh, lịch phòng (đã trừ chỗ khách khác đang giữ, mục 4), quy trình chốt phòng. Lỗi tạm thời có `retryAfter ≤ 40s` → chờ rồi gọi lại 1 lần.
7. AI lỗi → nhật ký `error`, "Cần xử lý" kind `error`, thông báo màn hình (tối đa 1 lần/10 phút).
8. **Chống trùng phòng** (mục 4.2) nếu AI sắp gửi số tài khoản.
9. Ẩn mã căn nội bộ nếu AI lỡ viết (thay bằng tên gọi "căn Studio tầng 15 tòa A"). Ghi nhớ đơn (`booking`, mục 3).
10. Lọc ảnh đã gửi cho khách này (trừ khi `resend_images = true`).
11. `intent = tan_gau` hoặc không có gì để gửi → im lặng (ghi `skip_chitchat`).
12. Có dấu hiệu là khách (intent hỏi giá/hỏi sản phẩm/giao hàng/đặt hàng/khiếu nại, hoặc booking stage tu_van/cho_coc/da_coc) → ghi `custAt`, **gắn thẻ "Khách hàng"** (mục 7.3).
13. `handoff = true` → gửi câu giữ chân (reply của AI, rỗng thì dùng "tin giữ chân" cài đặt), thêm "Cần xử lý" + báo người xác nhận. **AI vẫn tiếp tục trả lời khách đó** ở các tin sau.
14. Bình thường → **gửi** (mục 2.1), lưu lịch sử, ghi nhật ký `replied` (intent, độ chắc chắn, model, thời gian).
15. Sau 10 phút khách ngừng nhắn → AI tóm tắt **hồ sơ khách** (prompt ở file 02) để nhớ qua nhiều ngày.

### 2.1 Gửi tin như người thật
- Từ lúc bắt đầu xử lý, chờ ngẫu nhiên **5–20 giây**, trong lúc chờ gửi trạng thái **"đang soạn tin"** mỗi ≤4 giây.
- Tách tin: ≤350 ký tự giữ nguyên; dài hơn tách theo đoạn trống rồi theo câu, mỗi tin ≤350 ký tự, **tối đa 4 tin** (dư gộp vào tin cuối). Giữa các tin: "đang soạn" + chờ `1.5s … min(6s, 0.8s + 30ms × số ký tự)`.
- Gửi **chữ trước, ảnh sau** (chờ 1–2.5s). Ảnh gộp ≤10 ảnh/tin; album = cả bộ ảnh + video, video gửi riêng.
- Trước mỗi tin kiểm tra lại: AI còn bật, chủ chưa tự nhắn → nếu không, **dừng gửi** (`aborted`).

---------------------------------------------------------------------------------------------------
## 3. Đơn đặt phòng (`booking`) và các bước

AI trả về `booking` khi tài khoản có lịch phòng + quy trình chốt phòng:

| stage | Nghĩa | Ai đặt |
|---|---|---|
| `khong` | chưa bàn chuyện thuê | AI |
| `tu_van` | đang hỏi / báo giá | AI |
| `cho_coc` | AI **vừa gửi số tài khoản** (hoặc khách nói đã/đang chuyển) | AI |
| `da_gui_bill` | khách đã gửi ảnh bill, chờ người xác nhận | app |
| `da_coc` | người xác nhận báo tiền đã về | app |
| `huy` | người xác nhận hủy đơn | app |

Trường: `unit_code` (mã nội bộ), `unit_name` (tên gọi với khách), `building`, `checkin`, `checkout` (dd/mm/yyyy), `nights`, `guests`, `arrival`, `total_k`, `deposit_k` (nghìn đồng).
Ghi nhớ: gộp trường mới không rỗng vào đơn cũ (đơn cũ quá 3 ngày thì bỏ). Đã `da_gui_bill`/`da_coc` mà AI lại nói `cho_coc` cùng ngày → **giữ trạng thái cao hơn**.

---------------------------------------------------------------------------------------------------
## 4. Chống trùng phòng (bản 1.0.63)

### 4.1 Giữ chỗ
- Khách ở `cho_coc` → giữ chỗ **2 tiếng** (chờ chuyển khoản).
- `da_gui_bill` hoặc bill đang chờ xác nhận → giữ **tối đa 24 tiếng**.
- `da_coc` khi tài khoản **không** dùng sheet chuẩn → giữ 24 tiếng (dùng sheet chuẩn thì ô đã tô đỏ rồi).
- Lịch đưa cho AI của **khách khác**: các đêm đang bị giữ tính là **"Đã có khách"**. Khách đang giữ chỗ vẫn thấy căn bình thường.
- Dùng sheet chuẩn: giữ chỗ có hiệu lực **giữa mọi tài khoản/Page** cùng dùng sheet đó (khoá theo `tòa|mã căn`).

### 4.2 Kiểm tra trước khi gửi số tài khoản
Khi AI trả `booking.stage = cho_coc` (và chưa kiểm tra đúng đơn này trong 2 giờ qua):
1. Đọc lại lịch **mới nhất**: dùng sheet chuẩn thì đọc lại **sheet gốc của tòa** nếu lần đọc trước đã quá 3 phút, rồi đọc snapshot không qua bộ nhớ đệm. Tối đa chờ 25 giây.
2. Đêm khách cần đã có khách trên lịch, hoặc đang bị khách khác giữ → **không gửi tin của AI**. Ghi nhật ký `double_block`.
3. Gọi AI lần 2, chèn "LƯU Ý HỆ THỐNG" (nguyên văn ở file 02): xin lỗi ngắn, mời căn khác còn trống đúng ngày, stage = `tu_van`.
4. AI lần 2 vẫn chốt đúng căn đó, hoặc lỗi → **handoff** "Chống trùng phòng: … AI chưa đổi được sang căn khác".
5. Hợp lệ → đánh dấu đã kiểm tra đơn này (`dblCheck`).

---------------------------------------------------------------------------------------------------
## 5. Bill cọc → người xác nhận

Khách gửi ảnh khi đơn `cho_coc`/`da_gui_bill` (≤24h) và có người xác nhận:
1. Gửi khách **tin chờ kiểm tra** (mặc định *"Bạn chờ mình chút để mình kiểm tra nhé."*).
2. Tải ảnh bill, gửi cho **từng người xác nhận**: tin tóm tắt + ảnh. Tin tóm tắt:
   ```
   📩 BILL ĐẶT CỌC CẦN KIỂM TRA
   Khách: <tên>
   Căn: <tên gọi> (mã <mã>) - <tòa>
   Nhận phòng: <dd/mm/yyyy> → Trả phòng: <…> (<n> đêm), <số> người, đến khoảng <giờ>
   Tổng tiền: <…> | Tiền cọc: <…>
   Khách nhắn: "<…>"
   👉 Tiền về rồi thì TRẢ LỜI tin này: "ok" hoặc "đã nhận" -> tool tự nhắn xác nhận cho khách. Chưa thấy tiền thì trả lời "chưa nhận".
   Trả lời "ok" xong tool tự tô đỏ căn <mã> từ đêm <ngày> (<n> đêm) trên sheet chuẩn.
   ```
3. Lưu bill: `{id, uid, threadId, name, confirmers[], sentIds[] (id các tin vừa gửi), booking, files, at, status: 'waiting'}`; đơn chuyển `da_gui_bill`.
4. Không gửi được cho ai → "Cần xử lý" kind `deposit` + thông báo.

---------------------------------------------------------------------------------------------------
## 6. Tin của người xác nhận

Chuẩn hoá chữ: thường, bỏ dấu, `đ→d`, gộp khoảng trắng. Chỉ xét bill/đơn mà người này được gửi.

| Người xác nhận nhắn | Điều kiện | Tool làm |
|---|---|---|
| **hủy** (regex `huy, huy coc, huy phong, huy don, khach huy, cancel`) | **Trả lời (quote) vào tin "Đã gửi xác nhận cọc" hoặc tin BILL** của đơn đó (đơn waiting/confirmed ≤60 ngày) | Hủy đơn (6.3) |
| hủy | không quote, đang có đơn | Hỏi lại: *"Muốn hủy đơn nào thì bấm "Trả lời" vào tin "Đã gửi xác nhận cọc" (hoặc tin BILL)…"* — **không hủy** |
| **ok** (regex `ok, oke, okay, okie, oki, okela, da nhan, nhan roi, nhan duoc, nhan du, co roi, ve roi, tien ve, xong, done, chuan, dung roi, ting ting, xac nhan, confirm(ed)`, 👍 ✅ 👌) | quote đúng tin bill; hoặc không quote nhưng **chỉ có 1 bill đang chờ** và **không có tin "Cần xử lý" nào gửi sau bill đó** | Xác nhận cọc (6.1) |
| ok | không quote, có tin báo việc gửi sau bill | Hỏi lại: bấm "Trả lời" vào đúng tin BILL (tránh nhầm "ok" cho tin báo việc) |
| ok | không quote, ≥2 bill chờ | Liệt kê tên khách, yêu cầu trả lời đúng tin bill |
| ok | quote vào **tin báo "CẦN XỬ LÝ"** | Bỏ qua (không phải xác nhận cọc) |
| **chưa nhận** (regex `chua, khong thay, ko thay, k thay, kh thay, khong co, ko co, sai, thieu, khong nhan, ko nhan`) | như "ok" | Đơn `rejected`, "Cần xử lý" kind `deposit`, báo lại người xác nhận, **không nhắn khách** |

Bill quá 3 ngày không còn nhận "ok".

### 6.1 Xác nhận cọc
1. Gửi khách **tin xác nhận** theo mẫu (mặc định: *"Bên mình đã nhận được cọc rồi nhé, hẹn bạn ngày {ngay_nhan} tại {toa_nha}. Bạn nhớ mang theo CCCD và gửi lại lễ tân khi nhận phòng nhé. Cảm ơn bạn và chúc bạn có chuyến đi vui vẻ."*). Biến: `{ngay_nhan} {ngay_tra} {toa_nha} {ten_can} {so_dem} {so_nguoi} {gio_den} {tong_tien} {tien_coc}`.
2. Đơn `confirmed`, khách `da_coc`, đóng "Cần xử lý" loại deposit.
3. Thẻ khách → thẻ "Đã cọc" (nếu chọn).
4. Sheet chuẩn: `markBooked` (ghi sổ "Đặt qua Zalo" + tô Z đỏ), rồi mọi tài khoản đọc lại lịch.
5. Báo người xác nhận: *"Đã gửi xác nhận cọc cho khách X ✅ 🟥 Đã tô đỏ căn … (Khách hủy thì trả lời tin này: "hủy")"*. **Lưu id tin này** (`doneIds`) để nhận "hủy" sau này.

### 6.2 Gửi tin xác nhận lỗi → báo người xác nhận tự nhắn khách, không đổi trạng thái.

### 6.3 Hủy đơn
Đơn `cancelled`, khách stage `huy` (hết giữ chỗ), đóng "Cần xử lý" deposit. Nếu đơn đã xác nhận: sheet chuẩn `cancelBooked(ref)` (sổ ghi "Hủy" + xóa ô Z), thẻ khách "Đã cọc" → "Khách hàng". **Không nhắn gì cho khách.** Báo người xác nhận kết quả.

---------------------------------------------------------------------------------------------------
## 7. Các tính năng tự động

### 7.1 Báo người xác nhận khi có việc (1.0.61)
Mỗi mục "Cần xử lý" **mới** (trừ loại `deposit`, vì bill đã có tin riêng) → nhắn:
```
🔔 CẦN XỬ LÝ — tài khoản <tên>
Khách: <tên>
Việc: <loại> — <lý do>
Khách nhắn: "<≤300 ký tự>"
AI đã nhắn khách: "<≤200 ký tự>"
👉 Vào <kênh> nhắn khách. Chủ tài khoản tự nhắn thì AI nghỉ với khách đó 2 giờ.
```
Giới hạn **8 tin / 10 phút / tài khoản**; vượt thì đếm, tin sau ghi "(Còn N việc khác chưa báo…)". Cùng khách đang có mục mở → không báo lặp. Bật/tắt: `alertZalo` (mặc định bật). Không gửi cho chính người xác nhận nếu họ là "khách" của mục đó.

### 7.2 Trả lời bù khi máy/app tắt (1.0.61)
- Mốc: **30 phút / 3 / 6 / 12 (mặc định) / 24 / 48 tiếng**.
- Mở app / kết nối lại: lấy bù tin 1-1 của 3 ngày gần nhất, tìm khách có **tin cuối là của khách** (shop chưa trả lời, kể cả chủ đã trả lời từ điện thoại thì bỏ qua).
- Tin trong mốc → xếp hàng **ai nhắn trước trả lời trước**; trả lời **xong** khách này chờ **35–50 giây** rồi mới sang khách sau.
- Tin cũ hơn mốc (≤7 ngày) → "Cần xử lý" kind `old` + báo người xác nhận, **mỗi tin chỉ báo 1 lần** (nhớ `oldNotified`).
- Máy chủ AI: khách chờ ≥1 giờ → câu đầu **xin lỗi trả lời muộn**; "tối nay/mai" hiểu theo **ngày khách nhắn**.

### 7.3 Thẻ phân loại (1.0.62)
- Có dấu hiệu là khách → gắn thẻ **"Khách hàng"** (thẻ phải có sẵn, tool không tự tạo). Đã cọc → chuyển sang thẻ chọn riêng (vd "Đã cọc"), mỗi khách chỉ 1 thẻ.
- Khách đang ở thẻ **do chủ tự gắn** (Gia đình, Bạn bè…) → giữ nguyên (nhớ 7 ngày, không thử lại).
- Lỗi → thử lại sau 30 phút. Ghi nhật ký `labeled / label_skip / label_error`.
- Nút "Gắn thẻ cho khách cũ": khách có intent khách hàng trong nhật ký, hoặc từng có booking; bỏ người xác nhận, loại trừ, opt-out.

### 7.4 Báo cáo buổi sáng (1.0.63)
Giờ chọn **6/7/8 (mặc định)/9/10h**, gửi được đến trước 12h trưa (mở app muộn vẫn gửi), **1 lần/ngày/tài khoản**, cho mọi người xác nhận:
```
☀️ BÁO CÁO SÁNG <d/m> — tài khoản <tên>

Hôm qua (<d/m>):
• AI đã trao đổi với <n> khách, <n> khách hỏi giá / hỏi phòng
• Bill cọc nhận: <n> — đã xác nhận: <n> — hủy: <n>
   ✅ <khách>: <căn>, nhận <ngày> (<n> đêm)

Hôm nay nhận phòng: …   🏠 <khách>: <căn>, <n> đêm, đến khoảng <giờ>
Ngày mai nhận phòng: <n> khách   📅 …

⏳ Bill chờ xác nhận: <n> (<tên>) — trả lời "ok" vào tin bill khi tiền về
📌 Việc cần anh/chị xử lý: <n>   • <khách>: <lý do>
💡 (thứ 2) Tuần qua có <n> câu khách hỏi AI phải chuyển cho anh/chị … "Dạy AI câu này"
```

### 7.5 Nhắc khách trước ngày nhận phòng (1.0.63)
Đơn đã xác nhận, nhận phòng **ngày mai** → trong **17h–21h** gửi khách theo mẫu (mặc định: *"Dạ mai ({ngay_nhan}) bạn nhận phòng {ten_can} tại {toa_nha} rồi nhé. Bạn dự kiến mấy giờ đến để bên mình chuẩn bị phòng và gửi hướng dẫn nhận phòng ạ? Nhớ mang theo CCCD giúp mình nhé."*). Mỗi đơn 1 lần; mẫu rỗng = không nhắn; chủ đang tự nhắn khách đó → bỏ qua. Mỗi khách cách nhau 20–40 giây.

### 7.6 Nhắn lại khách hỏi rồi im (1.0.63)
- Mốc: **Tắt / 2 / 3 (mặc định) / 6 / 12 tiếng**. Chỉ **8h–21h**, mỗi tài khoản tối đa **1 khách / 2 phút**.
- Điều kiện: khách có dấu hiệu là khách trong 3 ngày; **tin cuối là của AI** (không phải chủ); khách im ≥ mốc và ≤48 giờ; chưa nhắn lại cho lượt im này (mỗi lần khách nhắn mới thì được nhắn lại thêm 1 lần); đơn không ở `da_gui_bill/da_coc/huy`; không loại trừ/không người xác nhận/không đang tạm nghỉ.
- Chọn khách im lâu nhất. AI soạn tin bằng "LƯU Ý HỆ THỐNG" (file 02); AI để rỗng (cuộc nói chuyện đã kết thúc) → không gửi (`followup_skip`).

### 7.7 Dạy AI câu chưa trả lời được (1.0.63)
Mục "Cần xử lý" loại `handoff` có nút "Dạy AI câu này": chủ gõ câu trả lời → nối vào "Câu hỏi thường gặp" dạng `Hỏi: …\nĐáp: …` + đánh dấu đã xử lý.

### 7.8 Hồ sơ khách
Khách ngừng nhắn 10 phút → AI tóm tắt hồ sơ (≤1500 ký tự) từ hồ sơ cũ + tin mới; gửi kèm mỗi lần trả lời để AI nhớ qua nhiều ngày.

---------------------------------------------------------------------------------------------------
## 8. Giá phòng đưa cho AI
- Giá báo khách = giá trong lịch + **tiền công** (cài chung ngày thường / cuối tuần, hoặc riêng từng căn). AI chỉ thấy giá cuối.
- Cuối tuần mặc định đêm **Thứ 6, Thứ 7** (chọn được).
- **Tết Âm lịch**: cộng thêm X/đêm từ đêm trước mùng 1 (mặc định 1 đêm, giao thừa) đến hết đêm mùng 5 (cài được); app tự đổi âm → dương.
- **Ẩn mã căn**: AI thấy `Căn [mã A1504] gọi khách là "căn Studio tầng 15 tòa A"`; app thay nếu AI lỡ viết mã (kể cả dạng `[mã A1504]`).

---------------------------------------------------------------------------------------------------
## 9. Nhật ký hành động (để chủ xem và để làm báo cáo)
`replied, handoff, skip_chitchat, skip_sticker, skip_excluded, skip_paused, skip_old, owner_reply, catchup, alert_sent, aborted, error, bill_forwarded, deposit_confirmed, deposit_rejected, deposit_cancelled, double_block, labeled, label_skip, label_error, report_sent, remind_sent, remind_skip, followup, followup_skip`.
Mỗi dòng: thời điểm, tài khoản, khách, tin khách, câu trả lời, ảnh, intent, độ chắc chắn, model, thời gian AI, ghi chú.

## 10. "Cần xử lý" (handoff)
Loại: `handoff` (AI chuyển), `old` (tin quá hạn), `error` (AI lỗi), `deposit` (vấn đề cọc). Cùng khách đang mở → cộng `count`, không tạo mới. Tự đóng khi chủ tự nhắn khách. Có nút "Đã xử lý".

---------------------------------------------------------------------------------------------------
## 11. Cài đặt theo từng tài khoản (mặc định)

| Cài đặt | Mặc định |
|---|---|
| Bật tự trả lời | tắt (hỏi xác nhận khi bật) |
| Tin giữ chân | "Dạ anh/chị chờ em một chút, em kiểm tra và phản hồi mình ngay ạ." |
| Trả lời bù | 12 tiếng (0.5/3/6/12/24/48) |
| Loại trừ khách | rỗng |
| Thẻ cho khách / khi đã cọc | "Khách hàng" / không đổi |
| Báo cáo sáng | bật, 8h |
| Nhắc nhận phòng | bật, mẫu như 7.5 |
| Nhắn lại khách im | 3 tiếng |
| Lịch phòng | link sheet riêng hoặc "Sheet chuẩn"; đọc lại mỗi 30 phút (15/30/60/180/360) |
| Quy trình chốt phòng | chữ chủ soạn (xem `MAU_QUY_TRINH_CHOT_PHONG.txt`) |
| Người xác nhận | danh sách bạn bè chọn tick; tin chờ kiểm tra bill; mẫu tin xác nhận; báo khi có việc: bật |

---------------------------------------------------------------------------------------------------
## 12. Chuyển sang Facebook Messenger — bảng đối chiếu

| Zalo (đang chạy) | Facebook (gợi ý thực hiện) | Lưu ý |
|---|---|---|
| zca-js listener, tin 1-1 | Webhook `messages` của Page | Bỏ comment/nhóm; chỉ `messaging` 1-1 |
| Tin chủ tự nhắn (`isSelf`) | `message_echoes`: `is_echo = true` và `app_id` ≠ app của tool | Inbox/Business Suite/điện thoại của Page đều ra echo |
| Đang soạn tin | Send API `sender_action: typing_on` (+ `mark_seen`) | |
| Gửi chữ / ảnh | Send API `messaging_type: RESPONSE` | Ảnh: attachment `image` (upload hoặc URL) |
| Trả lời trong mọi lúc | **Cửa sổ 24 giờ** từ tin cuối của khách | Ngoài 24h chỉ được gửi với **message tag** hợp lệ |
| Trả lời bù 24–48 tiếng | Chỉ trả lời bù khách còn trong 24h; quá 24h → chỉ "Cần xử lý" | Hoặc tag `HUMAN_AGENT` (≤7 ngày) **chỉ khi người thật trả lời** — không dùng cho AI |
| Nhắn lại khách im (2–12h) | Làm được (trong 24h) | Mốc tối đa thực tế < 24h |
| Nhắc trước ngày nhận phòng | Trong 24h: gửi thường. Ngoài 24h: cân nhắc tag `CONFIRMED_EVENT_UPDATE` / `POST_PURCHASE_UPDATE` | **Kiểm tra chính sách Meta hiện hành** trước khi dùng tag |
| Người xác nhận = bạn Zalo | Báo qua Zalo/Telegram/email; hoặc Messenger nếu người đó đã nhắn Page trong 24h | "ok"/"hủy" bằng reply-to (Messenger có `reply_to.mid`) |
| Quote tin bill (`quote.globalMsgId`) | `message.reply_to.mid` | Lưu `mid` các tin bill / tin xác nhận |
| Thẻ phân loại Zalo | Nhãn khách của Page (custom labels / Business Suite labels) | API nhãn của Meta hay thay đổi — kiểm tra trước; không có thì bỏ qua 7.3 |
| Tên + giới tính khách | User Profile API (`first_name`, `last_name`; giới tính thường không có) | Không có giới tính → AI giữ xưng hô mặc định |
| Opt-out / Blacklist | danh sách PSID loại trừ | |
| Tắt khi đang mở khung chat | Không cần (hoặc khi người thật đang trả lời trong Inbox → echo xử lý) | Có thể dùng Handover Protocol nếu Page dùng nhiều app |

ID khách trên Facebook là **PSID theo từng Page**: khoá trạng thái theo `pageId|psid` thay cho `uid|threadId`.
