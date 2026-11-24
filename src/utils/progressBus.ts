// Thanh tiến trình chung của cả app: mọi việc đang chạy (gửi tin, kết bạn, quét nhóm, đồng bộ...) báo vào đây,
// khung nổi ở góc phải màn hình (FloatingProgress) hiển thị tất cả, ở bất kỳ màn hình nào.
import { useEffect } from 'react';

export interface ProgressJob {
  id: string;
  label: string;          // vd "Chiến dịch nhắn tin"
  detail?: string;        // vd "Đang gửi: Nguyễn Văn A · từ Phạm Trường"
  done?: number;          // đã xử lý
  total?: number;         // tổng; không có -> thanh chạy liên tục (không biết trước tổng)
  percent?: number;       // dùng khi chỉ biết phần trăm
  paused?: boolean;
  nextAt?: number;        // mốc thời gian gửi người kế tiếp (đếm ngược)
  startedAt: number;
}

const jobs = new Map<string, ProgressJob>();
let snapshot: ProgressJob[] = [];
const listeners = new Set<() => void>();
const emit = () => {
  snapshot = Array.from(jobs.values()).sort((a, b) => a.startedAt - b.startedAt);
  listeners.forEach(l => l());
};

export function subscribeJobs(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}
export function getJobs() {
  return snapshot;
}

/** Bắt đầu / cập nhật 1 việc */
export function setJob(id: string, patch: Omit<Partial<ProgressJob>, 'id' | 'startedAt'> & { label?: string }) {
  const prev = jobs.get(id);
  const next: ProgressJob = { ...(prev || { id, label: patch.label || id, startedAt: Date.now() }), ...patch, id } as ProgressJob;
  if (prev && JSON.stringify(prev) === JSON.stringify(next)) return;
  jobs.set(id, next);
  emit();
}

/** Kết thúc 1 việc (khung tự ẩn khi không còn việc nào) */
export function endJob(id: string) {
  if (jobs.delete(id)) emit();
}

/** Chạy 1 việc có thời gian: hiện thanh tiến trình trong lúc chạy, xong tự ẩn */
export async function withJob<T>(id: string, label: string, fn: () => Promise<T>, detail?: string): Promise<T> {
  setJob(id, { label, detail });
  try { return await fn(); } finally { endJob(id); }
}

/** Dùng trong màn hình: job = null -> không có việc; khác null -> hiện/cập nhật */
export function useProgressJob(id: string, job: (Omit<Partial<ProgressJob>, 'id' | 'startedAt'> & { label: string }) | null) {
  const key = job ? JSON.stringify(job) : '';
  useEffect(() => {
    if (job) setJob(id, job); else endJob(id);
  }, [id, key]);
  useEffect(() => () => endJob(id), [id]);
}
