// Dùng chung cho quét tay (màn Quét & nhắn tin nhóm) và tự quét các nhóm đang theo dõi.
import { GroupMember, ZaloGroup } from '../types';

const DEFAULT_AVATAR = 'https://res-zalo.zadn.vn/zds/v1.0.158/zds_cic_my_documents_container_56.png';

export function mapScanMembers(res: any): GroupMember[] {
  return (res?.members || []).map((m: any, idx: number) => ({
    id: m.id || `mem-${idx}`,
    name: m.name,
    zaloId: m.id,
    avatar: m.avatar || DEFAULT_AVATAR,
    role: m.role === 'Trưởng nhóm' ? 'admin' : m.role === 'Phó nhóm' ? 'deputy' : 'member',
    phone: m.phone || '',
    phoneMasked: m.phone ? String(m.phone).replace(/(\d{4})\d{3}(\d{3})/, '$1***$2') : undefined,
    isFriend: m.friendStatus === 'Đã kết bạn',
    isOptOut: false,
    isDiscoveredFromHidden: !!res.isHidden,
    discoveryMethod: m.discoveryMethod,
    lastActiveSnippet: m.lastActiveSnippet,
    lastActiveAt: m.lastActiveAt || undefined,
    scannedByAccountId: res.accountId || undefined,
  }));
}

// Gộp kết quả quét mới vào danh sách cũ: KHÔNG làm mất người đã tìm được ở lần trước
// (lịch sử tin trên máy có thể bị Zalo dọn bớt, người ít hoạt động có thể không xuất hiện lại).
export function mergeMembers(old: GroupMember[], fresh: GroupMember[], now = Date.now()) {
  const byUid = new Map<string, GroupMember>();
  for (const m of old || []) byUid.set(String(m.zaloId || m.id), m);
  let added = 0;
  for (const f of fresh) {
    const key = String(f.zaloId || f.id);
    const prev = byUid.get(key);
    if (!prev) added++;
    byUid.set(key, {
      ...prev,
      ...f,
      // tên thật ưu tiên hơn tên tạm "Thành viên 1234"
      name: /^Thành viên \w{4}$/.test(f.name || '') && prev?.name && !/^Thành viên \w{4}$/.test(prev.name) ? prev.name : f.name,
      firstSeenAt: prev?.firstSeenAt || now,
      lastFoundAt: now,
      lastActiveAt: Math.max(Number(prev?.lastActiveAt || 0), Number(f.lastActiveAt || 0)) || undefined,
    });
  }
  return { members: Array.from(byUid.values()), added };
}

// Ghi lại 1 lần quét (giữ 60 lần gần nhất) để tính "người mới tuần này"
export function appendScanHistory(group: ZaloGroup | undefined, total: number, added: number, auto: boolean, now = Date.now()) {
  return [...(group?.scanHistory || []), { at: now, total, added, auto }].slice(-60);
}

export function addedInDays(group: ZaloGroup | undefined, days = 7, now = Date.now()) {
  return (group?.scanHistory || []).filter(h => now - h.at <= days * 86400000).reduce((s, h) => s + (h.added || 0), 0);
}
