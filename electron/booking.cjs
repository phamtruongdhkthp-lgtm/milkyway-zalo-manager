// =====================================================================
// LỊCH PHÒNG TRỐNG cho Trợ lý AI
// Đọc file lịch đặt phòng (Google Sheet / file Excel trên Google Drive, chia sẻ "ai có link cũng xem được"),
// hiểu ô tô ĐỎ hoặc ô có ghi chữ (số khách / tên khách) = đêm đó đã có khách, rồi tóm tắt các đêm còn trống
// từ hôm nay trở đi để AI trả lời khách hỏi "còn phòng không".
// Không gửi tên khách cho AI: chỉ gửi "trống / đã có khách".
// =====================================================================
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');

const TICK_MS = 60 * 1000;             // mỗi phút xem tài khoản nào đến hạn đọc lại
const EVERY_CHOICES = [15, 30, 60, 180, 360]; // phút giữa 2 lần đọc link (chọn trong thẻ Lịch phòng)
const EVERY_DEFAULT = 15;
const everyMs = c => (EVERY_CHOICES.includes(c?.every) ? c.every : EVERY_DEFAULT) * 60000;
const FETCH_TIMEOUT = 15000;
const MAX_BYTES = 15 * 1024 * 1024;
const DOW = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

let FILE = '';
let state = {};          // uid -> { url, enabled, weekend: [5,6], lastOkAt, lastError, lastTryAt, title, units, range }
let inflight = new Map();
let timer = null;
let broadcast = () => {};
let master = null;       // tool đồng bộ sheet chuẩn (sheetsync.cjs)
const isMaster = c => c?.source === 'master';
const hasSource = c => !!(c && (isMaster(c) ? master : c.url));

function load() { try { state = JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch { state = {}; } }
function save() {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE + '.tmp', JSON.stringify(state));
    fs.renameSync(FILE + '.tmp', FILE);
  } catch (e) { console.warn('[Lịch phòng] Không lưu được:', e?.message || e); }
}
const clean = u => String(u || '').replace(/^zacc-/, '');
const cfg = uid => state[clean(uid)] || null;

// ---------------------------------------------------------------- link -> file
function fileIdOf(url) {
  const s = String(url || '').trim();
  const m = s.match(/\/d\/([a-zA-Z0-9_-]{20,})/) || s.match(/[?&]id=([a-zA-Z0-9_-]{20,})/) || s.match(/^([a-zA-Z0-9_-]{25,})$/);
  return m ? m[1] : '';
}
async function fetchBytes(url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), FETCH_TIMEOUT);
  try {
    const res = await fetch(url, { redirect: 'follow', signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) throw new Error('File quá lớn');
    return buf;
  } finally { clearTimeout(t); }
}
async function download(url) {
  const id = fileIdOf(url);
  if (!id) throw new Error('Link không đúng dạng link Google Sheet / Google Drive');
  // Google Sheet gốc: xuất ra .xlsx; file Excel tải lên Drive: tải thẳng
  const tries = [
    `https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx`,
    `https://drive.google.com/uc?export=download&id=${id}`,
  ];
  let lastErr = '';
  for (const u of tries) {
    try {
      const buf = await fetchBytes(u);
      if (buf[0] === 0x50 && buf[1] === 0x4b) return buf; // "PK" = file xlsx
      lastErr = /<html/i.test(buf.slice(0, 400).toString()) ? 'Google bắt đăng nhập — cần chia sẻ "Bất kỳ ai có đường liên kết đều xem được"' : 'Không phải file bảng tính';
    } catch (e) { lastErr = e?.name === 'AbortError' ? 'Tải quá lâu (mạng chậm?)' : (e?.message || String(e)); }
  }
  throw new Error(lastErr || 'Không tải được file');
}

// ---------------------------------------------------------------- đọc xlsx (kể cả màu ô)
const colNum = s => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
const unxml = s => String(s || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
function hexToRgb(h) { h = String(h || '').replace(/^#/, ''); if (h.length === 8) h = h.slice(2); if (!/^[0-9a-f]{6}$/i.test(h)) return null; return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); }
function applyTint([r, g, b], tint) {
  if (!tint) return [r, g, b];
  return [r, g, b].map(c => Math.round(tint < 0 ? c * (1 + tint) : c + (255 - c) * tint));
}
const INDEXED = { 2: 'FF0000', 10: 'FF0000', 53: 'FF6600', 60: '993300', 16: '800000', 25: '800000' };
function isRed(rgb) { if (!rgb) return false; const [r, g, b] = rgb; return r >= 170 && g <= 110 && b <= 110 && r - Math.max(g, b) >= 90; }

async function parseXlsx(buf) {
  const z = await JSZip.loadAsync(buf);
  const read = async p => (z.file(p) ? z.file(p).async('string') : '');
  const wb = await read('xl/workbook.xml');
  const rels = await read('xl/_rels/workbook.xml.rels');
  const relMap = {};
  for (const m of rels.matchAll(/<Relationship [^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g)) relMap[m[1]] = m[2].replace(/^\/?xl\//, '').replace(/^\//, '');
  for (const m of rels.matchAll(/<Relationship [^>]*Target="([^"]+)"[^>]*Id="([^"]+)"/g)) relMap[m[2]] = relMap[m[2]] || m[1].replace(/^\/?xl\//, '');
  const sheets = [...wb.matchAll(/<sheet [^>]*?name="([^"]+)"[^>]*?r:id="([^"]+)"[^>]*?\/?>/g)].map(m => ({ name: unxml(m[1]), path: 'xl/' + (relMap[m[2]] || ''), hidden: /state="(hidden|veryHidden)"/.test(m[0]) }));
  const ss = [...(await read('xl/sharedStrings.xml')).matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => unxml([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join('')));
  // màu theme (để hiểu ô tô bằng màu theme)
  const theme = await read('xl/theme/theme1.xml');
  const themeCols = [];
  const cs = (theme.match(/<a:clrScheme[\s\S]*?<\/a:clrScheme>/) || [''])[0];
  for (const k of ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6']) {
    const m = cs.match(new RegExp(`<a:${k}>[\\s\\S]*?(?:srgbClr val|lastClr)="([0-9A-Fa-f]{6})"`));
    themeCols.push(m ? m[1] : '');
  }
  const st = await read('xl/styles.xml');
  const colorOf = tag => {
    if (!tag) return null;
    const rgb = tag.match(/rgb="([0-9A-Fa-f]{6,8})"/), th = tag.match(/theme="(\d+)"/), ix = tag.match(/indexed="(\d+)"/), ti = tag.match(/tint="(-?[\d.]+)"/);
    let c = rgb ? hexToRgb(rgb[1]) : th ? hexToRgb(themeCols[+th[1]]) : ix ? hexToRgb(INDEXED[+ix[1]]) : null;
    return c ? applyTint(c, ti ? Number(ti[1]) : 0) : null;
  };
  const fills = [...((st.match(/<fills[\s\S]*?<\/fills>/) || [''])[0]).matchAll(/<fill>([\s\S]*?)<\/fill>/g)].map(m => {
    const pf = m[1];
    if (!/patternType="(solid|[a-zA-Z]+)"/.test(pf) || /patternType="none"/.test(pf)) return null;
    return colorOf((pf.match(/<fgColor [^>]*\/>/) || [])[0]) || colorOf((pf.match(/<bgColor [^>]*\/>/) || [])[0]);
  });
  const xfFill = [...((st.match(/<cellXfs[\s\S]*?<\/cellXfs>/) || [''])[0]).matchAll(/<xf\b([^>]*?)\/?>/g)].map(m => +((m[1].match(/fillId="(\d+)"/) || [])[1] || 0));

  const out = [];
  for (const sh of sheets) {
    if (sh.hidden) continue;
    const xml = await read(sh.path);
    if (!xml) continue;
    const cells = new Map(); // "r:c" -> { v, red }
    for (const row of xml.matchAll(/<row [^>]*?r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)) {
      const r = +row[1];
      for (const c of row[2].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const s = +((c[2].match(/ s="(\d+)"/) || [])[1] || 0);
        const t = (c[2].match(/ t="(\w+)"/) || [])[1];
        let v = ((c[3] || '').match(/<v>([\s\S]*?)<\/v>/) || [])[1] || '';
        if (t === 's') v = ss[+v] || '';
        else if (t === 'inlineStr') v = unxml([...(c[3] || '').matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join(''));
        else v = unxml(v);
        const fc = fills[xfFill[s]];
        cells.set(`${r}:${colNum(c[1])}`, { v: String(v).trim(), red: isRed(fc), fill: fc ? fc.map(x => x.toString(16).padStart(2, '0')).join('') : '' });
      }
    }
    out.push({ name: sh.name, cells, merges: [...xml.matchAll(/<mergeCell ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g)].map(m => ({ r1: +m[2], c1: colNum(m[1]), r2: +m[4], c2: colNum(m[3]) })) });
  }
  return out;
}

// ---------------------------------------------------------------- hiểu bảng lịch
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/\s+/g, ' ').trim();
function monthOf(sheet) {
  const texts = [sheet.name];
  for (const [k, c] of sheet.cells) if (+k.split(':')[0] <= 3 && c.v) texts.push(c.v);
  for (const t of texts) {
    const m = String(t).match(/(?:thang|tháng)?\s*(\d{1,2})\s*[\/\-.]\s*(20\d\d)/i);
    if (m && +m[1] >= 1 && +m[1] <= 12) return { y: +m[2], m: +m[1] };
  }
  return null;
}
function readCalendar(sheet) {
  const ym = monthOf(sheet);
  if (!ym) return null;
  const rows = new Map();
  for (const [k, c] of sheet.cells) { const [r, col] = k.split(':').map(Number); if (!rows.has(r)) rows.set(r, new Map()); rows.get(r).set(col, c); }
  // hàng ngày: có nhiều ô số 1..31 tăng dần
  let dayRow = 0, dayCols = new Map();
  for (const [r, m] of [...rows].sort((a, b) => a[0] - b[0])) {
    const cols = new Map();
    for (const [col, c] of m) { const n = Number(c.v); if (Number.isInteger(n) && n >= 1 && n <= 31) cols.set(col, n); }
    if (cols.size >= 7 && [...cols.values()].includes(1)) { dayRow = r; dayCols = cols; break; }
  }
  if (!dayRow) return null;
  const head = rows.get(dayRow);
  const firstDayCol = Math.min(...dayCols.keys());
  const findCol = (re, fallback) => { for (const [col, c] of head) if (col < firstDayCol && re.test(norm(c.v))) return col; return fallback; };
  const cCode = findCol(/^ma|can ho|so phong|phong$/, 1);
  const cType = findCol(/loai/, 0);
  const cView = findCol(/view|huong/, 0);
  const cWeek = findCol(/ngay thuong|thuong/, 0);
  const cWkend = findCol(/cuoi tuan|t7|thu 7/, 0);
  const cBuild = findCol(/^toa\b|^toa nha|^building/, 0);
  // Các cột thông tin khác bên trái cột ngày (tiện ích, đồ dùng, ghi chú căn...) -> đưa nguyên cho AI tham khảo
  const used = new Set([cCode, cType, cView, cWeek, cWkend, cBuild].filter(Boolean));
  const extraCols = [...head].filter(([col, c]) => col < firstDayCol && !used.has(col) && c.v && c.v.length <= 40).map(([col, c]) => [col, c.v.replace(/\s+/g, ' ').trim()]);
  const daysInMonth = new Date(ym.y, ym.m, 0).getDate();
  const units = [];
  for (const [r, m] of [...rows].sort((a, b) => a[0] - b[0])) {
    if (r <= dayRow) continue;
    const code = (m.get(cCode)?.v || '').replace(/\s+/g, ' ').trim();
    if (!code || code.length > 40 || /^(note|ghi chu|o trong|chu thich|luu y)/.test(norm(code))) continue;
    const booked = [], free = [];
    for (const [col, d] of dayCols) {
      if (d > daysInMonth) continue;
      const c = m.get(col);
      (c && (c.red || c.v) ? booked : free).push(d);
    }
    if (!booked.length && !free.length) continue;
    const val = col => (col ? (m.get(col)?.v || '').replace(/\s+/g, ' ').trim() : '');
    const extras = extraCols.map(([col, h]) => [h, val(col).slice(0, 300)]).filter(([, v]) => v);
    units.push({ code, type: val(cType), view: val(cView), building: val(cBuild), extras, priceWeek: val(cWeek), priceWkend: val(cWkend), booked: booked.sort((a, b) => a - b), free: free.sort((a, b) => a - b) });
  }
  if (!units.length) return null;
  return { y: ym.y, m: ym.m, units };
}

// ---------------------------------------------------------------- tóm tắt cho AI
const vnNow = () => { const d = new Date(Date.now() + 7 * 3600000); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() }; };
const dateKey = (y, m, d) => y * 10000 + m * 100 + d;
const dowOf = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();
// Giá trong lịch là giá gốc (nghìn đồng: 550 = 550k; số >= 100000 hiểu là đồng). Cộng thêm tiền công để ra giá báo khách.
const baseK = v => { const n = Number(String(v ?? '').replace(/[^\d.]/g, '')); return !n ? 0 : n >= 100000 ? Math.round(n / 1000) : n; };
const fmtK = n => (n >= 1000 ? `${(n / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 3 })} triệu` : `${n}k`);
const num = v => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= 0 && n <= 100000 ? n : 0; };
/** Tiền cộng thêm (nghìn đồng) cho 1 căn: riêng căn đó nếu có, không thì theo mức chung */
function markupOf(c, code) {
  const mk = c.markup || {};
  const own = mk.units?.[code];
  const pick = k => (own && own[k] !== undefined && own[k] !== null && own[k] !== '' ? num(own[k]) : num(mk[k]));
  return { week: pick('week'), wkend: pick('wkend') };
}
/** Giá báo khách (nghìn đồng) = giá gốc + tiền công; 0 nếu lịch không ghi giá */
function finalPrices(c, u) {
  const m = markupOf(c, u.code);
  const bw = baseK(u.priceWeek), be = baseK(u.priceWkend) || bw;
  return { week: bw ? bw + m.week : 0, wkend: be ? be + m.wkend : 0, baseWeek: bw, baseWkend: be, addWeek: m.week, addWkend: m.wkend };
}
function ranges(list, y, m) {
  const out = []; let i = 0;
  while (i < list.length) {
    let j = i;
    while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++;
    const a = list[i], b = list[j], mm = String(m).padStart(2, '0');
    out.push(a === b ? `${a}/${mm} (${DOW[dowOf(y, m, a)]})` : `${a}–${b}/${mm} (${DOW[dowOf(y, m, a)]}–${DOW[dowOf(y, m, b)]})`);
    i = j + 1;
  }
  return out.join(', ');
}
// ---------------------------------------------------------------- vị trí căn (không lộ mã căn)
// Mã kiểu A1504: chữ = tòa, 2 số tiếp = tầng, 2 số cuối = số căn. Tên tòa thật lấy từ cột "Tòa"/"Tòa nhà" nếu có.
function locationOf(u) {
  const m = String(u.code || '').match(/^([A-Za-z]{1,3})[-\s.]?(\d{1,2})(\d{2})$/);
  const b = String(u.building || '').trim();
  // Có tên tòa nhà (vd "À La Carte") + chữ đầu mã căn (B) -> "tòa B À La Carte"; chỉ có 1 trong 2 thì dùng cái đó
  const block = m ? `tòa ${m[1].toUpperCase()}` : '';
  const named = b ? b.replace(/^t[oò]a\s+/i, '') : '';
  const building = named && block ? `${block} ${named}` : named ? `tòa ${named}` : block;
  const floor = m ? `tầng ${parseInt(m[2], 10)}` : '';
  return [floor, building].filter(Boolean).join(' ');
}
const hideCodes = c => c.hideCode !== false;
/** Tên gọi căn khi nói với khách (thay cho mã căn) */
function aliasOf(u) {
  const loc = locationOf(u);
  const type = String(u.type || '').split(/[-—,(]/)[0].trim();
  return ['căn', type, loc].filter(Boolean).join(' ');
}

// ---------------------------------------------------------------- Tết Âm lịch
// Mùng 1 Tết theo Dương lịch (Việt Nam)
const TET_DAY1 = { 2026: [2, 17], 2027: [2, 6], 2028: [1, 26], 2029: [2, 13], 2030: [2, 3], 2031: [1, 23], 2032: [2, 11], 2033: [1, 31], 2034: [2, 19], 2035: [2, 8], 2036: [1, 28] };
const tetCfg = c => ({ add: num(c.tet?.add), before: Math.min(10, num(c.tet?.before ?? 1)), last: Math.max(1, Math.min(15, num(c.tet?.last ?? 5) || 5)) });
const dm = ms => { const d = new Date(ms); return `${d.getUTCDate()}/${d.getUTCMonth() + 1}/${d.getUTCFullYear()}`; };
/** Các khoảng đêm Tết sắp tới (trong 14 tháng): [{ from, to (ms UTC), label }] */
function tetRanges(c, nowMs = Date.now()) {
  const t = tetCfg(c);
  const today = Date.UTC(new Date(nowMs + 7 * 3600000).getUTCFullYear(), new Date(nowMs + 7 * 3600000).getUTCMonth(), new Date(nowMs + 7 * 3600000).getUTCDate());
  const out = [];
  for (const [y, [m, d]] of Object.entries(TET_DAY1)) {
    const day1 = Date.UTC(+y, m - 1, d);
    const from = day1 - t.before * 86400000, to = day1 + (t.last - 1) * 86400000;
    if (to < today || from > today + 430 * 86400000) continue;
    out.push({ from, to, year: +y, label: `đêm ${dm(from)} (${t.before ? (t.before === 1 ? 'giao thừa' : `${t.before} ngày trước mùng 1`) : 'mùng 1'}) đến hết đêm ${dm(to)} (mùng ${t.last} Tết)` });
  }
  return out;
}

// Cách gọi tòa nhà + tên viết tắt khách hay dùng (vd "À La Carte" -> alc, a la carte, alacarte)
const noMark = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
function nicknames(name) {
  const plain = noMark(name).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const words = plain.split(' ').filter(Boolean);
  const out = new Set([plain, words.join('')]);
  if (words.length > 1) out.add(words.map(w => w[0]).join(''));
  out.delete(''); out.delete(String(name).toLowerCase());
  return [...out];
}
function buildingNote(names) {
  const list = names.map(n => {
    const nick = nicknames(n);
    return `"${n}"${nick.length ? ` (khách có thể viết: ${nick.map(x => `"${x}"`).join(', ')}, "tòa ${nick[nick.length - 1]}", "nhà ${nick[0]}"...)` : ''}`;
  }).join('; ');
  return [
    `TÒA NHÀ: ${list}. Đây là tòa nhà ĐÃ XÂY XONG, đang cho thuê — KHÔNG gọi là "dự án". Nói với khách: "tòa ${names[0]}", hoặc chỉ tên "${names[0]}".`,
    'Bên trong có các block gọi là tòa A, tòa B... (chữ đầu mã căn): nói "tòa B" hoặc "tòa B ${names[0]}"; không nói "tòa B thuộc dự án...".'.replace('${names[0]}', names[0]),
    'Khách gọi tòa nhà bằng tên viết tắt, không dấu, sai chính tả hoặc đọc lái (vd "alc", "alacac", "a la cac", "la carte") thì tự hiểu là tòa có tên gần giống nhất. Không chắc khách nói tòa nào (vd tên không giống tòa nào ở trên) thì hỏi lại 1 câu ngắn, không đoán bừa.',
  ].join('\n');
}

function buildText(c, cals) {
  const now = vnNow(), today = dateKey(now.y, now.m, now.d);
  const wk = (c.weekend && c.weekend.length ? c.weekend : [5, 6]).map(i => ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'][i]).join(', ');
  const months = cals.filter(cal => dateKey(cal.y, cal.m, new Date(cal.y, cal.m, 0).getDate()) >= today).sort((a, b) => a.y * 12 + a.m - (b.y * 12 + b.m));
  if (!months.length) return '';
  const byUnit = new Map();
  for (const cal of months) {
    for (const u of cal.units) {
      const cur = byUnit.get(u.code) || { ...u, parts: [] };
      const fut = d => dateKey(cal.y, cal.m, d) >= today;
      cur.parts.push({ y: cal.y, m: cal.m, free: u.free.filter(fut), booked: u.booked.filter(fut) });
      byUnit.set(u.code, cur);
    }
  }
  const last = months[months.length - 1];
  const lastDay = new Date(last.y, last.m, 0).getDate();
  const lines = [
    `Cập nhật tự động lúc ${new Date(c.lastOkAt + 7 * 3600000).toISOString().slice(11, 16)} ngày ${new Date(c.lastOkAt + 7 * 3600000).toISOString().slice(0, 10).split('-').reverse().join('/')} từ lịch đặt phòng${c.title ? ` "${c.title}"` : ''}.`,
    `Lịch có dữ liệu từ hôm nay ${now.d}/${now.m}/${now.y} đến hết ${lastDay}/${last.m}/${last.y}. Ngày ngoài khoảng này: CHƯA CÓ LỊCH.`,
    `Mỗi ngày = 1 đêm nhận phòng ngày đó. Giá tính theo đêm (k = nghìn đồng), là GIÁ BÁO KHÁCH đã đầy đủ — báo đúng con số này, không cộng trừ gì thêm. Giá cuối tuần áp dụng cho đêm ${wk}; các đêm khác tính giá ngày thường.`,
  ];
  const tet = tetCfg(c);
  if (tet.add) for (const r of tetRanges(c)) lines.push(`TẾT ÂM LỊCH ${r.year}: các ${r.label} — mỗi đêm trong khoảng này CỘNG THÊM ${fmtK(tet.add)}/đêm vào giá đêm đó (mọi căn).`);
  if (hideCodes(c)) lines.push('Chữ trong ngoặc vuông [mã ...] là MÃ NỘI BỘ: KHÔNG BAO GIỜ nói mã này với khách; với khách chỉ gọi căn bằng tên gọi ghi sau "gọi khách là". Ghi mã nội bộ trong handoff_reason và mục booking để chủ tài khoản biết.');
  const names = [...new Set([...byUnit.values()].map(u => String(u.building || '').trim()).filter(Boolean))];
  if (names.length) lines.push(buildingNote(names));
  lines.push('');
  for (const u of byUnit.values()) {
    const fp = finalPrices(c, u);
    const loc = locationOf(u);
    const info = [u.type, !hideCodes(c) && loc, u.building && `ở tòa nhà ${u.building}`, u.view && `view ${u.view}`, (fp.week || fp.wkend) && `giá ${fp.week ? fmtK(fp.week) : '?'} ngày thường / ${fp.wkend ? fmtK(fp.wkend) : '?'} cuối tuần`].filter(Boolean).join(' — ');
    lines.push(hideCodes(c) ? `Căn [mã ${u.code}] gọi khách là "${aliasOf(u)}"${info ? ' — ' + info : ''}` : `Căn ${u.code}${info ? ' — ' + info : ''}`);
    if (u.extras?.length) lines.push(`  Thông tin thêm: ${u.extras.map(([h, v]) => `${h}: ${v}`).join('; ')}`);
    const fr = u.parts.map(p => p.free.length ? ranges(p.free, p.y, p.m) : '').filter(Boolean).join(', ');
    const bk = u.parts.map(p => p.booked.length ? ranges(p.booked, p.y, p.m) : '').filter(Boolean).join(', ');
    lines.push(`  Còn trống: ${fr || 'không còn đêm nào'}`);
    lines.push(`  Đã có khách: ${bk || 'chưa có'}`);
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------- sheet chuẩn -> lịch
/** Ngày khách cọc qua Zalo (chưa hủy) -> { 'tòa|mã': { 'yyyy-mm': Set(ngày) } } */
function zaloNights(list) {
  const out = {};
  for (const z of list || []) {
    const p = String(z.checkin || '').split('-').map(Number);
    if (p.length !== 3 || !z.code) continue;
    const n = Math.max(1, Math.min(60, Number(z.nights) || 1));
    for (let i = 0; i < n; i++) {
      const d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + i));
      const k = `${z.building}|${z.code}`, mk = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      ((out[k] = out[k] || {})[mk] = out[k][mk] || new Set()).add(d.getUTCDate());
    }
  }
  return out;
}
function snapshotToCals(data) {
  const units = Array.isArray(data?.units) ? data.units : [];
  const count = {};
  for (const u of units) count[u.code] = (count[u.code] || 0) + 1;
  // mã trùng giữa các tòa -> mã nội bộ kèm tên tòa
  const internal = u => (count[u.code] > 1 ? `${u.code} (${u.building})` : u.code);
  const codeMap = {};
  for (const u of units) codeMap[internal(u)] = { building: u.building, code: u.code };
  const zn = zaloNights(data?.zalo);
  const cals = [];
  for (const [key, mo] of Object.entries(data?.months || {}).sort()) {
    const [y, m] = key.split('-').map(Number);
    const nd = new Date(y, m, 0).getDate();
    const list = [];
    for (const u of units) {
      const k = `${u.building}|${u.code}`;
      if (!mo[k]) continue; // căn chưa có trong lịch tháng này
      const bk = new Set((mo[k] || []).map(Number));
      for (const d of zn[k]?.[key] || []) bk.add(d);
      const booked = [], free = [];
      for (let d = 1; d <= nd; d++) (bk.has(d) ? booked : free).push(d);
      const extras = [['Số người chuẩn', u.guests], ['Diện tích', u.area], ['Thông tin thêm', u.extra]].filter(([, v]) => String(v || '').trim()).map(([h, v]) => [h, String(v).slice(0, 300)]);
      list.push({ code: internal(u), type: u.type || '', view: u.view || '', building: u.building || '', extras, priceWeek: u.priceWeek || '', priceWkend: u.priceWkend || '', booked, free });
    }
    if (list.length) cals.push({ y, m, units: list });
  }
  return { cals, codeMap };
}

// ---------------------------------------------------------------- tải + lưu
async function refresh(uid, { fresh = false } = {}) {
  uid = clean(uid);
  const c = cfg(uid);
  if (!hasSource(c)) throw new Error(isMaster(c) ? 'Chưa cài sheet chuẩn' : 'Chưa dán link lịch phòng');
  if (inflight.has(uid)) return inflight.get(uid);
  const p = (async () => {
    c.lastTryAt = Date.now();
    try {
      if (isMaster(c)) {
        const data = await master.snapshot(fresh ? 0 : 60000);
        const { cals, codeMap } = snapshotToCals(data);
        if (!cals.length) throw new Error('Sheet chuẩn chưa có lịch tháng này (mở "Đồng bộ sheet chuẩn" để thêm tòa)');
        c.cals = cals; c.codeMap = codeMap; c.title = String(data.name || 'Sheet chuẩn').slice(0, 120);
      } else {
        const buf = await download(c.url);
        const sheets = await parseXlsx(buf);
        const cals = sheets.map(readCalendar).filter(Boolean);
        if (!cals.length) throw new Error('Không tìm thấy bảng lịch (cần có tháng/năm, hàng ngày 1–31 và cột mã căn)');
        c.cals = cals; c.codeMap = null; c.title = sheets.map(s => s.name).join(', ').slice(0, 120);
      }
      c.lastOkAt = Date.now(); c.lastError = '';
      delete c.text;
      console.log(`[Lịch phòng] ${uid}: ${c.cals.reduce((n, x) => n + x.units.length, 0)} căn, ${c.cals.length} tháng`);
    } catch (e) {
      c.lastError = e?.message || String(e);
      console.warn(`[Lịch phòng] ${uid}: ${c.lastError}`);
    }
    save();
    try { broadcast('booking:update', { uid }); } catch {}
    return view(uid);
  })();
  inflight.set(uid, p);
  try { return await p; } finally { inflight.delete(uid); }
}

/** Đoạn "lịch phòng trống" đưa cho AI (tải lại nếu cũ). Trả '' nếu tài khoản không dùng lịch. */
async function textFor(uid, ctx = {}) {
  uid = clean(uid);
  const c = cfg(uid);
  if (!c?.enabled || !hasSource(c)) return '';
  if (Date.now() - (c.lastOkAt || 0) > everyMs(c) && Date.now() - (c.lastTryAt || 0) > 60000) {
    await Promise.race([refresh(uid).catch(() => {}), new Promise(r => setTimeout(r, 12000))]);
  }
  if (!c.cals?.length) return '';
  let t = buildText(c, withHolds(uid, c, c.cals, ctx.threadKey));
  if (!t) return 'Lịch đặt phòng đã hết hạn (không còn tháng nào từ hôm nay trở đi). Khách hỏi phòng trống: nói sẽ kiểm tra lại, handoff = true.';
  if (Date.now() - c.lastOkAt > Math.max(6 * 3600000, 2 * everyMs(c))) t =`CHÚ Ý: lịch này đã ${Math.round((Date.now() - c.lastOkAt) / 3600000)} giờ chưa cập nhật được (lỗi: ${c.lastError || 'không rõ'}) -> có thể không còn chính xác, khi khách muốn đặt hãy handoff = true.\n` + t;
  return t;
}

/** Danh sách căn (mới nhất theo mã) kèm giá gốc / tiền công / giá báo khách cho màn hình cài đặt */
function unitList(c) {
  const by = new Map();
  for (const cal of [...(c.cals || [])].sort((a, b) => a.y * 12 + a.m - (b.y * 12 + b.m))) for (const u of cal.units) by.set(u.code, u);
  return [...by.values()].map(u => ({ code: u.code, type: u.type || '', ...finalPrices(c, u), own: c.markup?.units?.[u.code] || null }));
}
function view(uid) {
  const c = cfg(uid);
  if (!c) return { url: '', source: 'link', masterReady: !!master?.configured?.(), enabled: false, weekend: [5, 6] };
  return {
    url: c.url || '', source: isMaster(c) ? 'master' : 'link', masterReady: !!master?.configured?.(), enabled: !!c.enabled, weekend: c.weekend || [5, 6], every: everyMs(c) / 60000,
    lastOkAt: c.lastOkAt || 0, lastError: c.lastError || '', lastTryAt: c.lastTryAt || 0, title: c.title || '',
    units: (c.cals || []).reduce((n, x) => n + x.units.length, 0), months: (c.cals || []).map(x => `${x.m}/${x.y}`),
    preview: c.cals?.length ? buildText(c, c.cals) : '',
    markup: { week: num(c.markup?.week), wkend: num(c.markup?.wkend), units: c.markup?.units || {} },
    unitList: unitList(c),
    hideCode: hideCodes(c),
    tet: tetCfg(c), tetRanges: tetRanges(c).map(r => r.label),
    process: String(c.process || ''),
    confirmers: Array.isArray(c.confirmers) ? c.confirmers : [],
    billHold: String(c.billHold || DEFAULT_BILL_HOLD),
    confirmTemplate: String(c.confirmTemplate || DEFAULT_CONFIRM),
    alertZalo: c.alertZalo !== false,
  };
}

// ---------------------------------------------------------------- chốt phòng / đặt cọc
const DEFAULT_BILL_HOLD = 'Bạn chờ mình chút để mình kiểm tra nhé.';
const DEFAULT_CONFIRM = 'Bên mình đã nhận được cọc rồi nhé, hẹn bạn ngày {ngay_nhan} tại {toa_nha}. Bạn nhớ mang theo CCCD và gửi lại lễ tân khi nhận phòng nhé. Cảm ơn bạn và chúc bạn có chuyến đi vui vẻ.';
/** Quy trình chốt phòng (chữ chủ tài khoản soạn) — chỉ khi đang dùng lịch */
function processFor(uid) {
  const c = cfg(uid);
  if (!c?.enabled || !hasSource(c)) return '';
  return String(c.process || '').trim();
}
/** Mã căn -> tên gọi với khách (để app thay nếu AI lỡ viết mã căn) */
function unitAliases(uid) {
  const c = cfg(uid);
  if (!c?.cals?.length || !hideCodes(c)) return [];
  const by = new Map();
  for (const cal of c.cals) for (const u of cal.units) by.set(u.code, u);
  return [...by.values()].map(u => ({ code: u.code, alias: aliasOf(u), location: locationOf(u), type: u.type || '' }));
}
function confirmCfg(uid) {
  const c = cfg(uid) || {};
  return {
    confirmers: (Array.isArray(c.confirmers) ? c.confirmers : []).filter(x => x && x.uid),
    billHold: String(c.billHold || DEFAULT_BILL_HOLD),
    confirmTemplate: String(c.confirmTemplate || DEFAULT_CONFIRM),
    alertZalo: c.alertZalo !== false,
  };
}
function isConfirmer(uid, threadId) {
  return confirmCfg(uid).confirmers.some(x => String(x.uid) === String(threadId));
}
async function setConfig(uid, patch = {}) {
  uid = clean(uid);
  const c = state[uid] || (state[uid] = { enabled: true, weekend: [5, 6] });
  let urlChanged = false;
  if (patch.url !== undefined) {
    const url = String(patch.url || '').trim();
    if (url && !fileIdOf(url)) throw new Error('Link không đúng dạng link Google Sheet / Google Drive');
    urlChanged = url !== c.url;
    c.url = url;
    if (urlChanged) { c.cals = null; c.lastOkAt = 0; c.lastError = ''; c.title = ''; }
  }
  if (patch.enabled !== undefined) c.enabled = !!patch.enabled;
  if (patch.source !== undefined) {
    const src = patch.source === 'master' ? 'master' : 'link';
    if (src === 'master' && !master?.configured?.()) throw new Error('Chưa cài sheet chuẩn: mở "Đồng bộ sheet chuẩn" để dán link ứng dụng web + mật khẩu ghi trước');
    if (src !== (c.source || 'link')) { urlChanged = true; c.cals = null; c.lastOkAt = 0; c.lastError = ''; c.title = ''; }
    c.source = src;
  }
  delete c.text;
  if (patch.markup && typeof patch.markup === 'object') {
    const mk = patch.markup, units = {};
    for (const [code, v] of Object.entries(mk.units || {})) {
      if (!v || typeof v !== 'object') continue;
      const o = {};
      for (const k of ['week', 'wkend']) if (v[k] !== undefined && v[k] !== null && v[k] !== '') o[k] = num(v[k]);
      if (Object.keys(o).length) units[String(code).slice(0, 40)] = o;
    }
    c.markup = { week: num(mk.week), wkend: num(mk.wkend), units };
  }
  if (patch.every !== undefined) { const e = Number(patch.every); if (!EVERY_CHOICES.includes(e)) throw new Error('Thời gian đọc lại không hợp lệ'); c.every = e; }
  if (patch.hideCode !== undefined) c.hideCode = !!patch.hideCode;
  if (patch.alertZalo !== undefined) c.alertZalo = !!patch.alertZalo;
  if (patch.process !== undefined) c.process = String(patch.process || '').slice(0, 12000);
  if (patch.billHold !== undefined) c.billHold = String(patch.billHold || '').trim().slice(0, 500);
  if (patch.confirmTemplate !== undefined) c.confirmTemplate = String(patch.confirmTemplate || '').trim().slice(0, 1500);
  if (Array.isArray(patch.confirmers)) c.confirmers = patch.confirmers.filter(x => x && /^\d{3,25}$/.test(String(x.uid))).slice(0, 20).map(x => ({ uid: String(x.uid), name: String(x.name || '').slice(0, 80) }));
  if (patch.tet && typeof patch.tet === 'object') { const o = tetCfg(c), p = patch.tet, has = k => p[k] !== undefined && p[k] !== null && p[k] !== ''; c.tet = { add: has('add') ? num(p.add) : o.add, before: Math.min(10, has('before') ? num(p.before) : o.before), last: Math.max(1, Math.min(15, (has('last') ? num(p.last) : o.last) || 5)) }; }
  if (Array.isArray(patch.weekend)) c.weekend = [...new Set(patch.weekend.map(Number).filter(n => n >= 0 && n <= 6))];
  save();
  if (hasSource(c) && (urlChanged || !c.cals)) return refresh(uid);
  return view(uid);
}

// ---------------------------------------------------------------- khách đã cọc -> tô đỏ sheet chuẩn
const parseDMY = s => { const m = String(s || '').match(/(\d{1,2})\s*[\/.-]\s*(\d{1,2})(?:\s*[\/.-]\s*(\d{2,4}))?/); if (!m) return null; let y = m[3] ? +m[3] : vnNow().y; if (y < 100) y += 2000; if (!m[3] && +m[2] < vnNow().m - 2) y++; const d = new Date(Date.UTC(y, +m[2] - 1, +m[1])); return d.getUTCMonth() === +m[2] - 1 ? d : null; };
const isoOf = d => d.toISOString().slice(0, 10);
function resolveUnit(c, b) {
  const map = c.codeMap || {};
  const code = String(b.unit_code || '').trim();
  if (map[code]) return map[code];
  const nb = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/^toa (nha )?/, '').replace(/\s+/g, ' ').trim();
  let list = Object.values(map).filter(v => code && v.code.toLowerCase() === code.toLowerCase());
  if (list.length > 1 && b.building) list = list.filter(v => nb(v.building) === nb(b.building) || nb(b.building).includes(nb(v.building)));
  return list.length === 1 ? list[0] : null;
}
/** Người xác nhận báo đã nhận cọc -> ghi sổ + tô đỏ trên sheet chuẩn. null = tài khoản không dùng sheet chuẩn */
async function markBooked(uid, dep, account = '') {
  uid = clean(uid);
  const c = cfg(uid);
  if (!isMaster(c) || !master?.configured?.()) return null;
  const b = dep?.booking || {};
  const u = resolveUnit(c, b);
  if (!u) return { ok: false, error: `không rõ căn "${b.unit_code || b.unit_name || '?'}" trên sheet chuẩn` };
  const ci = parseDMY(b.checkin);
  if (!ci) return { ok: false, error: `không rõ ngày nhận phòng "${b.checkin || '?'}"` };
  const co = parseDMY(b.checkout);
  const nights = Number(b.nights) > 0 ? Math.min(60, Number(b.nights)) : co && co > ci ? Math.round((co - ci) / 86400000) : 1;
  try {
    const r = await master.markBooked({ ref: String(dep.id || ''), building: u.building, code: u.code, checkin: isoOf(ci), checkout: co && co > ci ? isoOf(co) : '', nights, guest: String(dep.name || '').slice(0, 80), totalK: Number(b.total_k) || '', depositK: Number(b.deposit_k) || '', account: String(account || uid).slice(0, 80) });
    // mọi tài khoản dùng sheet chuẩn đọc lại ngay để không bán trùng
    for (const [id, x] of Object.entries(state)) if (isMaster(x) && x.enabled) { x.lastOkAt = 0; refresh(id).catch(() => {}); }
    return { ok: true, building: u.building, code: u.code, checkin: isoOf(ci), nights, painted: r.painted || 0, missing: r.missing || [], duplicate: !!r.duplicate };
  } catch (e) {
    return { ok: false, error: e?.message || String(e), building: u.building, code: u.code };
  }
}
/** Khách hủy cọc (người xác nhận trả lời "hủy") -> sổ "Đặt qua Zalo" ghi Hủy + gỡ ô Z đỏ. null = không dùng sheet chuẩn */
async function cancelBooked(uid, dep) {
  uid = clean(uid);
  const c = cfg(uid);
  if (!isMaster(c) || !master?.configured?.()) return null;
  try {
    const r = await master.cancelBooked({ ref: String(dep?.id || '') });
    if (!r?.ok) return { ok: false, error: r?.error || 'Sheet chuẩn không hủy được' };
    for (const [id, x] of Object.entries(state)) if (isMaster(x) && x.enabled) { x.lastOkAt = 0; refresh(id).catch(() => {}); }
    return { ok: true, cleared: r.cleared || 0, building: r.building || '', code: r.code || '' };
  } catch (e) { return { ok: false, error: e?.message || String(e) }; }
}

// ---------------------------------------------------------------- chống trùng phòng
// Khách đang được gửi số tài khoản / đã gửi bill mà chưa xác nhận -> căn đó coi như ĐÃ CÓ KHÁCH với khách khác
// (holdProvider do autoreply cung cấp: [{ uid, master, key: 'tòa|mã', thread, days: ['yyyy-mm-dd'] }])
let holdProvider = null;
function setHoldProvider(fn) { holdProvider = fn; }
const calKey = (c, u) => {
  if (!isMaster(c)) return `|${String(u.code).toLowerCase()}`;
  const m = c.codeMap?.[u.code];
  return m ? `${m.building}|${m.code}` : `${u.building || ''}|${u.code}`;
};
function nightsOf(b) {
  const ci = parseDMY(b?.checkin);
  if (!ci) return null;
  const co = parseDMY(b?.checkout);
  const n = Number(b?.nights) > 0 ? Math.min(60, Number(b.nights)) : co && co > ci ? Math.min(60, Math.round((co - ci) / 86400000)) : 1;
  return Array.from({ length: n }, (_, i) => isoOf(new Date(ci.getTime() + i * 86400000)));
}
/** Căn + các đêm của 1 đơn (để giữ chỗ / kiểm tra trùng). null nếu không xác định được */
function holdKeyFor(uid, b) {
  const c = cfg(uid);
  if (!c?.enabled || !hasSource(c) || !c.cals?.length || !b?.unit_code) return null;
  let key = '';
  if (isMaster(c)) { const u = resolveUnit(c, b); if (u) key = `${u.building}|${u.code}`; }
  else if (c.cals.some(cal => cal.units.some(u => String(u.code).toLowerCase() === String(b.unit_code).toLowerCase()))) key = `|${String(b.unit_code).toLowerCase()}`;
  const days = key && nightsOf(b);
  return days ? { key, master: isMaster(c), days } : null;
}
function holdsFor(uid, c, exceptThread) {
  let list = [];
  try { list = holdProvider ? holdProvider() || [] : []; } catch { list = []; }
  return list.filter(h => h && h.key && h.thread !== exceptThread && (isMaster(c) ? h.master : !h.master && String(h.uid) === String(uid)));
}
function withHolds(uid, c, cals, exceptThread) {
  const hs = holdsFor(uid, c, exceptThread);
  if (!hs.length) return cals;
  const map = new Map();
  for (const h of hs) for (const iso of h.days) { const [y, m, d] = iso.split('-').map(Number); (map.get(h.key) || map.set(h.key, new Set()).get(h.key)).add(`${y}-${m}-${d}`); }
  return cals.map(cal => ({ ...cal, units: cal.units.map(u => {
    const s = map.get(calKey(c, u));
    const extra = s ? u.free.filter(d => s.has(`${cal.y}-${cal.m}-${d}`)) : [];
    return extra.length ? { ...u, free: u.free.filter(d => !extra.includes(d)), booked: [...u.booked, ...extra].sort((a, b) => a - b) } : u;
  }) }));
}
/**
 * Ngay trước khi gửi số tài khoản: đọc lại lịch MỚI NHẤT (sheet chuẩn: đọc lại cả sheet gốc của tòa) + các khách khác đang giữ chỗ.
 * Trả { key, booked: ['dd/mm'], held: ['dd/mm'], fresh } hoặc null nếu không xác định được căn/ngày.
 */
async function checkFree(uid, b, exceptThread, { waitMs = 25000 } = {}) {
  uid = clean(uid);
  const c = cfg(uid);
  let hk = holdKeyFor(uid, b);
  if (!hk) return null;
  const t0 = Date.now();
  const work = (async () => {
    if (isMaster(c) && master?.syncBuilding) await master.syncBuilding(hk.key.split('|')[0], 3 * 60000).catch(() => {});
    await refresh(uid, { fresh: true }).catch(() => {});
  })();
  await Promise.race([work, new Promise(r => setTimeout(r, waitMs))]);
  hk = holdKeyFor(uid, b) || hk;
  const dm = iso => iso.split('-').slice(1).reverse().map(Number).join('/');
  const booked = [], held = [];
  const hs = holdsFor(uid, c, exceptThread).filter(h => h.key === hk.key);
  for (const iso of hk.days) {
    const [y, m, d] = iso.split('-').map(Number);
    const cal = (c.cals || []).find(x => x.y === y && x.m === m);
    const u = cal?.units.find(x => calKey(c, x) === hk.key);
    if (u?.booked.includes(d)) booked.push(dm(iso));
    else if (hs.some(h => h.days.includes(iso))) held.push(dm(iso));
  }
  return { key: hk.key, booked, held, fresh: (c.lastOkAt || 0) >= t0 };
}

function usesMaster(uid) { const c = cfg(uid); return isMaster(c) && !!master?.configured?.(); }
function setMaster(m) { master = m; }

function init(storageRoot, deps = {}) {
  FILE = path.join(storageRoot, 'data', 'booking_calendars.json');
  broadcast = deps.broadcast || (() => {});
  load();
  clearInterval(timer);
  timer = setInterval(() => {
    const now = Date.now();
    for (const [uid, c] of Object.entries(state)) {
      if (!c.enabled || !hasSource(c)) continue;
      const last = Math.max(c.lastOkAt || 0, c.lastTryAt || 0);
      // lần trước lỗi -> thử lại sau 5 phút (không chờ hết chu kỳ dài)
      const wait = c.lastError ? Math.min(everyMs(c), 5 * 60000) : everyMs(c);
      if (now - last >= wait) refresh(uid).catch(() => {});
    }
  }, TICK_MS);
}

module.exports = { init, view, setConfig, refresh, textFor, processFor, unitAliases, confirmCfg, isConfirmer, markBooked, cancelBooked, checkFree, holdKeyFor, setHoldProvider, usesMaster, setMaster, download, parseXlsx, norm, monthOf, readCalendar, aliasOf, locationOf, _internal: { snapshotToCals, zaloNights, resolveUnit, parseDMY, withHolds, nightsOf, locationOf, aliasOf, tetRanges, finalPrices, markupOf, baseK, parseXlsx, readCalendar, buildText, fileIdOf, isRed, state: () => state } };
