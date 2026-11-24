import React, { useEffect, useState } from 'react';
import { Pause, Play, Square, Clock, ShieldAlert, Loader2, CheckCircle2 } from 'lucide-react';
import { formatDuration } from '../utils/sendGuard';

// Thanh tiến trình dùng chung cho các màn gửi: % hoàn thành, đếm ngược tới số tiếp theo,
// trạng thái "Zalo tạm khoá tìm số" kèm giờ tự chạy lại, và nút Tạm dừng / Dừng ngay.
export interface SendProgressProps {
  title: string;
  total: number;
  processed: number;
  success: number;
  failed: number;
  skipped: number;
  isRunning: boolean;
  isPaused: boolean;
  delaySeconds: number;
  /** Mốc thời gian (ms) được xử lý số tiếp theo; 0 = đang xử lý ngay */
  nextDueAt: number;
  /** Đang gửi số nào (hiện ngay trên thanh) */
  currentLabel?: string;
  /** Zalo đang khoá tìm số tới lúc nào (ms) */
  limitedUntil?: number;
  limitedMessage?: string;
  onPause?: () => void;
  onResume?: () => void;
  /** đơn vị hiển thị: 'số' (mặc định) hoặc 'người' */
  unit?: string;
  onStop: () => void;
}

const clock = (ms: number) => new Date(ms).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });

export default function SendProgressPanel(p: SendProgressProps) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!p.isRunning) return;
    const t = setInterval(() => tick(x => x + 1), 1000);
    return () => clearInterval(t);
  }, [p.isRunning]);

  if (!p.isRunning && p.processed === 0) return null;

  const now = Date.now();
  const pct = p.total > 0 ? Math.round((p.processed / p.total) * 100) : 0;
  const remaining = Math.max(0, p.total - p.processed);
  const waitLeft = Math.max(0, Math.ceil((p.nextDueAt - now) / 1000));
  const limitLeft = p.limitedUntil ? Math.max(0, Math.ceil((p.limitedUntil - now) / 1000)) : 0;
  const etaSec = limitLeft + Math.max(0, remaining - 1) * p.delaySeconds + (remaining > 0 ? waitLeft : 0);
  const done = !p.isRunning && p.processed > 0;

  let state: React.ReactNode;
  let tone = 'border-[#D4AF37]/40';
  if (done) {
    state = <span className="flex items-center gap-1.5 text-emerald-300"><CheckCircle2 className="w-4 h-4" />Đã dừng / hoàn tất: xử lý {p.processed}/{p.total} {p.unit || 'số'}</span>;
    tone = 'border-emerald-500/40';
  } else if (limitLeft > 0) {
    tone = 'border-rose-500/60';
    state = (
      <span className="flex items-start gap-1.5 text-rose-200">
        <ShieldAlert className="w-4 h-4 flex-shrink-0 mt-0.5 text-rose-400" />
        <span>
          <b>Zalo tạm khoá tìm số điện thoại.</b> Đã tự dừng, sẽ <b>tự chạy tiếp lúc {clock(p.limitedUntil!)}</b> (còn {formatDuration(limitLeft)}).
          {p.limitedMessage ? <span className="block text-[10px] text-rose-300/70 mt-0.5">Zalo báo: “{p.limitedMessage}”</span> : null}
        </span>
      </span>
    );
  } else if (p.isPaused) {
    state = <span className="flex items-center gap-1.5 text-amber-300"><Pause className="w-4 h-4" />Đang tạm dừng</span>;
  } else if (waitLeft > 0) {
    state = <span className="flex items-center gap-1.5 text-slate-200"><Clock className="w-4 h-4 text-[#D4AF37]" />Giãn cách: {p.unit || 'số'} tiếp theo sau <b className="font-mono text-[#F5E08F] w-8 inline-block text-right">{waitLeft}s</b></span>;
  } else {
    state = <span className="flex items-center gap-1.5 text-slate-200"><Loader2 className="w-4 h-4 animate-spin text-[#D4AF37]" />Đang xử lý{p.currentLabel ? <> {p.unit === 'người' ? '' : 'số '}<b className="font-mono">{p.currentLabel}</b></> : '…'}</span>;
  }

  return (
    <div className={`sticky top-0 z-20 glass-card-gold rounded-2xl p-4 border ${tone} space-y-2.5 shadow-xl`}>
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-bold text-white">{p.title}</div>
          <div className="text-xs mt-1">{state}</div>
        </div>
        {p.isRunning && (
          <div className="flex items-center gap-2 flex-shrink-0">
            {!p.onPause ? null : p.isPaused ? (
              <button onClick={p.onResume} className="px-3 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-500/40 text-xs font-bold flex items-center gap-1.5 cursor-pointer">
                <Play className="w-3.5 h-3.5" />Tiếp tục
              </button>
            ) : (
              <button onClick={p.onPause} className="px-3 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-500/40 text-xs font-bold flex items-center gap-1.5 cursor-pointer">
                <Pause className="w-3.5 h-3.5" />Tạm dừng
              </button>
            )}
            <button onClick={p.onStop} className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-md">
              <Square className="w-3.5 h-3.5 fill-current" />Dừng ngay
            </button>
          </div>
        )}
      </div>

      <div className="w-full h-3 rounded-full bg-slate-800 overflow-hidden">
        <div
          className={`h-full transition-all duration-500 ${limitLeft > 0 ? 'bg-rose-500' : 'bg-gradient-to-r from-amber-500 via-[#D4AF37] to-emerald-400'}`}
          style={{ width: `${pct}%` }}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] text-slate-300">
        <span><b className="text-white">{p.processed}/{p.total}</b> {p.unit || 'số'} ({pct}%)</span>
        <span className="text-emerald-300">Thành công {p.success}</span>
        <span className="text-rose-300">Thất bại {p.failed}</span>
        <span className="text-slate-400">Bỏ qua {p.skipped}</span>
        <span className="text-slate-400">Giãn cách {p.delaySeconds} giây/{p.unit || 'số'} (±15%)</span>
        {p.isRunning && remaining > 0 && <span className="text-slate-400">Còn lại ~{formatDuration(etaSec)}</span>}
      </div>
    </div>
  );
}
