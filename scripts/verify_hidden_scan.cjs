const fs = require('fs');
const path = require('path');
const sessionFile = path.join(__dirname, '../secrets/zalo_sessions/session_615052131809293231.json');
const sessionData = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
const { Zalo } = require('zca-js');
const zalo = new Zalo({ selfListen: false, logging: false });

zalo.login({
  cookie: sessionData.cookie,
  imei: sessionData.imei,
  userAgent: sessionData.userAgent
}).then(async (api) => {
  const groupId = '1429537303475697648';
  const info = await api.getGroupInfo(groupId).catch(() => null);
  const g = info?.gridInfoMap?.[groupId];
  console.log(`Nhóm: ${g?.name} (Total: ${g?.totalMember})`);

  const discoveredMap = new Map();

  // 1. memVerList
  if (Array.isArray(g.memVerList)) {
    for (const m of g.memVerList) {
      const uid = String(m).split('_')[0];
      if (uid && uid !== '0') discoveredMap.set(uid, { role: 'member', method: 'admin_roster' });
    }
  }

  // 2. Creator & Admins
  if (g.creatorId) discoveredMap.set(String(g.creatorId), { role: 'admin', method: 'admin_roster' });
  if (Array.isArray(g.adminIds)) {
    for (const a of g.adminIds) discoveredMap.set(String(a), { role: 'deputy', method: 'admin_roster' });
  }

  // 3. getLastMsgsRaw
  api.custom('getLastMsgsRaw', async ({ utils, props }) => {
    const serviceURL = utils.makeURL(`${api.zpwServiceMap.conversation[0]}/api/preloadconvers/get-last-msgs`);
    const encryptedParams = utils.encodeAES(JSON.stringify({
      threadIdLocalMsgId: JSON.stringify(props.map || {}),
      imei: api.getContext()?.imei || '',
    }));
    const response = await utils.request(utils.makeURL(serviceURL, {
      params: encryptedParams,
      zpw_ver: 645,
      zpw_type: 30,
    }), { method: 'GET' });
    return utils.resolve(response, (res) => res.data);
  });

  const lastMsgsRes = await api.getLastMsgsRaw({ map: { [groupId]: 0 } });
  const msgs = [...(lastMsgsRes?.groupMsgs || []), ...(lastMsgsRes?.msgs || [])];
  console.log(`Tìm thấy ${msgs.length} tin nhắn trong nhóm.`);

  for (const m of msgs) {
    if (m.uidFrom && m.uidFrom !== '0') {
      discoveredMap.set(String(m.uidFrom), {
        role: 'member',
        method: 'message_history',
        snippet: typeof m.content === 'string' ? m.content.slice(0, 40) : '[attachment]'
      });
    }
  }

  console.log(`Tổng số UID bóc tách được: ${discoveredMap.size}`);

  const allUids = Array.from(discoveredMap.keys());
  const memInfo = await api.getGroupMembersInfo(allUids);
  console.log(`\n=== DANH SÁCH THÀNH VIÊN NHÓM ẨN BÓC TÁCH ĐƯỢC (${allUids.length} người) ===`);
  for (const uid of allUids) {
    const prof = memInfo?.profiles?.[uid] || {};
    const d = discoveredMap.get(uid);
    console.log(`- ${prof.displayName || uid} [${d.role}] (Nguồn: ${d.method}) | Snippet: ${d.snippet || '-'}`);
  }

  process.exit(0);
}).catch(console.error);
