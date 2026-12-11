import React, { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, RefreshCw, AlertTriangle, CheckCircle, Clock } from 'lucide-react';

// Giữ phiên Zalo: trạng thái phiên từng tài khoản + cài đặt ghé thăm hằng ngày (electron/keepalive.cjs)
export type SessionHealth = { status: 'ok' | 'dead' | 'unknown'; reason: string; lastOkAt: number; lastCheckAt: number; lastVisitAt: number; deadAt: number; planAt: number };
type KaSettings = { enabled: boolean; fromHour: number; toHour: number };

const api = () => (window as any).electronAPI;
const fmt = (t: number) => {
  if (!t) return '';
  const d = new Date(t), now = new Date();
  const hm = d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return `${hm} hôm nay`;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `${hm} hôm qua`;
  return `${hm} ${d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' })}`;
};

export function useSessionHealth() {
  const [health, setHealth] = useState<Record<string, SessionHealth>>({});
  const [settings, setSettings] = useState<KaSettings | null>(null);
  const [checking, setChecking] = useState('');
  const load = useCallback(async () => {
    try {
      const r = await api()?.keepAliveGet?.();
      if (r?.success) { setHealth(r.health || {}); setSettings(r.settings); }
    } catch {}
  }, []);
  useEffect(() => {
    load();
    const off = api()?.onSessionHealth?.((d: any) => { if (d?.uid) setHealth(h => ({ ...h, [String(d.uid)]: d })); });
    const t = setInterval(load, 60000);
    return () => { clearInterval(t); try { off?.(); } catch {} };
  }, [load]);
  const save = async (patch: Partial<KaSettings>) => {
    const r = await api()?.keepAliveSave?.(patch);
    if (r?.success) setSettings(r.settings);
    load();
  };
  const checkNow = async (uid: string) => {
    setChecking(uid);
    try {
      const r = await api()?.keepAliveRunNow?.(uid);
      if (r && !r.ok && r.error) alert(r.error);
    } finally { setChecking(''); load(); }
  };
  return { health, settings, save, checkNow, checking };
}

export function KeepAlivePanel({ settings, save, health }: { settings: KaSettings | null; save: (p: Partial<KaSettings>) => void; health: Record<string, SessionHealth> }) {
  const [from, setFrom] = useState(8), [to, setTo] = useState(21);
  useEffect(() => { if (settings) { setFrom(settings.fromHour); setTo(settings.toHour); } }, [settings?.fromHour, settings?.toHour]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!settings) return null;
  const dead = Object.values(health).filter(h => h.status === 'dead').length;
  const hours = Array.from({ length: 25 }, (_, i) => i);
  const sel = 'bg-slate-950 border border-white/15 rounded-lg px-2 py-1 text-xs text-white';
  return (
    <div className="rounded-2xl border border-white/10 bg-slate-900/50 p-4 flex flex-col lg:flex-row lg:items-center gap-3">
      <div className="flex items-start gap-3 flex-1 min-w-0">
        <ShieldCheck className="w-5 h-5 text-[#D4AF37] flex-shrink-0 mt-0.5" />
        <div className="min-w-0">
          <div className="text-sm font-bold text-white">Giữ phiên đăng nhập Zalo</div>
          <div className="text-[11px] text-slate-400 leading-relaxed">
            Mỗi ngày 1 lần, vào giờ ngẫu nhiên trong khung giờ dưới đây, app mở ngầm Zalo Web của từng tài khoản đang bật khoảng 1 phút rồi lưu phiên mới, để Zalo không huỷ phiên vì lâu không dùng. Không gửi gì cho ai.
            Tài khoản bị Zalo đăng xuất sẽ hiện đỏ "Cần đăng nhập lại" và có thông báo Windows.
          </div>
          {dead > 0 && <div className="mt-1 text-[11px] font-semibold text-rose-300">{dead} tài khoản cần quét mã QR đăng nhập lại.</div>}
        </div>
      </div>
      <div className="flex items-center gap-2 flex-wrap text-xs text-slate-300">
        <label className="flex items-center gap-1.5 cursor-pointer">
          <input type="checkbox" checked={settings.enabled} onChange={e => save({ enabled: e.target.checked })} />
          <span>Bật</span>
        </label>
        <span>từ</span>
        <select className={sel} value={from} onChange={e => setFrom(Number(e.target.value))}>{hours.slice(0, 24).map(h => <option key={h} value={h}>{h}h</option>)}</select>
        <span>đến</span>
        <select className={sel} value={to} onChange={e => setTo(Number(e.target.value))}>{hours.slice(1).map(h => <option key={h} value={h}>{h}h</option>)}</select>
        {(from !== settings.fromHour || to !== settings.toHour) && (
          <button onClick={() => { if (to <= from) { alert('Giờ kết thúc phải sau giờ bắt đầu'); return; } save({ fromHour: from, toHour: to }); }}
            className="px-3 py-1 rounded-lg bg-[#D4AF37] text-slate-950 font-bold cursor-pointer">Lưu</button>
        )}
      </div>
    </div>
  );
}

export function SessionHealthRow({ h, uid, checking, onCheck }: { h?: SessionHealth; uid: string; checking: string; onCheck: (uid: string) => void }) {
  const busy = checking === uid;
  const status = h?.status || 'unknown';
  return (
    <div className="py-1 border-b border-white/5 text-[11px]">
      <div className="flex items-center justify-between gap-2">
        <span className="text-slate-400">Phiên Zalo:</span>
        <span className="flex items-center gap-2">
          {status === 'dead' ? (
            <span className="font-semibold text-rose-400 flex items-center gap-1"><AlertTriangle className="w-3 h-3" />Cần đăng nhập lại</span>
          ) : status === 'ok' ? (
            <span className="font-semibold text-emerald-400 flex items-center gap-1"><CheckCircle className="w-3 h-3" />Còn sống lúc {fmt(h!.lastOkAt)}</span>
          ) : (
            <span className="text-slate-400 flex items-center gap-1"><Clock className="w-3 h-3" />Chưa kiểm tra</span>
          )}
          <button onClick={() => onCheck(uid)} disabled={!!checking} title="Mở ngầm Zalo Web khoảng 1 phút để kiểm tra và làm mới phiên"
            className="px-2 py-0.5 rounded-md border border-white/15 text-slate-300 hover:text-white hover:border-[#D4AF37]/50 cursor-pointer disabled:opacity-40 flex items-center gap-1">
            <RefreshCw className={`w-3 h-3 ${busy ? 'animate-spin' : ''}`} />{busy ? 'Đang kiểm tra ~1 phút' : 'Kiểm tra'}
          </button>
        </span>
      </div>
      {status === 'dead' && (
        <div className="mt-1 text-rose-300/90 leading-snug">
          {h?.reason}{h?.deadAt ? ` (từ ${fmt(h.deadAt)})` : ''}. Mở khung nhắn tin của tài khoản này và quét mã QR bằng điện thoại để đăng nhập lại; Chuyển tin nhóm và Trợ lý AI của tài khoản này đang tạm dừng.
        </div>
      )}
      {status !== 'dead' && h?.planAt ? <div className="mt-0.5 text-slate-500">Ghé thăm hôm nay lúc {fmt(h.planAt).replace(' hôm nay', '')}</div> : null}
    </div>
  );
}
