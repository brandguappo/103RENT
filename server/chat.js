// «Чат»: one conversation per customer with the shop.
// A customer writes from the mini app (Telegram or VK) or straight to the Telegram bot.
// Staff (owner and employees with «orders») see every conversation in the app, get each new
// message in Telegram and can answer by replying to that bot message, or from the app.
// The customer gets the answer in the app and as a message: from the bot in Telegram,
// from the community in VK.
const { db } = require('./db');
const vk = require('./vk');

db.exec(`
CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,              -- the customer the conversation belongs to
  from_staff INTEGER NOT NULL DEFAULT 0,
  author_id INTEGER,                     -- who wrote it (customer or staff member)
  author_name TEXT DEFAULT '',
  text TEXT NOT NULL,
  via TEXT DEFAULT 'app',                -- app | telegram
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS chat_messages_user ON chat_messages(user_id, id);
CREATE TABLE IF NOT EXISTS chat_threads (
  user_id INTEGER PRIMARY KEY,
  last_id INTEGER NOT NULL DEFAULT 0,
  user_read_id INTEGER NOT NULL DEFAULT 0,   -- last message the customer has seen
  staff_read_id INTEGER NOT NULL DEFAULT 0   -- last message any staff member has seen
);
-- Telegram notification message → conversation, so a reply to it reaches the right customer
CREATE TABLE IF NOT EXISTS chat_tg_links (
  chat_id INTEGER NOT NULL,
  message_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (chat_id, message_id)
);
`);

const MAX_LEN = 2000;
const clean = (s) => String(s ?? '').replace(/\r/g, '').trim().slice(0, MAX_LEN);
const nameOf = (u) => [u?.first_name, u?.last_name].filter(Boolean).join(' ') || (u?.username ? '@' + u.username : 'Покупатель');
const platformOf = (id) => (vk.isVkId(id) ? 'vk' : 'tg');

const msgOut = (m) => ({
  id: m.id, from_staff: !!m.from_staff, author_name: m.from_staff ? '103 MARKET' : '', text: m.text, via: m.via, created_at: m.created_at,
});

function addMessage(userId, { fromStaff, authorId, authorName = '', text, via = 'app' }) {
  const r = db.prepare('INSERT INTO chat_messages (user_id, from_staff, author_id, author_name, text, via) VALUES (?, ?, ?, ?, ?, ?)')
    .run(userId, fromStaff ? 1 : 0, authorId || null, String(authorName).slice(0, 80), text, via);
  const id = Number(r.lastInsertRowid);
  db.prepare(`INSERT INTO chat_threads (user_id, last_id, user_read_id, staff_read_id) VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET last_id = excluded.last_id,
      user_read_id = CASE WHEN ? THEN user_read_id ELSE excluded.last_id END,
      staff_read_id = CASE WHEN ? THEN excluded.last_id ELSE staff_read_id END`)
    .run(userId, id, fromStaff ? 0 : id, fromStaff ? id : 0, fromStaff ? 1 : 0, fromStaff ? 1 : 0);
  return db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(id);
}

function history(userId, after = 0, limit = 200) {
  return db.prepare('SELECT * FROM chat_messages WHERE user_id = ? AND id > ? ORDER BY id DESC LIMIT ?')
    .all(userId, after, limit).reverse().map(msgOut);
}

const thread = (userId) => db.prepare('SELECT * FROM chat_threads WHERE user_id = ?').get(userId)
  || { user_id: userId, last_id: 0, user_read_id: 0, staff_read_id: 0 };

const markUserRead = (userId) => db.prepare('UPDATE chat_threads SET user_read_id = last_id WHERE user_id = ?').run(userId);
const markStaffRead = (userId) => db.prepare('UPDATE chat_threads SET staff_read_id = last_id WHERE user_id = ?').run(userId);

// unread for a customer: staff messages after user_read_id
const userUnread = (userId) => db.prepare(`SELECT COUNT(*) AS n FROM chat_messages m JOIN chat_threads t ON t.user_id = m.user_id
  WHERE m.user_id = ? AND m.from_staff = 1 AND m.id > t.user_read_id`).get(userId).n;
// unread for staff: number of conversations with customer messages they have not seen
const staffUnread = () => db.prepare(`SELECT COUNT(DISTINCT m.user_id) AS n FROM chat_messages m JOIN chat_threads t ON t.user_id = m.user_id
  WHERE m.from_staff = 0 AND m.id > t.staff_read_id`).get().n;

function inbox(q = '') {
  const args = {};
  let where = '';
  if (q) {
    where = `WHERE (LOWER(u.first_name) LIKE :q OR LOWER(u.last_name) LIKE :q OR LOWER(u.username) LIKE :q OR CAST(t.user_id AS TEXT) = :qid)`;
    args.q = `%${q.toLowerCase().replace(/^@/, '')}%`; args.qid = q;
  }
  return db.prepare(`SELECT t.user_id, t.last_id, t.staff_read_id, m.text, m.from_staff, m.created_at,
      u.first_name, u.last_name, u.username, u.photo_url,
      (SELECT COUNT(*) FROM chat_messages x WHERE x.user_id = t.user_id AND x.from_staff = 0 AND x.id > t.staff_read_id) AS unread
    FROM chat_threads t JOIN chat_messages m ON m.id = t.last_id LEFT JOIN users u ON u.id = t.user_id
    ${where} ORDER BY t.last_id DESC LIMIT 200`).all(args).map((r) => ({
    user: { id: r.user_id, name: nameOf(r), username: r.username || '', photo_url: r.photo_url || '', platform: platformOf(r.user_id) },
    last: { text: r.text, from_staff: !!r.from_staff, created_at: r.created_at },
    unread: r.unread,
  }));
}

const userRow = (id) => db.prepare('SELECT id, first_name, last_name, username, photo_url FROM users WHERE id = ?').get(id);

function routes(app, { can, bot }) {
  const toInt = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : 0);

  // ----- customer -----
  app.get('/api/chat', (req, res) => {
    const uid = req.user.id;
    const after = toInt(req.query.after);
    const t = thread(uid);
    const messages = history(uid, after);
    if (messages.length) markUserRead(uid);
    res.json({ messages, staff_read_id: t.staff_read_id });
  });
  app.post('/api/chat', (req, res) => {
    const text = clean(req.body?.text);
    if (!text) return res.status(400).json({ error: 'Напишите сообщение' });
    const u = userRow(req.user.id) || req.user;
    const m = addMessage(req.user.id, { fromStaff: false, authorId: req.user.id, text, via: 'app' });
    bot.notifyChat(req.user.id, nameOf(u), u.username, text);
    res.json(msgOut(m));
  });
  // badge on the «Чат» tab: customers count answers, staff count conversations waiting for an answer
  app.get('/api/chat/unread', (req, res) => {
    const staff = req.permissions?.includes('orders');
    res.json({ n: staff ? staffUnread() : userUnread(req.user.id), staff: !!staff });
  });

  // ----- staff -----
  app.get('/api/admin/chats', can('orders'), (req, res) => {
    res.json(inbox(String(req.query.q || '').trim().slice(0, 60)));
  });
  app.get('/api/admin/chats/:uid', can('orders'), (req, res) => {
    const uid = toInt(req.params.uid);
    const u = userRow(uid);
    if (!u && !thread(uid).last_id) return res.status(404).json({ error: 'Покупатель не найден' });
    const messages = history(uid, toInt(req.query.after));
    if (messages.length) markStaffRead(uid);
    res.json({
      user: { id: uid, name: nameOf(u), username: u?.username || '', photo_url: u?.photo_url || '', platform: platformOf(uid) },
      messages, user_read_id: thread(uid).user_read_id,
    });
  });
  app.post('/api/admin/chats/:uid', can('orders'), (req, res) => {
    const uid = toInt(req.params.uid);
    const text = clean(req.body?.text);
    if (!text) return res.status(400).json({ error: 'Напишите сообщение' });
    if (!userRow(uid)) return res.status(404).json({ error: 'Покупатель не найден' });
    const me = userRow(req.user.id) || req.user;
    const m = addMessage(uid, { fromStaff: true, authorId: req.user.id, authorName: me.first_name || '', text, via: 'app' });
    bot.notifyChatAnswer(uid, text);
    res.json(msgOut(m));
  });
}

// ----- Telegram side (called from bot.js) -----
const linkTg = (chatId, messageId, userId) =>
  db.prepare('INSERT OR REPLACE INTO chat_tg_links (chat_id, message_id, user_id) VALUES (?, ?, ?)').run(chatId, messageId, userId);
const userByTgReply = (chatId, messageId) =>
  db.prepare('SELECT user_id FROM chat_tg_links WHERE chat_id = ? AND message_id = ?').get(chatId, messageId)?.user_id || 0;

module.exports = { routes, addMessage, linkTg, userByTgReply, nameOf, platformOf, userRow, MAX_LEN };
