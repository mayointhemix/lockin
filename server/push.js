const webpush = require('web-push');
const { db, getSetting, setSetting } = require('./db');

let keys = getSetting('vapid');
if (!keys) {
  keys = JSON.stringify(webpush.generateVAPIDKeys());
  setSetting('vapid', keys);
}
keys = JSON.parse(keys);
webpush.setVapidDetails(process.env.PUSH_CONTACT || 'mailto:admin@localhost', keys.publicKey, keys.privateKey);

const publicKey = keys.publicKey;

function subscribe(userId, sub) {
  db.prepare('INSERT INTO push_subs(endpoint,user_id,json) VALUES(?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id, json=excluded.json')
    .run(sub.endpoint, userId, JSON.stringify(sub));
}

function unsubscribe(endpoint) {
  db.prepare('DELETE FROM push_subs WHERE endpoint=?').run(endpoint);
}

// Every account that is the same person as one of these (same name and PIN hash in another group).
// A phone signs up for notifications under whichever group it was in at the time, so a message for
// the person's account in one group must also reach the device they signed up in another.
function samePeople(userIds) {
  const marks = userIds.map(() => '?').join(',');
  const rows = db.prepare(`SELECT DISTINCT o.id FROM users u JOIN users o ON o.pin_hash=u.pin_hash AND o.name=u.name COLLATE NOCASE AND o.active=1 WHERE u.id IN (${marks})`).all(...userIds);
  return [...new Set([...userIds, ...rows.map((r) => r.id)])];
}

// Resolves with what happened: { devices, delivered, expired, failed, errors: ['403', ...] }.
async function sendToUsers(userIds, payload) {
  const report = { devices: 0, delivered: 0, expired: 0, failed: 0, errors: [] };
  if (!userIds.length) return report;
  const marks = userIds.map(() => '?').join(',');
  db.prepare(`UPDATE users SET unseen = unseen + 1 WHERE id IN (${marks})`).run(...userIds);
  const unseen = Object.fromEntries(db.prepare(`SELECT id, unseen FROM users WHERE id IN (${marks})`).all(...userIds).map((u) => [u.id, u.unseen]));
  const owners = samePeople(userIds);
  const subs = db.prepare(`SELECT * FROM push_subs WHERE user_id IN (${owners.map(() => '?').join(',')})`).all(...owners);
  report.devices = subs.length; // endpoint is the table's key, so each device appears once
  await Promise.all(subs.map(async (s) => {
    try {
      const body = JSON.stringify({ ...payload, badge: unseen[s.user_id] || 1 });
      await webpush.sendNotification(JSON.parse(s.json), body, { TTL: 60 * 60 * 12, urgency: 'high' });
      report.delivered += 1;
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) { unsubscribe(s.endpoint); report.expired += 1; return; }
      report.failed += 1;
      const code = String(e.statusCode || e.code || 'error');
      if (!report.errors.includes(code)) report.errors.push(code);
      console.error('push failed', e.statusCode || e.message);
    }
  }));
  return report;
}

module.exports = { publicKey, subscribe, unsubscribe, sendToUsers };
