// Comments under a product: questions and talk, separate from reviews (no stars, anyone can write).
// Staff answers are marked «103 MARKET». Authors delete their own comments, staff delete any.
const { db } = require('./db');

db.exec(`
CREATE TABLE IF NOT EXISTS product_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  reply_to INTEGER,                     -- comment this one answers
  is_staff INTEGER NOT NULL DEFAULT 0,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS product_comments_product ON product_comments(product_id, id);
`);

const nameOf = (u) => [u?.first_name, u?.last_name].filter(Boolean).join(' ') || (u?.username ? '@' + u.username : 'Покупатель');
const toInt = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : 0);

function list(productId, me, staff) {
  const rows = db.prepare(`SELECT c.*, u.first_name, u.last_name, u.username, u.photo_url,
      r.user_id AS r_uid, ru.first_name AS r_first, ru.last_name AS r_last, ru.username AS r_username, r.is_staff AS r_staff
    FROM product_comments c LEFT JOIN users u ON u.id = c.user_id
    LEFT JOIN product_comments r ON r.id = c.reply_to LEFT JOIN users ru ON ru.id = r.user_id
    WHERE c.product_id = ? ORDER BY c.id`).all(productId);
  return rows.map((c) => ({
    id: c.id, text: c.text, created_at: c.created_at,
    author: { id: c.user_id, name: c.is_staff ? '103 MARKET' : nameOf(c), photo_url: c.is_staff ? '' : (c.photo_url || ''), staff: !!c.is_staff },
    reply_to: c.reply_to ? { id: c.reply_to, name: c.r_staff ? '103 MARKET' : nameOf({ first_name: c.r_first, last_name: c.r_last, username: c.r_username }) } : null,
    mine: c.user_id === me, can_delete: c.user_id === me || staff,
  }));
}

const count = (productId) => db.prepare('SELECT COUNT(*) AS n FROM product_comments WHERE product_id = ?').get(productId).n;

function routes(app, { log, notifyStaff, notifyUser }) {
  const isStaff = (req) => !!req.permissions?.length;
  const fail = (res, code, error) => res.status(code).json({ error });

  app.get('/api/products/:id(\\d+)/comments', (req, res) => {
    res.json(list(toInt(req.params.id), req.user.id, isStaff(req)));
  });
  app.post('/api/products/:id(\\d+)/comments', (req, res) => {
    const pid = toInt(req.params.id);
    const p = db.prepare('SELECT id, title FROM products WHERE id = ?').get(pid);
    if (!p) return fail(res, 404, 'Товар не найден');
    const text = String(req.body?.text ?? '').trim().slice(0, 1000);
    if (!text) return fail(res, 400, 'Напишите комментарий');
    if (db.prepare("SELECT COUNT(*) AS n FROM product_comments WHERE user_id = ? AND created_at > datetime('now', '-1 hour')").get(req.user.id).n >= 30) {
      return fail(res, 429, 'Слишком много комментариев, передохните немного');
    }
    const parent = toInt(req.body?.reply_to)
      ? db.prepare('SELECT * FROM product_comments WHERE id = ? AND product_id = ?').get(toInt(req.body.reply_to), pid) : null;
    const staff = isStaff(req);
    db.prepare('INSERT INTO product_comments (product_id, user_id, reply_to, is_staff, text) VALUES (?, ?, ?, ?, ?)')
      .run(pid, req.user.id, parent?.id || null, staff ? 1 : 0, text);
    const me = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id) || req.user;
    if (!staff) {
      log(req.user.id, 'comment', pid, { text: text.slice(0, 140) });
      notifyStaff(`💬 Комментарий к «${p.title}»\n${nameOf(me)}: «${text.slice(0, 300)}»`, `/p/${pid}`, req.user.id);
    }
    if (parent && parent.user_id !== req.user.id) {
      notifyUser(parent.user_id, `💬 ${staff ? '103 MARKET' : nameOf(me)} ответил(а) на ваш комментарий к «${p.title}»:\n«${text.slice(0, 200)}»`, `/p/${pid}`);
    }
    res.json(list(pid, req.user.id, staff));
  });
  app.delete('/api/product-comments/:cid(\\d+)', (req, res) => {
    const c = db.prepare('SELECT * FROM product_comments WHERE id = ?').get(toInt(req.params.cid));
    if (!c) return res.json({ ok: true });
    if (c.user_id !== req.user.id && !isStaff(req)) return fail(res, 403, 'Это не ваш комментарий');
    db.prepare('UPDATE product_comments SET reply_to = NULL WHERE reply_to = ?').run(c.id);
    db.prepare('DELETE FROM product_comments WHERE id = ?').run(c.id);
    res.json({ ok: true });
  });
}

module.exports = { routes, count };
