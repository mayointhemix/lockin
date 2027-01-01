// Photos picked from the phone (uploads) instead of taken live: labelled, dated from the photo's own data.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lockin-test-'));
const { app } = require('../server/index');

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
    return { status: r.status, data: await r.json().catch(() => ({})) };
  };
}
const photo = (kind, goalId) => { const f = new FormData(); f.append('kind', kind); if (goalId) f.append('goal_id', String(goalId)); f.append('note', 'x'); f.append('file', new Blob(['img'], { type: 'image/jpeg' }), 'p.jpg'); return f; };
const statsOf = async (c, name) => (await c('GET', '/api/state')).data.stats.find((s) => s.name === name);
const shared = {};
const sharp = require('sharp');
const { photoInfo } = require('../server/exif');
const S2 = require('../server/settlement');
const realPhoto = async (taken) => {
  let img = sharp({ create: { width: 40, height: 40, channels: 3, background: '#335577' } }).jpeg();
  if (taken) img = img.withExif({ IFD0: { Make: 'Apple', Model: 'iPhone 15 Pro' }, IFD2: { DateTimeOriginal: taken } });
  return img.toBuffer();
};
const uploadForm = (buf, kind, extra = {}) => {
  const f = new FormData(); f.append('kind', kind); f.append('source', 'upload'); f.append('note', 'x');
  for (const [k, v] of Object.entries(extra)) f.append(k, String(v));
  f.append('file', new Blob([buf], { type: 'image/jpeg' }), 'IMG_1.jpg'); return f;
};

test('photo data: reads the date and phone from a real photo, and nothing from one without data', async () => {
  const meta = await sharp(await realPhoto('2026:12:29 14:14:05')).metadata();
  assert.deepEqual(photoInfo(meta.exif), { takenAt: '2026-12-29 14:14', camera: 'Apple iPhone 15 Pro' });
  assert.deepEqual(photoInfo((await sharp(await realPhoto()).metadata()).exif), { takenAt: null, camera: '' });
  assert.deepEqual(photoInfo(Buffer.from('not exif at all')), { takenAt: null, camera: '' });
});

test('an uploaded gym photo counts for the day it was taken, and only inside this week', async () => {
  const c = client(); shared.c = c;
  await c('POST', '/api/groups', { groupName: 'Upload crew', name: 'Uma', pin: '1234' });
  const st = (await c('GET', '/api/state')).data;
  const stamp = (day) => `${day.replace(/-/g, ':')} 09:30:00`;

  // No date in the photo: refused, because nothing shows when it was taken.
  const none = await c('POST', '/api/checkins', uploadForm(await realPhoto(), 'gym'));
  assert.equal(none.status, 400);
  assert.match(none.data.error, /no date saved/);

  // Taken before this week started: refused.
  const old = await c('POST', '/api/checkins', uploadForm(await realPhoto(stamp(S2.addDays(st.week, -2))), 'gym'));
  assert.equal(old.status, 400);
  assert.match(old.data.error, /before this week/);

  // Taken this week: counts for that day and is marked as an upload with the photo's own date.
  const ok = await c('POST', '/api/checkins', uploadForm(await realPhoto(stamp(st.week)), 'gym'));
  assert.equal(ok.status, 200);
  assert.equal(ok.data.day, st.week);
  const after = (await c('GET', '/api/state')).data;
  const row = after.feed.find((x) => x.id === ok.data.id);
  assert.equal(row.source, 'upload');
  assert.equal(row.taken_at, `${st.week} 09:30`);
  assert.equal(row.camera, 'Apple iPhone 15 Pro');
  assert.equal(after.stats[0].gymDays, 1);

  // A live post is still marked live, and the owner can delete an upload made today even if it counts for an earlier day.
  const live = await c('POST', '/api/checkins', photo('gym'));
  assert.equal((await c('GET', '/api/state')).data.feed.find((x) => x.id === live.data.id).source, 'live');
  assert.equal((await c('DELETE', `/api/checkins/${ok.data.id}`)).status, 200);

  // Videos can't be uploaded from the phone's library.
  const vid = new FormData(); vid.append('kind', 'gym'); vid.append('source', 'upload'); vid.append('file', new Blob(['v'], { type: 'video/mp4' }), 'v.mp4');
  assert.equal((await c('POST', '/api/checkins', vid)).status, 400);
});

test('uploaded bonus proof needs the day it was done, inside this week, and shows it', async () => {
  const c = shared.c;
  const me = (await c('GET', '/api/state')).data;
  await c('POST', '/api/proposals', { action: 'add', ownerId: me.me.id, title: 'Post reels', target: 7, points: 1, mode: 'each' });
  const goal = (await statsOf(c, 'Uma')).goals[0];
  const shot = await realPhoto(); // a screenshot: no date inside

  assert.equal((await c('POST', '/api/checkins', uploadForm(shot, 'proof', { goal_id: goal.id }))).status, 400); // no day given
  assert.equal((await c('POST', '/api/checkins', uploadForm(shot, 'proof', { goal_id: goal.id, done_day: S2.addDays(me.today, 1) }))).status, 400); // tomorrow
  assert.equal((await c('POST', '/api/checkins', uploadForm(shot, 'proof', { goal_id: goal.id, done_day: S2.addDays(me.week, -1) }))).status, 400); // last week

  const ok = await c('POST', '/api/checkins', uploadForm(shot, 'proof', { goal_id: goal.id, done_day: me.week }));
  assert.equal(ok.status, 200);
  const after = (await c('GET', '/api/state')).data;
  const row = after.feed.find((x) => x.id === ok.data.id);
  assert.deepEqual([row.source, row.day, row.taken_at], ['upload', me.week, null]);
  assert.equal(after.stats[0].goals[0].count, 1);
});
