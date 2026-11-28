// 103 RENT: bookings of one bike for a range of dates, with a custom package, delivery and deposit.
// A booking is stored as a row in `orders` (so admin, bot, chat and profile keep working) with extra columns.
const { db, getSettings, tx } = require('./db');

// Style packages: the price of a bike is multiplied by `k`
const PACKAGES = [
  { id: 'stock', name: 'Stock', text: 'Чистый, обслуженный, без кастома', k: 1 },
  { id: 'wrap', name: 'Wrap', text: 'Фирменная плёнка 103', k: 1.2 },
  { id: 'custom', name: 'Full Custom', text: 'Плёнка, выхлоп, LED, диски', k: 1.4 },
];
const EXTRAS = [
  { id: 'helmet2', name: 'Второй шлем', price: 0 },
  { id: 'holder', name: 'Держатель для телефона', price: 0 },
  { id: 'rain', name: 'Дождевики', price: 0 },
];
const PAYMENTS = ['Наличные', 'Перевод (тайский банк)', 'USDT', 'Карта'];
// Points on the map (lng, lat). `kind`: base = pickup point, spot = place worth a ride
const SPOTS = [
  { id: 'base', kind: 'base', name: '103 RENT', text: 'Точка выдачи, Патонг', lng: 98.2989, lat: 7.8938 },
  { id: 'buddha', kind: 'spot', name: 'Big Buddha', text: 'Смотровая на холме Наккерд', lng: 98.3125, lat: 7.8279 },
  { id: 'promthep', kind: 'spot', name: 'Промтеп', text: 'Закаты на южном мысе', lng: 98.3059, lat: 7.7608 },
  { id: 'oldtown', kind: 'spot', name: 'Old Town', text: 'Старый город, кафе, ночной рынок по воскресеньям', lng: 98.3870, lat: 7.8843 },
  { id: 'karon', kind: 'spot', name: 'Karon View Point', text: 'Вид на три залива', lng: 98.3025, lat: 7.7932 },
  { id: 'chalong', kind: 'spot', name: 'Ват Чалонг', text: 'Главный храм острова', lng: 98.3367, lat: 7.8467 },
  { id: 'kata', kind: 'spot', name: 'Ката Ной', text: 'Пляж для серфа в сезон', lng: 98.2972, lat: 7.8136 },
  { id: 'freedom', kind: 'spot', name: 'Bang Tao', text: 'Длинный пляж на северо-западе', lng: 98.2925, lat: 7.9934 },
  { id: 'airport', kind: 'spot', name: 'Аэропорт', text: 'Доставка байка к прилёту', lng: 98.3069, lat: 8.1132 },
];

const DAY = 86400000;
const toDate = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s)) ? new Date(`${s}T00:00:00Z`) : null);
const iso = (d) => d.toISOString().slice(0, 10);
const todayIso = () => {
  // Phuket time (UTC+7) decides what «today» is
  const t = new Date(Date.now() + 7 * 3600000);
  return iso(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate())));
};

function rentSettings() {
  const s = getSettings();
  return {
    packages: PACKAGES, extras: EXTRAS, payments: PAYMENTS, spots: SPOTS,
    delivery_price: Number(s.delivery_price || 200),
    free_delivery_days: Number(s.free_delivery_days || 7),
    base: SPOTS[0],
  };
}

// Price for n days: month rate from 30 days, week rate from 7, day rate otherwise
function quote(bike, days, pkgId, delivery) {
  const pkg = PACKAGES.find((p) => p.id === pkgId) || PACKAGES[0];
  const perDay = days >= 30 && bike.price_month ? bike.price_month / 30
    : days >= 7 && bike.price_week ? bike.price_week / 7 : bike.price;
  const rent = Math.round(perDay * pkg.k * days);
  const rs = rentSettings();
  const deliveryFee = delivery === 'delivery' && days < rs.free_delivery_days ? rs.delivery_price : 0;
  return { pkg, per_day: Math.round(perDay * pkg.k), rent, delivery_fee: deliveryFee, total: rent + deliveryFee, deposit: bike.deposit || 0 };
}

// Bookings that still hold the bike (not cancelled and not returned)
const HOLDING = "status IN ('new','calculating','payment','shipped')";
function busyRanges(bikeId) {
  return db.prepare(`SELECT date_from, date_to FROM orders WHERE bike_id = ? AND ${HOLDING} AND date_to >= ?`)
    .all(bikeId, todayIso()).map((r) => ({ from: r.date_from, to: r.date_to }));
}
// [from, to) overlaps: a bike returned on day X can go out again on day X
const overlaps = (bikeId, from, to, exceptId = 0) => !!db.prepare(
  `SELECT 1 FROM orders WHERE bike_id = ? AND id != ? AND ${HOLDING} AND date_from < ? AND date_to > ?`,
).get(bikeId, exceptId, to, from);

function routes(app, { str, toInt, jsonArr, productOut, LIVE, nowIso, ref, bot, act }) {
  app.get('/api/busy/:id', (req, res) => res.json({ today: todayIso(), ranges: busyRanges(toInt(req.params.id)) }));

  app.post('/api/bookings', (req, res) => {
    const b = req.body || {};
    const bike = productOut(db.prepare(`SELECT * FROM products WHERE id = :id AND ${LIVE}`).get({ id: toInt(b.bike_id), now: nowIso() }));
    if (!bike) return res.status(400).json({ error: 'Байк больше недоступен' });
    if (!bike.in_stock) return res.status(400).json({ error: `«${bike.title}» сейчас недоступен` });
    const from = toDate(b.date_from), to = toDate(b.date_to);
    if (!from || !to || to <= from) return res.status(400).json({ error: 'Выберите даты получения и возврата' });
    if (iso(from) < todayIso()) return res.status(400).json({ error: 'Дата получения уже прошла' });
    const days = Math.round((to - from) / DAY);
    if (days > 180) return res.status(400).json({ error: 'Максимальный срок аренды 180 дней' });
    if (days < bike.min_days) return res.status(400).json({ error: `«${bike.title}» сдаётся минимум на ${bike.min_days} дн.` });
    const name = str(b.name, 100), phone = str(b.phone, 40);
    if (!name || !phone) return res.status(400).json({ error: 'Заполните имя и телефон' });
    if (phone.replace(/\D/g, '').length < 7) return res.status(400).json({ error: 'Проверьте номер телефона' });
    if (b.license !== true) return res.status(400).json({ error: 'Нужны международные права с категорией A' });
    const delivery = b.delivery === 'delivery' ? 'delivery' : 'pickup';
    const lat = Number(b.lat), lng = Number(b.lng);
    const hasPoint = Number.isFinite(lat) && Number.isFinite(lng) && lat > 7.5 && lat < 8.3 && lng > 98.1 && lng < 98.6;
    const address = delivery === 'pickup' ? `Самовывоз: ${SPOTS[0].text}` : str(b.address, 500);
    if (delivery === 'delivery' && !address && !hasPoint) return res.status(400).json({ error: 'Укажите отель или точку на карте' });
    const q = quote(bike, days, b.package, delivery);
    const extras = jsonArr(b.extras).map(String).filter((id) => EXTRAS.some((e) => e.id === id));
    const payment = PAYMENTS.includes(b.payment) ? b.payment : PAYMENTS[0];
    const time = /^\d{2}:\d{2}$/.test(String(b.time)) ? b.time : '';
    const price = ref.priceOrder(req.user.id, q.total, b.use_points === true);
    const items = [{ product_id: bike.id, title: bike.title, brand: bike.brand, price: q.rent, qty: 1, size: q.pkg.name, image: bike.images[0] || '',
      days, per_day: q.per_day, extras: extras.map((id) => EXTRAS.find((e) => e.id === id).name) }];
    const history = JSON.stringify([{ status: 'new', at: new Date().toISOString() }]);
    let order;
    try {
      tx(() => {
        if (overlaps(bike.id, iso(from), iso(to))) throw Object.assign(new Error('busy'), { busy: true });
        const r = db.prepare(`INSERT INTO orders (user_id, username, name, phone, address, comment, currency, delivery, items, total, history,
            subtotal, discount_pct, discount_amount, points_used, bike_id, date_from, date_to, days, package, lat, lng, delivery_time, deposit, delivery_fee)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
          req.user.id, req.user.username || null, name, phone, address || 'Точка на карте', str(b.comment, 1000), payment, delivery,
          JSON.stringify(items), price.total, history, q.total, price.discount_pct, price.discount_amount, price.points_used,
          bike.id, iso(from), iso(to), days, q.pkg.id, hasPoint ? lat : null, hasPoint ? lng : null, time, q.deposit, q.delivery_fee);
        if (price.points_used) ref.addPoints(req.user.id, -price.points_used, 'spent', `Оплата брони №${r.lastInsertRowid}`, Number(r.lastInsertRowid));
        order = db.prepare('SELECT * FROM orders WHERE id = ?').get(r.lastInsertRowid);
      });
    } catch (e) {
      if (e.busy) return res.status(409).json({ error: 'На эти даты байк уже забронирован. Выберите другие даты.' });
      throw e;
    }
    bot.notifyNewOrder(order);
    act.log(req.user.id, 'order', bike.id, { order_id: order.id, total: order.total, count: 1, titles: [`${bike.title} (${q.pkg.name}, ${days} дн.)`] });
    res.json({ ...order, items, history: jsonArr(order.history) });
  });

  // Staff: what is on the road and where to deliver, for the map
  app.get('/api/admin/map', (req, res) => {
    if (!req.permissions.includes('orders')) return res.status(403).json({ error: 'Недостаточно прав' });
    res.json(db.prepare(`SELECT id, name, status, date_from, date_to, lat, lng, address, bike_id, items FROM orders
      WHERE ${HOLDING} AND lat IS NOT NULL ORDER BY date_from`).all().map((o) => ({ ...o, items: jsonArr(o.items) })));
  });
}

module.exports = { routes, rentSettings, quote, busyRanges, todayIso, PACKAGES };
