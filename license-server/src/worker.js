// Điểm vào Cloudflare Worker: /api/* -> API bản quyền, /download -> tải bản app mới nhất,
// còn lại -> trang quản trị tĩnh (thư mục public)
import { onRequest, scheduledBackup } from './api.js';
import { clientIp, limited, tooMany } from './security.js';

// Ghép các phần exe (public/dl/<ver>/pN.bin) thành một file tải về
async function download(request, env) {
  const base = new URL(request.url);
  const mres = await env.ASSETS.fetch(new URL('/dl/latest.json', base));
  if (!mres.ok) return new Response('Chưa có bản tải về.', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  const m = await mres.json();

  const headers = {
    'content-type': 'application/octet-stream',
    'content-length': String(m.size),
    'content-disposition': `attachment; filename="${m.name.replace(/[^\w.\- ]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(m.name)}`,
    'cache-control': 'no-store',
    'x-content-sha256': m.sha256,
  };
  if (request.method === 'HEAD') return new Response(null, { headers });

  const { readable, writable } = new FixedLengthStream(m.size);
  (async () => {
    try {
      for (const p of m.parts) {
        const r = await env.ASSETS.fetch(new URL(p, base));
        if (!r.ok || !r.body) throw new Error('missing part ' + p);
        await r.body.pipeTo(writable, { preventClose: true });
      }
      await writable.close();
    } catch (e) {
      await writable.abort(e);
    }
  })();
  return new Response(readable, { headers });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) return onRequest({ request, env, ctx });
    if (url.pathname === '/download' || url.pathname === '/download/') {
      if (await limited(env.RL_AUTH, 'dl:' + clientIp(request))) return tooMany();
      return download(request, env);
    }
    return env.ASSETS.fetch(request);
  },
  // Sao lưu cơ sở dữ liệu khách hàng mỗi tuần
  async scheduled(event, env, ctx) {
    ctx.waitUntil(scheduledBackup(env));
  },
};
