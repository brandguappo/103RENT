// Demo data: `npm run seed` (only fills an empty catalog)
const { db } = require('./db');
if (db.prepare('SELECT COUNT(*) AS n FROM products').get().n) {
  console.log('Catalog is not empty, skipping seed');
  process.exit(0);
}
const cats = ['Кроссовки', 'Кеды', 'Одежда', 'Аксессуары'];
const ids = {};
cats.forEach((name, i) => { ids[name] = Number(db.prepare('INSERT INTO categories (name, sort) VALUES (?, ?)').run(name, i).lastInsertRowid); });
const EU = ['40', '41', '42', '43', '44', '45'];
const P = [
  ['Dunk Low Panda', 'Nike', 'Кроссовки', 14900, [['Артикул', 'DD1391-100'], ['Состояние', 'Новые, оригинал']], EU],
  ['Air Jordan 4 Black Cat', 'Jordan', 'Кроссовки', 32500, [['Артикул', 'CU1110-010'], ['Состояние', 'Новые, оригинал']], EU],
  ['550 Grey', 'New Balance', 'Кроссовки', 12700, [['Артикул', 'BB550'], ['Состояние', 'Новые, оригинал']], EU],
  ['Campus 00s', 'Adidas', 'Кеды', 11900, [['Состояние', 'Новые, оригинал']], EU],
  ['Худи 103 Юго-Запад', '103', 'Одежда', 5900, [['Состав', '80% хлопок']], ['S', 'M', 'L', 'XL']],
  ['Носки 103 (3 пары)', '103', 'Аксессуары', 990, [], []],
];
const ins = db.prepare('INSERT INTO products (title, brand, category_id, price, specs, sizes, description) VALUES (?, ?, ?, ?, ?, ?, ?)');
for (const [t, b, c, price, specs, sizes] of P) {
  ins.run(t, b, ids[c], price, JSON.stringify(specs.map(([label, value]) => ({ label, value }))), JSON.stringify(sizes),
    'Демо-товар. Замените фото и описание в админ-панели.');
}
console.log('Seeded', P.length, 'products');
