// Trang quản trị bản quyền Milkyway Zalo Manager (không dùng thư viện ngoài)
(() => {
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const DAY = 86400000;
  const STATUS = {
    pending: 'Chờ duyệt',
    active: 'Đang dùng',
    expired_grace: 'Hết hạn · đang báo lưu dữ liệu',
    expired: 'Hết hạn · đã khoá',
    locked: 'Bị khoá',
  };
  const ACTIONS = {
    approve: 'Duyệt', extend: 'Gia hạn', lock: 'Khoá', unlock: 'Mở khoá', update: 'Sửa thông tin',
    user_signup: 'Đăng ký mới', desktop_login: 'Đăng nhập app', device_added: 'Thêm máy', device_removed: 'Gỡ máy',
    user_deleted: 'Xoá khách', set_ai: 'Cài đặt Trợ lý AI', admin_login: 'Quản trị đăng nhập', admin_login_denied: 'Quản trị bị từ chối',
    admin_google_ok: 'Quản trị qua bước Google', admin_2fa_failed: 'Nhập sai mã 2 bước', admin_login_recovery: 'Đăng nhập bằng mã khôi phục',
    session_device_mismatch: 'Phiên bị chép sang máy khác', session_shared: 'Nghi chia sẻ tài khoản', session_new_country: 'Dùng app từ quốc gia mới',
    rate_limited: 'Bị chặn vì gọi quá nhanh', set_min_version: 'Đặt bản app tối thiểu', backup_manual: 'Sao lưu thủ công', backup_auto: 'Sao lưu tự động',
  };
  const ALERTS = new Set(['admin_2fa_failed', 'admin_login_recovery', 'admin_login_denied', 'session_device_mismatch', 'session_shared', 'session_new_country', 'rate_limited']);
  let plans = {};
  let graceDays = 3;
  let filter = '';
  let users = [];

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtDate = t => (t ? new Date(t).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—');
  const fmtTime = t => (t ? new Date(t).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  const ago = t => {
    if (!t) return 'Chưa mở';
    const m = Math.round((Date.now() - t) / 60000);
    if (m < 1) return 'Vừa xong';
    if (m < 60) return `${m} phút trước`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h} giờ trước`;
    return `${Math.round(h / 24)} ngày trước`;
  };
  const avatar = u => (u.avatar
    ? `<img class="avatar" src="${esc(u.avatar)}" alt="" referrerpolicy="no-referrer">`
    : `<span class="avatar">${esc((u.name || u.email || '?').trim().charAt(0).toUpperCase())}</span>`);
  const badge = e => `<span class="badge b-${e}">${STATUS[e] || e}</span>`;
  function expiryText(u) {
    if (u.effective === 'pending') return '<span class="sub">Chưa kích hoạt</span>';
    if (!u.expires_at) return 'Vĩnh viễn';
    const left = Math.ceil((u.expires_at - Date.now()) / DAY);
    let sub = '';
    if (left > 0) sub = `<div class="sub ${left <= 7 ? 'warn' : ''}">còn ${left} ngày</div>`;
    else if (u.effective === 'expired_grace') sub = `<div class="sub bad">khoá hẳn ${fmtDate(u.lock_at)}</div>`;
    else sub = '<div class="sub bad">đã hết hạn</div>';
    return `${fmtDate(u.expires_at)}${sub}`;
  }

  function toast(msg, err = false) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.toggle('err', err);
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.hidden = true; }, 3200);
  }

  async function api(path, opts = {}) {
    const res = await fetch(path, {
      method: opts.method || 'GET',
      headers: { 'content-type': 'application/json', 'x-mw-admin': '1' },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: 'same-origin',
    });
    if (res.status === 401) { showAuth(); throw new Error('Chưa đăng nhập'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Lỗi ${res.status}`);
    return data;
  }

  // Chưa đăng nhập: xem đang ở bước nào (Google / cài mã 2 bước / nhập mã 2 bước)
  async function showAuth() {
    let st = { stage: 'login' };
    try { st = await fetch('/api/auth/2fa/status', { credentials: 'same-origin' }).then(r => r.json()); } catch {}
    if (st.stage === 'setup' || st.stage === 'verify') return showMfa(st);
    showLogin();
  }

  function mfaCodeForm(note) {
    return `${note}
      <form id="mfaForm" class="mfa-form">
        <input id="mfaCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="Mã 6 số" required>
        <button class="btn gold" type="submit">Xác nhận</button>
      </form>
      <p class="mfa-err" id="mfaErr" hidden></p>`;
  }
  async function showMfa(st) {
    $('#app').hidden = true;
    $('#login').hidden = true;
    $('#drawer').hidden = true;
    $('#mfa').hidden = false;
    const body = $('#mfaBody');
    if (st.stage === 'setup') {
      let d;
      try { d = await api2('/api/auth/2fa/setup', {}); } catch (e) { body.innerHTML = `<p class="mfa-err">${esc(e.message)}</p><a class="btn" href="/">Đăng nhập lại</a>`; return; }
      let qr = '';
      try { const q = qrcode(0, 'M'); q.addData(d.otpauth); q.make(); qr = q.createSvgTag({ cellSize: 5, margin: 2, scalable: true }); } catch {}
      body.innerHTML = `<div class="brand">MILKYWAY <span>ZALO MANAGER</span></div>
        <h1>Cài xác minh 2 bước</h1>
        <p class="muted">Lớp bảo vệ thứ hai cho trang quản trị: ngoài Google, mỗi lần đăng nhập anh nhập thêm mã 6 số trên điện thoại.</p>
        <ol class="mfa-steps">
          <li>Cài ứng dụng <b>Google Authenticator</b> (hoặc Microsoft Authenticator) trên điện thoại.</li>
          <li>Trong ứng dụng bấm <b>+</b> → <b>Quét mã QR</b> rồi quét mã dưới đây.</li>
          <li>Nhập mã 6 số đang hiện trong ứng dụng.</li>
        </ol>
        <div class="qr">${qr}</div>
        <p class="sub">Không quét được? Nhập khoá thủ công: <code class="secret">${esc(d.secret.replace(/(.{4})/g, '$1 ').trim())}</code></p>
        ${mfaCodeForm('')}`;
    } else {
      body.innerHTML = `<div class="brand">MILKYWAY <span>ZALO MANAGER</span></div>
        <h1>Nhập mã xác minh</h1>
        ${mfaCodeForm(`<p class="muted">Mở ứng dụng Authenticator trên điện thoại và nhập mã 6 số của <b>Milkyway Zalo</b> (${esc(st.email || '')}).</p>`)}
        <p class="sub"><a href="#" id="useRecovery">Mất điện thoại? Dùng mã khôi phục</a></p>`;
      $('#useRecovery').addEventListener('click', e => {
        e.preventDefault();
        $('#mfaCode').removeAttribute('maxlength');
        $('#mfaCode').removeAttribute('inputmode');
        $('#mfaCode').placeholder = 'Mã khôi phục (XXXX-XXXX-XXXX-XXXX)';
        $('#mfaCode').dataset.recovery = '1';
        $('#mfaCode').focus();
      });
    }
    $('#mfaCode').focus();
    $('#mfaForm').addEventListener('submit', async e => {
      e.preventDefault();
      const v = $('#mfaCode').value.trim();
      const payload = $('#mfaCode').dataset.recovery ? { recovery: v } : { code: v };
      try {
        const r = await api2('/api/auth/2fa/verify', payload);
        if (r.recovery) return showRecovery(r.recovery);
        $('#mfa').hidden = true;
        init();
      } catch (err) {
        $('#mfaErr').textContent = err.message;
        $('#mfaErr').hidden = false;
        if (/đăng nhập Google lại/.test(err.message)) setTimeout(showLogin, 1500);
      }
    });
  }
  function showRecovery(code) {
    $('#mfaBody').innerHTML = `<div class="brand">MILKYWAY <span>ZALO MANAGER</span></div>
      <h1>Lưu mã khôi phục</h1>
      <p class="muted">Nếu mất điện thoại, mã này là cách duy nhất để vào trang quản trị. Hãy chép ra giấy hoặc lưu ở nơi an toàn. Mã chỉ hiện <b>một lần</b>.</p>
      <p><span class="code">${esc(code)}</span></p>
      <button class="btn gold" id="savedRecovery">Tôi đã lưu mã, vào trang quản trị</button>`;
    $('#savedRecovery').addEventListener('click', () => { $('#mfa').hidden = true; init(); });
  }
  // Gọi API đăng nhập (không chuyển màn khi 401)
  async function api2(path, body) {
    const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-mw-admin': '1' }, body: JSON.stringify(body || {}), credentials: 'same-origin' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Lỗi ${res.status}`);
    return data;
  }

  function showLogin() {
    $('#app').hidden = true;
    $('#drawer').hidden = true;
    $('#mfa').hidden = true;
    $('#login').hidden = false;
    if (['localhost', '127.0.0.1'].includes(location.hostname)) {
      $('#devLogin').hidden = false;
      $('#devLoginLink').href = '/api/auth/dev?mode=admin&email=' + encodeURIComponent('admin@localhost.test');
    }
  }

  // ---------- Tabs ----------
  function openTab(name) {
    $$('.tabs button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
    $$('.tab').forEach(s => { s.hidden = s.id !== `tab-${name}`; });
    try { localStorage.setItem('mw_admin_tab', name); } catch {}
    if (name === 'overview') loadOverview();
    if (name === 'users') loadUsers();
    if (name === 'logs') loadLogs();
    if (name === 'security') loadSecurity();
    if (name === 'ai') loadAi();
  }
  $$('.tabs button').forEach(b => b.addEventListener('click', () => openTab(b.dataset.tab)));
  document.addEventListener('click', e => {
    const g = e.target.closest('[data-goto]');
    if (!g) return;
    setFilter(g.dataset.filter || '');
    openTab(g.dataset.goto);
  });

  // ---------- Tổng quan ----------
  async function loadOverview() {
    const [st, list] = await Promise.all([api('/api/admin/stats'), api('/api/admin/users')]);
    const cards = [
      ['Tổng khách', st.total, 'gold', ''],
      ['Chờ duyệt', st.pending, st.pending ? 'warn' : '', 'pending'],
      ['Đang dùng', st.active, 'ok', 'active'],
      ['Hết hạn trong 7 ngày', st.expiring7, st.expiring7 ? 'warn' : '', 'expiring'],
      ['Hết hạn (đang báo / đã khoá)', (st.expired_grace || 0) + (st.expired || 0), (st.expired_grace || st.expired) ? 'bad' : '', 'expired'],
      ['Bị khoá', st.locked, '', 'locked'],
      ['Mở app hôm nay', st.seen_today, 'gold', ''],
    ];
    $('#stats').innerHTML = cards.map(([label, n, cls, f]) =>
      `<button class="stat ${cls}" data-goto="users" data-filter="${f}"><span>${label}</span><b>${n || 0}</b></button>`).join('');
    const pend = list.users.filter(u => u.effective === 'pending').slice(0, 8);
    $('#pendingList').innerHTML = pend.length ? pend.map(u => `
      <div class="mini">${avatar(u)}<div class="who"><div><b>${esc(u.name || u.email)}</b></div><div class="sub">${esc(u.email)} · đăng ký ${ago(u.created_at)}</div></div>
      <button class="btn small green" data-approve="${u.id}">Duyệt 1 tháng</button><button class="btn small" data-open="${u.id}">Chi tiết</button></div>`).join('')
      : '<p class="empty">Không có khách nào chờ duyệt.</p>';
    const exp = list.users.filter(u => u.effective === 'expired_grace' || (u.effective === 'active' && u.expires_at && u.expires_at - Date.now() < 7 * DAY))
      .sort((a, b) => a.expires_at - b.expires_at).slice(0, 8);
    $('#expiringList').innerHTML = exp.length ? exp.map(u => `
      <div class="mini">${avatar(u)}<div class="who"><div><b>${esc(u.name || u.email)}</b> ${badge(u.effective)}</div><div class="sub">${esc(u.email)} · hết hạn ${fmtDate(u.expires_at)}</div></div>
      <button class="btn small green" data-extend="${u.id}">Gia hạn 1 tháng</button><button class="btn small" data-open="${u.id}">Chi tiết</button></div>`).join('')
      : '<p class="empty">Không có khách nào sắp hết hạn.</p>';
    $('#plansCard').innerHTML = `<div style="grid-column:1/-1" class="card-head"><h2>Các gói</h2><span class="sub">Hết hạn: khoá gửi tin/kết bạn/quét nhóm, báo khách lưu dữ liệu trong ${graceDays} ngày, sau đó khoá hoàn toàn</span></div>` +
      Object.entries(plans).map(([k, p]) => `<div class="plan"><h3>${esc(p.name)}</h3><div>${p.max_devices} máy tính · ${p.max_zalo} tài khoản Zalo</div><div class="sub">AI: ${p.ai_replies ?? 0} lượt trả lời · ${p.ai_images ?? 0} ảnh / tháng</div><div class="sub">Thời hạn theo tháng</div></div>`).join('');
  }

  // ---------- Khách hàng ----------
  function setFilter(f) {
    filter = f;
    $$('#filterChips button').forEach(b => b.classList.toggle('on', b.dataset.f === f));
  }
  $$('#filterChips button').forEach(b => b.addEventListener('click', () => { setFilter(b.dataset.f); loadUsers(); }));
  let searchTimer;
  $('#search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(loadUsers, 250); });

  async function loadUsers() {
    const q = $('#search').value.trim();
    const data = await api(`/api/admin/users?status=${encodeURIComponent(filter)}&q=${encodeURIComponent(q)}`);
    users = data.users;
    $('#userEmpty').hidden = users.length > 0;
    $('#userRows').innerHTML = users.map(u => `
      <tr data-open="${u.id}">
        <td><div class="person">${avatar(u)}<div><div><b>${esc(u.name || '—')}</b></div><div class="em">${esc(u.email)}</div></div></div></td>
        <td>${esc(u.plan_name)}</td>
        <td>${badge(u.effective)}</td>
        <td>${expiryText(u)}</td>
        <td>${u.device_count || 0}/${u.max_devices}</td>
        <td>${u.max_zalo}</td>
        <td>${ago(u.last_seen_at)}</td>
      </tr>`).join('');
  }

  // ---------- Nhật ký ----------
  async function loadLogs() {
    const data = await api('/api/admin/logs');
    $('#logRows').innerHTML = data.logs.map(l => `
      <tr ${l.user_id ? `data-open="${l.user_id}"` : ''}><td>${fmtTime(l.at)}</td><td>${esc(l.actor)}</td><td>${esc(ACTIONS[l.action] || l.action)}</td><td>${esc(l.user_email || '')}</td><td>${esc(l.detail || '')}</td></tr>`).join('')
      || '<tr><td colspan="5" class="empty">Chưa có nhật ký.</td></tr>';
  }

  // ---------- Chi tiết khách ----------
  document.addEventListener('click', async e => {
    const open = e.target.closest('[data-open]');
    const appr = e.target.closest('[data-approve]');
    const ext = e.target.closest('[data-extend]');
    if (appr) { e.stopPropagation(); await patchUser(appr.dataset.approve, { action: 'approve', months: 1 }, 'Đã duyệt 1 tháng'); return; }
    if (ext) { e.stopPropagation(); await patchUser(ext.dataset.extend, { action: 'extend', months: 1 }, 'Đã gia hạn 1 tháng'); return; }
    if (open) openUser(open.dataset.open);
    if (e.target.closest('[data-close]')) $('#drawer').hidden = true;
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') $('#drawer').hidden = true; });

  async function patchUser(id, body, okMsg) {
    try {
      await api(`/api/admin/users/${id}`, { method: 'PATCH', body });
      toast(okMsg);
      refreshCurrent();
      if (!$('#drawer').hidden && currentId === id) openUser(id);
    } catch (err) { toast(err.message, true); }
  }
  function refreshCurrent() {
    const tab = $$('.tabs button').find(b => b.getAttribute('aria-selected') === 'true')?.dataset.tab;
    if (tab === 'overview') loadOverview();
    if (tab === 'users') loadUsers();
    if (tab === 'logs') loadLogs();
  }

  let currentId = null;
  const toDateInput = t => (t ? new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 10) : '');

  async function openUser(id) {
    currentId = id;
    let d;
    try { d = await api(`/api/admin/users/${id}`); } catch (err) { toast(err.message, true); return; }
    const u = d.user;
    const planOpts = Object.entries(plans).map(([k, p]) => `<option value="${k}" ${k === u.plan ? 'selected' : ''}>${esc(p.name)} (${p.max_devices} máy, ${p.max_zalo} Zalo)</option>`).join('');
    const monthBtns = [1, 3, 6, 12].map(m => `<button class="btn small green" data-m="${m}">+${m} tháng</button>`).join('');
    $('#drawerBody').innerHTML = `
      <div class="d-head">${avatar(u)}<div><h2 id="dTitle">${esc(u.name || u.email)}</h2><div class="sub">${esc(u.email)}</div><div style="margin-top:4px">${badge(u.effective)}</div></div></div>

      <div class="d-section">
        <dl class="kv">
          <dt>Gói</dt><dd>${esc(u.plan_name)} · ${u.max_devices} máy · ${u.max_zalo} Zalo</dd>
          <dt>Hạn dùng</dt><dd>${expiryText(u)}</dd>
          <dt>Đăng ký</dt><dd>${fmtTime(u.created_at)}</dd>
          <dt>Duyệt lúc</dt><dd>${fmtTime(u.approved_at)}</dd>
          <dt>Mở app lần cuối</dt><dd>${fmtTime(u.last_seen_at)}</dd>
        </dl>
      </div>

      <div class="d-section">
        <h3>${u.effective === 'pending' ? 'Duyệt khách' : 'Gia hạn'}</h3>
        ${u.effective === 'pending' ? `
          <div class="row" style="margin-bottom:8px"><select id="dApprovePlan">${planOpts}</select></div>
          <div class="row" id="dApprove">${[1, 3, 6, 12].map(m => `<button class="btn small green" data-m="${m}">Duyệt ${m} tháng</button>`).join('')}</div>`
        : `<div class="row" id="dExtend">${monthBtns}</div>
           <p class="sub" style="margin:8px 0 0">Gia hạn cộng thêm vào hạn hiện tại (nếu đã hết hạn thì tính từ hôm nay).</p>`}
      </div>

      <div class="d-section">
        <h3>Gói & giới hạn</h3>
        <div class="grid2">
          <label>Gói<select id="dPlan">${planOpts}</select></label>
          <label>Hạn dùng (để trống = vĩnh viễn)<input id="dExpires" type="date" value="${toDateInput(u.expires_at)}"></label>
          <label>Số máy tính<input id="dDevices" type="number" min="1" value="${u.max_devices}"></label>
          <label>Số tài khoản Zalo tối đa<input id="dZalo" type="number" min="1" value="${u.max_zalo}"></label>
          <label>Lượt AI/tháng (trống = theo gói ${plans[u.plan]?.ai_replies ?? ''})<input id="dAiQuota" type="number" min="0" value="${u.ai_quota ?? ''}"></label>
          <label>Số điện thoại<input id="dPhone" type="text" value="${esc(u.phone || '')}" placeholder="Liên hệ của khách"></label>
        </div>
        <label class="field" style="margin-top:10px">Ghi chú<textarea id="dNote" placeholder="Vd: đã chuyển khoản 15/11, gói tháng">${esc(u.note || '')}</textarea></label>
        <div class="row" style="margin-top:10px"><button class="btn gold small" id="dSave">Lưu thay đổi</button>
          <span class="sub">Đổi gói sẽ đặt lại số máy / số Zalo theo gói; muốn số riêng thì sửa sau khi đổi gói.</span></div>
      </div>

      <div class="d-section">
        <h3>Máy tính đang dùng (${d.devices.filter(x => !x.revoked).length}/${u.max_devices})</h3>
        ${d.devices.length ? d.devices.map(x => `
          <div class="dev"><div class="info"><div><b>${esc(x.device_name || 'Máy tính')}</b> <span class="sub">bản ${esc(x.app_version || '?')}</span></div>
          <div class="sub">Đăng nhập ${fmtDate(x.first_seen)} · mở app ${ago(x.last_seen)}</div></div>
          <button class="btn small danger" data-dev="${x.id}">Gỡ máy</button></div>`).join('') : '<p class="empty">Chưa đăng nhập máy nào.</p>'}
        <p class="sub" style="margin:8px 0 0">Gỡ máy: máy đó bị đăng xuất, khách được đăng nhập trên máy khác.</p>
      </div>

      <div class="d-section">
        <h3>Trạng thái tài khoản</h3>
        <div class="row">
          ${u.status === 'locked'
            ? '<button class="btn small green" id="dUnlock">Mở khoá</button>'
            : '<button class="btn small danger" id="dLock">Khoá tài khoản</button>'}
          <button class="btn small danger" id="dDelete">Xoá khách</button>
        </div>
      </div>

      <div class="d-section">
        <h3>Lịch sử</h3>
        ${d.logs.length ? d.logs.map(l => `<div class="log"><span class="sub">${fmtTime(l.at)}</span> · <b>${esc(ACTIONS[l.action] || l.action)}</b>${l.detail ? ' · ' + esc(l.detail) : ''} <span class="sub">(${esc(l.actor)})</span></div>`).join('') : '<p class="empty">Chưa có.</p>'}
      </div>`;
    $('#drawer').hidden = false;

    const body = $('#drawerBody');
    body.querySelectorAll('#dApprove [data-m]').forEach(b => b.addEventListener('click', () =>
      patchUser(id, { action: 'approve', months: Number(b.dataset.m), plan: $('#dApprovePlan').value }, `Đã duyệt ${b.dataset.m} tháng`)));
    body.querySelectorAll('#dExtend [data-m]').forEach(b => b.addEventListener('click', () =>
      patchUser(id, { action: 'extend', months: Number(b.dataset.m) }, `Đã gia hạn ${b.dataset.m} tháng`)));
    $('#dSave').addEventListener('click', () => {
      const patch = { note: $('#dNote').value, phone: $('#dPhone').value };
      const plan = $('#dPlan').value;
      const devs = Number($('#dDevices').value);
      const zalo = Number($('#dZalo').value);
      if (plan !== u.plan) patch.plan = plan;
      else {
        if (devs !== u.max_devices) patch.max_devices = devs;
        if (zalo !== u.max_zalo) patch.max_zalo = zalo;
      }
      const aq = $('#dAiQuota').value.trim();
      if (aq !== String(u.ai_quota ?? '')) patch.ai_quota = aq === '' ? null : Number(aq);
      const exp = $('#dExpires').value;
      const newExp = exp ? new Date(exp + 'T23:59:59').getTime() : null;
      if (u.effective !== 'pending' && toDateInput(u.expires_at) !== exp) {
        if (!exp && !confirm('Để trống hạn dùng = khách dùng vĩnh viễn. Tiếp tục?')) return;
        patch.expires_at = newExp;
      }
      patchUser(id, patch, 'Đã lưu');
    });
    $('#dLock')?.addEventListener('click', () => { if (confirm(`Khoá tài khoản ${u.email}? App của khách sẽ ngừng hoạt động ở lần kiểm tra kế tiếp.`)) patchUser(id, { action: 'lock' }, 'Đã khoá'); });
    $('#dUnlock')?.addEventListener('click', () => patchUser(id, { action: 'unlock' }, 'Đã mở khoá'));
    $('#dDelete').addEventListener('click', async () => {
      if (!confirm(`Xoá hẳn khách ${u.email}? Không hoàn tác được. Nếu khách đăng nhập lại sẽ thành khách mới chờ duyệt.`)) return;
      try { await api(`/api/admin/users/${id}`, { method: 'DELETE' }); toast('Đã xoá khách'); $('#drawer').hidden = true; refreshCurrent(); }
      catch (err) { toast(err.message, true); }
    });
    body.querySelectorAll('[data-dev]').forEach(b => b.addEventListener('click', async () => {
      if (!confirm('Gỡ máy này? Máy sẽ bị đăng xuất khỏi app.')) return;
      try { await api(`/api/admin/users/${id}/devices/${b.dataset.dev}`, { method: 'DELETE' }); toast('Đã gỡ máy'); openUser(id); refreshCurrent(); }
      catch (err) { toast(err.message, true); }
    }));
  }

  // ---------- Bảo mật ----------
  async function loadSecurity() {
    const [logs, st, bk] = await Promise.all([api('/api/admin/logs'), api('/api/admin/settings'), api('/api/admin/backups').catch(() => ({ backups: [] }))]);
    const alerts = logs.logs.filter(l => ALERTS.has(l.action) && Date.now() - l.at < 30 * DAY);
    $('#alertList').innerHTML = alerts.length
      ? alerts.slice(0, 50).map(l => `<div class="log alert" ${l.user_id ? `data-open="${l.user_id}"` : ''}><span class="sub">${fmtTime(l.at)}</span> · <b>${esc(ACTIONS[l.action] || l.action)}</b>${l.user_email ? ' · ' + esc(l.user_email) : ''}${l.detail ? ' · <span class="sub">' + esc(l.detail) + '</span>' : ''}</div>`).join('')
      : '<p class="empty">Không có cảnh báo nào. Mọi thứ bình thường.</p>';

    const vers = st.versions.length
      ? `<table class="list"><thead><tr><th>Bản app</th><th>Số máy (30 ngày)</th></tr></thead><tbody>${st.versions.map(v => `<tr><td>${esc(v.v || '?')}${st.min_version && v.v && cmpVer(v.v, st.min_version) < 0 ? ' <span class="badge b-expired">dưới bản tối thiểu</span>' : ''}</td><td>${v.n}</td></tr>`).join('')}</tbody></table>`
      : '<p class="empty">Chưa có máy nào.</p>';
    $('#versionBox').innerHTML = `
      <p>Bản mới nhất trên link tải: <b>${esc(st.latest_version || '—')}</b></p>
      <div class="minver">
        <label for="minVer">Bắt buộc dùng từ bản</label>
        <input id="minVer" placeholder="VD: ${esc(st.latest_version || '1.0.39')}" value="${esc(st.min_version || '')}">
        <button class="btn small gold" id="saveMinVer">Lưu</button>
        ${st.min_version ? '<button class="btn small" id="clearMinVer">Bỏ bắt buộc</button>' : ''}
      </div>
      <p class="sub">Máy chạy bản thấp hơn sẽ bị khoá và phải bấm Update trong app mới dùng tiếp. Chỉ đặt khi bản mới đã có trên link tải. Để trống = không bắt buộc.<br>Lưu ý: máy đang dùng bản 1.0.38 trở về trước chưa có màn hướng dẫn cập nhật, khách sẽ thấy "Bản quyền không hợp lệ" và phải tải bản mới qua link https://zalo.phamtruong.pro.vn/download.</p>
      ${vers}`;
    $('#saveMinVer').addEventListener('click', async () => {
      const v = $('#minVer').value.trim();
      if (v && st.latest_version && cmpVer(v, st.latest_version) > 0) return toast(`Bản ${v} chưa có trên link tải (mới nhất ${st.latest_version}).`, true);
      if (v && !confirm(`Bắt buộc mọi máy dùng từ bản ${v} trở lên? Máy dùng bản cũ hơn sẽ bị khoá cho tới khi cập nhật.`)) return;
      try { await api('/api/admin/settings', { method: 'PATCH', body: { min_version: v } }); toast('Đã lưu'); loadSecurity(); } catch (err) { toast(err.message, true); }
    });
    $('#clearMinVer')?.addEventListener('click', async () => {
      try { await api('/api/admin/settings', { method: 'PATCH', body: { min_version: '' } }); toast('Đã bỏ bắt buộc'); loadSecurity(); } catch (err) { toast(err.message, true); }
    });

    $('#backupList').innerHTML = bk.backups.length
      ? `<table class="list"><thead><tr><th>Thời gian</th><th>Loại</th><th>Số khách</th><th></th></tr></thead><tbody>${bk.backups.map(b => `<tr><td>${fmtTime(b.created_at)}</td><td>${b.reason === 'thu-cong' ? 'Thủ công' : 'Tự động'}</td><td>${b.users ?? '—'}</td><td><a class="btn small" href="/api/admin/backups/download?key=${encodeURIComponent(b.key)}">Tải về</a></td></tr>`).join('')}</tbody></table>`
      : '<p class="empty">Chưa có bản sao lưu nào.</p>';
  }
  // ---------- Trợ lý AI (Google Gemini) ----------
  async function loadAi() {
    const d = await api('/api/admin/ai');
    const tot = d.rows.reduce((t, r) => ({ i: t.i + r.input_tokens, o: t.o + r.output_tokens }), { i: 0, o: 0 });
    const fmtTok = n => n >= 1e6 ? (n / 1e6).toFixed(2) + ' triệu' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n);
    const known = id => d.models.some(m => m.id === id);
    const TH = { minimal: 'Tối thiểu (một số model không hỗ trợ)', low: 'Thấp', medium: 'Vừa', high: 'Cao (kỹ nhất)' };
    const thOpts = cur => (d.thinking_levels || []).map(t => `<option value="${t}" ${t === cur ? 'selected' : ''}>${TH[t] || t}</option>`).join('');
    const modelOpts = (cur, extra = '') => extra + (known(cur) ? d.models : [{ id: cur, name: '' }, ...d.models])
      .map(m => `<option value="${esc(m.id)}" ${m.id === cur ? 'selected' : ''}>${esc(m.id)}${m.name ? ' — ' + esc(m.name) : ''}</option>`).join('');
    $('#aiBox').innerHTML = `
      ${d.configured ? '' : '<p class="badge b-expired" style="display:inline-block">Chưa có khoá Gemini trên máy chủ — chạy lệnh: npx wrangler secret put GEMINI_API_KEY</p>'}
      <p class="sub">Bộ não: <b>Google Gemini</b>, chia 2 phần: trả lời khách cần <b>nhanh</b>; đọc tài liệu/ảnh cần <b>chuẩn và kỹ</b>.</p>
      <h3 style="margin:14px 0 6px">1. Trả lời khách (nhanh)</h3>
      <div class="grid2">
        <label>Model${d.models.length ? `<select id="aiModel">${modelOpts(d.model)}</select>` : `<input id="aiModel" value="${esc(d.model)}" placeholder="gemini-3.5-flash-lite">`}</label>
        <label>Mức suy nghĩ<select id="aiThinking">${thOpts(d.thinking)}</select></label>
      </div>
      <p class="sub">Khuyên dùng: gemini-3.5-flash-lite, mức Thấp (dưới 1 giây mỗi câu). Quá 12 giây chưa trả lời sẽ tự chuyển sang flash-lite.</p>
      <h3 style="margin:14px 0 6px">2. Nạp tài liệu &amp; mô tả ảnh (chuẩn, kỹ)</h3>
      <div class="grid2">
        <label>Model<select id="aiDocModel"><option value="auto" ${d.doc_model === 'auto' ? 'selected' : ''}>Tự chọn model mạnh nhất đang dùng được (khuyên dùng)</option>${d.models.length ? modelOpts(d.doc_model === 'auto' ? '' : d.doc_model).replace(/<option value="" [^>]*><\/option>/, '') : ''}</select></label>
        <label>Mức suy nghĩ<select id="aiDocThinking">${thOpts(d.doc_thinking)}</select></label>
      </div>
      <p class="sub">"Tự chọn": thử lần lượt ${esc((d.doc_chain || []).join(' → '))}; model nào Google từ chối hoặc hết hạn mức thì tự xuống model kế tiếp.</p>
      <div class="row" style="margin-top:10px">
        <button class="btn small gold" id="aiSave">Lưu</button>
        <button class="btn small ${d.enabled ? 'danger' : 'green'}" id="aiToggle">${d.enabled ? 'Tạm tắt AI cho mọi khách' : 'Bật lại AI'}</button>
        <span class="sub">Có hiệu lực ngay, không cần khách cập nhật app.</span>
      </div>`;
    $('#aiUsage').innerHTML = d.rows.length
      ? `<p class="sub">Tháng ${esc(d.month)} · tổng ${fmtTok(tot.i)} token vào, ${fmtTok(tot.o)} token ra (xem chi phí thật trong Google AI Studio)</p>
        <table class="list"><thead><tr><th>Khách</th><th>Lượt trả lời</th><th>Ảnh</th><th>Token vào / ra</th></tr></thead><tbody>${d.rows.map(r => `<tr data-open="${r.user_id}"><td>${esc(r.name || r.email)}<div class="sub">${esc(r.email)}</div></td><td>${r.replies}${r.ai_quota != null ? ' / ' + r.ai_quota : (plans[r.plan] ? ' / ' + plans[r.plan].ai_replies : '')}</td><td>${r.images}</td><td>${fmtTok(r.input_tokens)} / ${fmtTok(r.output_tokens)}</td></tr>`).join('')}</tbody></table>`
      : `<p class="empty">Tháng ${esc(d.month)} chưa có khách nào dùng Trợ lý AI.</p>`;
    $('#aiSave').addEventListener('click', async () => {
      try { await api('/api/admin/settings', { method: 'PATCH', body: { ai_model: $('#aiModel').value.trim(), ai_thinking: $('#aiThinking').value, ai_doc_model: $('#aiDocModel').value, ai_doc_thinking: $('#aiDocThinking').value } }); toast('Đã lưu'); loadAi(); } catch (err) { toast(err.message, true); }
    });
    $('#aiToggle').addEventListener('click', async () => {
      if (d.enabled && !confirm('Tạm tắt Trợ lý AI cho tất cả khách?')) return;
      try { await api('/api/admin/settings', { method: 'PATCH', body: { ai_enabled: !d.enabled } }); toast('Đã lưu'); loadAi(); } catch (err) { toast(err.message, true); }
    });
  }
  function cmpVer(a, b) {
    const pa = String(a).split('.').map(n => parseInt(n, 10) || 0), pb = String(b).split('.').map(n => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
    return 0;
  }
  $('#backupNow').addEventListener('click', async () => {
    $('#backupNow').disabled = true;
    try { const r = await api('/api/admin/backups', { method: 'POST' }); toast(`Đã sao lưu ${r.users} khách`); loadSecurity(); }
    catch (err) { toast(err.message, true); }
    finally { $('#backupNow').disabled = false; }
  });

  // ---------- Khởi động ----------
  $('#logoutBtn').addEventListener('click', async () => {
    await fetch('/api/auth/logout', { method: 'POST', headers: { 'x-mw-admin': '1' } }).catch(() => {});
    showLogin();
  });

  async function init() {
    try {
      const me = await api('/api/admin/me');
      const p = await api('/api/admin/plans');
      plans = p.plans; graceDays = p.grace_days;
      $('#meEmail').textContent = me.email;
      $('#login').hidden = true;
      $('#mfa').hidden = true;
      $('#app').hidden = false;
      let tab = 'overview';
      try { tab = localStorage.getItem('mw_admin_tab') || 'overview'; } catch {}
      openTab(['overview', 'users', 'logs', 'security'].includes(tab) ? tab : 'overview');
    } catch {
      showAuth();
    }
  }
  init();
})();
