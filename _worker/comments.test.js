import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

const origin = 'https://blog.example.org';
const token = crypto.randomUUID();
const options = (overrides = {}) => convertV4MiniflareOptions({
  compatibilityDate: '2026-01-01',
  modules: [
    { type: 'ESModule', path: 'src/index.js' },
    { type: 'Text', path: 'src/admin.html' }
  ],
  bindings: { BLOG_ORIGIN: origin, ADMIN_TOKEN: token, ...overrides },
  d1Databases: ['DB'],
  ratelimits: { LIMITER: { namespace_id: '2401', simple: { limit: 5, period: 60 } } }
});
let worker, db;
beforeEach(async () => {
  worker = new Miniflare(options());
  db = await worker.getD1Database('DB');
  const migration = await readFile('migrations/0001_comments.sql', 'utf8');
  const statements = migration.split(';').map(sql => sql.trim()).filter(Boolean);
  await db.batch(statements.map(sql => db.prepare(sql)));
});
afterEach(() => worker.dispose());

const api = (path, body, headers = {}) => worker.dispatchFetch('https://api.example.org' + path, {
  method: body ? 'POST' : 'GET',
  headers: { Origin: origin, 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(body)
});
const admin = (path, body) => api('/admin/' + path, body, { Authorization: 'Bearer ' + token });
const page = '/comments?post=/ipass-money/';
const visitor = { nickname: '', message: ' 留言測試 ' };

test('A four-digit PIN only works in an explicitly enabled HTTP preview', async () => {
  const pin = '0123';
  const preview = 'http://192.168.1.2:4001';
  const login = () => api('/admin/comments', undefined, { Authorization: 'Bearer ' + pin });
  await worker.setOptions(options({ ADMIN_TOKEN: pin, LOCAL_PREVIEW: '1' }));
  assert.equal((await login()).status, 401);
  await worker.setOptions(options({ ADMIN_TOKEN: pin, BLOG_ORIGIN: preview }));
  assert.equal((await login()).status, 401);
  await worker.setOptions(options({ ADMIN_TOKEN: pin, BLOG_ORIGIN: preview, LOCAL_PREVIEW: '1' }));
  assert.equal((await login()).status, 200);
  assert.equal((await api(page, visitor, { Origin: preview })).status, 201);
});

test('New comments are public immediately and only an admin can delete them', async () => {
  const result = await api(page, visitor);
  assert.equal(result.status, 201);
  assert.equal(result.headers.get('Access-Control-Allow-Origin'), origin);
  assert.deepEqual(await result.json(), { published: true });
  const visible = async () => (await (await api(page)).json()).comments;
  const posted = await visible();
  assert.equal(posted.length, 1);
  assert.equal(posted[0].message, '留言測試');
  assert.equal(posted[0].nickname, '');
  assert.deepEqual((await (await api('/comments?post=/2026-review/')).json()).comments, []);
  const id = posted[0].id;
  assert.equal((await (await admin('comments')).json()).comments[0].id, id);
  const path = 'comments/' + id;
  const remove = { action: 'delete' };
  assert.equal((await api('/admin/' + path, remove)).status, 401);
  assert.equal((await api('/admin/' + path, remove, { Authorization: 'Bearer ' + crypto.randomUUID() })).status, 401);
  for (const action of ['publish', 'hide', 'reply', 'removeReply']) {
    assert.equal((await admin(path, { action, reply: 'test' })).status, 400);
  }
  assert.deepEqual(await visible(), posted);
  assert.equal((await admin(path, remove)).status, 200);
  assert.deepEqual(await visible(), []);
  assert.equal((await admin(path, remove)).status, 404);
});

test('Legacy unpublished comments stay private and can still be deleted', async () => {
  await db.prepare('INSERT INTO comments(post,nickname,message,created,approved) VALUES (?, ?, ?, ?, 0)')
    .bind('/ipass-money/', '', '舊留言', new Date().toISOString()).run();
  await api(page, visitor);
  const entries = (await (await admin('comments')).json()).comments;
  assert.deepEqual(entries.map(row => row.approved), [1, 0]);
  assert.equal((await admin('comments/' + entries[1].id, { action: 'publish' })).status, 400);
  assert.deepEqual((await (await api(page)).json()).comments.map(row => row.id), [entries[0].id]);
  assert.equal((await admin('comments/' + entries[1].id, { action: 'delete' })).status, 200);
  assert.equal((await (await admin('comments')).json()).comments.length, 1);
});

test('Reject invalid requests and limit spam', async () => {
  assert.equal((await api('/admin/comments')).status, 401);
  assert.equal((await api(page, visitor, { Origin: 'https://other.example' })).status, 403);
  assert.equal((await api('/comments?post=//invalid/')).status, 400);
  assert.equal((await api(page + '&before=xyz')).status, 400);
  assert.equal((await api(page, { ...visitor, message: '   ' })).status, 400);
  assert.equal((await api(page, { ...visitor, website: 'spam' })).status, 400);
  assert.equal((await api(page, { ...visitor, message: 'a'.repeat(1001) })).status, 400);
  assert.equal((await api(page, { ...visitor, nickname: 'x'.repeat(41) })).status, 400);
  assert.equal((await api(page, visitor)).status, 201);
  assert.equal((await api(page, visitor)).status, 429);
});

test('Pages are newest first and do not leak pending or cross-post content', async () => {
  await db.batch(Array.from({ length: 22 }, (_, i) =>
    db.prepare('INSERT INTO comments(post,nickname,message,created,approved) VALUES (?, ?, ?, ?, ?)')
      .bind('/archive/', '', String(i), new Date().toISOString(), i === 10 ? 0 : 1)));
  const url = '/comments?post=/archive/';
  const first = await (await api(url)).json();
  assert.equal(first.comments.length, 20);
  assert.equal(first.comments[0].message, '21');
  assert(!first.comments.some(entry => entry.message === '10'));
  const last = await (await api(url + '&before=' + first.next)).json();
  assert.deepEqual(last.comments.map(entry => entry.message), ['0']);
  assert.equal(last.next, null);
});
