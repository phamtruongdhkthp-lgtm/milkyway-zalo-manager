---
name: zalo-personal-automation
description: Automate personal Zalo through the unofficial zca-js/Zalo Web approach, inspired by ChickenAI/zalo-node. Use when user asks to install, set up, log in, send personal Zalo messages, send Zalo group messages, or evaluate Zalo personal automation. Requires QR login/cookie credentials and explicit confirmation before any real send.
---

# Zalo Personal Automation

Automate personal Zalo using the unofficial Zalo Web/session method from `zca-js`, same core library used by `ChickenAI/zalo-node`.

## Safety

- This is **not official Zalo OA API**.
- It uses Zalo Web/session cookies (`cookie`, `imei`, `userAgent`).
- It may violate Zalo policy and can risk account restriction/lock.
- Never expose session JSON in chat.
- Never send a real Zalo message without explicit user confirmation of recipient/thread, content, and whether it is user/group.
- Keep credentials in `secrets/zalo-personal-session.json` or another local secret path only.

## Repo finding

`https://github.com/ChickenAI/zalo-node` is installable. It is an n8n community-node package named `n8n-nodes-zalo-tools`, depends on `zca-js@^2.1.2`, and supports:

- QR login
- send message
- user/friend operations
- group operations
- message/friend triggers

The repo warns usage may violate Zalo policy and can disable account.

## Local setup

Install dependencies for this skill:

```bash
cd skills/zalo-personal-automation
npm install
```

QR login:

```bash
node scripts/login_qr.mjs --out ../../secrets/zalo-personal-session.json --qr ../../tmp/zalo-qr.png
```

Send text message after user approval:

```bash
node scripts/send_message.mjs \
  --session ../../secrets/zalo-personal-session.json \
  --thread-id '<zalo_user_or_group_id>' \
  --type user \
  --message 'Nội dung'
```

`--type` values:
- `user`
- `group`

## Workflow

1. Confirm user understands unofficial/session risk.
2. Run QR login and let user scan QR on phone.
3. Save local session JSON.
4. Test login by sending only after explicit confirmation.
5. For group/friend/listener features, inspect `zca-js` and add scripts incrementally; do not overbuild first.

## When to prefer n8n package

If user wants visual workflows in n8n, install `n8n-nodes-zalo-tools` in n8n Community Nodes. If user wants OpenClaw direct scripting, use this skill.
