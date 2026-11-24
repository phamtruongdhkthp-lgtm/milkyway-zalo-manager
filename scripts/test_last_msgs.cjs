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

  const res = await api.getLastMsgsRaw({
    map: { '1429537303475697648': 0 }
  });
  console.log('getLastMsgsRaw res:', typeof res, res ? Object.keys(res) : null);
  if (res) console.log(JSON.stringify(res).slice(0, 300));
  process.exit(0);
}).catch(console.error);
