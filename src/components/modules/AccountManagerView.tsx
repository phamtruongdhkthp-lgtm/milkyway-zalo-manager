import React, { useState, useEffect, useSyncExternalStore } from 'react';
import { useSessionHealth, KeepAlivePanel, SessionHealthRow } from './SessionKeepAlive';
import { 
  Users, 
  Plus, 
  Trash2, 
  Edit3, 
  QrCode, 
  Power, 
  RefreshCw, 
  ShieldCheck, 
  KeyRound, 
  Globe, 
  Send, 
  UserPlus,
  AlertCircle,
  CheckCircle,
  X,
  MessageSquare,
  BellRing,
  Eye,
  EyeOff,
  Smartphone,
  Lock,
  Sparkles,
  Info,
  ExternalLink,
  Folder,
  Monitor,
  Copy,
  Check,
  Terminal,
  Zap
} from 'lucide-react';
import { setJob, endJob } from '../../utils/progressBus';
import { useApp } from '../../context/AppContext';
import { ZaloAccount } from '../../types';
import { ZaloDirectChatModal } from './ZaloDirectChatModal';
import { openChat, subscribeChats, getChats } from '../../utils/chatHost';
import { ZaloQrCode } from '../common/ZaloQrCode';
import { playNotificationSound } from '../../utils/sound';

export const AccountManagerView: React.FC = () => {
  const { 
    accounts, 
    addAccount, 
    updateAccount, 
    deleteAccount, 
    toggleAccountActive, 
    reconnectAccount,
    syncAccountProfile,
    addLog,
    openZaloWebWindow,
  } = useApp();
  const ka = useSessionHealth();

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [addLoginMethod, setAddLoginMethod] = useState<'qr' | 'password'>('qr');
  const [editingAccount, setEditingAccount] = useState<ZaloAccount | null>(null);
  const [chatAccount, setChatAccount] = useState<ZaloAccount | null>(null); // chỉ dùng cho khung quét QR tạm
  const liveChatIds = new Set(useSyncExternalStore(subscribeChats, getChats).map(c => c.account.id));
  const [copiedCmdId, setCopiedCmdId] = useState<string | null>(null);
  const [isAuthenticating, setIsAuthenticating] = useState(false);
  const [reconnectingId, setReconnectingId] = useState<string | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [isSyncingAll, setIsSyncingAll] = useState<boolean>(false);

  // Form states for Add/Edit
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [proxy, setProxy] = useState('');
  const [maxDailyInvites, setMaxDailyInvites] = useState(40);
  const [maxDailyMessages, setMaxDailyMessages] = useState(150);
  const [note, setNote] = useState('');
  // Vai trò khi Trợ lý AI trả lời khách thay cho tài khoản này (lưu cùng kho AI của tài khoản)
  const [persona, setPersona] = useState('');
  const [personaOrig, setPersonaOrig] = useState('');
  const accUid = (acc: ZaloAccount | null) => String(acc?.zaloId || String(acc?.id || '').replace(/^zacc-/, ''));

  const copyText = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedCmdId(id);
    setTimeout(() => setCopiedCmdId(null), 2500);
  };

  // QR Login specific state
  const [qrCountdown, setQrCountdown] = useState(120);
  const [isQrExpired, setIsQrExpired] = useState(false);
  const [qrSessionSeed, setQrSessionSeed] = useState('zalo_auth_' + Date.now());
  const [realQrSvg, setRealQrSvg] = useState<string>('');
  const [isQrLoading, setIsQrLoading] = useState<boolean>(false);
  const [qrSessionId, setQrSessionId] = useState<string>('');
  const [scannedUserName, setScannedUserName] = useState<string>('');
  const [scannedAvatar, setScannedAvatar] = useState<string>('');
  const pollTimerRef = React.useRef<any>(null);

  // Helper: Start real Zalo QR session via backend daemon or Electron
  const startRealQrSession = async (customPhone?: string, customName?: string) => {
    setIsQrLoading(true);
    setRealQrSvg('');
    setScannedUserName('');
    setScannedAvatar('');
    setIsQrExpired(false);
    setQrCountdown(120);

    const targetPhone = customPhone || phone;
    const targetName = customName || name;

    // 1. Try Electron API if available
    const api = (window as any).electronAPI;
    if (api?.startQrLogin) {
      try {
        const res = await api.startQrLogin({ name: targetName, phone: targetPhone, proxy: proxy.trim() });
        if (res && res.success === false) {
          console.warn('[Electron] startQrLogin returned false:', res.error);
          if (res.licenseLimit) alert(res.error);
          setIsQrLoading(false);
          setIsQrExpired(true);
        }
      } catch (err) {
        console.error('[Electron] startQrLogin exception:', err);
        setIsQrLoading(false);
      }
      return;
    }

    // 2. Otherwise call local backend daemon API
    try {
      const res = await fetch('/api/qr/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: targetName,
          phone: targetPhone,
          proxy: proxy.trim()
        })
      });

      if (res.ok) {
        const data = await res.json();
        if (data.success && (data.dataUrl || data.svg)) {
          setRealQrSvg(data.dataUrl || data.svg);
          setQrSessionId(data.sessionId);
          setIsQrLoading(false);
          setIsQrExpired(false);
          setQrCountdown(data.expiresIn || 120);
          addLog(
            'info',
            'Mã QR Zalo Sẵn Sàng (zca-js)',
            'Đã lấy mã QR chính thức từ Zalo. Mở ứng dụng Zalo trên điện thoại và quét mã này.',
            targetName || 'Zalo Mới'
          );
          return;
        }
      }
    } catch (err) {
      console.warn('[QR Daemon] Lỗi kết nối API QR:', err);
    }

    // Fallback simulation if backend is not responding
    setIsQrLoading(false);
  };

  // Listeners for Electron events
  useEffect(() => {
    const api = (window as any).electronAPI;
    if (!api) return;

    const unsubQr = api.onQrCodeUpdate?.((data: any) => {
      if (data?.dataUrl || data?.svg) {
        setRealQrSvg(data.dataUrl || data.svg);
        setIsQrLoading(false);
        setIsQrExpired(false);
        setQrCountdown(120);
      }
    });

    const unsubScanned = api.onQrScanned?.((data: any) => {
      if (data?.name) {
        setScannedUserName(data.name);
        if (data.avatar) setScannedAvatar(data.avatar);
        if (!name || name.trim() === '') setName(data.name);
        addLog('info', 'Đã quét QR', `Tài khoản [${data.name}] đã quét mã trên Zalo điện thoại, đang đợi bấm Xác nhận đăng nhập...`, data.name);
      }
    });

    const unsubExpired = api.onQrLoginExpired?.(() => {
      setIsQrExpired(true);
      setIsQrLoading(false);
    });

    const unsubSuccess = api.onQrLoginSuccess?.((data: any) => {
      if (!data) return;
      const finalName = data.name || (name && name.trim() !== 'new_account' ? name.trim() : 'Người dùng Zalo');
      const finalPhone = data.phone || (phone && phone.trim() !== 'new_account' ? phone.trim() : (data.zaloId ? `UID:${data.zaloId}` : ''));
      const finalAvatar = data.avatar || scannedAvatar || 'https://s120-ava-talk.zadn.vn/6/f/2/2/19/120/8216224790408d9acbeb1ff22d0a41fa.jpg';
      const finalZaloId = data.zaloId || ('uid_' + Date.now());

      const newAcc: ZaloAccount = {
        id: 'zacc-' + finalZaloId,
        name: finalName,
        phone: finalPhone,
        avatar: finalAvatar,
        status: 'online',
        isActive: true,
        lastActive: 'Vừa xong',
        todaySentInvites: 0,
        todaySentMessages: 0,
        maxDailyInvites: Number(maxDailyInvites) || 40,
        maxDailyMessages: Number(maxDailyMessages) || 150,
        proxy: proxy.trim() || data.proxy || 'Direct (Không dùng proxy)',
        sessionEncrypted: 'aes-gcm-256:' + finalZaloId,
        note: note.trim() || 'Đăng nhập qua Quét mã QR Zalo Thật (zca-js)',
        zaloId: finalZaloId,
        unreadCount: 0,
        chromeProfile: data.chromeProfile
      };

      addAccount(newAcc);

      playNotificationSound();
      addLog('success', 'Đồng bộ QR thành công', `Tài khoản thật ${finalName} (${finalPhone}) đã quét QR và đồng bộ thông tin chuẩn xác!`, finalName);
      setIsAuthenticating(false);
      setIsAddModalOpen(false);
      setRealQrSvg('');
      setQrSessionId('');
      setScannedUserName('');
      setScannedAvatar('');

      // Đồng bộ nạp luôn vào Khung Tin Nhắn Live để không bị văng phiên
      setTimeout(() => {
        openChat(newAcc);
      }, 400);
    });

    return () => {
      if (unsubQr) unsubQr();
      if (unsubScanned) unsubScanned();
      if (unsubExpired) unsubExpired();
      if (unsubSuccess) unsubSuccess();
    };
  }, [accounts, maxDailyInvites, maxDailyMessages, proxy, note, name, phone]);

  // Trigger QR start when modal opens on QR tab
  useEffect(() => {
    if (isAddModalOpen && addLoginMethod === 'qr') {
      startRealQrSession();
    } else {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    }
    return () => {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    };
  }, [isAddModalOpen, addLoginMethod]);

  // Poll for QR login status from server
  useEffect(() => {
    if (!qrSessionId || isQrExpired || !isAddModalOpen || addLoginMethod !== 'qr') {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
      return;
    }

    pollTimerRef.current = setInterval(async () => {
      try {
        const res = await fetch(`/api/qr/status?sessionId=${qrSessionId}`);
        if (res.ok) {
          const data = await res.json();
          if (data.status === 'success' && data.accountInfo) {
            clearInterval(pollTimerRef.current);
            const info = data.accountInfo;
            const finalName = info.name || name.trim() || `Zalo Vận Hành 0${accounts.length + 1}`;
            const finalPhone = info.phone || phone.trim() || '';
            const avatar = info.avatar || '';

            addAccount({
              name: finalName,
              phone: finalPhone,
              avatar: avatar,
              status: 'online',
              isActive: true,
              lastActive: 'Vừa xong',
              maxDailyInvites: Number(maxDailyInvites),
              maxDailyMessages: Number(maxDailyMessages),
              proxy: proxy.trim() || 'Direct (Không dùng proxy)',
              note: note.trim() || 'Đăng nhập qua Quét mã QR Zalo Thật',
              zaloId: info.zaloId || `zalo_${finalPhone.replace(/\D/g, '')}`,
              unreadCount: 0
            });

            playNotificationSound();
            addLog(
              'success',
              'Đăng nhập QR thành công',
              `Tài khoản ${finalName} (${finalPhone}) đã quét QR và kết nối Zalo thành công!`,
              finalName
            );

            setIsAuthenticating(false);
            setIsAddModalOpen(false);
            setRealQrSvg('');
            setQrSessionId('');
          } else if (data.status === 'expired') {
            setIsQrExpired(true);
            clearInterval(pollTimerRef.current);
          }
        }
      } catch (err) {
        // Polling error ignored
      }
    }, 1500);

    return () => {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    };
  }, [qrSessionId, isQrExpired, isAddModalOpen, addLoginMethod, accounts, maxDailyInvites, maxDailyMessages, proxy, note, name, phone]);

  // Countdown timer for QR code in Add Modal
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    if (isAddModalOpen && addLoginMethod === 'qr' && !isQrExpired && !isAuthenticating && !isQrLoading) {
      timer = setInterval(() => {
        setQrCountdown(prev => {
          if (prev <= 1) {
            setIsQrExpired(true);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [isAddModalOpen, addLoginMethod, isQrExpired, isAuthenticating, isQrLoading]);

  const openAddModal = () => {
    setAddLoginMethod('qr');
    setQrSessionSeed('zalo_session_' + Date.now());
    setQrCountdown(120);
    setIsQrExpired(false);
    setIsAuthenticating(false);
    setName('');
    setPhone('');
    setPassword('');
    setShowPassword(false);
    setProxy('');
    setMaxDailyInvites(40);
    setMaxDailyMessages(150);
    setNote('');
    setRealQrSvg('');
    setQrSessionId('');
    setIsAddModalOpen(true);
  };

  const closeAddModal = () => {
    if (pollTimerRef.current) clearInterval(pollTimerRef.current);

    const api = (window as any).electronAPI;
    if (api?.cancelQrLogin) {
      api.cancelQrLogin();
    }

    if (qrSessionId) {
      fetch('/api/qr/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: qrSessionId })
      }).catch(() => null);
    }

    setIsAddModalOpen(false);
    setRealQrSvg('');
    setQrSessionId('');
    setIsQrLoading(false);
  };

  const handleRefreshQr = async () => {
    setQrCountdown(120);
    setIsQrExpired(false);

    const api = (window as any).electronAPI;
    if (api?.refreshQrCode) {
      setIsQrLoading(true);
      api.refreshQrCode();
      return;
    }

    if (qrSessionId) {
      setIsQrLoading(true);
      try {
        const res = await fetch('/api/qr/refresh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: qrSessionId })
        });
        if (res.ok) {
          const data = await res.json();
          if (data.svg) {
            setRealQrSvg(data.svg);
            setIsQrLoading(false);
            setQrCountdown(data.expiresIn || 120);
            return;
          }
        }
      } catch {}
    }

    // If failed, start new session
    await startRealQrSession();
  };

  const handleOpenDirectBrowserLogin = async () => {
    try {
      addLog('info', 'Mở Chrome Quét QR', 'Đang mở cửa sổ trình duyệt Google Chrome trực tiếp để bạn quét mã...', name || phone);
      const api = (window as any).electronAPI;
      if (api?.launchChrome) {
        const cleanPhone = (phone || 'direct_login').replace(/\D/g, '') || 'direct_login';
        await api.launchChrome({
          accountId: 'direct_' + Date.now(),
          phone: cleanPhone,
          url: 'https://chat.zalo.me'
        });
        addLog('success', 'Chrome đã mở', 'Hãy quét mã QR hiển thị trên cửa sổ Chrome vừa mở. Sau khi quét xong, nhấn "Xác Nhận Đã Quét" để hoàn tất.', name || phone);
        return;
      }

      const res = await fetch('/api/qr/open-browser', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, phone })
      });
      if (res.ok) {
        addLog('success', 'Chrome đã mở', 'Hãy quét mã QR hiển thị trên cửa sổ Chrome vừa mở. Sau khi quét xong, nhấn "Xác Nhận Đã Quét" để đồng bộ.', name || phone);
      }
    } catch (err) {
      console.warn('Lỗi mở trình duyệt trực tiếp:', err);
    }
  };

  const handleSelectPresetProfile = (preset: { name: string; phone: string; role: string }) => {
    setName(preset.name);
    setPhone(preset.phone);
    setNote(preset.role);
  };

  const openEditModal = (acc: ZaloAccount) => {
    setEditingAccount(acc);
    setName(acc.name);
    setPhone(acc.phone);
    setProxy(acc.proxy || '');
    setMaxDailyInvites(acc.maxDailyInvites);
    setMaxDailyMessages(acc.maxDailyMessages);
    setNote(acc.note || '');
    setPersona(''); setPersonaOrig('');
    const u = accUid(acc);
    if (/^\d{3,25}$/.test(u)) {
      (window as any).electronAPI?.aiGetAuto?.(u).then((r: any) => {
        if (r?.ok) { setPersona(r.auto.persona || ''); setPersonaOrig(r.auto.persona || ''); }
      });
    }
  };

  const handleUpdateAccount = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAccount) return;

    updateAccount(editingAccount.id, {
      name: name.trim(),
      phone: phone.trim(),
      proxy: proxy.trim(),
      maxDailyInvites: Number(maxDailyInvites),
      maxDailyMessages: Number(maxDailyMessages),
      note: note.trim(),
    });
    const u = accUid(editingAccount);
    if (persona.trim() !== personaOrig.trim() && /^\d{3,25}$/.test(u)) {
      (window as any).electronAPI?.aiSetAuto?.(u, { persona: persona.trim() });
    }

    setEditingAccount(null);
  };

  const handleReconnect = async (id: string) => {
    setReconnectingId(id);
    await reconnectAccount(id);
    setReconnectingId(null);
  };

  const handleSyncSingleAccount = async (id: string) => {
    setSyncingId(id);
    await syncAccountProfile(id);
    setSyncingId(null);
  };

  const handleSyncAllAccounts = async () => {
    if (accounts.length === 0) return;
    setIsSyncingAll(true);
    setJob('acc_sync', { label: 'Đồng bộ tất cả tài khoản' });
    addLog('info', 'Đồng bộ toàn bộ', `Bắt đầu đồng bộ hồ sơ Zalo thật cho tất cả ${accounts.length} tài khoản...`);
    for (const acc of accounts) {
      await syncAccountProfile(acc.id);
    }
    setIsSyncingAll(false);
    endJob('acc_sync');
  };

  return (
    <div className="space-y-6">
      {/* Header bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center space-x-2">
            <Users className="w-5 h-5 text-[#D4AF37]" />
            <span>Quản Lý Tài Khoản Zalo</span>
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Mỗi tài khoản có phiên đăng nhập và khung chat riêng. Phiên đăng nhập được mã hoá bằng bảo mật của Windows trên máy này.
          </p>
        </div>

        <div className="flex items-center space-x-3 flex-shrink-0 flex-wrap gap-y-2">
          <button
            onClick={handleSyncAllAccounts}
            disabled={isSyncingAll}
            title="Đồng bộ lại toàn bộ thông tin hồ sơ (Tên, SĐT, Avatar) từ Zalo cho tất cả tài khoản"
            className="px-3.5 py-2.5 rounded-xl bg-slate-800/90 hover:bg-slate-700/90 border border-white/10 text-slate-200 hover:text-white font-bold text-xs transition-all cursor-pointer flex items-center space-x-2 disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 text-[#D4AF37] ${isSyncingAll ? 'animate-spin' : ''}`} />
            <span>{isSyncingAll ? 'Đang đồng bộ...' : 'Đồng Bộ Lại Zalo'}</span>
          </button>

          <button
            onClick={openAddModal}
            className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#D4AF37] to-amber-600 text-slate-950 font-bold text-xs hover:brightness-110 transition-all shadow-[0_0_15px_rgba(212,175,55,0.25)] cursor-pointer flex items-center space-x-2 flex-shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Thêm Tài Khoản Zalo</span>
          </button>
        </div>
      </div>

      <KeepAlivePanel settings={ka.settings} save={ka.save} health={ka.health} />

      {/* Account Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {accounts.map(acc => {
          const isOnline = acc.status === 'online';
          const isReconnecting = reconnectingId === acc.id || acc.status === 'connecting';
          const isQrRequired = acc.status === 'qr_required';

          return (
            <div
              key={acc.id}
              className={`rounded-2xl p-5 transition-all relative overflow-hidden ${
                acc.isActive
                  ? 'glass-card border-white/10 hover:border-[#D4AF37]/50'
                  : 'bg-slate-900/40 border-white/5 opacity-65'
              }`}
            >
              {/* Top Row: Avatar, Name, Phone & Power Switch */}
              <div className="flex items-start justify-between gap-3 mb-4">
                <div className="flex items-center space-x-3">
                  <div className="relative">
                    <img
                      src={acc.avatar}
                      alt={acc.name}
                      className="w-12 h-12 rounded-xl object-cover border border-white/15"
                      onError={e => {
                        // Fallback avatar
                        (e.currentTarget as HTMLImageElement).src = 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&w=200&h=200&q=80';
                      }}
                    />
                    <div
                      className={`absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full border-2 border-[#070b1a] ${
                        isOnline
                          ? 'bg-emerald-500'
                          : isQrRequired
                          ? 'bg-amber-500'
                          : 'bg-rose-500'
                      }`}
                      title={acc.status}
                    />
                    {/* Red Notification Number Badge on Avatar */}
                    {acc.unreadCount !== undefined && acc.unreadCount > 0 && (
                      <div
                        className="absolute -top-1.5 -right-1.5 min-w-[20px] h-5 px-1 rounded-full bg-rose-600 text-white font-extrabold text-[10px] flex items-center justify-center border-2 border-[#070b1a] shadow-[0_0_12px_rgba(225,29,72,0.9)] animate-pulse z-10"
                        title={`${acc.unreadCount} tin nhắn mới chưa đọc`}
                      >
                        {acc.unreadCount > 99 ? '99+' : acc.unreadCount}
                      </div>
                    )}
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-white truncate" title={acc.name}>
                      {acc.name}
                    </h3>
                    <div className="text-xs font-mono text-amber-200/90 font-medium">
                      {acc.phone}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      ID: {acc.zaloId || acc.id}
                    </div>
                  </div>
                </div>

                {/* Power Toggle Button */}
                <button
                  onClick={() => toggleAccountActive(acc.id)}
                  title={acc.isActive ? 'Tắt tài khoản' : 'Bật tài khoản'}
                  className={`p-2 rounded-xl border transition-all cursor-pointer ${
                    acc.isActive
                      ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40 hover:bg-emerald-500/30'
                      : 'bg-slate-800 text-slate-500 border-white/10 hover:text-slate-300'
                  }`}
                >
                  <Power className="w-4 h-4" />
                </button>
              </div>

              {/* Status & Session Details */}
              <div className="space-y-2 text-xs mb-4">
                <div className="flex items-center justify-between text-[11px] py-1 border-b border-white/5">
                  <span className="text-slate-400">Trạng thái kết nối:</span>
                  <span
                    className={`font-semibold flex items-center space-x-1 ${
                      isOnline
                        ? 'text-emerald-400'
                        : isQrRequired
                        ? 'text-amber-400'
                        : isReconnecting
                        ? 'text-blue-400'
                        : 'text-rose-400'
                    }`}
                  >
                    {isReconnecting ? (
                      <>
                        <RefreshCw className="w-3 h-3 animate-spin" />
                        <span>Đang kết nối lại...</span>
                      </>
                    ) : isOnline ? (
                      <>
                        <CheckCircle className="w-3 h-3" />
                        <span>Trực tuyến (Hoạt động)</span>
                      </>
                    ) : isQrRequired ? (
                      <>
                        <AlertCircle className="w-3 h-3" />
                        <span>Cần quét mã QR</span>
                      </>
                    ) : (
                      <>
                        <AlertCircle className="w-3 h-3" />
                        <span>Mất kết nối</span>
                      </>
                    )}
                  </span>
                </div>

                <SessionHealthRow h={ka.health[accUid(acc)]} uid={accUid(acc)} checking={ka.checking} onCheck={ka.checkNow} />

                <div className="flex items-center justify-between text-[11px] py-1 border-b border-white/5">
                  <span className="text-slate-400">Hoạt động gần nhất:</span>
                  <span className="text-slate-300">{acc.lastActive}</span>
                </div>

                <div className="flex items-center justify-between text-[11px] py-1 border-b border-white/5">
                  <span className="text-slate-400">Hạn mức lời mời / ngày:</span>
                  <span className="text-slate-200 font-mono font-medium">
                    {acc.todaySentInvites} / {acc.maxDailyInvites}
                  </span>
                </div>

                <div className="flex items-center justify-between text-[11px] py-1">
                  <span className="text-slate-400">Tin nhắn hôm nay:</span>
                  <span className="text-slate-200 font-mono font-medium">
                    {acc.todaySentMessages} / {acc.maxDailyMessages}
                  </span>
                </div>
              </div>

              {/* Direct Zalo Chat Workstation Trigger Button */}
              <button
                onClick={() => openChat(acc)}
                aria-label={`Mở khung nhắn tin trực tiếp Zalo cho ${acc.name}`}
                className="w-full py-2.5 px-3 rounded-xl bg-gradient-to-r from-[#0068ff]/25 via-blue-900/40 to-[#D4AF37]/20 border border-[#0068ff]/50 hover:border-[#0068ff] text-xs font-bold text-white hover:brightness-110 transition-all flex items-center justify-between cursor-pointer shadow-[0_0_15px_rgba(0,104,255,0.25)] mb-3 group"
              >
                <div className="flex items-center space-x-2">
                  <div className="w-5 h-5 rounded-md bg-[#0068ff] flex items-center justify-center text-[11px] font-black text-white shadow-sm group-hover:scale-105 transition-transform">
                    Z
                  </div>
                  <span className="text-white group-hover:text-blue-100">Khung Nhắn Tin Zalo</span>
                  {liveChatIds.has(acc.id) ? (
                    <span className="text-[10px] px-1.5 py-0.2 rounded bg-emerald-500/25 text-emerald-200 border border-emerald-500/50" title="Zalo Web đang chạy ngầm: mở lại hiện ngay, không phải cập nhật tin">
                      Chạy ngầm
                    </span>
                  ) : (
                    <span className="text-[10px] px-1.5 py-0.2 rounded bg-[#0068ff]/30 text-blue-200 border border-[#0068ff]/50">
                      Live
                    </span>
                  )}
                </div>
                {acc.unreadCount !== undefined && acc.unreadCount > 0 ? (
                  <span className="flex items-center space-x-1 px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-black shadow-md shadow-rose-950 animate-pulse">
                    <span className="w-1.5 h-1.5 rounded-full bg-white"></span>
                    <span>{acc.unreadCount} tin mới</span>
                  </span>
                ) : (
                  <span className="text-[10px] text-slate-400 group-hover:text-slate-200">
                    Mở Chat
                  </span>
                )}
              </button>

              {/* Action Buttons */}
              <div className="grid grid-cols-3 gap-2">
                {isQrRequired ? (
                  <button
                    onClick={openAddModal}
                    className="col-span-2 py-2 px-3 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-500/40 text-xs font-bold hover:bg-amber-500/30 transition-all flex items-center justify-center space-x-1.5 cursor-pointer"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span>Quét QR Đăng Nhập Thật</span>
                  </button>
                ) : (
                  <button
                    onClick={() => handleSyncSingleAccount(acc.id)}
                    disabled={syncingId === acc.id || isReconnecting}
                    className="py-2 px-2.5 rounded-xl bg-slate-800/80 text-slate-200 hover:text-white hover:bg-slate-700/80 border border-white/10 text-xs font-semibold transition-all flex items-center justify-center space-x-1 cursor-pointer disabled:opacity-50"
                    title="Đồng bộ lại tên, avatar, số điện thoại thật mới nhất từ máy chủ Zalo"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncingId === acc.id ? 'animate-spin text-[#D4AF37]' : ''}`} />
                    <span>{syncingId === acc.id ? 'Đang sync...' : 'Đồng bộ'}</span>
                  </button>
                )}

                <button
                  onClick={() => openEditModal(acc)}
                  className="py-2 px-2.5 rounded-xl bg-slate-800/80 text-slate-200 hover:text-white hover:bg-slate-700/80 border border-white/10 text-xs font-semibold transition-all flex items-center justify-center space-x-1 cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5 text-[#D4AF37]" />
                  <span>Sửa</span>
                </button>

                <button
                  onClick={() => {
                    if (confirm(`Bạn có chắc muốn xóa tài khoản ${acc.name}?`)) {
                      deleteAccount(acc.id);
                    }
                  }}
                  className="py-2 px-2.5 rounded-xl bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 border border-rose-500/20 text-xs font-semibold transition-all flex items-center justify-center cursor-pointer"
                  title="Xóa tài khoản"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Add Account Modal - Multi-method Zalo Login */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4 overflow-y-auto">
          <div className="w-full max-w-2xl glass-card-gold rounded-2xl p-6 border border-[#D4AF37]/45 shadow-2xl space-y-5 my-8">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-white/10 pb-4">
              <div className="flex items-center space-x-3">
                <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-[#D4AF37] to-amber-500 flex items-center justify-center text-slate-950 font-black shadow-md">
                  <Plus className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white flex items-center space-x-2">
                    <span>Thêm Tài Khoản Zalo Vào Hệ Thống</span>
                  </h3>
                  <p className="text-xs text-slate-400">
                    Quét mã QR bằng app Zalo trên điện thoại để đăng nhập
                  </p>
                </div>
              </div>
              <button
                onClick={closeAddModal}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* TAB 1: QR CODE LOGIN */}
            {addLoginMethod === 'qr' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-center">
                  {/* Left Column: QR Code Display & Scan instructions */}
                  <div className="md:col-span-6 flex flex-col items-center text-center p-4 rounded-xl bg-slate-900/60 border border-white/10">
                    <div className="mb-2">
                      <ZaloQrCode
                        value={qrSessionSeed}
                        realQrSvg={realQrSvg}
                        isLoading={isQrLoading}
                        size={180}
                        isExpired={isQrExpired}
                        onRefresh={handleRefreshQr}
                      />
                    </div>

                    {/* Countdown and Refresh */}
                    <div className="flex items-center justify-between w-full max-w-[210px] text-[11px] mt-1 text-slate-400">
                      <span className="flex items-center space-x-1">
                        <span>Hiệu lực:</span>
                        <span className={`font-mono font-bold ${qrCountdown < 20 ? 'text-rose-400 animate-pulse' : 'text-[#D4AF37]'}`}>
                          {qrCountdown}s
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={handleRefreshQr}
                        className="text-blue-400 hover:text-blue-300 font-medium flex items-center space-x-1 cursor-pointer"
                      >
                        <RefreshCw className={`w-3 h-3 ${isQrLoading ? 'animate-spin' : ''}`} />
                        <span>Làm mới</span>
                      </button>
                    </div>

                    {/* Direct Live Chat QR Option */}
                    <button
                      type="button"
                      onClick={() => {
                        closeAddModal();
                        const tempUid = 'new_' + Date.now();
                        const tempAcc: ZaloAccount = {
                          id: 'zacc-' + tempUid,
                          name: name.trim() || 'Tài khoản mới',
                          phone: phone.trim() || '',
                          avatar: 'https://s120-ava-talk.zadn.vn/6/f/2/2/19/120/8216224790408d9acbeb1ff22d0a41fa.jpg',
                          status: 'online',
                          isActive: true,
                          lastActive: 'Vừa xong',
                          todaySentInvites: 0,
                          todaySentMessages: 0,
                          maxDailyInvites: Number(maxDailyInvites) || 40,
                          maxDailyMessages: Number(maxDailyMessages) || 150,
                          proxy: proxy.trim() || 'Direct (Không dùng proxy)',
                          sessionEncrypted: 'aes-gcm-256:' + tempUid,
                          note: 'Quét trực tiếp trong khung chat',
                          zaloId: tempUid,
                          unreadCount: 0
                        };
                        setChatAccount(tempAcc);
                      }}
                      className="mt-2.5 w-full max-w-[210px] py-1.5 px-2 rounded-lg bg-[#0068ff]/20 hover:bg-[#0068ff]/30 text-blue-200 border border-[#0068ff]/40 text-[11px] font-bold transition-all flex items-center justify-center space-x-1.5 cursor-pointer shadow-sm"
                      title="Mở khung chat Zalo Web trong app và quét mã QR ngay trong đó"
                    >
                      <Zap className="w-3.5 h-3.5 text-blue-400" />
                      <span>Quét trong khung chat</span>
                    </button>

                    {/* Step Instructions */}
                    <div className="w-full text-left mt-3 pt-3 border-t border-white/5 space-y-1.5 text-[11px] text-slate-300">
                      <div className="flex items-start space-x-2">
                        <span className="w-4 h-4 rounded-full bg-[#0068ff]/30 text-blue-300 flex items-center justify-center text-[10px] font-bold flex-shrink-0 mt-0.5">1</span>
                        <span>Mở ứng dụng <strong>Zalo</strong> trên điện thoại</span>
                      </div>
                      <div className="flex items-start space-x-2">
                        <span className="w-4 h-4 rounded-full bg-[#0068ff]/30 text-blue-300 flex items-center justify-center text-[10px] font-bold flex-shrink-0 mt-0.5">2</span>
                        <span>Bấm biểu tượng <strong>Quét mã QR</strong> ở góc trên bên phải</span>
                      </div>
                      <div className="flex items-start space-x-2">
                        <span className="w-4 h-4 rounded-full bg-[#0068ff]/30 text-blue-300 flex items-center justify-center text-[10px] font-bold flex-shrink-0 mt-0.5">3</span>
                        <span>Hướng camera vào mã trên và bấm <strong>Đăng nhập</strong></span>
                      </div>
                    </div>
                  </div>

                  {/* Right Column: Account Configuration & Session Binding */}
                  <div className="md:col-span-6 space-y-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-300 mb-1">
                        Tên gợi nhớ trên phần mềm:
                      </label>
                      <input
                        type="text"
                        value={name}
                        onChange={e => setName(e.target.value)}
                        placeholder="Để trống sẽ tự lấy tên hiển thị từ Zalo"
                        className="w-full px-3 py-2 rounded-xl glass-input text-xs"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-300 mb-1">
                        Số điện thoại Zalo (Tùy chọn):
                      </label>
                      <input
                        type="text"
                        value={phone}
                        onChange={e => setPhone(e.target.value)}
                        placeholder="Số điện thoại tài khoản (tùy chọn)"
                        className="w-full px-3 py-2 rounded-xl glass-input text-xs font-mono"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <label className="block text-[10px] text-slate-400 mb-0.5">Kết bạn/ngày</label>
                        <input
                          type="number"
                          min="5"
                          max="60"
                          value={maxDailyInvites}
                          onChange={e => setMaxDailyInvites(Number(e.target.value))}
                          className="w-full px-2.5 py-1.5 rounded-lg glass-input text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-400 mb-0.5">Tin nhắn/ngày</label>
                        <input
                          type="number"
                          min="10"
                          max="300"
                          value={maxDailyMessages}
                          onChange={e => setMaxDailyMessages(Number(e.target.value))}
                          className="w-full px-2.5 py-1.5 rounded-lg glass-input text-xs font-mono"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Security Guarantee Notice */}
                <div className="p-2.5 rounded-xl bg-blue-950/30 border border-blue-500/20 text-[11px] text-blue-200/90 flex items-center space-x-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                  <span>
                    Đăng nhập bằng quét mã QR như Zalo Web, <strong>không cần nhập mật khẩu</strong>. Phiên đăng nhập được mã hoá bằng bảo mật của Windows và chỉ lưu trên máy này.
                  </span>
                </div>

                {/* Action Area: 100% Fully Automated Detection Status */}
                <div className="flex items-center justify-between pt-3 border-t border-white/10">
                  <div className="flex items-center space-x-2 text-xs">
                    {isAuthenticating ? (
                      <span className="flex items-center space-x-2 text-emerald-400 font-semibold">
                        <RefreshCw className="w-4 h-4 animate-spin text-emerald-400" />
                        <span>Đã phát hiện đăng nhập thành công! Đang lưu thông tin tài khoản...</span>
                      </span>
                    ) : isQrExpired ? (
                      <span className="flex items-center space-x-1.5 text-rose-400 font-medium">
                        <AlertCircle className="w-4 h-4" />
                        <span>Mã QR đã hết hạn. Hãy bấm nút "Làm mới" ở trên để lấy mã mới.</span>
                      </span>
                    ) : scannedUserName ? (
                      <div className="flex items-center space-x-2.5 p-2 rounded-xl bg-emerald-950/40 border border-emerald-500/30">
                        {scannedAvatar ? (
                          <img src={scannedAvatar} alt={scannedUserName} className="w-7 h-7 rounded-full object-cover border border-emerald-400" />
                        ) : (
                          <div className="w-7 h-7 rounded-full bg-emerald-600/40 text-emerald-200 flex items-center justify-center text-xs font-bold">Z</div>
                        )}
                        <div className="flex flex-col">
                          <span className="text-emerald-300 font-bold text-xs flex items-center space-x-1">
                            <span>📱 Đã nhận diện: {scannedUserName}</span>
                          </span>
                          <span className="text-[10px] text-slate-300">Đang đợi bạn bấm [Xác nhận đăng nhập] trên điện thoại...</span>
                        </div>
                      </div>
                    ) : (
                      <span className="flex items-center space-x-2.5 text-blue-300 font-medium">
                        <span className="relative flex h-2.5 w-2.5">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                          <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500"></span>
                        </span>
                        <span>Đang chờ bạn quét và xác nhận trên app Zalo điện thoại... (app tự nhận biết khi đăng nhập xong)</span>
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={closeAddModal}
                    className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-xs font-semibold cursor-pointer transition-all"
                  >
                    Đóng
                  </button>
                </div>
              </div>
            )}

          </div>
        </div>
      )}

      {/* Edit Account Modal */}
      {editingAccount && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-md glass-card-gold rounded-2xl p-6 border border-[#D4AF37]/40 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 className="text-base font-bold text-white flex items-center space-x-2">
                <Edit3 className="w-5 h-5 text-[#D4AF37]" />
                <span>Chỉnh Sửa Thông Tin Tài Khoản</span>
              </h3>
              <button
                onClick={() => setEditingAccount(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleUpdateAccount} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Tên tài khoản
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={e => setName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl glass-input text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Số điện thoại
                </label>
                <input
                  type="text"
                  required
                  value={phone}
                  onChange={e => setPhone(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl glass-input text-xs font-mono"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Hạn mức kết bạn/ngày
                  </label>
                  <input
                    type="number"
                    value={maxDailyInvites}
                    onChange={e => setMaxDailyInvites(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl glass-input text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Hạn mức tin nhắn/ngày
                  </label>
                  <input
                    type="number"
                    value={maxDailyMessages}
                    onChange={e => setMaxDailyMessages(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl glass-input text-xs font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Ghi chú
                </label>
                <textarea
                  rows={2}
                  value={note}
                  onChange={e => setNote(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl glass-input text-xs"
                />
              </div>

              {/^\d{3,25}$/.test(accUid(editingAccount)) && (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Vai trò khi AI trả lời khách
                  </label>
                  <textarea
                    rows={3}
                    value={persona}
                    onChange={e => setPersona(e.target.value)}
                    placeholder={'Khách hỏi "ai đấy" thì AI trả lời theo vai trò này. VD:\nTên: Phạm Đức Trường. Môi giới bất động sản, chuyên căn hộ và đất nền khu vực ...'}
                    className="w-full px-3 py-2 rounded-xl glass-input text-xs"
                  />
                  <p className="text-[10px] text-slate-500 mt-1">AI nhắn tin như chính chủ tài khoản này, không tự nhận là trợ lý.</p>
                </div>
              )}

              <div className="flex items-center justify-end space-x-3 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingAccount(null)}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 hover:text-white text-xs font-semibold cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#D4AF37] text-slate-950 font-bold text-xs hover:brightness-110 transition-all cursor-pointer"
                >
                  Cập Nhật
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Direct Zalo Chat Messenger Workstation Modal */}
      {chatAccount && (
        <ZaloDirectChatModal
          account={chatAccount}
          onClose={() => setChatAccount(null)}
        />
      )}

    </div>
  );
};

