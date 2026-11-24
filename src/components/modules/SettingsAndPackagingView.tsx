import React, { useState, useEffect } from 'react';
import { Settings, Laptop, Database } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { getChatKeepAliveMinutes, setChatKeepAliveMinutes } from '../../utils/chatHost';
import { LicenseCard } from '../LicenseGate';

// Màn Cài đặt: chỉ còn 2 tuỳ chọn chạy ngầm (đều hoạt động thật, lưu lại sau khi tắt app) + Thoát hẳn
export const SettingsAndPackagingView: React.FC = () => {
  const { addLog } = useApp();
  const api = typeof window !== 'undefined' ? (window as any).electronAPI : null;

  const [autoStart, setAutoStart] = useState<boolean>(false);
  const [minimizeToTray, setMinimizeToTray] = useState<boolean>(false);
  const [busy, setBusy] = useState<'tray' | 'auto' | null>(null);
  const [chatKeepAlive, setChatKeepAlive] = useState<number>(() => getChatKeepAliveMinutes());

  useEffect(() => {
    api?.getAutoStart?.().then((r: any) => setAutoStart(Boolean(r?.enabled))).catch(() => {});
    api?.getMinimizeToTray?.().then((r: any) => setMinimizeToTray(Boolean(r?.enabled))).catch(() => {});
    // Đổi bằng chuột phải ở biểu tượng khay -> cập nhật công tắc ở đây
    const off = api?.onSystemSettingsChanged?.((s: any) => {
      if (typeof s?.minimizeToTray === 'boolean') setMinimizeToTray(s.minimizeToTray);
      if (typeof s?.autoStart === 'boolean') setAutoStart(s.autoStart);
    });
    return () => { if (typeof off === 'function') off(); };
  }, []);

  const handleToggleMinimizeToTray = async (val: boolean) => {
    if (!api?.setMinimizeToTray) { alert('Chức năng này chỉ dùng được trong ứng dụng máy tính.'); return; }
    setBusy('tray');
    try {
      const r = await api.setMinimizeToTray(val);
      setMinimizeToTray(Boolean(r?.enabled));
      addLog('info', 'Cài đặt hệ thống', r?.enabled ? 'Đã bật: bấm [X] sẽ ẩn xuống khay hệ thống, app vẫn chạy ngầm' : 'Đã tắt: bấm [X] sẽ thoát hẳn app');
    } finally { setBusy(null); }
  };

  const handleToggleAutoStart = async (val: boolean) => {
    if (!api?.setAutoStart) { alert('Chức năng này chỉ dùng được trong ứng dụng máy tính.'); return; }
    setBusy('auto');
    try {
      const r = await api.setAutoStart(val);
      setAutoStart(Boolean(r?.enabled));
      if (!r?.success) {
        alert('Windows không cho thay đổi tự khởi động: ' + (r?.error || 'không rõ lý do'));
      } else {
        addLog('info', 'Cài đặt hệ thống', r.enabled ? 'Đã bật tự khởi động cùng Windows (chạy ngầm dưới khay)' : 'Đã tắt tự khởi động cùng Windows');
      }
    } finally { setBusy(null); }
  };

  const handleQuitApp = () => {
    if (confirm('Bạn có chắc chắn muốn THOÁT HOÀN TOÀN ứng dụng Milkyway Zalo Manager? (Các kết nối Zalo và chiến dịch đang chạy sẽ dừng)')) {
      if (api?.quitApp) api.quitApp();
      else window.close();
    }
  };

  // ===== Sao lưu & khôi phục =====
  const { exportDatabaseJson, restoreFromBackupText } = useApp();
  const [backups, setBackups] = useState<{ name: string; size: number; time: string; auto: boolean }[]>([]);
  const [backupDir, setBackupDir] = useState('');
  const [appInfo, setAppInfo] = useState<{ version?: string; sessionEncrypted?: boolean }>({});
  const refreshBackups = () => api?.listBackups?.().then((r: any) => { setBackups(r?.files || []); setBackupDir(r?.dir || ''); }).catch(() => {});
  useEffect(() => {
    refreshBackups();
    api?.getAppInfo?.().then((i: any) => setAppInfo(i || {})).catch(() => {});
  }, []);
  const handleBackupNow = async () => {
    if (!api?.saveBackup) { alert('Chức năng này chỉ dùng được trong ứng dụng máy tính.'); return; }
    const r = await api.saveBackup(exportDatabaseJson(), false);
    if (r?.success) { addLog('success', 'Sao lưu', `Đã tạo bản sao lưu ${r.name}`); refreshBackups(); }
    else alert('Không sao lưu được: ' + (r?.error || 'lỗi không rõ'));
  };
  const doRestore = (label: string, content: string) => {
    if (!confirm(`Khôi phục từ "${label}"?\n\nKhách hàng, nhóm và chiến dịch hiện tại sẽ được THAY bằng dữ liệu trong bản sao lưu. Danh sách tài khoản Zalo giữ nguyên.\n(App sẽ tự tạo một bản sao lưu dữ liệu hiện tại trước khi thay.)`)) return;
    api?.saveBackup?.(exportDatabaseJson(), false).finally?.(() => refreshBackups());
    const r = restoreFromBackupText(content);
    alert(r.summary);
  };
  const handleRestoreFromList = async (name: string) => {
    const r = await api.readBackup(name);
    if (!r?.success) { alert('Không đọc được file: ' + (r?.error || '')); return; }
    doRestore(name, r.content);
  };
  const handleRestoreFromFile = async () => {
    if (!api?.pickBackupFile) { alert('Chức năng này chỉ dùng được trong ứng dụng máy tính.'); return; }
    const r = await api.pickBackupFile();
    if (r?.canceled) return;
    if (!r?.success) { alert('Không đọc được file: ' + (r?.error || '')); return; }
    doRestore(r.name, r.content);
  };
  const fmtSize = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

  const Switch = ({ checked, onChange, disabled, color }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; color: string }) => (
    <label className={`relative inline-flex items-center flex-shrink-0 ${disabled ? 'opacity-50 cursor-wait' : 'cursor-pointer'}`}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} className="sr-only peer" />
      <div className={`pill-switch w-11 h-6 bg-slate-700 rounded-full ${color}`}></div>
    </label>
  );

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-white flex items-center space-x-2">
          <Settings className="w-5 h-5 text-[#D4AF37]" />
          <span>Cài Đặt Hệ Thống</span>
        </h2>
        <p className="text-xs text-slate-400 mt-1">
          Chạy ngầm dưới khay hệ thống 24/7 để không mất kết nối Zalo khi lỡ bấm [X], và tự bật cùng Windows.
        </p>
      </div>

      <LicenseCard />

      <div className="glass-card rounded-2xl p-6 border border-emerald-500/30 space-y-4 shadow-xl bg-gradient-to-br from-emerald-950/20 via-slate-900/60 to-slate-900/90">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-3">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-300 font-bold shadow-md">
              <Laptop className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white flex items-center space-x-2">
                <span>Chạy ngầm & tự khởi động</span>
              </h3>
              <p className="text-xs text-slate-300">
                Khi bật mục 1, đóng cửa sổ bằng dấu <strong>[X]</strong> sẽ <strong>ẩn xuống khay hệ thống (góc phải cạnh đồng hồ)</strong> chứ không tắt app hay mất kết nối Zalo.
              </p>
            </div>
          </div>

          <button
            onClick={handleQuitApp}
            className="px-3 py-2 rounded-xl bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 border border-rose-500/40 font-bold text-xs flex items-center space-x-1.5 cursor-pointer transition-all flex-shrink-0"
            title="Tắt hẳn phần mềm (kể cả phần chạy ngầm dưới khay)"
          >
            <span>Thoát Hẳn App</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="p-3.5 rounded-xl bg-slate-900/80 border border-white/5 flex items-center justify-between">
            <div className="space-y-0.5 pr-2">
              <span className="font-bold text-white block">1. Ẩn xuống khay hệ thống khi bấm [X]</span>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Đóng cửa sổ không làm tắt phần mềm. Phiên Zalo, đếm tin mới và chiến dịch gửi tin vẫn chạy ngầm. Bấm biểu tượng dưới khay để mở lại; chuột phải vào biểu tượng → "Thoát Hoàn Toàn" để tắt hẳn.
              </p>
            </div>
            <Switch checked={minimizeToTray} onChange={handleToggleMinimizeToTray} disabled={busy === 'tray'} color="peer-checked:bg-emerald-500" />
          </div>

          <div className="p-3.5 rounded-xl bg-slate-900/80 border border-white/5 flex items-center justify-between">
            <div className="space-y-0.5 pr-2">
              <span className="font-bold text-white block">2. Tự động khởi động cùng Windows</span>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Bật máy tính là phần mềm tự chạy ngầm dưới khay, các tài khoản Zalo tự kết nối, không cần mở thủ công. Nếu sau này anh dùng bản .exe mới, chỉ cần mở bản mới 1 lần là tự khởi động sẽ chuyển sang bản đó.
              </p>
            </div>
            <Switch checked={autoStart} onChange={handleToggleAutoStart} disabled={busy === 'auto'} color="peer-checked:bg-[#D4AF37]" />
          </div>

          <div className="p-3.5 rounded-xl bg-slate-900/80 border border-white/5 flex items-center justify-between md:col-span-2">
            <div className="space-y-0.5 pr-2">
              <span className="font-bold text-white block">3. Giữ khung chat Zalo chạy ngầm sau khi đóng</span>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Đóng khung chat chỉ ẩn đi, mở lại hiện ngay, <strong>không phải tải lại và "cập nhật tin nhắn"</strong>. Mỗi khung chat chạy ngầm tốn khoảng 250–400 MB RAM; quá thời gian chọn ở đây mà không mở lại thì app tự tắt hẳn khung chat đó. Trong khung chat có nút <strong>Tắt hẳn</strong> để tắt ngay.
              </p>
            </div>
            <select
              value={String(chatKeepAlive)}
              onChange={e => { const v = Number(e.target.value); setChatKeepAlive(v); setChatKeepAliveMinutes(v); }}
              className="px-2.5 py-1.5 rounded-lg glass-input text-xs cursor-pointer flex-shrink-0"
            >
              <option value="0">Không giữ (đóng là tắt)</option>
              <option value="15">15 phút</option>
              <option value="30">30 phút</option>
              <option value="60">1 giờ</option>
              <option value="120">2 giờ</option>
              <option value="-1">Luôn giữ tới khi tắt app</option>
            </select>
          </div>
        </div>
      </div>

      {/* Sao lưu & khôi phục */}
      <div className="glass-card rounded-2xl p-6 border border-white/10 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-3">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-[#D4AF37]/15 border border-[#D4AF37]/40 flex items-center justify-center text-[#D4AF37]">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">Sao lưu & khôi phục dữ liệu</h3>
              <p className="text-xs text-slate-300">
                Khách hàng, nhóm và chiến dịch được lưu thành file trong máy và <strong>tự sao lưu mỗi ngày</strong> (giữ 7 bản gần nhất).
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap flex-shrink-0">
            <button onClick={handleBackupNow} className="px-3 py-2 rounded-xl bg-gradient-to-r from-[#D4AF37] to-amber-600 text-slate-950 font-bold text-xs cursor-pointer">Sao lưu ngay</button>
            <button onClick={handleRestoreFromFile} className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-white/10 text-slate-200 font-semibold text-xs cursor-pointer">Khôi phục từ file khác…</button>
            <button onClick={() => api?.openBackupFolder?.()} className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-white/10 text-slate-200 font-semibold text-xs cursor-pointer">Mở thư mục sao lưu</button>
          </div>
        </div>

        {backups.length === 0 ? (
          <p className="text-xs text-slate-400">Chưa có bản sao lưu nào. Bản tự động đầu tiên sẽ được tạo sau khi mở app khoảng nửa phút.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="text-[11px] text-slate-400 border-b border-white/10">
                <tr>
                  <th className="py-2 pr-3 font-medium">Bản sao lưu</th>
                  <th className="py-2 px-3 font-medium">Thời điểm</th>
                  <th className="py-2 px-3 font-medium">Loại</th>
                  <th className="py-2 px-3 font-medium">Dung lượng</th>
                  <th className="py-2 pl-3 font-medium text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {backups.slice(0, 15).map(b => (
                  <tr key={b.name}>
                    <td className="py-2 pr-3 font-mono text-[11px] text-slate-200">{b.name}</td>
                    <td className="py-2 px-3 font-mono text-[11px]">{b.time}</td>
                    <td className="py-2 px-3">{b.auto ? 'Tự động' : 'Thủ công'}</td>
                    <td className="py-2 px-3">{fmtSize(b.size)}</td>
                    <td className="py-2 pl-3 text-right">
                      <button onClick={() => handleRestoreFromList(b.name)} className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-white/10 text-[11px] font-semibold text-amber-200 cursor-pointer">Khôi phục</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="text-[11px] text-slate-400 leading-relaxed space-y-1 border-t border-white/10 pt-3">
          {backupDir && <p>Thư mục sao lưu: <span className="font-mono text-slate-300">{backupDir}</span></p>}
          <p>
            Phiên đăng nhập Zalo: {appInfo.sessionEncrypted
              ? <span className="text-emerald-300">đang được mã hoá bằng bảo mật của Windows (chỉ tài khoản Windows này trên máy này mở được)</span>
              : <span className="text-amber-300">chưa mã hoá được trên máy này</span>}. Bản sao lưu không chứa phiên đăng nhập; chuyển sang máy khác cần quét QR lại.
          </p>
          {appInfo.version && <p>Phiên bản phần mềm: {appInfo.version}</p>}
        </div>
      </div>
    </div>
  );
};
