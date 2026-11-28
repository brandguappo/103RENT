// SQLite storage (built into Node.js 22+, no native modules needed)
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(path.join(DATA_DIR, 'uploads'), { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'shop.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,            -- Telegram user id
  username TEXT,
  first_name TEXT,
  last_name TEXT,
  last_seen TEXT
);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  brand TEXT DEFAULT '',
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  price INTEGER NOT NULL DEFAULT 0,          -- in RUB
  old_price INTEGER,
  description TEXT DEFAULT '',
  specs TEXT DEFAULT '[]',                   -- JSON [{label, value}]
  sizes TEXT DEFAULT '[]',                   -- JSON ["S","M"] / ["40","41"]
  images TEXT DEFAULT '[]',                  -- JSON ["/uploads/x.jpg"]
  in_stock INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  username TEXT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  address TEXT NOT NULL,
  comment TEXT DEFAULT '',
  currency TEXT DEFAULT 'RUB',
  delivery TEXT DEFAULT 'world',            -- 'pickup' | 'world'
  items TEXT NOT NULL,                       -- JSON snapshot of cart
  total INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',
  history TEXT NOT NULL DEFAULT '[]',        -- JSON [{status, at, by, note}]
  manager_note TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS staff (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  telegram_id INTEGER UNIQUE,                -- filled once known
  username TEXT,                             -- lowercased, without @
  title TEXT DEFAULT '',                     -- e.g. "Менеджер"
  permissions TEXT NOT NULL DEFAULT '[]',    -- JSON ["products","orders","staff","settings"]
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
`);

// Migration: delivery method column for databases created before it existed
if (!db.prepare('PRAGMA table_info(orders)').all().some((c) => c.name === 'delivery')) {
  db.exec("ALTER TABLE orders ADD COLUMN delivery TEXT DEFAULT 'world'");
}

// Migration: scheduled publishing (ISO UTC time; NULL = published right away)
if (!db.prepare('PRAGMA table_info(products)').all().some((c) => c.name === 'category_ids')) {
  // a product can live in several categories; category_id stays as the main (first) one
  db.exec("ALTER TABLE products ADD COLUMN category_ids TEXT DEFAULT '[]'");
  db.exec("UPDATE products SET category_ids = json_array(category_id) WHERE category_id IS NOT NULL");
}
if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'pref_size')) {
  db.exec('ALTER TABLE users ADD COLUMN pref_size TEXT'); // "my size" filter in the catalog
}
if (!db.prepare('PRAGMA table_info(products)').all().some((c) => c.name === 'sizes_out')) {
  db.exec("ALTER TABLE products ADD COLUMN sizes_out TEXT DEFAULT '[]'"); // sizes that are out of stock
}
if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'first_seen')) {
  db.exec('ALTER TABLE users ADD COLUMN first_seen TEXT'); // first visit, for audience stats
}
if (!db.prepare('PRAGMA table_info(products)').all().some((c) => c.name === 'sku')) {
  db.exec("ALTER TABLE products ADD COLUMN sku TEXT DEFAULT ''"); // артикул
}
if (!db.prepare('PRAGMA table_info(products)').all().some((c) => c.name === 'publish_at')) {
  db.exec('ALTER TABLE products ADD COLUMN publish_at TEXT');
}

// 103 RENT: bike prices per week/month and deposit; booking dates, package and delivery point
const addCol = (table, col, def) => {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
};
addCol('products', 'price_week', 'INTEGER');
addCol('products', 'price_month', 'INTEGER');
addCol('products', 'deposit', 'INTEGER DEFAULT 0');
// bike passport: engine, year, wrap/tuning, minimum rental days (sku holds the plate number)
addCol('products', 'engine_cc', 'INTEGER');
addCol('products', 'year', 'INTEGER');
addCol('products', 'style', "TEXT DEFAULT ''");
addCol('products', 'min_days', 'INTEGER DEFAULT 1');
// demo bikes kept the engine size in specs: move it to its own field
for (const r of db.prepare("SELECT id, specs FROM products WHERE engine_cc IS NULL").all()) {
  let specs = []; try { specs = JSON.parse(r.specs || '[]'); } catch {}
  const s = specs.find((x) => /объём/i.test(x.label || ''));
  const cc = s && parseInt(s.value, 10);
  if (cc) db.prepare('UPDATE products SET engine_cc = ?, specs = ? WHERE id = ?').run(cc, JSON.stringify(specs.filter((x) => x !== s)), r.id);
}
for (const [c, d] of [['bike_id', 'INTEGER'], ['date_from', 'TEXT'], ['date_to', 'TEXT'], ['days', 'INTEGER'], ['package', 'TEXT'],
  ['lat', 'REAL'], ['lng', 'REAL'], ['delivery_time', "TEXT DEFAULT ''"], ['deposit', 'INTEGER DEFAULT 0'], ['delivery_fee', 'INTEGER DEFAULT 0']]) addCol('orders', c, d);

// Order numbers start from 1001
const seq = db.prepare("SELECT seq FROM sqlite_sequence WHERE name='orders'").get();
if (!seq) {
  db.exec("INSERT INTO sqlite_sequence (name, seq) VALUES ('orders', 1000)");
}

const DEFAULT_SETTINGS = {
  shop_name: '103 RENT',
  tagline: 'Кастомные байки в аренду',
  location: 'Пхукет',
  operator_username: process.env.OPERATOR_USERNAME || '',
  currencies: 'Наличные · перевод · USDT',
  delivery_text: 'Доставка к отелю или вилле по всему Пхукету',
  pickup_text: 'Самовывоз: Патонг',
  slogan: 'Кастомные байки по всему Пхукету',
  delivery_price: '200',
  free_delivery_days: '7',
};
const insSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) insSetting.run(k, v);

function getSettings() {
  const out = {};
  for (const r of db.prepare('SELECT key, value FROM settings').all()) out[r.key] = r.value;
  return out;
}

function tx(fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

module.exports = { db, DATA_DIR, getSettings, tx };
