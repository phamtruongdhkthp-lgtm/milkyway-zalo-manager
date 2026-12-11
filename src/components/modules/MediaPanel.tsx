import React, { useCallback, useEffect, useState } from 'react';
import { FolderOpen, Loader2, RefreshCw, Save, CheckCircle2, AlertTriangle, Link2, Film, Image as ImageIcon, Send, HardDrive, Cloud } from 'lucide-react';

// Kho ảnh / video theo thư mục (electron/media.cjs): Google Drive + thư mục trên máy
type Album = { id: string; name: string; unit: { code: string; alias: string } | null; images: number; videos: number; sources: string[]; thumbs: string[]; videoNames: string[] };
type MediaView = {
  driveUrl: string; localDir: string; every: number; lastSyncAt: number; lastTryAt: number; lastError: string; syncing: boolean;
  localError: string; skipped: string[]; driveFiles: number; localFiles: number; albums: Album[];
  limits: { perSendImages: number; perSendVideos: number; imageMB: number; videoMB: number };
};
const EVERY = [[15, '15 phút'], [30, '30 phút'], [60, '1 tiếng'], [180, '3 tiếng'], [360, '6 tiếng']] as const;
const api = () => (window as any).electronAPI;
const fmt = (t: number) => (t ? new Date(t).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : '');

export function MediaPanel({ uid }: { uid: string }) {
  const [v, setV] = useState<MediaView | null>(null);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [showSkipped, setShowSkipped] = useState(false);
  const load = useCallback(async () => {
    const r = await api()?.mediaGet?.(uid);
    if (r?.ok) { setV(r); setUrl(u => (u && u !== r.driveUrl ? u : r.driveUrl)); }
  }, [uid]);
  useEffect(() => { setV(null); setUrl(''); setErr(''); setNote(''); load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, [load]);
  useEffect(() => {
    const off = api()?.onMediaUpdate?.((d: any) => { if (!d?.uid || String(d.uid) === String(uid).replace(/^zacc-/, '')) load(); });
    return () => { try { off?.(); } catch {} };
  }, [uid, load]);

  const run = async (key: string, fn: () => Promise<any>, keep = true) => {
    setBusy(key); setErr(''); setNote('');
    try {
      const r = await fn();
      if (!r?.ok) setErr(r?.error || 'Lỗi');
      else if (keep && r.albums) { setV(r); setUrl(r.driveUrl); }
      return r;
    } finally { setBusy(''); }
  };
  const testSend = async (a: Album) => {
    const r = await run('test:' + a.id, () => api().mediaTestSend(uid, a.id), false);
    if (r?.ok) setNote(`Đã gửi thử album "${a.unit ? a.unit.alias : a.name}" vào "Cloud của tôi": ${r.photos} ảnh${r.videos ? `, ${r.videos} video (${r.modes.join(', ')})` : ''}. Mở Zalo trên điện thoại để xem.`);
  };

  const card = 'rounded-2xl border border-white/10 bg-slate-900/50 backdrop-blur';
  if (!v) return <div className={`${card} p-8 text-center text-sm text-slate-400`}><Loader2 className="w-5 h-5 animate-spin inline mr-2" />Đang mở...</div>;
  const urlDirty = url.trim() !== v.driveUrl;
  const btn = 'flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-white/15 text-slate-200 hover:bg-white/5 text-sm cursor-pointer disabled:opacity-50';
  return (
    <div className={`${card} p-5 space-y-4`}>
      <div className="flex items-start gap-3">
        <FolderOpen className="w-5 h-5 text-[#D4AF37] flex-shrink-0 mt-0.5" />
        <div className="text-xs text-slate-300 leading-relaxed space-y-1">
          <div>
            AI tự gửi <b>ảnh và video</b> cho khách lấy từ <b>thư mục Google Drive</b> và/hoặc <b>thư mục trên máy</b>.
            Trong thư mục, mỗi <b>thư mục con = 1 album</b>. Đặt tên thư mục con <b>đúng mã căn</b> trong lịch phòng (vd <code className="text-[#F5E08F]">A1504</code>) để AI biết đó là ảnh của căn nào;
            thư mục khác đặt tên tuỳ ý (vd <code className="text-[#F5E08F]">Tiện ích</code>, <code className="text-[#F5E08F]">Bãi xe</code>). File để ngay ngoài cùng = album <b>Chung</b>.
          </div>
          <div className="text-slate-400">
            Khách hỏi xem ảnh / video căn nào thì AI gửi album đó: tối đa {v.limits.perSendImages} ảnh (gộp 1 tin) + {v.limits.perSendVideos} video, theo thứ tự tên file (đặt 01, 02... để chọn ảnh đẹp lên trước).
            Album đã gửi cho khách nào thì không gửi lại. Ảnh: JPG, PNG, WEBP (≤ {v.limits.imageMB} MB). Video: <b>MP4</b> (≤ {v.limits.videoMB} MB, nên dưới 1 phút).
            Tên file có nghĩa (vd "phong ngu.jpg", "video tong quan.mp4") giúp AI hiểu rõ hơn.
          </div>
        </div>
      </div>

      {/* Google Drive */}
      <div className="rounded-xl border border-white/10 bg-slate-950/40 p-4 space-y-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-100"><Cloud className="w-4 h-4 text-sky-300" /> Thư mục Google Drive</div>
        <div className="text-xs text-amber-200/90">Thư mục phải chia sẻ: Chia sẻ → "Bất kỳ ai có đường liên kết" → Người xem. App chỉ đọc danh sách, KHÔNG tải về máy; khách hỏi album nào mới tải đúng album đó, gửi xong xoá ngay (khách không thấy link Drive).</div>
        <div className="flex flex-col md:flex-row gap-2">
          <div className="relative flex-1">
            <Link2 className="w-4 h-4 absolute left-3 top-2.5 text-slate-500" />
            <input value={url} onChange={e => setUrl(e.target.value)} placeholder="https://drive.google.com/drive/folders/..."
              className="w-full bg-slate-950 border border-white/15 rounded-lg pl-9 pr-3 py-2 text-sm text-white placeholder:text-slate-500" />
          </div>
          <button onClick={() => run('save', () => api().mediaSet(uid, { driveUrl: url.trim() }))} disabled={!urlDirty || !!busy}
            className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#D4AF37] hover:bg-[#e6c14a] disabled:opacity-50 text-black font-bold text-sm cursor-pointer">
            {busy === 'save' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} {url.trim() ? 'Lưu và đọc danh sách' : 'Bỏ link'}
          </button>
          {v.driveUrl && !urlDirty && (
            <button onClick={() => run('sync', () => api().mediaSync(uid))} disabled={!!busy || v.syncing} className={btn}>
              <RefreshCw className={`w-4 h-4 ${busy === 'sync' || v.syncing ? 'animate-spin' : ''}`} /> {v.syncing ? 'Đang đọc...' : 'Đồng bộ ngay'}
            </button>
          )}
        </div>
        {v.driveUrl && (
          <>
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-300">
              Tự đồng bộ Drive mỗi:
              {EVERY.map(([m, label]) => (
                <label key={m} className={`px-2 py-0.5 rounded border cursor-pointer ${v.every === m ? 'border-[#D4AF37]/60 bg-[#D4AF37]/15 text-[#F5E08F]' : 'border-white/15 text-slate-400'}`}>
                  <input type="radio" name={`media-every-${uid}`} className="hidden" checked={v.every === m} disabled={!!busy}
                    onChange={() => run('every', () => api().mediaSet(uid, { every: m }))} />{label}
                </label>
              ))}
            </div>
            {v.lastError ? (
              <div className="flex items-start gap-2 text-xs text-rose-200"><AlertTriangle className="w-4 h-4 flex-shrink-0" /> Lần tải gần nhất ({fmt(v.lastTryAt)}) lỗi: {v.lastError}</div>
            ) : v.lastSyncAt ? (
              <div className="flex items-start gap-2 text-xs text-emerald-200"><CheckCircle2 className="w-4 h-4 flex-shrink-0" /> Đã đồng bộ lúc {fmt(v.lastSyncAt)}: {v.driveFiles} file trên Drive (không lưu trên máy).</div>
            ) : v.syncing ? <div className="text-xs text-slate-400">Đang đọc danh sách file trên Drive...</div> : null}
          </>
        )}
      </div>

      {/* Thư mục trên máy */}
      <div className="rounded-xl border border-white/10 bg-slate-950/40 p-4 space-y-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-100"><HardDrive className="w-4 h-4 text-emerald-300" /> Thư mục trên máy tính</div>
        <div className="flex flex-col md:flex-row md:items-center gap-2">
          <div className="flex-1 min-w-0 bg-slate-950 border border-white/15 rounded-lg px-3 py-2 text-sm text-slate-200 truncate">{v.localDir || <span className="text-slate-500">Chưa chọn thư mục</span>}</div>
          <button onClick={() => run('pick', () => api().mediaPickDir(uid))} disabled={!!busy}
            className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#D4AF37] hover:bg-[#e6c14a] disabled:opacity-50 text-black font-bold text-sm cursor-pointer">
            <FolderOpen className="w-4 h-4" /> {v.localDir ? 'Đổi thư mục' : 'Chọn thư mục'}
          </button>
          {v.localDir && <button onClick={() => run('open', () => api().mediaOpenDir(uid), false)} disabled={!!busy} className={btn}>Mở thư mục</button>}
          {v.localDir && <button onClick={() => run('unpick', () => api().mediaSet(uid, { localDir: '' }))} disabled={!!busy} className={btn}>Bỏ</button>}
        </div>
        {v.localDir && (v.localError
          ? <div className="flex items-start gap-2 text-xs text-rose-200"><AlertTriangle className="w-4 h-4 flex-shrink-0" /> {v.localError}</div>
          : <div className="text-xs text-slate-400">{v.localFiles} file. Thêm / xoá file trong thư mục là app tự nhận (trong vòng 1 phút).</div>)}
      </div>

      {err && <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{err}</div>}
      {note && <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">{note}</div>}

      {/* Album */}
      <div className="space-y-2">
        <div className="text-sm font-semibold text-slate-100">Album AI đang thấy ({v.albums.length})</div>
        {!v.albums.length ? (
          <div className="p-6 text-center text-sm text-slate-400 rounded-xl border border-white/10">Chưa có ảnh / video nào. Dán link Drive hoặc chọn thư mục ở trên.</div>
        ) : v.albums.map(a => (
          <div key={a.id} className="rounded-xl border border-white/10 bg-slate-950/50 p-3 flex flex-col md:flex-row md:items-center gap-3">
            <div className="flex gap-1.5 flex-shrink-0">
              {a.thumbs.length ? a.thumbs.map((t, i) => <img key={i} src={t} className="w-14 h-14 object-cover rounded-md border border-white/10" />)
                : <div className="w-14 h-14 rounded-md border border-white/10 flex items-center justify-center text-slate-500"><Film className="w-5 h-5" /></div>}
            </div>
            <div className="flex-1 min-w-0 text-xs space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <b className="text-white text-sm">{a.name}</b>
                {a.unit ? <span className="px-1.5 py-0.5 rounded border border-emerald-500/40 text-emerald-300 text-[10px]">khớp lịch: {a.unit.alias}</span>
                  : <span className="px-1.5 py-0.5 rounded border border-white/15 text-slate-400 text-[10px]">album chung</span>}
                <span className="text-slate-500">{a.sources.map(s => (s === 'drive' ? 'Drive' : 'Máy')).join(' + ')}</span>
              </div>
              <div className="text-slate-300 flex items-center gap-3">
                <span className="flex items-center gap-1"><ImageIcon className="w-3.5 h-3.5" /> {a.images} ảnh</span>
                <span className="flex items-center gap-1"><Film className="w-3.5 h-3.5" /> {a.videos} video</span>
                {(a.images > v.limits.perSendImages || a.videos > v.limits.perSendVideos) && <span className="text-amber-300">AI gửi {Math.min(a.images, v.limits.perSendImages)} ảnh + {Math.min(a.videos, v.limits.perSendVideos)} video đầu tiên</span>}
              </div>
              {a.videoNames.length > 0 && <div className="text-slate-500 truncate">Video: {a.videoNames.join(', ')}</div>}
            </div>
            <button onClick={() => testSend(a)} disabled={!!busy} title="Gửi album này vào Cloud của tôi (chính tài khoản này) để xem trước, không gửi cho khách"
              className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-sky-500/15 border border-sky-500/40 text-sky-200 text-xs cursor-pointer flex-shrink-0 disabled:opacity-50">
              {busy === 'test:' + a.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />} Gửi thử vào Cloud của tôi
            </button>
          </div>
        ))}
      </div>

      {v.skipped.length > 0 && (
        <div className="text-xs">
          <button onClick={() => setShowSkipped(s => !s)} className="text-amber-300 underline cursor-pointer">{v.skipped.length} file bị bỏ qua — {showSkipped ? 'ẩn' : 'xem lý do'}</button>
          {showSkipped && <ul className="mt-1 space-y-0.5 text-slate-400 list-disc pl-5">{v.skipped.map((s, i) => <li key={i}>{s}</li>)}</ul>}
        </div>
      )}
    </div>
  );
}
