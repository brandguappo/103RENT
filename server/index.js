const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const { db, DATA_DIR, getSettings, tx } = require('./db');
const rent = require('./rent');
if (process.env.SEED_DEMO === '1') require('./seed').seed();
const { authMiddleware, can, GRANTABLE, OWNER_IDS, OWNER_USERNAMES, BOT_TOKEN } = require('./auth');
const bot = require('./bot');
const ref = require('./referrals');
const act = require('./activity');
const reviews = require('./reviews');
const vk = require('./vk');
const chat = require('./chat');
const comments = require('./comments');
const stats = require('./stats');

const PORT = Number(process.env.PORT || 3000);
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

const STATUSES = ['new', 'calculating', 'payment', 'shipped', 'delivered', 'cancelled'];

// ---------- helpers ----------
const toInt = (v, d = 0) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : d);
const str = (v, max = 500) => String(v ?? '').trim().slice(0, max);
const jsonObj = (v) => { try { const o = typeof v === 'string' ? JSON.parse(v) : v; return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch { return null; } };
const jsonArr = (v) => { try { const a = typeof v === 'string' ? JSON.parse(v) : v; return Array.isArray(a) ? a : []; } catch { return []; } };

// "38/39/40", "38, 39", "38 39" -> ["38","39","40"]; keeps "US 9" or "42.5" intact
function splitSizes(list) {
  const out = [];
  for (const raw of list) {
    // half sizes: «37,5» or «37.5» is one size, not «37» and «5» (stored with a comma)
    for (let part of String(raw).replace(/(\d)[.,]5(?!\d)/g, '$1\u00a75').split(/[,;/|\\]+/)) {
      part = part.replace(/\u00a75/g, ',5').trim();
      const bits = part.split(/\s+/);
      for (const s of bits.length > 1 && bits.every((x) => /^\d+([.,]\d+)?$/.test(x)) ? bits : [part]) {
        const v = s.trim().slice(0, 20);
        if (v && !out.includes(v)) out.push(v);
      }
    }
  }
  return out;
}

function productOut(p) {
  if (!p) return p;
  const sizes = splitSizes(jsonArr(p.sizes));
  const { look, model3d, ...rest } = p; // leftovers of the removed «Лук» tab
  return {
    ...rest,
    specs: jsonArr(p.specs),
    sizes,
    sizes_out: jsonArr(p.sizes_out).map(String).filter((s) => sizes.includes(s)),
    category_ids: (() => { const ids = jsonArr(p.category_ids).map(Number).filter(Boolean); return ids.length ? ids : p.category_id ? [p.category_id] : []; })(),
    sku: p.sku || '',
    price_week: p.price_week || null,
    price_month: p.price_month || null,
    deposit: p.deposit || 0,
    engine_cc: p.engine_cc || null,
    year: p.year || null,
    style: p.style || '',
    min_days: Math.max(1, p.min_days || 1),
    images: jsonArr(p.images),
    in_stock: !!p.in_stock,
    is_active: !!p.is_active,
    scheduled: !!(p.publish_at && p.publish_at > nowIso()),
  };
}
const nowIso = () => new Date().toISOString();
// A product is visible to customers when it is active and its publish time (if any) has come
const LIVE = `is_active = 1 AND (publish_at IS NULL OR publish_at <= :now)`;
function publishIn(v) {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
function orderOut(o) {
  if (!o) return o;
  return { ...o, items: jsonArr(o.items), history: jsonArr(o.history) };
}
function productIn(b) {
  return {
    title: str(b.title, 200),
    brand: str(b.brand, 100),
    sku: str(b.sku, 60),
    ...(() => {
      const ids = [...new Set((Array.isArray(b.category_ids) ? b.category_ids : b.category_id ? [b.category_id] : []).map((x) => toInt(x)).filter((x) => x > 0))]
        .filter((x) => db.prepare('SELECT 1 FROM categories WHERE id = ?').get(x));
      return { category_id: ids[0] || null, category_ids: JSON.stringify(ids) };
    })(),
    price: Math.max(0, toInt(b.price)),
    old_price: b.old_price ? Math.max(0, toInt(b.old_price)) : null,
    price_week: b.price_week ? Math.max(0, toInt(b.price_week)) : null,
    price_month: b.price_month ? Math.max(0, toInt(b.price_month)) : null,
    deposit: Math.max(0, toInt(b.deposit)),
    engine_cc: b.engine_cc ? Math.min(2000, Math.max(0, toInt(b.engine_cc))) || null : null,
    year: b.year ? Math.min(2100, Math.max(1950, toInt(b.year))) : null,
    style: str(b.style, 200),
    min_days: Math.min(180, Math.max(1, toInt(b.min_days) || 1)),
    description: str(b.description, 5000),
    specs: JSON.stringify(jsonArr(b.specs).map((s) => ({ label: str(s.label, 60), value: str(s.value, 200) })).filter((s) => s.value)),
    sizes: JSON.stringify(splitSizes(jsonArr(b.sizes))),
    sizes_out: JSON.stringify(splitSizes(jsonArr(b.sizes_out)).filter((s) => splitSizes(jsonArr(b.sizes)).includes(s))),
    images: JSON.stringify(jsonArr(b.images).map((s) => str(s, 300)).filter((s) => s.startsWith('/uploads/') || s.startsWith('https://'))),
    in_stock: b.in_stock === false ? 0 : 1,
    is_active: b.is_active === false ? 0 : 1,
    sort: toInt(b.sort),
    publish_at: publishIn(b.publish_at),
  };
}

// ---------- static ----------
app.use('/uploads', express.static(path.join(DATA_DIR, 'uploads'), { maxAge: '30d', immutable: true }));
// no-cache: Telegram's webview must pick up new versions right after deploy
app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: 0 }));

// ---------- public catalog ----------
app.get('/api/catalog', (req, res) => {
  const categories = db.prepare('SELECT id, name FROM categories ORDER BY sort, id').all();
  const likes = act.likeCounts();
  const rating = reviews.ratings();
  const products = db.prepare(`SELECT * FROM products WHERE ${LIVE} ORDER BY sort, id DESC`).all({ now: nowIso() })
    .map(productOut).map((p) => ({ ...p, sku: '', likes: likes[p.id] || 0, rating: rating[p.id] || null })); // sku is the plate: staff only
  res.json({ categories, products, settings: publicSettings() });
});
app.get('/api/products/:id', (req, res) => {
  const p = db.prepare(`SELECT * FROM products WHERE id = :id AND ${LIVE}`).get({ id: toInt(req.params.id), now: nowIso() });
  if (!p) return res.status(404).json({ error: 'Байк не найден' });
  res.json({ ...productOut(p), sku: '', likes: act.likesOf(p.id), rating: reviews.ratings()[p.id] || null });
});
function publicSettings() {
  const s = getSettings();
  return {
    shop_name: s.shop_name, tagline: s.tagline, location: s.location,
    operator_username: s.operator_username, currencies: s.currencies,
    delivery_text: s.delivery_text, pickup_text: s.pickup_text, slogan: s.slogan,
    rent: rent.rentSettings(),
    vk: vk.publicConfig(),
  };
}

// ---------- authenticated ----------
app.use('/api', authMiddleware);

app.get('/api/me', (req, res) => {
  const size = db.prepare('SELECT pref_size FROM users WHERE id = ?').get(req.user.id)?.pref_size || '';
  res.json({ user: req.user, platform: req.user.platform === 'vk' ? 'vk' : 'tg', role: req.role, permissions: req.permissions, title: req.title || '', size, bot_username: bot.username() });
});
app.put('/api/me/size', (req, res) => {
  const size = str(req.body?.size, 20);
  db.prepare('UPDATE users SET pref_size = ? WHERE id = ?').run(size || null, req.user.id);
  if (size) act.log(req.user.id, 'size', null, { size });
  res.json({ size });
});

// ---------- photo uploads (staff: products; customers: review photos) ----------
const upload = multer({
  storage: multer.diskStorage({
    destination: path.join(DATA_DIR, 'uploads'),
    filename: (req, file, cb) => {
      const ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' }[file.mimetype] || '.jpg';
      cb(null, `${Date.now().toString(36)}-${crypto.randomBytes(6).toString('hex')}${ext}`);
    },
  }),
  limits: { fileSize: 10 * 1024 * 1024, files: 10 },
  fileFilter: (req, file, cb) => cb(null, ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)),
});

// ---------- reviews: a shared wall with stars, photos, likes and comments ----------
chat.routes(app, { can, bot });
comments.routes(app, { log: act.log, notifyStaff: bot.notifyStaff, notifyUser: bot.notifyUser });
stats.routes(app);
reviews.routes(app, { upload, can: (req) => req.permissions.includes('products'), notify: bot.send, log: act.log });

// ---------- likes (favorites) & customer actions ----------
app.get('/api/favs', (req, res) => res.json(act.favIds(req.user.id)));
app.post('/api/favs/sync', (req, res) => res.json(act.syncFavs(req.user.id, jsonArr(req.body?.ids).map(Number))));
app.put('/api/favs/:id', (req, res) => {
  const id = toInt(req.params.id);
  if (!db.prepare('SELECT 1 FROM products WHERE id = ?').get(id)) return res.status(404).json({ error: 'Байк не найден' });
  res.json(act.setFav(req.user.id, id, req.body?.on !== false));
});
app.post('/api/activity', (req, res) => {
  const type = req.body?.type;
  const id = toInt(req.body?.product_id);
  if (!['view', 'cart_add', 'share'].includes(type) || !db.prepare('SELECT 1 FROM products WHERE id = ?').get(id)) return res.json({ ok: false });
  act.log(req.user.id, type, id, type === 'cart_add' ? { size: str(req.body.size, 20) } : {});
  res.json({ ok: true });
});
// any staff member (owner or employee with some access) can see the feed
app.get('/api/admin/activity', (req, res) => {
  if (!req.permissions?.length) return res.status(403).json({ error: 'Недостаточно прав' });
  res.json(act.feed({ type: String(req.query.type || ''), userId: toInt(req.query.user), before: toInt(req.query.before), q: str(req.query.q, 60) }));
});

app.get('/api/profile', (req, res) => {
  res.json(ref.profile(req.user.id, bot.username(), req.user.platform === 'vk' ? 'vk' : 'tg'));
});

app.post('/api/orders', (req, res) => {
  const b = req.body || {};
  const name = str(b.name, 100);
  const phone = str(b.phone, 40);
  const delivery = b.delivery === 'pickup' ? 'pickup' : 'world';
  const address = delivery === 'pickup' ? (getSettings().pickup_text || 'Самовывоз') : str(b.address, 500);
  if (!name || !phone || !address) return res.status(400).json({ error: 'Заполните имя, телефон и адрес' });
  if (phone.replace(/\D/g, '').length < 7) return res.status(400).json({ error: 'Проверьте номер телефона' });
  const raw = jsonArr(b.items).slice(0, 50);
  if (!raw.length) return res.status(400).json({ error: 'Корзина пуста' });

  const getP = db.prepare(`SELECT * FROM products WHERE id = :id AND ${LIVE}`);
  const items = [];
  for (const it of raw) {
    const p = productOut(getP.get({ id: toInt(it.product_id), now: nowIso() }));
    if (!p) return res.status(400).json({ error: 'Некоторые товары больше недоступны. Обновите корзину.' });
    if (!p.in_stock) return res.status(400).json({ error: `«${p.title}» сейчас нет в наличии` });
    const qty = Math.min(20, Math.max(1, toInt(it.qty, 1)));
    const size = str(it.size, 20);
    if (p.sizes.length && !p.sizes.includes(size)) return res.status(400).json({ error: `Выберите размер для «${p.title}»` });
    if (p.sizes_out.includes(size)) return res.status(400).json({ error: `Размера ${size} для «${p.title}» нет в наличии` });
    items.push({ product_id: p.id, title: p.title, brand: p.brand, price: p.price, qty, size, image: p.images[0] || '' });
  }
  const subtotal = items.reduce((s, i) => s + i.price * i.qty, 0);
  const price = ref.priceOrder(req.user.id, subtotal, b.use_points === true);
  const total = price.total;
  const currency = ['RUB', 'USD', 'USDT'].includes(b.currency) ? b.currency : 'RUB';
  const history = JSON.stringify([{ status: 'new', at: new Date().toISOString() }]);
  let order;
  tx(() => {
    const r = db.prepare(`INSERT INTO orders (user_id, username, name, phone, address, comment, currency, delivery, items, total, history,
        subtotal, discount_pct, discount_amount, points_used)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      req.user.id, req.user.username || null, name, phone, address, str(b.comment, 1000), currency, delivery,
      JSON.stringify(items), total, history, subtotal, price.discount_pct, price.discount_amount, price.points_used);
    if (price.points_used) ref.addPoints(req.user.id, -price.points_used, 'spent', `Оплата заказа №${r.lastInsertRowid}`, Number(r.lastInsertRowid));
    order = db.prepare('SELECT * FROM orders WHERE id = ?').get(r.lastInsertRowid);
  });
  bot.notifyNewOrder(order);
  act.log(req.user.id, 'order', items[0]?.product_id || null, { order_id: order.id, total: order.total, count: items.reduce((s, i) => s + i.qty, 0),
    titles: items.map((i) => i.title + (i.size ? ` (${i.size})` : '')).slice(0, 5) });
  res.json(orderOut(order));
});

rent.routes(app, { str, toInt, jsonArr, productOut, LIVE, nowIso, ref, bot, act });

app.get('/api/orders', (req, res) => {
  const rows = db.prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT 100').all(req.user.id);
  res.json(rows.map(orderOut));
});
app.get('/api/orders/:id', (req, res) => {
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(toInt(req.params.id));
  if (!o || (o.user_id !== req.user.id && !req.permissions.includes('orders'))) {
    return res.status(404).json({ error: 'Заказ не найден' });
  }
  res.json(orderOut(o));
});

// ---------- admin: uploads ----------
app.post('/api/admin/upload', can('products'), upload.array('files', 10), (req, res) => {
  res.json({ urls: (req.files || []).map((f) => `/uploads/${f.filename}`) });
});

// ---------- admin: products & categories ----------
app.get('/api/admin/products', can('products'), (req, res) => {
  res.json(db.prepare('SELECT * FROM products ORDER BY sort, id DESC').all().map(productOut));
});
app.get('/api/admin/products/:id', can('products'), (req, res) => {
  const p = db.prepare('SELECT * FROM products WHERE id = ?').get(toInt(req.params.id));
  if (!p) return res.status(404).json({ error: 'Байк не найден' });
  res.json(productOut(p));
});
app.post('/api/admin/products', can('products'), (req, res) => {
  const p = productIn(req.body || {});
  if (!p.title) return res.status(400).json({ error: 'Укажите название' });
  const r = db.prepare(`INSERT INTO products (title, brand, sku, category_id, category_ids, price, old_price, description, specs, sizes, sizes_out, images, in_stock, is_active, sort, publish_at, price_week, price_month, deposit, engine_cc, year, style, min_days)
    VALUES (:title, :brand, :sku, :category_id, :category_ids, :price, :old_price, :description, :specs, :sizes, :sizes_out, :images, :in_stock, :is_active, :sort, :publish_at, :price_week, :price_month, :deposit, :engine_cc, :year, :style, :min_days)`).run(p);
  res.json(productOut(db.prepare('SELECT * FROM products WHERE id = ?').get(r.lastInsertRowid)));
});
app.put('/api/admin/products/:id', can('products'), (req, res) => {
  const p = productIn(req.body || {});
  if (!p.title) return res.status(400).json({ error: 'Укажите название' });
  const id = toInt(req.params.id);
  const r = db.prepare(`UPDATE products SET title=:title, brand=:brand, sku=:sku, category_id=:category_id, category_ids=:category_ids, price=:price, old_price=:old_price,
    description=:description, specs=:specs, sizes=:sizes, sizes_out=:sizes_out, images=:images, in_stock=:in_stock, is_active=:is_active, sort=:sort, publish_at=:publish_at,
    price_week=:price_week, price_month=:price_month, deposit=:deposit, engine_cc=:engine_cc, year=:year, style=:style, min_days=:min_days, updated_at=datetime('now') WHERE id=:id`).run({ ...p, id });
  if (!r.changes) return res.status(404).json({ error: 'Байк не найден' });
  res.json(productOut(db.prepare('SELECT * FROM products WHERE id = ?').get(id)));
});
app.delete('/api/admin/products/:id', can('products'), (req, res) => {
  db.prepare('DELETE FROM products WHERE id = ?').run(toInt(req.params.id));
  res.json({ ok: true });
});

app.get('/api/admin/categories', can('products'), (req, res) => {
  res.json(db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id
      OR EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(p.category_ids) THEN p.category_ids ELSE '[]' END) j WHERE j.value = c.id)) AS count
    FROM categories c ORDER BY sort, id`).all());
});
app.post('/api/admin/categories', can('products'), (req, res) => {
  const name = str(req.body?.name, 60);
  if (!name) return res.status(400).json({ error: 'Укажите название' });
  const max = db.prepare('SELECT COALESCE(MAX(sort), 0) AS m FROM categories').get().m;
  const r = db.prepare('INSERT INTO categories (name, sort) VALUES (?, ?)').run(name, max + 1);
  res.json({ id: Number(r.lastInsertRowid), name });
});
app.put('/api/admin/categories/:id', can('products'), (req, res) => {
  const name = str(req.body?.name, 60);
  if (!name) return res.status(400).json({ error: 'Укажите название' });
  db.prepare('UPDATE categories SET name = ?, sort = ? WHERE id = ?').run(name, toInt(req.body.sort), toInt(req.params.id));
  res.json({ ok: true });
});
app.delete('/api/admin/categories/:id', can('products'), (req, res) => {
  const cid = toInt(req.params.id);
  tx(() => {
    db.prepare('DELETE FROM categories WHERE id = ?').run(cid);
    for (const p of db.prepare('SELECT id, category_id, category_ids FROM products').all()) {
      const ids = productOut(p).category_ids;
      if (!ids.includes(cid)) continue;
      const left = ids.filter((x) => x !== cid);
      db.prepare('UPDATE products SET category_id = ?, category_ids = ? WHERE id = ?').run(left[0] || null, JSON.stringify(left), p.id);
    }
  });
  res.json({ ok: true });
});

// ---------- admin: orders ----------
app.get('/api/admin/orders', can('orders'), (req, res) => {
  const status = STATUSES.includes(req.query.status) ? req.query.status : null;
  const q = str(req.query.q, 100);
  let sql = 'SELECT * FROM orders WHERE 1=1';
  const args = [];
  if (status) { sql += ' AND status = ?'; args.push(status); }
  if (q) {
    sql += ' AND (CAST(id AS TEXT) = ? OR name LIKE ? OR phone LIKE ? OR username LIKE ?)';
    args.push(q.replace('#', '').replace('№', ''), `%${q}%`, `%${q}%`, `%${q.replace('@', '')}%`);
  }
  sql += ' ORDER BY id DESC LIMIT 300';
  const counts = {};
  for (const r of db.prepare('SELECT status, COUNT(*) AS n FROM orders GROUP BY status').all()) counts[r.status] = r.n;
  res.json({ orders: db.prepare(sql).all(...args).map(orderOut), counts });
});
app.patch('/api/admin/orders/:id', can('orders'), (req, res) => {
  const id = toInt(req.params.id);
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  if (!o) return res.status(404).json({ error: 'Заказ не найден' });
  const b = req.body || {};
  const history = jsonArr(o.history);
  let status = o.status;
  if (b.status && b.status !== o.status) {
    if (!STATUSES.includes(b.status)) return res.status(400).json({ error: 'Неизвестный статус' });
    status = b.status;
    history.push({ status, at: new Date().toISOString(), by: req.user.username || req.user.first_name || String(req.user.id) });
  }
  const managerNote = b.manager_note !== undefined ? str(b.manager_note, 2000) : o.manager_note;
  db.prepare("UPDATE orders SET status = ?, history = ?, manager_note = ?, updated_at = datetime('now') WHERE id = ?")
    .run(status, JSON.stringify(history), managerNote, id);
  const updated = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  if (status !== o.status) {
    for (const n of ref.onStatusChange(o, updated)) bot.send(n.chat_id, n.text);
  }
  if (status !== o.status && b.notify !== false) bot.notifyStatus(updated);
  res.json(orderOut(updated));
});

app.get('/api/admin/stats', (req, res) => {
  if (!req.permissions.length) return res.status(403).json({ error: 'Недостаточно прав' });
  const one = (sql) => db.prepare(sql).get();
  res.json({
    products: one('SELECT COUNT(*) AS n FROM products').n,
    active_orders: one("SELECT COUNT(*) AS n FROM orders WHERE status IN ('new','calculating','payment')").n,
    new_orders: one("SELECT COUNT(*) AS n FROM orders WHERE status = 'new'").n,
    month_total: one("SELECT COALESCE(SUM(total),0) AS n FROM orders WHERE status != 'cancelled' AND created_at >= date('now','start of month')").n,
  });
});

// ---------- admin: staff ----------
function staffOut(s) {
  const u = s.telegram_id ? db.prepare('SELECT username, first_name, last_name FROM users WHERE id = ?').get(s.telegram_id) : null;
  return { ...s, permissions: jsonArr(s.permissions), user: u || null };
}
function parseStaffInput(b, req) {
  let ident = str(b.ident, 64).replace(/^@/, '').replace(/^https?:\/\/t\.me\//, '');
  // VK employee: "vk.com/id123", "id123" or "vk123" → stored under the VK user id (negative)
  const vkm = /^(?:(?:https?:\/\/)?(?:m\.)?vk\.com\/id|id|vk:?\s*)(\d{1,12})$/i.exec(ident);
  if (vkm) {
    const permissions = jsonArr(b.permissions).filter((p) => GRANTABLE.includes(p));
    return { telegram_id: vk.toInternal(vkm[1]), username: null, permissions, title: str(b.title, 60) };
  }
  const telegram_id = /^\d{4,}$/.test(ident) ? Number(ident) : null;
  const username = telegram_id ? null : ident.toLowerCase();
  if (!telegram_id && !/^[a-z0-9_]{4,32}$/.test(username || '')) return { error: 'Укажите @username, числовой Telegram ID или ссылку vk.com/id…' };
  const permissions = jsonArr(b.permissions).filter((p) => GRANTABLE.includes(p));
  return { telegram_id, username, permissions, title: str(b.title, 60) };
}
app.get('/api/admin/staff', can('staff'), (req, res) => {
  res.json(db.prepare('SELECT * FROM staff ORDER BY id').all().map(staffOut));
});
app.post('/api/admin/staff', can('staff'), (req, res) => {
  const s = parseStaffInput(req.body || {}, req);
  if (s.error) return res.status(400).json(s);
  if (s.telegram_id && db.prepare('SELECT 1 FROM staff WHERE telegram_id = ?').get(s.telegram_id)) {
    return res.status(400).json({ error: 'Этот сотрудник уже добавлен' });
  }
  if (s.username && db.prepare('SELECT 1 FROM staff WHERE username = ?').get(s.username)) {
    return res.status(400).json({ error: 'Этот сотрудник уже добавлен' });
  }
  // If the user has opened the app before, bind the id right away
  let tid = s.telegram_id;
  if (!tid && s.username) tid = db.prepare('SELECT id FROM users WHERE lower(username) = ?').get(s.username)?.id || null;
  const r = db.prepare('INSERT INTO staff (telegram_id, username, title, permissions) VALUES (?, ?, ?, ?)')
    .run(tid, s.username, s.title, JSON.stringify(s.permissions));
  res.json(staffOut(db.prepare('SELECT * FROM staff WHERE id = ?').get(r.lastInsertRowid)));
});
app.put('/api/admin/staff/:id', can('staff'), (req, res) => {
  const id = toInt(req.params.id);
  const cur = db.prepare('SELECT * FROM staff WHERE id = ?').get(id);
  if (!cur) return res.status(404).json({ error: 'Сотрудник не найден' });
  if (cur.telegram_id === req.user.id) return res.status(400).json({ error: 'Нельзя менять свои права' });
  const permissions = jsonArr(req.body?.permissions).filter((p) => GRANTABLE.includes(p));
  db.prepare('UPDATE staff SET permissions = ?, title = ? WHERE id = ?').run(JSON.stringify(permissions), str(req.body?.title, 60), id);
  res.json(staffOut(db.prepare('SELECT * FROM staff WHERE id = ?').get(id)));
});
app.delete('/api/admin/staff/:id', can('staff'), (req, res) => {
  const cur = db.prepare('SELECT * FROM staff WHERE id = ?').get(toInt(req.params.id));
  if (cur && cur.telegram_id === req.user.id) return res.status(400).json({ error: 'Нельзя удалить себя' });
  db.prepare('DELETE FROM staff WHERE id = ?').run(toInt(req.params.id));
  res.json({ ok: true });
});

// ---------- admin: customer points (cash exchange via operator) ----------
app.get('/api/admin/points', can('orders'), (req, res) => {
  const q = String(req.query.q || '').trim().replace(/^@/, '');
  const rows = db.prepare(`SELECT u.id, u.username, u.first_name, u.last_name,
      COALESCE((SELECT SUM(delta) FROM points_ledger p WHERE p.user_id = u.id), 0) AS balance
    FROM users u
    WHERE (:q = '' AND EXISTS (SELECT 1 FROM points_ledger p WHERE p.user_id = u.id))
       OR (:q <> '' AND (CAST(u.id AS TEXT) = :q OR LOWER(u.username) LIKE LOWER(:q) || '%' OR LOWER(u.first_name) LIKE LOWER(:q) || '%'))
    ORDER BY balance DESC LIMIT 50`).all({ q });
  res.json(rows);
});
app.post('/api/admin/points', can('orders'), (req, res) => {
  const b = req.body || {};
  const userId = Number(b.user_id);
  const amount = Math.floor(Number(b.amount));
  if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(userId)) return res.status(404).json({ error: 'Клиент не найден' });
  if (!amount) return res.status(400).json({ error: 'Укажите количество баллов' });
  const bal = ref.balance(userId);
  if (amount < 0 && -amount > bal) return res.status(400).json({ error: `На счёте только ${bal} баллов` });
  const note = str(b.note, 200) || (amount < 0 ? 'Обмен на деньги у оператора' : 'Начисление от 103 RENT');
  ref.addPoints(userId, amount, 'manual', note);
  const now = ref.balance(userId);
  bot.send(userId, amount < 0
    ? `💸 Списано ${-amount} баллов: ${note}. Остаток: ${now}.`
    : `🎁 +${amount} баллов: ${note}. Баланс: ${now}.`);
  res.json({ ok: true, balance: now });
});

// ---------- admin: settings ----------
const SETTING_KEYS = ['shop_name', 'tagline', 'location', 'operator_username', 'currencies', 'delivery_text', 'pickup_text', 'slogan', 'ref_pct', 'ref_pct_top', 'ref_top_at', 'delivery_price', 'free_delivery_days'];
app.get('/api/admin/settings', can('settings'), (req, res) => res.json(getSettings()));
app.put('/api/admin/settings', can('settings'), (req, res) => {
  const b = req.body || {};
  const up = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  tx(() => {
    for (const k of SETTING_KEYS) {
      if (b[k] === undefined) continue;
      let v = str(b[k], 300);
      if (k === 'operator_username') v = v.replace(/^@/, '').replace(/^https?:\/\/t\.me\//, '');
      up.run(k, v);
    }
  });
  bot.setupProfile(); // refresh bot description with new texts
  res.json(getSettings());
});

// ---------- errors ----------
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Файл больше 10 МБ' : 'Ошибка сервера' });
});

app.listen(PORT, () => {
  console.log(`103 RENT listening on :${PORT}`);
  console.log(`[config] BOT_TOKEN: ${BOT_TOKEN ? `задан (${BOT_TOKEN.split(':')[0]}:…)` : 'НЕ ЗАДАН'}`);
  console.log(`[config] OWNER_IDS: ${[...OWNER_IDS, ...OWNER_USERNAMES.map((u) => '@' + u)].join(', ') || 'НЕ ЗАДАН'}`);
  console.log(`[config] WEBAPP_URL: ${bot.WEBAPP_URL || 'не задан'}`);
  console.log(`[config] ВКонтакте: ${vk.enabled() ? `включён (app ${vk.VK_APP_ID || '?'}, сообщество ${vk.VK_GROUP_ID || 'не задано'}, сообщения ${vk.hasToken() ? 'да' : 'нет ключа'}, владельцы ${vk.OWNER_VK_IDS.join(', ') || 'не заданы'})` : 'выключен (нет VK_APP_SECRET)'}`);
  if (process.env.DEV_MODE === '1') console.warn('[config] DEV_MODE=1 — вход без Telegram разрешён, на проде выключите!');
  vk.resolveOwnerNames().catch(() => {});
  bot.startPolling();
});
