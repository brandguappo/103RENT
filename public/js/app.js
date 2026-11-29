import {
  tg, inTelegram, inVK, vk, vkInit, vkStart, vkAllowMessages, api, store, onState, esc, money, icon, img, toast, haptic, $, $$,
  STATUS, STEPS, dt, orderMessage, openOperator, onLikes, track, copyText, vkSend,
} from './lib.js';
import { adminRoutes } from './admin.js';
import { profileRoutes } from './profile.js';
import { reviewRoutes, productReviews, stars } from './reviews.js';
import { photoViewer } from './viewer.js';
import { chatRoutes, refreshChatBadge } from './chat.js';
import { productComments } from './comments.js';
import { audienceRoutes } from './audience.js';
import { rentRoutes, bikeImg, priceTiers } from './rent.js';

// ---------- app state ----------
export const state = {
  catalog: null,      // {categories, products, settings}
  me: null,           // {user, role, permissions}
  category: 0,        // selected chip on catalog
  size: '',           // "my size" filter (saved on the server, see /api/me/size)
  query: '',
  scroll: {},         // scroll position per route
};

const app = $('#app');
const tabbar = $('#tabbar');

export async function loadCatalog(force = false) {
  if (!state.catalog || force) {
    state.catalog = await api('/catalog');
    vk.groupId = state.catalog.settings?.vk?.group_id || null;
    vk.appId = state.catalog.settings?.vk?.app_id || null;
    store.pruneCart(new Set(state.catalog.products.map((p) => p.id)));
  }
  return state.catalog;
}
const productById = (id) => state.catalog?.products.find((p) => p.id === Number(id));

export function go(hash) { location.hash = hash; }
export function back(fallback = '#/') {
  if (history.length > 1 && state.navDepth > 0) history.back(); else go(fallback);
}

export function topbar(title = '', fallback = '#/', right = '') {
  return `<div class="topbar"><button class="back" data-back="${esc(fallback)}" aria-label="Назад">${icon('back')}</button>
    <div class="spacer">${title ? `<span class="muted small">${esc(title)}</span>` : ''}</div>${right}</div>`;
}

// ---------- tab bar ----------
function renderTabbar(active) {
  const isStaff = state.me && state.me.permissions?.length;
  const cnt = store.cartCount();
  const unread = state.chatUnread || 0;
  // «Чат» in the middle; the right corner is «Админ» for staff and «Отзывы» for customers (staff open reviews from the admin menu)
  const tabs = [
    ['#/', 'grid', 'Байки', 'catalog'],
    ['#/map', 'map', 'Карта', 'map'],
    ['#/chat', 'chat', state.me?.permissions?.includes('orders') ? 'Чаты' : 'Чат', 'chat'],
    ['#/orders', 'cal', 'Брони', 'orders'],
    ['#/profile', 'user', 'Профиль', 'profile'],
    isStaff ? ['#/admin', 'shield', 'Админ', 'admin'] : ['#/reviews', 'star', 'Отзывы', 'reviews'],
  ];
  tabbar.innerHTML = `<div class="in">${tabs.map(([h, ic, t, k]) => `
    <a href="${h}" class="${k === active ? 'active' : ''} ${k === 'chat' ? 'tab-chat' : ''}">${icon(ic, 23)}<span>${t}</span>
    ${k === 'cart' && cnt ? `<i class="cnt">${cnt}</i>` : ''}${k === 'chat' && unread ? `<i class="cnt dot">${unread}</i>` : ''}</a>`).join('')}</div>`;
  tabbar.hidden = false;
}
onState(() => renderTabbar(state.tab));
window.addEventListener('chat-unread', () => renderTabbar(state.tab));

const dshort = (s) => (s ? new Date(`${s}T00:00:00Z`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '');

// ---------- product card ----------
// Bike passport chips on the product page: engine, year, wrap/tuning, minimum term
function bikePassport(p) {
  const chips = [
    p.engine_cc && ['bike', `${p.engine_cc} cc`],
    p.year && ['cal', `${p.year} г.`],
    p.min_days > 1 && ['clock', `от ${p.min_days} ${plural(p.min_days, 'дня', 'дней', 'дней')}`],
  ].filter(Boolean);
  return (chips.length ? `<div class="passport">${chips.map(([i, t]) => `<span>${icon(i, 15)}${esc(t)}</span>`).join('')}</div>` : '')
    + (p.style ? `<div class="info-row">${icon('palette', 20)}<span>${esc(p.style)}</span></div>` : '');
}
function card(p) {
  const fav = store.isFav(p.id);
  return `<a class="card ${p.in_stock ? '' : 'oos'}" href="#/p/${p.id}">
    <div class="ph">${bikeImg(p)}</div>
    ${p.in_stock ? '' : '<span class="tag">В аренде</span>'}
    <button class="fav-btn ${fav ? 'on' : ''}" data-fav="${p.id}" aria-label="В избранное">${icon('heart', 16)}<b data-likes="${p.id}">${p.likes || ''}</b></button>
    ${p.brand || p.engine_cc ? `<div class="b">${esc([p.brand, p.engine_cc ? `${p.engine_cc} cc` : ''].filter(Boolean).join(' · '))}</div>` : ''}
    <div class="t">${esc(p.title)}</div>
    <div class="p"><small>от</small> ${money(p.price)}<small> / день</small></div>
    ${p.rating ? `<div class="rt">${icon('star', 12, 'fill="currentColor"')}${String(p.rating.avg).replace('.', ',')}<span>(${p.rating.count})</span></div>` : ''}
  </a>`;
}
// keep like counters in sync everywhere on the page and in the cached catalog
function showLikes(id, n) {
  const p = productById(id); if (p) p.likes = n;
  $$(`[data-likes="${id}"]`).forEach((el) => { el.textContent = n || (el.dataset.zero ?? ''); });
}
onLikes(showLikes);
function bindFavs(root, rerender) {
  $$('[data-fav]', root).forEach((b) => b.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation();
    const id = Number(b.dataset.fav);
    const on = store.toggleFav(id);
    const p = productById(id);
    if (p) showLikes(id, Math.max(0, (p.likes || 0) + (on ? 1 : -1)));  // instant, then corrected by the server
    $$(`[data-fav="${id}"]`).forEach((x) => x.classList.toggle('on', on));
    if (rerender) rerender();
  }));
}

// ---------- size filter ----------
const SIZE_ORDER = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL', '3XL', '4XL', 'ONE SIZE'];
const sizeKey = (s) => {
  const n = parseFloat(String(s).replace(',', '.'));
  if (!Number.isNaN(n) && /^\d/.test(s)) return [0, n, s];
  const i = SIZE_ORDER.indexOf(String(s).toUpperCase());
  return [1, i < 0 ? 99 : i, s];
};
const bySize = (a, b) => { const x = sizeKey(a), y = sizeKey(b); return x[0] - y[0] || x[1] - y[1] || String(x[2]).localeCompare(String(y[2])); };
export const inCat = (p, cid) => (p.category_ids?.length ? p.category_ids : p.category_id ? [p.category_id] : []).includes(cid);
// products with sizes must have the chosen size in stock; one-size items always match
export const fitsSize = (p, s) => !s || !p.sizes.length || (p.sizes.includes(s) && !(p.sizes_out || []).includes(s));
function allSizes(products) {
  const set = new Set();
  for (const p of products) for (const s of p.sizes) if (!(p.sizes_out || []).includes(s)) set.add(s);
  return [...set].sort(bySize);
}
async function setSize(size) {
  state.size = size;
  try { localStorage.setItem('r103_size', size); } catch {}
  if (state.me) { state.me.size = size; api('/me/size', { method: 'PUT', body: { size } }).catch(() => {}); }
}
function sizeBar() {
  return `<button class="size-bar ${state.size ? 'on' : ''}" id="sizeBar">
    ${icon('filter', 18)}<span>${state.size ? `Мой размер: <b>${esc(state.size)}</b>` : 'Выбрать свой размер'}</span>
    ${state.size ? `<i data-clear-size aria-label="Сбросить">${icon('x', 16)}</i>` : icon('chevron', 16)}</button>`;
}
function bindSizeBar(rerender) {
  $('#sizeBar')?.addEventListener('click', (e) => {
    if (e.target.closest('[data-clear-size]')) { setSize(''); haptic('light'); rerender(); return; }
    openSizePicker(rerender);
  });
}
export async function openSizePicker(onDone) {
  const { products } = await loadCatalog();
  const sizes = allSizes(products);
  const sheet = document.createElement('div');
  sheet.className = 'sheet-wrap';
  sheet.innerHTML = `<div class="sheet-bg"></div><div class="sheet" role="dialog" aria-label="Мой размер">
    <div class="sheet-grip"></div>
    <div class="sheet-title">Мой размер</div>
    <div class="muted small" style="margin-bottom:12px">Размер сохранится в профиле.</div>
    ${sizes.length ? `<div class="sizes size-pick">${sizes.map((s) => `<button class="size ${s === state.size ? 'active' : ''}" data-pick="${esc(s)}">${esc(s)}</button>`).join('')}</div>`
      : '<div class="muted">Размеров в каталоге пока нет</div>'}
    ${state.size ? '<button class="btn light" id="sizeReset" style="margin-top:14px">Показать все размеры</button>' : ''}
  </div>`;
  document.body.appendChild(sheet);
  requestAnimationFrame(() => sheet.classList.add('open'));
  const close = () => { sheet.classList.remove('open'); setTimeout(() => sheet.remove(), 220); window.removeEventListener('hashchange', close); };
  window.addEventListener('hashchange', close);
  sheet.querySelector('.sheet-bg').addEventListener('click', close);
  sheet.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => {
    setSize(b.dataset.pick); haptic('success'); close(); onDone?.();
  }));
  sheet.querySelector('#sizeReset')?.addEventListener('click', () => { setSize(''); haptic('light'); close(); onDone?.(); });
  haptic('light');
}

// ---------- views ----------
async function viewCatalog() {
  state.tab = 'catalog';
  const { categories, products, settings } = await loadCatalog();
  app.innerHTML = `
    <div class="brandbar">
      <img src="/img/logo.png" alt="" class="brandbar-logo">
      <div class="wordmark">${esc(settings.shop_name).replace(' ', '<i>/</i>')}</div>
      <div class="loc">${esc(settings.location).replace(', ', '<br>')}</div>
      ${state.me?.permissions?.includes('products') ? `<button class="quick-add" id="quickAdd" aria-label="Добавить">${icon('plus', 20, 'stroke-width="2.4"')}</button>` : ''}
    </div>
    <div class="search">${icon('search', 18)}<input id="q" type="search" placeholder="Найти байк" value="${esc(state.query)}" autocomplete="off"></div>
    <div id="sizeWrap"></div>
    <div id="cats"></div>
    ${state.meError ? `<div class="note warn">${icon('x', 18)}<span>${esc(state.meError)}</span></div>` : ''}
    <div id="grid"></div>
    <a class="map-promo" href="#/map">${icon('map', 26)}<span><b>Карта Пхукета</b><small>Точка выдачи, лучшие места для катания и твои доставки</small></span>${icon('chevron', 18)}</a>
    <details class="terms"><summary>Условия аренды</summary><ul>
      <li>Минимум 1 день, неделя и месяц дешевле.</li>
      <li>Нужны международные права с категорией A, иначе страховка не действует.</li>
      <li>Паспорт в залог не берём. Депозит наличными или переводом при получении.</li>
      <li>Топливо: отдаём и принимаем с одинаковым уровнем.</li>
      <li>Шлем обязателен, штраф полиции платит водитель.</li>
      <li>Повреждения фиксируем фото при выдаче и возврате.</li></ul></details>
    <div class="store-info">
      🛵 ${esc(settings.delivery_text)}<br>
      📍 ${esc(settings.pickup_text || '')}<br>
      Оплата: ${esc(settings.currencies)}
      <div class="sl">${esc(settings.slogan)}</div>
    </div>`;

  const renderGrid = () => {
    const q = state.query.trim().toLowerCase();
    const sized = products.filter((p) => fitsSize(p, state.size));
    const list = sized.filter((p) => !q || `${p.title} ${p.brand} ${p.sku || ''} ${p.description}`.toLowerCase().includes(q));
    $('#sizeWrap').innerHTML = products.some((p) => p.sizes.length) ? sizeBar() : '';
    bindSizeBar(renderGrid);
    // category tiles, like a clothing store: cover photo, name, how many items fit the chosen size
    const tiles = categories.map((c) => {
      const all = products.filter((p) => inCat(p, c.id));
      const fit = all.filter((p) => fitsSize(p, state.size));
      return { c, all, fit, cover: (fit.find((p) => p.images[0]) || all.find((p) => p.images[0]))?.images[0] };
    }).filter((t) => t.all.length);
    $('#cats').innerHTML = !q && tiles.length ? `<div class="sec-h">Категории</div><div class="cat-grid">${tiles.map((t) => `
      <a class="cat-tile ${t.fit.length ? '' : 'none'}" href="#/c/${t.c.id}">
        <div class="ph">${t.cover ? img(t.cover, t.c.name) : bikeImg(t.all[0])}</div>
        <div class="nm">${esc(t.c.name)}</div>
        <div class="ct">${t.fit.length} ${state.size ? `в размере ${esc(state.size)}` : plural(t.fit.length, 'байк', 'байка', 'байков')}</div>
      </a>`).join('')}</div>` : '';
    const grid = $('#grid');
    const canEdit = state.me?.permissions?.includes('products');
    const head = q ? '' : `<div class="sec-h">Все байки <span class="muted">${list.length}</span></div>`;
    grid.innerHTML = list.length
      ? `${head}<div class="grid">${list.map(card).join('')}</div>`
      : products.length && state.size && !q
        ? `<div class="empty">${icon('filter', 44)}<div class="tt">В размере ${esc(state.size)} пока ничего</div>Загляните позже или напишите нам, подберём под заказ<br><button class="btn sm" id="sizeAll">Показать все размеры</button></div>`
      : !products.length
        ? `<div class="empty">${icon('bag', 44)}<div class="tt">Скоро открытие</div>${canEdit
            ? `Добавьте первые байки в админке<br><a class="btn sm" href="#/admin/products/new">Добавить байк</a>`
            : `Оставь заявку в чате, и мы забронируем байк за тобой первым`}</div>`
        : `<div class="empty">${icon('search', 44)}<div class="tt">Ничего не нашлось</div>Попробуйте изменить запрос или категорию</div>`;
    bindFavs(grid);
    $('#sizeAll')?.addEventListener('click', () => { setSize(''); renderGrid(); });
  };
  renderGrid();
  $('#quickAdd')?.addEventListener('click', () => openQuickAdd(renderGrid));
  $('#q').addEventListener('input', (e) => { state.query = e.target.value; renderGrid(); });
}

async function viewCategory(id) {
  state.tab = 'catalog';
  const { categories, products } = await loadCatalog();
  const cid = Number(id);
  const c = categories.find((x) => x.id === cid);
  if (!c) { go('#/'); return; }
  const others = categories.filter((x) => products.some((p) => inCat(p, x.id)));
  app.innerHTML = `${topbar('Каталог', '#/')}
    <h1>${esc(c.name)}</h1>
    <div class="chips">${others.map((x) => `<a class="chip ${x.id === cid ? 'active' : ''}" href="#/c/${x.id}">${esc(x.name)}</a>`).join('')}</div>
    <div id="sizeWrap"></div>
    <div id="grid"></div>`;
  const render = () => {
    const all = products.filter((p) => inCat(p, cid));
    const list = all.filter((p) => fitsSize(p, state.size));
    $('#sizeWrap').innerHTML = all.some((p) => p.sizes.length) ? sizeBar() : '';
    bindSizeBar(render);
    $('#grid').innerHTML = list.length
      ? `<div class="muted small" style="margin:0 0 10px">${list.length} ${plural(list.length, 'байк', 'байка', 'байков')}</div><div class="grid">${list.map(card).join('')}</div>`
      : `<div class="empty">${icon(all.length ? 'filter' : 'bag', 44)}<div class="tt">${all.length ? `В размере ${esc(state.size)} здесь пока ничего` : 'Здесь пока пусто'}</div>${all.length
          ? 'Посмотрите другие размеры или напишите нам, подберём под заказ<br><button class="btn sm" id="sizeAll">Показать все размеры</button>' : 'Скоро добавим новинки'}</div>`;
    $('#sizeAll')?.addEventListener('click', () => { setSize(''); render(); });
    bindFavs($('#grid'));
  };
  render();
  $('.chips .active')?.scrollIntoView({ inline: 'center', block: 'nearest' });
}
const plural = (n, one, few, many) => {
  const a = Math.abs(n) % 100, b = a % 10;
  return a > 10 && a < 20 ? many : b > 1 && b < 5 ? few : b === 1 ? one : many;
};

// ---------- staff quick actions (the purple "+" in the catalog header) ----------
function openQuickAdd() {
  const sheet = document.createElement('div');
  sheet.className = 'sheet-wrap';
  sheet.innerHTML = `<div class="sheet-bg"></div><div class="sheet" role="dialog" aria-label="Быстрые действия">
    <div class="sheet-grip"></div>
    <div class="sheet-title">Добавить в каталог</div>
    <a class="sheet-item" href="#/admin/products/new?from=catalog">${icon('box', 22)}<span>Новый байк<small>Фото, цены, плёнка и тюнинг. Можно опубликовать по расписанию</small></span></a>
    <button class="sheet-item" id="qaCat">${icon('tag', 22)}<span>Новая категория<small>Появится плиткой в каталоге, когда в ней будут байки</small></span></button>
    <div class="sheet-inline" id="qaCatForm" hidden>
      <input class="input" id="qaCatName" placeholder="Например, «Кроссовки»" maxlength="60">
      <button class="btn sm" id="qaCatSave">Создать</button>
    </div>
    <a class="sheet-item" href="#/admin/products?f=scheduled">${icon('clock', 22)}<span>Отложенные байки<small>Что и когда появится в каталоге</small></span></a>
    <a class="sheet-item" href="#/admin/products">${icon('grid', 22)}<span>Все байки<small>Редактировать, скрыть, удалить</small></span></a>
  </div>`;
  document.body.appendChild(sheet);
  requestAnimationFrame(() => sheet.classList.add('open'));
  const close = () => { sheet.classList.remove('open'); setTimeout(() => sheet.remove(), 220); window.removeEventListener('hashchange', close); };
  window.addEventListener('hashchange', close);
  sheet.querySelector('.sheet-bg').addEventListener('click', close);
  sheet.querySelector('#qaCat').addEventListener('click', () => {
    sheet.querySelector('#qaCatForm').hidden = false;
    sheet.querySelector('#qaCatName').focus();
  });
  const save = async () => {
    const name = sheet.querySelector('#qaCatName').value.trim();
    if (!name) { toast('Введите название категории'); return; }
    try {
      await api('/admin/categories', { method: 'POST', body: { name } });
      haptic('success'); toast(`Категория «${name}» создана`);
      await loadCatalog(true);
      close();
    } catch (e) { toast(e.message); }
  };
  sheet.querySelector('#qaCatSave').addEventListener('click', save);
  sheet.querySelector('#qaCatName').addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
  haptic('light');
}

async function viewProduct(id) {
  state.tab = 'catalog';
  await loadCatalog();
  let p = productById(id);
  if (!p) {
    try { p = await api(`/products/${id}`); } catch {
      app.innerHTML = `${topbar()}<div class="empty"><div class="tt">Байк не найден</div>Возможно, его убрали из парка<br><a class="btn sm" href="#/">К байкам</a></div>`;
      return;
    }
  }
  const { settings } = state.catalog;
  const cat = state.catalog.categories.find((c) => c.id === p.category_id);
  const out = new Set(p.sizes_out || []);
  const avail = p.sizes.filter((s) => !out.has(s));
  const soldOut = !p.in_stock || (p.sizes.length > 0 && !avail.length);
  let size = avail.length === 1 ? avail[0] : avail.includes(state.size) ? state.size : '';
  const imgs = p.images.length ? p.images : [''];
  app.innerHTML = `
    ${topbar(cat ? cat.name : '', '#/', state.me?.permissions?.includes('products')
      ? `<a class="btn light sm" href="#/admin/products/${p.id}?from=catalog">${icon('settings', 16)} Изменить</a>` : '')}
    <div class="gallery">
      <div class="track" id="track">${p.images.length ? imgs.map((s) => `<div>${img(s, p.title)}</div>`).join('') : `<div>${bikeImg(p)}</div>`}</div>
      ${p.images.length ? `<span class="zoom-ic">${icon('zoom', 17)}</span>` : ''}
      <button class="fav-btn ${store.isFav(p.id) ? 'on' : ''}" data-fav="${p.id}">${icon('heart', 20)}<b data-likes="${p.id}">${p.likes || ''}</b></button>
    </div>
    ${imgs.length > 1 ? `<div class="dots" id="dots">${imgs.map((_, i) => `<i class="${i ? '' : 'on'}"></i>`).join('')}</div>` : ''}
    ${p.brand ? `<div class="pp-brand">${esc(p.brand)}</div>` : '<div style="height:14px"></div>'}
    <div class="pp-title">${esc(p.title)}</div>
    ${bikePassport(p)}
    <div class="pp-likes">${icon('heart', 15)} <span data-likes="${p.id}" data-zero="0">${p.likes || 0}</span> ${'<span class="muted">в избранном</span>'}
      <button class="pp-share" id="share" type="button">${icon('send', 15)} Переслать</button>
      ${p.rating ? `<a class="pp-rt" href="#pp-reviews">${stars(p.rating.avg, 14)}<b>${String(p.rating.avg).replace('.', ',')}</b><span class="muted">${p.rating.count} ${p.rating.count % 10 === 1 && p.rating.count % 100 !== 11 ? 'отзыв' : [2, 3, 4].includes(p.rating.count % 10) && ![12, 13, 14].includes(p.rating.count % 100) ? 'отзыва' : 'отзывов'}</span></a>` : ''}</div>
    ${priceTiers(p)}
    <div class="info-row">${icon('shield', 20)}<span>Депозит ${money(p.deposit || 0)}, вернём при сдаче байка</span></div>
    ${p.specs.length ? `<div class="specs">${p.specs.map((s) => `<div class="spec">${icon('info', 18)}<div>${s.label ? `<span class="l">${esc(s.label)}:</span> ` : ''}${esc(s.value)}</div></div>`).join('')}</div>` : ''}
    <div class="divider" style="margin-top:14px"></div>
    <div class="info-row">${icon('truck', 20)}<span>${esc(settings.delivery_text)}: ${money(settings.rent.delivery_price)}, бесплатно от ${settings.rent.free_delivery_days} дней</span></div>
    <div class="info-row">${icon('palette', 20)}<span>Стили: ${settings.rent.packages.map((x) => esc(x.name)).join(', ')}. Выберешь при бронировании</span></div>
    <div class="info-row">${icon('card', 20)}<span>Оплата: ${esc(settings.currencies)}</span></div>
    ${p.description ? `<div class="divider"></div><div class="desc" style="margin-top:10px">${esc(p.description)}</div>` : ''}
    <div id="pp-reviews"></div>
    <div id="pp-comments"></div>
    <div class="sticky-cta"><div>
      ${!soldOut
        ? `<a class="btn" href="#/book/${p.id}">${icon('cal', 20)} Выбрать даты</a>`
        : '<button class="btn" disabled>Сейчас в аренде</button>'}
    </div></div>`;

  bindFavs(app);
  track('view', p.id);
  $('#share').addEventListener('click', () => { haptic('light'); shareProduct(p); });
  productReviews($('#pp-reviews'), p);
  productComments($('#pp-comments'), p);
  $('.pp-rt')?.addEventListener('click', (e) => { e.preventDefault(); $('#pp-reviews').scrollIntoView({ behavior: 'smooth' }); });
  const trk = $('#track');
  trk.addEventListener('click', (e) => {
    if (!p.images.length || !e.target.closest('img')) return;
    haptic('light');
    photoViewer(p.images, Math.round(trk.scrollLeft / Math.max(1, trk.clientWidth)));
  });
  if ($('#dots')) trk.addEventListener('scroll', () => {
    const i = Math.round(trk.scrollLeft / trk.clientWidth);
    $$('#dots i').forEach((d, j) => d.classList.toggle('on', i === j));
  }, { passive: true });
}

// «Переслать»: Telegram opens its chat picker, VK its share dialog; the link opens this product in the mini app
async function shareProduct(p) {
  const text = `${p.brand ? p.brand + ' · ' : ''}${p.title} — от ${money(p.price)} / день\n103 RENT · Пхукет 🛵`;
  const tgBot = state.me?.bot_username;
  const tgLink = tgBot ? `https://t.me/${tgBot}?startapp=p_${p.id}` : '';
  const vkLink = vk.appId ? `https://vk.com/app${vk.appId}#p_${p.id}` : '';
  track('share', p.id);
  if (inVK) {
    try { await vkSend('VKWebAppShare', { link: vkLink || tgLink || location.href }); } catch {}
    return;
  }
  if (inTelegram && tgLink) {
    tg.openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(tgLink)}&text=${encodeURIComponent(text)}`);
    return;
  }
  const link = tgLink || vkLink || location.href;
  if (navigator.share) { try { await navigator.share({ title: p.title, text, url: link }); return; } catch {} }
  if (await copyText(`${text}\n${link}`)) toast('Ссылка на байк скопирована');
}

async function viewFavorites() {
  state.tab = 'fav';
  const { products } = await loadCatalog();
  const list = store.favs.map((id) => products.find((p) => p.id === id)).filter(Boolean);
  app.innerHTML = `<div style="height:14px"></div><h1>Избранное</h1>
    ${list.length ? `<div class="grid">${list.map(card).join('')}</div>`
      : `<div class="empty">${icon('heart', 48)}<div class="tt">Пока пусто</div>Нажми на сердечко у байка, чтобы сохранить его<br><a class="btn sm" href="#/">Перейти в каталог</a></div>`}`;
  bindFavs(app, () => setTimeout(viewFavorites, 150));
}

async function viewOrders() {
  state.tab = 'orders';
  app.innerHTML = `<div style="height:14px"></div><h1>Мои брони</h1>`;
  app.insertAdjacentHTML('beforeend', '<div id="list" class="muted">Загрузка…</div>');
  let orders;
  try { orders = await api('/orders'); } catch (e) { $('#list').innerHTML = `<div class="empty">${esc(e.message)}</div>${diagLine()}`; return; }
  $('#list').outerHTML = orders.length
    ? `<div>${orders.map((o) => `<a class="order-card" href="#/orders/${o.id}">
        <div class="row"><span class="n">Бронь №${o.id}</span><span class="badge ${o.status}">${STATUS[o.status]?.badge || o.status}</span></div>
        <div class="row muted small" style="margin-top:4px"><span>${dt(o.created_at)}</span><span style="font-family:var(--serif);font-size:15px;color:var(--text)">${money(o.total)}</span></div>
        <div class="muted small" style="margin-top:6px">${esc(o.items[0]?.brand || '')} ${esc(o.items[0]?.title || '')} · ${esc(o.items[0]?.size || '')} · ${o.date_from ? `${dshort(o.date_from)} → ${dshort(o.date_to)}` : ''}</div>
      </a>`).join('')}</div>`
    : `<div class="empty">${icon('receipt', 48)}<div class="tt">Броней пока нет</div>Выбери байк, и здесь появится твоя бронь<br><a class="btn sm" href="#/">Выбрать байк</a></div>`;
  app.insertAdjacentHTML('beforeend', diagLine());
}
function diagLine() {
  const roles = { owner: 'владелец', staff: 'сотрудник', customer: 'покупатель' };
  const vkId = state.me?.user?.vk_id;
  const id = vkId || state.me?.user?.id || tg?.initDataUnsafe?.user?.id || '—';
  return `<div class="muted small center" style="margin-top:28px">Ваш ${inVK ? 'ВК' : 'Telegram'} ID: ${esc(id)} · ${state.me ? roles[state.me.role] : `ошибка входа: ${esc(state.meError || '')}`}</div>`;
}

async function viewOrder(id, params) {
  state.tab = 'orders';
  const { settings } = await loadCatalog();
  let o = state.lastOrder?.id === Number(id) ? state.lastOrder : null;
  if (!o) {
    try { o = await api(`/orders/${id}`); } catch (e) {
      app.innerHTML = `${topbar('', '#/orders')}<div class="empty"><div class="tt">${esc(e.message)}</div></div>`; return;
    }
  }
  const isNew = params.get('new') === '1';
  const idx = STEPS.findIndex((s) => s.key === o.status);
  const hist = Object.fromEntries(o.history.map((h) => [h.status, h.at]));
  const cancelled = o.status === 'cancelled';
  const operator = settings.operator_username;
  app.innerHTML = `${topbar('', '#/orders')}
    ${isNew ? `<div class="success"><div class="ic">${icon('check', 28)}</div>
      <div class="h2" style="margin:0 0 4px">Бронь принята 🤙</div>
      <div class="muted small">Мы напишем тебе в течение 15 минут,<br>чтобы подтвердить время и место</div></div>` : ''}
    <h1>Бронь №${o.id}</h1>
    <div class="status-pill">${icon(cancelled ? 'x' : 'clock', 22)}<span>${STATUS[o.status]?.badge || ''}</span></div>
    ${cancelled ? '' : `<div class="timeline">${STEPS.map((s, i) => {
      const cls = i < idx || o.status === 'delivered' ? 'done' : i === idx ? (i === 0 ? 'done' : 'current') : '';
      const sub = hist[s.key] ? dt(hist[s.key]) : s.d;
      return `<div class="step ${cls}"><div class="dot">${cls === 'done' ? icon('check', 14, 'stroke-width="2.4"') : ''}</div>
        <div><div class="tt">${s.t}</div>${sub ? `<div class="sd">${esc(sub)}</div>` : ''}</div></div>`;
    }).join('')}</div>`}
    <div class="box">
      ${o.items.map((i) => `<div class="kv"><span>${esc(i.brand || '')} ${esc(i.title)} · ${esc(i.size || '')}</span><span>${money(i.price)}</span></div>
        <div class="kv"><span>Даты</span><span>${dshort(o.date_from)} → ${dshort(o.date_to)}, ${o.days} дн.</span></div>
        ${i.extras?.length ? `<div class="kv"><span>Допы</span><span>${esc(i.extras.join(', '))}</span></div>` : ''}`).join('')}
      ${o.delivery_fee ? `<div class="kv"><span>Доставка</span><span>${money(o.delivery_fee)}</span></div>` : ''}
      <div class="divider"></div>
      ${o.discount_amount ? `<div class="kv"><span>Скидка ${o.discount_pct}%</span><span>−${money(o.discount_amount)}</span></div>` : ''}
      ${o.look_discount ? `<div class="kv"><span>Полный лук</span><span>−${money(o.look_discount)}</span></div>` : ''}
      ${o.points_used ? `<div class="kv"><span>Баллами</span><span>−${money(o.points_used)}</span></div>` : ''}
      <div class="kv" style="font-family:var(--serif);font-size:16px"><span style="color:var(--text)">Итого</span><span>${money(o.total)}</span></div>
      <div class="kv"><span>Депозит</span><span>${money(o.deposit || 0)}, вернём при сдаче</span></div>
      <div class="kv"><span>Получение</span><span>${o.delivery === 'pickup' ? 'самовывоз' : 'доставка'}${o.delivery_time ? `, ${esc(o.delivery_time)}` : ''}</span></div>
      <div class="kv"><span>Оплата</span><span>${esc(o.currency)}</span></div>
    </div>
    <div class="box">
      <div class="kv"><span>Имя</span><span>${esc(o.name)}</span></div>
      <div class="kv"><span>Телефон</span><span>${esc(o.phone)}</span></div>
      ${o.delivery === 'pickup' ? '' : `<div class="kv"><span>Адрес</span><span>${esc(o.address)}</span></div>`}
      ${o.lat ? `<a class="btn light sm" href="#/map" style="width:100%;margin-top:8px">${icon('map', 18)} Точка на карте</a>` : ''}
      ${o.comment ? `<div class="kv"><span>Комментарий</span><span>${esc(o.comment)}</span></div>` : ''}
    </div>
    ${operator || (inVK && vk.groupId) ? `<div class="sticky-cta"><div><button class="btn" id="mgr">${icon('chat', 20)} Написать менеджеру</button></div></div>`
      : `<div class="note">Менеджер свяжется с вами в ${inVK ? 'ВКонтакте' : 'Telegram'} в ближайшее время</div>`}`;
  $('#mgr')?.addEventListener('click', () => openOperator(operator, orderMessage(o, settings)));
}

// ---------- router ----------
const routes = [
  [/^\/?$/, viewCatalog],
  [/^\/p\/(\d+)$/, viewProduct],
  [/^\/c\/(\d+)$/, viewCategory],
  [/^\/fav$/, viewFavorites],
  [/^\/orders$/, viewOrders],
  [/^\/orders\/(\d+)$/, viewOrder],
  ...rentRoutes,
  ...adminRoutes,
  ...profileRoutes,
  ...reviewRoutes,
  ...chatRoutes,
  ...audienceRoutes,
];
state.navDepth = 0;
let prevKey = null;

async function route() {
  if (state.meError && !state.meErrorShown) { state.meErrorShown = true; setTimeout(() => toast(state.meError), 600); }
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = raw.split('?');
  const params = new URLSearchParams(qs || '');
  if (prevKey) state.scroll[prevKey] = window.scrollY;
  for (const [re, fn] of routes) {
    const m = path.match(re);
    if (!m) continue;
    try {
      await fn(...m.slice(1), params);
    } catch (e) {
      console.error(e);
      app.innerHTML = `<div class="empty"><div class="tt">Не удалось загрузить</div>${esc(e.message)}<br><button class="btn sm" onclick="location.reload()">Обновить</button></div>`;
    }
    renderTabbar(state.tab);
    const isRoot = ['/', '/map', '/orders', '/reviews', '/admin', '/profile', '/chat'].includes(path);
    if (inTelegram) isRoot ? tg.BackButton.hide() : tg.BackButton.show();
    window.scrollTo(0, state.scroll[path] && isRoot ? state.scroll[path] : 0);
    prevKey = path;
    return;
  }
  go('#/');
}

window.addEventListener('hashchange', () => { state.navDepth++; route(); });
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-back]');
  if (b) { e.preventDefault(); back(b.dataset.back); }
});

// iOS-style back: swipe right from the left edge of the screen on any inner page
(function edgeSwipeBack() {
  const EDGE = 28, TRIGGER = 90;
  let start = null, dx = 0, el = null;
  const isRoot = () => ['/', '/map', '/orders', '/reviews', '/admin', '/profile', '/chat'].includes((location.hash.replace(/^#/, '') || '/').split('?')[0]);
  const reset = () => {
    app.style.transition = 'transform .2s ease'; app.style.transform = '';
    if (el) { el.style.opacity = '0'; el.style.transform = 'translate(-40px, -50%)'; }
    setTimeout(() => { app.style.transition = ''; }, 220);
  };
  document.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    start = null;
    if (e.touches.length !== 1 || t.clientX > EDGE || isRoot()) return;
    if (e.target.closest('.radar, .maplibregl-canvas, .sheet-wrap, input, textarea')) return;
    start = { x: t.clientX, y: t.clientY, at: Date.now(), locked: false }; dx = 0;
    if (!el) { el = document.createElement('div'); el.className = 'swipe-back'; el.innerHTML = icon('back', 22); document.body.appendChild(el); }
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!start) return;
    const t = e.touches[0];
    const x = t.clientX - start.x, y = t.clientY - start.y;
    if (!start.locked) {
      if (Math.abs(y) > 12 && Math.abs(y) > Math.abs(x)) { start = null; reset(); return; } // vertical scroll wins
      if (x < 8) return;
      start.locked = true;
    }
    dx = Math.max(0, x);
    app.style.transition = 'none';
    app.style.transform = `translateX(${Math.min(dx, 160) * 0.6}px)`;
    const k = Math.min(1, dx / TRIGGER);
    el.style.opacity = String(k);
    el.style.transform = `translate(${-40 + k * 52}px, -50%) scale(${0.8 + k * 0.2})`;
    el.classList.toggle('ready', dx >= TRIGGER);
    if (e.cancelable) e.preventDefault();
  }, { passive: false });
  const end = () => {
    if (!start) return;
    const fast = start.locked && dx > 45 && Date.now() - start.at < 250;
    const go = start.locked && (dx >= TRIGGER || fast);
    start = null; reset();
    if (go) { haptic('light'); const b = document.querySelector('.topbar [data-back]'); back(b ? b.dataset.back : '#/'); }
  };
  document.addEventListener('touchend', end);
  document.addEventListener('touchcancel', () => { start = null; reset(); });
})();

// time in the app: a ping every 30 s while the app is on screen (see server/stats.js)
function startPing() {
  if (!state.me) return;
  let sid = 0;
  const ping = () => { if (!document.hidden) api('/ping', { method: 'POST', body: { sid } }).then((r) => { sid = r.sid; }).catch(() => {}); };
  ping();
  setInterval(ping, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) ping(); });
}

async function boot() {
  const t0 = Date.now();
  if (tg) {
    tg.ready(); // show our own splash right away
    tg.expand();
    try { tg.setHeaderColor('#0A090C'); tg.setBackgroundColor('#0A090C'); tg.setBottomBarColor?.('#0D0C10'); } catch {}
    tg.BackButton.onClick(() => back());
    // Deep link like t.me/bot/app?startapp=p_12 opens a product
    // Telegram puts its launch data into the hash (#tgWebAppData=…), so the hash is never empty here:
    // open the product unless the hash is already one of our routes (#/…)
    const sp = tg.initDataUnsafe?.start_param || new URLSearchParams(location.search).get('tgWebAppStartParam') || '';
    if (/^p_\d+$/.test(sp) && !location.hash.startsWith('#/')) history.replaceState(null, '', `${location.pathname}${location.search}#/p/${sp.slice(2)}`);
  }
  if (inVK) {
    await vkInit();
    if (/^p_\d+$/.test(vkStart)) history.replaceState(null, '', `${location.pathname}${location.search}#/p/${vkStart.slice(2)}`);
  }
  try { state.me = await api('/me'); } catch (e) { state.me = null; state.meError = e.message; }
  refreshChatBadge();
  startPing();
  // likes live on the server now: upload any that were saved only on this device, then use the server list
  if (state.me) api('/favs/sync', { method: 'POST', body: { ids: store.favs } }).then((ids) => store.setFavs(ids)).catch(() => {});
  try { state.size = state.me?.size ?? localStorage.getItem('r103_size') ?? ''; } catch { state.size = state.me?.size || ''; }
  await route();
  // keep the splash on screen briefly so the launch feels calm, not flickery
  setTimeout(() => {
    const sp = $('#splash');
    sp.classList.add('hide');
    setTimeout(() => sp.remove(), 600);
  }, Math.max(0, 1100 - (Date.now() - t0)));
}
boot();
