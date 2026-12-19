// One gym post counts in all of a person's groups; the release announcement goes out once.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lockin-test-'));
const { app, sendAnnouncementOnce } = require('../server/index');

let server; let base;
test.before(async () => { server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r)); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => { server.close(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

function client() {
  let cookie = '';
  return async (method, url, body) => {
    const headers = { cookie };
    const isForm = body instanceof FormData;
    if (body && !isForm) headers['content-type'] = 'application/json';
    const r = await fetch(base + url, { method, headers, body: body ? (isForm ? body : JSON.stringify(body)) : undefined });
    const set = r.headers.getSetCookie();
    if (set.length) {
      const jar = new Map(cookie.split('; ').filter(Boolean).map((c) => [c.split('=')[0], c]));
      for (const c of set) { const kv = c.split(';')[0]; jar.set(kv.split('=')[0], kv); }
      cookie = [...jar.values()].join('; ');
    }
    const type = r.headers.get('content-type') || '';
    return { status: r.status, data: type.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
  };
}
const photo = (note = '') => { const f = new FormData(); f.append('kind', 'gym'); f.append('note', note); f.append('file', new Blob(['not-really-a-jpeg'], { type: 'image/jpeg' }), 'p.jpg'); return f; };

test('a gym post also lands in the person\'s other groups, and can be switched off', async () => {
  const mayo = client();   // ends up logged in to group B after starting it
  const friend = client(); // only in group B
  const a = (await mayo('POST', '/api/groups', { groupName: 'Group A', name: 'Mayo', pin: '1234' })).data;
  const mayoA = client();
  assert.equal((await mayoA('POST', '/api/login', { name: 'Mayo', pin: '1234', code: a.code })).status, 200);
  const b = (await mayoA('POST', '/api/groups', { groupName: 'Group B' })).data; // same person, second group
  await friend('POST', '/api/join', { name: 'Dakota', pin: '9999', code: b.code });

  const mayoInA = client();
  await mayoInA('POST', '/api/login', { name: 'Mayo', pin: '1234', code: a.code });
  const me = (await mayoInA('GET', '/api/state')).data.me;
  assert.equal(me.crosspost, true);
  assert.deepEqual(me.otherGroups, ['Group B']);

  const up = await mayoInA('POST', '/api/checkins', photo('leg day'));
  assert.equal(up.status, 200);
  assert.deepEqual(up.data.also, ['Group B']);

  // Dakota, in group B, sees it in the feed and can load the picture.
  const feedB = (await friend('GET', '/api/state')).data.feed;
  assert.equal(feedB.length, 1);
  assert.equal(feedB[0].note, 'leg day');
  assert.equal((await friend('GET', `/media/${feedB[0].file}`)).status, 200);
  assert.equal((await client()('GET', `/media/${feedB[0].file}`)).status, 401);

  // Deleting the copy in group A must not take the picture away from group B.
  assert.equal((await mayoInA('DELETE', `/api/checkins/${up.data.id}`)).status, 200);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await friend('GET', `/media/${feedB[0].file}`)).status, 200);

  // Switched off: the next post stays in group A only.
  assert.equal((await mayoInA('POST', '/api/me/crosspost', { on: false })).data.crosspost, false);
  const up2 = await mayoInA('POST', '/api/checkins', photo('solo'));
  assert.deepEqual(up2.data.also, []);
  assert.equal((await friend('GET', '/api/state')).data.feed.length, 1);

  // Someone with one group never cross-posts.
  const up3 = await friend('POST', '/api/checkins', photo('mine'));
  assert.deepEqual(up3.data.also, []);
});

test('the release announcement is sent once per id', () => {
  assert.equal(sendAnnouncementOnce(), true);
  assert.equal(sendAnnouncementOnce(), false);
});
