/**
 * MILKYWAY — SHEET CHUẨN LỊCH PHÒNG (Google Apps Script)
 * ---------------------------------------------------------------------------
 * Dán toàn bộ file này vào: Google Sheet chuẩn -> Tiện ích mở rộng -> Apps Script.
 * Hướng dẫn chi tiết: HUONG_DAN_SHEET_CHUAN.txt
 *
 * - Menu "Milkyway" trong sheet: Khởi tạo sheet chuẩn / Xem mật khẩu ghi / Tạo mật khẩu mới.
 * - Triển khai thành "Ứng dụng web" (Thực thi: Tôi, Truy cập: Bất kỳ ai) -> app Milkyway Zalo Manager
 *   (tool con đồng bộ + tool Zalo) đọc / ghi qua link ứng dụng web + mật khẩu ghi.
 * - Trang:
 *     Căn hộ          : mỗi căn 1 hàng (Tòa, Mã căn, Loại, Số người, Diện tích, View, Thông tin thêm, Giá, Cập nhật lúc)
 *     Lịch YYYY-MM    : mỗi căn 1 hàng, cột ngày 1..31. "x" nền đỏ = sheet gốc đã có khách; "Z" nền đỏ = khách cọc qua Zalo
 *     Đặt qua Zalo    : sổ ghi các lần khách cọc qua Zalo. Đổi cột Trạng thái thành "Hủy" để gỡ vết đỏ Zalo
 *     Nguồn           : tình trạng đọc sheet gốc của từng tòa
 *   Không sửa tay trang Căn hộ / Lịch: tool con ghi đè mỗi lần đồng bộ. Lịch gốc vẫn tô ở SHEET GỐC của từng tòa.
 */

var VERSION = 2;
var TAB_UNITS = 'Căn hộ';
var TAB_ZALO = 'Đặt qua Zalo';
var TAB_SRC = 'Nguồn';
var TAB_GUIDE = 'Hướng dẫn';
var MONTH_PREFIX = 'Lịch ';
var RED = '#f28b82';
var HEAD_BG = '#1f2937';
var HEAD_FG = '#f5e08f';
var H_UNITS = ['Tòa', 'Mã căn', 'Loại căn', 'Số người chuẩn', 'Diện tích', 'View', 'Thông tin thêm', 'Giá ngày thường (k)', 'Giá cuối tuần (k)', 'Cập nhật lúc'];
var H_ZALO = ['Mã', 'Thời gian', 'Tòa', 'Mã căn', 'Nhận phòng', 'Trả phòng', 'Số đêm', 'Khách', 'Tổng (k)', 'Cọc (k)', 'Tài khoản Zalo', 'Trạng thái', 'Ghi chú'];
var H_SRC = ['Tòa', 'Link sheet gốc', 'Trạng thái', 'Đọc lần cuối', 'Số căn', 'Lỗi'];
var ST_DEPOSIT = 'Đã cọc';
var ST_CANCEL = 'Hủy';
var ST_MATCHED = 'Đã khớp sheet gốc';

// ---------------------------------------------------------------- menu
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Milkyway')
    .addItem('Khởi tạo sheet chuẩn', 'khoiTao')
    .addItem('Xem mật khẩu ghi', 'xemMatKhau')
    .addItem('Tạo mật khẩu mới', 'taoMatKhauMoi')
    .addToUi();
}
function khoiTao() {
  setup_();
  var t = token_();
  try { SpreadsheetApp.getUi().alert('Đã khởi tạo sheet chuẩn.\n\nMật khẩu ghi: ' + t + '\n\nBước tiếp: Triển khai -> Tùy chọn triển khai mới -> Ứng dụng web (Thực thi: Tôi, Truy cập: Bất kỳ ai), rồi dán link ứng dụng web + mật khẩu này vào app.'); } catch (e) {}
  return t;
}
function xemMatKhau() { SpreadsheetApp.getUi().alert('Mật khẩu ghi: ' + token_()); }
function taoMatKhauMoi() {
  var t = newToken_();
  PropertiesService.getScriptProperties().setProperty('TOKEN', t);
  SpreadsheetApp.getUi().alert('Mật khẩu ghi MỚI: ' + t + '\n\nNhớ dán lại mật khẩu mới vào app (tool đồng bộ lịch phòng).');
}
function newToken_() { return Utilities.getUuid().replace(/-/g, '').slice(0, 24); }
function token_() {
  var p = PropertiesService.getScriptProperties();
  var t = p.getProperty('TOKEN');
  if (!t) { t = newToken_(); p.setProperty('TOKEN', t); }
  return t;
}

// ---------------------------------------------------------------- web app
function doGet(e) {
  return handle_(e && e.parameter ? e.parameter : {}, true);
}
function doPost(e) {
  var body = {};
  try { body = JSON.parse(e.postData.contents || '{}'); } catch (err) { return json_({ ok: false, error: 'Dữ liệu gửi lên không đúng JSON' }); }
  return handle_(body, false);
}
function handle_(p, isGet) {
  try {
    if (!p.token || String(p.token) !== token_()) return json_({ ok: false, error: 'Sai mật khẩu ghi của sheet chuẩn' });
    var action = String(p.action || (isGet ? 'snapshot' : ''));
    if (action === 'ping') return json_({ ok: true, version: VERSION, name: SpreadsheetApp.getActive().getName() });
    if (action === 'snapshot') return json_(snapshot_());
    var lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      setup_();
      if (action === 'syncBuilding') return json_(syncBuilding_(p));
      if (action === 'sourceError') return json_(sourceError_(p));
      if (action === 'markBooked') return json_(markBooked_(p));
      if (action === 'cancelBooked') return json_(cancelBooked_(p));
      if (action === 'removeBuilding') return json_(removeBuilding_(p));
      return json_({ ok: false, error: 'Không hiểu yêu cầu: ' + action });
    } finally { lock.releaseLock(); }
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

// ---------------------------------------------------------------- tiện ích bảng
function ss_() { return SpreadsheetApp.getActive(); }
function sheet_(name, header) {
  var ss = ss_();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    if (header) {
      if (sh.getMaxColumns() < header.length) sh.insertColumnsAfter(sh.getMaxColumns(), header.length - sh.getMaxColumns());
      sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold').setBackground(HEAD_BG).setFontColor(HEAD_FG);
      sh.setFrozenRows(1);
    }
  }
  return sh;
}
function rows_(sh) {
  var n = sh.getLastRow(), c = sh.getLastColumn();
  if (n < 2 || c < 1) return [];
  return sh.getRange(2, 1, n - 1, c).getValues();
}
/** Ghi lại toàn bộ thân bảng (từ hàng 2), kèm nền + ghi chú nếu có */
function writeBody_(sh, header, data, bgs, notes) {
  var old = sh.getLastRow();
  var width = header.length;
  if (sh.getMaxColumns() < width) sh.insertColumnsAfter(sh.getMaxColumns(), width - sh.getMaxColumns());
  sh.getRange(1, 1, 1, width).setValues([header]).setFontWeight('bold').setBackground(HEAD_BG).setFontColor(HEAD_FG);
  if (old > 1) {
    var clearW = Math.max(width, sh.getLastColumn());
    var rg = sh.getRange(2, 1, old - 1, clearW);
    rg.clearContent(); rg.setBackground(null); rg.clearNote();
  }
  if (!data.length) return;
  var range = sh.getRange(2, 1, data.length, width);
  range.setValues(data);
  if (bgs) range.setBackgrounds(bgs);
  if (notes) range.setNotes(notes);
}
var natural_ = function (a, b) { return String(a).localeCompare(String(b), 'vi', { numeric: true, sensitivity: 'base' }); };
function nowStr_() { return Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy HH:mm'); }
function ymKey_(y, m) { return y + '-' + (m < 10 ? '0' : '') + m; }
function daysIn_(key) { var p = key.split('-'); return new Date(+p[0], +p[1], 0).getDate(); }
function monthHeader_(key) { var h = ['Tòa', 'Mã căn']; for (var d = 1; d <= daysIn_(key); d++) h.push(d); return h; }
function curKey_() { var s = Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'yyyy-MM'); return s; }
function keyOfUnit_(b, c) { return String(b).trim() + '|' + String(c).trim(); }
/** 'yyyy-mm-dd' + i ngày -> {key:'yyyy-mm', day} */
function addDays_(iso, i) {
  var p = String(iso).split('-');
  var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + i));
  return { key: ymKey_(d.getUTCFullYear(), d.getUTCMonth() + 1), day: d.getUTCDate(), iso: d.toISOString().slice(0, 10) };
}
function isoOf_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd');
  var s = String(v || '').trim(), m;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/))) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  return '';
}
function displayDate_(iso) { var p = iso.split('-'); return p[2] + '/' + p[1] + '/' + p[0]; }
/** Ghi dạng chữ (giữ số 0 đầu mã căn, không để Google tự đổi ngày theo kiểu Mỹ) */
function txt_(v) { v = String(v == null ? '' : v); return v ? "'" + v : ''; }

// ---------------------------------------------------------------- khởi tạo
function setup_() {
  sheet_(TAB_UNITS, H_UNITS);
  sheet_(TAB_ZALO, H_ZALO);
  sheet_(TAB_SRC, H_SRC);
  var g = ss_().getSheetByName(TAB_GUIDE);
  if (!g) {
    g = ss_().insertSheet(TAB_GUIDE);
    g.getRange(1, 1, 9, 1).setValues([
      ['SHEET CHUẨN LỊCH PHÒNG — do app Milkyway Zalo Manager tự ghi'],
      ['• Căn hộ: thông tin + giá từng căn (tool đồng bộ đọc từ sheet gốc của từng tòa).'],
      ['• Lịch YYYY-MM: "x" nền đỏ = sheet gốc đã có khách; "Z" nền đỏ = khách đã cọc qua Zalo (rê chuột xem ghi chú).'],
      ['• Đặt qua Zalo: mỗi lần khách cọc qua Zalo. Muốn gỡ vết đỏ Zalo: đổi Trạng thái thành "Hủy" (lần đồng bộ sau tự gỡ).'],
      ['• Nguồn: tòa nào đọc được / lỗi.'],
      ['• KHÔNG sửa tay trang Căn hộ và Lịch: sẽ bị ghi đè. Tô lịch ở SHEET GỐC của từng tòa.'],
      ['• Khách cọc qua Zalo: nhớ tô đỏ luôn trên sheet gốc của tòa; khi sheet gốc đã đỏ, trạng thái tự thành "Đã khớp sheet gốc".'],
      ['• Menu Milkyway (trên thanh menu): xem / đổi mật khẩu ghi.'],
      ['Phiên bản script: ' + VERSION],
    ]);
    g.getRange(1, 1).setFontWeight('bold').setFontSize(13);
    g.setColumnWidth(1, 900);
  }
  var def = ss_().getSheetByName('Sheet1') || ss_().getSheetByName('Trang tính1');
  if (def && def.getLastRow() === 0 && ss_().getSheets().length > 1) ss_().deleteSheet(def);
}

// ---------------------------------------------------------------- đặt qua Zalo (sổ)
function zaloRows_() {
  var sh = sheet_(TAB_ZALO, H_ZALO);
  return rows_(sh).map(function (r, i) {
    return { row: i + 2, ref: String(r[0] || ''), at: r[1], building: String(r[2] || '').trim(), code: String(r[3] || '').trim(), checkin: isoOf_(r[4]), checkout: isoOf_(r[5]), nights: +r[6] || 0, guest: String(r[7] || ''), totalK: r[8], depositK: r[9], account: String(r[10] || ''), status: String(r[11] || '').trim(), note: String(r[12] || '') };
  });
}
/** Các đêm khách cọc qua Zalo còn hiệu lực: map "tòa|mã" -> { 'yyyy-mm': { day: ghi chú } } */
function zaloNights_(list) {
  var out = {};
  (list || zaloRows_()).forEach(function (b) {
    if (!b.checkin || !b.code || b.status === ST_CANCEL) return;
    var n = Math.max(1, Math.min(60, b.nights || 1));
    var k = keyOfUnit_(b.building, b.code);
    for (var i = 0; i < n; i++) {
      var d = addDays_(b.checkin, i);
      out[k] = out[k] || {};
      out[k][d.key] = out[k][d.key] || {};
      out[k][d.key][d.day] = 'Cọc qua Zalo: ' + (b.guest || 'khách') + (b.depositK ? ' — cọc ' + b.depositK + 'k' : '') + ' — ' + displayDate_(b.checkin) + ' → ' + displayDate_(b.checkout || addDays_(b.checkin, n).iso) + (b.account ? ' — TK ' + b.account : '') + (b.ref ? ' — mã ' + b.ref : '');
    }
  });
  return out;
}

// ---------------------------------------------------------------- tool con: ghi 1 tòa
/**
 * p = { building, source, units: [{code,type,guests,area,view,extra,priceWeek,priceWkend}],
 *       months: { 'yyyy-mm': { code: [ngày đã có khách theo sheet gốc] } } }
 */
function syncBuilding_(p) {
  var building = String(p.building || '').trim();
  if (!building) return { ok: false, error: 'Thiếu tên tòa' };
  var units = (p.units || []).filter(function (u) { return u && String(u.code || '').trim(); });
  var stamp = nowStr_();
  // 1) Căn hộ
  var shU = sheet_(TAB_UNITS, H_UNITS);
  var keep = rows_(shU).filter(function (r) { return String(r[0]).trim() && String(r[0]).trim() !== building; }).map(function (r) { return r.slice(0, H_UNITS.length); });
  units.forEach(function (u) {
    keep.push([building, String(u.code).trim(), u.type || '', u.guests || '', u.area || '', u.view || '', u.extra || '', u.priceWeek || '', u.priceWkend || '', stamp]);
  });
  keep.sort(function (a, b) { return natural_(a[0], b[0]) || natural_(a[1], b[1]); });
  keep.forEach(function (r) { r[1] = txt_(r[1]); r[9] = txt_(r[9]); });
  writeBody_(shU, H_UNITS, keep);
  // 2) Lịch từng tháng (tháng hiện tại trở đi)
  var cur = curKey_();
  var zRows = zaloRows_();
  var zn = zaloNights_(zRows);
  var months = p.months || {};
  var keys = Object.keys(months).filter(function (k) { return /^\d{4}-\d{2}$/.test(k) && k >= cur; });
  // tháng đã có trang nhưng nguồn không còn -> gỡ hàng của tòa này
  ss_().getSheets().forEach(function (sh) {
    var n = sh.getName();
    if (n.indexOf(MONTH_PREFIX) === 0) { var k = n.slice(MONTH_PREFIX.length); if (k >= cur && keys.indexOf(k) < 0) keys.push(k); }
  });
  keys.sort();
  var matched = {};
  keys.forEach(function (key) {
    var src = months[key] || null;
    var sh = sheet_(MONTH_PREFIX + key, monthHeader_(key));
    var header = monthHeader_(key);
    var nd = daysIn_(key);
    var others = rows_(sh).filter(function (r) { return String(r[0]).trim() && String(r[0]).trim() !== building; });
    var mine = src ? units.map(function (u) {
      var code = String(u.code).trim();
      var booked = {};
      (src[code] || []).forEach(function (d) { booked[+d] = 1; });
      var row = [building, code];
      for (var d = 1; d <= nd; d++) row.push(booked[d] ? 'x' : '');
      return row;
    }) : [];
    var all = others.map(function (r) { var row = r.slice(0, header.length); while (row.length < header.length) row.push(''); return row; }).concat(mine);
    all.sort(function (a, b) { return natural_(a[0], b[0]) || natural_(a[1], b[1]); });
    // vẽ: x = đỏ; đêm cọc Zalo = "Z" đỏ + ghi chú (giữ cả khi sheet gốc chưa tô)
    var bgs = [], notes = [];
    all.forEach(function (row) {
      var k = keyOfUnit_(row[0], row[1]);
      var z = (zn[k] || {})[key] || {};
      var bg = [null, null], nt = ['', ''];
      for (var d = 1; d <= nd; d++) {
        var v = String(row[d + 1] || '');
        if (v === 'Z') v = '';
        if (v === 'x') { bg.push(RED); nt.push(z[d] ? z[d] + ' (sheet gốc đã tô)' : ''); if (z[d]) matched[k + '#' + key + '-' + d] = 1; }
        else if (z[d]) { row[d + 1] = 'Z'; bg.push(RED); nt.push(z[d]); }
        else { row[d + 1] = ''; bg.push(null); nt.push(''); }
      }
      bgs.push(bg); notes.push(nt);
      row[1] = txt_(row[1]);
    });
    writeBody_(sh, header, all, bgs, notes);
    sh.setFrozenColumns(2);
  });
  // 3) Sổ Zalo: đêm cọc nào sheet gốc đã tô hết -> "Đã khớp sheet gốc"
  var shZ = sheet_(TAB_ZALO, H_ZALO);
  zRows.forEach(function (b) {
    if (b.status !== ST_DEPOSIT || b.building !== building || !b.checkin) return;
    var n = Math.max(1, b.nights || 1), all = true;
    for (var i = 0; i < n; i++) { var d = addDays_(b.checkin, i); if (!matched[keyOfUnit_(b.building, b.code) + '#' + d.key + '-' + d.day]) { all = false; break; } }
    if (all) shZ.getRange(b.row, 12).setValue(ST_MATCHED);
  });
  // 4) Nguồn
  upsertSource_(building, p.source, 'Đọc được', units.length, '');
  return { ok: true, building: building, units: units.length, months: keys.length };
}
function upsertSource_(building, source, status, count, error) {
  var sh = sheet_(TAB_SRC, H_SRC);
  var data = rows_(sh).map(function (r) { return r.slice(0, H_SRC.length); });
  var i = -1;
  for (var j = 0; j < data.length; j++) if (String(data[j][0]).trim() === building) { i = j; break; }
  var stamp = nowStr_();
  var row = i >= 0 ? data[i] : [building, '', '', '', '', ''];
  row[1] = source || row[1];
  row[2] = status;
  if (!error) { row[3] = txt_(stamp); row[4] = count; } else row[3] = txt_(String(row[3] || ''));
  row[5] = error || '';
  if (i >= 0) data[i] = row; else data.push(row);
  data.sort(function (a, b) { return natural_(a[0], b[0]); });
  writeBody_(sh, H_SRC, data);
}
function sourceError_(p) {
  var building = String(p.building || '').trim();
  if (!building) return { ok: false, error: 'Thiếu tên tòa' };
  upsertSource_(building, p.source, 'LỖI', 0, String(p.error || 'Không rõ').slice(0, 300));
  return { ok: true };
}

/** Gỡ hẳn 1 tòa khỏi sheet chuẩn (căn hộ, lịch, nguồn). Sổ "Đặt qua Zalo" giữ nguyên. */
function removeBuilding_(p) {
  var building = String(p.building || '').trim();
  if (!building) return { ok: false, error: 'Thiếu tên tòa' };
  syncBuilding_({ building: building, units: [], months: {} });
  var sh = sheet_(TAB_SRC, H_SRC);
  var data = rows_(sh).map(function (r) { return r.slice(0, H_SRC.length); }).filter(function (r) { return String(r[0]).trim() !== building; });
  data.forEach(function (r) { r[3] = txt_(r[3]); });
  writeBody_(sh, H_SRC, data);
  return { ok: true };
}

// ---------------------------------------------------------------- tool Zalo: khách đã cọc -> tô đỏ
/** p = { ref, building, code, checkin:'yyyy-mm-dd', checkout?, nights, guest, totalK, depositK, account, note } */
function markBooked_(p) {
  var building = String(p.building || '').trim(), code = String(p.code || '').trim();
  var checkin = isoOf_(p.checkin);
  var nights = Math.max(1, Math.min(60, +p.nights || 1));
  if (!building || !code || !checkin) return { ok: false, error: 'Thiếu tòa / mã căn / ngày nhận phòng' };
  var ref = String(p.ref || '').trim();
  var list = zaloRows_();
  if (ref && list.some(function (b) { return b.ref === ref; })) return { ok: true, duplicate: true };
  var checkout = isoOf_(p.checkout) || addDays_(checkin, nights).iso;
  var sh = sheet_(TAB_ZALO, H_ZALO);
  var row = [txt_(ref), txt_(nowStr_()), building, txt_(code), txt_(displayDate_(checkin)), txt_(displayDate_(checkout)), nights, p.guest || '', p.totalK || '', p.depositK || '', p.account || '', ST_DEPOSIT, p.note || ''];
  sh.getRange(sh.getLastRow() + 1, 1, 1, row.length).setValues([row]);
  // tô ngay trên trang lịch (nếu căn đã có trong lịch)
  var painted = 0, missing = [];
  var note = 'Cọc qua Zalo: ' + (p.guest || 'khách') + (p.depositK ? ' — cọc ' + p.depositK + 'k' : '') + ' — ' + displayDate_(checkin) + ' → ' + displayDate_(checkout) + (p.account ? ' — TK ' + p.account : '') + (ref ? ' — mã ' + ref : '');
  for (var i = 0; i < nights; i++) {
    var d = addDays_(checkin, i);
    var tab = ss_().getSheetByName(MONTH_PREFIX + d.key);
    if (!tab) { missing.push(displayDate_(d.iso)); continue; }
    var data = rows_(tab), r = -1;
    for (var j = 0; j < data.length; j++) if (String(data[j][0]).trim() === building && String(data[j][1]).trim() === code) { r = j + 2; break; }
    if (r < 0) { missing.push(displayDate_(d.iso)); continue; }
    var cell = tab.getRange(r, d.day + 2);
    var cur = String(cell.getValue() || '');
    if (cur !== 'x') cell.setValue('Z');
    cell.setBackground(RED).setNote(note + (cur === 'x' ? ' (sheet gốc đã tô)' : ''));
    painted++;
  }
  return { ok: true, painted: painted, missing: missing };
}

/** Khách hủy cọc (người xác nhận trả lời "hủy" trên Zalo): sổ ghi "Hủy" + gỡ ô "Z" đỏ */
function cancelBooked_(p) {
  var ref = String(p.ref || '').trim();
  if (!ref) return { ok: false, error: 'Thiếu mã đơn' };
  var b = null;
  zaloRows_().forEach(function (x) { if (x.ref === ref) b = x; });
  if (!b) return { ok: false, error: 'Không thấy đơn này trong trang "' + TAB_ZALO + '"' };
  sheet_(TAB_ZALO, H_ZALO).getRange(b.row, 12, 1, 2).setValues([[ST_CANCEL, (b.note ? b.note + ' | ' : '') + 'Hủy qua Zalo lúc ' + nowStr_()]]);
  var cleared = 0, n = Math.max(1, Math.min(60, b.nights || 1));
  for (var i = 0; i < n && b.checkin; i++) {
    var d = addDays_(b.checkin, i);
    var tab = ss_().getSheetByName(MONTH_PREFIX + d.key);
    if (!tab) continue;
    var data = rows_(tab);
    for (var j = 0; j < data.length; j++) {
      if (String(data[j][0]).trim() !== b.building || String(data[j][1]).trim() !== b.code) continue;
      var cell = tab.getRange(j + 2, d.day + 2);
      if (String(cell.getValue() || '') === 'Z') { cell.setValue('').setBackground(null).setNote(''); cleared++; }
      else cell.setNote('');
      break;
    }
  }
  return { ok: true, cleared: cleared, building: b.building, code: b.code };
}

// ---------------------------------------------------------------- tool Zalo: đọc toàn bộ
function snapshot_() {
  var ss = ss_();
  var units = rows_(sheet_(TAB_UNITS, H_UNITS)).filter(function (r) { return String(r[0]).trim() && String(r[1]).trim(); }).map(function (r) {
    return { building: String(r[0]).trim(), code: String(r[1]).trim(), type: String(r[2] || ''), guests: String(r[3] || ''), area: String(r[4] || ''), view: String(r[5] || ''), extra: String(r[6] || ''), priceWeek: String(r[7] || ''), priceWkend: String(r[8] || ''), updated: String(r[9] || '') };
  });
  var cur = curKey_();
  var months = {};
  ss.getSheets().forEach(function (sh) {
    var n = sh.getName();
    if (n.indexOf(MONTH_PREFIX) !== 0) return;
    var key = n.slice(MONTH_PREFIX.length);
    if (!/^\d{4}-\d{2}$/.test(key) || key < cur) return;
    var nd = daysIn_(key), m = {};
    rows_(sh).forEach(function (r) {
      var b = String(r[0]).trim(), c = String(r[1]).trim();
      if (!b || !c) return;
      var booked = [];
      for (var d = 1; d <= nd; d++) if (String(r[d + 1] || '') === 'x') booked.push(d);
      m[keyOfUnit_(b, c)] = booked;
    });
    months[key] = m;
  });
  var zalo = zaloRows_().filter(function (b) { return b.status !== ST_CANCEL && b.checkin; }).map(function (b) {
    return { ref: b.ref, building: b.building, code: b.code, checkin: b.checkin, nights: b.nights, guest: b.guest, status: b.status };
  });
  var sources = rows_(sheet_(TAB_SRC, H_SRC)).map(function (r) { return { building: String(r[0]), status: String(r[2]), last: String(r[3]), units: r[4], error: String(r[5] || '') }; });
  return { ok: true, version: VERSION, name: ss.getName(), at: nowStr_(), units: units, months: months, zalo: zalo, sources: sources };
}
