import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { Loader2, ChevronDown, ChevronUp, PauseCircle, Minus } from 'lucide-react';
import { subscribeJobs, getJobs, ProgressJob } from '../utils/progressBus';
import { subscribeChats, getChats, chatLayout } from '../utils/chatHost';
import { useWindowWidth } from './ChatHost';

const MINI_KEY = 'milkyway_zalo_v2_progress_mini';

// Khung tiến trình nổi ở góc phải màn hình, rộng 1/5 chiều ngang cửa sổ, hiện ở mọi màn hình khi có việc đang chạy
export function FloatingProgress() {
  const jobs = useSyncExternalStore(subscribeJobs, getJobs);
  const [collapsed, setCollapsed] = useState(false);
  // Thu thành nút tròn nhỏ có vòng % (nhớ lựa chọn)
  const [mini, setMiniState] = useState<boolean>(() => { try { return localStorage.getItem(MINI_KEY) === '1'; } catch { return false; } });
  const setMini = (v: boolean) => { setMiniState(v); try { localStorage.setItem(MINI_KEY, v ? '1' : '0'); } catch {} };
  // Né khung chat Zalo đang mở ở góc phải: dời sang bên trái các khung chat
  const chats = useSyncExternalStore(subscribeChats, getChats);
  const winW = useWindowWidth();
  const dock = chatLayout(chats, winW).dockWidth;
  const right = dock ? dock + 12 : 16;
  const panelW = Math.max(240, winW * 0.2);
  // Không đủ chỗ bên trái khung chat (chừa menu trái ~300px) -> tự thu thành nút tròn
  const forcedMini = dock > 0 && winW - right - 300 < panelW;
  const [, setTick] = useState(0);
  const needsTick = jobs.some(j => j.nextAt && j.nextAt > Date.now());
  useEffect(() => {
    if (!needsTick) return;
    const t = setInterval(() => setTick(x => x + 1), 1000);
    return () => clearInterval(t);
  }, [needsTick]);

  if (!jobs.length) return null;

  if (mini || forcedMini) {
    const pcts = jobs.map(pctOf).filter((p): p is number => p !== null);
    const pct = pcts.length ? Math.round(pcts.reduce((a, b) => a + b, 0) / pcts.length) : null;
    const R = 18, C = 2 * Math.PI * R;
    return (
      <button
        type="button"
        onClick={() => { if (forcedMini && !mini) alert(jobs.map(j => `• ${j.label}${j.total ? ` — ${j.done || 0}/${j.total}` : ''}${j.detail ? ` (${j.detail})` : ''}`).join('\n')); else setMini(false); }}
        className="fixed z-[70] w-12 h-12 rounded-full bg-[#0b1024]/95 border border-[#D4AF37]/50 shadow-2xl flex items-center justify-center cursor-pointer hover:scale-105 transition-transform"
        style={{ right, bottom: 12, transition: 'right 0.25s ease' }}
        title={`Đang chạy ${jobs.length} việc${pct !== null ? ` · ${pct}%` : ''} — ${forcedMini && !mini ? 'bấm để xem (khung chat đang chiếm chỗ)' : 'bấm để mở rộng'}`}
        role="status"
      >
        <svg width="44" height="44" className="absolute -rotate-90">
          <circle cx="22" cy="22" r={R} fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="3" />
          {pct !== null && <circle cx="22" cy="22" r={R} fill="none" stroke="#D4AF37" strokeWidth="3" strokeDasharray={C} strokeDashoffset={C * (1 - pct / 100)} strokeLinecap="round" />}
        </svg>
        {pct !== null
          ? <span className="text-[10px] font-bold text-amber-200">{pct}%</span>
          : <Loader2 className="w-4 h-4 animate-spin text-[#D4AF37]" />}
        {jobs.length > 1 && <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#D4AF37] text-black text-[9px] font-bold flex items-center justify-center">{jobs.length}</span>}
      </button>
    );
  }

  return (
    <div
      className="fixed bottom-4 z-[70] rounded-xl border border-[#D4AF37]/40 bg-[#0b1024]/95 shadow-2xl backdrop-blur-md text-xs text-slate-200"
      style={{ width: '20vw', minWidth: 240, right, transition: 'right 0.25s ease' }}
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center border-b border-white/10">
        <button
          type="button"
          onClick={() => setCollapsed(c => !c)}
          className="flex-1 flex items-center justify-between px-3 py-2 cursor-pointer"
          title={collapsed ? 'Mở rộng' : 'Thu gọn'}
        >
          <span className="flex items-center gap-1.5 font-bold text-amber-200">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D4AF37]" />
            Đang chạy {jobs.length} việc
          </span>
          {collapsed ? <ChevronUp className="w-3.5 h-3.5 text-slate-400" /> : <ChevronDown className="w-3.5 h-3.5 text-slate-400" />}
        </button>
        <button type="button" onClick={() => setMini(true)} className="px-2 py-2 text-slate-400 hover:text-white cursor-pointer" title="Thu thành nút tròn nhỏ">
          <Minus className="w-3.5 h-3.5" />
        </button>
      </div>
      {collapsed ? (
        <div className="px-3 py-2 space-y-1.5">
          {jobs.map(j => <Bar key={j.id} job={j} />)}
        </div>
      ) : (
        <div className="px-3 py-2 space-y-3 max-h-[50vh] overflow-y-auto">
          {jobs.map(j => <JobRow key={j.id} job={j} />)}
        </div>
      )}
    </div>
  );
}

function pctOf(j: ProgressJob): number | null {
  if (typeof j.percent === 'number') return Math.max(0, Math.min(100, j.percent));
  if (j.total && j.total > 0) return Math.max(0, Math.min(100, Math.round(((j.done || 0) / j.total) * 100)));
  return null;
}

function Bar({ job }: { job: ProgressJob }) {
  const pct = pctOf(job);
  return (
    <div className="h-1.5 rounded-full bg-white/10 overflow-hidden relative">
      {pct === null ? (
        <div className="absolute inset-y-0 w-1/3 rounded-full bg-gradient-to-r from-[#D4AF37] to-amber-200 mw-indeterminate" />
      ) : (
        <div
          className={`h-full rounded-full transition-all duration-500 ${job.paused ? 'bg-slate-400' : 'bg-gradient-to-r from-[#D4AF37] to-amber-200'}`}
          style={{ width: `${pct}%` }}
        />
      )}
    </div>
  );
}

function JobRow({ job }: { job: ProgressJob }) {
  const pct = pctOf(job);
  const wait = job.nextAt ? Math.max(0, Math.ceil((job.nextAt - Date.now()) / 1000)) : 0;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-white truncate" title={job.label}>
          {job.paused && <PauseCircle className="inline w-3.5 h-3.5 mr-1 text-slate-400 -mt-0.5" />}
          {job.label}
        </span>
        <span className="font-mono text-[11px] text-amber-200 flex-shrink-0">
          {job.total ? `${job.done || 0}/${job.total}` : ''}{pct !== null ? ` · ${pct}%` : ''}
        </span>
      </div>
      <Bar job={job} />
      {(job.detail || wait > 0 || job.paused) && (
        <div className="text-[10px] text-slate-400 truncate" title={job.detail}>
          {job.paused ? 'Đang tạm dừng' : wait > 0 ? `Người kế tiếp sau ${wait}s` : ''}
          {job.detail && (job.paused || wait > 0 ? ' · ' : '')}
          {job.detail}
        </div>
      )}
    </div>
  );
}
