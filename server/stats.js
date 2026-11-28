// Audience statistics: how many people use the shop, from where, and how long they stay.
// The app pings every 30 seconds while it is on screen; each ping adds the time since the previous
// one (at most 60 s) to the current session. A pause longer than 5 minutes starts a new session.
const { db } = require('./db');

db.exec(`
CREATE TABLE IF NOT EXISTS app_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
  seconds INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS app_sessions_user ON app_sessions(user_id);
CREATE INDEX IF NOT EXISTS app_sessions_start ON app_sessions(started_at);
`);
// users from before first_seen existed: the «впервые открыл(а) приложение» action, otherwise the last visit
db.exec(`UPDATE users SET first_seen = COALESCE(
  (SELECT MIN(created_at) FROM activity a WHERE a.user_id = users.id AND a.type = 'join'), last_seen, datetime('now'))
  WHERE first_seen IS NULL`);

const MAX_STEP = 60;     // seconds counted per ping at most
const GAP = 5 * 60;      // pause that ends a session
const TZ = '+3 hours';   // days are counted by Moscow / St Petersburg time

function ping(userId, sid) {
  const s = sid ? db.prepare(`SELECT id, CAST(strftime('%s','now') - strftime('%s', last_seen_at) AS INTEGER) AS gap
    FROM app_sessions WHERE id = ? AND user_id = ?`).get(sid, userId) : null;
  if (s && s.gap <= GAP) {
    db.prepare("UPDATE app_sessions SET seconds = seconds + ?, last_seen_at = datetime('now') WHERE id = ?")
      .run(Math.max(0, Math.min(MAX_STEP, s.gap)), s.id);
    return s.id;
  }
  return Number(db.prepare('INSERT INTO app_sessions (user_id) VALUES (?)').run(userId).lastInsertRowid);
}

const one = (sql, ...a) => db.prepare(sql).get(...a);
const n = (sql, ...a) => one(sql, ...a)?.n || 0;
const nameOf = (u) => [u.first_name, u.last_name].filter(Boolean).join(' ') || (u.username ? '@' + u.username : 'Без имени');

function summary() {
  const today = `date('now', '${TZ}')`;
  const dayOf = (col) => `date(${col}, '${TZ}')`;
  const users = {
    total: n('SELECT COUNT(*) AS n FROM users'),
    vk: n('SELECT COUNT(*) AS n FROM users WHERE id < 0'),
    tg: n('SELECT COUNT(*) AS n FROM users WHERE id > 0'),
    new_today: n(`SELECT COUNT(*) AS n FROM users WHERE ${dayOf('first_seen')} = ${today}`),
    new_7d: n("SELECT COUNT(*) AS n FROM users WHERE first_seen >= datetime('now', '-7 days')"),
    new_30d: n("SELECT COUNT(*) AS n FROM users WHERE first_seen >= datetime('now', '-30 days')"),
  };
  const activeSince = (cond) => n(`SELECT COUNT(DISTINCT user_id) AS n FROM app_sessions WHERE ${cond}`);
  const active = {
    now: activeSince("last_seen_at >= datetime('now', '-2 minutes')"),
    today: activeSince(`${dayOf('last_seen_at')} = ${today}`),
    d7: activeSince("last_seen_at >= datetime('now', '-7 days')"),
    d30: activeSince("last_seen_at >= datetime('now', '-30 days')"),
  };
  const t = (cond) => one(`SELECT COALESCE(SUM(seconds), 0) AS s, COUNT(*) AS c, COUNT(DISTINCT user_id) AS u FROM app_sessions WHERE ${cond}`);
  const tToday = t(`${dayOf('started_at')} = ${today}`);
  const t7 = t("started_at >= datetime('now', '-7 days')");
  const time = {
    today_sec: tToday.s, today_sessions: tToday.c,
    today_per_user_sec: tToday.u ? Math.round(tToday.s / tToday.u) : 0,
    d7_sec: t7.s, d7_sessions: t7.c,
    d7_per_user_sec: t7.u ? Math.round(t7.s / t7.u) : 0,
    avg_session_sec: t7.c ? Math.round(t7.s / t7.c) : 0,
  };
  // last 14 days, oldest first
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const d = one(`SELECT date('now', '${TZ}', '-${i} days') AS d`).d;
    days.push({
      date: d,
      new: n(`SELECT COUNT(*) AS n FROM users WHERE ${dayOf('first_seen')} = ?`, d),
      active: n(`SELECT COUNT(DISTINCT user_id) AS n FROM app_sessions WHERE ${dayOf('last_seen_at')} = ?`, d),
      sec: one(`SELECT COALESCE(SUM(seconds), 0) AS s FROM app_sessions WHERE ${dayOf('started_at')} = ?`, d).s,
    });
  }
  return { users, active, time, days };
}

function people({ sort = 'new', limit = 50 } = {}) {
  const order = sort === 'time' ? 'week_sec DESC, u.last_seen DESC' : sort === 'active' ? 'u.last_seen DESC' : 'u.first_seen DESC, u.rowid DESC';
  return db.prepare(`SELECT u.id, u.first_name, u.last_name, u.username, u.photo_url, u.first_seen, u.last_seen,
      COALESCE((SELECT SUM(seconds) FROM app_sessions s WHERE s.user_id = u.id), 0) AS total_sec,
      COALESCE((SELECT SUM(seconds) FROM app_sessions s WHERE s.user_id = u.id AND s.started_at >= datetime('now', '-7 days')), 0) AS week_sec,
      (SELECT COUNT(*) FROM app_sessions s WHERE s.user_id = u.id) AS sessions,
      (SELECT MAX(last_seen_at) FROM app_sessions s WHERE s.user_id = u.id) AS seen,
      (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) AS orders
    FROM users u ORDER BY ${order} LIMIT ${Math.min(200, Math.max(1, limit))}`).all().map((u) => ({
    id: u.id, name: nameOf(u), username: u.username || '', photo_url: u.photo_url || '', platform: u.id < 0 ? 'vk' : 'tg',
    first_seen: u.first_seen, last_seen: u.seen || u.last_seen, total_sec: u.total_sec, week_sec: u.week_sec, sessions: u.sessions, orders: u.orders,
    online: !!u.seen && Date.now() - Date.parse(u.seen.replace(' ', 'T') + 'Z') < 2 * 60 * 1000,
  }));
}

function routes(app) {
  const toInt = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : 0);
  app.post('/api/ping', (req, res) => res.json({ sid: ping(req.user.id, toInt(req.body?.sid)) }));
  app.get('/api/admin/audience', (req, res) => {
    if (!req.permissions?.length) return res.status(403).json({ error: 'Недостаточно прав' });
    res.json({ ...summary(), people: people({ sort: String(req.query.sort || 'new') }) });
  });
}

module.exports = { routes, ping, summary, people };
