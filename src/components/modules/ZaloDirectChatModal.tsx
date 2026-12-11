import React, { useState, useRef, useEffect } from 'react';
import { 
  X, 
  RefreshCw, 
  Maximize2, 
  Minimize2,
  ExternalLink, 
  ShieldCheck, 
  Monitor,
  Square,
  Layers,
  Minus
} from 'lucide-react';
import { ZaloAccount } from '../../types';
import { useApp } from '../../context/AppContext';

interface ZaloDirectChatModalProps {
  account: ZaloAccount;
  onClose: () => void;
  onDestroy?: () => void; // tắt hẳn khung chat (trả RAM, bật lại bộ nhận tin nền)
  isEmbedded?: boolean;
  // Do ChatHost điều khiển khi nhiều khung chat mở cùng lúc
  onMinimize?: () => void;                 // thu thành bong bóng
  size?: 'standard' | 'compact';
  onSizeChange?: (s: 'standard' | 'compact') => void;
  dockRight?: number;                      // khung nhỏ: cách mép phải bao nhiêu px (xếp cạnh nhau)
}

export const ZaloDirectChatModal: React.FC<ZaloDirectChatModalProps> = ({
  account,
  onClose,
  onDestroy,
  isEmbedded = false,
  onMinimize,
  size,
  onSizeChange,
  dockRight,
}) => {
  const { openZaloWebWindow, updateAccount } = useApp();
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [liveAvatar, setLiveAvatar] = useState<string>(account.avatar);
  const [liveName, setLiveName] = useState<string>(account.name);
  const [localSize, setLocalSize] = useState<'standard' | 'compact'>('standard');
  const viewSize = size ?? localSize;
  const setViewSize = (v: 'standard' | 'compact') => (onSizeChange ? onSizeChange(v) : setLocalSize(v));
  const webviewRef = useRef<any>(null);
  const lastAppliedRef = useRef<{ avatar?: string; name?: string }>({});

  useEffect(() => {
    setLiveAvatar(account.avatar);
    setLiveName(account.name);
    // Không tự xoá số tin mới khi mở khung chat: số này được đọc lại từ Zalo Web (giống Zalo thật)
  }, [account.id, account.avatar, account.name]);

  // Periodic session auto-save while chatting so cookies are never lost
  useEffect(() => {
    const saveTimer = setInterval(() => {
      if (typeof window !== 'undefined' && (window as any).electronAPI?.saveLiveSession) {
        (window as any).electronAPI.saveLiveSession({ accountId: account.id, zaloId: account.zaloId });
      }
    }, 10000);
    return () => clearInterval(saveTimer);
  }, [account.id, account.zaloId]);

  const targetUid = account.zaloId || account.id.replace(/^zacc-/, '') || account.phone.replace(/\D/g, '');
  const partition = `persist:zalo_uid_${targetUid}`;
  const CHROME_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

  const isElectron = typeof window !== 'undefined' && Boolean((window as any).electronAPI?.isElectron);

  // Phải nạp xong cookie + imei/UA của phiên đã đăng nhập vào partition TRƯỚC khi webview tải Zalo Web,
  // nếu không Zalo Web sẽ thấy "thiết bị lạ" và bắt quét QR lại (đá văng phiên cũ).
  const [sessionUserAgent, setSessionUserAgent] = useState<string | null>(isElectron ? null : CHROME_USER_AGENT);

  useEffect(() => {
    let cancelled = false;
    const api = (window as any).electronAPI;
    if (!isElectron || !api?.preparePartition) {
      setSessionUserAgent(CHROME_USER_AGENT);
      return;
    }
    setSessionUserAgent(null);
    Promise.resolve(api.preparePartition({ accountId: account.id, zaloId: account.zaloId }))
      .then((res: any) => {
        if (!cancelled) setSessionUserAgent(res?.userAgent || CHROME_USER_AGENT);
      })
      .catch(() => {
        if (!cancelled) setSessionUserAgent(CHROME_USER_AGENT);
      });
    return () => { cancelled = true; };
  }, [account.id, account.zaloId]);

  useEffect(() => {
    if (!sessionUserAgent) return;
    const webview = webviewRef.current;
    if (!webview) return;

    const bypassLandingScript = `
      (function() {
        const cleanUi = () => {
          // 1. Tự động ẩn thanh thông báo banner quảng cáo Zalo PC phía trên
          const allElements = Array.from(document.querySelectorAll('div, header, p, span, a'));
          allElements.forEach(el => {
            const txt = (el.textContent || '').trim();
            if (txt.includes('Sử dụng Zalo PC để lưu trữ dài hạn') || txt.includes('Tải Zalo PC')) {
              const banner = el.closest('[class*="banner"], [class*="alert"], [class*="notify"], div') || el;
              if (banner && banner.style) banner.style.display = 'none';
            }
          });

          // 2. Tự động bấm nút "Dùng bản web" nếu gặp trang giới thiệu
          const webBtn = allElements.find(el => {
            const t = (el.textContent || '').trim().toLowerCase();
            return t === 'dùng bản web' || t === 'dung ban web' || t.includes('dùng bản web');
          });
          if (webBtn && typeof webBtn.click === 'function') {
            webBtn.click();
            return true;
          }
          if (window.location.hostname === 'zalo.me' && (window.location.pathname.includes('/pc') || window.location.pathname === '/')) {
            window.location.href = 'https://chat.zalo.me/';
            return true;
          }
          return false;
        };

        cleanUi();
        setTimeout(cleanUi, 400);
        setTimeout(cleanUi, 1200);
        setTimeout(cleanUi, 2500);
      })();
    `;

    const extractLiveProfileScript = `
      (function() {
        try {
          let av = '';
          let nm = '';

          // 1. Selector avatar thanh Menu / Sidebar Zalo Web
          const avatarSelectors = [
            '.main-tab__avatar img',
            '#main-tab .avatar img',
            '[data-id="div_NavTab_Avatar"] img',
            '.nav__tabs__avatar img',
            'nav .avatar img',
            '.zl-avatar__img',
            '.zavatar img'
          ];
          for (const sel of avatarSelectors) {
            const el = document.querySelector(sel);
            if (el && el.src && el.src.includes('zadn.vn') && !el.src.includes('default-avatar')) {
              av = el.src;
              break;
            }
          }

          // 2. Fallback: ảnh đầu tiên trong cột thanh bên trái
          if (!av) {
            const leftNav = document.querySelector('#main-tab, nav, .main-tab');
            if (leftNav) {
              const img = leftNav.querySelector('img[src*="zadn.vn"]');
              if (img && img.src && !img.src.includes('default-avatar')) {
                av = img.src;
              }
            }
          }

          // 3. Fallback: Quét trong LocalStorage
          try {
            const recent = localStorage.getItem('sh_z_recentin');
            if (recent) {
              const p = JSON.parse(recent);
              if (p.avatar && p.avatar.includes('zadn.vn')) av = av || p.avatar;
              if (p.displayName) nm = nm || p.displayName;
            }
            for (let i = 0; i < localStorage.length; i++) {
              const k = localStorage.key(i) || '';
              const v = localStorage.getItem(k) || '';
              if (v.startsWith('{') && v.includes('zadn.vn')) {
                try {
                  const parsed = JSON.parse(v);
                  if (!av && parsed.avatar && String(parsed.avatar).includes('zadn.vn')) av = parsed.avatar;
                  if (!nm && (parsed.displayName || parsed.name)) nm = parsed.displayName || parsed.name;
                } catch {}
              }
            }
          } catch (e) {}

          // 4. Tìm tên người dùng từ Document Title
          if (!nm) {
            const title = document.title || '';
            if (title.startsWith('Zalo - ') || title.startsWith('Zalo – ')) {
              const clean = title.replace(/^Zalo\s*[-–]\s*/i, '').trim();
              if (clean && !clean.toLowerCase().includes('đăng nhập') && !clean.toLowerCase().includes('web')) {
                nm = clean;
              }
            }
          }

          // 5. Đếm tin chưa đọc GIỐNG ZALO: chỉ cộng các chấm số MÀU ĐỎ trong danh sách hội thoại.
          //    Zalo tô chấm của hội thoại đã tắt thông báo bằng màu XÁM -> tự động bị loại.
          let unread = -1;
          try {
            if (location.hostname === 'chat.zalo.me' && document.readyState !== 'loading') {
              const parseRgb = (c) => {
                const m = String(c || '').match(/rgba?\\(([^)]+)\\)/);
                if (!m) return null;
                const p = m[1].split(',').map(s => parseFloat(s));
                return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
              };
              const isRedEl = (el) => {
                const c = parseRgb(getComputedStyle(el).backgroundColor);
                return Boolean(c && c.a > 0.5 && c.r >= 180 && c.g <= 120 && c.b <= 120);
              };
              const isRed = (el) => isRedEl(el) || (el.parentElement ? isRedEl(el.parentElement) : false);
              const loggedIn = !!document.querySelector('img[src*="zadn.vn"]');
              if (loggedIn) {
                const badges = Array.from(document.querySelectorAll('div, span, i')).filter(el => {
                  if (el.childElementCount !== 0) return false;
                  const t = (el.textContent || '').trim();
                  if (!/^\\d{1,3}\\+?$/.test(t)) return false;
                  const r = el.getBoundingClientRect();
                  // bỏ thanh điều hướng bên trái (x < 80): chỉ lấy danh sách hội thoại
                  return r.width > 0 && r.width < 44 && r.height > 0 && r.height < 30 && r.left >= 80;
                });
                unread = badges.filter(isRed).reduce((sum, el) => sum + (parseInt((el.textContent || '').trim(), 10) || 0), 0);
              }
            }
          } catch (e) {}

          return { avatar: av, name: nm, unreadCount: unread };
        } catch (e) {
          return null;
        }
      })();
    `;

    const syncLiveProfile = async () => {
      try {
        const res = await webview.executeJavaScript(extractLiveProfileScript);
        if (res) {
          if (res.avatar && res.avatar.startsWith('http')) {
            setLiveAvatar(res.avatar);
          }
          if (res.name && !res.name.includes('...')) {
            setLiveName(res.name);
          }

          // Số tin mới thật từ Zalo Web (-1 = chưa đọc được, ví dụ đang ở trang đăng nhập -> giữ nguyên)
          if (typeof res.unreadCount === 'number' && res.unreadCount >= 0) {
            (window as any).electronAPI?.reportWebUnread?.({ zaloId: targetUid, count: res.unreadCount });
          }
          const updates: any = {};
          // Chỉ cập nhật khi thực sự đổi so với lần đã cập nhật trước (tránh ghi "Cập nhật tài khoản" vào nhật ký 4 giây/lần)
          const prevApplied = lastAppliedRef.current;
          if (res.avatar && res.avatar.startsWith('http') && res.avatar !== account.avatar && res.avatar !== prevApplied.avatar) {
            if (account.id.includes('615052131809293231') || account.phone === '0386680493') {
              // Tài khoản Vinhomes giữ avatar viền đỏ
            } else {
              updates.avatar = res.avatar;
            }
          }
          // Không tự đổi tên anh đã đặt (vd "Lê Hạnh Gdata"); chỉ điền khi tài khoản chưa có tên thật
          const genericName = !account.name || /^(Zalo|Tài khoản|TK)\b/i.test(account.name);
          if (genericName && res.name && !res.name.includes('...') && res.name !== account.name && res.name !== prevApplied.name) {
            if (!account.name.includes('Vinhomes')) {
              updates.name = res.name;
            }
          }

          if (Object.keys(updates).length > 0) {
            lastAppliedRef.current = { ...prevApplied, ...updates };
            updateAccount(account.id, updates);
          }
        }
      } catch (err) {}
    };

    // Cập nhật số tin mới liên tục khi đang mở chat (đọc tin xong số giảm ngay, giống Zalo)
    const unreadTimer = setInterval(syncLiveProfile, 4000);

    const handleLoadStop = () => {
      setIsLoading(false);
      try {
        webview.executeJavaScript(bypassLandingScript).catch(() => {});
        syncLiveProfile();
        setTimeout(syncLiveProfile, 800);
        setTimeout(syncLiveProfile, 2000);
        setTimeout(syncLiveProfile, 4000);

        // Auto-save live session cookies & flushStore to disk
        if (typeof window !== 'undefined' && (window as any).electronAPI?.saveLiveSession) {
          (window as any).electronAPI.saveLiveSession({ accountId: account.id, zaloId: account.zaloId });
          setTimeout(() => {
            (window as any).electronAPI?.saveLiveSession?.({ accountId: account.id, zaloId: account.zaloId });
          }, 3500);
        }
      } catch {}
    };

    const handleLoadFail = () => setIsLoading(false);

    const handleDidNavigate = (e: any) => {
      if (e.url && (e.url.includes('zalo.me/pc') || (e.url.includes('zalo.me') && !e.url.includes('chat.zalo.me')))) {
        try {
          webview.loadURL('https://chat.zalo.me/');
        } catch {}
      }
    };

    webview.addEventListener('did-finish-load', handleLoadStop);
    webview.addEventListener('did-fail-load', handleLoadFail);
    webview.addEventListener('dom-ready', handleLoadStop);
    webview.addEventListener('did-navigate', handleDidNavigate);
    webview.addEventListener('did-navigate-in-page', handleDidNavigate);

    // Timeout safety fallback
    const timer = setTimeout(() => setIsLoading(false), 3000);

    return () => {
      clearTimeout(timer);
      clearInterval(unreadTimer);
      try {
        webview.removeEventListener('did-finish-load', handleLoadStop);
        webview.removeEventListener('did-fail-load', handleLoadFail);
        webview.removeEventListener('dom-ready', handleLoadStop);
        webview.removeEventListener('did-navigate', handleDidNavigate);
        webview.removeEventListener('did-navigate-in-page', handleDidNavigate);
      } catch {}
    };
  }, [sessionUserAgent]);

  const handleReload = () => {
    setIsLoading(true);
    if (webviewRef.current?.reload) {
      webviewRef.current.reload();
    } else if (webviewRef.current) {
      webviewRef.current.src = 'https://chat.zalo.me/';
    }
  };

  const handleForceGoToChat = () => {
    setIsLoading(true);
    if (webviewRef.current) {
      webviewRef.current.loadURL('https://chat.zalo.me/');
    }
  };

  const handleOpenStandaloneWindow = () => {
    // Tắt hẳn khung chat trong app trước: 2 trang Zalo Web cùng 1 phiên sẽ tranh kết nối của nhau
    (onDestroy || onClose)();
    setTimeout(() => openZaloWebWindow(account.id), 400);
  };

  // Determine container styling based on viewSize and embedded mode
  const getContainerWrapperClasses = () => {
    if (isEmbedded) return "w-full h-full flex flex-col";
    if (viewSize === 'compact') {
      // Floating mini chat in bottom-right corner - ZERO backdrop, NO obstruction!
      return "fixed bottom-3 right-3 z-50 animate-fadeIn pointer-events-auto";
    }
    // Standard mode: moderate size with light backdrop
    return "fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-3 sm:p-5 animate-fadeIn";
  };

  const getInnerCardClasses = () => {
    if (isEmbedded) return "w-full h-full rounded-none border-0";
    if (viewSize === 'compact') {
      return "w-[440px] h-[620px] max-w-[calc(100vw-1.5rem)] max-h-[calc(100vh-2rem)] rounded-2xl glass-card-gold border-2 border-[#0068ff]/70 shadow-[0_20px_60px_rgba(0,0,0,0.9)] flex flex-col overflow-hidden relative bg-[#070c1d]";
    }
    // Standard size: compact enough to see app background
    return "w-full max-w-5xl h-[84vh] rounded-2xl glass-card-gold border border-[#0068ff]/50 shadow-[0_0_50px_rgba(0,104,255,0.35)] flex flex-col overflow-hidden relative bg-[#070c1d]";
  };

  const compactDock = !isEmbedded && viewSize === 'compact';
  return (
    <div className={getContainerWrapperClasses()} style={compactDock && typeof dockRight === 'number' ? { right: dockRight, transition: 'right 0.25s ease' } : undefined}>
      {/* Main Container */}
      <div className={getInnerCardClasses()}>
        
        {/* Top Header Bar */}
        <div className="h-12 sm:h-13 bg-gradient-to-r from-[#0068ff]/30 via-slate-900/95 to-slate-900 border-b border-white/10 px-3 sm:px-4 flex items-center justify-between flex-shrink-0 select-none">
          {/* Left: Account Identity */}
          <div className="flex items-center space-x-2.5 min-w-0">
            <div className="relative flex-shrink-0">
              <img
                src={liveAvatar || account.avatar}
                alt={liveName || account.name}
                className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl object-cover border border-white/20 shadow-md"
                onError={e => {
                  (e.currentTarget as HTMLImageElement).src = 'https://s120-ava-talk.zadn.vn/6/f/2/2/19/120/8216224790408d9acbeb1ff22d0a41fa.jpg';
                }}
              />
              <div className="w-2.5 h-2.5 rounded-full bg-emerald-500 border-2 border-slate-900 absolute -bottom-0.5 -right-0.5" />
            </div>

            {/* Zalo Icon */}
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-[#0068ff] flex items-center justify-center font-black text-white text-xs sm:text-sm shadow-sm flex-shrink-0">
              Z
            </div>

            <div className="min-w-0">
              <div className="flex items-center space-x-2">
                <h3 className="text-xs sm:text-sm font-extrabold text-white truncate max-w-[150px] sm:max-w-[200px]">
                  {liveName || account.name}
                </h3>
                <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-semibold hidden md:inline-flex items-center space-x-1 flex-shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  <span>Zalo Web Live</span>
                </span>
              </div>
              <div className="text-[10px] text-slate-300 flex items-center space-x-1.5 font-mono truncate">
                <span>{account.phone}</span>
                <span className="text-slate-500">•</span>
                <span className="text-blue-300">uid_{targetUid}</span>
              </div>
            </div>
          </div>

          {/* Right: Actions & Window Size Controls */}
          <div className="flex items-center space-x-1.5 flex-shrink-0">
            {/* Open Standalone Dedicated Window */}
            <button
              onClick={handleOpenStandaloneWindow}
              className="px-2.5 py-1.5 rounded-xl bg-[#0068ff]/25 hover:bg-[#0068ff]/40 text-blue-200 border border-[#0068ff]/50 text-xs font-bold transition-all shadow-sm flex items-center space-x-1.5 cursor-pointer"
              title="Mở Zalo Web ra cửa sổ riêng ngoài màn hình Desktop (Không che khuất app quản lý)"
            >
              <ExternalLink className="w-3.5 h-3.5 text-blue-300" />
              <span className={compactDock ? 'hidden' : 'hidden sm:inline'}>Mở Cửa Sổ Riêng</span>
            </button>

            {/* View Size Switcher 1: Compact (Bottom-Right Widget) */}
            {!isEmbedded && (
              <button
                onClick={() => setViewSize(viewSize === 'compact' ? 'standard' : 'compact')}
                className={`p-1.5 sm:px-2 sm:py-1.5 rounded-xl border text-xs font-semibold transition-all flex items-center space-x-1 cursor-pointer ${
                  viewSize === 'compact' 
                    ? 'bg-amber-500/30 text-amber-200 border-amber-500/50' 
                    : 'bg-slate-800/80 hover:bg-slate-700 text-slate-300 border-white/10'
                }`}
                title={viewSize === 'compact' ? "Phóng to về kích thước tiêu chuẩn" : "Thu nhỏ về góc phải (Không che màn hình chính)"}
              >
                <Minimize2 className="w-3.5 h-3.5" />
                <span className={compactDock ? 'hidden' : 'hidden lg:inline'}>{viewSize === 'compact' ? 'Phóng Lớn' : 'Thu Nhỏ'}</span>
              </button>
            )}

            {/* Reload Webview */}
            <button
              onClick={handleReload}
              className="p-1.5 sm:p-2 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white transition-all cursor-pointer"
              title="Tải lại trang Zalo Web (F5)"
            >
              <RefreshCw className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${isLoading ? 'animate-spin text-blue-400' : ''}`} />
            </button>

            {/* Tắt hẳn (không giữ chạy ngầm) */}
            {!isEmbedded && onDestroy && (
              <button
                onClick={onDestroy}
                className="p-1.5 sm:px-2 sm:py-1.5 rounded-xl bg-slate-800/80 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 border border-white/10 text-xs font-semibold transition-all flex items-center space-x-1 cursor-pointer"
                title="Tắt hẳn khung chat này (giải phóng RAM). Lần mở sau Zalo Web sẽ tải lại và cập nhật tin."
              >
                <Square className="w-3.5 h-3.5" />
                <span className={compactDock ? 'hidden' : 'hidden lg:inline'}>Tắt hẳn</span>
              </button>
            )}

            {/* Thu thành bong bóng ảnh đại diện ở mép phải */}
            {!isEmbedded && onMinimize && (
              <button
                onClick={onMinimize}
                className="p-1.5 sm:p-2 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white transition-all cursor-pointer"
                title="Thu nhỏ thành bong bóng ở mép phải (Zalo Web vẫn chạy, có số tin mới)"
              >
                <Minus className="w-4 h-4" />
              </button>
            )}

            {/* Close Button: chỉ ẩn, Zalo Web vẫn chạy ngầm */}
            {!isEmbedded && (
              <button
                onClick={onClose}
                aria-label="Đóng cửa sổ Chat Zalo"
                className="p-1.5 sm:p-2 rounded-xl bg-slate-800/80 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 transition-all cursor-pointer"
                title="Ẩn khung chat (Zalo Web vẫn chạy ngầm, mở lại hiện ngay không phải cập nhật tin)"
              >
                <X className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            )}
          </div>
        </div>

        {/* Workspace Body: Embedded Real Zalo Web */}
        <div className="flex-1 w-full h-full relative bg-[#060814] overflow-hidden flex flex-col">
          {isLoading && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#070c1d]/95 backdrop-blur-md space-y-3">
              <div className="relative">
                <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-[#0068ff] flex items-center justify-center font-black text-white text-2xl shadow-[0_0_30px_rgba(0,104,255,0.7)] animate-pulse">
                  Z
                </div>
                <div className="absolute -inset-1.5 rounded-3xl border border-[#0068ff]/40 animate-ping" />
              </div>
              <div className="text-center space-y-1">
                <h4 className="text-xs sm:text-sm font-bold text-white tracking-wide">
                  Đang đồng bộ giao diện Zalo Web...
                </h4>
                <p className="text-[11px] text-slate-400">
                  Tài khoản: <strong className="text-amber-200">{account.name}</strong>
                </p>
              </div>
            </div>
          )}

          {isElectron ? (
            sessionUserAgent && <webview
              key={`${partition}|${sessionUserAgent}`}
              ref={webviewRef}
              src="https://chat.zalo.me"
              partition={partition}
              useragent={sessionUserAgent}
              allowpopups={true}
              className="w-full h-full flex-1 border-0"
              style={{ width: '100%', height: '100%', backgroundColor: '#ffffff' }}
            />
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-4">
              <div className="w-16 h-16 rounded-2xl bg-[#0068ff] flex items-center justify-center font-black text-white text-3xl shadow-lg">
                Z
              </div>
              <div className="max-w-md space-y-2">
                <h4 className="text-base font-bold text-white">Mở Zalo Web trong phiên làm việc</h4>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Để trải nghiệm đầy đủ giao diện, tin nhắn và tính năng gọi điện thoại, nhãn dán của Zalo Web cho tài khoản <strong>{account.name}</strong> ({account.phone}):
                </p>
              </div>
              <button
                onClick={() => window.open('https://chat.zalo.me', '_blank')}
                className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#0068ff] to-[#0052cc] text-white font-bold text-xs hover:brightness-110 shadow-lg flex items-center space-x-2 cursor-pointer"
              >
                <ExternalLink className="w-4 h-4" />
                <span>Mở chat.zalo.me</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
