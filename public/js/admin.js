import { api, esc, money, icon, img, toast, haptic, confirmDialog, compressImage, openOperator, STATUS, dt, $, $$ } from './lib.js';
import { state, topbar, go, loadCatalog } from './app.js';
import { photoViewer } from './viewer.js';
const BIKE_BRANDS = ['Honda', 'Yamaha', 'Vespa', 'Kawasaki', 'BMW'];

const app = $('#app');
const has = (p) => state.me?.permissions?.includes(p);
const PERM_LABELS = {
  products: 'Байки и категории',
  orders: 'Обработка броней',
  settings: 'Настройки',
};
const STATUS_FLOW = ['new', 'calculating', 'payment', 'shipped', 'delivered', 'cancelled'];

function guard(perm) {
  if (perm ? has(perm) : state.me?.permissions?.length) return true;
  app.innerHTML = `${topbar('', '#/')}<div class="empty">${icon('shield', 48)}<div class="tt">Нет доступа</div>Этот раздел доступен только сотрудникам 103 RENT</div>`;
  return false;
}

// ---------- dashboard ----------
async function viewDashboard() {
  state.tab = 'admin';
  if (!guard()) return;
  const s = await api('/admin/stats');
  const u = state.me.user;
  app.innerHTML = `<div style="height:14px"></div>
    <h1 style="margin-bottom:4px">Управление</h1>
    <div class="muted small" style="margin-bottom:16px">${esc(u.first_name || '')} · ${state.me.role === 'owner' ? 'Владелец' : esc(state.me.title || 'Сотрудник')}</div>
    <div class="adm-tiles">
      <div class="tile"><div class="v">${s.new_orders}</div><div class="k">Новых броней</div></div>
      <div class="tile"><div class="v">${s.active_orders}</div><div class="k">В работе</div></div>
      <div class="tile"><div class="v">${s.products}</div><div class="k">Байков</div></div>
      <div class="tile"><div class="v" style="font-size:20px">${money(s.month_total)}</div><div class="k">Брони за месяц</div></div>
    </div>
    <div class="menu">
      <a href="#/map">${icon('map')}<span class="tt">Карта<small>Активные доставки и точки на карте Пхукета</small></span>${icon('chevron', 18)}</a>
      ${has('orders') ? `<a href="#/chat">${icon('chat')}<span class="tt">Чаты<small>Сообщения покупателей из ВК и Telegram</small></span>${icon('chevron', 18)}</a>` : ''}
      <a href="#/reviews">${icon('star')}<span class="tt">Отзывы<small>Стена отзывов, модерация</small></span>${icon('chevron', 18)}</a>
      <a href="#/admin/stats">${icon('users')}<span class="tt">Статистика<small>Сколько людей, ВК или Telegram, время в приложении</small></span>${icon('chevron', 18)}</a>
      <a href="#/admin/activity">${icon('pulse')}<span class="tt">Действия<small>Кто что лайкнул, смотрел, бронировал</small></span>${icon('chevron', 18)}</a>
      ${has('orders') ? `<a href="#/admin/orders">${icon('receipt')}<span class="tt">Брони<small>Статусы, даты, связь с клиентами</small></span>${icon('chevron', 18)}</a>` : ''}
      ${has('products') ? `<a href="#/admin/products">${icon('box')}<span class="tt">Байки<small>Добавление, фото, цены, депозит</small></span>${icon('chevron', 18)}</a>
        <a href="#/admin/categories">${icon('tag')}<span class="tt">Категории</span>${icon('chevron', 18)}</a>` : ''}
      ${has('orders') ? `<a href="#/admin/points">${icon('gift')}<span class="tt">Баллы клиентов<small>Обмен на деньги, начисления</small></span>${icon('chevron', 18)}</a>` : ''}
      ${state.me.role === 'owner' ? `<a href="#/admin/staff">${icon('users')}<span class="tt">Сотрудники<small>Доступы и роли</small></span>${icon('chevron', 18)}</a>` : ''}
      ${has('settings') ? `<a href="#/admin/settings">${icon('settings')}<span class="tt">Настройки<small>Оператор, оплата, доставка</small></span>${icon('chevron', 18)}</a>` : ''}
    </div>`;
}

// ---------- orders ----------
let orderFilter = 'new';
async function viewOrders() {
  state.tab = 'admin';
  if (!guard('orders')) return;
  app.innerHTML = `${topbar('Управление', '#/admin')}<h1>Брони</h1>
    <div class="search">${icon('search', 18)}<input id="q" type="search" placeholder="Номер, имя, телефон, @username"></div>
    <div class="chips" id="st"></div><div id="list"></div>`;
  const load = async () => {
    const q = $('#q').value.trim();
    const { orders, counts } = await api(`/admin/orders?status=${orderFilter}&q=${encodeURIComponent(q)}`);
    const all = Object.values(counts).reduce((a, b) => a + b, 0);
    $('#st').innerHTML = [['', 'Все', all], ...STATUS_FLOW.map((k) => [k, STATUS[k].short, counts[k] || 0])]
      .map(([k, t, n]) => `<button class="chip ${orderFilter === k ? 'active' : ''}" data-s="${k}">${t}${n ? ` · ${n}` : ''}</button>`).join('');
    $$('#st [data-s]').forEach((b) => b.addEventListener('click', () => { orderFilter = b.dataset.s; load(); }));
    $('#list').innerHTML = orders.length ? orders.map((o) => `<a class="order-card" href="#/admin/orders/${o.id}">
        <div class="row"><span class="n">№${o.id}</span><span class="badge ${o.status}">${STATUS[o.status].short}</span></div>
        <div class="row small" style="margin-top:6px"><span>${esc(o.name)}${o.username ? ` · @${esc(o.username)}` : ''}</span><b style="font-family:var(--serif);font-weight:800;font-size:14px">${money(o.total)}</b></div>
        <div class="muted small">${esc(o.items[0]?.title || '')} · ${o.date_from || ''} → ${o.date_to || ''} · ${esc(o.currency)} · ${o.delivery === 'pickup' ? 'самовывоз' : 'доставка'}</div>
      </a>`).join('') : '<div class="empty">Заказов нет</div>';
  };
  let t;
  $('#q').addEventListener('input', () => { clearTimeout(t); t = setTimeout(load, 300); });
  await load();
}

async function viewOrder(id) {
  state.tab = 'admin';
  if (!guard('orders')) return;
  const o = await api(`/orders/${id}`);
  app.innerHTML = `${topbar('Брони', '#/admin/orders')}
    <h1 style="margin-bottom:6px">Бронь №${o.id}</h1>
    <div class="muted small" style="margin-bottom:14px">${dt(o.created_at)}</div>
    <div class="box">
      ${o.items.map((i) => `<div class="list-item" style="padding:6px 0;border:0">
        <div class="th">${img(i.image)}</div>
        <div class="info"><div class="t">${esc(i.title)}</div><div class="s">${esc(i.size || '')} · ${o.days} дн. × ${money(i.per_day || 0)}</div></div>
        <div style="font-family:var(--serif)">${money(i.price)}</div></div>
        <div class="kv"><span>Даты</span><span>${esc(o.date_from || '')} → ${esc(o.date_to || '')}${o.delivery_time ? `, ${esc(o.delivery_time)}` : ''}</span></div>
        ${i.extras?.length ? `<div class="kv"><span>Допы</span><span>${esc(i.extras.join(', '))}</span></div>` : ''}`).join('')}
      ${o.delivery_fee ? `<div class="kv"><span>Доставка</span><span>${money(o.delivery_fee)}</span></div>` : ''}
      <div class="divider"></div>
      ${o.discount_amount ? `<div class="kv"><span>Скидка ${o.discount_pct}% (рефералы)</span><span>−${money(o.discount_amount)}</span></div>` : ''}
      ${o.look_discount ? `<div class="kv"><span>Полный лук −10%</span><span>−${money(o.look_discount)}</span></div>` : ''}
      ${o.points_used ? `<div class="kv"><span>Оплачено баллами</span><span>−${money(o.points_used)}</span></div>` : ''}
      <div class="kv" style="font-family:var(--serif);font-size:16px"><span style="color:var(--text)">Итого</span><span>${money(o.total)}</span></div>
      <div class="kv"><span>Оплата</span><span>${esc(o.currency)}</span></div>
      <div class="kv"><span>Депозит</span><span>${money(o.deposit || 0)}</span></div>
    </div>
    <div class="box">
      <div class="kv"><span>Имя</span><span>${esc(o.name)}</span></div>
      <div class="kv"><span>Телефон</span><span><a href="tel:${esc(o.phone.replace(/[^\d+]/g, ''))}" style="text-decoration:underline">${esc(o.phone)}</a></span></div>
      ${o.user_id < 0
        ? `<div class="kv"><span>ВКонтакте</span><span><a href="https://vk.com/id${-o.user_id}" target="_blank">vk.com/id${-o.user_id}</a></span></div>`
        : `<div class="kv"><span>Telegram</span><span>${o.username ? `@${esc(o.username)}` : `ID ${o.user_id}`}</span></div>`}
      <div class="kv"><span>Получение</span><span>${o.delivery === 'pickup' ? 'Самовывоз' : 'Доставка'}</span></div>
      ${o.delivery === 'pickup' ? '' : `<div class="kv"><span>Адрес</span><span>${esc(o.address)}</span></div>`}
      ${o.lat ? `<a class="btn light sm" href="https://www.google.com/maps/dir/?api=1&destination=${o.lat},${o.lng}" target="_blank" style="width:100%;margin-top:8px">${icon('map', 18)} Маршрут к точке доставки</a>` : ''}
      ${o.comment ? `<div class="kv"><span>Комментарий</span><span>${esc(o.comment)}</span></div>` : ''}
      ${o.username ? `<button class="btn light sm" id="write" style="width:100%;margin-top:10px">${icon('chat', 18)} Написать клиенту</button>` : ''}
    </div>
    <h2>Статус</h2>
    <div class="seg" id="st">${STATUS_FLOW.map((k) => `<button data-s="${k}" class="${o.status === k ? 'active' : ''}">${STATUS[k].short}</button>`).join('')}</div>
    <label class="perm small muted" style="margin-top:8px"><input type="checkbox" id="notify" checked> Уведомить клиента (Telegram или ВК)</label>
    <h2>Заметка менеджера</h2>
    <textarea class="textarea" id="note" placeholder="Видна только сотрудникам: стоимость доставки, договорённости…">${esc(o.manager_note || '')}</textarea>
    <button class="btn light sm" id="saveNote" style="margin-top:8px">Сохранить заметку</button>
    <h2>История</h2>
    <div class="box">${o.history.map((h) => `<div class="kv"><span>${dt(h.at)}</span><span>${STATUS[h.status]?.short || h.status}${h.by ? ` · ${esc(h.by)}` : ''}</span></div>`).join('')}</div>`;

  $('#write')?.addEventListener('click', () => openOperator(o.username, `Привет, ${o.name}! Пишу по твоей броне №${o.id} в 103 RENT.`));
  $$('#st [data-s]').forEach((b) => b.addEventListener('click', async () => {
    if (b.dataset.s === o.status) return;
    if (b.dataset.s === 'cancelled' && !(await confirmDialog(`Отменить бронь №${o.id}?`))) return;
    try {
      await api(`/admin/orders/${o.id}`, { method: 'PATCH', body: { status: b.dataset.s, notify: $('#notify').checked } });
      haptic('success'); toast('Статус обновлён');
      viewOrder(id);
    } catch (e) { toast(e.message); }
  }));
  $('#saveNote').addEventListener('click', async () => {
    try { await api(`/admin/orders/${o.id}`, { method: 'PATCH', body: { manager_note: $('#note').value } }); toast('Сохранено'); } catch (e) { toast(e.message); }
  });
}

// ---------- products ----------
async function viewProducts(params) {
  state.tab = 'admin';
  if (!guard('products')) return;
  let filter = params?.get('f') || 'all';
  const [products, cats] = await Promise.all([api('/admin/products'), api('/admin/categories')]);
  const catName = Object.fromEntries(cats.map((c) => [c.id, c.name]));
  app.innerHTML = `${topbar('Управление', '#/admin', `<a class="btn sm" href="#/admin/products/new">${icon('plus', 18)} Байк</a>`)}
    <h1>Байки <span class="muted" style="font-size:18px">${products.length}</span></h1>
    <div class="search">${icon('search', 18)}<input id="q" type="search" placeholder="Поиск по названию"></div>
    <div class="chips" id="pf">
      ${[['all', 'Все'], ['live', 'В каталоге'], ['scheduled', 'Отложенные'], ['hidden', 'Скрытые']].map(([k, t]) =>
        `<button class="chip ${k === filter ? 'active' : ''}" data-f="${k}">${t} <span class="cnt-s">${products.filter(FILTERS[k]).length}</span></button>`).join('')}
    </div>
    <div id="list"></div>`;
  $$('#pf [data-f]').forEach((b) => b.addEventListener('click', () => {
    filter = b.dataset.f;
    $$('#pf [data-f]').forEach((x) => x.classList.toggle('active', x === b));
    render();
  }));
  const render = () => {
    const q = $('#q').value.trim().toLowerCase();
    const list = products.filter(FILTERS[filter]).filter((p) => !q || `${p.title} ${p.brand} ${p.sku || ''}`.toLowerCase().includes(q));
    $('#list').innerHTML = list.length ? list.map((p) => `<a class="list-item ${p.is_active ? '' : 'off'}" href="#/admin/products/${p.id}">
      <div class="th">${img(p.images[0])}</div>
      <div class="info"><div class="t">${esc(p.title)}</div>
      <div class="s">${p.engine_cc ? `${p.engine_cc} cc · ` : ''}${p.sku ? `${esc(p.sku)} · ` : ''}${money(p.price)} · ${esc((p.category_ids?.length ? p.category_ids : p.category_id ? [p.category_id] : []).map((x) => catName[x]).filter(Boolean).join(', ') || 'Без категории')}${p.in_stock ? '' : ' · недоступен'}${p.is_active ? '' : ' · скрыт'}</div>
      ${p.scheduled ? `<div class="sched">${icon('clock', 13)} Выйдет ${esc(dt(p.publish_at))}</div>` : ''}</div>
      ${icon('chevron', 18)}</a>`).join('')
      : filter === 'scheduled' && !q
        ? `<div class="empty">${icon('clock', 44)}<div class="tt">Отложенных байков нет</div>При добавлении байка выберите «По расписанию»</div>`
        : `<div class="empty">${icon('box', 44)}<div class="tt">${products.length ? 'Ничего не нашлось' : 'Байков пока нет'}</div><a class="btn sm" href="#/admin/products/new">Добавить байк</a></div>`;
  };
  $('#q').addEventListener('input', render);
  render();
}

async function viewProductForm(id, params) {
  state.tab = 'admin';
  if (!guard('products')) return;
  const isNew = id === 'new';
  const fromCatalog = params?.get('from') === 'catalog';
  const backTo = fromCatalog ? (isNew ? '#/' : `#/p/${id}`) : '#/admin/products';
  const [cats, p] = await Promise.all([
    api('/admin/categories'),
    isNew ? Promise.resolve({ title: '', brand: '', sku: '', engine_cc: '', year: '', style: '', min_days: 1, price: '', deposit: '', price_week: '', price_month: '', old_price: '', description: '', specs: [], sizes: [], sizes_out: [], images: [], in_stock: true, is_active: true, sort: 0, category_id: null, category_ids: [], publish_at: null }) : api(`/admin/products/${id}`),
  ]);
  const images = [...p.images];
  let specs = p.specs.length ? [...p.specs] : [{ label: '', value: '' }];

  let scheduled = !!(p.publish_at && new Date(p.publish_at) > new Date());
  app.innerHTML = `${topbar(fromCatalog ? 'Каталог' : 'Байки', backTo)}
    <h1>${isNew ? 'Новый байк' : 'Редактирование'}</h1>
    <div class="note draft-note" id="draftNote" hidden>${icon('clock', 18)}<span id="draftText">Черновик</span><button type="button" class="btn light sm" id="draftReset">Сбросить</button></div>
    <div class="field"><label>Фотографии</label><div class="img-grid" id="imgs"></div>
      <input type="file" id="file" accept="image/*" multiple hidden>
      <div class="hint">Первое фото — обложка. До 10 фото, сжимаются автоматически.</div></div>
    <div class="field"><label>Модель *</label><input class="input" id="title" value="${esc(p.title)}" placeholder="Например, PCX 160"></div>
    <div class="field"><label>Марка</label>
      <div class="chips wrap" id="brandPick">${BIKE_BRANDS.map((x) => `<button type="button" class="chip" data-br="${x}">${x}</button>`).join('')}</div>
      <input class="input" id="brand" value="${esc(p.brand)}" placeholder="Honda" style="margin-top:8px"></div>
    <div class="row2">
      <div class="field"><label>Объём, cc</label><input class="input" id="cc" type="number" inputmode="numeric" value="${esc(p.engine_cc || '')}" placeholder="160"></div>
      <div class="field"><label>Год</label><input class="input" id="year" type="number" inputmode="numeric" value="${esc(p.year || '')}" placeholder="2024"></div>
    </div>
    <div class="row2">
      <div class="field"><label>Госномер</label><input class="input" id="sku" value="${esc(p.sku || '')}" placeholder="กข 1234" spellcheck="false"><div class="hint">Видят только сотрудники</div></div>
      <div class="field"><label>Мин. срок, дней</label><input class="input" id="minDays" type="number" inputmode="numeric" min="1" value="${esc(p.min_days || 1)}"></div>
    </div>
    <div class="field"><label>Плёнка и тюнинг</label><input class="input" id="style" value="${esc(p.style || '')}" placeholder="Матовая чёрная плёнка, выхлоп Akrapovic, LED" maxlength="200"></div>
    <div class="field"><label>Категории</label>
      <div class="chips wrap" id="catPick"></div>
      <div class="sheet-inline" style="padding:8px 0 0"><input class="input" id="newCat" placeholder="Новая категория" maxlength="60"><button type="button" class="btn light sm" id="newCatAdd" style="height:46px">${icon('plus', 18)}</button></div>
      <div class="hint">Можно выбрать несколько, байк появится в каждой. Первая выбранная считается основной.</div></div>
    <div class="row2">
      <div class="field"><label>Цена за день, ฿ *</label><input class="input" id="price" type="number" inputmode="numeric" value="${esc(p.price)}"></div>
      <div class="field"><label>Депозит, ฿</label><input class="input" id="deposit" type="number" inputmode="numeric" value="${esc(p.deposit || '')}"></div>
    </div>
    <div class="row2">
      <div class="field"><label>За неделю, ฿</label><input class="input" id="pweek" type="number" inputmode="numeric" value="${esc(p.price_week || '')}" placeholder="7 дней"></div>
      <div class="field"><label>За месяц, ฿</label><input class="input" id="pmonth" type="number" inputmode="numeric" value="${esc(p.price_month || '')}" placeholder="30 дней"></div>
    </div>
    <div class="hint" style="margin-top:-6px">Цены за базовый стиль Stock. Wrap +20%, Full Custom +40% считаются сами.</div>
    <input type="hidden" id="old" value="">
    <div class="field"><label>Характеристики</label><div id="specs"></div>
      <button class="btn light sm" id="addSpec" type="button">${icon('plus', 16)} Добавить</button></div>
    <div class="field"><label>Описание</label><textarea class="textarea" id="desc" rows="4" placeholder="Состояние, что в комплекте, особенности…">${esc(p.description)}</textarea></div>
    <div class="switch-row"><span>Доступен для брони</span><label class="switch"><input type="checkbox" id="stock" ${p.in_stock ? 'checked' : ''}><span></span></label></div>
    <div class="switch-row"><span>Показывать в каталоге</span><label class="switch"><input type="checkbox" id="active" ${p.is_active ? 'checked' : ''}><span></span></label></div>
    <div class="field" style="margin-top:6px"><label>Публикация</label>
      <div class="seg" id="pub"><button type="button" data-p="now">Сразу</button><button type="button" data-p="later">По расписанию</button></div>
      <div id="pubWhen" style="margin-top:10px">
        <input class="input" id="pubAt" type="datetime-local" value="${p.publish_at ? toLocalInput(p.publish_at) : ''}">
        <div class="hint" id="pubHint"></div>
      </div></div>
    <div class="field" style="margin-top:6px"><label>Порядок сортировки</label><input class="input" id="sort" type="number" value="${esc(p.sort || 0)}"><div class="hint">Меньше — выше в каталоге</div></div>
    <div class="actions">
      <button class="btn" id="save">${isNew ? 'Добавить байк' : 'Сохранить'}</button>
      ${isNew ? '' : '<button class="btn danger" id="del">Удалить байк</button>'}
    </div>`;

  const renderImgs = () => {
    $('#imgs').innerHTML = images.map((src, i) => `<div class="it">${img(src)}
      ${i === 0 ? '<span class="main">Обложка</span>' : ''}
      <div class="acts">${i > 0 ? `<button data-left="${i}" aria-label="Левее">${icon('left', 16)}</button>` : '<span></span>'}
      <button data-rm="${i}" aria-label="Удалить">${icon('trash', 16)}</button></div></div>`).join('') +
      (images.length < 10 ? `<button class="add" id="addImg">${icon('camera', 24)}<span>Добавить</span></button>` : '');
    $('#addImg')?.addEventListener('click', () => $('#file').click());
    $$('#imgs .it > img').forEach((el, i) => el.addEventListener('click', () => photoViewer(images, i)));
    $$('[data-rm]').forEach((b) => b.addEventListener('click', () => { images.splice(Number(b.dataset.rm), 1); renderImgs(); }));
    $$('[data-left]').forEach((b) => b.addEventListener('click', () => {
      const i = Number(b.dataset.left); [images[i - 1], images[i]] = [images[i], images[i - 1]]; renderImgs();
    }));
  };
  const renderSpecs = () => {
    $('#specs').innerHTML = specs.map((s, i) => `<div class="spec-row">
      <input class="input" data-sl="${i}" value="${esc(s.label)}" placeholder="Тормоза">
      <input class="input" data-sv="${i}" value="${esc(s.value)}" placeholder="ABS">
      <button class="icon-btn" data-sr="${i}" type="button">${icon('x', 18)}</button></div>`).join('');
    $$('[data-sl]').forEach((el) => el.addEventListener('input', () => { specs[el.dataset.sl].label = el.value; }));
    $$('[data-sv]').forEach((el) => el.addEventListener('input', () => { specs[el.dataset.sv].value = el.value; }));
    $$('[data-sr]').forEach((b) => b.addEventListener('click', () => { specs.splice(Number(b.dataset.sr), 1); renderSpecs(); }));
  };
  // categories: several at once
  const catIds = [...(p.category_ids?.length ? p.category_ids : p.category_id ? [p.category_id] : [])];
  const renderCats = () => {
    $('#catPick').innerHTML = cats.length ? cats.map((c) => {
      const i = catIds.indexOf(c.id);
      return `<button type="button" class="chip ${i >= 0 ? 'active' : ''}" data-cid="${c.id}">${i >= 0 ? icon('check', 14, 'stroke-width="2.6"') + ' ' : ''}${esc(c.name)}</button>`;
    }).join('') : '<span class="muted small">Категорий пока нет, создайте первую ниже</span>';
  };
  $('#catPick').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cid]'); if (!b) return;
    const id = Number(b.dataset.cid);
    const i = catIds.indexOf(id);
    i >= 0 ? catIds.splice(i, 1) : catIds.push(id);
    haptic('light'); renderCats();
  });
  const addCat = async () => {
    const name = $('#newCat').value.trim(); if (!name) return;
    try {
      const c = await api('/admin/categories', { method: 'POST', body: { name } });
      cats.push(c); catIds.push(c.id); $('#newCat').value = ''; renderCats(); loadCatalog(true); toast(`Категория «${name}» создана`);
    } catch (err) { toast(err.message); }
  };
  $('#newCatAdd').addEventListener('click', addCat);
  $('#newCat').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addCat(); } });
  renderCats();

  // brand: quick chips for the usual makes, any other can be typed
  const markBrand = () => $$('#brandPick [data-br]').forEach((x) => x.classList.toggle('active', x.dataset.br.toLowerCase() === $('#brand').value.trim().toLowerCase()));
  $('#brandPick').addEventListener('click', (e) => { const b = e.target.closest('[data-br]'); if (!b) return; $('#brand').value = b.dataset.br; haptic('light'); markBrand(); });
  $('#brand').addEventListener('input', markBrand); markBrand();
  renderImgs(); renderSpecs();
  const setPub = (later) => {
    scheduled = later;
    $$('#pub [data-p]').forEach((x) => x.classList.toggle('active', (x.dataset.p === 'later') === later));
    $('#pubWhen').hidden = !later;
    if (later && !$('#pubAt').value) {
      const d = new Date(Date.now() + 24 * 3600e3); d.setMinutes(0, 0, 0);
      $('#pubAt').value = toLocalInput(d.toISOString());
    }
    updHint();
  };
  const updHint = () => {
    const v = $('#pubAt').value;
    $('#pubHint').textContent = v ? `Байк появится в каталоге ${dt(new Date(v).toISOString())} (по времени вашего телефона). До этого его видят только сотрудники.` : '';
  };
  $$('#pub [data-p]').forEach((b) => b.addEventListener('click', () => setPub(b.dataset.p === 'later')));
  $('#pubAt').addEventListener('input', updHint);
  setPub(scheduled);

  // ---------- draft: every change is kept on the phone until the bike is saved ----------
  const DRAFT_KEY = `r103_draft_bike_${isNew ? 'new' : id}`;
  const FIELDS = ['title', 'brand', 'cc', 'year', 'sku', 'minDays', 'style', 'price', 'deposit', 'pweek', 'pmonth', 'desc', 'sort', 'pubAt'];
  const CHECKS = ['stock', 'active'];
  const snapshot = () => ({
    v: Object.fromEntries(FIELDS.map((f) => [f, $(`#${f}`).value])),
    c: Object.fromEntries(CHECKS.map((f) => [f, $(`#${f}`).checked])),
    images: [...images], specs: specs.map((x) => ({ ...x })), cats: [...catIds], scheduled, at: Date.now(),
  });
  const initial = JSON.stringify({ ...snapshot(), at: 0 });
  const readDraft = () => { try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch { return null; } };
  const dropDraft = () => { try { localStorage.removeItem(DRAFT_KEY); } catch {} };
  let saveTimer = 0;
  let saved = false; // set once the bike is saved or deleted: no draft after that
  const writeDraft = () => {
    clearTimeout(saveTimer);
    if (saved || !$('#draftNote')) return; // the form is gone
    const d = snapshot();
    if (JSON.stringify({ ...d, at: 0 }) === initial) { dropDraft(); return; }
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(d)); } catch {}
    $('#draftNote').hidden = false;
    $('#draftText').textContent = 'Черновик сохранён на телефоне';
  };
  const saveDraft = () => { clearTimeout(saveTimer); saveTimer = setTimeout(writeDraft, 300); };
  const draft = readDraft();
  if (draft) {
    for (const f of FIELDS) if (draft.v?.[f] != null) $(`#${f}`).value = draft.v[f];
    for (const f of CHECKS) if (draft.c?.[f] != null) $(`#${f}`).checked = draft.c[f];
    images.splice(0, images.length, ...(draft.images || []));
    specs = draft.specs?.length ? draft.specs : specs;
    catIds.splice(0, catIds.length, ...(draft.cats || []).filter((c) => cats.some((x) => x.id === c)));
    renderImgs(); renderSpecs(); renderCats(); markBrand(); setPub(!!draft.scheduled);
    $('#draftNote').hidden = false;
    $('#draftText').textContent = `Восстановлен черновик от ${dt(new Date(draft.at).toISOString())}`;
  }
  $('#draftReset').addEventListener('click', async () => {
    if (!(await confirmDialog('Сбросить черновик? Всё, что вы ввели, пропадёт.'))) return;
    saved = true; dropDraft(); clearTimeout(saveTimer); go(`#/admin/products/${isNew ? 'new' : id}?r=${Date.now()}${fromCatalog ? '&from=catalog' : ''}`);
  });
  const onClick = (e) => { if (e.target.closest('button')) saveDraft(); };
  app.addEventListener('input', saveDraft);
  app.addEventListener('change', saveDraft);
  app.addEventListener('click', onClick);
  const unbind = () => {
    writeDraft(); // leaving the form: keep the last keystrokes too
    app.removeEventListener('input', saveDraft); app.removeEventListener('change', saveDraft); app.removeEventListener('click', onClick);
    window.removeEventListener('hashchange', unbind);
  };
  window.addEventListener('hashchange', unbind);

  $('#addSpec').addEventListener('click', () => { specs.push({ label: '', value: '' }); renderSpecs(); });

  $('#file').addEventListener('change', async (e) => {
    const files = [...e.target.files].slice(0, 10 - images.length);
    e.target.value = '';
    if (!files.length) return;
    toast('Загружаем фото…');
    try {
      const form = new FormData();
      for (const f of files) form.append('files', await compressImage(f));
      const { urls } = await api('/admin/upload', { method: 'POST', form });
      images.push(...urls); renderImgs(); saveDraft(); toast('Фото загружены');
    } catch (err) { toast(err.message); }
  });

  $('#save').addEventListener('click', async () => {
    const body = {
      title: $('#title').value, brand: $('#brand').value, sku: $('#sku').value.trim(), category_ids: catIds,
      price: $('#price').value, old_price: null, deposit: $('#deposit').value, price_week: $('#pweek').value || null, price_month: $('#pmonth').value || null, description: $('#desc').value,
      sizes: [], sizes_out: [],
      engine_cc: $('#cc').value || null, year: $('#year').value || null, style: $('#style').value.trim(), min_days: $('#minDays').value || 1,
      specs: specs.filter((s) => s.value.trim()), images,
      in_stock: $('#stock').checked, is_active: $('#active').checked, sort: $('#sort').value,
      publish_at: scheduled && $('#pubAt').value ? new Date($('#pubAt').value).toISOString() : null,
    };
    if (!body.title.trim()) { toast('Укажите модель'); return; }
    if (scheduled && !$('#pubAt').value) { toast('Выберите дату и время публикации'); return; }
    if (scheduled && new Date(body.publish_at) <= new Date()) { toast('Время публикации уже прошло. Выберите будущее или «Сразу»'); return; }
    if (!(Number(body.price) > 0)) { toast('Укажите цену за день'); return; }
    const btn = $('#save'); btn.disabled = true;
    try {
      await api(isNew ? '/admin/products' : `/admin/products/${id}`, { method: isNew ? 'POST' : 'PUT', body });
      saved = true; clearTimeout(saveTimer); dropDraft();
      haptic('success'); toast(scheduled ? `Запланировано на ${dt(body.publish_at)}` : 'Сохранено');
      await loadCatalog(true);
      go(fromCatalog && !scheduled ? backTo : scheduled ? '#/admin/products?f=scheduled' : '#/admin/products');
    } catch (e) { toast(e.message); btn.disabled = false; }
  });
  $('#del')?.addEventListener('click', async () => {
    if (!(await confirmDialog('Удалить байк? Это действие нельзя отменить. Чтобы просто скрыть, выключите «Показывать в каталоге».'))) return;
    await api(`/admin/products/${id}`, { method: 'DELETE' });
    saved = true; clearTimeout(saveTimer); dropDraft();
    await loadCatalog(true);
    toast('Байк удалён'); go(fromCatalog ? '#/' : '#/admin/products');
  });
}

// ---------- categories ----------
async function viewCategories() {
  state.tab = 'admin';
  if (!guard('products')) return;
  const cats = await api('/admin/categories');
  app.innerHTML = `${topbar('Управление', '#/admin')}<h1>Категории</h1>
    <div style="display:flex;gap:8px;margin-bottom:14px"><input class="input" id="name" placeholder="Новая категория, например «Кроссовки»"><button class="btn sm" id="add" style="height:46px">${icon('plus', 18)}</button></div>
    <div class="box" style="padding:0 14px">${cats.length ? cats.map((c, i) => `<div class="list-item" style="${i === cats.length - 1 ? 'border:0' : ''}">
      <div class="info"><input class="input" data-n="${c.id}" value="${esc(c.name)}" style="height:40px"></div>
      <span class="muted small">${c.count}</span>
      <button class="icon-btn" data-up="${i}" ${i ? '' : 'disabled style="opacity:.3"'}>${icon('left', 18, 'style="transform:rotate(90deg)"')}</button>
      <button class="icon-btn" data-del="${c.id}">${icon('trash', 18)}</button></div>`).join('') : '<div class="empty">Категорий пока нет</div>'}</div>
    <div class="muted small">Изменения названия сохраняются при выходе из поля. Категории без байков не показываются клиентам. Байк можно положить в несколько категорий в его карточке.</div>`;
  const reload = async () => { await loadCatalog(true); viewCategories(); };
  $('#add').addEventListener('click', async () => {
    const name = $('#name').value.trim(); if (!name) return;
    try { await api('/admin/categories', { method: 'POST', body: { name } }); reload(); } catch (e) { toast(e.message); }
  });
  $$('[data-n]').forEach((el) => el.addEventListener('change', async () => {
    const c = cats.find((x) => x.id === Number(el.dataset.n));
    await api(`/admin/categories/${c.id}`, { method: 'PUT', body: { name: el.value, sort: c.sort } });
    toast('Сохранено'); loadCatalog(true);
  }));
  $$('[data-up]').forEach((b) => b.addEventListener('click', async () => {
    const i = Number(b.dataset.up);
    const order = cats.map((c) => c.id); [order[i - 1], order[i]] = [order[i], order[i - 1]];
    await Promise.all(order.map((cid, k) => api(`/admin/categories/${cid}`, { method: 'PUT', body: { name: cats.find((c) => c.id === cid).name, sort: k } })));
    reload();
  }));
  $$('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    if (!(await confirmDialog('Удалить категорию? Байки останутся, но без категории.'))) return;
    await api(`/admin/categories/${b.dataset.del}`, { method: 'DELETE' }); reload();
  }));
}

// ---------- staff ----------
function permBoxes(selected = []) {
  return Object.entries(PERM_LABELS)
    .map(([k, t]) => `<label class="perm"><input type="checkbox" value="${k}" ${selected.includes(k) ? 'checked' : ''}> ${t}</label>`).join('');
}
async function viewStaff() {
  state.tab = 'admin';
  if (!guard('staff')) return;
  const staff = await api('/admin/staff');
  app.innerHTML = `${topbar('Управление', '#/admin')}<h1>Сотрудники</h1>
    <div class="box">
      <div class="h2" style="margin-top:0;font-size:18px">Добавить сотрудника</div>
      <div class="field"><input class="input" id="ident" placeholder="@username, Telegram ID или vk.com/id…"></div>
      <div class="field"><input class="input" id="ttl" placeholder="Должность, например «Менеджер»"></div>
      <div id="perms">${permBoxes(['orders'])}</div>
      <button class="btn" id="add" style="margin-top:8px">Добавить</button>
      <div class="hint muted small" style="margin-top:8px">Сотрудник откроет приложение в боте или во ВКонтакте и увидит вкладку «Админ» только с отмеченными разделами. Управлять сотрудниками может только владелец.</div>
    </div>
    <h2>Команда</h2>
    ${staff.length ? staff.map((s) => `<div class="box">
      <div class="row" style="display:flex;justify-content:space-between;align-items:center">
        <div><div style="font-weight:800;font-size:16px">${s.username ? `@${esc(s.username)}` : s.telegram_id < 0 ? `ВК: ${esc([s.user?.first_name, s.user?.last_name].filter(Boolean).join(' ') || `id${-s.telegram_id}`)}` : esc(s.user?.username ? `@${s.user.username}` : `ID ${s.telegram_id}`)}</div>
        <div class="muted small">${esc(s.title || 'Сотрудник')}${s.telegram_id ? '' : ' · ещё не заходил'}</div></div>
        <button class="icon-btn" data-del="${s.id}">${icon('trash', 18)}</button></div>
      <div data-perms="${s.id}" style="margin-top:6px">${permBoxes(s.permissions)}</div>
      <input class="input" data-title="${s.id}" value="${esc(s.title || '')}" placeholder="Должность" style="height:40px;margin-top:6px">
      <button class="btn light sm" data-save="${s.id}" style="margin-top:8px">Сохранить</button>
    </div>`).join('') : '<div class="muted">Пока никого. Владелец имеет полный доступ всегда.</div>'}`;

  const checked = (root) => $$('input[type=checkbox]:checked', root).map((i) => i.value);
  $('#add').addEventListener('click', async () => {
    try {
      await api('/admin/staff', { method: 'POST', body: { ident: $('#ident').value, title: $('#ttl').value, permissions: checked($('#perms')) } });
      haptic('success'); toast('Сотрудник добавлен'); viewStaff();
    } catch (e) { toast(e.message); }
  });
  $$('[data-save]').forEach((b) => b.addEventListener('click', async () => {
    const id = b.dataset.save;
    try {
      await api(`/admin/staff/${id}`, { method: 'PUT', body: { permissions: checked($(`[data-perms="${id}"]`)), title: $(`[data-title="${id}"]`).value } });
      toast('Права обновлены');
    } catch (e) { toast(e.message); }
  }));
  $$('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    if (!(await confirmDialog('Удалить сотрудника и отозвать доступ?'))) return;
    try { await api(`/admin/staff/${b.dataset.del}`, { method: 'DELETE' }); viewStaff(); } catch (e) { toast(e.message); }
  }));
}

// ---------- settings ----------
async function viewSettings() {
  state.tab = 'admin';
  if (!guard('settings')) return;
  const s = await api('/admin/settings');
  const f = (k, label, hint = '', ph = '') => `<div class="field"><label>${label}</label>
    <input class="input" data-k="${k}" value="${esc(s[k] || '')}" placeholder="${esc(ph)}">${hint ? `<div class="hint">${hint}</div>` : ''}</div>`;
  app.innerHTML = `${topbar('Управление', '#/admin')}<h1>Настройки</h1>
    ${f('operator_username', 'Telegram оператора', 'Сюда клиент переходит с готовым текстом брони', '@username')}
    ${f('shop_name', 'Название')}
    ${f('tagline', 'Подзаголовок')}
    ${f('location', 'Локация')}
    ${f('currencies', 'Способы оплаты')}
    ${f('delivery_text', 'Доставка')}
    ${f('pickup_text', 'Самовывоз')}
    ${f('delivery_price', 'Цена доставки, ฿')}
    ${f('free_delivery_days', 'Бесплатная доставка от, дней')}
    ${f('ref_pct', 'Процент пригласившему, %', 'Сколько процентов от суммы каждой аренды друга получает пригласивший, пожизненно. Начисляется баллами, когда байк возвращён. 1 балл = 1 ฿')}
    ${f('ref_pct_top', 'Повышенный процент, %', 'Процент, когда у пригласившего набралось нужное число друзей с арендой')}
    ${f('ref_top_at', 'Друзей с арендой для повышенного процента', 'Например, 10: из 50 приглашённых 10 взяли байк, и процент вырос')}
    ${f('slogan', 'Слоган')}
    <button class="btn" id="save">Сохранить</button>`;
  $('#save').addEventListener('click', async () => {
    const body = Object.fromEntries($$('[data-k]').map((el) => [el.dataset.k, el.value]));
    try { await api('/admin/settings', { method: 'PUT', body }); await loadCatalog(true); haptic('success'); toast('Сохранено'); } catch (e) { toast(e.message); }
  });
}

// ---------- admin: customer actions feed ----------
const ACT = {
  join: ['user', 'впервые открыл(а) приложение'],
  view: ['eye', 'смотрит'],
  fav_add: ['heart', 'лайкнул(а)'],
  fav_remove: ['heart', 'убрал(а) лайк'],
  cart_add: ['bag', 'положил(а) в корзину'],
  order: ['receipt', 'оформил(а) заказ'],
  size: ['filter', 'выбрал(а) свой размер'],
  look: ['hanger', 'собрал(а) лук'],
  review: ['star', 'оставил(а) отзыв'],
  comment: ['chat', 'прокомментировал(а)'],
  share: ['send', 'переслал(а) байк'],
};
const ACT_FILTERS = [['', 'Все'], ['likes', 'Лайки'], ['review', 'Отзывы'], ['comment', 'Комментарии'], ['cart_add', 'Корзина'], ['order', 'Заказы'], ['view', 'Просмотры'], ['join', 'Новые']];
// Small mark on a customer's avatar: where they use the shop from
const platformBadge = (p) => p === 'vk'
  ? '<b class="plat vk" title="ВКонтакте"><svg viewBox="0 0 24 24" width="9" height="9" fill="currentColor"><path d="M12.8 18.5C6.3 18.5 2.6 14 2.4 6.6h3.3c.1 5.4 2.5 7.7 4.4 8.2V6.6h3.1v4.7c1.9-.2 3.9-2.3 4.5-4.7h3.1c-.5 2.9-2.6 5-4.1 5.9 1.5.7 3.9 2.6 4.8 6h-3.4c-.7-2.3-2.6-4.1-4.9-4.3v4.3h-.4z"/></svg></b>'
  : '<b class="plat tg" title="Telegram"><svg viewBox="0 0 24 24" width="9" height="9" fill="currentColor"><path d="M21.5 3.6 2.9 10.8c-1.3.5-1.3 1.2-.2 1.5l4.8 1.5 1.8 5.6c.2.6.4.8.8.8.4 0 .6-.2.9-.5l2.3-2.2 4.8 3.5c.9.5 1.5.2 1.7-.8l3.1-14.7c.3-1.3-.5-1.9-1.4-1.5zM8.8 13.5l9.3-5.9c.5-.3.8-.1.4.2l-7.6 6.9-.3 3.3-1.8-4.5z"/></svg></b>';

async function viewActivity(params) {
  state.tab = 'admin';
  if (!guard()) return;
  let type = params?.get('type') || '';
  let userId = Number(params?.get('user') || 0);
  let userName = '';
  let next = 0;
  app.innerHTML = `${topbar('Управление', '#/admin')}<h1>Действия</h1>
    <div class="act-today" id="today"></div>
    <div class="search">${icon('search', 18)}<input id="q" type="search" placeholder="Имя, @username, ID или байк"></div>
    <div class="chips" id="af">${ACT_FILTERS.map(([k, t]) => `<button class="chip ${k === type ? 'active' : ''}" data-t="${k}">${t}</button>`).join('')}</div>
    <div id="who"></div>
    <div id="list"><div class="muted">Загрузка…</div></div>
    <div id="more"></div>`;
  const row = (a) => {
    const [ic, verb] = ACT[a.type] || ['info', a.type];
    const m = a.meta || {};
    const extra = a.type === 'order' ? ` №${m.order_id} на ${money(m.total || 0)}`
      : a.type === 'size' ? ` <b>${esc(m.size || '')}</b>`
      : a.type === 'cart_add' && m.size ? `, размер ${esc(m.size)}`
      : a.type === 'join' && m.via === 'ref' ? ' по приглашению'
      : a.type === 'look' ? ` из ${m.count} ${m.count === 1 ? 'вещи' : 'вещей'}`
      : a.type === 'review' && m.rating ? ` на ${'★'.repeat(m.rating)}` : '';
    const quote = a.type === 'comment' && m.text ? `<div class="act-quote">«${esc(m.text)}»</div>` : '';
    const initials = a.user.name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
    return `<div class="act-row">
      <button class="act-av" data-user="${a.user.id}" data-name="${esc(a.user.name)}">${a.user.photo_url ? `<img src="${esc(a.user.photo_url)}" alt="">` : esc(initials)}<i class="t-${a.type}">${icon(ic, 11, 'stroke-width="2.4"')}</i>${platformBadge(a.user.platform)}</button>
      <div class="act-body">
        <div><button class="act-name" data-user="${a.user.id}" data-name="${esc(a.user.name)}">${esc(a.user.name)}</button>${a.user.platform === 'vk' ? ` <a class="muted" href="https://vk.com/id${Math.abs(a.user.id)}" target="_blank">ВКонтакте</a>` : a.user.username ? ` <a class="muted" href="https://t.me/${esc(a.user.username)}" target="_blank">@${esc(a.user.username)}</a>` : ''}</div>
        <div class="act-what">${verb}${extra}</div>${quote}
        ${a.product ? `<a class="act-prod" href="#/p/${a.product.id}">${img(a.product.image)}<span>${esc(a.product.title)}${a.type === 'order' && (m.count || 0) > 1 ? ` и ещё ${m.count - 1}` : ''}</span></a>` : ''}
        <div class="act-time">${esc(dt(a.created_at))}</div>
      </div></div>`;
  };
  const load = async (append) => {
    const qs = new URLSearchParams({ type, q: $('#q').value.trim() });
    if (userId) qs.set('user', userId);
    if (append && next) qs.set('before', next);
    const r = await api('/admin/activity?' + qs);
    next = r.items.length === 50 ? r.next : 0;
    const t = r.today || {};
    $('#today').innerHTML = [['join', 'новых'], ['view', 'просмотров'], ['fav_add', 'лайков'], ['order', 'броней']]
      .map(([k, l]) => `<div><b>${t[k] || 0}</b><span>${l}</span></div>`).join('') + '<small>сегодня</small>';
    $('#who').innerHTML = userId ? `<div class="act-who"><span>Действия: <b>${esc(userName || 'ID ' + userId)}</b></span><button id="whoX">${icon('x', 16)}</button></div>` : '';
    $('#whoX')?.addEventListener('click', () => { userId = 0; userName = ''; load(); });
    const html = r.items.map(row).join('');
    if (append) $('#list').insertAdjacentHTML('beforeend', html);
    else $('#list').innerHTML = html || `<div class="empty">${icon('pulse', 44)}<div class="tt">Пока тихо</div>Здесь появятся лайки, просмотры и брони клиентов</div>`;
    $('#more').innerHTML = next ? '<button class="btn light" id="moreBtn">Показать ещё</button>' : '';
    $('#moreBtn')?.addEventListener('click', () => load(true));
  };
  $('#af').addEventListener('click', (e) => {
    const b = e.target.closest('[data-t]'); if (!b) return;
    type = b.dataset.t;
    $$('#af [data-t]').forEach((x) => x.classList.toggle('active', x === b));
    haptic('light'); load();
  });
  $('#list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-user]'); if (!b) return;
    userId = Number(b.dataset.user); userName = b.dataset.name; haptic('light'); load(); window.scrollTo(0, 0);
  });
  let t; $('#q').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => load(), 300); });
  load().catch((e) => { $('#list').innerHTML = `<div class="empty">${esc(e.message)}</div>`; });
}

// ---------- admin: customer points ----------
async function viewPoints() {
  state.tab = 'admin';
  if (!guard('orders')) return;
  app.innerHTML = `${topbar('Управление', '#/admin')}<h1>Баллы клиентов</h1>
    <div class="muted small" style="margin-bottom:12px">Клиент пишет оператору «Обменять баллы» с балансом и ID. После выплаты спишите баллы здесь, клиенту придёт сообщение в боте.</div>
    <input class="input" id="q" placeholder="ID, @username или имя" style="margin-bottom:12px">
    <div id="list"><div class="muted">Загрузка…</div></div>`;
  const name = (u) => [u.first_name, u.last_name].filter(Boolean).join(' ') || 'Без имени';
  const load = async () => {
    const rows = await api('/admin/points?q=' + encodeURIComponent($('#q').value.trim()));
    $('#list').innerHTML = rows.length ? rows.map((u) => `<div class="pf-card" data-id="${u.id}">
        <div class="pf-row" style="border:0;padding-top:0"><span><b>${esc(name(u))}</b><small>${u.username ? '@' + esc(u.username) + ' · ' : ''}ID ${u.id}</small></span>
          <span class="pf-delta plus">${u.balance}</span></div>
        <div style="display:grid;grid-template-columns:1fr auto auto;gap:8px;margin-top:8px">
          <input class="input" type="number" min="1" inputmode="numeric" placeholder="Баллов" data-amt>
          <button class="btn sm" data-act="-1">Списать</button>
          <button class="btn light sm" data-act="1">Начислить</button>
        </div></div>`).join('')
      : '<div class="empty"><div class="tt">Никого не нашли</div>Без поиска показываются клиенты, у которых есть баллы</div>';
  };
  let t; $('#q').addEventListener('input', () => { clearTimeout(t); t = setTimeout(load, 300); });
  $('#list').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]'); if (!btn) return;
    const card = btn.closest('[data-id]');
    const n = Math.floor(Number(card.querySelector('[data-amt]').value));
    if (!(n > 0)) return toast('Укажите количество баллов');
    const minus = btn.dataset.act === '-1';
    if (!(await confirmDialog(minus ? `Списать ${n} баллов (обмен на ${money(n)})?` : `Начислить ${n} баллов?`))) return;
    try {
      await api('/admin/points', { method: 'POST', body: { user_id: Number(card.dataset.id), amount: minus ? -n : n } });
      haptic('success'); toast(minus ? 'Списано' : 'Начислено'); load();
    } catch (err) { toast(err.message); }
  });
  load().catch((e) => { $('#list').innerHTML = `<div class="empty">${esc(e.message)}</div>`; });
}

const FILTERS = {
  all: () => true,
  live: (p) => p.is_active && !p.scheduled,
  scheduled: (p) => p.is_active && p.scheduled,
  hidden: (p) => !p.is_active,
};
function toLocalInput(iso) {
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const adminRoutes = [
  [/^\/admin$/, viewDashboard],
  [/^\/admin\/orders$/, viewOrders],
  [/^\/admin\/orders\/(\d+)$/, viewOrder],
  [/^\/admin\/products$/, viewProducts],
  [/^\/admin\/products\/(new|\d+)$/, viewProductForm],
  [/^\/admin\/categories$/, viewCategories],
  [/^\/admin\/staff$/, viewStaff],
  [/^\/admin\/settings$/, viewSettings],
  [/^\/admin\/points$/, viewPoints],
  [/^\/admin\/activity$/, viewActivity],
];
