import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, Save, Search, Users, RefreshCw, CheckCircle2, Clock, XCircle } from 'lucide-react';

// Chốt phòng đến bước đặt cọc (electron/booking.cjs + autoreply.cjs):
// quy trình cho AI, giá Tết, ẩn mã căn, người xác nhận tiền cọc, tin nhắn chờ bill / xác nhận cọc
type Confirmer = { uid: string; name: string };
type Friend = { uid: string; name: string; avatar: string };
type Deposit = { id: string; name: string; at: number; status: 'waiting' | 'confirmed' | 'rejected'; doneAt?: number; booking?: { unit_name?: string; unit_code?: string; checkin?: string; checkout?: string; deposit_k?: number; total_k?: number } };
export type ProcessView = {
  hideCode?: boolean; tet?: { add: number; before: number; last: number }; tetRanges?: string[];
  process?: string; confirmers?: Confirmer[]; alertZalo?: boolean; billHold?: string; confirmTemplate?: string;
};

const api = () => (window as any).electronAPI;
const inp = 'bg-slate-950 border border-white/15 rounded-lg px-3 py-2 text-sm text-white placeholder:text-slate-600';
const btn = 'flex items-center gap-2 px-4 py-1.5 rounded-lg bg-[#D4AF37] hover:bg-[#e6c14a] disabled:opacity-50 text-black font-bold text-sm cursor-pointer';
const box = 'rounded-xl border border-white/10 bg-slate-950/40 p-4 space-y-3';
const fmt = (t: number) => (t ? new Date(t).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : '');
const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');

export function BookingProcess({ uid, v, busy, save }: { uid: string; v: ProcessView; busy: string; save: (key: string, patch: any) => void }) {
  // ---- quy trình
  const [proc, setProc] = useState(v.process || '');
  useEffect(() => { setProc(v.process || ''); }, [v.process]);
  // ---- Tết
  const [tet, setTet] = useState({ add: String(v.tet?.add || ''), before: String(v.tet?.before ?? 1), last: String(v.tet?.last ?? 5) });
  useEffect(() => { setTet({ add: String(v.tet?.add || ''), before: String(v.tet?.before ?? 1), last: String(v.tet?.last ?? 5) }); }, [v.tet?.add, v.tet?.before, v.tet?.last]);
  // ---- tin nhắn
  const [hold, setHold] = useState(v.billHold || '');
  const [tpl, setTpl] = useState(v.confirmTemplate || '');
  useEffect(() => { setHold(v.billHold || ''); setTpl(v.confirmTemplate || ''); }, [v.billHold, v.confirmTemplate]);
  // ---- người xác nhận
  const savedSel = v.confirmers || [];
  const [sel, setSel] = useState<Confirmer[]>(savedSel);
  useEffect(() => { setSel(v.confirmers || []); }, [JSON.stringify(v.confirmers || [])]); // eslint-disable-line react-hooks/exhaustive-deps
  const [friends, setFriends] = useState<Friend[] | null>(null);
  const [fErr, setFErr] = useState('');
  const [fBusy, setFBusy] = useState(false);
  const [q, setQ] = useState('');
  const loadFriends = async () => {
    setFBusy(true); setFErr('');
    try {
      const r = await api()?.bookingFriends?.(uid);
      if (r?.ok) setFriends(r.friends || []); else setFErr(r?.error || 'Không lấy được danh sách bạn bè');
    } finally { setFBusy(false); }
  };
  useEffect(() => { setFriends(null); setQ(''); }, [uid]);
  const shown = useMemo(() => {
    const list = friends || [];
    const k = plain(q.trim());
    const f = k ? list.filter(x => plain(x.name).includes(k) || x.uid.includes(k)) : list;
    const picked = new Set(sel.map(s => s.uid));
    return [...f].sort((a, b) => Number(picked.has(b.uid)) - Number(picked.has(a.uid))).slice(0, 300);
  }, [friends, q, sel]);
  const toggle = (f: Friend) => setSel(s => (s.some(x => x.uid === f.uid) ? s.filter(x => x.uid !== f.uid) : [...s, { uid: f.uid, name: f.name }]));
  const selDirty = JSON.stringify([...sel].map(s => s.uid).sort()) !== JSON.stringify([...savedSel].map(s => s.uid).sort());
  // ---- bill cọc gần đây
  const [deps, setDeps] = useState<Deposit[]>([]);
  useEffect(() => {
    let alive = true;
    const load = async () => { const r = await api()?.bookingDeposits?.(uid); if (alive && r?.ok) setDeps(r.deposits || []); };
    load(); const t = setInterval(load, 20000);
    return () => { alive = false; clearInterval(t); };
  }, [uid]);

  return (
    <div className="space-y-4">
      <div className="text-sm font-semibold text-[#F5E08F]">Chốt phòng và đặt cọc</div>

      <label className="flex items-center gap-2 text-sm text-slate-200 cursor-pointer">
        <input type="checkbox" checked={v.hideCode !== false} onChange={e => save('hide', { hideCode: e.target.checked })} />
        Không nói mã căn với khách (chỉ nói loại căn, số tầng, tên tòa — tên tòa lấy từ cột "Tòa" / "Tòa nhà" trong lịch)
      </label>

      <div className={box}>
        <div className="text-sm font-medium text-slate-100">Giá Tết Âm lịch</div>
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-200">
          Cộng thêm +<input className={`${inp} w-20 text-right`} inputMode="numeric" placeholder="0" value={tet.add} onChange={e => setTet(p => ({ ...p, add: e.target.value.replace(/[^\d]/g, '') }))} />k/đêm,
          từ <input className={`${inp} w-14 text-right`} inputMode="numeric" value={tet.before} onChange={e => setTet(p => ({ ...p, before: e.target.value.replace(/[^\d]/g, '') }))} /> ngày trước mùng 1 (1 = đêm giao thừa)
          đến hết đêm mùng <input className={`${inp} w-14 text-right`} inputMode="numeric" value={tet.last} onChange={e => setTet(p => ({ ...p, last: e.target.value.replace(/[^\d]/g, '') }))} />
          <button className={btn} disabled={!!busy} onClick={() => save('tet', { tet: { add: Number(tet.add) || 0, before: Number(tet.before) || 0, last: Number(tet.last) || 5 } })}>
            {busy === 'tet' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Lưu
          </button>
        </div>
        {!!v.tet?.add && (v.tetRanges || []).map((r, i) => <div key={i} className="text-xs text-emerald-300">Tết sắp tới: {r} (+{v.tet?.add}k/đêm)</div>)}
      </div>

      <div className={box}>
        <div className="text-sm font-medium text-slate-100">Quy trình chốt phòng (AI làm theo, ưu tiên hơn quy tắc chung)</div>
        <div className="text-xs text-slate-400">
          Ghi: xưng hô, thông tin cần hỏi khách, phụ thu, mặc cả, cách tính tiền cọc, số tài khoản, nội dung chuyển khoản, hạn chuyển, huỷ/đổi lịch,
          giờ nhận – trả phòng, nội quy... AI sẽ tự đi tới bước gửi thông tin chuyển khoản. Chỉ dùng khi tài khoản có link lịch phòng.
        </div>
        <textarea className={`${inp} w-full min-h-[220px] font-sans leading-relaxed`} value={proc} onChange={e => setProc(e.target.value)}
          placeholder="Dán nội dung quy trình chốt phòng (phần A–G trong file MAU_QUY_TRINH_CHOT_PHONG.txt)" />
        <div className="flex items-center gap-3">
          <button className={btn} disabled={!!busy || proc === (v.process || '')} onClick={() => save('proc', { process: proc })}>
            {busy === 'proc' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Lưu quy trình
          </button>
          <span className="text-xs text-slate-500">{proc.length.toLocaleString('vi-VN')} / 12.000 ký tự</span>
        </div>
      </div>

      <div className={box}>
        <div className="text-sm font-medium text-slate-100 flex items-center gap-2"><Users className="w-4 h-4" /> Người xác nhận tiền cọc</div>
        <div className="text-xs text-slate-400">
          Khách đang chờ cọc gửi ảnh bill → tool nhắn khách chờ kiểm tra và chuyển ngay bill + tóm tắt đơn cho những người được tick.
          Người đó trả lời "ok" / "đã nhận" vào tin bill → tool tự gửi tin xác nhận cho khách; trả lời "chưa nhận" → báo anh/chị xử lý.
          Tin nhắn của người xác nhận không được AI trả lời như khách.
        </div>
        <div className="flex flex-wrap gap-1.5">
          {sel.length ? sel.map(s => (
            <span key={s.uid} className="px-2 py-0.5 rounded-full bg-[#D4AF37]/15 border border-[#D4AF37]/40 text-xs text-[#F5E08F]">{s.name || s.uid}</span>
          )) : <span className="text-xs text-amber-300">Chưa chọn ai — khách gửi bill sẽ chỉ được đưa vào mục "Cần anh/chị xử lý".</span>}
        </div>
        {friends === null ? (
          <button onClick={loadFriends} disabled={fBusy} className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-white/15 text-slate-200 hover:bg-white/5 text-sm cursor-pointer disabled:opacity-50">
            {fBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Users className="w-4 h-4" />} Chọn từ danh sách bạn bè của tài khoản này
          </button>
        ) : (
          <div className="space-y-2">
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-500" />
                <input className={`${inp} w-full pl-9`} placeholder={`Tìm trong ${friends.length} bạn bè...`} value={q} onChange={e => setQ(e.target.value)} />
              </div>
              <button onClick={loadFriends} title="Tải lại" className="px-3 rounded-lg border border-white/15 text-slate-300 hover:bg-white/5 cursor-pointer"><RefreshCw className={`w-4 h-4 ${fBusy ? 'animate-spin' : ''}`} /></button>
            </div>
            <div className="max-h-64 overflow-y-auto rounded-lg border border-white/10 divide-y divide-white/5">
              {shown.map(f => {
                const on = sel.some(s => s.uid === f.uid);
                return (
                  <label key={f.uid} className={`flex items-center gap-3 px-3 py-1.5 cursor-pointer text-sm ${on ? 'bg-[#D4AF37]/10' : 'hover:bg-white/5'}`}>
                    <input type="checkbox" checked={on} onChange={() => toggle(f)} />
                    {f.avatar ? <img src={f.avatar} className="w-6 h-6 rounded-full" alt="" /> : <span className="w-6 h-6 rounded-full bg-slate-700" />}
                    <span className="text-slate-100">{f.name || f.uid}</span>
                  </label>
                );
              })}
              {!shown.length && <div className="px-3 py-3 text-xs text-slate-500">Không tìm thấy</div>}
            </div>
          </div>
        )}
        {fErr && <div className="text-xs text-rose-300">{fErr}</div>}
        <button className={btn} disabled={!!busy || !selDirty} onClick={() => save('conf', { confirmers: sel })}>
          {busy === 'conf' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Lưu người xác nhận ({sel.length})
        </button>
        <label className="flex items-start gap-2 text-xs text-slate-200 cursor-pointer pt-1">
          <input type="checkbox" className="mt-0.5" checked={v.alertZalo !== false} disabled={!!busy} onChange={e => save('alert', { alertZalo: e.target.checked })} />
          <span>Nhắn Zalo cho người xác nhận khi có việc AI không tự xử lý được (khách cần anh/chị, tin cũ AI không trả lời, AI lỗi) — gửi từ chính tài khoản này, mỗi khách 1 lần cho tới khi xử lý xong.</span>
        </label>
      </div>

      <div className={box}>
        <div className="text-sm font-medium text-slate-100">Tin nhắn tự động</div>
        <label className="block text-xs text-slate-300">Khi khách gửi bill (nhắn khách chờ kiểm tra)
          <input className={`${inp} w-full mt-1`} value={hold} onChange={e => setHold(e.target.value)} />
        </label>
        <label className="block text-xs text-slate-300">Khi người xác nhận báo đã nhận cọc (gửi cho khách)
          <textarea className={`${inp} w-full mt-1 min-h-[80px]`} value={tpl} onChange={e => setTpl(e.target.value)} />
        </label>
        <div className="text-[11px] text-slate-500">Chỗ tự điền: {'{ngay_nhan} {ngay_tra} {toa_nha} {ten_can} {so_dem} {so_nguoi} {gio_den} {tong_tien} {tien_coc}'}</div>
        <button className={btn} disabled={!!busy || (hold === (v.billHold || '') && tpl === (v.confirmTemplate || ''))} onClick={() => save('msg', { billHold: hold, confirmTemplate: tpl })}>
          {busy === 'msg' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Lưu tin nhắn
        </button>
      </div>

      {deps.length > 0 && (
        <div className={box}>
          <div className="text-sm font-medium text-slate-100">Bill cọc gần đây</div>
          <div className="divide-y divide-white/5 text-xs">
            {deps.slice(0, 15).map(d => (
              <div key={d.id} className="py-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-300">
                {d.status === 'confirmed' ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : d.status === 'rejected' ? <XCircle className="w-4 h-4 text-rose-400" /> : <Clock className="w-4 h-4 text-amber-300" />}
                <b className="text-slate-100">{d.name || 'Khách'}</b>
                <span>{d.booking?.unit_name || d.booking?.unit_code || ''}</span>
                <span>{d.booking?.checkin}{d.booking?.checkout ? ` → ${d.booking.checkout}` : ''}</span>
                {!!d.booking?.deposit_k && <span>cọc {d.booking.deposit_k}k</span>}
                <span className="text-slate-500">gửi {fmt(d.at)}{d.doneAt ? ` · ${d.status === 'confirmed' ? 'xác nhận' : 'báo chưa nhận'} ${fmt(d.doneAt)}` : ' · đang chờ xác nhận'}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
