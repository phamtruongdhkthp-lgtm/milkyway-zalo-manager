const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  // Bản quyền
  licenseGet: () => ipcRenderer.invoke('license:get'),
  licenseLogin: () => ipcRenderer.invoke('license:login'),
  licenseCancel: () => ipcRenderer.invoke('license:cancel'),
  licenseRefresh: () => ipcRenderer.invoke('license:refresh'),
  licenseLogout: () => ipcRenderer.invoke('license:logout'),
  onLicenseChanged: (callback) => {
    const listener = (event, data) => callback(data);
    ipcRenderer.on('license:changed', listener);
    return () => ipcRenderer.removeListener('license:changed', listener);
  },
  // Cập nhật app
  updateGet: () => ipcRenderer.invoke('update:get'),
  updateCheck: () => ipcRenderer.invoke('update:check'),
  updateDownload: () => ipcRenderer.invoke('update:download'),
  updateCancel: () => ipcRenderer.invoke('update:cancel'),
  updateInstall: () => ipcRenderer.invoke('update:install'),
  onUpdateChanged: (callback) => {
    const listener = (event, data) => callback(data);
    ipcRenderer.on('update:changed', listener);
    return () => ipcRenderer.removeListener('update:changed', listener);
  },
  getBrowserStatus: () => ipcRenderer.invoke('system:status'),
  openExternal: (url) => ipcRenderer.invoke('system:openExternal', url),
  startQrLogin: (options) => ipcRenderer.invoke('zalo:startQrLogin', options),
  cancelQrLogin: () => ipcRenderer.invoke('zalo:cancelQrLogin'),
  refreshQrCode: () => ipcRenderer.invoke('zalo:refreshQrCode'),
  onQrCodeUpdate: (callback) => {
    const listener = (event, data) => callback(data);
    ipcRenderer.on('zalo:qr-code-update', listener);
    return () => ipcRenderer.removeListener('zalo:qr-code-update', listener);
  },
  onQrLoginSuccess: (callback) => {
    const listener = (event, data) => callback(data);
    ipcRenderer.on('zalo:qr-login-success', listener);
    return () => ipcRenderer.removeListener('zalo:qr-login-success', listener);
  },
  onQrLoginExpired: (callback) => {
    const listener = (event, data) => callback(data);
    ipcRenderer.on('zalo:qr-login-expired', listener);
    return () => ipcRenderer.removeListener('zalo:qr-login-expired', listener);
  },
  onQrScanned: (callback) => {
    const listener = (event, data) => callback(data);
    ipcRenderer.on('zalo:qr-scanned', listener);
    return () => ipcRenderer.removeListener('zalo:qr-scanned', listener);
  },
  getConversations: (accountId) => ipcRenderer.invoke('zalo:getConversations', accountId),
  sendMessage: (data) => ipcRenderer.invoke('zalo:sendMessage', data),
  onIncomingMessage: (callback) => {
    const listener = (event, data) => callback(data);
    ipcRenderer.on('zalo:incoming-message', listener);
    return () => ipcRenderer.removeListener('zalo:incoming-message', listener);
  },
  onUnreadUpdate: (callback) => {
    const listener = (event, data) => callback(data);
    ipcRenderer.on('zalo:unread-update', listener);
    return () => ipcRenderer.removeListener('zalo:unread-update', listener);
  },
  reportWebUnread: (data) => ipcRenderer.invoke('zalo:reportWebUnread', data),
  getAccounts: () => ipcRenderer.invoke('zalo:getAccounts'),
  getFriends: (accountId) => ipcRenderer.invoke('zalo:getFriends', accountId),
  saveAccount: (account) => ipcRenderer.invoke('zalo:saveAccount', account),
  deleteAccount: (accountId) => ipcRenderer.invoke('zalo:deleteAccount', accountId),
  checkSession: (accountId) => ipcRenderer.invoke('zalo:checkSession', accountId),
  syncAccountProfile: (accountId) => ipcRenderer.invoke('zalo:syncAccountProfile', accountId),
  pickAttachments: () => ipcRenderer.invoke('dialog:pickAttachments'),
  sendFriendRequest: (options) => ipcRenderer.invoke('zalo:sendFriendRequest', options),
  sendCampaignMessage: (options) => ipcRenderer.invoke('zalo:sendCampaignMessage', options),
  lookupSentLedger: (items) => ipcRenderer.invoke('ledger:lookup', items),
  getRealGroups: (accountId) => ipcRenderer.invoke('zalo:getRealGroups', accountId),
  scanGroupLink: (options) => ipcRenderer.invoke('zalo:scanGroupLink', options),
  scanGroupMembers: (options) => ipcRenderer.invoke('zalo:scanGroupMembers', options),
  openZaloWebWindow: (options) => ipcRenderer.invoke('zalo:openWebWindow', options),
  preparePartition: (options) => ipcRenderer.invoke('zalo:preparePartition', options),
  saveLiveSession: (options) => ipcRenderer.invoke('zalo:saveLiveSession', options),
  // Lưu dữ liệu ra file, sao lưu, nhật ký hoạt động
  saveStore: (key, value) => ipcRenderer.invoke('store:save', { key, value }),
  loadStoreAll: () => ipcRenderer.invoke('store:loadAll'),
  appendActivityLog: (line) => ipcRenderer.invoke('log:appendActivity', line),
  saveBackup: (json, auto) => ipcRenderer.invoke('backup:save', { json, auto }),
  listBackups: () => ipcRenderer.invoke('backup:list'),
  readBackup: (name) => ipcRenderer.invoke('backup:read', name),
  pickBackupFile: () => ipcRenderer.invoke('backup:pickFile'),
  openBackupFolder: () => ipcRenderer.invoke('backup:openFolder'),
  getAppInfo: () => ipcRenderer.invoke('system:appInfo'),
  getAutoStart: () => ipcRenderer.invoke('system:getAutoStart'),
  setAutoStart: (enabled) => ipcRenderer.invoke('system:setAutoStart', enabled),
  getMinimizeToTray: () => ipcRenderer.invoke('system:getMinimizeToTray'),
  setMinimizeToTray: (enabled) => ipcRenderer.invoke('system:setMinimizeToTray', enabled),
  onSystemSettingsChanged: (callback) => {
    const listener = (_e, data) => callback(data);
    ipcRenderer.on('system:settings-changed', listener);
    return () => ipcRenderer.removeListener('system:settings-changed', listener);
  },
  quitApp: () => ipcRenderer.invoke('system:quitApp')
});
