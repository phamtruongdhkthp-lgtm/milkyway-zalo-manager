import React from 'react';
import { Paperclip, X } from 'lucide-react';

export interface PickedFile { path: string; name: string; size: number }

/** Mở màn hình: chuyển file đính kèm đã lưu sang bản sao trong app (file gốc bị xoá/đổi chỗ vẫn gửi được);
 *  file nào không còn trên máy thì bỏ ra và báo tên qua onMissing. */
export function useKeepAttachments(files: PickedFile[], setFiles: (next: PickedFile[]) => void, onMissing?: (names: string[]) => void) {
  React.useEffect(() => {
    const api = (window as any).electronAPI;
    if (!api?.keepFiles || !files.length) return;
    api.keepFiles(files.map(f => f.path)).then((res: (PickedFile | null)[]) => {
      const next: PickedFile[] = [], missing: string[] = [];
      files.forEach((f, i) => { const k = res?.[i]; if (k) next.push({ ...f, path: k.path, size: k.size }); else missing.push(f.name); });
      if (next.some((f, i) => f.path !== files[i]?.path) || next.length !== files.length) setFiles(next);
      if (missing.length) onMissing?.(missing);
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/** Câu báo khi chiến dịch tạm dừng vì thiếu file đính kèm */
export const missingFilesAlert = (err: string) =>
  `${err}\n\nChiến dịch đã TẠM DỪNG để không gửi tin thiếu ảnh/file.\nVào phần đính kèm: bỏ file bị thiếu, chọn lại file (app sẽ tự giữ bản sao), rồi bấm Tiếp tục / chạy lại.`;

const formatFileSize = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

// Nút chọn ảnh/video/file gửi qua Zalo + danh sách file đã chọn (bấm X để bỏ)
export default function AttachmentPicker({ files, onChange, disabled, hint }: {
  files: PickedFile[];
  onChange: (next: PickedFile[]) => void;
  disabled?: boolean;
  hint?: string;
}) {
  const pick = async () => {
    const api = (window as any).electronAPI;
    if (!api?.pickAttachments) {
      alert('Tính năng đính kèm file chỉ dùng được trong ứng dụng máy tính.');
      return;
    }
    const picked: PickedFile[] = await api.pickAttachments();
    if (!picked?.length) return;
    const seen = new Set(files.map(f => f.path));
    onChange([...files, ...picked.filter(f => !seen.has(f.path))]);
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={pick}
          disabled={disabled}
          className="px-3 py-1.5 rounded-xl bg-slate-800/80 hover:bg-slate-700 border border-white/10 hover:border-[#D4AF37]/50 text-xs font-semibold text-slate-200 flex items-center space-x-1.5 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <Paperclip className="w-3.5 h-3.5 text-[#D4AF37]" />
          <span>Thêm file đính kèm{files.length ? ` (${files.length})` : ''}</span>
        </button>
        {hint && <span className="text-[10px] text-slate-500">{hint}</span>}
      </div>
      {files.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {files.map(f => (
            <div key={f.path} className="flex items-center space-x-1.5 pl-2 pr-1 py-1 rounded-lg bg-slate-900/80 border border-white/10 text-[11px] text-slate-200 max-w-[260px]" title={f.path}>
              <Paperclip className="w-3 h-3 text-slate-400 flex-shrink-0" />
              <span className="truncate">{f.name}</span>
              <span className="text-slate-500 flex-shrink-0">{formatFileSize(f.size)}</span>
              <button
                type="button"
                onClick={() => onChange(files.filter(x => x.path !== f.path))}
                disabled={disabled}
                className="p-0.5 rounded hover:bg-white/10 text-slate-400 hover:text-red-300 cursor-pointer"
                title="Bỏ file này"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
