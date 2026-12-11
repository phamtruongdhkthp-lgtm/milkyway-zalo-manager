const { contextBridge, ipcRenderer, webUtils } = require('electron');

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
  // Trợ lý AI
  aiGetKb: (uid) => ipcRenderer.invoke('ai:getKb', uid),
  aiSaveKb: (uid, patch) => ipcRenderer.invoke('ai:saveKb', uid, patch),
  aiSummary: () => ipcRenderer.invoke('ai:summary'),
  aiAddImages: (uid, opts) => ipcRenderer.invoke('ai:addImages', uid, opts),
  aiRedescribe: (uid, id) => ipcRenderer.invoke('ai:redescribe', uid, id),
  aiUpdateImage: (uid, id, patch) => ipcRenderer.invoke('ai:updateImage', uid, id, patch),
  aiDeleteImage: (uid, id) => ipcRenderer.invoke('ai:deleteImage', uid, id),
  aiCopyKb: (fromUid, toUid) => ipcRenderer.invoke('ai:copyKb', fromUid, toUid),
  aiTestReply: (uid, history) => ipcRenderer.invoke('ai:testReply', uid, history),
  aiUsage: () => ipcRenderer.invoke('ai:usage'),
  aiImportDocs: (uid, current) => ipcRenderer.invoke('ai:importDocs', uid, current),
  aiGetAuto: (uid) => ipcRenderer.invoke('ai:getAuto', uid),
  relayGet: (uid) => ipcRenderer.invoke('relay:get', uid),
  relaySave: (uid, patch) => ipcRenderer.invoke('relay:save', uid, patch),
  relayLogs: (uid) => ipcRenderer.invoke('relay:logs', uid),
  relayPostAction: (uid, postId, action) => ipcRenderer.invoke('relay:postAction', uid, postId, action),
  relayTestRewrite: (uid, text) => ipcRenderer.invoke('relay:testRewrite', uid, text),
  relayAddPost: (uid, data) => ipcRenderer.invoke('relay:addPost', uid, data),
  relayPickMedia: () => ipcRenderer.invoke('relay:pickMedia'),
  relayFileInfo: (paths) => ipcRenderer.invoke('relay:fileInfo', paths),
  // Kéo thả file vào cửa sổ: lấy đường dẫn thật của file (Electron mới không còn File.path)
  pathForFile: (file) => { try { return webUtils.getPathForFile(file) || ''; } catch { return ''; } },
  relaySetActive: (uid, ids, active) => ipcRenderer.invoke('relay:setActive', uid, ids, active),
  relaySetTargets: (uid, postId, targets) => ipcRenderer.invoke('relay:setTargets', uid, postId, targets),
  relayPullRecent: (uid, hours) => ipcRenderer.invoke('relay:pullRecent', uid, hours),
  onRelayUpdate: (cb) => { const h = (_e, d) => cb(d); ipcRenderer.on('relay:update', h); return () => ipcRenderer.removeListener('relay:update', h); },
  keepAliveGet: () => ipcRenderer.invoke('keepalive:get'),
  keepAliveSave: (patch) => ipcRenderer.invoke('keepalive:save', patch),
  keepAliveRunNow: (uid) => ipcRenderer.invoke('keepalive:runNow', uid),
  onSessionHealth: (cb) => { const h = (_e, d) => cb(d); ipcRenderer.on('zalo:session-health', h); return () => ipcRenderer.removeListener('zalo:session-health', h); },
  bookingGet: (uid) => ipcRenderer.invoke('booking:get', uid),
  bookingSet: (uid, patch) => ipcRenderer.invoke('booking:set', uid, patch),
  bookingRefresh: (uid) => ipcRenderer.invoke('booking:refresh', uid),
  bookingFriends: (uid) => ipcRenderer.invoke('booking:friends', uid),
  bookingDeposits: (uid) => ipcRenderer.invoke('booking:deposits', uid),
  sheetSyncGet: () => ipcRenderer.invoke('sheetsync:get'),
  sheetSyncSet: (p) => ipcRenderer.invoke('sheetsync:set', p),
  sheetSyncAdd: (p) => ipcRenderer.invoke('sheetsync:add', p),
  sheetSyncUpdate: (id, p) => ipcRenderer.invoke('sheetsync:update', id, p),
  sheetSyncRemove: (id) => ipcRenderer.invoke('sheetsync:remove', id),
  sheetSyncPreview: (id, recipe) => ipcRenderer.invoke('sheetsync:preview', id, recipe),
  sheetSyncLearn: (id, hint) => ipcRenderer.invoke('sheetsync:learn', id, hint),
  sheetSyncUse: (id, recipe) => ipcRenderer.invoke('sheetsync:use', id, recipe),
  sheetSyncSync: (id) => ipcRenderer.invoke('sheetsync:sync', id),
  sheetSyncOpen: () => ipcRenderer.invoke('sheetsync:open'),
  sheetSyncOpenSheet: () => ipcRenderer.invoke('sheetsync:openSheet'),
  onSheetSyncUpdate: (cb) => { const h = (_e, d) => cb(d); ipcRenderer.on('sheetsync:update', h); return () => ipcRenderer.removeListener('sheetsync:update', h); },
  mediaGet: (uid) => ipcRenderer.invoke('media:get', uid),
  mediaSet: (uid, patch) => ipcRenderer.invoke('media:set', uid, patch),
  mediaSync: (uid) => ipcRenderer.invoke('media:sync', uid),
  mediaPickDir: (uid) => ipcRenderer.invoke('media:pickDir', uid),
  mediaOpenDir: (uid) => ipcRenderer.invoke('media:openDir', uid),
  mediaTestSend: (uid, albumId) => ipcRenderer.invoke('media:testSend', uid, albumId),
  onMediaUpdate: (cb) => { const h = (_e, d) => cb(d); ipcRenderer.on('media:update', h); return () => ipcRenderer.removeListener('media:update', h); },
  aiSetAuto: (uid, patch) => ipcRenderer.invoke('ai:setAuto', uid, patch),
  aiZaloLabels: (uid) => ipcRenderer.invoke('ai:zaloLabels', uid),
  aiTagPastCustomers: (uid) => ipcRenderer.invoke('ai:tagPastCustomers', uid),
  aiAutoLogs: (opts) => ipcRenderer.invoke('ai:autoLogs', opts),
  aiHandoffs: (opts) => ipcRenderer.invoke('ai:handoffs', opts),
  aiResolveHandoff: (id) => ipcRenderer.invoke('ai:resolveHandoff', id),
  aiResumeThread: (uid, threadId) => ipcRenderer.invoke('ai:resumeThread', uid, threadId),
  aiSaveFaq: (uid, q, a) => ipcRenderer.invoke('ai:saveFaq', uid, q, a),
  aiProfiles: (uid) => ipcRenderer.invoke('ai:profiles', uid),
  aiSaveProfile: (uid, threadId, text) => ipcRenderer.invoke('ai:saveProfile', uid, threadId, text),
  aiRefreshProfile: (uid, threadId) => ipcRenderer.invoke('ai:refreshProfile', uid, threadId),
  aiHistory: (uid, threadId) => ipcRenderer.invoke('ai:history', uid, threadId),
  onAiAuto: (callback) => {
    const subs = ['ai:auto-log', 'ai:auto-handoff', 'ai:open-handoffs'].map(ch => {
      const listener = (event, data) => callback(ch, data);
      ipcRenderer.on(ch, listener);
      return () => ipcRenderer.removeListener(ch, listener);
    });
    return () => subs.forEach(f => f());
  },
  onAiProgress: (callback) => {
    const listener = (event, data) => callback(data);
    ipcRenderer.on('ai:progress', listener);
    return () => ipcRenderer.removeListener('ai:progress', listener);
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
  checkFiles: (paths) => ipcRenderer.invoke('files:check', paths),
  keepFiles: (paths) => ipcRenderer.invoke('files:keep', paths),
  zaloWebActivity: () => ipcRenderer.invoke('zaloweb:activity'),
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
