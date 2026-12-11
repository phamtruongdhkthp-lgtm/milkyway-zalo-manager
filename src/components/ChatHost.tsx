import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { X } from 'lucide-react';
import { ZaloDirectChatModal } from './modules/ZaloDirectChatModal';
import { useApp } from '../context/AppContext';
import {
  subscribeChats, getChats, hideChat, destroyChat, evictIdleChats, updateChatAccount,
  openChat, minimizeChat, setChatSize, chatLayout, CHAT_GAP, closeIdleChats,
} from '../utils/chatHost';

/** Chiều ngang cửa sổ app (cập nhật khi kéo giãn) */
export function useWindowWidth() {
  const [w, setW] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1920));
  useEffect(() => {
    const on = () => setW(window.innerWidth);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return w;
}

// Khung đang ẩn / thu thành bong bóng được đẩy ra ngoài màn hình (vẫn đủ kích thước) để Zalo Web tiếp tục chạy và đếm tin chưa đọc đúng.
const OFFSCREEN: React.CSSProperties = {
  position: 'fixed', top: 0, left: 0, width: 1280, height: 860,
  transform: 'translateX(-30000px)', pointerEvents: 'none', overflow: 'hidden',
};

// Đặt ở cấp App: khung chat sống qua mọi lần chuyển màn hình.
// Nhiều tài khoản mở cùng lúc -> xếp cạnh nhau từ góc phải sang trái (khung mới nhất sát góc phải);
// không đủ chỗ thì khung cũ nhất thu thành bong bóng ảnh đại diện ở mép phải.
export const ChatHost: React.FC = () => {
  const chats = useSyncExternalStore(subscribeChats, getChats);
  const { accounts } = useApp();
  const winW = useWindowWidth();
  const layout = chatLayout(chats, winW);
  const bubbleIds = new Set(layout.bubbles.map(c => c.account.id));

  // Giữ thông tin tài khoản (tên/avatar) mới nhất; tài khoản bị xoá thì huỷ khung chat
  const seenIds = useRef<Set<string>>(new Set());
  useEffect(() => {
    accounts.forEach(a => seenIds.current.add(a.id));
    for (const c of getChats()) {
      const acc = accounts.find(a => a.id === c.account.id);
      if (!acc) { if (seenIds.current.has(c.account.id)) destroyChat(c.account.id); }
      else if (acc !== c.account) updateChatAccount(acc);
    }
  }, [accounts, chats.length]);

  useEffect(() => {
    const t = setInterval(() => evictIdleChats(), 30000);
    // Không thao tác trong khung chat 3 phút -> đóng hẳn, AI nhận tin + trả lời bù
    const t2 = setInterval(() => { closeIdleChats().then(list => list.forEach(c => console.log(`[Khung chat] Tự đóng ${c.account.name} sau 3 phút không dùng để AI nhận tin và trả lời bù`))).catch(() => {}); }, 20000);
    return () => { clearInterval(t); clearInterval(t2); };
  }, []);

  // Khung lớn: khung mở/bấm gần nhất nằm trên cùng
  const rank = [...chats].sort((a, b) => a.openedAt - b.openedAt).map(c => c.account.id);

  return (
    <>
      {chats.map(c => {
        const onScreen = c.visible && !bubbleIds.has(c.account.id);
        return (
          <div
            key={c.account.id}
            aria-hidden={!onScreen}
            style={onScreen ? { position: 'relative', zIndex: 50 + rank.indexOf(c.account.id) } : OFFSCREEN}
          >
            <ZaloDirectChatModal
              account={c.account}
              onClose={() => hideChat(c.account.id)}
              onDestroy={() => destroyChat(c.account.id)}
              onMinimize={() => minimizeChat(c.account.id)}
              size={c.size}
              onSizeChange={s => setChatSize(c.account.id, s)}
              dockRight={layout.right.get(c.account.id)}
            />
          </div>
        );
      })}

      {layout.bubbles.length > 0 && (
        <div className="fixed z-[60] flex flex-col-reverse gap-2 items-center" style={{ right: CHAT_GAP, bottom: CHAT_GAP }}>
          {layout.bubbles.map(c => {
            const acc = accounts.find(a => a.id === c.account.id) || c.account;
            const unread = acc.unreadCount || 0;
            return (
              <div key={c.account.id} className="relative group">
                <button
                  type="button"
                  onClick={() => openChat(acc)}
                  title={`${acc.name}${unread ? ` · ${unread} tin mới` : ''} — bấm để mở khung chat`}
                  className="w-12 h-12 rounded-full border-2 border-[#0068ff]/70 bg-slate-900 shadow-[0_6px_20px_rgba(0,0,0,0.6)] overflow-hidden cursor-pointer hover:scale-105 transition-transform"
                >
                  {acc.avatar
                    ? <img src={acc.avatar} alt="" className="w-full h-full object-cover" />
                    : <span className="text-sm font-bold text-white">{(acc.name || '?').slice(0, 1)}</span>}
                </button>
                {unread > 0 && (
                  <span className="absolute -top-1 -left-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center border border-slate-900">
                    {unread > 99 ? '99+' : unread}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => hideChat(c.account.id)}
                  title="Ẩn bong bóng (Zalo Web vẫn chạy ngầm)"
                  className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-slate-800 border border-white/20 text-slate-300 hover:text-rose-300 items-center justify-center hidden group-hover:flex cursor-pointer"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
};
