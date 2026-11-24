// Kiểm thử gộp/chuẩn hoá CRM (không thuộc bản build). Chạy: npx tsx sim/crm-test.ts
import { normalizeContacts, mergeFriendsInto, contactUid } from '../src/context/AppContext';

const base = { tags: ['Bạn bè Zalo'], friendStatus: 'friend' as const, isOptOut: false, createdAt: '2026-11-10' };
// Dữ liệu cũ đúng dạng trong máy: bản tự đồng bộ lúc mở app (phone trống) + bản bấm nút Đồng bộ (phone = UID, UID trong ghi chú)
const legacy: any[] = [
  { ...base, id: 'c-zalo-111111111111111111', name: 'Mr Tiến', phone: '', normalizedPhone: '', source: 'group' },
  { ...base, id: 'c-zalo-222222222222222222', name: 'Hà Anh', phone: '', normalizedPhone: '', source: 'group', isOptOut: true },
  { ...base, id: 'c-1731-ab', name: 'Hà Anh', phone: '222222222222222222', normalizedPhone: '222222222222222222', source: 'group', notes: 'Đồng bộ trực tiếp từ Zalo. UID: 222222222222222222' },
  { ...base, id: 'c-zalo-333333333333333333', name: 'A Luân', phone: '0962130277', normalizedPhone: '0962130277', source: 'group' },
  { id: 'c-9', name: 'Khách TXT', phone: '0912345678', normalizedPhone: '0912345678', tags: ['Data'], source: 'txt_import', friendStatus: 'not_friend', isOptOut: false, createdAt: '2026-11-01' },
];
const norm = normalizeContacts(legacy);
console.log('1) Chuẩn hoá:', legacy.length, '->', norm.length, 'khách');
for (const c of norm) console.log('   ', c.name.padEnd(10), '| UID', (contactUid(c) || '-').slice(-4), '| SĐT', c.phone || '—', '| nguồn', c.source, '| blacklist', c.isOptOut);

const own = new Set(['999999999999999999']);
const friends = [
  { id: '111111111111111111', name: 'Mr Tiến' },          // đã có
  { id: '222222222222222222', name: 'Hà Anh' },           // đã có
  { id: '444444444444444444', name: 'Khách mới', phone: '0987000111' },
  { id: '999999999999999999', name: 'Tài khoản của mình' }, // bỏ qua
  { id: '555555555555555555', name: 'Zalo' },             // bỏ qua
  { id: '0912345678', name: 'x' },                         // uid giả = SĐT? bỏ qua kiểm tra này
];
const r1 = mergeFriendsInto(norm, 'zacc-A', friends.slice(0, 5), own);
console.log('2) Đồng bộ lần 1: thêm', r1.added, 'cập nhật', r1.updated, 'bỏ qua', r1.skipped, '-> tổng', r1.list.length);
const r2 = mergeFriendsInto(r1.list, 'zacc-B', friends.slice(0, 5), own);
console.log('3) Bấm đồng bộ lần 2 (tài khoản khác cùng bạn bè): thêm', r2.added, '-> tổng', r2.list.length, '(phải giữ nguyên)');
const txt = r2.list.find(c => c.name === 'Khách TXT');
const r3 = mergeFriendsInto(r2.list, 'zacc-A', [{ id: '666666666666666666', name: 'Khách TXT', phone: '0912345678' }], own);
console.log('4) Bạn bè trùng SĐT với khách TXT có sẵn: thêm', r3.added, 'cập nhật', r3.updated, '| khách TXT giờ có UID', contactUid(r3.list.find(c => c.id === txt?.id)!).slice(-4), 'trạng thái', r3.list.find(c => c.id === txt?.id)?.friendStatus);
