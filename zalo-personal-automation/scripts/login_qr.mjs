#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { Zalo } from 'zca-js';

function arg(name, def = '') {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}

const outPath = path.resolve(arg('out', '../../secrets/zalo-personal-session.json'));
const qrPath = path.resolve(arg('qr', '../../tmp/zalo-qr.png'));
const proxy = arg('proxy', '');

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.mkdirSync(path.dirname(qrPath), { recursive: true });

const options = { selfListen: true, logging: true };
if (proxy) options.proxy = proxy;

const zalo = new Zalo(options);
let loginInfo = null;

console.log(JSON.stringify({ ok: true, event: 'starting_qr_login', qrPath, outPath }, null, 2));

await zalo.loginQR({ qrPath }, (ev) => {
  if (ev.type === 0) {
    const image = ev.data?.image || '';
    if (image) {
      const b64 = image.includes(',') ? image.split(',').pop() : image;
      fs.writeFileSync(qrPath, Buffer.from(b64, 'base64'));
    }
    console.log(JSON.stringify({ ok: true, event: 'qr_generated', qrPath, wroteFile: fs.existsSync(qrPath) }, null, 2));
  } else if (ev.type === 1) {
    console.error(JSON.stringify({ ok: false, event: 'qr_expired' }, null, 2));
    ev.actions.abort();
  } else if (ev.type === 2) {
    console.log(JSON.stringify({ ok: true, event: 'qr_scanned', user: ev.data?.display_name || null }, null, 2));
  } else if (ev.type === 3) {
    console.error(JSON.stringify({ ok: false, event: 'qr_declined' }, null, 2));
    ev.actions.abort();
  } else if (ev.type === 4) {
    loginInfo = {
      cookie: ev.data?.cookie || [],
      imei: ev.data?.imei || '',
      userAgent: ev.data?.userAgent || '',
      proxy,
      savedAt: new Date().toISOString(),
    };
    console.log(JSON.stringify({ ok: true, event: 'got_login_info' }, null, 2));
  }
});

if (!loginInfo || (!loginInfo.cookie?.length && !loginInfo.imei)) {
  throw new Error('Login completed but no cookie/imei captured');
}

fs.writeFileSync(outPath, JSON.stringify(loginInfo, null, 2), { mode: 0o600 });
console.log(JSON.stringify({ ok: true, event: 'session_saved', outPath }, null, 2));
