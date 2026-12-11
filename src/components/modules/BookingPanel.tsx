import React, { useCallback, useEffect, useState } from 'react';
import { CalendarDays, Loader2, RefreshCw, Save, CheckCircle2, AlertTriangle, Link2, ExternalLink } from 'lucide-react';
import { BookingProcess, type ProcessView } from './BookingProcess';

// Lịch phòng trống cho Trợ lý AI (electron/booking.cjs): dán link Google Sheet / file Excel trên Drive
type Markup = { week: number; wkend: number; units: Record<string, { week?: number; wkend?: number }> };
type UnitRow = { code: string; type: string; week: number; wkend: number; baseWeek: number; baseWkend: number; addWeek: number; addWkend: number; own: { week?: number; wkend?: number } | null };
const EVERY = [[15, '15 phút'], [30, '30 phút'], [60, '1 tiếng'], [180, '3 tiếng'], [360, '6 tiếng']] as const;
type BookingView = { url: string; source?: 'link' | 'master'; masterReady?: boolean; enabled: boolean; weekend: number[]; every?: number; lastOkAt: number; lastError: string; lastTryAt: number; title: string; units: number; months: string[]; preview: string; markup?: Markup; unitList?: UnitRow[] } & ProcessView;
const k = (n: number) => (n ? (n >= 1000 ? `${(n / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 3 })} triệu` : `${n}k`) : '—');

/** Tiền công cộng thêm vào giá gốc trong lịch -> giá AI báo khách */
function MarkupEditor({ v, busy, onSave }: { v: BookingView; busy: boolean; onSave: (m: Markup) => void }) {
  const toStr = (n: any) => (n === undefined || n === null || n === '' ? '' : String(n));
  const init = () => ({
    week: toStr(v.markup?.week || ''), wkend: toStr(v.markup?.wkend || ''),
    units: Object.fromEntries(Object.entries(v.markup?.units || {}).map(([c, o]) => [c, { week: toStr(o.week), wkend: toStr(o.wkend) }])) as Record<string, { week: string; wkend: string }>,
  });
  const [f, setF] = useState(init);
  const saved = JSON.stringify(init());
  useEffect(() => { setF(init()); }, [saved]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify(f) !== saved;
  const n = (s: string) => Math.max(0, Math.round(Number(s) || 0));
  const add = (code: string, key: 'week' | 'wkend') => { const o = f.units[code]?.[key]; return o !== undefined && o !== '' ? n(o) : n(f[key]); };
  const setUnit = (code: string, key: 'week' | 'wkend', val: string) =>
    setF(p => ({ ...p, units: { ...p.units, [code]: { week: p.units[code]?.week ?? '', wkend: p.units[code]?.wkend ?? '', [key]: val.replace(/[^\d]/g, '') } } }));
  const save = () => {
    const units: Markup['units'] = {};
    for (const [c, o] of Object.entries(f.units)) {
      const u: { week?: number; wkend?: number } = {};
      if (o.week !== '') u.week = n(o.week);
      if (o.wkend !== '') u.wkend = n(o.wkend);
      if (Object.keys(u).length) units[c] = u;
    }
    onSave({ week: n(f.week), wkend: n(f.wkend), units });
  };
  const inp = 'w-20 bg-slate-950 border border-white/15 rounded px-2 py-1 text-sm text-white text-right placeholder:text-slate-600';
  const rows = v.unitList || [];
  return (
    <div className="rounded-xl border border-[#D4AF37]/30 bg-[#D4AF37]/5 p-4 space-y-3">
      <div className="text-sm font-semibold text-[#F5E08F]">Tiền công cộng thêm vào giá</div>
      <div className="text-xs text-slate-300">
        Giá trong lịch là <b>giá gốc</b>. App cộng thêm số tiền anh/chị điền dưới đây (đơn vị <b>nghìn đồng</b>, ví dụ 150 = 150k) rồi AI chỉ báo khách <b>giá tổng</b>. AI không bao giờ thấy giá gốc.
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-slate-200">
        <label className="flex items-center gap-2">Mọi căn — đêm ngày thường: +
          <input className={inp} inputMode="numeric" value={f.week} placeholder="0" onChange={e => setF(p => ({ ...p, week: e.target.value.replace(/[^\d]/g, '') }))} />k
        </label>
        <label className="flex items-center gap-2">đêm cuối tuần: +
          <input className={inp} inputMode="numeric" value={f.wkend} placeholder="0" onChange={e => setF(p => ({ ...p, wkend: e.target.value.replace(/[^\d]/g, '') }))} />k
        </label>
      </div>
      {rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-slate-200">
            <thead className="text-slate-400">
              <tr className="text-left">
                <th className="py-1 pr-3 font-medium">Căn</th>
                <th className="py-1 pr-3 font-medium">Giá gốc (thường / cuối tuần)</th>
                <th className="py-1 pr-3 font-medium">Cộng riêng căn này (để trống = theo mức chung)</th>
                <th className="py-1 font-medium">Giá báo khách</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(u => {
                const aw = add(u.code, 'week'), ae = add(u.code, 'wkend');
                return (
                  <tr key={u.code} className="border-t border-white/5">
                    <td className="py-1.5 pr-3"><b>{u.code}</b> <span className="text-slate-400">{u.type}</span></td>
                    <td className="py-1.5 pr-3">{k(u.baseWeek)} / {k(u.baseWkend)}</td>
                    <td className="py-1.5 pr-3 whitespace-nowrap">
                      +<input className={`${inp} w-16 mx-1`} inputMode="numeric" value={f.units[u.code]?.week ?? ''} placeholder={f.week || '0'} onChange={e => setUnit(u.code, 'week', e.target.value)} />
                      / +<input className={`${inp} w-16 mx-1`} inputMode="numeric" value={f.units[u.code]?.wkend ?? ''} placeholder={f.wkend || '0'} onChange={e => setUnit(u.code, 'wkend', e.target.value)} />k
                    </td>
                    <td className="py-1.5 font-semibold text-emerald-300 whitespace-nowrap">{u.baseWeek ? k(u.baseWeek + aw) : '—'} / {u.baseWkend ? k(u.baseWkend + ae) : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex gap-2">
        <button onClick={save} disabled={!dirty || busy}
          className="flex items-center gap-2 px-4 py-1.5 rounded-lg bg-[#D4AF37] hover:bg-[#e6c14a] disabled:opacity-50 text-black font-bold text-sm cursor-pointer">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Lưu tiền công
        </button>
        {dirty && <button onClick={() => setF(init())} className="px-3 py-1.5 rounded-lg border border-white/15 text-slate-300 text-sm cursor-pointer hover:bg-white/5">Huỷ</button>}
      </div>
    </div>
  );
}

const api = () => (window as any).electronAPI;
const DAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const fmt = (t: number) => (t ? new Date(t).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : '');

export function BookingPanel({ uid }: { uid: string }) {
  const [v, setV] = useState<BookingView | null>(null);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    const r = await api()?.bookingGet?.(uid);
    if (r?.ok) { setV(r); setUrl(u => (u && u !== r.url ? u : r.url)); }
  }, [uid]);
  useEffect(() => { setV(null); setUrl(''); setErr(''); load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, [load]);

  const run = async (key: string, fn: () => Promise<any>) => {
    setBusy(key); setErr('');
    try {
      const r = await fn();
      if (!r?.ok) setErr(r?.error || 'Lỗi');
      else { setV(r); setUrl(r.url); }
    } finally { setBusy(''); }
  };
  const card = 'rounded-2xl border border-white/10 bg-slate-900/50 backdrop-blur';
  if (!v) return <div className={`${card} p-8 text-center text-sm text-slate-400`}><Loader2 className="w-5 h-5 animate-spin inline mr-2" />Đang mở...</div>;
  const urlDirty = url.trim() !== v.url;
  const master = v.source === 'master';
  const active = master || !!v.url;
  const weekend = v.weekend?.length ? v.weekend : [5, 6];
  return (
    <div className={`${card} p-5 space-y-4`}>
      <div className="flex items-start gap-3">
        <CalendarDays className="w-5 h-5 text-[#D4AF37] flex-shrink-0 mt-0.5" />
        <div className="text-xs text-slate-300 leading-relaxed">
          Dán link <b>lịch đặt phòng</b> (Google Sheet hoặc file Excel trên Google Drive). App tự đọc lại <b>theo thời gian chọn bên dưới</b> và trước khi AI trả lời nếu lịch đã cũ,
          rồi để AI trả lời khách hỏi "còn phòng không", "tối nay còn căn nào", "giá thứ 7 bao nhiêu".
          <div className="mt-1 text-slate-400">
            Cách hiểu lịch: mỗi hàng là 1 căn (mã căn, loại căn, view, giá ngày thường, giá cuối tuần), các cột là ngày 1–31 của tháng ghi ở tiêu đề hoặc tên trang.
            Ô ngày <b className="text-rose-300">tô đỏ</b> hoặc <b>có ghi chữ</b> (số khách / tên khách) = đêm đó đã có khách. AI không bao giờ biết tên khách đã đặt.
            Khách muốn chốt / giữ phòng thì AI chuyển sang mục "Cần anh/chị xử lý" để anh/chị xác nhận.
          </div>
          <div className="mt-1 text-amber-200/90">File phải chia sẻ chế độ "Bất kỳ ai có đường liên kết đều <b>xem</b> được".</div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-slate-300">Nguồn lịch:</span>
        {([['link', 'Link sheet riêng'], ['master', 'Sheet chuẩn (chung mọi tòa)']] as const).map(([k, label]) => (
          <button key={k} disabled={!!busy} onClick={() => (k === 'master') !== master && run('src', () => api().bookingSet(uid, { source: k, enabled: true }))}
            className={`px-3 py-1.5 rounded-lg border cursor-pointer ${(k === 'master') === master ? 'border-[#D4AF37]/60 bg-[#D4AF37]/15 text-[#F5E08F] font-semibold' : 'border-white/15 text-slate-400 hover:bg-white/5'}`}>{label}</button>
        ))}
        <button onClick={() => api()?.sheetSyncOpen?.()} className="ml-auto flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/15 text-slate-200 hover:bg-white/5 cursor-pointer">
          <ExternalLink className="w-3.5 h-3.5" /> Mở tool đồng bộ sheet chuẩn
        </button>
      </div>

      {master ? (
        <div className="flex flex-col md:flex-row gap-2 items-start md:items-center">
          <div className="flex-1 text-xs text-slate-300 leading-relaxed">
            Đọc lịch + giá + thông tin căn của <b>mọi tòa</b> từ sheet chuẩn (tool đồng bộ ghi vào từ sheet gốc từng tòa).
            Người xác nhận bill trả lời "ok" thì tool <b>tự tô đỏ</b> các đêm khách cọc trên sheet chuẩn và nhắn lại kết quả cho người xác nhận.
            {!v.masterReady && <span className="text-amber-200"> Chưa cài sheet chuẩn: bấm "Mở tool đồng bộ sheet chuẩn".</span>}
          </div>
          <button onClick={() => run('refresh', () => api().bookingRefresh(uid))} disabled={!!busy}
            className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-white/15 text-slate-200 hover:bg-white/5 text-sm cursor-pointer disabled:opacity-50">
            <RefreshCw className={`w-4 h-4 ${busy === 'refresh' ? 'animate-spin' : ''}`} /> Đọc lại ngay
          </button>
        </div>
      ) : (
      <div className="flex flex-col md:flex-row gap-2">
        <div className="relative flex-1">
          <Link2 className="w-4 h-4 absolute left-3 top-2.5 text-slate-500" />
          <input value={url} onChange={e => setUrl(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/..."
            className="w-full bg-slate-950 border border-white/15 rounded-lg pl-9 pr-3 py-2 text-sm text-white placeholder:text-slate-500" />
        </div>
        <button onClick={() => run('save', () => api().bookingSet(uid, { url: url.trim(), enabled: true }))} disabled={!urlDirty || !!busy}
          className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#D4AF37] hover:bg-[#e6c14a] disabled:opacity-50 text-black font-bold text-sm cursor-pointer">
          {busy === 'save' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} {url.trim() ? 'Lưu và đọc lịch' : 'Bỏ link'}
        </button>
        {v.url && !urlDirty && (
          <button onClick={() => run('refresh', () => api().bookingRefresh(uid))} disabled={!!busy}
            className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-white/15 text-slate-200 hover:bg-white/5 text-sm cursor-pointer disabled:opacity-50">
            <RefreshCw className={`w-4 h-4 ${busy === 'refresh' ? 'animate-spin' : ''}`} /> Đọc lại ngay
          </button>
        )}
      </div>
      )}

      {active && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
          <label className="flex items-center gap-2 cursor-pointer text-slate-200">
            <input type="checkbox" checked={v.enabled} onChange={e => run('en', () => api().bookingSet(uid, { enabled: e.target.checked }))} />
            AI dùng lịch này để trả lời khách
          </label>
          <span className="flex items-center gap-1.5 text-slate-300">
            Đêm tính giá cuối tuần:
            {DAYS.map((d, i) => (
              <label key={i} className={`px-1.5 py-0.5 rounded border cursor-pointer ${weekend.includes(i) ? 'border-[#D4AF37]/60 bg-[#D4AF37]/15 text-[#F5E08F]' : 'border-white/15 text-slate-400'}`}>
                <input type="checkbox" className="hidden" checked={weekend.includes(i)}
                  onChange={e => run('wk', () => api().bookingSet(uid, { weekend: e.target.checked ? [...weekend, i] : weekend.filter(x => x !== i) }))} />{d}
              </label>
            ))}
          </span>
        </div>
      )}

      {active && v.lastOkAt > 0 && (
        <MarkupEditor v={v} busy={busy === 'mk'} onSave={m => run('mk', () => api().bookingSet(uid, { markup: m }))} />
      )}

      {active && (
        <BookingProcess uid={uid} v={v} busy={busy} save={(key, patch) => run(key, () => api().bookingSet(uid, patch))} />
      )}

      {err && <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{err}</div>}
      {active && (v.lastError ? (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 flex-shrink-0" />
          <span>Lần đọc gần nhất ({fmt(v.lastTryAt)}) bị lỗi: {v.lastError}.{v.lastOkAt ? ` AI đang dùng lịch đọc được lúc ${fmt(v.lastOkAt)}.` : ''}</span>
        </div>
      ) : v.lastOkAt ? (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200 flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
          <span>Đã đọc lúc {fmt(v.lastOkAt)}: {v.units} căn, lịch tháng {v.months.join(', ')}{v.title ? ` (trang "${v.title}")` : ''}.</span>
        </div>
      ) : null)}

      {active && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-300">
          {master ? 'Tự đọc lại sheet chuẩn mỗi:' : 'Tự đọc lại link mỗi:'}
          {EVERY.map(([m, label]) => (
            <label key={m} className={`px-2 py-0.5 rounded border cursor-pointer ${(v.every ?? 15) === m ? 'border-[#D4AF37]/60 bg-[#D4AF37]/15 text-[#F5E08F]' : 'border-white/15 text-slate-400'}`}>
              <input type="radio" name={`every-${uid}`} className="hidden" checked={(v.every ?? 15) === m} disabled={!!busy}
                onChange={() => run('every', () => api().bookingSet(uid, { every: m }))} />{label}
            </label>
          ))}
          <span className="text-slate-500">(khách hỏi mà lịch cũ hơn mốc này thì app đọc lại trước khi AI trả lời)</span>
        </div>
      )}

      {v.preview && (
        <div>
          <div className="text-xs font-semibold text-slate-200 mb-1">AI đang thấy lịch như sau (từ hôm nay trở đi):</div>
          <pre className="whitespace-pre-wrap text-[12px] leading-relaxed text-slate-200 bg-slate-950/70 border border-white/10 rounded-lg p-3 max-h-96 overflow-y-auto font-sans">{v.preview}</pre>
          <div className="text-[11px] text-slate-400 mt-1">Thử ở thẻ "Chat thử": hỏi kiểu "tối mai còn phòng không em", "thứ 7 này 2 người còn căn view biển không".</div>
        </div>
      )}
    </div>
  );
}
