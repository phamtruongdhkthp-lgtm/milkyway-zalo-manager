// Thẻ phân loại Zalo (Khách hàng, Gia đình, Công việc...): đọc danh sách thẻ, gắn khách vào thẻ
// - Chỉ dùng thẻ ĐÃ CÓ trên Zalo của tài khoản (Zalo có sẵn thẻ "Khách hàng"), không tự tạo thẻ mới
// - Không ghi đè thẻ anh/chị tự gắn tay (vd "Gia đình"); chỉ chuyển giữa các thẻ của tool (Khách hàng -> Đã cọc)
// - Mỗi tài khoản xử lý lần lượt (Zalo dùng số phiên bản, ghi chồng nhau sẽ lỗi)

const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/\s+/g, ' ').trim();
const queues = new Map();
function enqueue(uid, fn) {
  const prev = queues.get(uid) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  queues.set(uid, next.catch(() => {}));
  return next;
}

// Zalo ghi hội thoại 1-1 trong thẻ dạng "u<uid>" (nhóm "g<id>"); đọc thì nhận cả dạng không tiền tố
const idForms = id => [String(id), 'u' + id, 'g' + id];
function convFormat(labels) {
  for (const l of labels) for (const c of l.conversations || []) {
    if (/^u\d/.test(c)) return 'u';
    if (/^\d/.test(c)) return '';
  }
  return 'u';
}
const has = (l, id) => (l.conversations || []).some(c => idForms(id).includes(String(c)));

async function list(api) {
  const r = await api.getLabels();
  return (r.labelData || []).map(l => ({ id: l.id, text: String(l.text || ''), emoji: l.emoji || '', color: l.color || '', count: (l.conversations || []).length }));
}

/**
 * Gắn các hội thoại vào thẻ `target`.
 * owned: tên các thẻ do tool quản lý (được phép chuyển khách ra khỏi các thẻ này).
 * Trả về { ok, added:[id], already:[id], manual:[{id,label}], error }
 */
function assign(uid, api, ids, target, owned = []) {
  ids = [...new Set((ids || []).map(String).filter(Boolean))];
  return enqueue(String(uid), async () => {
    if (!ids.length) return { ok: true, added: [], already: [], manual: [] };
    for (let attempt = 0; attempt < 2; attempt++) {
      const cur = await api.getLabels();
      const labels = cur.labelData || [];
      const tl = labels.find(l => norm(l.text) === norm(target));
      if (!tl) return { ok: false, error: `Zalo của tài khoản này chưa có thẻ "${target}"` };
      const ownedN = owned.map(norm).filter(Boolean);
      const fmt = convFormat(labels);
      const out = { ok: true, added: [], already: [], manual: [] };
      for (const id of ids) {
        if (has(tl, id)) { out.already.push(id); continue; }
        const other = labels.find(l => l !== tl && has(l, id));
        if (other && !ownedN.includes(norm(other.text))) { out.manual.push({ id, label: String(other.text || '') }); continue; }
        if (other) other.conversations = other.conversations.filter(c => !idForms(id).includes(String(c)));
        tl.conversations = [...(tl.conversations || []), fmt + id];
        out.added.push(id);
      }
      if (!out.added.length) return out;
      try {
        await api.updateLabels({ labelData: labels, version: cur.version });
        return out;
      } catch (e) {
        if (attempt) return { ok: false, error: e?.message || String(e) };
        // phiên bản đổi (vừa sửa thẻ trên điện thoại) -> đọc lại rồi thử 1 lần nữa
      }
    }
  });
}

module.exports = { list, assign, _internal: { norm, convFormat, has } };
