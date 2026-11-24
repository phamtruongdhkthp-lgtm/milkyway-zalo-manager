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
  api.custom('getGroupHistoryCM', async ({ utils, props }) => {
    const baseUrl = api.zpwServiceMap.group_cloud_message ? api.zpwServiceMap.group_cloud_message[0] : 'https://tt-group-cm.chat.zalo.me';
    const serviceURL = utils.makeURL(`${baseUrl}/api/group/history`);
    const params = { grid: props.groupId, count: props.count || 50 };
    const encryptedParams = utils.encodeAES(JSON.stringify(params));
    const response = await utils.request(utils.makeURL(serviceURL, { params: encryptedParams }), { method: 'GET' });
    return utils.resolve(response, (res) => res.data);
  });

  try {
    const res = await api.getGroupHistoryCM({ groupId: '1429537303475697648', count: 50 });
    console.log('Result CM SUCCESS:', typeof res, res ? Object.keys(res) : null);
    if (res?.groupMsgs) {
      console.log('Found msgs count:', res.groupMsgs.length);
    }
  } catch (e) {
    console.log('CM Error:', e.message);
  }

  process.exit(0);
}).catch(console.error);
