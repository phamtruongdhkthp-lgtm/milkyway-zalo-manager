import React from 'react';
import { Sparkles, ShieldCheck, Database, Radio, RefreshCw, Cpu, Moon, Bell } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { downloadTxtFile } from '../../utils/txtFormat';
import { LicenseChip } from '../LicenseGate';

export const Navbar: React.FC = () => {
  const { accounts, setActiveTab, exportDatabaseJson, addLog, galaxyBrightness, setGalaxyBrightness, totalUnreadCount } = useApp();

  const toggleGalaxyBrightness = () => {
    const nextVal = galaxyBrightness >= 0.85 ? 0.45 : galaxyBrightness >= 0.65 ? 0.85 : 0.65;
    setGalaxyBrightness(nextVal);
    const label = nextVal >= 0.85 ? 'Rực Rỡ' : nextVal >= 0.65 ? 'Chuẩn' : 'Dịu Nhẹ';
    addLog('info', 'Độ sáng Dải Ngân Hà', `Chuyển độ sáng dải ngân hà sang mức: ${label} (${Math.round(nextVal * 100)}%)`);
  };

  const [appVersion, setAppVersion] = React.useState('');
  React.useEffect(() => {
    (window as any).electronAPI?.getAppInfo?.().then((i: any) => setAppVersion(i?.version || '')).catch(() => {});
  }, []);

  // Độ trong suốt thẻ kính (0-100), lưu lại trên máy; mặc định 35 = giao diện gốc
  const GLASS_KEY = 'milkyway_zalo_v2_glass_transparency';
  const [glassTransparency, setGlassTransparency] = React.useState<number>(() => {
    try {
      const v = Number(localStorage.getItem(GLASS_KEY));
      if (localStorage.getItem(GLASS_KEY) !== null && Number.isFinite(v)) return Math.min(100, Math.max(0, Math.round(v)));
    } catch {}
    return 35;
  });
  React.useEffect(() => {
    const alpha = (100 - glassTransparency) / 100;
    document.documentElement.style.setProperty('--glass-alpha', String(alpha));
    document.documentElement.style.setProperty('--glass-blur', String(Math.min(1, alpha / 0.65)));
    try { localStorage.setItem(GLASS_KEY, String(glassTransparency)); } catch {}
  }, [glassTransparency]);

  const onlineAccounts = accounts.filter(a => a.status === 'online' && a.isActive);
  const totalAccounts = accounts.length;

  const handleQuickBackup = () => {
    const json = exportDatabaseJson();
    downloadTxtFile(`Milkyway_Zalo_Backup_${new Date().toISOString().split('T')[0]}.txt`, json);
    addLog('success', 'Sao lưu nhanh', 'Đã tải xuống tệp dữ liệu sao lưu toàn hệ thống.');
  };

  return (
    <header className="relative z-20 h-16 border-b border-white/10 bg-[#070b1a]/80 backdrop-blur-md px-5 flex items-center justify-between">
      {/* Brand & Logo */}
      <div className="flex items-center space-x-3.5">
        <div className="relative flex items-center justify-center w-10 h-10 rounded-xl bg-gradient-to-br from-amber-400/20 via-purple-600/30 to-blue-600/20 border border-[#D4AF37]/50 shadow-[0_0_15px_rgba(212,175,55,0.25)]">
          <Sparkles className="w-5 h-5 text-[#D4AF37] animate-pulse" />
          <div className="absolute -inset-0.5 rounded-xl bg-[#D4AF37]/20 blur-sm -z-10" />
        </div>
        <div>
          <div className="flex items-center space-x-2">
            <h1 className="text-base font-extrabold tracking-wider text-transparent bg-clip-text bg-gradient-to-r from-[#F5E08F] via-[#D4AF37] to-[#AA820A]">
              MILKYWAY ZALO MANAGER
            </h1>
            <span className="text-[10px] uppercase font-bold tracking-widest px-2 py-0.5 rounded-full bg-[#D4AF37]/15 text-[#D4AF37] border border-[#D4AF37]/30">
              Desktop Pro
            </span>
          </div>
          <p className="text-[11px] text-slate-400 font-medium">
            Quản lý nhiều tài khoản Zalo, kết bạn và chăm sóc khách hàng
          </p>
        </div>
      </div>

      {/* Status Hub */}
      <div className="flex items-center space-x-4">
        {/* Account Counter Indicator */}
        <button
          onClick={() => setActiveTab('accounts')}
          aria-label="Xem chi tiết danh sách tài khoản"
          className="flex items-center space-x-2 px-3 py-1.5 rounded-lg bg-slate-900/60 border border-white/10 hover:border-[#D4AF37]/40 text-xs text-slate-200 transition-all hover:bg-slate-800/80 cursor-pointer"
        >
          <Radio className="w-3.5 h-3.5 text-[#D4AF37]" />
          <span>Tài khoản:</span>
          <span className="font-bold text-[#D4AF37]">
            {onlineAccounts.length}/{totalAccounts}
          </span>
          <span className="text-[10px] text-slate-400">Online</span>
        </button>

        {/* Unread Messages Quick Indicator */}
        {totalUnreadCount > 0 && (
          <button
            onClick={() => setActiveTab('accounts')}
            title={`Có tổng cộng ${totalUnreadCount} tin nhắn Zalo mới chưa đọc`}
            className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-xs text-rose-200 transition-all cursor-pointer shadow-[0_0_12px_rgba(244,63,94,0.25)]"
          >
            <Bell className="w-3.5 h-3.5 text-rose-400 animate-pulse" />
            <span className="hidden sm:inline font-bold">Tin mới:</span>
            <span className="min-w-[18px] h-4.5 px-1 rounded-full bg-rose-600 text-white text-[10px] font-black flex items-center justify-center animate-bounce">
              {totalUnreadCount}
            </span>
          </button>
        )}

        {/* Độ trong suốt thẻ kính: 0 = đặc, 100 = trong suốt hoàn toàn */}
        <div
          className="flex items-center space-x-2 px-3 py-1.5 rounded-lg bg-slate-900/60 border border-white/10 text-xs text-slate-200"
          title="Độ trong suốt của các thẻ kính: 0 = đặc, 100 = trong suốt hoàn toàn"
        >
          <span className="font-medium whitespace-nowrap">Trong suốt:</span>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={glassTransparency}
            onChange={e => setGlassTransparency(Number(e.target.value))}
            aria-label="Độ trong suốt thẻ kính"
            className="w-24 accent-[#D4AF37] cursor-pointer"
          />
          <span className="font-bold text-[#F5E08F] w-7 text-right tabular-nums">{glassTransparency}</span>
        </div>

        {/* Galaxy Ambiance Toggle */}
        <button
          onClick={toggleGalaxyBrightness}
          title="Chỉnh độ sáng Dải Ngân Hà Milky Way (Dịu nhẹ / Chuẩn / Rực rỡ)"
          aria-label="Chỉnh độ sáng Dải Ngân Hà Milky Way"
          className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-gradient-to-r from-purple-950/40 via-amber-950/30 to-slate-900/60 border border-[#D4AF37]/30 hover:border-[#D4AF37]/60 text-xs text-amber-200 transition-all hover:bg-slate-800/80 cursor-pointer shadow-[0_0_10px_rgba(212,175,55,0.15)]"
        >
          <Sparkles className="w-3.5 h-3.5 text-[#D4AF37] animate-pulse" />
          <span className="hidden sm:inline font-medium">Ngân Hà:</span>
          <span className="font-bold text-[#F5E08F]">{Math.round(galaxyBrightness * 100)}%</span>
        </button>

        {/* Quick Backup Action */}
        <button
          onClick={handleQuickBackup}
          title="Tải về một file sao lưu (.txt) gồm khách hàng, nhóm, chiến dịch. App cũng tự sao lưu mỗi ngày, xem trong Cài đặt."
          aria-label="Sao lưu nhanh cơ sở dữ liệu"
          className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-slate-900/60 border border-white/10 hover:border-[#D4AF37]/40 text-xs text-slate-300 hover:text-white transition-all cursor-pointer"
        >
          <Database className="w-3.5 h-3.5 text-[#D4AF37]" />
          <span className="hidden sm:inline">Sao lưu nhanh</span>
        </button>

        <LicenseChip />

        {/* Phiên bản app */}
        {appVersion && (
          <div className="hidden lg:block pl-3 border-l border-white/10 text-[11px] text-slate-400 whitespace-nowrap" title="Phiên bản phần mềm đang chạy">
            Phiên bản <span className="font-bold text-slate-200">{appVersion}</span>
          </div>
        )}
      </div>
    </header>
  );
};
