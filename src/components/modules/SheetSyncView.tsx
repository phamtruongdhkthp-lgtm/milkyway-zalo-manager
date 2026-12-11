import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw, Save, CheckCircle2, AlertTriangle, Link2, Plus, Trash2, Sparkles, Eye, ExternalLink, Building2, Table2, KeyRound, Power } from 'lucide-react';

// Cửa sổ "Đồng bộ sheet chuẩn" (electron/sheetsync.cjs): sheet gốc từng tòa -> sheet chuẩn -> tool Zalo đọc
type Source = { id: string; building: string; url: string; enabled: boolean; mode: 'auto' | 'ai'; explain: string; status: string; lastOkAt: number; lastTryAt: number; lastError: string; units: number; months: string[] };
type SyncView = { webAppUrl: string; hasToken: boolean; viewUrl: string; every: number; master: { ok?: boolean; name?: string; error?: string; at?: number; lastReadAt?: number }; sources: Source[] };
type PUnit = { code: string; type: string; guests: string; area: string; view: string; extra: string; priceWeek: string; priceWkend: string; booked: Record<string, string> };
type Preview = { ok: boolean; error?: string; units: number; months: { key: string; booked: number }[]; sample: PUnit[] };
const EVERY = [[15, '15 phút'], [30, '30 phút'], [60, '1 tiếng'], [180, '3 tiếng'], [360, '6 tiếng']] as const;
const api = () => (window as any).electronAPI;
const fmt = (t: number) => (t ? new Date(t).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : '');
const mlabel = (k: string) => { const [y, m] = k.split('-'); return `${+m}/${y}`; };
const card = 'rounded-2xl border border-white/10 bg-slate-900/50';
const btn = 'flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-white/15 text-slate-200 hover:bg-white/5 text-sm cursor-pointer disabled:opacity-50';
const gold = 'flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#D4AF37] hover:bg-[#e6c14a] disabled:opacity-50 text-black font-bold text-sm cursor-pointer';
const input = 'w-full bg-slate-950 border border-white/15 rounded-lg px-3 py-2 text-sm text-white placeholder:text-slate-500';

// Tòa nhà của căn: tên tòa (nguồn) + khu/block đoán từ chữ đầu mã căn (B0811 -> "À La Carte – tòa B")
const toaOf = (building: string, code: string) => { const m = String(code || '').match(/^([A-Za-z]{1,3})[-\s.]?\d{3,4}$/); return [building, m && `tòa ${m[1].toUpperCase()}`].filter(Boolean).join(' – '); };
function PreviewTable({ p, building = '' }: { p: Preview; building?: string }) {
  if (!p.ok) return <div className="text-sm text-red-300 flex gap-2"><AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />{p.error}</div>;
  const keys = p.months.map(m => m.key);
  return (
    <div className="space-y-2">
      <div className="text-xs text-slate-300">Đọc được <b className="text-white">{p.units} căn</b>, lịch {p.months.map(m => `tháng ${mlabel(m.key)} (${m.booked} đêm có khách)`).join(', ') || 'chưa có tháng nào từ tháng này'}.</div>
      <div className="overflow-auto max-h-80 rounded-lg border border-white/10">
        <table className="w-full text-xs">
          <thead className="bg-slate-950 text-slate-400 sticky top-0">
            <tr><th className="text-left p-2">Mã căn</th><th className="text-left p-2">Loại</th><th className="text-left p-2">Tòa nhà</th><th className="text-left p-2">Người</th><th className="text-left p-2">Giá thường / cuối tuần</th>{keys.map(k => <th key={k} className="text-left p-2">Có khách T{mlabel(k)}</th>)}<th className="text-left p-2">Khác</th></tr>
          </thead>
          <tbody>
            {p.sample.map(u => (
              <tr key={u.code} className="border-t border-white/5 text-slate-200">
                <td className="p-2 font-mono text-[#F5E08F]">{u.code}</td><td className="p-2">{u.type}</td><td className="p-2 text-sky-200">{toaOf(building, u.code)}</td><td className="p-2">{u.guests}</td>
                <td className="p-2">{u.priceWeek || '–'} / {u.priceWkend || '–'}</td>
                {keys.map(k => <td key={k} className="p-2 text-red-300">{u.booked[k] || ''}</td>)}
                <td className="p-2 text-slate-400 max-w-xs truncate" title={[u.area, u.view, u.extra].filter(Boolean).join(' — ')}>{[u.area, u.view, u.extra].filter(Boolean).join(' — ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {p.units > p.sample.length && <div className="text-[11px] text-slate-500">Hiện {p.sample.length}/{p.units} căn đầu tiên.</div>}
    </div>
  );
}

function SourceCard({ s, reload }: { s: Source; reload: () => void }) {
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [pv, setPv] = useState<Preview | null>(null);
  const [learnOpen, setLearnOpen] = useState(false);
  const [hint, setHint] = useState('');
  const [learned, setLearned] = useState<{ recipe: any; preview: Preview } | null>(null);
  const run = async (k: string, fn: () => Promise<any>) => {
    setBusy(k); setErr('');
    try { const r = await fn(); if (!r?.ok) setErr(r?.error || 'Lỗi'); return r; } finally { setBusy(''); reload(); }
  };
  const ok = s.status === 'OK', bad = s.status === 'Lỗi';
  return (
    <div className={`${card} p-4 space-y-3`}>
      <div className="flex flex-wrap items-start gap-3">
        <Building2 className="w-5 h-5 text-[#D4AF37] mt-0.5" />
        <div className="flex-1 min-w-[240px]">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-bold text-white">{s.building}</span>
            <span className={`text-[11px] px-2 py-0.5 rounded-full ${ok ? 'bg-emerald-500/15 text-emerald-300' : bad ? 'bg-red-500/15 text-red-300' : 'bg-slate-500/20 text-slate-300'}`}>{s.enabled ? s.status : 'Đang tắt'}</span>
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-sky-500/10 text-sky-300">{s.mode === 'ai' ? 'Đọc theo công thức AI' : 'Tự nhận bố cục'}</span>
          </div>
          <div className="text-xs text-slate-400 truncate max-w-xl" title={s.url}>{s.url}</div>
          <div className="text-xs text-slate-400 mt-1">
            {s.units ? `${s.units} căn` : ''}{s.months.length ? ` · lịch ${s.months.map(mlabel).join(', ')}` : ''}{s.lastOkAt ? ` · đọc được lúc ${fmt(s.lastOkAt)}` : ''}
          </div>
          {s.lastError && <div className="text-xs text-red-300 mt-1 flex gap-1"><AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />{s.lastError}</div>}
          {s.mode === 'ai' && s.explain && <div className="text-[11px] text-slate-400 mt-1">AI hiểu: {s.explain}</div>}
        </div>
        <div className="flex flex-wrap gap-2">
          <button className={btn} disabled={!!busy} onClick={() => run('sync', () => api().sheetSyncSync(s.id))}>{busy === 'sync' ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} Đồng bộ ngay</button>
          <button className={btn} disabled={!!busy} onClick={async () => { const r = await run('pv', () => api().sheetSyncPreview(s.id)); setPv(r?.ok ? r : { ok: false, error: r?.error, units: 0, months: [], sample: [] }); }}>{busy === 'pv' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Eye className="w-4 h-4" />} Xem dữ liệu đọc được</button>
          <button className={btn} disabled={!!busy} onClick={() => { setLearnOpen(o => !o); setLearned(null); }}><Sparkles className="w-4 h-4 text-[#D4AF37]" /> {s.mode === 'ai' ? 'AI học lại' : 'AI học cách đọc'}</button>
          <button className={btn} disabled={!!busy} onClick={() => run('en', () => api().sheetSyncUpdate(s.id, { enabled: !s.enabled }))}><Power className="w-4 h-4" /> {s.enabled ? 'Tắt' : 'Bật'}</button>
          <button className={`${btn} text-red-300`} disabled={!!busy} onClick={() => { if (confirm(`Gỡ tòa "${s.building}" khỏi sheet chuẩn? Các căn của tòa này sẽ bị xoá khỏi sheet chuẩn (sổ "Đặt qua Zalo" giữ nguyên).`)) run('rm', () => api().sheetSyncRemove(s.id)); }}>{busy === 'rm' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}</button>
        </div>
      </div>
      {err && <div className="text-sm text-red-300 flex gap-2"><AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />{err}</div>}
      {pv && <div className="rounded-xl border border-white/10 bg-slate-950/40 p-3"><div className="flex justify-between mb-2"><b className="text-sm text-slate-100">Dữ liệu đang đọc được</b><button className="text-xs text-slate-400 hover:text-white" onClick={() => setPv(null)}>Đóng</button></div><PreviewTable p={pv} building={s.building} /></div>}
      {learnOpen && (
        <div className="rounded-xl border border-[#D4AF37]/30 bg-[#D4AF37]/5 p-3 space-y-2">
          <div className="text-xs text-slate-300">AI xem mẫu sheet gốc của tòa này rồi tự tìm: cột mã căn, cột giá, hàng/cột ngày, ô thế nào là "đã có khách". Có thể ghi thêm gợi ý cho AI (không bắt buộc).</div>
          <textarea value={hint} onChange={e => setHint(e.target.value)} rows={2} className={input} placeholder='Vd: "ô tô vàng là đang dọn, không phải có khách"; "giá ở cột H là giá cuối tuần"' />
          <div className="flex gap-2 flex-wrap">
            <button className={gold} disabled={!!busy} onClick={async () => { setLearned(null); const r = await run('learn', () => api().sheetSyncLearn(s.id, hint)); if (r?.ok) setLearned({ recipe: r.recipe, preview: r.preview }); }}>{busy === 'learn' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />} {busy === 'learn' ? 'AI đang đọc sheet (≈ 30–60 giây)…' : 'Cho AI học'}</button>
            {s.mode === 'ai' && <button className={btn} disabled={!!busy} onClick={async () => { const r = await run('auto', () => api().sheetSyncUse(s.id, null)); if (r?.ok) setLearnOpen(false); }}>Bỏ công thức AI, dùng tự nhận</button>}
          </div>
          {learned && (
            <div className="space-y-2">
              <div className="text-xs text-slate-200"><b>AI hiểu thế này</b> (độ chắc: {learned.recipe.confidence === 'cao' ? 'cao' : learned.recipe.confidence === 'vua' ? 'vừa' : 'thấp'}): {learned.recipe.explain}</div>
              <PreviewTable p={learned.preview} />
              <div className="text-xs text-amber-200/90">Kiểm tra vài căn: đúng mã căn, đúng ngày có khách so với sheet gốc thì bấm dùng. Sai thì ghi gợi ý rồi cho AI học lại.</div>
              <div className="flex gap-2">
                <button className={gold} disabled={!!busy || !learned.preview.ok} onClick={async () => { const r = await run('use', () => api().sheetSyncUse(s.id, learned.recipe)); if (r?.ok) { setLearned(null); setLearnOpen(false); } }}>{busy === 'use' ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />} Đúng rồi, dùng công thức này</button>
                <button className={btn} onClick={() => setLearned(null)}>Bỏ</button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function SheetSyncView() {
  const [v, setV] = useState<SyncView | null>(null);
  const [cfg, setCfg] = useState({ webAppUrl: '', token: '', viewUrl: '' });
  const [nb, setNb] = useState({ building: '', url: '' });
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [added, setAdded] = useState<{ building: string; p: Preview } | null>(null);
  const load = useCallback(async () => {
    const r = await api()?.sheetSyncGet?.();
    if (r?.ok) { setV(r); setCfg(c => ({ webAppUrl: c.webAppUrl || r.webAppUrl, token: c.token, viewUrl: c.viewUrl || r.viewUrl })); }
  }, []);
  useEffect(() => { document.title = 'Đồng bộ sheet chuẩn lịch phòng — Milkyway'; load(); const t = setInterval(load, 10000); const off = api()?.onSheetSyncUpdate?.(() => load()); return () => { clearInterval(t); try { off?.(); } catch {} }; }, [load]);
  const run = async (k: string, fn: () => Promise<any>) => {
    setBusy(k); setErr(''); setNote('');
    try { const r = await fn(); if (!r?.ok) setErr(r?.error || 'Lỗi'); else if (r.sources) setV(r); return r; } finally { setBusy(''); }
  };
  if (!v) return <div className="min-h-screen bg-[#060814] flex items-center justify-center text-slate-400"><Loader2 className="w-5 h-5 animate-spin mr-2" />Đang mở…</div>;
  const ready = !!(v.webAppUrl && v.hasToken);
  const cfgDirty = cfg.webAppUrl.trim() !== v.webAppUrl || !!cfg.token.trim() || cfg.viewUrl.trim() !== v.viewUrl;
  return (
    <div className="min-h-screen bg-[#060814] text-slate-200 p-6">
      <div className="max-w-6xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center gap-3">
          <Table2 className="w-7 h-7 text-[#D4AF37]" />
          <div className="flex-1">
            <h1 className="text-xl font-bold text-white">Đồng bộ sheet chuẩn lịch phòng</h1>
            <div className="text-xs text-slate-400">Đọc sheet gốc của từng tòa (mỗi tòa một kiểu) → ghi vào 1 sheet chuẩn. Tool Zalo đọc sheet chuẩn để tư vấn, khách cọc xong tự tô đỏ.</div>
          </div>
          <button className={btn} disabled={!v.viewUrl} onClick={() => run('open', () => api().sheetSyncOpenSheet())}><ExternalLink className="w-4 h-4" /> Mở sheet chuẩn</button>
          <button className={gold} disabled={!ready || !v.sources.length || !!busy} onClick={() => run('all', () => api().sheetSyncSync(null))}>{busy === 'all' ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} Đồng bộ tất cả</button>
        </div>
        {err && <div className="text-sm text-red-300 flex gap-2"><AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />{err}</div>}
        {note && <div className="text-sm text-emerald-300 flex gap-2"><CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5" />{note}</div>}

        {/* 1. kết nối sheet chuẩn */}
        <div className={`${card} p-5 space-y-3`}>
          <div className="flex items-center gap-2 font-semibold text-white"><KeyRound className="w-4 h-4 text-[#D4AF37]" /> 1. Kết nối sheet chuẩn
            {v.master?.ok ? <span className="text-xs font-normal text-emerald-300 flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> Đã kết nối{v.master.name ? ` "${v.master.name}"` : ''}</span>
              : v.master?.error ? <span className="text-xs font-normal text-red-300">{v.master.error}</span> : null}
          </div>
          <div className="text-xs text-slate-400">Làm theo file <b>HUONG_DAN_SHEET_CHUAN.txt</b>: tạo Google Sheet trống → dán script → Triển khai "Ứng dụng web" → dán link ứng dụng web và mật khẩu ghi vào đây.</div>
          <div className="grid md:grid-cols-2 gap-2">
            <div className="relative"><Link2 className="w-4 h-4 absolute left-3 top-2.5 text-slate-500" /><input className={`${input} pl-9`} value={cfg.webAppUrl} onChange={e => setCfg({ ...cfg, webAppUrl: e.target.value })} placeholder="Link ứng dụng web: https://script.google.com/macros/s/.../exec" /></div>
            <input className={input} type="password" value={cfg.token} onChange={e => setCfg({ ...cfg, token: e.target.value })} placeholder={v.hasToken ? 'Mật khẩu ghi: đã lưu (nhập để đổi)' : 'Mật khẩu ghi (menu Milkyway → Xem mật khẩu ghi)'} />
            <input className={`${input} md:col-span-2`} value={cfg.viewUrl} onChange={e => setCfg({ ...cfg, viewUrl: e.target.value })} placeholder="Link xem sheet chuẩn (link Google Sheet, để bấm mở nhanh)" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button className={gold} disabled={!cfgDirty || !!busy} onClick={async () => { const r = await run('cfg', () => api().sheetSyncSet({ webAppUrl: cfg.webAppUrl.trim(), token: cfg.token.trim(), viewUrl: cfg.viewUrl.trim() })); if (r?.ok) { setCfg(c => ({ ...c, token: '' })); setNote('Đã lưu và kết nối được sheet chuẩn.'); } }}>{busy === 'cfg' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Lưu và thử kết nối</button>
            <span className="text-xs text-slate-400 ml-2">Tự đọc lại sheet gốc mỗi:</span>
            {EVERY.map(([n, l]) => <button key={n} onClick={() => run('every', () => api().sheetSyncSet({ every: n }))} className={`px-3 py-1.5 rounded-lg text-xs border cursor-pointer ${v.every === n ? 'bg-[#D4AF37] text-black border-[#D4AF37] font-bold' : 'border-white/15 text-slate-300 hover:bg-white/5'}`}>{l}</button>)}
          </div>
        </div>

        {/* 2. thêm tòa */}
        <div className={`${card} p-5 space-y-3 ${ready ? '' : 'opacity-60'}`}>
          <div className="flex items-center gap-2 font-semibold text-white"><Plus className="w-4 h-4 text-[#D4AF37]" /> 2. Thêm tòa (link sheet gốc)</div>
          <div className="text-xs text-slate-400">Sheet gốc phải chia sẻ "Bất kỳ ai có đường liên kết đều xem được". Bố cục quen thuộc (mỗi căn 1 hàng, ngày 1–31 theo cột, ô đỏ = có khách) app tự nhận; bố cục khác bấm "AI học cách đọc".</div>
          <div className="flex flex-col md:flex-row gap-2">
            <input className={`${input} md:w-60`} value={nb.building} onChange={e => setNb({ ...nb, building: e.target.value })} placeholder="Tên tòa (vd À la carte)" />
            <input className={`${input} flex-1`} value={nb.url} onChange={e => setNb({ ...nb, url: e.target.value })} placeholder="https://docs.google.com/spreadsheets/d/..." />
            <button className={gold} disabled={!ready || !nb.building.trim() || !nb.url.trim() || !!busy} onClick={async () => {
              setAdded(null);
              const r = await run('add', () => api().sheetSyncAdd({ building: nb.building.trim(), url: nb.url.trim() }));
              if (r?.ok) { setAdded({ building: nb.building.trim(), p: r.error ? { ok: false, error: r.error, units: 0, months: [], sample: [] } : r }); setNb({ building: '', url: '' }); load(); }
            }}>{busy === 'add' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Thêm và đọc thử</button>
          </div>
          {added && (
            <div className="rounded-xl border border-white/10 bg-slate-950/40 p-3 space-y-2">
              <div className="flex justify-between"><b className="text-sm text-slate-100">Đọc thử tòa {added.building}</b><button className="text-xs text-slate-400 hover:text-white" onClick={() => setAdded(null)}>Đóng</button></div>
              <PreviewTable p={added.p} building={added.building} />
              <div className="text-xs text-amber-200/90">{added.p.ok ? 'Đúng như sheet gốc thì bấm "Đồng bộ ngay" ở tòa bên dưới để ghi vào sheet chuẩn (app cũng tự ghi ở lần đọc kế tiếp). Sai thì bấm "AI học cách đọc".' : 'Bấm "AI học cách đọc" ở tòa bên dưới.'}</div>
            </div>
          )}
        </div>

        {/* 3. danh sách tòa */}
        <div className="space-y-3">
          <div className="font-semibold text-white">3. Các tòa đang đồng bộ ({v.sources.length})</div>
          {!v.sources.length && <div className={`${card} p-6 text-center text-sm text-slate-400`}>Chưa có tòa nào.</div>}
          {v.sources.map(s => <SourceCard key={s.id} s={s} reload={load} />)}
        </div>
        <div className="text-[11px] text-slate-500 pb-6">
          Tool Zalo: vào Trợ lý AI → Lịch phòng → chọn nguồn "Sheet chuẩn". Khi người xác nhận bill trả lời "ok", tool tự ghi vào trang "Đặt qua Zalo" và tô đỏ (chữ Z) các đêm khách cọc trên sheet chuẩn, rồi nhắn lại cho người xác nhận.
          Vẫn nhớ tô đỏ trên sheet gốc của tòa: khi sheet gốc đã tô, dòng cọc tự chuyển "Đã khớp sheet gốc".
        </div>
      </div>
    </div>
  );
}
