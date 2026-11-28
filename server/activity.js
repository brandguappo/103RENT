// Favorites (likes) on the server and a feed of customer actions for staff
const { db } = require('./db');

db.exec(`
CREATE TABLE IF NOT EXISTS favorites (
  user_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, product_id)
);
CREATE INDEX IF NOT EXISTS favorites_product ON favorites(product_id);
CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  type TEXT NOT NULL,          -- join | view | fav_add | fav_remove | cart_add | order | size | look | review
  product_id INTEGER,
  meta TEXT DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS activity_user ON activity(user_id);
CREATE INDEX IF NOT EXISTS activity_type ON activity(type);
`);

const TYPES = ['join', 'view', 'fav_add', 'fav_remove', 'cart_add', 'order', 'size', 'look', 'review', 'comment', 'share'];

function log(userId, type, productId = null, meta = {}) {
  if (!userId || !TYPES.includes(type)) return;
  // a product view counts once per user per 30 minutes, so the feed is not flooded
  if (type === 'view' && db.prepare(`SELECT 1 FROM activity WHERE user_id = ? AND type = 'view' AND product_id = ?
      AND created_at > datetime('now', '-30 minutes') LIMIT 1`).get(userId, productId)) return;
  db.prepare('INSERT INTO activity (user_id, type, product_id, meta) VALUES (?, ?, ?, ?)')
    .run(userId, type, productId, JSON.stringify(meta || {}));
}

const likeCounts = () => Object.fromEntries(
  db.prepare('SELECT product_id, COUNT(*) AS n FROM favorites GROUP BY product_id').all().map((r) => [r.product_id, r.n]));
const likesOf = (productId) => db.prepare('SELECT COUNT(*) AS n FROM favorites WHERE product_id = ?').get(productId).n;
const favIds = (userId) => db.prepare('SELECT product_id FROM favorites WHERE user_id = ? ORDER BY created_at DESC').all(userId).map((r) => r.product_id);

function setFav(userId, productId, on) {
  const has = !!db.prepare('SELECT 1 FROM favorites WHERE user_id = ? AND product_id = ?').get(userId, productId);
  if (on && !has) {
    db.prepare('INSERT INTO favorites (user_id, product_id) VALUES (?, ?)').run(userId, productId);
    log(userId, 'fav_add', productId);
  } else if (!on && has) {
    db.prepare('DELETE FROM favorites WHERE user_id = ? AND product_id = ?').run(userId, productId);
    log(userId, 'fav_remove', productId);
  }
  return { on, likes: likesOf(productId) };
}

// One-time upload of likes that were stored only on the device before this version (not logged as actions)
function syncFavs(userId, ids) {
  const exists = db.prepare('SELECT 1 FROM products WHERE id = ?');
  const ins = db.prepare('INSERT OR IGNORE INTO favorites (user_id, product_id) VALUES (?, ?)');
  for (const id of ids.slice(0, 200)) if (Number.isInteger(id) && exists.get(id)) ins.run(userId, id);
  return favIds(userId);
}

function feed({ type = '', userId = 0, before = 0, q = '', limit = 50 } = {}) {
  const where = [];
  const args = {};
  if (TYPES.includes(type)) { where.push('a.type = :type'); args.type = type; }
  if (type === 'likes') where.push("a.type IN ('fav_add', 'fav_remove')");
  if (userId) { where.push('a.user_id = :uid'); args.uid = userId; }
  if (before) { where.push('a.id < :before'); args.before = before; }
  if (q) {
    where.push(`(LOWER(u.first_name) LIKE :q OR LOWER(u.username) LIKE :q OR LOWER(p.title) LIKE :q OR CAST(a.user_id AS TEXT) = :qid)`);
    args.q = `%${q.toLowerCase().replace(/^@/, '')}%`; args.qid = q;
  }
  const rows = db.prepare(`SELECT a.id, a.user_id, a.type, a.product_id, a.meta, a.created_at,
      u.first_name, u.last_name, u.username, u.photo_url, p.title AS product_title, p.images AS product_images, p.price AS product_price
    FROM activity a LEFT JOIN users u ON u.id = a.user_id LEFT JOIN products p ON p.id = a.product_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY a.id DESC LIMIT ${Math.min(100, Math.max(1, limit))}`).all(args);
  const items = rows.map((r) => {
    let meta = {}; try { meta = JSON.parse(r.meta || '{}'); } catch {}
    let image = ''; try { image = JSON.parse(r.product_images || '[]')[0] || ''; } catch {}
    return {
      id: r.id, type: r.type, created_at: r.created_at, meta,
      user: { id: r.user_id, platform: r.user_id < 0 ? 'vk' : 'tg', name: [r.first_name, r.last_name].filter(Boolean).join(' ') || 'Без имени', username: r.username || '', photo_url: r.photo_url || '' },
      product: r.product_id ? { id: r.product_id, title: r.product_title || 'Удалённый товар', image, price: r.product_price } : null,
    };
  });
  const today = Object.fromEntries(db.prepare(`SELECT type, COUNT(*) AS n FROM activity
    WHERE created_at >= datetime('now', 'start of day') GROUP BY type`).all().map((r) => [r.type, r.n]));
  return { items, next: rows.length ? rows[rows.length - 1].id : 0, today };
}

module.exports = { log, likeCounts, likesOf, favIds, setFav, syncFavs, feed, TYPES };
