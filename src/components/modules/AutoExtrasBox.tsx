// Báo cáo sáng qua Zalo / nhắc khách trước ngày nhận phòng / nhắn lại khách hỏi rồi im
import React, { useEffect, useState } from 'react';

const api = () => (window as any).electronAPI;
interface Auto { report_on?: boolean; report_hour?: number; remind_on?: boolean; remind_template?: string; followup_hours?: number; see_media?: boolean; human_on?: boolean; night_slow?: boolean; style_note?: string }
interface Props { uid: string; auto: Auto; onSaved: () => void; flash: (m: string, err?: boolean) => void }

const chip = (on: boolean) => `px-2 py-0.5 rounded border cursor-pointer ${on ? 'border-[#D4AF37]/60 bg-[#D4AF37]/15 text-[#F5E08F] font-semibold' : 'border-white/15 text-slate-400 hover:bg-white/5'}`;

export function AutoExtrasBox({ uid, auto, onSaved, flash }: Props) {
  const [tpl, setTpl] = useState(auto.remind_template || '');
  useEffect(() => { setTpl(auto.remind_template || ''); }, [uid, auto.remind_template]);
  const [style, setStyle] = useState(auto.style_note || '');
  useEffect(() => { setStyle(auto.style_note || ''); }, [uid, auto.style_note]);
  const seeOn = auto.see_media !== false, humanOn = auto.human_on !== false, nightOn = auto.night_slow !== false;
  const set = async (patch: Record<string, unknown>, ok = 'Đã lưu') => {
    const r = await api().aiSetAuto(uid, patch);
    if (r?.ok) { flash(ok); onSaved(); } else flash(r?.error || 'Có lỗi', true);
  };
  const reportOn = auto.report_on !== false, remindOn = auto.remind_on !== false;
  const fh = auto.followup_hours ?? 3, rh = auto.report_hour ?? 8;
  return (
    <>
    <div className="md:col-span-2 grid md:grid-cols-3 gap-2 text-[11px] text-slate-300">
      <div className="rounded-lg border border-fuchsia-500/25 bg-fuchsia-500/5 p-2.5 space-y-1.5">
        <label className="flex items-center gap-2 font-semibold text-fuchsia-200 cursor-pointer">
          <input type="checkbox" checked={seeOn} onChange={e => set({ see_media: e.target.checked })} /> 👁 AI xem ảnh & nghe ghi âm khách gửi
        </label>
        <div className="text-slate-500">Khách gửi ảnh phòng, ảnh chụp màn hình, ghi âm: AI xem/nghe rồi trả lời luôn. Ảnh chuyển khoản: AI đọc số tiền, giờ, người nhận rồi chuyển người xác nhận (không bao giờ tự nói đã nhận tiền). Mỗi ảnh/ghi âm tính 1 lượt xem ảnh. Video, file vẫn chuyển anh/chị.</div>
      </div>
      <div className="rounded-lg border border-pink-500/25 bg-pink-500/5 p-2.5 space-y-1.5">
        <label className="flex items-center gap-2 font-semibold text-pink-200 cursor-pointer">
          <input type="checkbox" checked={humanOn} onChange={e => set({ human_on: e.target.checked })} /> 🙋 Nhắn giống người thật
        </label>
        <div className="text-slate-500">Đánh dấu "đã xem" rồi mới gõ; thời gian gõ theo độ dài tin; chia 1–3 tin ngắn mỗi tin một ý; khách cảm ơn/ok thì thả ❤️ hoặc 👍. Lưu ý: tin của khách sẽ hiện "đã xem" trên điện thoại của anh/chị.</div>
        <label className="flex items-center gap-2 cursor-pointer pt-1">
          <input type="checkbox" checked={nightOn} onChange={e => set({ night_slow: e.target.checked })} /> 🌙 Ban đêm (23h–6h) trả lời chậm hơn 1–4 phút
        </label>
      </div>
      <div className="rounded-lg border border-teal-500/25 bg-teal-500/5 p-2.5 space-y-1.5">
        <div className="font-semibold text-teal-200">✍️ Giọng nhắn của tôi</div>
        <textarea value={style} onChange={e => setStyle(e.target.value)} rows={3} className="w-full bg-slate-950 border border-white/15 rounded-lg px-2 py-1 text-[11px] text-white" placeholder={'Vd: hay mở đầu "Dạ", cuối câu "nha anh", viết tắt k/đc, ít emoji, câu ngắn'} />
        <div className="flex items-center gap-2">
          <button onClick={() => set({ style_note: style }, 'Đã lưu giọng nhắn')} disabled={style === (auto.style_note || '')} className="px-2 py-0.5 rounded bg-[#D4AF37] disabled:opacity-40 text-black font-bold cursor-pointer">Lưu</button>
          <span className="text-slate-500">AI tự học thêm từ ~15 tin anh/chị tự nhắn khách gần đây (bỏ tin có số tài khoản, số điện thoại).</span>
        </div>
      </div>
    </div>
    <div className="md:col-span-2 grid md:grid-cols-3 gap-2 text-[11px] text-slate-300">
      <div className="rounded-lg border border-sky-500/25 bg-sky-500/5 p-2.5 space-y-1.5">
        <label className="flex items-center gap-2 font-semibold text-sky-200 cursor-pointer">
          <input type="checkbox" checked={reportOn} onChange={e => set({ report_on: e.target.checked })} /> ☀️ Báo cáo buổi sáng qua Zalo
        </label>
        <div className="flex flex-wrap items-center gap-1">Gửi lúc
          {[6, 7, 8, 9, 10].map(h => <button key={h} disabled={!reportOn} onClick={() => set({ report_hour: h })} className={chip(rh === h) + ' disabled:opacity-40'}>{h}h</button>)}
        </div>
        <div className="text-slate-500">Nhắn cho người xác nhận: hôm qua bao nhiêu khách hỏi, bao nhiêu khách cọc, bill đang chờ, việc cần xử lý, hôm nay ai nhận phòng. Sáng thứ 2 nhắc thêm các câu AI chưa trả lời được.</div>
      </div>
      <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-2.5 space-y-1.5">
        <label className="flex items-center gap-2 font-semibold text-emerald-200 cursor-pointer">
          <input type="checkbox" checked={remindOn} onChange={e => set({ remind_on: e.target.checked })} /> 🏠 Nhắc khách trước ngày nhận phòng
        </label>
        <textarea value={tpl} onChange={e => setTpl(e.target.value)} disabled={!remindOn} rows={3} className="w-full bg-slate-950 border border-white/15 rounded-lg px-2 py-1 text-[11px] text-white disabled:opacity-40" placeholder="Để trống = không nhắn khách (chỉ báo trong báo cáo sáng)" />
        <div className="flex items-center gap-2">
          <button onClick={() => set({ remind_template: tpl }, 'Đã lưu tin nhắc nhận phòng')} disabled={!remindOn || tpl === (auto.remind_template || '')} className="px-2 py-0.5 rounded bg-[#D4AF37] disabled:opacity-40 text-black font-bold cursor-pointer">Lưu</button>
          <span className="text-slate-500">Gửi 17h–21h hôm trước, cho khách đã xác nhận cọc. Chèn được: {'{ngay_nhan} {ngay_tra} {ten_can} {toa_nha} {so_dem} {so_nguoi} {gio_den}'}</span>
        </div>
      </div>
      <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-2.5 space-y-1.5">
        <div className="font-semibold text-amber-200">🔁 Nhắn lại khách hỏi rồi im</div>
        <div className="flex flex-wrap items-center gap-1">Sau
          {[[0, 'Tắt'], [2, '2 tiếng'], [3, '3 tiếng'], [6, '6 tiếng'], [12, '12 tiếng']].map(([h, l]) => <button key={h} onClick={() => set({ followup_hours: h })} className={chip(fh === h)}>{l}</button>)}
        </div>
        <div className="text-slate-500">Khách hỏi giá / hỏi phòng xong không trả lời: AI nhắn lại ĐÚNG 1 LẦN (8h–21h), hỏi nhẹ khách còn cần phòng không. Khách đã chào/cảm ơn, đã cọc, hoặc anh/chị đang tự nhắn thì không nhắn.</div>
      </div>
    </div>
    </>
  );
}
