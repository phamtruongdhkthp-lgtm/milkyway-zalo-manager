import { useState } from 'react';

// Giữ giá trị qua các lần mở app (lưu trong máy). Dùng cho mọi cài đặt: tắt/mở app vẫn là lựa chọn lần trước.
export function usePersisted<T>(key: string, initial: T): [T, (v: T | ((p: T) => T)) => void] {
  const fullKey = 'milkyway_zalo_v2_' + key;
  const [val, setVal] = useState<T>(() => {
    try { const raw = localStorage.getItem(fullKey); return raw === null ? initial : (JSON.parse(raw) as T); } catch { return initial; }
  });
  const set = (v: T | ((p: T) => T)) => setVal(prev => {
    const next = typeof v === 'function' ? (v as (p: T) => T)(prev) : v;
    try { localStorage.setItem(fullKey, JSON.stringify(next)); } catch {}
    return next;
  });
  return [val, set];
}
