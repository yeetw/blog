import adminPage from './admin.html';

const pageSize = 20;
const json = (data, status = 200) => Response.json(data, { status });
const error = (message, status = 400) => json({ error: message }, status);

async function readForm(request) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/json') return null;
  // Limit bytes even for requests that do not specify a Content-Length.
  if (!request.body || Number(request.headers.get('Content-Length')) > 8192) return null;
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  for await (const chunk of request.body) {
    size += chunk.byteLength;
    if (size > 8192) return null;
    text += decoder.decode(chunk, { stream: true });
  }
  try {
    return JSON.parse(text + decoder.decode());
  } catch {
    return null;
  }
}

function hasAdminToken(env) {
  const token = env.ADMIN_TOKEN;
  if (typeof token !== 'string') return false;
  return token.length >= 32 || (
    env.LOCAL_PREVIEW === '1' && env.BLOG_ORIGIN?.startsWith('http://') && /^\d{4}$/.test(token)
  );
}

function authorized(request, env) {
  if (!hasAdminToken(env)) return false;
  const encode = value => new TextEncoder().encode(value);
  const actual = encode(request.headers.get('Authorization') || '');
  const expected = encode('Bearer ' + env.ADMIN_TOKEN);
  return actual.length === expected.length && crypto.subtle.timingSafeEqual(actual, expected);
}

async function listComments(db, url, post) {
  const before = Number(url.searchParams.get('before') ?? Number.MAX_SAFE_INTEGER);
  if (!Number.isSafeInteger(before) || before < 1) return error('無效的頁碼。');
  const query = post
    ? db.prepare(`SELECT id, nickname, message, created, reply, replied FROM comments
        WHERE post = ? AND approved = 1 AND id < ? ORDER BY id DESC LIMIT ?`)
        .bind(post, before, pageSize + 1)
    : db.prepare('SELECT * FROM comments WHERE id < ? ORDER BY id DESC LIMIT ?')
        .bind(before, pageSize + 1);
  const { results } = await query.all();
  const comments = results.slice(0, pageSize);
  return json({ comments, next: results.length > pageSize ? comments.at(-1).id : null });
}

async function publicComments(request, url, env) {
  const post = url.searchParams.get('post');
  if (!post || post.length > 300 || !/^\/[\p{L}\p{M}\p{N}_.%-]+\/$/u.test(post)) {
    return error('無效的文章網址。');
  }
  if (request.method === 'GET') return listComments(env.DB, url, post);
  if (request.method !== 'POST') return error('不支援此操作。', 405);
  if (request.headers.get('Origin') !== env.BLOG_ORIGIN) return error('來源不符。', 403);
  if (!hasAdminToken(env)) return error('留言功能尚未開放。', 503);

  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  if (!(await env.LIMITER.limit({ key: 'comment:' + ip })).success) {
    return error('留言太頻繁，請稍等一分鐘再試。', 429);
  }
  const form = await readForm(request);
  if (!form || form.website || typeof form.message !== 'string' || typeof form.nickname !== 'string') {
    return error('留言格式不正確。');
  }
  const message = form.message.trim();
  const nickname = form.nickname.trim();
  if (!message || message.length > 1000) return error('留言請填 1 至 1000 個字。');
  if (nickname.length > 40 || /[\r\n]/.test(nickname)) return error('暱稱請在 40 個字以內。');

  // Keep unpublished entries from the previous version private.
  await env.DB.prepare('INSERT INTO comments (post, nickname, message, created, approved) VALUES (?, ?, ?, ?, 1)')
    .bind(post, nickname, message, new Date().toISOString()).run();
  return json({ published: true }, 201);
}

async function adminComments(request, url, env) {
  if (!authorized(request, env)) {
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    if (!(await env.LIMITER.limit({ key: 'auth:' + ip })).success) return error('請稍後再試。', 429);
    return error('管理密碼不正確。', 401);
  }
  if (request.method === 'GET' && url.pathname === '/admin/comments') return listComments(env.DB, url);
  const id = Number(url.pathname.match(/^\/admin\/comments\/(\d+)$/)?.[1]);
  if (request.method !== 'POST' || !Number.isSafeInteger(id)) return error('找不到此操作。', 404);
  const form = await readForm(request);
  if (form?.action !== 'delete') return error('無效的管理操作。');
  const { meta } = await env.DB.prepare('DELETE FROM comments WHERE id = ?').bind(id).run();
  return meta.changes ? json({ ok: true }) : error('找不到此留言。', 404);
}

async function route(request, url, env) {
  if (url.pathname === '/comments') {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204 });
    return publicComments(request, url, env);
  }
  if (url.pathname === '/admin' && request.method === 'GET') {
    return new Response(adminPage, { headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
    } });
  }
  if (url.pathname.startsWith('/admin/')) return adminComments(request, url, env);
  return error('找不到網頁。', 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    let response;
    try {
      response = await route(request, url, env);
    } catch {
      response = error('留言服務暫時無法使用，請稍後再試。', 503);
    }
    response.headers.set('Cache-Control', 'no-store');
    response.headers.set('X-Content-Type-Options', 'nosniff');
    if (url.pathname === '/comments') {
      response.headers.set('Access-Control-Allow-Origin', env.BLOG_ORIGIN);
      response.headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      response.headers.set('Access-Control-Allow-Headers', 'Content-Type');
    }
    return response;
  }
};
