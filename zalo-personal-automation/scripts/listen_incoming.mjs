#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Zalo } from 'zca-js';

function arg(name, def = '') {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}

const sessionPath = path.resolve(arg('session', '../../secrets/zalo-personal-session.json'));
const dbDir = path.resolve(arg('db-dir', '../../data/zalo-personal'));
const notifyTarget = arg('notify-target', '7339459957'); // used only with --notify
const notify = process.argv.includes('--notify');

fs.mkdirSync(dbDir, { recursive: true });
const messagesFile = path.join(dbDir, 'messages.ndjson');
const stateFile = path.join(dbDir, 'state.json');
const contactsFile = path.join(dbDir, 'contacts.json');

const session = JSON.parse(fs.readFileSync(sessionPath, 'utf8'));
const api = await new Zalo({ selfListen: false, logging: true }).login({
  cookie: session.cookie,
  imei: session.imei,
  userAgent: session.userAgent,
});
if (!api) throw new Error('Zalo login failed');

let friends = [];
try { friends = await api.getAllFriends(); } catch {}
const nameById = Object.fromEntries((friends || []).map(f => [String(f.userId), f.displayName || f.zaloName || String(f.userId)]));
fs.writeFileSync(contactsFile, JSON.stringify({ updatedAt: new Date().toISOString(), friends }, null, 2));

function normalizeMessage(m) {
  const data = m?.data || m || {};
  const threadId = String(m?.threadId || data.idTo || data.uidFrom || data.userId || '');
  const senderId = String(m?.senderId || data.uidFrom || data.fromUid || '');
  const msgId = String(data.msgId || m?.msgId || '');
  const cliMsgId = String(data.cliMsgId || m?.cliMsgId || '');
  let content = data.content ?? m?.content ?? data.msg ?? '';
  if (typeof content !== 'string') content = JSON.stringify(content);
  return {
    receivedAt: new Date().toISOString(),
    threadId,
    senderId,
    senderName: nameById[senderId] || nameById[threadId] || '',
    msgId,
    cliMsgId,
    content,
    raw: m,
  };
}

function notifyTelegram(row) {
  if (!notify || !row.content) return;
  const text = `Zalo mới từ ${row.senderName || row.senderId || row.threadId}:\n${row.content}`;
  const child = spawn('openclaw', ['message', 'send', '--channel', 'telegram', '--target', notifyTarget, '--message', text], { stdio: 'ignore', detached: true });
  child.unref();
}

api.listener.onConnected(() => {
  const state = { status: 'connected', startedAt: new Date().toISOString(), self: api.getContext().uid };
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
  console.log(JSON.stringify(state));
});

api.listener.onMessage((m) => {
  const row = normalizeMessage(m);
  fs.appendFileSync(messagesFile, JSON.stringify(row) + '\n');
  console.log(JSON.stringify({ event: 'message', threadId: row.threadId, senderId: row.senderId, senderName: row.senderName, msgId: row.msgId, content: row.content }));
  notifyTelegram(row);
});

api.listener.onError((e) => {
  const row = { status: 'error', at: new Date().toISOString(), error: e?.message || String(e) };
  fs.writeFileSync(stateFile, JSON.stringify(row, null, 2));
  console.error(JSON.stringify(row));
});

api.listener.onClosed((code, reason) => {
  const row = { status: 'closed', at: new Date().toISOString(), code, reason };
  fs.writeFileSync(stateFile, JSON.stringify(row, null, 2));
  console.log(JSON.stringify(row));
});

api.listener.start({ retryOnClose: true });
