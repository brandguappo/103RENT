// «Отзывы»: a shared wall of product reviews. Customers post a review (1–5 stars, text, up to 4 photos),
// everyone can like and comment on it. Staff with the «products» permission can edit and delete any review
// or comment; authors can edit and delete their own.
const { db } = require('./db');

db.exec(`
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  product_id INTEGER,
  rating INTEGER NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  photos TEXT NOT NULL DEFAULT '[]',
  edited_by TEXT,                       -- 'author' | 'staff' after an edit
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS reviews_product ON reviews(product_id);
CREATE INDEX IF NOT EXISTS reviews_user ON reviews(user_id);
CREATE TABLE IF NOT EXISTS review_likes (
  review_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (review_id, user_id)
);
CREATE TABLE IF NOT EXISTS review_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  review_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS review_comments_review ON review_comments(review_id);
`);

const PAGE = 20;
const str = (v, max) => String(v ?? '').trim().slice(0, max);
const toInt = (v, d = 0) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : d);
const parse = (v, d) => { try { return JSON.parse(v) ?? d; } catch { return d; } };
const nameOf = (u) => [u.first_name, u.last_name].filter(Boolean).join(' ') || (u.username ? '@' + u.username : 'Покупатель');
const photosIn = (v) => (Array.isArray(v) ? v : []).map((s) => String(s || '')).filter((s) => /^\/uploads\/[\w.-]+$/.test(s)).slice(0, 4);

// product_id → {avg, count}
function ratings() {
  const out = {};
  for (const r of db.prepare('SELECT product_id, AVG(rating) AS a, COUNT(*) AS n FROM reviews WHERE product_id IS NOT NULL GROUP BY product_id').all()) {
    out[r.product_id] = { avg: Math.round(r.a * 10) / 10, count: r.n };
  }
  return out;
}

// did this user buy the product (an order that was not cancelled)?
const boughtStmt = () => db.prepare(`SELECT 1 FROM orders o, json_each(CASE WHEN json_valid(o.items) THEN o.items ELSE '[]' END) j
  WHERE o.user_id = ? AND o.status != 'cancelled' AND json_extract(j.value, '$.product_id') = ? LIMIT 1`);

const SELECT = `SELECT r.*, u.first_name, u.last_name, u.username, u.photo_url,
    p.title AS p_title, p.brand AS p_brand, p.images AS p_images, p.price AS p_price,
    (SELECT COUNT(*) FROM review_likes l WHERE l.review_id = r.id) AS likes,
    (SELECT COUNT(*) FROM review_comments c WHERE c.review_id = r.id) AS comments,
    EXISTS (SELECT 1 FROM review_likes l WHERE l.review_id = r.id AND l.user_id = :me) AS liked
  FROM reviews r LEFT JOIN users u ON u.id = r.user_id LEFT JOIN products p ON p.id = r.product_id`;

function out(r, me, staff, bought) {
  return {
    id: r.id, rating: r.rating, text: r.text, photos: parse(r.photos, []),
    created_at: r.created_at, updated_at: r.updated_at, edited_by: r.edited_by || null,
    likes: r.likes, comments: r.comments, liked: !!r.liked,
    author: { id: r.user_id, name: nameOf(r), photo_url: r.photo_url || '' },
    product: r.product_id && r.p_title ? { id: r.product_id, title: r.p_title, brand: r.p_brand || '', price: r.p_price, image: parse(r.p_images, [])[0] || '' } : null,
    verified: !!(r.product_id && bought.get(r.user_id, r.product_id)),
    mine: r.user_id === me, can_edit: r.user_id === me || staff,
  };
}

function list({ me, staff, product, filter, sort, offset }) {
  const where = [];
  const args = { me };
  if (product) { where.push('r.product_id = :product'); args.product = product; }
  if (filter === 'photo') where.push("r.photos != '[]'");
  else if (['5', '4', '3', '2', '1'].includes(filter)) { where.push('r.rating = :stars'); args.stars = Number(filter); }
  else if (filter === 'mine') where.push('r.user_id = :me');
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const order = sort === 'top' ? 'likes DESC, comments DESC, r.id DESC' : sort === 'low' ? 'r.rating ASC, r.id DESC' : sort === 'high' ? 'r.rating DESC, r.id DESC' : 'r.id DESC';
  const rows = db.prepare(`${SELECT} ${w} ORDER BY ${order} LIMIT ${PAGE + 1} OFFSET :off`).all({ ...args, off: Math.max(0, offset) });
  const bought = boughtStmt();
  // stats for the same product scope (not the star filter), for the header
  const sw = product ? 'WHERE product_id = :product' : '';
  const sargs = product ? { product } : {};
  const st = db.prepare(`SELECT COUNT(*) AS n, AVG(rating) AS a, SUM(photos != '[]') AS ph FROM reviews ${sw}`).get(sargs);
  const dist = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const d of db.prepare(`SELECT rating, COUNT(*) AS n FROM reviews ${sw} GROUP BY rating`).all(sargs)) dist[d.rating] = d.n;
  return {
    items: rows.slice(0, PAGE).map((r) => out(r, me, staff, bought)),
    more: rows.length > PAGE,
    stats: { count: st.n, avg: st.n ? Math.round(st.a * 10) / 10 : 0, photos: st.ph || 0, dist },
  };
}

function getOne(id, me, staff) {
  const r = db.prepare(`${SELECT} WHERE r.id = :id`).get({ id, me });
  return r ? out(r, me, staff, boughtStmt()) : null;
}

function comments(reviewId, me, staff) {
  return db.prepare(`SELECT c.*, u.first_name, u.last_name, u.username, u.photo_url FROM review_comments c
      LEFT JOIN users u ON u.id = c.user_id WHERE c.review_id = ? ORDER BY c.id`).all(reviewId)
    .map((c) => ({ id: c.id, text: c.text, created_at: c.created_at, author: { id: c.user_id, name: nameOf(c), photo_url: c.photo_url || '' },
      mine: c.user_id === me, can_delete: c.user_id === me || staff }));
}

function routes(app, { upload, can, notify, log }) {
  const isStaff = (req) => !!can(req);
  const fail = (res, code, error) => res.status(code).json({ error });

  app.get('/api/reviews', (req, res) => {
    res.json(list({ me: req.user.id, staff: isStaff(req), product: toInt(req.query.product) || null,
      filter: String(req.query.filter || ''), sort: String(req.query.sort || 'new'), offset: toInt(req.query.offset) }));
  });
  app.get('/api/reviews/:id(\\d+)', (req, res) => {
    const id = toInt(req.params.id);
    const r = getOne(id, req.user.id, isStaff(req));
    if (!r) return fail(res, 404, 'Отзыв не найден');
    res.json({ review: r, comments: comments(id, req.user.id, isStaff(req)) });
  });
  // products this user bought, so the form can suggest them first
  app.get('/api/reviews/mine/bought', (req, res) => {
    const rows = db.prepare(`SELECT DISTINCT json_extract(j.value, '$.product_id') AS id FROM orders o,
        json_each(CASE WHEN json_valid(o.items) THEN o.items ELSE '[]' END) j WHERE o.user_id = ? AND o.status != 'cancelled' ORDER BY o.id DESC`).all(req.user.id);
    const reviewed = new Set(db.prepare('SELECT product_id FROM reviews WHERE user_id = ?').all(req.user.id).map((r) => r.product_id));
    res.json(rows.map((r) => r.id).filter(Boolean).map((id) => ({ id, reviewed: reviewed.has(id) })));
  });
  app.post('/api/reviews/upload', upload.array('files', 4), (req, res) => {
    res.json({ urls: (req.files || []).map((f) => `/uploads/${f.filename}`) });
  });

  const reviewIn = (b) => {
    const rating = toInt(b.rating);
    if (rating < 1 || rating > 5) return { error: 'Поставьте оценку от 1 до 5 звёзд' };
    const text = str(b.text, 3000);
    const photos = photosIn(b.photos);
    if (text.length < 3 && !photos.length) return { error: 'Напишите пару слов о товаре' };
    return { rating, text, photos };
  };
  app.post('/api/reviews', (req, res) => {
    const b = req.body || {};
    const product = toInt(b.product_id);
    if (!db.prepare('SELECT 1 FROM products WHERE id = ?').get(product)) return fail(res, 400, 'Выберите товар');
    const v = reviewIn(b);
    if (v.error) return fail(res, 400, v.error);
    if (db.prepare('SELECT 1 FROM reviews WHERE user_id = ? AND product_id = ?').get(req.user.id, product)) {
      return fail(res, 400, 'Вы уже оставили отзыв на этот товар. Его можно изменить.');
    }
    if (db.prepare("SELECT COUNT(*) AS n FROM reviews WHERE user_id = ? AND created_at > datetime('now', '-1 day')").get(req.user.id).n >= 10) {
      return fail(res, 429, 'Слишком много отзывов за день, попробуйте завтра');
    }
    const r = db.prepare('INSERT INTO reviews (user_id, product_id, rating, text, photos) VALUES (?, ?, ?, ?, ?)')
      .run(req.user.id, product, v.rating, v.text, JSON.stringify(v.photos));
    const id = Number(r.lastInsertRowid);
    log(req.user.id, 'review', product, { review_id: id, rating: v.rating });
    res.json(getOne(id, req.user.id, isStaff(req)));
  });
  app.put('/api/reviews/:id(\\d+)', (req, res) => {
    const id = toInt(req.params.id);
    const cur = db.prepare('SELECT * FROM reviews WHERE id = ?').get(id);
    if (!cur) return fail(res, 404, 'Отзыв не найден');
    const staff = isStaff(req);
    if (cur.user_id !== req.user.id && !staff) return fail(res, 403, 'Это не ваш отзыв');
    const v = reviewIn(req.body || {});
    if (v.error) return fail(res, 400, v.error);
    db.prepare("UPDATE reviews SET rating = ?, text = ?, photos = ?, edited_by = ?, updated_at = datetime('now') WHERE id = ?")
      .run(v.rating, v.text, JSON.stringify(v.photos), cur.user_id === req.user.id ? 'author' : 'staff', id);
    res.json(getOne(id, req.user.id, staff));
  });
  app.delete('/api/reviews/:id(\\d+)', (req, res) => {
    const id = toInt(req.params.id);
    const cur = db.prepare('SELECT * FROM reviews WHERE id = ?').get(id);
    if (!cur) return res.json({ ok: true });
    if (cur.user_id !== req.user.id && !isStaff(req)) return fail(res, 403, 'Это не ваш отзыв');
    db.prepare('DELETE FROM review_comments WHERE review_id = ?').run(id);
    db.prepare('DELETE FROM review_likes WHERE review_id = ?').run(id);
    db.prepare('DELETE FROM reviews WHERE id = ?').run(id);
    res.json({ ok: true });
  });
  app.post('/api/reviews/:id(\\d+)/like', (req, res) => {
    const id = toInt(req.params.id);
    if (!db.prepare('SELECT 1 FROM reviews WHERE id = ?').get(id)) return fail(res, 404, 'Отзыв не найден');
    const on = req.body?.on !== false;
    if (on) db.prepare('INSERT OR IGNORE INTO review_likes (review_id, user_id) VALUES (?, ?)').run(id, req.user.id);
    else db.prepare('DELETE FROM review_likes WHERE review_id = ? AND user_id = ?').run(id, req.user.id);
    res.json({ liked: on, likes: db.prepare('SELECT COUNT(*) AS n FROM review_likes WHERE review_id = ?').get(id).n });
  });
  app.post('/api/reviews/:id(\\d+)/comments', (req, res) => {
    const id = toInt(req.params.id);
    const rv = db.prepare('SELECT r.*, p.title AS p_title FROM reviews r LEFT JOIN products p ON p.id = r.product_id WHERE r.id = ?').get(id);
    if (!rv) return fail(res, 404, 'Отзыв не найден');
    const text = str(req.body?.text, 1000);
    if (!text) return fail(res, 400, 'Напишите комментарий');
    if (db.prepare("SELECT COUNT(*) AS n FROM review_comments WHERE user_id = ? AND created_at > datetime('now', '-1 hour')").get(req.user.id).n >= 30) {
      return fail(res, 429, 'Слишком много комментариев, передохните немного');
    }
    db.prepare('INSERT INTO review_comments (review_id, user_id, text) VALUES (?, ?, ?)').run(id, req.user.id, text);
    if (rv.user_id !== req.user.id) {
      const who = nameOf(req.user);
      notify(rv.user_id, `💬 ${who} ответил(а) на ваш отзыв${rv.p_title ? ` о «${rv.p_title}»` : ''}:\n«${text.slice(0, 200)}»`);
    }
    res.json({ comments: comments(id, req.user.id, isStaff(req)) });
  });
  app.delete('/api/reviews/comments/:cid(\\d+)', (req, res) => {
    const c = db.prepare('SELECT * FROM review_comments WHERE id = ?').get(toInt(req.params.cid));
    if (!c) return res.json({ ok: true });
    if (c.user_id !== req.user.id && !isStaff(req)) return fail(res, 403, 'Это не ваш комментарий');
    db.prepare('DELETE FROM review_comments WHERE id = ?').run(c.id);
    res.json({ ok: true });
  });
}

module.exports = { routes, ratings };
