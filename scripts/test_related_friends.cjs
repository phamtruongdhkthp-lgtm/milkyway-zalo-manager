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
  try {
    const rel = await api.getRelatedFriendGroup('1429537303475697648');
    console.log('getRelatedFriendGroup:', rel);
  } catch (e) {
    console.log('getRelatedFriendGroup error:', e.message);
  }
  process.exit(0);
}).catch(console.error);
