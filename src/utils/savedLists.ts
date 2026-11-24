// Danh sách số/UID đã tải lên, lưu theo TÊN để lần sau mở lại đúng danh sách, biết đã chạy chưa, chạy lúc nào.
// Lưu trên máy (localStorage), mỗi màn (nhắn tin / kết bạn) một kho riêng, giữ tối đa 40 danh sách gần nhất.
export interface SavedList {
  name: string;
  text: string;
  count: number;       // số dòng hợp lệ lúc lưu
  createdAt: number;
  updatedAt: number;
  runs: number;        // số lần đã chạy chiến dịch với danh sách này
  lastRunAt?: number;
}

const KEY = (scope: string) => `milkyway_zalo_v2_saved_lists_${scope}`;
const CUR = (scope: string) => `milkyway_zalo_v2_cur_list_${scope}`;
const MAX_LISTS = 40;
const norm = (s: string) => s.trim().toLowerCase();

export function loadLists(scope: string): SavedList[] {
  try {
    const arr = JSON.parse(localStorage.getItem(KEY(scope)) || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}

function writeLists(scope: string, lists: SavedList[]): boolean {
  const sorted = [...lists].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_LISTS);
  try { localStorage.setItem(KEY(scope), JSON.stringify(sorted)); return true; } catch { return false; }
}

export function findList(scope: string, name: string): SavedList | undefined {
  return loadLists(scope).find(l => norm(l.name) === norm(name));
}

/** Lưu (hoặc ghi đè danh sách cùng tên). Trả false nếu bộ nhớ đầy. */
export function saveList(scope: string, name: string, text: string, count: number): boolean {
  if (!name.trim()) return false;
  const lists = loadLists(scope);
  const now = Date.now();
  const old = lists.find(l => norm(l.name) === norm(name));
  const next: SavedList = old
    ? { ...old, name: name.trim(), text, count, updatedAt: now }
    : { name: name.trim(), text, count, createdAt: now, updatedAt: now, runs: 0 };
  return writeLists(scope, [next, ...lists.filter(l => l !== old)]);
}

export function deleteList(scope: string, name: string) {
  writeLists(scope, loadLists(scope).filter(l => norm(l.name) !== norm(name)));
}

/** Ghi nhận 1 lần chạy chiến dịch bằng danh sách này */
export function markListRun(scope: string, name: string) {
  const lists = loadLists(scope);
  const l = lists.find(x => norm(x.name) === norm(name));
  if (!l) return;
  l.runs = (l.runs || 0) + 1;
  l.lastRunAt = Date.now();
  writeLists(scope, lists);
}

export function loadCurrentName(scope: string): string {
  try { return localStorage.getItem(CUR(scope)) || ''; } catch { return ''; }
}
export function saveCurrentName(scope: string, name: string) {
  try { localStorage.setItem(CUR(scope), name); } catch {}
}

/** Tên gợi ý từ tên file: "Khach_Q7_T11.txt" -> "Khach Q7 T11" */
export function nameFromFile(fileName: string) {
  return fileName.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim().slice(0, 80);
}

export function fmtListTime(ts?: number) {
  if (!ts) return '';
  const d = new Date(ts);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
