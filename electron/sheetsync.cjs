/**
 * Tool đồng bộ SHEET CHUẨN lịch phòng
 * - Mỗi tòa 1 link sheet gốc (bố cục mỗi tòa một kiểu). Đọc theo "tự nhận" (bố cục quen thuộc: căn theo hàng, ngày 1..31 theo cột)
 *   hoặc theo CÔNG THỨC do AI học từ mẫu sheet (POST /api/ai/sheet-recipe).
 * - Ghi kết quả vào sheet chuẩn qua Apps Script (sheet-chuan/MilkywaySheetChuan.gs): syncBuilding / sourceError / removeBuilding.
 * - Tool Zalo đọc lại sheet chuẩn (snapshot) và báo cọc (markBooked) qua cùng link ứng dụng web.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const EVERY_CHOICES = [15, 30, 60, 180, 360];
const EVERY_DEFAULT = 30;
const HEARTBEAT_MS = 6 * 3600000;   // ghi lại dù không đổi, để trang Nguồn thấy "đọc lần cuối"
const MAX_UNITS = 2000;
const TIMEOUT = 60000;

let FILE = '';
let state = { webAppUrl: '', token: '', viewUrl: '', every: EVERY_DEFAULT, sources: [], master: {} };
let D = {};                  // { booking, license, broadcast }
let timer = null;
const running = new Map();   // id -> promise
let snapCache = null;        // { at, data }
let snapInflight = null;

function load() {
  try { state = { ...state, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch {}
  if (!Array.isArray(state.sources)) state.sources = [];
  state.master = state.master || {};
}
function save() {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE + '.tmp', JSON.stringify(state));
    fs.renameSync(FILE + '.tmp', FILE);
  } catch (e) { console.warn('[Sheet chuẩn] Không lưu được:', e?.message || e); }
}
const emit = () => { try { D.broadcast?.('sheetsync:update', {}); } catch {} };
const everyMs = () => (EVERY_CHOICES.includes(state.every) ? state.every : EVERY_DEFAULT) * 60000;
const newId = () => crypto.randomBytes(6).toString('hex');
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/\s+/g, ' ').trim();
const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const pad = n => String(n).padStart(2, '0');
const ymKey = (y, m) => `${y}-${pad(m)}`;
const vnNow = () => { const d = new Date(Date.now() + 7 * 3600000); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() }; };
const curKey = () => { const n = vnNow(); return ymKey(n.y, n.m); };
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

// ---------------------------------------------------------------- sheet chuẩn (Apps Script)
function webAppOk(u) { return /^https:\/\/script\.google(usercontent)?\.com\/.+/.test(String(u || '').trim()); }
async function call(action, body = {}, { get = false, url = state.webAppUrl, token = state.token } = {}) {
  if (!url || !token) throw new Error('Chưa cài link ứng dụng web + mật khẩu ghi của sheet chuẩn');
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT);
  try {
    const res = get
      ? await fetch(`${url}${url.includes('?') ? '&' : '?'}action=${encodeURIComponent(action)}&token=${encodeURIComponent(token)}`, { redirect: 'follow', signal: ctl.signal })
      : await fetch(url, { method: 'POST', redirect: 'follow', signal: ctl.signal, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ ...body, action, token }) });
    const txt = await res.text();
    let j = null;
    try { j = JSON.parse(txt); } catch {}
    if (!j) {
      if (/accounts\.google\.com|ServiceLogin|<html/i.test(txt)) throw new Error('Link ứng dụng web chưa mở cho "Bất kỳ ai" (Triển khai lại: Ai có quyền truy cập = Bất kỳ ai)');
      throw new Error(`Sheet chuẩn trả về lỗi (HTTP ${res.status})`);
    }
    if (!j.ok) throw new Error(j.error || 'Sheet chuẩn báo lỗi');
    return j;
  } catch (e) {
    if (e?.name === 'AbortError') throw new Error('Sheet chuẩn phản hồi quá lâu');
    throw e;
  } finally { clearTimeout(t); }
}

// ---------------------------------------------------------------- đọc ô
const colNum = s => [...String(s || '').toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
const colName = n => { let s = ''; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };
/** Ô gộp: chép giá trị + màu ô đầu sang cả vùng (lịch hay gộp tên khách qua nhiều ngày) */
function expandMerges(sheet) {
  if (sheet._expanded) return sheet;
  for (const g of sheet.merges || []) {
    const top = sheet.cells.get(`${g.r1}:${g.c1}`);
    if (!top) continue;
    if ((g.r2 - g.r1 + 1) * (g.c2 - g.c1 + 1) > 2000) continue;
    for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) {
      if (r === g.r1 && c === g.c1) continue;
      const cur = sheet.cells.get(`${r}:${c}`);
      if (!cur || (!cur.v && !cur.red && !cur.fill)) sheet.cells.set(`${r}:${c}`, { ...top, merged: true });
    }
  }
  sheet._expanded = true;
  return sheet;
}
const cellOf = (sheet, r, c) => sheet.cells.get(`${r}:${c}`) || { v: '', red: false, fill: '' };
const valOf = (sheet, r, col) => (col ? clip(cellOf(sheet, r, colNum(col)).v, 300) : '');
function maxRC(sheet) { let R = 0, C = 0; for (const k of sheet.cells.keys()) { const [r, c] = k.split(':').map(Number); if (r > R) R = r; if (c > C) C = c; } return { R, C }; }
const whiteish = hex => { if (!/^[0-9a-f]{6}$/i.test(hex || '')) return true; const v = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16)); return v.every(x => x >= 235); };
function isBooked(c, rule, values) {
  const v = String(c.v || '').trim();
  switch (rule) {
    case 'red': return !!c.red;
    case 'any_value': return !!v;
    case 'any_fill': return !!c.red || !whiteish(c.fill);
    case 'values': return !!v && values.some(x => norm(v) === x || (x.length >= 3 && norm(v).includes(x)));
    default: return !!c.red || !!v;
  }
}
// Ngày: số Excel (46000), dd/mm/yyyy, yyyy-mm-dd, dd/mm (năm suy ra)
function excelDate(n) { const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() }; }
function guessYear(m) { const n = vnNow(); return m < n.m - 3 ? n.y + 1 : m > n.m + 8 ? n.y - 1 : n.y; }
function parseDate(v) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  if (/^\d{5}(\.\d+)?$/.test(s)) { const n = Number(s); if (n > 30000 && n < 80000) return excelDate(n); }
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return { y: +m[1], m: +m[2], d: +m[3] };
  m = s.match(/(\d{1,2})\s*[/.-]\s*(\d{1,2})(?:\s*[/.-]\s*(\d{2,4}))?/);
  if (m && +m[2] >= 1 && +m[2] <= 12 && +m[1] >= 1 && +m[1] <= 31) { let y = m[3] ? +m[3] : guessYear(+m[2]); if (y < 100) y += 2000; return { y, m: +m[2], d: +m[1] }; }
  return null;
}
/** Tháng/năm trong 1 đoạn chữ: "T12/2026", "Tháng 12 - 2026", "12-2026", "2026-12", "Tháng 12", "T1" */
function parseMonth(v) {
  const s = norm(v);
  if (!s) return null;
  if (/^\d{5}(\.\d+)?$/.test(s)) { const n = Number(s); if (n > 30000 && n < 80000) { const d = excelDate(n); return { y: d.y, m: d.m }; } }
  let m = s.match(/(20\d\d)\s*[-/.]\s*(\d{1,2})(?!\d)/);
  if (m && +m[2] >= 1 && +m[2] <= 12) return { y: +m[1], m: +m[2] };
  m = s.match(/(?:^|[^\d])(\d{1,2})\s*[-/.]\s*(20\d\d)/) || s.match(/(?:thang|t)\s*(\d{1,2})\D+(20\d\d)/);
  if (m && +m[1] >= 1 && +m[1] <= 12) return { y: +m[2], m: +m[1] };
  m = s.match(/(?:thang|^t)\s*(\d{1,2})(?!\d)/);
  if (m && +m[1] >= 1 && +m[1] <= 12) return { y: guessYear(+m[1]), m: +m[1] };
  return null;
}
const SKIP_CODE = /^(note|ghi chu|o trong|chu thich|luu y|tong|total|cong)/;
const codeOk = code => code && code.length <= 40 && !SKIP_CODE.test(norm(code)) && /[0-9a-z]/i.test(norm(code));

// ---------------------------------------------------------------- kết quả đọc
function newResult() { return { units: new Map(), months: {} }; }
function addUnit(res, code, info = {}) {
  const cur = res.units.get(code) || { code };
  for (const [k, v] of Object.entries(info)) if (v && !cur[k]) cur[k] = v;
  res.units.set(code, cur);
  if (res.units.size > MAX_UNITS) throw new Error(`Sheet có hơn ${MAX_UNITS} căn — kiểm tra lại công thức đọc`);
}
function addMonth(res, y, m) { const k = ymKey(y, m); res.months[k] = res.months[k] || {}; return res.months[k]; }
function addBooked(res, code, y, m, d) {
  if (d < 1 || d > daysIn(y, m)) return;
  const mo = addMonth(res, y, m);
  (mo[code] = mo[code] || new Set()).add(d);
}
function finish(res) {
  const cur = curKey();
  const units = [...res.units.values()].map(u => ({ code: u.code, type: clip(u.type, 80), guests: clip(u.guests, 20), area: clip(u.area, 30), view: clip(u.view, 80), extra: clip(u.extra, 500), priceWeek: clip(u.priceWeek, 20), priceWkend: clip(u.priceWkend, 20) }));
  const months = {};
  for (const [k, mo] of Object.entries(res.months).sort()) {
    if (k < cur) continue;
    months[k] = {};
    for (const [code, set] of Object.entries(mo)) if (set.size) months[k][code] = [...set].sort((a, b) => a - b);
  }
  return { units: units.sort((a, b) => a.code.localeCompare(b.code, 'vi', { numeric: true })), months };
}

// ---------------------------------------------------------------- đọc kiểu "tự nhận" (dùng bộ đọc lịch sẵn có)
function readAuto(sheets) {
  const B = D.booking;
  const res = newResult();
  let any = false;
  for (const sh of sheets) {
    const cal = B.readCalendar(expandMerges(sh));
    if (!cal) continue;
    any = true;
    addMonth(res, cal.y, cal.m);
    for (const u of cal.units) {
      const info = { type: u.type, view: u.view, priceWeek: u.priceWeek, priceWkend: u.priceWkend };
      const rest = [];
      for (const [h, v] of u.extras || []) {
        const n = norm(h);
        if (!info.guests && /so nguoi|so khach|nguoi o|toi da|suc chua/.test(n)) info.guests = v;
        else if (!info.area && /dien tich|m2|\bdt\b/.test(n)) info.area = v;
        else rest.push(`${h}: ${v}`);
      }
      info.extra = rest.join('; ');
      addUnit(res, u.code, info);
      for (const d of u.booked) addBooked(res, u.code, cal.y, cal.m, d);
    }
  }
  if (!any) throw new Error('Không tự nhận ra bố cục lịch (cần tháng/năm, hàng ngày 1–31 và cột mã căn) — bấm "AI học cách đọc"');
  return finish(res);
}

// ---------------------------------------------------------------- đọc theo công thức AI
function pickSheets(sheets, recipe) {
  const want = (recipe.sheets || []).map(norm).filter(Boolean);
  if (!want.length) return sheets;
  const got = sheets.filter(s => want.includes(norm(s.name)));
  // trang tháng mới (vd T1/2027) chưa có lúc học: nhận trang cùng kiểu tên có tháng
  const monthly = want.some(w => parseMonth(w));
  if (monthly) for (const s of sheets) if (!got.includes(s) && parseMonth(s.name)) got.push(s);
  return got;
}
function monthFor(sheet, recipe) {
  if (recipe.month_source === 'fixed' && /^\d{4}-\d{2}$/.test(recipe.fixed_month)) { const [y, m] = recipe.fixed_month.split('-').map(Number); return { y, m }; }
  if (recipe.month_source === 'cell' && recipe.month_cell) {
    const mm = recipe.month_cell.match(/^([A-Z]+)(\d+)$/);
    const v = mm ? cellOf(sheet, +mm[2], colNum(mm[1])).v : '';
    const r = parseMonth(v) || (parseDate(v) && { y: parseDate(v).y, m: parseDate(v).m });
    if (r) return r;
  }
  return parseMonth(sheet.name) || D.booking.monthOf(sheet);
}
function readRecipe(sheets, recipe) {
  const res = newResult();
  const rule = recipe.booked_rule || 'red_or_value';
  const values = (recipe.booked_values || []).map(norm).filter(Boolean);
  const list = pickSheets(sheets, recipe);
  if (!list.length) throw new Error('Không thấy trang lịch nào như lúc AI học (tên trang đã đổi?) — bấm "AI học lại"');
  const info = (sh, r) => ({
    type: valOf(sh, r, recipe.type_col), guests: valOf(sh, r, recipe.guests_col), area: valOf(sh, r, recipe.area_col), view: valOf(sh, r, recipe.view_col),
    priceWeek: valOf(sh, r, recipe.price_week_col), priceWkend: valOf(sh, r, recipe.price_wkend_col),
    extra: (recipe.extra_cols || []).map(c => { const h = valOf(sh, recipe.header_row, c); const v = valOf(sh, r, c); return v ? (h ? `${h}: ${v}` : v) : ''; }).filter(Boolean).join('; '),
  });
  let problems = 0;
  for (const sh0 of list) {
    const sh = expandMerges(sh0);
    const { R } = maxRC(sh);
    const ym = recipe.day_axis === 'date' && recipe.month_source === 'header_dates' ? null : monthFor(sh, recipe);
    const dayOf = v => {
      if (recipe.day_axis === 'date' || recipe.month_source === 'header_dates') { const d = parseDate(v); return d || null; }
      const n = Number(String(v).trim().match(/^\d{1,2}/)?.[0]);
      return ym && n >= 1 && n <= 31 ? { y: ym.y, m: ym.m, d: n } : null;
    };
    if (recipe.layout === 'units_rows') {
      const c1 = colNum(recipe.day_col_from), c2 = colNum(recipe.day_col_to) || maxRC(sh).C;
      const days = [];
      for (let c = c1; c1 && c <= c2; c++) { const d = dayOf(cellOf(sh, recipe.header_row, c).v); if (d) days.push([c, d]); }
      if (days.length < 7) { problems++; continue; }
      for (const [, d] of days) addMonth(res, d.y, d.m);
      for (let r = Math.max(recipe.first_row, recipe.header_row + 1); r <= R; r++) {
        const code = valOf(sh, r, recipe.code_col);
        if (!codeOk(code)) continue;
        addUnit(res, code, info(sh, r));
        for (const [c, d] of days) if (isBooked(cellOf(sh, r, c), rule, values)) addBooked(res, code, d.y, d.m, d.d);
      }
    } else if (recipe.layout === 'units_cols') {
      const c1 = colNum(recipe.unit_col_from), c2 = colNum(recipe.unit_col_to) || maxRC(sh).C;
      const units = [];
      for (let c = c1; c1 && c <= c2; c++) { const code = clip(cellOf(sh, recipe.header_row, c).v, 40); if (codeOk(code)) units.push([c, code]); }
      if (!units.length) { problems++; continue; }
      for (const [, code] of units) addUnit(res, code, {});
      let rows = 0;
      for (let r = Math.max(recipe.first_row, recipe.header_row + 1); r <= R; r++) {
        const d = dayOf(cellOf(sh, r, colNum(recipe.date_col)).v);
        if (!d) continue;
        rows++; addMonth(res, d.y, d.m);
        for (const [c, code] of units) if (isBooked(cellOf(sh, r, c), rule, values)) addBooked(res, code, d.y, d.m, d.d);
      }
      if (rows < 7) problems++;
    } else if (recipe.layout === 'booking_list') {
      const now = vnNow();
      let maxKey = ymKey(now.m === 12 ? now.y + 1 : now.y, now.m === 12 ? 1 : now.m + 1);
      for (let r = Math.max(recipe.first_row, recipe.header_row + 1); r <= R; r++) {
        const code = valOf(sh, r, recipe.code_col);
        if (!codeOk(code)) continue;
        addUnit(res, code, info(sh, r));
        const a = parseDate(cellOf(sh, r, colNum(recipe.checkin_col)).v), b = parseDate(cellOf(sh, r, colNum(recipe.checkout_col)).v);
        if (!a) continue;
        const from = Date.UTC(a.y, a.m - 1, a.d), to = b ? Date.UTC(b.y, b.m - 1, b.d) : from + 86400000;
        for (let t = from; t < to && t - from < 62 * 86400000; t += 86400000) {
          const d = new Date(t); addBooked(res, code, d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
          const k = ymKey(d.getUTCFullYear(), d.getUTCMonth() + 1); if (k > maxKey) maxKey = k;
        }
      }
      // danh sách đặt phòng phủ từ tháng này đến tháng xa nhất có khách
      let [y, m] = curKey().split('-').map(Number);
      for (let i = 0; i < 24 && ymKey(y, m) <= maxKey; i++) { addMonth(res, y, m); m++; if (m > 12) { m = 1; y++; } }
    } else throw new Error('Công thức chưa rõ bố cục — bấm "AI học lại"');
  }
  if (!res.units.size) throw new Error(problems ? 'Bố cục sheet gốc đã đổi so với lúc AI học — bấm "AI học lại"' : 'Không đọc được căn nào theo công thức');
  return finish(res);
}

// ---------------------------------------------------------------- mẫu lưới ô cho AI học
function gridSample(sheets) {
  const out = [];
  let total = 0;
  for (const sh of sheets.slice(0, 8)) {
    const { R, C } = maxRC(sh);
    const mergeAt = new Map((sh.merges || []).map(g => [`${g.r1}:${g.c1}`, `${colName(g.c2)}${g.r2}`]));
    const lines = [`### Trang "${sh.name}" (${R} hàng × ${C} cột)`];
    const rows = Math.min(R, out.length ? 18 : 40), cols = Math.min(C, 70);
    for (let r = 1; r <= rows; r++) {
      const parts = [];
      for (let c = 1; c <= cols; c++) {
        const x = sh.cells.get(`${r}:${c}`);
        if (!x) continue;
        let v = clip(x.v, 40);
        if (/^\d{5}(\.\d+)?$/.test(v) && +v > 30000 && +v < 80000) { const d = excelDate(+v); v += `(=${pad(d.d)}/${pad(d.m)}/${d.y})`; }
        const mk = (x.red ? '{đỏ}' : !whiteish(x.fill) ? `{nền #${x.fill}}` : '') + (mergeAt.has(`${r}:${c}`) ? `{gộp đến ${mergeAt.get(`${r}:${c}`)}}` : '');
        if (!v && !mk) continue;
        parts.push(`${colName(c)}=${v}${mk}`);
      }
      if (parts.length) lines.push(`R${r}: ${parts.join(' | ')}`);
    }
    const block = lines.join('\n');
    if (total + block.length > 55000) { out.push(`### Trang "${sh.name}" (bỏ bớt vì dài)`); continue; }
    total += block.length; out.push(block);
  }
  return out.join('\n\n');
}

// ---------------------------------------------------------------- nguồn (từng tòa)
const srcOf = id => state.sources.find(s => s.id === id);
const hashOf = o => crypto.createHash('sha1').update(JSON.stringify(o)).digest('hex');
async function readSource(src, recipe = src.recipe) {
  const buf = await D.booking.download(src.url);
  const sheets = await D.booking.parseXlsx(buf);
  const data = recipe ? readRecipe(sheets, recipe) : readAuto(sheets);
  return { data, sheets };
}
function summary(data) {
  const months = Object.entries(data.months).map(([k, mo]) => ({ key: k, booked: Object.values(mo).reduce((n, d) => n + d.length, 0) }));
  return { units: data.units.length, months, sample: data.units.slice(0, 30).map(u => ({ ...u, booked: Object.fromEntries(Object.entries(data.months).map(([k, mo]) => [k, (mo[u.code] || []).join(',')]).filter(([, v]) => v)) })) };
}
async function syncSource(id, { force = false } = {}) {
  if (running.has(id)) return running.get(id);
  const p = (async () => {
    const src = srcOf(id);
    if (!src) throw new Error('Không thấy tòa này');
    src.lastTryAt = Date.now(); src.status = 'Đang đọc…'; emit();
    try {
      const { data } = await readSource(src);
      const h = hashOf(data);
      if (force || h !== src.hash || Date.now() - (src.lastPushAt || 0) > HEARTBEAT_MS) {
        await call('syncBuilding', { building: src.building, source: src.url, units: data.units, months: data.months });
        src.hash = h; src.lastPushAt = Date.now();
        snapCache = null;
      }
      src.units = data.units.length; src.months = Object.keys(data.months);
      src.lastOkAt = Date.now(); src.lastError = ''; src.status = 'OK';
    } catch (e) {
      src.lastError = e?.message || String(e); src.status = 'Lỗi';
      if (state.webAppUrl && state.token && !/sheet chuẩn|ứng dụng web/i.test(src.lastError)) await call('sourceError', { building: src.building, source: src.url, error: src.lastError }).catch(() => {});
      console.warn(`[Sheet chuẩn] ${src.building}: ${src.lastError}`);
    }
    save(); emit();
    return view();
  })();
  running.set(id, p);
  try { return await p; } finally { running.delete(id); }
}
async function syncAll(force = false) {
  for (const s of state.sources) if (s.enabled !== false) await syncSource(s.id, { force }).catch(() => {});
  state.lastAllAt = Date.now(); save();
  return view();
}

// ---------------------------------------------------------------- dùng từ giao diện
function view() {
  return {
    webAppUrl: state.webAppUrl, hasToken: !!state.token, viewUrl: state.viewUrl, every: everyMs() / 60000, everyChoices: EVERY_CHOICES,
    master: state.master,
    sources: state.sources.map(s => ({
      id: s.id, building: s.building, url: s.url, enabled: s.enabled !== false, mode: s.recipe ? 'ai' : 'auto', explain: s.recipe?.explain || '',
      status: running.has(s.id) ? 'Đang đọc…' : s.status || 'Chưa đọc', lastOkAt: s.lastOkAt || 0, lastTryAt: s.lastTryAt || 0, lastError: s.lastError || '', units: s.units || 0, months: s.months || [],
    })),
  };
}
async function setConfig(p = {}) {
  const next = { ...state };
  if (p.webAppUrl !== undefined) { const u = String(p.webAppUrl || '').trim(); if (u && !webAppOk(u)) throw new Error('Link ứng dụng web phải dạng https://script.google.com/macros/s/.../exec'); next.webAppUrl = u; }
  if (p.token !== undefined && String(p.token).trim()) next.token = String(p.token).trim().slice(0, 100);
  if (p.viewUrl !== undefined) next.viewUrl = String(p.viewUrl || '').trim().slice(0, 300);
  if (p.every !== undefined) { const e = Number(p.every); if (!EVERY_CHOICES.includes(e)) throw new Error('Thời gian đọc lại không hợp lệ'); next.every = e; }
  if ((p.webAppUrl !== undefined || p.token !== undefined) && next.webAppUrl && next.token) {
    const r = await call('ping', {}, { url: next.webAppUrl, token: next.token });
    next.master = { ok: true, name: r.name || '', at: Date.now() };
  }
  state = next; snapCache = null;
  save(); emit();
  return view();
}
const validName = b => { const s = clip(b, 80); if (!s) throw new Error('Nhập tên tòa'); return s; };
async function addSource({ building, url }) {
  building = validName(building);
  if (!D.booking._internal.fileIdOf(url)) throw new Error('Link không đúng dạng link Google Sheet / Google Drive');
  if (state.sources.some(s => norm(s.building) === norm(building))) throw new Error('Đã có tòa tên này');
  const src = { id: newId(), building, url: String(url).trim(), recipe: null, enabled: true, status: 'Chưa đọc' };
  state.sources.push(src); save(); emit();
  return { id: src.id, ...(await preview(src.id).catch(e => ({ error: e.message }))) };
}
async function updateSource(id, p = {}) {
  const src = srcOf(id); if (!src) throw new Error('Không thấy tòa này');
  if (p.url !== undefined) { if (!D.booking._internal.fileIdOf(p.url)) throw new Error('Link không đúng dạng link Google Sheet / Google Drive'); src.url = String(p.url).trim(); src.hash = ''; }
  if (p.enabled !== undefined) src.enabled = !!p.enabled;
  save(); emit(); return view();
}
async function removeSource(id) {
  const src = srcOf(id); if (!src) return view();
  if (state.webAppUrl && state.token) await call('removeBuilding', { building: src.building });
  state.sources = state.sources.filter(s => s.id !== id); snapCache = null;
  save(); emit(); return view();
}
/** Xem trước kết quả đọc (không ghi sheet chuẩn). recipe: undefined = công thức đang dùng; null = tự nhận */
async function preview(id, recipe) {
  const src = srcOf(id); if (!src) throw new Error('Không thấy tòa này');
  const { data } = await readSource(src, recipe === undefined ? src.recipe : recipe);
  return { ok: true, ...summary(data) };
}
/** AI học bố cục -> công thức + xem trước (chưa lưu) */
async function learn(id, hint = '') {
  const src = srcOf(id); if (!src) throw new Error('Không thấy tòa này');
  const sheets = await D.booking.parseXlsx(await D.booking.download(src.url));
  const grid = gridSample(sheets);
  const res = await D.license.aiApi('/api/ai/sheet-recipe', { building: src.building, hint: clip(hint, 1000), grid }, 150000);
  const r = res?.data || {};
  if (!r.ok || !r.recipe) throw new Error(r.error || (res?.httpStatus === 404 ? 'Máy chủ chưa có chức năng AI học sheet' : 'AI không trả về công thức'));
  let pv;
  try { pv = { ok: true, ...summary(readRecipe(sheets, r.recipe)) }; } catch (e) { pv = { ok: false, error: e.message }; }
  return { recipe: r.recipe, preview: pv };
}
async function useRecipe(id, recipe) {
  const src = srcOf(id); if (!src) throw new Error('Không thấy tòa này');
  src.recipe = recipe && typeof recipe === 'object' ? recipe : null;
  src.hash = '';
  save();
  return syncSource(id, { force: true });
}

// ---------------------------------------------------------------- tool Zalo dùng
function configured() { return !!(state.webAppUrl && state.token); }
/** Đọc toàn bộ sheet chuẩn (có bộ nhớ đệm maxAgeMs) */
async function snapshot(maxAgeMs = 5 * 60000) {
  if (!configured()) throw new Error('Chưa cài sheet chuẩn (mở "Đồng bộ sheet chuẩn")');
  if (snapCache && Date.now() - snapCache.at < maxAgeMs) return snapCache.data;
  if (snapInflight) return snapInflight;
  snapInflight = (async () => {
    try {
      const data = await call('snapshot', {}, { get: true });
      snapCache = { at: Date.now(), data };
      state.master = { ...state.master, ok: true, name: data.name || state.master.name, lastReadAt: Date.now(), error: '' };
      return data;
    } catch (e) {
      state.master = { ...state.master, ok: false, error: e?.message || String(e) };
      if (snapCache) return snapCache.data; // lỗi mạng: dùng bản cũ
      throw e;
    } finally { snapInflight = null; save(); }
  })();
  return snapInflight;
}
async function markBooked(p) {
  const r = await call('markBooked', p);
  snapCache = null;
  return r;
}
async function cancelBooked(p) {
  let r;
  try { r = await call('cancelBooked', p); } catch (e) {
    if (/hiểu yêu cầu/i.test(e?.message || '')) throw new Error('Apps Script của sheet chuẩn là bản cũ, chưa có chức năng hủy: dán lại mã mới rồi Triển khai → Quản lý bản triển khai → Phiên bản mới');
    throw e;
  }
  snapCache = null;
  return r;
}
/** Đọc lại ngay sheet gốc của 1 tòa (nếu lần đọc trước đã quá maxAgeMs) — dùng trước khi chốt phòng */
async function syncBuilding(building, maxAgeMs = 3 * 60000) {
  const src = (state.sources || []).find(s => norm(s.building) === norm(building));
  if (!src || src.enabled === false || !configured()) return null;
  if (Date.now() - (src.lastOkAt || 0) < maxAgeMs) return null;
  await syncSource(src.id);
  return true;
}

function init(storageRoot, deps = {}) {
  FILE = path.join(storageRoot, 'data', 'sheet_sync.json');
  D = deps;
  load();
  clearInterval(timer);
  timer = setInterval(() => {
    if (!configured()) return;
    const now = Date.now();
    for (const s of state.sources) {
      if (s.enabled === false || running.has(s.id)) continue;
      const last = Math.max(s.lastOkAt || 0, s.lastTryAt || 0);
      const wait = s.lastError ? Math.min(everyMs(), 10 * 60000) : everyMs();
      if (now - last >= wait) { syncSource(s.id).catch(() => {}); break; } // mỗi phút 1 tòa: không dồn tải
    }
  }, 60000);
}

module.exports = { init, view, setConfig, addSource, updateSource, removeSource, preview, learn, useRecipe, syncSource, syncAll, snapshot, markBooked, cancelBooked, syncBuilding, configured, _internal: { readAuto, readRecipe, gridSample, parseDate, parseMonth, isBooked, expandMerges, finish, state: () => state } };
