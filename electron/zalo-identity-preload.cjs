// Preload chạy trong khung chat Zalo Web (webview / cửa sổ riêng) của từng tài khoản,
// TRƯỚC khi mã của chat.zalo.me chạy.
// Nhiệm vụ: đặt đúng mã thiết bị (imei) của phiên đã đăng nhập vào localStorage `sh_z_uuid`.
// Nếu thiếu bước này, Zalo Web tự sinh imei mới -> coi là thiết bị lạ -> bắt quét QR lại
// -> phiên mới đá văng phiên cũ của app.
const { ipcRenderer } = require('electron');

try {
  if (window.location.hostname === 'chat.zalo.me') {
    const identity = ipcRenderer.sendSync('zalo:get-partition-identity');
    const before = window.localStorage.getItem('sh_z_uuid') || '';
    if (identity && identity.imei && before !== identity.imei) {
      window.localStorage.setItem('sh_z_uuid', identity.imei);
    }
    ipcRenderer.send('zalo:identity-log', {
      hasIdentity: Boolean(identity && identity.imei),
      changed: Boolean(identity && identity.imei && before !== identity.imei),
      before: before.slice(-12),
      after: (window.localStorage.getItem('sh_z_uuid') || '').slice(-12)
    });
  }
} catch (e) {
  // Không chặn trang nếu có lỗi
}
