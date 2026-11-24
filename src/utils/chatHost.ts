// Quản lý các khung chat Zalo Web đang "sống".
// Bấm đóng chỉ ẨN khung chat, trang Zalo Web vẫn chạy ngầm -> mở lại hiện ngay, không phải tải lại & cập nhật tin.
// Khung chat ẩn quá lâu (theo Cài đặt) thì mới huỷ hẳn để trả RAM và bật lại bộ nhận tin nền.
import { ZaloAccount } from '../types';

export interface LiveChat {
  account: ZaloAccount;
  visible: boolean;
  hiddenAt: number; // 0 khi đang hiện
}

export const CHAT_KEEPALIVE_KEY = 'milkyway_zalo_v2_chat_keepalive_min';
export const CHAT_KEEPALIVE_DEFAULT = 30;

// 0 = không giữ (đóng là huỷ ngay), -1 = luôn giữ tới khi tắt app
export function getChatKeepAliveMinutes(): number {
  try {
    const raw = localStorage.getItem(CHAT_KEEPALIVE_KEY);
    if (raw === null) return CHAT_KEEPALIVE_DEFAULT;
    const n = Number(raw);
    return Number.isFinite(n) ? n : CHAT_KEEPALIVE_DEFAULT;
  } catch { return CHAT_KEEPALIVE_DEFAULT; }
}
export function setChatKeepAliveMinutes(min: number) {
  try { localStorage.setItem(CHAT_KEEPALIVE_KEY, String(min)); } catch {}
  emit();
}

let chats: LiveChat[] = [];
const listeners = new Set<() => void>();
function emit() { listeners.forEach(l => { try { l(); } catch {} }); }
function set(next: LiveChat[]) { chats = next; emit(); }

export function subscribeChats(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
export function getChats() { return chats; }

export function openChat(account: ZaloAccount) {
  // GIỮ NGUYÊN thứ tự: di chuyển thẻ <webview> trong trang sẽ làm Zalo Web tải lại từ đầu
  const exists = chats.some(c => c.account.id === account.id);
  const next = chats.map(c => c.account.id === account.id
    ? { ...c, account, visible: true, hiddenAt: 0 }
    : (c.visible ? { ...c, visible: false, hiddenAt: Date.now() } : c));
  set(exists ? next : [...next, { account, visible: true, hiddenAt: 0 }]);
}

export function hideChat(accountId: string) {
  if (getChatKeepAliveMinutes() === 0) { destroyChat(accountId); return; }
  set(chats.map(c => (c.account.id === accountId && c.visible ? { ...c, visible: false, hiddenAt: Date.now() } : c)));
}

export function destroyChat(accountId: string) {
  set(chats.filter(c => c.account.id !== accountId));
}

export function updateChatAccount(account: ZaloAccount) {
  if (!chats.some(c => c.account.id === account.id)) return;
  set(chats.map(c => (c.account.id === account.id ? { ...c, account } : c)));
}

// Huỷ các khung chat đã ẩn quá thời gian cho phép
export function evictIdleChats(now = Date.now()) {
  const min = getChatKeepAliveMinutes();
  if (min < 0) return;
  const limit = min * 60000;
  const keep = chats.filter(c => c.visible || now - c.hiddenAt < limit);
  if (keep.length !== chats.length) set(keep);
}
