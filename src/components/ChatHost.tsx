import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { ZaloDirectChatModal } from './modules/ZaloDirectChatModal';
import { useApp } from '../context/AppContext';
import { subscribeChats, getChats, hideChat, destroyChat, evictIdleChats, updateChatAccount } from '../utils/chatHost';

// Đặt ở cấp App: khung chat sống qua mọi lần chuyển màn hình.
// Khung đang ẩn được đẩy ra ngoài màn hình (vẫn đủ kích thước) để Zalo Web tiếp tục chạy và đếm tin chưa đọc đúng.
export const ChatHost: React.FC = () => {
  const chats = useSyncExternalStore(subscribeChats, getChats);
  const { accounts } = useApp();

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
    return () => clearInterval(t);
  }, []);

  return (
    <>
      {chats.map(c => (
        <div
          key={c.account.id}
          aria-hidden={!c.visible}
          style={c.visible ? undefined : {
            position: 'fixed', top: 0, left: 0, width: 1280, height: 860,
            transform: 'translateX(-30000px)', pointerEvents: 'none', overflow: 'hidden',
          }}
        >
          <ZaloDirectChatModal
            account={c.account}
            onClose={() => hideChat(c.account.id)}
            onDestroy={() => destroyChat(c.account.id)}
          />
        </div>
      ))}
    </>
  );
};
