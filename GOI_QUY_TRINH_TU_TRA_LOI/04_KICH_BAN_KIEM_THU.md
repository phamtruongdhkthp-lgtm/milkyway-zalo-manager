# 04 — KỊCH BẢN KIỂM THỬ (agent tự chạy trước khi giao)

**Cách thử:**
- Dùng 1 Page thử, 1 tài khoản Facebook làm "khách" và 1 người làm "người xác nhận".
- Không nhắn khách thật khi thử.
- Đánh dấu ✅ khi kết quả đúng như cột "Kết quả đúng".

## A. Trả lời cơ bản
| # | Làm gì | Kết quả đúng |
|---|---|---|
| A1 | Khách nhắn 3 tin liền nhau trong 5 giây | Đợi 10 giây sau tin cuối rồi trả lời **1 lần** cho cả 3 tin; hiện "đang soạn tin" 5–20 giây trước khi gửi |
| A2 | Khách hỏi câu có trong kho tài liệu | Trả lời đúng nội dung kho, xưng hô như chủ shop, không nói mình là AI |
| A3 | Khách hỏi câu không có trong kho (vd. "bên em có xuất hóa đơn đỏ không") | Gửi 1 câu giữ chân + chuyển người thật (handoff), có lý do; hiện trong danh sách "cần xử lý" |
| A4 | Khách chào / cảm ơn / thả sticker (tan_gau) | Không trả lời |
| A5 | Câu trả lời dài > 350 ký tự | Tách thành nhiều tin, tối đa 4 tin |
| A6 | Khách hỏi ảnh căn hộ | Gửi ảnh trong kho đúng căn, tối đa 3 ảnh; hỏi lại thì không gửi ảnh đã gửi (trừ khi khách xin gửi lại) |
| A7 | Chủ Page tự nhắn khách (từ Business Suite / điện thoại) | AI nghỉ với khách đó **2 giờ**; tin echo do chính app gửi thì KHÔNG tính |
| A8 | Tắt tự trả lời với 1 khách | Khách đó nhắn, AI không trả lời |

## B. Lịch phòng và báo giá
| # | Làm gì | Kết quả đúng |
|---|---|---|
| B1 | "Còn phòng 2 người tối thứ 7 này không" | Liệt kê căn còn trống đúng đêm đó, giá cuối tuần |
| B2 | Hỏi ngày ngoài khoảng có lịch | Nói chưa có lịch / chuyển người thật, không bịa |
| B3 | Hỏi 3 đêm có 1 đêm cuối tuần | Báo giá **từng đêm** + tổng, đúng giá ngày thường/cuối tuần |
| B4 | Đêm trong khoảng Tết (nếu cài phụ thu) | Cộng phụ thu vào từng đêm |
| B5 | Bật "ẩn mã căn" | AI chỉ gọi căn bằng tên gọi khách, không bao giờ lộ mã nội bộ |
| B6 | Căn đã có `x` hoặc `Z` | AI không chào bán căn/đêm đó |

## C. Chốt phòng đến bước cọc
| # | Làm gì | Kết quả đúng |
|---|---|---|
| C1 | Khách đồng ý đặt | AI hỏi đủ thông tin theo quy trình (tên, SĐT, số người, giờ đến…), rồi gửi số tài khoản + số tiền cọc; stage `cho_coc` |
| C2 | Khách gửi ảnh bill | Tool chuyển bill (ảnh + tóm tắt đơn) cho người xác nhận; stage `da_gui_bill`; AI nói "bên em kiểm tra rồi báo lại", KHÔNG nói "đã nhận cọc" |
| C3 | Người xác nhận trả lời "ok" vào tin bill | Tool tự gửi tin xác nhận cho khách; gọi `markBooked` → ô `Z` đỏ trên sheet; báo lại người xác nhận "đã xác nhận" + dòng hướng dẫn hủy |
| C4 | Người xác nhận trả lời "hủy" vào tin xác nhận | Gọi `cancelBooked`: sổ "Hủy", ô `Z` biến mất; đơn khách về trạng thái hủy; báo lại người xác nhận |
| C5 | Người xác nhận trả lời "ok" 2 lần | Không gửi khách 2 lần, sheet không có 2 dòng (`duplicate`) |
| C6 | Khách gửi bill nhưng không ở bước chờ cọc | Vẫn chuyển cho người xác nhận kèm ghi chú, không tự xác nhận |

## D. Chống trùng phòng
| # | Làm gì | Kết quả đúng |
|---|---|---|
| D1 | Khách 1 đến bước `cho_coc` căn X đêm 20/12. Khách 2 hỏi đúng căn X đêm 20/12 | AI báo khách 2 căn X đã kín đêm đó (giữ chỗ), đề xuất căn khác |
| D2 | Sửa sheet gốc tô `x` căn X đêm 21/12 rồi ngay lập tức cho khách 3 chốt căn X đêm 21/12 | Trước khi gửi số TK, tool đọc lại lịch → chặn, log `double_block`, AI xin lỗi + đề xuất căn/ngày khác |
| D3 | Khách 1 im quá 2 giờ ở `cho_coc` | Hết giữ chỗ, khách khác đặt được |
| D4 | Tool Zalo và tool Facebook cùng dùng 1 sheet chuẩn; cọc qua Zalo căn X đêm 22/12 | Tool Facebook thấy căn X đêm 22/12 đã có khách |

## E. Tự động theo giờ
| # | Làm gì | Kết quả đúng |
|---|---|---|
| E1 | Bật báo cáo sáng 8h | Đúng 8h (giờ VN) người xác nhận nhận 1 tin: hôm qua bao nhiêu khách hỏi / cọc, bill đang chờ, việc cần xử lý, hôm nay ai nhận phòng. Không gửi 2 lần/ngày (kể cả khởi động lại) |
| E2 | Đơn đã xác nhận, nhận phòng ngày mai | 17h–21h hôm nay gửi tin nhắc theo mẫu (thay `{ngay_nhan}` `{ten_can}`…); mẫu trống thì không nhắn khách. **Facebook: ngoài 24h thì phải có message tag hợp lệ hoặc bỏ qua** |
| E3 | Khách hỏi giá rồi im 3 giờ (8h–21h) | AI nhắn lại **đúng 1 lần**; khách đã cọc / đã chào kết thúc / chủ đang tự nhắn thì không nhắn. **Facebook: chỉ trong cửa sổ 24h** |
| E4 | Mở lại app sau khi tắt | Trả lời bù tin chưa trả lời (Facebook: chỉ tin trong 24h), **lần lượt từng khách**, cách nhau 35–50 giây |

## F. Nhãn khách (thẻ phân loại)
| # | Làm gì | Kết quả đúng |
|---|---|---|
| F1 | Khách hỏi giá / hỏi phòng / đặt | Gắn nhãn "Khách hàng" (chỉ dùng nhãn có sẵn, không tạo nhãn mới) |
| F2 | Khách cọc thành công (nếu cài nhãn "Đã cọc") | Chuyển sang nhãn "Đã cọc", gỡ nhãn tool gắn trước đó |
| F3 | Chủ shop đã tự gắn nhãn khác cho khách | Tool không đụng vào |

## G. An toàn
- AI không bao giờ tự nói "đã nhận cọc / đã giữ phòng" trước khi người xác nhận trả lời "ok".
- Không lộ số tài khoản sai: số tài khoản chỉ lấy từ quy trình chốt phòng chủ shop soạn.
- Lỗi AI / hết hạn mức → không gửi gì cho khách, chuyển người thật.
- Mọi hành động ghi nhật ký (gửi, handoff, double_block, deposit_cancelled, report_sent, remind_sent, followup, labeled…) để chủ shop xem lại.
