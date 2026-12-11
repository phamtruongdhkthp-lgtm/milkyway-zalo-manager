import React, { useState } from 'react';

// "Bỏ qua người đã nhắn": dựa trên Sổ đã gửi trong lõi app (nhớ qua nhiều ngày, qua mọi tài khoản).
// Giá trị: 0 = tắt, N > 0 = bỏ qua người đã được gửi trong N ngày gần nhất, -1 = bỏ qua vĩnh viễn.
export const SKIP_SENT_OPTIONS: { value: number; label: string }[] = [
  { value: 7, label: '7 ngày' },
  { value: 14, label: '14 ngày' },
  { value: 30, label: '30 ngày' },
  { value: 60, label: '60 ngày' },
  { value: 90, label: '90 ngày' },
  { value: -1, label: 'mãi mãi' },
];

const PREFIX = 'milkyway_zalo_v2_';

/** Lưu lựa chọn theo từng màn hình; mặc định BẬT, 30 ngày */
export function useSkipSentDays(key: string, initial = 30): [number, (v: number) => void] {
  const [v, setV] = useState<number>(() => {
    try {
      const raw = localStorage.getItem(PREFIX + key);
      if (raw !== null && !Number.isNaN(Number(raw))) return Number(raw);
    } catch {}
    return initial;
  });
  const set = (n: number) => {
    setV(n);
    try { localStorage.setItem(PREFIX + key, String(n)); } catch {}
  };
  return [v, set];
}

const fmtDate = (ts: number) => {
  const d = new Date(ts);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
};

/** Ghi chú cho người bị bỏ qua: "Đã nhắn ngày 12/11/2026 bằng Phạm Trường" */
export function formatSentBefore(res: any, accounts: { id: string; name: string }[]): string {
  const sb = res?.sentBefore;
  if (!sb?.at) return res?.error || 'Đã gửi trước đó';
  const acc = accounts.find(a => a.id === sb.accountId)?.name || '';
  return `Bỏ qua: đã ${sb.kind === 'f' ? 'gửi kết bạn' : 'nhắn tin'} ngày ${fmtDate(sb.at)}${acc ? ` bằng ${acc}` : ''}`;
}

export function formatLedgerDate(ts?: number) {
  return ts ? fmtDate(ts) : '';
}

interface Props {
  value: number;
  onChange: (v: number) => void;
  disabled?: boolean;
  /** 'm' = tin nhắn, 'f' = kết bạn */
  what?: string;
}

export default function SkipSentControl({ value, onChange, disabled, what = 'nhắn tin' }: Props) {
  const on = value !== 0;
  const days = on ? value : 30;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-200 pt-1">
      <label className="flex items-center gap-2 cursor-pointer">
        <input
          type="checkbox"
          checked={on}
          onChange={e => onChange(e.target.checked ? days : 0)}
          disabled={disabled}
          className="w-4 h-4 accent-[#D4AF37]"
        />
        <span>Bỏ qua người <b>đã được {what}</b> trong</span>
      </label>
      <select
        value={days}
        onChange={e => onChange(Number(e.target.value))}
        disabled={disabled || !on}
        className="glass-input rounded-lg px-2 py-1 text-xs disabled:opacity-50"
      >
        {SKIP_SENT_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      <span className="text-[10px] text-slate-400 w-full">
        App nhớ mọi người đã gửi (bằng bất kỳ tài khoản nào trong app, kể cả các ngày trước), nên hôm sau chạy lại không bị gửi trùng. Số lần trước bị lỗi (chưa có Zalo, chặn tìm kiếm, chặn tin người lạ) cũng được nhớ tối đa 30 ngày, hôm sau bỏ qua luôn không tìm lại. Người bị bỏ qua không tính vào giới hạn/ngày.
      </span>
    </div>
  );
}
