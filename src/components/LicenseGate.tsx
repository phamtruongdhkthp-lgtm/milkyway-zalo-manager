import React, { useState } from 'react';
import { Loader2, ShieldCheck, ShieldAlert, Lock, RefreshCw, LogOut, ExternalLink, Clock, Laptop, WifiOff, Mail, Download } from 'lucide-react';
import { useLicense, licenseSupported, licenseActions, fmtDay, daysLeft, LicenseState } from '../utils/licenseStore';
import { UpdateButton } from './UpdateButton';

// Cổng bản quyền: chưa đăng nhập / chờ duyệt / hết hạn hẳn / bị khoá -> chỉ hiện màn hình bản quyền.
// Đang dùng / hết hạn trong 3 ngày báo -> vào app bình thường, kèm thanh thông báo phía trên.
export function LicenseGate({ children }: { children: React.ReactNode }) {
  const lic = useLicense();
  if (!licenseSupported()) return <>{children}</>; // xem thử trên trình duyệt (không phải app máy tính)
  if (!lic) {
    return (
      <Screen>
        <div className="flex items-center justify-center gap-2 text-slate-300 text-sm"><Loader2 className="w-4 h-4 animate-spin" /> Đang kiểm tra bản quyền…</div>
      </Screen>
    );
  }
  if (!lic.usable) return <LockedScreen lic={lic} />;
  return (
    <>
      <LicenseBanner lic={lic} />
      {children}
    </>
  );
}

function Screen({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-[#060814] text-slate-100 p-4">
      <div className="w-full max-w-md rounded-2xl border border-[#D4AF37]/30 bg-[#0d1328]/95 p-7 shadow-2xl">
        <div className="text-center mb-5">
          <div className="text-sm font-extrabold tracking-[0.08em] text-[#D4AF37]">MILKYWAY <span className="text-white">ZALO MANAGER</span></div>
        </div>
        {children}
      </div>
    </div>
  );
}

function Btn({ children, onClick, gold, disabled }: { children: React.ReactNode; onClick: () => void; gold?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold cursor-pointer disabled:opacity-50 ${gold ? 'bg-gradient-to-r from-[#D4AF37] to-amber-200 text-[#1a1405]' : 'bg-slate-800 border border-white/10 text-slate-200 hover:text-white'}`}
    >
      {children}
    </button>
  );
}

function useBusy() {
  const [busy, setBusy] = useState(false);
  const run = (fn: () => Promise<any>) => async () => { setBusy(true); try { await fn(); } finally { setBusy(false); } };
  return { busy, run };
}

function Contact({ lic }: { lic: LicenseState }) {
  return (
    <p className="text-[11px] text-slate-400 text-center mt-4 flex items-center justify-center gap-1.5">
      <Mail className="w-3.5 h-3.5" /> Liên hệ kích hoạt / gia hạn: <span className="text-amber-200">{lic.supportEmail}</span>
    </p>
  );
}

function Who({ lic }: { lic: LicenseState }) {
  if (!lic.info?.email) return null;
  return (
    <div className="flex items-center gap-3 p-3 rounded-xl bg-slate-900/70 border border-white/5 mb-4">
      {lic.info.avatar
        ? <img src={lic.info.avatar} alt="" referrerPolicy="no-referrer" className="w-9 h-9 rounded-full" />
        : <div className="w-9 h-9 rounded-full bg-slate-800 grid place-items-center font-bold text-amber-200">{(lic.info.name || lic.info.email).charAt(0).toUpperCase()}</div>}
      <div className="min-w-0">
        <div className="text-sm font-semibold text-white truncate">{lic.info.name || lic.info.email}</div>
        <div className="text-[11px] text-slate-400 truncate">{lic.info.email}</div>
      </div>
    </div>
  );
}

function LockedScreen({ lic }: { lic: LicenseState }) {
  const { busy, run } = useBusy();
  const s = lic.status;

  if (s === 'signed_out') {
    return (
      <Screen>
        <h1 className="text-lg font-bold text-white text-center">Đăng nhập để sử dụng</h1>
        <p className="text-xs text-slate-400 text-center mt-1 mb-5">Dùng tài khoản Google đã đăng ký bản quyền Milkyway Zalo Manager.</p>
        {lic.login ? (
          <div className="space-y-4">
            <div className="text-center">
              <div className="text-xs text-slate-300 mb-2">Trình duyệt đã mở trang đăng nhập Google. Chọn tài khoản rồi bấm <b>"Đúng, đăng nhập trên máy này"</b>. Mã trên trang phải là:</div>
              <div className="inline-block font-mono text-3xl font-black tracking-[0.3em] text-amber-200 px-5 py-3 rounded-xl bg-slate-900 border border-[#D4AF37]/40">{lic.login.code}</div>
              <div className="flex items-center justify-center gap-2 text-[11px] text-slate-400 mt-3"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Đang chờ bạn đăng nhập trên trình duyệt…</div>
            </div>
            <Btn onClick={() => (window as any).electronAPI?.openExternal?.(lic.login!.url)}><ExternalLink className="w-4 h-4" /> Mở lại trang đăng nhập</Btn>
            <Btn onClick={run(licenseActions.cancel)} disabled={busy}>Huỷ</Btn>
          </div>
        ) : (
          <div className="space-y-3">
            <Btn gold onClick={run(licenseActions.login)} disabled={busy}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <GoogleIcon />} Đăng nhập bằng Google
            </Btn>
            {lic.message && <p className="text-xs text-red-300 text-center">{lic.message}</p>}
            <p className="text-[11px] text-slate-500 text-center">Tài khoản mới cần quản trị viên kích hoạt trước khi dùng.</p>
          </div>
        )}
        <Contact lic={lic} />
      </Screen>
    );
  }

  const blocks: Record<string, { icon: React.ReactNode; title: string; body: React.ReactNode }> = {
    pending: {
      icon: <Clock className="w-10 h-10 text-amber-300" />,
      title: 'Đang chờ kích hoạt',
      body: <>Tài khoản đã đăng ký thành công. Quản trị viên sẽ kích hoạt gói cho bạn; sau khi được kích hoạt, bấm <b>Kiểm tra lại</b>.</>,
    },
    expired: {
      icon: <Lock className="w-10 h-10 text-red-400" />,
      title: 'Bản quyền đã hết hạn',
      body: <>Bản quyền hết hạn ngày <b>{fmtDay(lic.info?.expires_at)}</b> và đã khoá từ ngày {fmtDay(lic.info?.lock_at)}. Dữ liệu của bạn vẫn nằm nguyên trên máy; gia hạn để dùng tiếp.</>,
    },
    locked: {
      icon: <ShieldAlert className="w-10 h-10 text-red-400" />,
      title: 'Tài khoản bản quyền bị khoá',
      body: <>Tài khoản này đã bị quản trị viên khoá. Vui lòng liên hệ để được hỗ trợ.</>,
    },
    device_limit: {
      icon: <Laptop className="w-10 h-10 text-amber-300" />,
      title: 'Vượt số máy tính của gói',
      body: (
        <>
          Gói của bạn cho dùng trên <b>{lic.info?.max_devices || 1}</b> máy và đã dùng hết. Máy đang dùng:
          <ul className="mt-2 space-y-1">{(lic.devices || []).map((d, i) => <li key={i} className="text-slate-300">• {d.device_name || 'Máy tính'} <span className="text-slate-500">(mở lần cuối {fmtDay(d.last_seen)})</span></li>)}</ul>
          <div className="mt-2">Liên hệ quản trị viên để gỡ máy cũ hoặc nâng cấp gói.</div>
        </>
      ),
    },
    device_revoked: {
      icon: <Laptop className="w-10 h-10 text-red-400" />,
      title: 'Máy này đã bị gỡ khỏi bản quyền',
      body: <>Quản trị viên đã gỡ máy này. Đăng xuất rồi đăng nhập lại, hoặc liên hệ hỗ trợ.</>,
    },
    offline_expired: {
      icon: <WifiOff className="w-10 h-10 text-amber-300" />,
      title: 'Cần kết nối mạng',
      body: <>{lic.message || 'Đã quá 3 ngày không kết nối được máy chủ bản quyền. Hãy kết nối Internet rồi bấm'} {!lic.message && <b>Kiểm tra lại</b>}{!lic.message && '.'}</>,
    },
    update_required: {
      icon: <Download className="w-10 h-10 text-emerald-300" />,
      title: 'Cần cập nhật phiên bản mới',
      body: (
        <>
          Bản đang dùng đã cũ, cần lên bản <b>{lic.info?.min_version || 'mới nhất'}</b> trở lên để tiếp tục. Bấm <b>Update</b> bên dưới, app tự tải và cài, dữ liệu giữ nguyên.
          <div className="-mx-3 mt-4"><UpdateButton autoCheck /></div>
        </>
      ),
    },
  };
  const b = blocks[s] || { icon: <ShieldAlert className="w-10 h-10 text-red-400" />, title: 'Bản quyền không hợp lệ', body: <>Vui lòng đăng nhập lại.</> };
  return (
    <Screen>
      <div className="flex flex-col items-center text-center gap-2 mb-4">
        {b.icon}
        <h1 className="text-lg font-bold text-white">{b.title}</h1>
      </div>
      <Who lic={lic} />
      <div className="text-xs text-slate-300 leading-relaxed mb-5">{b.body}</div>
      <div className="space-y-2.5">
        <Btn gold onClick={run(licenseActions.refresh)} disabled={busy}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} Kiểm tra lại</Btn>
        <Btn onClick={run(licenseActions.logout)} disabled={busy}><LogOut className="w-4 h-4" /> Đăng xuất / đổi tài khoản</Btn>
      </div>
      <Contact lic={lic} />
    </Screen>
  );
}

/** Thanh thông báo phía trên khi sắp hết hạn / đang trong 3 ngày báo lưu dữ liệu / mất mạng */
function LicenseBanner({ lic }: { lic: LicenseState }) {
  const info = lic.info;
  if (lic.status === 'expired_grace') {
    const left = Math.max(0, daysLeft(info?.lock_at));
    return (
      <div className="relative z-[60] bg-red-600/90 text-white text-xs px-4 py-2 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center">
        <ShieldAlert className="w-4 h-4" />
        <span>
          Bản quyền đã hết hạn ngày <b>{fmtDay(info?.expires_at)}</b>. Gửi tin, kết bạn và quét nhóm đã khoá.
          {' '}Bạn còn <b>{left} ngày</b> để lưu dữ liệu về máy (nút <b>Sao lưu nhanh</b> phía trên) — sau ngày <b>{fmtDay(info?.lock_at)}</b> app khoá hoàn toàn.
          {' '}Liên hệ gia hạn: {lic.supportEmail}
        </span>
      </div>
    );
  }
  const left = daysLeft(info?.expires_at);
  if (lic.status === 'active' && info?.expires_at && left <= 7) {
    return (
      <div className="relative z-[60] bg-amber-500/90 text-[#1a1405] text-xs font-semibold px-4 py-1.5 flex items-center justify-center gap-2 text-center">
        <Clock className="w-4 h-4" />
        Bản quyền còn {left} ngày (hết hạn {fmtDay(info.expires_at)}). Liên hệ {lic.supportEmail} để gia hạn.
      </div>
    );
  }
  if (lic.offline) {
    return (
      <div className="relative z-[60] bg-slate-700/90 text-slate-100 text-xs px-4 py-1.5 flex items-center justify-center gap-2">
        <WifiOff className="w-4 h-4" /> Không kết nối được máy chủ bản quyền — app vẫn dùng bình thường, sẽ tự kiểm tra lại.
      </div>
    );
  }
  return null;
}

/** Chip nhỏ trên thanh trên cùng: gói + hạn dùng */
export function LicenseChip() {
  const lic = useLicense();
  if (!licenseSupported() || !lic?.usable) return null;
  const info = lic.info;
  const label = info?.admin ? 'Quản trị viên' : `${info?.plan_name || ''}${info?.expires_at ? ` · đến ${fmtDay(info.expires_at)}` : ''}`;
  return (
    <span
      className={`hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${lic.status === 'active' ? 'border-emerald-500/30 text-emerald-300 bg-emerald-500/10' : 'border-red-500/40 text-red-300 bg-red-500/10'}`}
      title={`${info?.email || ''} · ${info?.max_zalo || ''} tài khoản Zalo · ${info?.max_devices || ''} máy`}
    >
      <ShieldCheck className="w-3.5 h-3.5" /> {label}
    </span>
  );
}

/** Thẻ bản quyền trong màn Cài đặt */
export function LicenseCard() {
  const lic = useLicense();
  const { busy, run } = useBusy();
  if (!licenseSupported() || !lic) return null;
  const info = lic.info;
  const rows: [string, React.ReactNode][] = [
    ['Tài khoản', info?.email || '—'],
    ['Gói', info?.admin ? 'Quản trị viên (không giới hạn)' : info?.plan_name || '—'],
    ['Hạn dùng', info?.admin || !info?.expires_at ? 'Không giới hạn' : `${fmtDay(info.expires_at)} (${daysLeft(info.expires_at) > 0 ? `còn ${daysLeft(info.expires_at)} ngày` : 'đã hết hạn'})`],
    ['Giới hạn', info?.admin ? 'Không giới hạn' : `${info?.max_zalo || 0} tài khoản Zalo · ${info?.max_devices || 0} máy tính`],
    ['Máy này', lic.deviceName || '—'],
  ];
  return (
    <div className="glass-card rounded-2xl p-5 border border-white/10 space-y-3">
      <h3 className="text-sm font-bold text-white flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-[#D4AF37]" /> Bản quyền</h3>
      <dl className="grid grid-cols-[110px_1fr] gap-y-1.5 text-xs">
        {rows.map(([k, v]) => (<React.Fragment key={k}><dt className="text-slate-400">{k}</dt><dd className="text-slate-100">{v}</dd></React.Fragment>))}
      </dl>
      <div className="flex flex-wrap gap-2 pt-1">
        <button type="button" onClick={run(licenseActions.refresh)} disabled={busy} className="px-3 py-1.5 rounded-lg bg-slate-800 border border-white/10 text-xs font-semibold text-slate-200 hover:text-white cursor-pointer disabled:opacity-50 flex items-center gap-1.5">
          <RefreshCw className="w-3.5 h-3.5" /> Kiểm tra lại
        </button>
        <button
          type="button"
          onClick={() => { if (confirm('Đăng xuất bản quyền trên máy này? Bạn sẽ phải đăng nhập Google lại để dùng app.')) run(licenseActions.logout)(); }}
          disabled={busy}
          className="px-3 py-1.5 rounded-lg bg-slate-800 border border-red-500/30 text-xs font-semibold text-red-300 cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
        >
          <LogOut className="w-3.5 h-3.5" /> Đăng xuất
        </button>
      </div>
      <p className="text-[11px] text-slate-500">Hỗ trợ / gia hạn: {lic.supportEmail}</p>
    </div>
  );
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
