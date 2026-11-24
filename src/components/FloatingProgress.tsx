import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { Loader2, ChevronDown, ChevronUp, PauseCircle } from 'lucide-react';
import { subscribeJobs, getJobs, ProgressJob } from '../utils/progressBus';

// Khung tiến trình nổi ở góc phải màn hình, rộng 1/5 chiều ngang cửa sổ, hiện ở mọi màn hình khi có việc đang chạy
export function FloatingProgress() {
  const jobs = useSyncExternalStore(subscribeJobs, getJobs);
  const [collapsed, setCollapsed] = useState(false);
  const [, setTick] = useState(0);
  const needsTick = jobs.some(j => j.nextAt && j.nextAt > Date.now());
  useEffect(() => {
    if (!needsTick) return;
    const t = setInterval(() => setTick(x => x + 1), 1000);
    return () => clearInterval(t);
  }, [needsTick]);

  if (!jobs.length) return null;

  return (
    <div
      className="fixed right-4 bottom-4 z-[70] rounded-xl border border-[#D4AF37]/40 bg-[#0b1024]/95 shadow-2xl backdrop-blur-md text-xs text-slate-200"
      style={{ width: '20vw', minWidth: 240 }}
      role="status"
      aria-live="polite"
    >
      <button
        type="button"
        onClick={() => setCollapsed(c => !c)}
        className="w-full flex items-center justify-between px-3 py-2 border-b border-white/10 cursor-pointer"
        title={collapsed ? 'Mở rộng' : 'Thu gọn'}
      >
        <span className="flex items-center gap-1.5 font-bold text-amber-200">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D4AF37]" />
          Đang chạy {jobs.length} việc
        </span>
        {collapsed ? <ChevronUp className="w-3.5 h-3.5 text-slate-400" /> : <ChevronDown className="w-3.5 h-3.5 text-slate-400" />}
      </button>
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
