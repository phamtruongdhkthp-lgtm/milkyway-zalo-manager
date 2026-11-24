#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { Zalo, ThreadType } from 'zca-js';

function arg(name, def = '') {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}

const sessionPath = path.resolve(arg('session', '../../secrets/zalo-personal-session.json'));
const threadId = arg('thread-id');
const typeRaw = arg('type', 'user').toLowerCase();
const message = arg('message');
const dryRun = process.argv.includes('--dry-run');

if (!threadId) throw new Error('--thread-id required');
if (!message) throw new Error('--message required');
const threadType = typeRaw === 'group' ? ThreadType.Group : ThreadType.User;

const preview = { threadId, type: typeRaw, message, sessionPath };
if (dryRun) {
  console.log(JSON.stringify({ ok: true, dryRun: true, preview }, null, 2));
  process.exit(0);
}

if (!fs.existsSync(sessionPath)) throw new Error(`session not found: ${sessionPath}`);
const session = JSON.parse(fs.readFileSync(sessionPath, 'utf8'));

const options = { selfListen: false, logging: true };
if (session.proxy) options.proxy = session.proxy;

const zalo = new Zalo(options);
const api = await zalo.login({
  cookie: session.cookie,
  imei: session.imei,
  userAgent: session.userAgent,
});

if (!api) throw new Error('Zalo login failed');
const result = await api.sendMessage({ msg: message }, threadId, threadType);
console.log(JSON.stringify({ ok: true, result }, null, 2));
