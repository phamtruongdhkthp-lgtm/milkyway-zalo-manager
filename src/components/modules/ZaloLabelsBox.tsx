// Thẻ phân loại Zalo: AI xác định là khách -> tự gắn thẻ (mặc định "Khách hàng"); đã cọc -> thẻ khác (tùy chọn)
import React, { useCallback, useEffect, useState } from 'react';

const api = () => (window as any).electronAPI;
interface ZLabel { id: number; text: string; emoji: string; count: number }
interface Props {
  uid: string;
  auto: { label_customer?: string; label_booked?: string };
  onSaved: () => void;
  flash: (m: string, err?: boolean) => void;
}

export function ZaloLabelsBox({ uid, auto, onSaved, flash }: Props) {
  const [labels, setLabels] = useState<ZLabel[] | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setErr('');
    const r = await api()?.aiZaloLabels?.(uid);
    if (r?.ok) setLabels(r.labels); else { setLabels(null); setErr(r?.error || 'Không đọc được thẻ Zalo'); }
  }, [uid]);
  useEffect(() => { setLabels(null); load(); }, [load]);
  const cust = auto.label_customer ?? 'Khách hàng', booked = auto.label_booked || '';
  const set = async (patch: Record<string, string>) => {
    const r = await api().aiSetAuto(uid, patch);
    if (r?.ok) { flash('Đã lưu thẻ phân loại'); onSaved(); } else flash(r?.error || 'Có lỗi', true);
  };
  const tagPast = async () => {
    if (!cust || !window.confirm(`Gắn thẻ "${cust}" cho các khách AI đã trao đổi trước đây (hỏi giá, hỏi phòng, đặt phòng)? Khách đang ở thẻ khác anh/chị tự gắn thì giữ nguyên.`)) return;
    setBusy(true);
    const r = await api().aiTagPastCustomers(uid);
    setBusy(false);
    if (r?.ok) { const x = r.result; flash(`Đã gắn thẻ "${cust}": thêm ${x.added} khách, ${x.already} khách đã có sẵn${x.manual ? `, giữ nguyên ${x.manual} khách đang ở thẻ khác` : ''}`); load(); }
    else flash(r?.error || 'Có lỗi', true);
  };
  const names = (labels || []).map(l => l.text);
  const opt = (cur: string) => [...new Set([...(cur && !names.includes(cur) ? [cur] : []), ...names])];
  const countOf = (n: string) => labels?.find(l => l.text === n)?.count;
  const sel = 'bg-slate-950 border border-white/15 rounded-lg px-2 py-1 text-xs text-white';
  return (
    <div className="md:col-span-2 rounded-lg border border-violet-500/25 bg-violet-500/5 p-2.5 text-[11px] text-slate-300 space-y-1.5">
      <div className="font-semibold text-violet-200">🏷️ Thẻ phân loại Zalo — tự gắn thẻ cho khách</div>
      {err && <div className="text-rose-300">{err} <button onClick={load} className="underline cursor-pointer">Thử lại</button></div>}
      <div className="flex flex-wrap items-center gap-2">
        <span>Khách hỏi giá / hỏi phòng / đặt phòng → gắn thẻ</span>
        <select value={cust} onChange={e => set({ label_customer: e.target.value })} className={sel}>
          <option value="">— Không gắn —</option>
          {opt(cust).map(n => <option key={n} value={n}>{n}{countOf(n) != null ? ` (${countOf(n)})` : ''}</option>)}
        </select>
        <span>· Đã nhận cọc → chuyển sang thẻ</span>
        <select value={booked} onChange={e => set({ label_booked: e.target.value })} className={sel}>
          <option value="">— Giữ thẻ khách —</option>
          {opt(booked).filter(n => n !== cust).map(n => <option key={n} value={n}>{n}{countOf(n) != null ? ` (${countOf(n)})` : ''}</option>)}
        </select>
        <button onClick={tagPast} disabled={busy || !cust || !labels} className="px-2 py-1 rounded border border-violet-500/40 text-violet-200 hover:bg-violet-500/10 disabled:opacity-40 cursor-pointer">{busy ? 'Đang gắn…' : 'Gắn thẻ cho khách cũ'}</button>
      </div>
      {labels && cust && !names.includes(cust) && <div className="text-amber-300">Zalo của tài khoản này chưa có thẻ "{cust}". Mở Zalo → Phân loại → Quản lý thẻ phân loại để tạo, rồi bấm <button onClick={load} className="underline cursor-pointer">tải lại</button>.</div>}
      <div className="text-slate-500">Chỉ dùng thẻ đã có trên Zalo. Khách anh/chị đã tự gắn thẻ khác (vd Gia đình, Bạn bè) thì giữ nguyên. Tán gẫu, chào hỏi không gắn thẻ. Muốn có thẻ "Đã cọc" thì tạo thẻ đó trên Zalo trước rồi chọn ở đây.</div>
    </div>
  );
}
