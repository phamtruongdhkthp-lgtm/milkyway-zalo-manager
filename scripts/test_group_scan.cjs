const fs = require('fs');
const path = require('path');
const sessionFile = path.join(__dirname, '../secrets/zalo_sessions/session_615052131809293231.json');
const data = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
const { Zalo } = require('zca-js');

async function test() {
  const zalo = new Zalo({ cookie: data.cookie, imei: data.imei, userAgent: data.userAgent });
  const api = await zalo.login();
  console.log('Login success for UID:', api.getContext().uid);

  const groupsRes = await api.getAllGroups();
  const groups = groupsRes?.gridInfoMap || {};
  console.log('Total groups found:', Object.keys(groups).length);

  for (const [gid, g] of Object.entries(groups)) {
    console.log('----------------------------------------------------');
    console.log(`GroupID: ${gid}`);
    console.log(`Name: ${g.name}`);
    console.log(`TotalMember: ${g.totalMember}`);
    console.log(`memVerList length: ${(g.memVerList || []).length}`);
    console.log(`adminIds:`, g.adminIds);
    console.log(`creatorId:`, g.creatorId);

    // Test getGroupChatHistory
    try {
      const history = await api.getGroupChatHistory(gid, 50);
      const msgs = history?.groupMsgs || [];
      console.log(`Chat History messages count: ${msgs.length}`);
      
      const senders = new Set();
      msgs.forEach(m => {
        const d = m.data || m;
        if (d.uidFrom && d.uidFrom !== '0') senders.add(`${d.uidFrom} (${d.dName})`);
      });
      console.log(`Unique senders in chat history:`, Array.from(senders));
    } catch (e) {
      console.log(`Error getGroupChatHistory for ${gid}:`, e.message);
    }
  }
}

test().catch(console.error);
