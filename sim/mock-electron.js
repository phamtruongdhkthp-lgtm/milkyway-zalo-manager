// GIẢ LẬP Zalo cho kiểm thử giao diện chiến dịch. KHÔNG nằm trong bản build (chỉ dùng qua vite dev: /sim/index.html)
// Mô phỏng đúng hành vi của zalo:sendCampaignMessage trong electron/main.cjs, nhưng không gửi gì ra ngoài.
(function () {
  const today = new Date().toLocaleDateString('sv-SE');
  const accounts = [
    { id: 'zacc-A', zaloId: 'A', name: 'TK Giả A', phone: '0900000001', avatar: '', status: 'online', isActive: true, lastActive: '', todaySentInvites: 0, todaySentMessages: 0, maxDailyInvites: 40, maxDailyMessages: 150, sessionEncrypted: 'sim', countersDate: today },
    { id: 'zacc-B', zaloId: 'B', name: 'TK Giả B', phone: '0900000002', avatar: '', status: 'online', isActive: true, lastActive: '', todaySentInvites: 0, todaySentMessages: 0, maxDailyInvites: 40, maxDailyMessages: 150, sessionEncrypted: 'sim', countersDate: today },
  ];
  // Danh bạ Zalo giả: số -> người dùng
  const users = {
    '0962832596': { uid: 'u1', display_name: 'Minh Tuấn', gender: 0 },
    '0987881279': { uid: 'u2', display_name: 'Lan Hương', gender: 1 },
    '0966264549': { uid: 'u3', display_name: 'Quốc Bảo', gender: 0, blockStrangers: true },
    '0935488817': { uid: 'u4', display_name: 'Thu Trang', gender: 1 },
    '0912345678': { uid: 'u2', display_name: 'Lan Hương', gender: 1 }, // số thứ 2 của cùng 1 người (u2)
    '0909111222': { uid: 'u5', display_name: 'Hoàng Nam' }, // không để giới tính
    '0903333444': { uid: 'u6', display_name: 'Ngọc Ánh', gender: 1 },
    '0905555666': { uid: 'u7', display_name: 'Đức Anh', gender: 0 },
  };
  function personalizeForZaloUser(message, user) { // bản sao từ electron/main.cjs
    let out = String(message || '');
    const name = String(user?.display_name || user?.zalo_name || '').trim();
    const salutation = user?.gender === 0 ? 'Anh' : user?.gender === 1 ? 'Chị' : 'Anh/Chị';
    if (name) out = out.replace(/\{ten_khach_hang\}/gi, name).replace(/Khách hàng \d{4}/g, name);
    else out = out.replace(/\{ten_khach_hang\}/gi, 'bạn');
    out = out.replace(/\{danh_xung\}/gi, salutation).replace(/Anh\/Chị/g, salutation);
    return out.replace(/^(anh|chị)\b/, (m) => m.charAt(0).toUpperCase() + m.slice(1));
  }
  const sentCache = new Map();
  const sim = (window.__sim = { calls: [], delivered: [], alerts: [], latencyMs: 1200 });
  window.alert = (m) => { sim.alerts.push(String(m)); console.warn('[SIM alert]', m); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  const api = {
    isElectron: true,
    getAccounts: async () => ({ success: true, accounts }),
    saveAccount: async () => ({ success: true }),
    // Bạn bè giả: TK A và TK B có chung 1 người (u1), mỗi TK có tài khoản kia trong danh sách bạn bè, có tài khoản hệ thống "Zalo"
    getFriends: async (accountId) => {
      await wait(200);
      const common = [{ id: 'u1', name: 'Minh Tuấn', phone: '' }, { id: 'sysz', name: 'Zalo', phone: '' }];
      if (accountId === 'zacc-A') return { success: true, friends: [...common, { id: 'u2', name: 'Lan Hương', phone: '0987881279' }, { id: 'B', name: 'TK Giả B' }] };
      return { success: true, friends: [...common, { id: 'u5', name: 'Hoàng Nam', phone: '' }, { id: 'A', name: 'TK Giả A' }] };
    },
    sendCampaignMessage: async ({ accountId, phone, message }) => {
      sim.calls.push({ t: Date.now(), accountId, phone, message });
      await wait(sim.latencyMs);
      const user = users[phone];
      if (!user) return { success: false, status: 'failed', error: 'Số điện thoại chưa kích hoạt Zalo hoặc chặn tìm kiếm' };
      const last = sentCache.get(user.uid);
      if (last && Date.now() - last < 10 * 60 * 1000) {
        return { success: false, status: 'already_sent', userName: user.display_name, userId: user.uid, error: `Khách hàng [${user.display_name}] đã nhận tin nhắn trong chiến dịch này. Hệ thống tự động bỏ qua để tránh gửi trùng.` };
      }
      const finalMessage = personalizeForZaloUser(message, user);
      if (user.blockStrangers) return { success: false, status: 'failed', userName: user.display_name, userId: user.uid, error: 'Không thể gửi tin nhắn (người nhận chặn tin từ người lạ)' };
      sentCache.set(user.uid, Date.now());
      sim.delivered.push({ accountId, phone, uid: user.uid, finalMessage });
      return { success: true, status: 'success', userName: user.display_name, userId: user.uid, finalMessage, message: 'ok' };
    },
  };
  const friends = new Set(['u6']); // u6 đã là bạn bè
  api.pickAttachments = async () => [{ path: 'C:\\sim\\bang-gia.jpg', name: 'bang-gia.jpg', size: 245000 }, { path: 'C:\\sim\\gioi-thieu.pdf', name: 'gioi-thieu.pdf', size: 1800000 }];
  // Giả lập Zalo khoá tìm số: sim.limitAfter = { 'zacc-A': 2 } -> tài khoản A bị khoá sau 2 lần tìm
  sim.lookups = {};
  const lookupLimited = (accountId) => {
    sim.lookups[accountId] = (sim.lookups[accountId] || 0) + 1;
    const lim = (sim.limitAfter || {})[accountId];
    if (lim !== undefined && sim.lookups[accountId] > lim) {
      const t = new Date(Date.now() + (sim.limitMinutes ?? 30) * 60000);
      const hhmm = String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0');
      return { success: false, status: 'rate_limited', retryAt: t.getTime(), error: `Tìm số điện thoại quá nhiều lần trong 1 giờ có thể bị xem là hoạt động bất thường. Bạn hãy thử lại vào ${hhmm}.` };
    }
    return null;
  };
  api.sendFriendRequest = async ({ accountId, phone, message, privateMessage, attachments, excludeUids }) => {
    const lim = lookupLimited(accountId);
    if (lim) { await wait(sim.latencyMs); return lim; }
    sim.lastPrivate = privateMessage ? personalizeForZaloUser(privateMessage, users[phone] || {}) : '';
    sim.calls.push({ t: Date.now(), kind: 'fr', accountId, phone, message, attachments: (attachments || []).length });
    await wait(sim.latencyMs);
    const user = users[phone];
    if (!user) return { success: false, status: 'failed', error: 'Số điện thoại chưa kích hoạt Zalo hoặc chặn tìm kiếm' };
    if ((excludeUids || []).includes(user.uid)) return { success: false, status: 'already_sent', userName: user.display_name, userId: user.uid, error: `[${user.display_name}] đã nhận lời mời từ số khác trong lần chạy này` };
    if (friends.has(user.uid)) return { success: true, status: 'already_sent', userName: user.display_name, userId: user.uid, error: 'Đã là bạn bè trên Zalo' };
    if (user.blockStrangers) return { success: false, status: 'failed', userName: user.display_name, userId: user.uid, error: 'Người dùng chặn nhận lời mời từ người lạ' };
    const finalMessage = personalizeForZaloUser(message, user);
    const pm = privateMessage ? personalizeForZaloUser(privateMessage, user) : '';
    sim.delivered.push({ kind: 'fr', accountId, phone, uid: user.uid, finalMessage, privateMessage: pm, attachments: (attachments || []).length });
    return { success: true, status: 'success', userName: user.display_name, userId: user.uid, finalMessage, privateMessage: pm, privateSent: !!pm, attachmentsSent: (attachments || []).length, message: `Đã gửi lời mời kết bạn tới ${user.display_name}` + ((attachments || []).length ? ` + ${(attachments || []).length} file đính kèm` : '') };
  };
  // ---- Nhóm giả lập ----
  const byUid = {};
  Object.values(users).forEach(u => { byUid[u.uid] = u; });
  const groupMembers = ['u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'u7'];
  api.getRealGroups = async () => ({ success: true, groups: [
    { id: 'g1', name: 'Nhóm Thường Giả', avatar: '', memberCount: 7, memberIds: groupMembers, role: 'Thành viên', isCommunityHidden: false },
    { id: 'g2', name: 'Nhóm Ẩn Giả', avatar: '', memberCount: 900, memberIds: ['u1'], role: 'Thành viên', isCommunityHidden: true },
  ] });
  api.scanGroupMembers = async ({ groupId }) => {
    await wait(500);
    const ids = groupId === 'g1' ? groupMembers : ['u1', 'u4'];
    return { success: true, groupId, totalMember: groupId === 'g1' ? 7 : 900, isHidden: groupId === 'g2', activityCount: groupId === 'g2' ? 1 : 0,
      note: groupId === 'g2' ? 'Nhóm ẩn thành viên: Zalo chỉ cho xem ban quản trị. App đã ghi nhận 1 người từng nhắn tin trong nhóm.' : '',
      members: ids.map((id, i) => ({ id, name: byUid[id].display_name, avatar: '', phone: '', role: i === 0 ? 'Trưởng nhóm' : 'Thành viên', friendStatus: id === 'u6' ? 'Đã kết bạn' : 'Chưa kết bạn', discoveryMethod: groupId === 'g2' && id === 'u4' ? 'message_history' : 'danh_ba' })) };
  };
  const origFR = api.sendFriendRequest, origCM = api.sendCampaignMessage;
  const phoneOfUid = (uid) => Object.keys(users).find(p => users[p].uid === uid);
  api.sendFriendRequest = async (o) => { if (o.phone && !o.uid) sim.badPhoneCalls = (sim.badPhoneCalls || 0) + (/^u\d$/.test(o.phone) ? 1 : 0); return origFR({ ...o, phone: o.uid ? phoneOfUid(o.uid) : o.phone }); };
  api.sendCampaignMessage = async (o) => {
    const lim = lookupLimited(o.accountId);
    if (lim) return lim;
    const p = o.uid ? phoneOfUid(o.uid) : o.phone;
    const u = users[p];
    if (u && (o.blockedUids || []).includes(u.uid)) return { success: false, status: 'opt_out', userName: u.display_name, userId: u.uid, error: 'Khách hàng trong danh sách Opt-out (Blacklist) — không gửi' };
    return origCM({ ...o, phone: p });
  };
  window.electronAPI = new Proxy(api, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop === 'string' && prop.startsWith('on')) return () => () => {};
      return async () => ({ success: false, error: 'sim: không hỗ trợ' });
    },
  });
  try { localStorage.clear(); } catch {}
  console.log('[SIM] electronAPI giả lập đã sẵn sàng');
})();
