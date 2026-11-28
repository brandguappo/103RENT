// Demo data: `npm run seed` (only fills an empty catalog). Prices are drafts, change them in the admin panel.
// Also runs on server start when SEED_DEMO=1 (handy on hostings without a shell, like Railway)
const { db } = require('./db');
function seed() {
if (db.prepare('SELECT COUNT(*) AS n FROM products').get().n) {
  console.log('Catalog is not empty, skipping seed');
  return;
}
const cats = ['Город', 'Комфорт', 'Спорт', 'Adventure', 'Премиум'];
const ids = {};
cats.forEach((name, i) => { ids[name] = Number(db.prepare('INSERT INTO categories (name, sort) VALUES (?, ?)').run(name, i).lastInsertRowid); });
// title, brand, category, day, week, month, deposit, cc, extra specs
const B = [
  ['Click 160', 'Honda', 'Город', 250, 1500, 4500, 3000, 157, 'Эконом, лёгкий для города'],
  ['PCX 160', 'Honda', 'Комфорт', 350, 2100, 7000, 5000, 157, 'Хит, большой багажник'],
  ['NMAX 155', 'Yamaha', 'Комфорт', 350, 2100, 7000, 5000, 155, 'ABS, удобная посадка'],
  ['Aerox 155', 'Yamaha', 'Спорт', 400, 2400, 8000, 5000, 155, 'Спортивная посадка, под кастом'],
  ['ADV 160', 'Honda', 'Adventure', 450, 2700, 9500, 7000, 157, 'Для гор и плохих дорог'],
  ['XMAX 300', 'Yamaha', 'Премиум', 800, 4800, 16000, 10000, 292, 'Премиум, нужны права категории A'],
];
const ins = db.prepare(`INSERT INTO products (title, brand, category_id, category_ids, price, price_week, price_month, deposit, specs, sizes, description, engine_cc, year, style, min_days)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, 2024, 'Пленка под заказ', 1)`);
for (const [t, b, c, day, week, month, dep, cc, note] of B) {
  const specs = [['Мест', '2'], ['Особенности', note]].map(([label, value]) => ({ label, value }));
  ins.run(t, b, ids[c], JSON.stringify([ids[c]]), day, week, month, dep, JSON.stringify(specs),
    'Демо-байк. Замените фото и описание в админ-панели.', cc);
}
console.log('Seeded', B.length, 'bikes');
}
module.exports = { seed };
if (require.main === module) seed();
