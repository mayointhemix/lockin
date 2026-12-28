// Per-action points, goal changes that need everyone's agreement, the food section, and midweek standings.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lockin-test-'));
const { app, approveLaunchGoalsOnce } = require('../server/index');
const { pointsFor } = require('../server/settlement');
const { standingMessages } = require('../server/reminders');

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
const shared = {}; // the tests below run in order against one server and build on each other
const statsOf = async (c, name) => (await c('GET', '/api/state')).data.stats.find((s) => s.name === name);

test('points: "each" pays per action up to the weekly number; "all" is all-or-nothing', () => {
  const goals = [{ id: 1, target: 3, points: 1, mode: 'each' }, { id: 2, target: 7, points: 1, mode: 'each' }, { id: 3, target: 2, points: 10, mode: 'all' }, { id: 4, target: 2, points: 10 }];
  assert.equal(pointsFor(goals, { 1: 2, 2: 9, 3: 1, 4: 2 }), 2 + 7 + 0 + 10);
});

test('a goal only counts once everyone else in the group has agreed', async () => {
  const mayo = client(); const dakota = client(); const third = client();
  const g = (await mayo('POST', '/api/groups', { groupName: 'Mayo vs Dakota', name: 'Mayo', pin: '1234' })).data;
  shared.codeA = g.code;

  // Alone in the group: nobody to ask, so it applies straight away.
  const solo = await mayo('POST', '/api/proposals', { action: 'add', ownerId: (await mayo('GET', '/api/state')).data.me.id, title: 'Make beats', target: 3, points: 1, mode: 'each' });
  assert.equal(solo.data.pending, false);
  assert.equal((await statsOf(mayo, 'Mayo')).goals.length, 1);

  await dakota('POST', '/api/join', { name: 'Dakota', pin: '9999', code: g.code });
  const ids = Object.fromEntries((await mayo('GET', '/api/state')).data.users.map((u) => [u.name, u.id]));

  // Mayo proposes a goal for Dakota. It is pending and does not count yet.
  const p1 = await mayo('POST', '/api/proposals', { action: 'add', ownerId: ids.Dakota, title: 'Send proposals', target: 3, points: 1, mode: 'each' });
  assert.equal(p1.data.pending, true);
  assert.equal((await statsOf(dakota, 'Dakota')).goals.length, 0);
  let pending = (await dakota('GET', '/api/state')).data.proposals.filter((p) => p.status === 'pending');
  assert.equal(pending.length, 1);
  assert.deepEqual(pending[0].waiting, [ids.Dakota]);

  // The proposer can't approve their own; the other member can.
  assert.equal((await mayo('POST', `/api/proposals/${pending[0].id}/vote`, { yes: true })).status, 400);
  assert.equal((await dakota('POST', `/api/proposals/${pending[0].id}/vote`, { yes: true })).data.status, 'approved');
  const dGoals = (await statsOf(dakota, 'Dakota')).goals;
  assert.equal(dGoals.length, 1);
  assert.equal(dGoals[0].mode, 'each');

  // Tapping a counter no longer works: an action only counts with proof.
  assert.equal((await dakota('POST', `/api/counters/${dGoals[0].id}`, { delta: 1 })).status, 400);
  assert.equal((await statsOf(dakota, 'Dakota')).points, 0);
  // Each proof post is worth a point.
  const proof1 = await dakota('POST', '/api/checkins', photo('proof', dGoals[0].id));
  await dakota('POST', '/api/checkins', photo('proof', dGoals[0].id));
  assert.equal((await statsOf(dakota, 'Dakota')).points, 2);
  // Deleting a proof takes the point back.
  assert.equal((await dakota('DELETE', `/api/checkins/${proof1.data.id}`)).status, 200);
  assert.equal((await statsOf(dakota, 'Dakota')).points, 1);
  // Nobody can post proof for someone else's goal.
  assert.equal((await mayo('POST', '/api/checkins', photo('proof', dGoals[0].id))).status, 400);
  assert.equal((await statsOf(dakota, 'Dakota')).points, 1);

  // With three people, one "yes" is not enough, and one "no" rejects it.
  await third('POST', '/api/join', { name: 'Jay', pin: '5555', code: g.code });
  await mayo('POST', '/api/proposals', { action: 'add', ownerId: ids.Mayo, title: 'Post reels', target: 7, points: 1, mode: 'each' });
  pending = (await mayo('GET', '/api/state')).data.proposals.filter((p) => p.status === 'pending');
  assert.equal((await dakota('POST', `/api/proposals/${pending[0].id}/vote`, { yes: true })).data.status, 'pending');
  assert.equal((await third('POST', `/api/proposals/${pending[0].id}/vote`, { yes: false })).data.status, 'rejected');
  assert.equal((await statsOf(mayo, 'Mayo')).goals.length, 1);

  // Changing and removing a goal are proposals too, and the old goal routes can't skip the step.
  const beats = (await statsOf(mayo, 'Mayo')).goals[0];
  assert.equal((await mayo('PUT', `/api/goals/${beats.id}`, { title: 'Make beats', target: 5, points: 1, mode: 'each' })).data.pending, true);
  assert.equal((await statsOf(mayo, 'Mayo')).goals[0].target, 3);
  pending = (await mayo('GET', '/api/state')).data.proposals.filter((p) => p.status === 'pending');
  await dakota('POST', `/api/proposals/${pending[0].id}/vote`, { yes: true });
  await third('POST', `/api/proposals/${pending[0].id}/vote`, { yes: true });
  assert.equal((await statsOf(mayo, 'Mayo')).goals[0].target, 5);

  // Withdrawing is only for the person who proposed it.
  await mayo('DELETE', `/api/goals/${beats.id}`);
  pending = (await mayo('GET', '/api/state')).data.proposals.filter((p) => p.status === 'pending');
  assert.equal((await dakota('DELETE', `/api/proposals/${pending[0].id}`)).status, 403);
  assert.equal((await mayo('DELETE', `/api/proposals/${pending[0].id}`)).status, 200);
  assert.equal((await statsOf(mayo, 'Mayo')).goals.length, 1);

  // Not logged in: nothing.
  assert.equal((await client()('POST', '/api/proposals', { action: 'add', title: 'x' })).status, 401);
});

test('"add it to my other groups too" proposes the same goal in each of them', async () => {
  // Mayo starts a second group, where he is alone.
  const inA = client();
  await inA('POST', '/api/login', { name: 'Mayo', pin: '1234', code: shared.codeA });
  const b = (await inA('POST', '/api/groups', { groupName: 'Mayo solo' })).data; // inA is now in the new group
  const mayoA = client();
  await mayoA('POST', '/api/login', { name: 'Mayo', pin: '1234', code: shared.codeA });
  const me = (await mayoA('GET', '/api/state')).data.me;
  assert.deepEqual(me.otherGroups, ['Mayo solo']);

  const r = await mayoA('POST', '/api/proposals', { action: 'add', ownerId: me.id, title: 'Post YouTube videos', target: 2, points: 1, mode: 'each', allGroups: true });
  assert.equal(r.data.pending, true);          // the first group has other members who must agree
  assert.deepEqual(r.data.also, ['Mayo solo']);

  const mayoB = client();
  await mayoB('POST', '/api/login', { name: 'Mayo', pin: '1234', code: b.code });
  const goalsB = (await statsOf(mayoB, 'Mayo')).goals.map((x) => x.title);
  assert.deepEqual(goalsB, ['Post YouTube videos']); // nobody else to ask there, so it counts already
  assert.ok(!(await statsOf(mayoA, 'Mayo')).goals.some((x) => x.title === 'Post YouTube videos'));

  // The box is ignored for a goal that is for someone else.
  const other = (await mayoA('GET', '/api/state')).data.users.find((u) => u.name === 'Dakota');
  const r2 = await mayoA('POST', '/api/proposals', { action: 'add', ownerId: other.id, title: 'Learn Spanish', target: 2, points: 1, mode: 'each', allGroups: true });
  assert.deepEqual(r2.data.also, []);
});

test('food posts live in their own section and never count as gym days', async () => {
  const dakota = client();
  await dakota('POST', '/api/login', { name: 'Dakota', pin: '9999', code: shared.codeA });
  const before = await statsOf(dakota, 'Dakota');
  const up = await dakota('POST', '/api/checkins', photo('food'));
  assert.equal(up.status, 200);
  const s = (await dakota('GET', '/api/state')).data;
  assert.equal(s.food.length, 1);
  assert.equal(s.food[0].kind, 'food');
  assert.ok(!s.feed.some((c) => c.kind === 'food'));
  assert.equal((await statsOf(dakota, 'Dakota')).gymDays, before.gymDays);

  // A gym post still goes to the feed and still counts.
  await dakota('POST', '/api/checkins', photo('gym'));
  const s2 = (await dakota('GET', '/api/state')).data;
  assert.equal(s2.food.length, 1);
  assert.ok(s2.feed.some((c) => c.kind === 'gym'));
  assert.equal((await statsOf(dakota, 'Dakota')).gymDays, before.gymDays + 1);
});

test('midweek standings: ahead, behind, even and mixed', () => {
  const rules = { daysRequired: 5 };
  const out = standingMessages([{ id: 1, name: 'Mayo', gymDays: 3, points: 9 }, { id: 2, name: 'Dakota', gymDays: 1, points: 4 }], rules, 4);
  assert.match(out[0].body, /^You’re 2 gym days and 5 points ahead of Dakota\. Don’t let up\. 2 more gym days needed, 4 days left\. Lock the fuck in\.$/);
  assert.match(out[1].body, /^You’re 2 gym days and 5 points behind Mayo\. 4 more gym days needed, 4 days left\. Lock the fuck in\.$/);
  assert.equal(out[0].title, 'You’re ahead');
  assert.equal(out[1].title, 'You’re behind');

  const even = standingMessages([{ id: 1, name: 'A', gymDays: 5, points: 2 }, { id: 2, name: 'B', gymDays: 5, points: 2 }], rules, 2);
  assert.match(even[0].body, /^You and B are dead even\. Your gym days are done\./);

  const mixed = standingMessages([{ id: 1, name: 'A', gymDays: 2, points: 1 }, { id: 2, name: 'B', gymDays: 1, points: 6 }], rules, 2);
  assert.match(mixed[0].body, /^You’re 1 gym day ahead of B but 5 points behind\. You can’t reach 5 gym days this week any more\./);

  assert.deepEqual(standingMessages([{ id: 1, name: 'A', gymDays: 0, points: 0 }], rules, 3), []);
});

test('launch-day goals are approved once; later proposals still need agreement', async () => {
  const mayo = client(); const dakota = client();
  await mayo('POST', '/api/login', { name: 'Mayo', pin: '1234', code: shared.codeA });
  await dakota('POST', '/api/login', { name: 'Dakota', pin: '9999', code: shared.codeA });
  const me = (await mayo('GET', '/api/state')).data.me;
  const before = (await statsOf(mayo, 'Mayo')).goals.length;
  const waiting = (await mayo('GET', '/api/state')).data.proposals.filter((p) => p.status === 'pending').length;
  await mayo('POST', '/api/proposals', { action: 'add', ownerId: me.id, title: 'Go live', target: 1, points: 1, mode: 'each' });
  assert.ok(approveLaunchGoalsOnce(Date.now() + 1000) >= waiting + 1);
  const goals = (await statsOf(mayo, 'Mayo')).goals;
  assert.ok(goals.some((g) => g.title === 'Go live' && g.mode === 'each'));
  assert.ok(goals.length > before);
  assert.equal((await mayo('GET', '/api/state')).data.proposals.filter((p) => p.status === 'pending').length, 0);

  // It never runs twice, and new proposals wait for agreement again.
  const r = await mayo('POST', '/api/proposals', { action: 'add', ownerId: me.id, title: 'Later goal', target: 1, points: 1, mode: 'each' });
  assert.equal(r.data.pending, true);
  assert.equal(approveLaunchGoalsOnce(Date.now() + 1000), 0);
  assert.ok(!(await statsOf(mayo, 'Mayo')).goals.some((g) => g.title === 'Later goal'));
});

test('proof for your own goal also counts for the same goal in your other groups', async () => {
  const a = client();
  await a('POST', '/api/login', { name: 'Mayo', pin: '1234', code: shared.codeA });
  const me = (await a('GET', '/api/state')).data.me;
  // The same goal in both groups: agreed in the first by launch approval above, alone in the second.
  const inA = (await statsOf(a, 'Mayo')).goals.find((g) => g.title === 'Go live');
  const b = client();
  await b('POST', '/api/login', { name: 'Mayo', pin: '1234', code: shared.codeA });
  await b('POST', '/api/accounts/restore');
  const sA = (await b('GET', '/api/accounts')).data.find((x) => x.group === 'Mayo solo');
  await b('POST', '/api/accounts/switch', { token: sA.token });
  const meB = (await b('GET', '/api/state')).data.me;
  await b('POST', '/api/proposals', { action: 'add', ownerId: meB.id, title: 'Go live', target: 1, points: 1, mode: 'each' });

  const before = (await statsOf(b, 'Mayo')).points;
  const r = await a('POST', '/api/checkins', photo('proof', inA.id));
  assert.deepEqual(r.data.also, ['Mayo solo']);
  assert.equal((await statsOf(a, 'Mayo')).goals.find((g) => g.title === 'Go live').count, 1);
  assert.equal((await statsOf(b, 'Mayo')).goals.find((g) => g.title === 'Go live').count, 1);
  assert.equal((await statsOf(b, 'Mayo')).points, before + 1);
  assert.ok(me.id !== meB.id);
});
