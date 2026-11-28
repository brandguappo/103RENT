// Referral program: personal invite links, tiers, points (1 point = 1 ₽)
//
// Rules (see README "Реферальная программа"):
// - A friend counts as "invited" once they open the shop or the bot through your link.
//   Tiers are based on invited friends: 5 → 10% personal discount, 10 → 15%.
// - A friend becomes "active" after their first completed (delivered) order (shown for info).
// - Every completed order of an invited friend gives you ref_points_per_order points (500 by default).
// - Points can pay for any part of an order, or be exchanged for cash with the operator;
//   they are refunded if the order is cancelled.
const { db, getSettings } = require('./db');

db.exec(`
CREATE TABLE IF NOT EXISTS points_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  delta INTEGER NOT NULL,
  reason TEXT NOT NULL,                      -- 'ref_order' | 'ref_bonus' | 'spent' | 'refund' | 'manual'
  note TEXT DEFAULT '',
  order_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS points_user ON points_ledger(user_id);
`);
const addCol = (table, col, def) => {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
};
addCol('users', 'referrer_id', 'INTEGER');
addCol('users', 'referred_at', 'TEXT');
addCol('users', 'ref_bonus_paid', 'INTEGER NOT NULL DEFAULT 0');
addCol('users', 'photo_url', 'TEXT');
addCol('orders', 'subtotal', 'INTEGER');
addCol('orders', 'discount_pct', 'INTEGER NOT NULL DEFAULT 0');
addCol('orders', 'discount_amount', 'INTEGER NOT NULL DEFAULT 0');
addCol('orders', 'points_used', 'INTEGER NOT NULL DEFAULT 0');
addCol('orders', 'ref_credited', 'INTEGER NOT NULL DEFAULT 0');
addCol('orders', 'points_refunded', 'INTEGER NOT NULL DEFAULT 0');
db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('ref_points_per_order', '500')").run();
db.prepare("DELETE FROM settings WHERE key = 'ref_points_percent'").run();

const TIERS = [
  { at: 5, discount: 10, title: 'Скидка 10% на все заказы' },
  { at: 10, discount: 15, title: 'Скидка 15% на все заказы' },
];
const pointsPerOrder = () => Math.max(0, Math.floor(Number(getSettings().ref_points_per_order) || 0));

// Telegram users: base36 of the id. VK users (negative ids): "V" + base36 of the VK id.
// Upper-case V is never produced by toString(36), so the two kinds can't be confused.
const codeFor = (userId) => (Number(userId) < 0 ? `V${(-Number(userId)).toString(36)}` : Number(userId).toString(36));
const idFromCode = (code) => {
  const m = /^(V?)([0-9a-z]{1,13})$/.exec(code || '');
  if (!m) return null;
  const n = parseInt(m[2], 36);
  if (!Number.isSafeInteger(n) || n <= 0) return null;
  return m[1] ? -n : n;
};

const balance = (userId) => db.prepare('SELECT COALESCE(SUM(delta), 0) AS b FROM points_ledger WHERE user_id = ?').get(userId).b;
const addPoints = (userId, delta, reason, note = '', orderId = null) =>
  db.prepare('INSERT INTO points_ledger (user_id, delta, reason, note, order_id) VALUES (?, ?, ?, ?, ?)').run(userId, delta, reason, note, orderId);

function counts(userId) {
  const invited = db.prepare('SELECT COUNT(*) AS n FROM users WHERE referrer_id = ?').get(userId).n;
  const active = db.prepare(`SELECT COUNT(*) AS n FROM users u WHERE u.referrer_id = ?
    AND EXISTS (SELECT 1 FROM orders o WHERE o.user_id = u.id AND o.status = 'delivered')`).get(userId).n;
  return { invited, active };
}
function discountFor(invited) {
  let d = 0;
  for (const t of TIERS) if (invited >= t.at && t.discount) d = Math.max(d, t.discount);
  return d;
}

// Bind a referrer to a user. Allowed once, only before the user's first order, never to yourself or in a loop.
function bindReferral(user, code) {
  const refId = idFromCode(String(code || '').split('-')[0]); // r_<code>-l<look> in shared look links
  if (!refId || !user?.id || refId === user.id) return false;
  const referrer = db.prepare('SELECT id, referrer_id FROM users WHERE id = ?').get(refId);
  if (!referrer || referrer.referrer_id === user.id) return false;
  db.prepare(`INSERT INTO users (id, username, first_name, last_name, last_seen) VALUES (?, ?, ?, ?, datetime('now'))
    ON CONFLICT(id) DO NOTHING`).run(user.id, user.username || null, user.first_name || '', user.last_name || '');
  const me = db.prepare('SELECT referrer_id FROM users WHERE id = ?').get(user.id);
  if (me.referrer_id) return false;
  if (db.prepare('SELECT 1 FROM orders WHERE user_id = ? LIMIT 1').get(user.id)) return false;
  db.prepare("UPDATE users SET referrer_id = ?, referred_at = datetime('now') WHERE id = ?").run(refId, user.id);
  const { invited } = counts(refId);
  const who = user.first_name || (user.username ? `@${user.username}` : 'Новый друг');
  const tier = TIERS.find((t) => t.at === invited);
  const text = `👋 ${who} пришёл(а) по вашей ссылке. Друзей: ${invited}.` +
    (tier ? `\n🔥 Теперь у вас ${tier.title.toLowerCase()}.` : '') +
    `\nЗа каждый полученный заказ друга вам +${pointsPerOrder()} баллов.`;
  try { require('./bot').send(refId, text); } catch (e) { console.warn('[ref] notify:', e.message); }
  return refId;
}

// Price an order for this user: personal discount first, then points.
const pctFor = (userId) => discountFor(counts(userId).invited);
// extra: other discounts already worked out for this order (the full-look discount)
function priceOrder(userId, subtotal, usePoints, extra = 0) {
  const discount_pct = pctFor(userId);
  const discount_amount = Math.round(subtotal * discount_pct / 100);
  const afterDiscount = Math.max(0, subtotal - discount_amount - extra);
  const points_used = usePoints ? Math.max(0, Math.min(balance(userId), afterDiscount)) : 0;
  return { subtotal, discount_pct, discount_amount, points_used, total: afterDiscount - points_used };
}

// Called after an order's status changes. Returns notifications for the bot to send.
function onStatusChange(before, after) {
  const notes = [];
  if (after.status === 'cancelled' && after.points_used > 0 && !after.points_refunded) {
    addPoints(after.user_id, after.points_used, 'refund', `Возврат за отменённый заказ №${after.id}`, after.id);
    db.prepare('UPDATE orders SET points_refunded = 1 WHERE id = ?').run(after.id);
    notes.push({ chat_id: after.user_id, text: `↩️ Заказ №${after.id} отменён, ${after.points_used} баллов вернулись на счёт.` });
  }
  if (after.status === 'delivered' && before.status !== 'delivered' && !after.ref_credited) {
    db.prepare('UPDATE orders SET ref_credited = 1 WHERE id = ?').run(after.id);
    const buyer = db.prepare('SELECT referrer_id, first_name, username FROM users WHERE id = ?').get(after.user_id);
    if (buyer?.referrer_id) {
      const pts = pointsPerOrder();
      const who = buyer.first_name || (buyer.username ? `@${buyer.username}` : 'Ваш друг');
      if (pts > 0) {
        addPoints(buyer.referrer_id, pts, 'ref_order', `${who}: заказ №${after.id}`, after.id);
        notes.push({ chat_id: buyer.referrer_id, text: `🎁 +${pts} баллов: ${who} получил(а) заказ №${after.id}.\nБаллы можно потратить на любую пару или обменять на деньги у оператора.` });
      }
    }
  }
  return notes;
}

function profile(userId, botUsername, platform = 'tg') {
  const u = db.prepare('SELECT id, username, first_name, last_name, photo_url, referrer_id FROM users WHERE id = ?').get(userId) || { id: userId };
  const { invited, active } = counts(userId);
  const code = codeFor(userId);
  const friends = db.prepare(`SELECT u.first_name, u.username, u.referred_at,
      (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id AND o.status = 'delivered') AS done
    FROM users u WHERE u.referrer_id = ? ORDER BY u.referred_at DESC LIMIT 100`).all(userId)
    .map((f) => ({ name: f.first_name || (f.username ? `@${f.username}` : 'Без имени'), at: f.referred_at, active: f.done > 0 }));
  const history = db.prepare('SELECT delta, reason, note, created_at FROM points_ledger WHERE user_id = ? ORDER BY id DESC LIMIT 50').all(userId);
  const referrer = u.referrer_id ? db.prepare('SELECT first_name, username FROM users WHERE id = ?').get(u.referrer_id) : null;
  const tgLink = botUsername ? `https://t.me/${botUsername}?startapp=r_${code}` : '';
  const vkLink = require('./vk').appLink(`r_${code}`);
  return {
    user: u,
    code,
    link: platform === 'vk' ? vkLink : tgLink,
    tg_link: tgLink,
    vk_link: vkLink,
    bot_link: botUsername ? `https://t.me/${botUsername}?start=r_${code}` : '',
    invited, active,
    discount_pct: discountFor(invited),
    balance: balance(userId),
    tiers: TIERS,
    points_per_order: pointsPerOrder(),
    operator_username: getSettings().operator_username || '',
    friends, history,
    referrer: referrer ? (referrer.first_name || `@${referrer.username}`) : null,
    orders_done: db.prepare("SELECT COUNT(*) AS n FROM orders WHERE user_id = ? AND status = 'delivered'").get(userId).n,
  };
}

module.exports = { TIERS, bindReferral, priceOrder, pctFor, onStatusChange, profile, balance, addPoints, codeFor };
