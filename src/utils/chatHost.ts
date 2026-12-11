// Quản lý các khung chat Zalo Web đang "sống".
// Bấm đóng chỉ ẨN khung chat, trang Zalo Web vẫn chạy ngầm -> mở lại hiện ngay, không phải tải lại & cập nhật tin.
// Khung chat ẩn quá lâu (theo Cài đặt) thì mới huỷ hẳn để trả RAM và bật lại bộ nhận tin nền.
import { ZaloAccount } from '../types';

export type ChatSize = 'compact' | 'standard';
export interface LiveChat {
  account: ZaloAccount;
  visible: boolean;
  hiddenAt: number; // 0 khi đang hiện
  minimized: boolean; // thu thành bong bóng (vẫn chạy, vẫn tính là đang mở)
  openedAt: number;   // lần mở/bấm gần nhất: khung mới nhất nằm sát góc phải
  size: ChatSize;     // compact = khung nhỏ xếp góc phải; standard = khung lớn giữa màn hình
}

const SIZE_KEY = 'milkyway_zalo_v2_chat_size';
function lastSize(): ChatSize {
  try { return localStorage.getItem(SIZE_KEY) === 'standard' ? 'standard' : 'compact'; } catch { return 'compact'; }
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
  // GIỮ NGUYÊN thứ tự mảng: di chuyển thẻ <webview> trong trang sẽ làm Zalo Web tải lại từ đầu.
  // Vị trí trên màn hình tính bằng CSS (chatLayout), không đổi thứ tự.
  // Nhiều khung cùng mở -> xếp cạnh nhau: khung lớn đang mở của tài khoản khác thu về khung nhỏ để không đè nhau.
  const now = nextStamp();
  const othersOpen = chats.some(c => c.visible && c.account.id !== account.id);
  const exists = chats.some(c => c.account.id === account.id);
  const next = chats.map(c => c.account.id === account.id
    ? { ...c, account, visible: true, hiddenAt: 0, minimized: false, openedAt: now, size: othersOpen ? 'compact' as ChatSize : c.size }
    : (c.visible && c.size === 'standard' ? { ...c, size: 'compact' as ChatSize } : c));
  set(exists ? next : [...next, { account, visible: true, hiddenAt: 0, minimized: false, openedAt: now, size: othersOpen ? 'compact' : lastSize() }]);
}

// Mốc thời gian luôn tăng (2 lần mở trong cùng 1 ms vẫn phân biệt được thứ tự)
let lastStamp = 0;
function nextStamp() { lastStamp = Math.max(Date.now(), lastStamp + 1); return lastStamp; }

/** Thu khung chat thành bong bóng ảnh đại diện (Zalo Web vẫn chạy) */
export function minimizeChat(accountId: string) {
  set(chats.map(c => (c.account.id === accountId ? { ...c, minimized: true } : c)));
}

/** Đổi khung nhỏ / khung lớn; chỉ 1 khung lớn tại 1 lúc */
export function setChatSize(accountId: string, size: ChatSize) {
  try { localStorage.setItem(SIZE_KEY, size); } catch {}
  const now = nextStamp();
  set(chats.map(c => c.account.id === accountId
    ? { ...c, size, openedAt: now, minimized: false }
    : (size === 'standard' && c.visible && c.size === 'standard' ? { ...c, size: 'compact' as ChatSize } : c)));
}

// ---------------------------------------------------------------- xếp khung chat cạnh nhau
export const CHAT_W = 440;
export const CHAT_GAP = 12;
export const BUBBLE_COL = 64;       // cột bong bóng ở mép phải
const RESERVED_LEFT = 300;          // chừa thanh menu bên trái

export interface ChatLayout {
  right: Map<string, number>;       // accountId -> khoảng cách mép phải (px) của khung nhỏ đang hiện
  bubbles: LiveChat[];              // khung thu nhỏ / không đủ chỗ -> bong bóng (mới nhất ở dưới cùng)
  dockWidth: number;                // bề rộng góc phải đang bị khung chat + bong bóng chiếm
}

export function chatLayout(list: LiveChat[], winW: number): ChatLayout {
  const open = list.filter(c => c.visible);
  const docked = open.filter(c => !c.minimized && c.size === 'compact').sort((a, b) => b.openedAt - a.openedAt);
  const slot = CHAT_W + CHAT_GAP;
  const avail = Math.max(slot, winW - RESERVED_LEFT);
  let cap = Math.max(1, Math.floor(avail / slot));
  const anyMin = open.some(c => c.minimized);
  if (anyMin || docked.length > cap) cap = Math.max(1, Math.floor((avail - BUBBLE_COL) / slot));
  const shown = docked.slice(0, cap);
  const overflow = docked.slice(cap);
  const bubbles = [...open.filter(c => c.minimized), ...overflow].sort((a, b) => b.openedAt - a.openedAt);
  const col = bubbles.length ? BUBBLE_COL : 0;
  const right = new Map<string, number>();
  shown.forEach((c, i) => right.set(c.account.id, CHAT_GAP + col + i * slot));
  return { right, bubbles, dockWidth: shown.length ? CHAT_GAP + col + shown.length * slot : col };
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

// Khung chat Zalo Web mở mà không dùng quá 3 phút -> tự đóng hẳn để app bật lại bộ nhận tin,
// rà tin khách nhắn lúc khung mở và cho AI trả lời bù (Zalo chỉ cho 1 kết nối web mỗi tài khoản).
export const CHAT_IDLE_CLOSE_MS = 3 * 60000;
export const chatUid = (a: ZaloAccount) => a.zaloId || a.id.replace(/^zacc-/, '') || String(a.phone || '').replace(/\D/g, '');
export async function closeIdleChats(now = Date.now()) {
  const api = (window as any).electronAPI;
  if (!api?.zaloWebActivity || !chats.length) return [] as LiveChat[];
  let act: Record<string, number> = {};
  try { act = (await api.zaloWebActivity()) || {}; } catch { return []; }
  const idle = chats.filter(c => now - Math.max(c.openedAt, act[chatUid(c.account)] || 0) >= CHAT_IDLE_CLOSE_MS);
  if (idle.length) set(chats.filter(c => !idle.includes(c)));
  return idle;
}

// Huỷ các khung chat đã ẩn quá thời gian cho phép
export function evictIdleChats(now = Date.now()) {
  const min = getChatKeepAliveMinutes();
  if (min < 0) return;
  const limit = min * 60000;
  const keep = chats.filter(c => c.visible || now - c.hiddenAt < limit);
  if (keep.length !== chats.length) set(keep);
}
