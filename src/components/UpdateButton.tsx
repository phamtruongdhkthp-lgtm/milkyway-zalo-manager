// Nút cập nhật app ở góc dưới bên trái (dưới thanh menu)
import React, { useEffect, useState } from 'react';
import { Download, RefreshCw, CheckCircle2, RotateCcw, X, AlertTriangle } from 'lucide-react';
import { getJobs } from '../utils/progressBus';

interface UpdateState {
  status: 'idle' | 'unsupported' | 'checking' | 'latest' | 'available' | 'downloading' | 'ready' | 'installing' | 'error';
  current: string;
  latest: { version: string; notes: string; size: number } | null;
  progress: number;
  error: string;
  supported: boolean;
}

const api = () => (window as any).electronAPI;

export const UpdateButton: React.FC<{ autoCheck?: boolean }> = ({ autoCheck }) => {
  const [s, setS] = useState<UpdateState | null>(null);

  useEffect(() => {
    if (!api()?.updateGet) return;
    api().updateGet().then(setS).catch(() => {});
    if (autoCheck) api().updateCheck?.().then(setS).catch(() => {});
    return api().onUpdateChanged?.((x: UpdateState) => setS(x));
  }, []);

  if (!s) return null;

  const run = async (fn: string) => { try { setS(await api()[fn]()); } catch {} };
  const install = () => {
    const busy = getJobs().length;
    if (busy && !window.confirm(`Đang có ${busy} việc chạy dở (gửi tin, quét nhóm...). Khởi động lại để cập nhật sẽ dừng các việc này. Tiếp tục?`)) return;
    run('updateInstall');
  };
  const mb = (n?: number) => (n ? `${Math.round(n / 1048576)} MB` : '');
  const box = 'mx-3 mb-3 rounded-xl border text-xs';

  if (s.status === 'unsupported') {
    return <div className="mx-3 mb-3 text-[10px] text-slate-500 text-center">Phiên bản {s.current}</div>;
  }

  if (s.status === 'available') {
    return (
      <div className={`${box} p-3 bg-emerald-950/40 border-emerald-500/40`}>
        <div className="text-emerald-300 font-semibold mb-1">Có bản mới {s.latest?.version}</div>
        {s.latest?.notes && <p className="text-[11px] text-slate-300 mb-2 whitespace-pre-line line-clamp-4">{s.latest.notes}</p>}
        <button onClick={() => run('updateDownload')} className="w-full flex items-center justify-center gap-2 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black font-bold cursor-pointer">
          <Download className="w-4 h-4" /> Update ({mb(s.latest?.size)})
        </button>
        <div className="text-[10px] text-slate-400 mt-1.5 text-center">Đang dùng {s.current}</div>
      </div>
    );
  }

  if (s.status === 'downloading') {
    const pct = Math.round((s.progress || 0) * 100);
    return (
      <div className={`${box} p-3 bg-slate-900/70 border-[#D4AF37]/30`}>
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-slate-200 font-semibold">Đang tải bản {s.latest?.version}</span>
          <button onClick={() => run('updateCancel')} title="Huỷ" className="text-slate-400 hover:text-white cursor-pointer"><X className="w-3.5 h-3.5" /></button>
        </div>
        <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
          <div className="h-full bg-[#D4AF37] transition-all" style={{ width: `${pct}%` }} />
        </div>
        <div className="text-[10px] text-slate-400 mt-1">{pct}% · {mb(s.latest?.size)}</div>
      </div>
    );
  }

  if (s.status === 'ready' || s.status === 'installing') {
    return (
      <div className={`${box} p-3 bg-emerald-950/40 border-emerald-500/40`}>
        <div className="text-emerald-300 font-semibold mb-1">Bản {s.latest?.version} đã sẵn sàng</div>
        <p className="text-[11px] text-slate-300 mb-2">Đã kiểm tra chữ ký số. Dữ liệu và tài khoản giữ nguyên.</p>
        <button disabled={s.status === 'installing'} onClick={install} className="w-full flex items-center justify-center gap-2 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-black font-bold cursor-pointer">
          <RotateCcw className="w-4 h-4" /> {s.status === 'installing' ? 'Đang khởi động lại...' : 'Khởi động lại để cập nhật'}
        </button>
      </div>
    );
  }

  // idle / checking / latest / error
  return (
    <div className={`${box} px-3 py-2 bg-slate-900/50 border-white/10 flex items-center justify-between gap-2`}>
      <div className="min-w-0">
        <div className="text-[11px] text-slate-300 flex items-center gap-1">
          {s.status === 'error'
            ? <><AlertTriangle className="w-3 h-3 text-amber-400" /> Không kiểm tra được</>
            : s.status === 'latest'
              ? <><CheckCircle2 className="w-3 h-3 text-emerald-400" /> Bản mới nhất</>
              : 'Phiên bản'}
        </div>
        <div className="text-[10px] text-slate-500 truncate" title={s.error || ''}>v{s.current}</div>
      </div>
      <button
        onClick={() => run('updateCheck')}
        disabled={s.status === 'checking'}
        className="flex items-center gap-1 px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold cursor-pointer disabled:opacity-60"
      >
        <RefreshCw className={`w-3.5 h-3.5 ${s.status === 'checking' ? 'animate-spin' : ''}`} /> Update
      </button>
    </div>
  );
};
