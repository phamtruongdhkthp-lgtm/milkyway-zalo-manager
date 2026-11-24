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
  const uids = [
    '3521712611165445625',
    '1113374691806842453',
    '8197806265661573090',
    '7218282087720860170',
    '2355575090541552278',
    '2695029179387130176',
    '4152945341264292228',
    '2742473812067670825',
    '6905361993991977458'
  ];

  try {
    const memInfo = await api.getGroupMembersInfo(uids);
    console.log('getGroupMembersInfo profiles:', memInfo?.profiles ? Object.keys(memInfo.profiles).length : null);
    if (memInfo?.profiles) {
      for (const [uid, prof] of Object.entries(memInfo.profiles)) {
        console.log(`Member: ${uid} -> ${prof.displayName} (${prof.zaloName}) | Avatar: ${prof.avatar?.slice(0, 35)}...`);
      }
    }
  } catch (e) {
    console.log('getGroupMembersInfo error:', e.message);
  }

  try {
    const userRes = await api.getUserInfo(uids);
    console.log('getUserInfo profiles:', userRes?.changed_profiles ? Object.keys(userRes.changed_profiles).length : null);
    if (userRes?.changed_profiles) {
      for (const [uid, prof] of Object.entries(userRes.changed_profiles)) {
        console.log(`User: ${uid} -> ${prof.displayName} | Phone: ${prof.phoneNumber}`);
      }
    }
  } catch (e) {
    console.log('getUserInfo error:', e.message);
  }

  process.exit(0);
}).catch(console.error);
