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
  console.log('Login success!');
  const all = await api.getAllGroups();
  const groupIds = Object.keys(all?.gridVerMap || {});
  console.log('Total groupIds:', groupIds.length);

  for (const gid of groupIds) {
    const info = await api.getGroupInfo(gid);
    const g = info?.gridInfoMap?.[gid];
    console.log(`\n=== GROUP: ${g?.name} (${gid}) ===`);
    console.log(`TotalMember: ${g?.totalMember} | lockViewMember: ${g?.setting?.lockViewMember}`);
    console.log(`memVerList count: ${(g?.memVerList || []).length}`);
    console.log(`adminIds:`, g?.adminIds);
    console.log(`creatorId:`, g?.creatorId);

    try {
      const hist = await api.getGroupChatHistory(gid, 50);
      const msgs = hist?.groupMsgs || [];
      console.log(`Chat history msgs count: ${msgs.length}`);
      const members = new Map();
      for (const m of msgs) {
        const d = m.data || m;
        if (d.uidFrom && d.uidFrom !== '0') {
          members.set(d.uidFrom, {
            uid: d.uidFrom,
            name: d.dName,
            msg: typeof d.content === 'string' ? d.content.slice(0, 30) : '[attachment]'
          });
        }
      }
      console.log(`Unique members from chat history: ${members.size}`);
      for (const [uid, m] of members) {
        console.log(` - UID: ${uid} | Name: ${m.name} | Last Msg: ${m.msg}`);
      }
    } catch (e) {
      console.log(`History error:`, e.message);
    }
  }
  process.exit(0);
}).catch(console.error);
