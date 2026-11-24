# Setup

This skill automates a personal Zalo account through unofficial `zca-js` / Zalo Web session flow.

## Safety

- No official Zalo OA API.
- Session cookies are sensitive. Store only locally in `secrets/zalo-personal-session.json`.
- Do not export/share session JSON, cookies, message DB, or `data/` from a real machine.
- Ask user before any real outbound Zalo send unless recipient/content are explicitly provided.

## Install

```bash
cd skills/zalo-personal-automation
npm install
```

## Login by QR

```bash
node scripts/login_qr.mjs \
  --out ../../secrets/zalo-personal-session.json \
  --qr ../../tmp/zalo-qr.png
```

Send the QR image to the owner and let them scan. Keep resulting session file private.

## Send a message

```bash
node scripts/send_message.mjs \
  --session ../../secrets/zalo-personal-session.json \
  --thread-id '<UID_OR_GROUP_ID>' \
  --type user \
  --message 'Nội dung'
```

Use `--type group` for groups.

## Silent realtime listener + local DB

Default listener is silent. It writes incoming realtime events only to local files:

```bash
node scripts/listen_incoming.mjs \
  --session ../../secrets/zalo-personal-session.json \
  --db-dir ../../data/zalo-personal
```

Files written:

```text
data/zalo-personal/messages.ndjson
data/zalo-personal/state.json
data/zalo-personal/contacts.json
```

To notify Telegram explicitly, start with `--notify --notify-target <telegram_chat_id>`. Default is **no notification**.

## Scan unread marks

```bash
node scripts/scan_unreplied_zca.mjs \
  --session ../../secrets/zalo-personal-session.json \
  --out ../../tmp/zalo-unread-scan.json
```

`getUnreadMark()` can identify unread threads, but may not retrieve historical content that arrived before listener was running. New realtime messages while listener runs are captured with content.
