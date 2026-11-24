#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { Zalo } from 'zca-js';

function arg(name, def = '') {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}

const sessionPath = path.resolve(arg('session', '../../secrets/zalo-personal-session.json'));
const outPath = path.resolve(arg('out', '../../tmp/zalo-unreplied-scan.json'));
const limit = Number(arg('limit', '50'));

const session = JSON.parse(fs.readFileSync(sessionPath, 'utf8'));
const api = await new Zalo({ selfListen: false, logging: false }).login({
  cookie: session.cookie,
  imei: session.imei,
  userAgent: session.userAgent,
});
if (!api) throw new Error('Zalo login failed');

api.custom('getLastMsgsRaw', async ({ utils, props }) => {
  const serviceURL = utils.makeURL(`${api.zpwServiceMap.conversation[0]}/api/preloadconvers/get-last-msgs`);
  const encryptedParams = utils.encodeAES(JSON.stringify({
    threadIdLocalMsgId: JSON.stringify(props.map || {}),
    imei: session.imei,
  }));
  const response = await utils.request(utils.makeURL(serviceURL, {
    params: encryptedParams,
    zpw_ver: 645,
    zpw_type: 30,
    nretry: 0,
  }), { method: 'GET' });
  return utils.resolve(response);
});

const friends = await api.getAllFriends().catch(() => []);
const nameById = Object.fromEntries((friends || []).map(f => [String(f.userId), f.displayName || f.zaloName || String(f.userId)]));
const own = api.getContext().uid;
const first = await api.getLastMsgsRaw({ map: {} });

// Important limitation: with current zca-js session, Zalo returns full content only for messages newer than this Web session/preload state.
const msgs = [...(first.msgs || []), ...(first.groupMsgs || [])]
  .sort((a, b) => Number(b.ts || 0) - Number(a.ts || 0));

const pending = msgs
  .filter(m => String(m.uidFrom) !== '0' && String(m.uidFrom) !== String(own))
  .slice(0, limit)
  .map(m => ({
    time: new Date(Number(m.ts)).toLocaleString('vi-VN', { timeZone: 'Asia/Saigon' }),
    fromId: String(m.uidFrom),
    fromName: nameById[String(m.uidFrom)] || '',
    threadId: String(m.idTo),
    msgId: String(m.msgId),
    msgType: m.msgType,
    content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content),
  }));

const result = {
  ok: true,
  own,
  source: 'zca-js /api/preloadconvers/get-last-msgs',
  limitation: 'Current endpoint returns content mainly for messages newer than current Zalo Web/session preload. For full historical already-read inbox, need Zalo Web authenticated storage/cookie or another endpoint.',
  clearUnreadsCount: first.clearUnreads?.length || 0,
  totalReturnedMessages: msgs.length,
  pending,
};
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
