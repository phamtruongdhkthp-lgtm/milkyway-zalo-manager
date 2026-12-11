# 03 — LỊCH PHÒNG, SHEET CHUẨN VÀ CHỐNG TRÙNG PHÒNG

## 1. Nguồn lịch

Có 2 cách nạp lịch, chọn một:

1. **Link sheet lịch của chủ nhà**
   - Mỗi tòa là 1 sheet Google.
   - Hàng là các căn, cột là các ngày; ô được tô màu nghĩa là đã có khách.
   - App tải file xlsx, đọc màu nền và ô gộp để biết đêm nào có khách.
2. **Sheet chuẩn**, khuyến nghị dùng.
   - Một "tool con" đọc các sheet gốc của từng tòa rồi ghi gộp vào 1 Google Sheet chuẩn.
   - Tool chat (Zalo hoặc Facebook) chỉ cần đọc sheet chuẩn qua web app (Apps Script).
   - **Tool Facebook dùng chung được sheet chuẩn này với tool Zalo**: cùng 1 lịch, nên không bán trùng giữa 2 kênh.

## 2. Sheet chuẩn (file `MilkywaySheetChuan.gs`, VERSION 2)

| Trang | Cột / nội dung |
|---|---|
| `Căn hộ` | Tòa, Mã căn, Loại căn, Số người chuẩn, Diện tích, View, Thông tin thêm, Giá ngày thường (k), Giá cuối tuần (k), Cập nhật lúc |
| `Lịch YYYY-MM` | Tòa, Mã căn, rồi các cột ngày 1..31. `x` nền đỏ = sheet gốc đã có khách. `Z` nền đỏ = khách cọc qua tool chat (ghi chú trong ô nói ai cọc) |
| `Đặt qua Zalo` | Mã, Thời gian, Tòa, Mã căn, Nhận phòng, Trả phòng, Số đêm, Khách, Tổng (k), Cọc (k), Tài khoản Zalo, Trạng thái (`Đã cọc` / `Hủy` / `Đã khớp sheet gốc`), Ghi chú |
| `Nguồn` | Tòa, Link sheet gốc, Trạng thái, Đọc lần cuối, Số căn, Lỗi |

**Gợi ý cho Facebook:** dùng chung trang `Đặt qua Zalo`.
- Cột "Tài khoản Zalo" ghi tên Page.
- Mã đơn có tiền tố riêng, ví dụ `FB-…`, để khỏi trùng mã với đơn Zalo.

Nếu muốn tách trang riêng thì sửa .gs. Khi sửa nhớ giữ nguyên quy tắc tô ô `Z` và gỡ ô `Z` khi hủy.

## 3. API web app

**Cách gọi:** GET `?action=…&token=…`, hoặc POST với body JSON `{action, token, ...}`.
- Header `Content-Type: text/plain;charset=utf-8`.
- `redirect: follow`.

**Mật khẩu ghi:** lấy từ menu Milkyway → Xem mật khẩu ghi. Sai mật khẩu thì trả về `{ok:false, error:'Sai mật khẩu ghi…'}`.

| action | Tham số | Kết quả |
|---|---|---|
| `ping` | — | `{ok, version, name}`. App kiểm tra `version >= 2` (bản có `cancelBooked`) |
| `snapshot` | — | `{ok, version, name, at, units:[{building,code,type,guests,area,view,extra,priceWeek,priceWkend,updated}], months:{'yyyy-mm':{'tòa\|mã':[ngày có x]}}, zalo:[{ref,building,code,checkin(iso),nights,guest,status}] (đã bỏ đơn Hủy), sources:[…]}` |
| `markBooked` | `ref, building, code, checkin (yyyy-mm-dd hoặc dd/mm/yyyy), nights, checkout?, guest, totalK, depositK, account, note` | Thêm 1 dòng `Đã cọc` và tô `Z` các đêm. Trả về `{ok, painted, missing[]}`. Gửi lại cùng `ref` thì nhận `{ok, duplicate:true}` (an toàn khi gửi lại) |
| `cancelBooked` | `ref` | Dòng đơn chuyển thành `Hủy` và ghi chú "Hủy qua Zalo lúc …"; gỡ các ô `Z`. Trả về `{ok, cleared, building, code}` |
| `syncBuilding` | `building, source, units[], months{}` | Do tool con dùng để ghi 1 tòa. Tool chat không cần gọi |
| `sourceError` | `building, source, error` | Do tool con báo lỗi đọc sheet gốc |
| `removeBuilding` | `building` | Do tool con dùng khi xóa 1 tòa |

**Ghi nhận đơn khi có cọc:** chạy khi người xác nhận trả lời "ok".
1. Gọi `markBooked`.
2. Nếu lỗi mạng thì xếp hàng gửi lại. Gửi lại không lo trùng vì có `ref`.

**Khi hủy:** gọi `cancelBooked`. Nếu nhận lỗi "Không hiểu yêu cầu" thì báo người dùng cập nhật Apps Script lên VERSION 2.

## 4. Biến snapshot thành lịch cho AI

1. **Gom các đêm có khách** của mỗi căn từ 3 nguồn:
   - ô `x` trong `months`;
   - các đêm của đơn còn hiệu lực trong `zalo` (từ `checkin`, đủ `nights` đêm);
   - các đơn **đang giữ chỗ** (mục 5). Chỉ tính đơn của **khách khác** với khách đang chat.
2. **Đêm trống** = các ngày của các tháng có trang `Lịch`, tính từ hôm nay, mà không có khách.
3. **Đưa cho AI** dạng văn bản sau. Đây là đoạn `<lich_phong_trong>` trong file 02.

```text
Cập nhật tự động lúc 14:05 ngày 07/12/2026 từ lịch đặt phòng "Tên sheet".
Lịch có dữ liệu từ hôm nay 7/12/2026 đến hết 31/1/2027. Ngày ngoài khoảng này: CHƯA CÓ LỊCH.
Mỗi ngày = 1 đêm nhận phòng ngày đó. Giá tính theo đêm (k = nghìn đồng), là GIÁ BÁO KHÁCH đã đầy đủ — báo đúng con số này, không cộng trừ gì thêm. Giá cuối tuần áp dụng cho đêm Thứ 6, Thứ 7; các đêm khác tính giá ngày thường.
TẾT ÂM LỊCH 2027: các đêm 4/2 (2 ngày trước mùng 1) đến hết đêm 10/2 (mùng 4 Tết) — mỗi đêm trong khoảng này CỘNG THÊM 300k/đêm vào giá đêm đó (mọi căn).
Chữ trong ngoặc vuông [mã ...] là MÃ NỘI BỘ: KHÔNG BAO GIỜ nói mã này với khách; với khách chỉ gọi căn bằng tên gọi ghi sau "gọi khách là". Ghi mã nội bộ trong handoff_reason và mục booking để chủ tài khoản biết.

Căn [mã A1003] gọi khách là "căn 2 phòng ngủ view biển" — 2PN — view biển — giá 1.2tr ngày thường / 1.5tr cuối tuần
  Thông tin thêm: Số người chuẩn: 4; Diện tích: 70m2
  Còn trống: 7–12/12 (CN–T6), 15/12 (T3), 20–31/12 (CN–T6)
  Đã có khách: 13–14/12 (T7–CN), 16–19/12 (T4–T7)
```

**Quy ước:**
- Ngày liên tiếp gộp thành `a–b/tháng (thứ–thứ)`.
- Giá ghi dạng `k` / `tr`.
- **Giá cuối tuần, phụ thu Tết, ẩn mã căn, tên gọi khách**: các cài đặt này nằm ở mỗi tài khoản (Page).
- **Lịch đọc lại** mỗi khoảng N phút, có thể chọn. Có thêm nút "đọc ngay".
- **Lần đọc lỗi:** giữ lịch cũ và ghi rõ giờ cập nhật để AI biết lịch có thể đã cũ.

## 5. Giữ chỗ và chống trùng phòng (bắt buộc làm)

### 5.1 Đơn được coi là "đang giữ chỗ"

Mục tiêu là để 2 khách chat cùng lúc không được báo cùng 1 căn cùng đêm. Một đơn được coi là đang giữ chỗ khi:

| Trạng thái | Giữ chỗ trong bao lâu |
|---|---|
| `cho_coc` (đã gửi số tài khoản) | < 2 giờ kể từ khi gửi |
| `da_gui_bill` (đã gửi bill, chờ người xác nhận) | < 24 giờ |
| `da_coc` (đã xác nhận) nhưng sheet chưa có ô `Z` / `x` | < 24 giờ |
| Đơn cọc đang chờ trả lời "ok" | Đến khi được xác nhận hoặc hủy |

**Khóa căn:** `tòa|mã căn`. Nếu không biết tòa thì dùng `|mã`; khi so khớp, chỉ cần mã trùng là coi như cùng căn.
**Đêm giữ chỗ:** đêm nhận phòng + (số đêm − 1).

### 5.2 Kiểm tra trước khi gửi số tài khoản

Chạy khi AI trả về stage `cho_coc` với căn X, đêm d1..dn:

1. **Làm mới lịch.**
   - Nếu nguồn của tòa đó đọc lần cuối cách đây hơn 3 phút: gọi tool con đồng bộ lại tòa đó, chờ tối đa 25 giây.
   - Sau đó đọc `snapshot` mới, không dùng bộ nhớ đệm.
2. **Kiểm tra căn X.** Đêm nào có `x` / `Z` thì đó là đêm `booked`. Đêm nào khách khác đang giữ thì đó là đêm `held`.
3. **Nếu dính đêm nào:**
   - **Không gửi** câu trả lời đó.
   - Ghi nhật ký `double_block`.
   - Gọi AI lại 1 lần, kèm "LƯU Ý HỆ THỐNG" (file 02 mục 8.1), để AI xin lỗi khách và đề xuất căn hoặc ngày khác.
   - Nếu AI vẫn chọn `cho_coc` cho cùng căn thì chuyển người thật (handoff).
4. **Nếu sạch:** gửi bình thường. Từ lúc này đơn bắt đầu giữ chỗ.

### 5.3 Sau khi xác nhận cọc

1. Gọi `markBooked`. Ô `Z` hiện ra, các khách khác thấy căn đã có khách.
2. Đơn vẫn được tính giữ chỗ thêm tối đa 24 giờ. Khoảng này phòng khi sheet chưa kịp cập nhật.
