// «Отзывы»: a shared wall of product reviews with stars, photos, likes and comments.
// Customers write reviews (from the tab or a product page); staff can edit or delete any of them.
import { api, esc, money, icon, img, toast, haptic, confirmDialog, compressImage, $, $$ } from './lib.js';
import { state, topbar, go, loadCatalog } from './app.js';
import { photoViewer } from './viewer.js';

const app = $('#app');
// menus and the photo viewer live on <body>: close them when the page changes
window.addEventListener('hashchange', () => $$('.rv-viewer, .rv-sheet').forEach((x) => x.remove()));
const isStaff = () => state.me?.permissions?.includes?.('products');
const plural = (n, one, few, many) => { const a = Math.abs(n) % 100, b = a % 10; return a > 10 && a < 20 ? many : b > 1 && b < 5 ? few : b === 1 ? one : many; };
const nReviews = (n) => `${n} ${plural(n, 'отзыв', 'отзыва', 'отзывов')}`;
const comma = (x) => String(x).replace('.', ',');
const FILTERS = [['', 'Все'], ['photo', 'С фото'], ['5', '5 ★'], ['4', '4 ★'], ['3', '3 ★'], ['2', '2 ★'], ['1', '1 ★'], ['mine', 'Мои']];
const SORTS = [['new', 'Новые'], ['top', 'Популярные'], ['high', 'Сначала хорошие'], ['low', 'Сначала плохие']];
const RATE_WORD = ['', 'Ужасно', 'Плохо', 'Нормально', 'Хорошо', 'Отлично'];

export function stars(v, size = 16) {
  const n = Math.round(Number(v) || 0);
  return `<span class="rv-stars" aria-label="${comma(v)} из 5">${[1, 2, 3, 4, 5].map((i) => `<i class="${i <= n ? 'on' : ''}">${icon('star', size, 'fill="currentColor" stroke-width="1"')}</i>`).join('')}</span>`;
}
function when(iso) {
  const d = new Date(iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`);
  const s = (Date.now() - d) / 1000;
  if (s < 60) return 'только что';
  if (s < 3600) return `${Math.floor(s / 60)} мин назад`;
  if (s < 86400) return `${Math.floor(s / 3600)} ч назад`;
  if (s < 86400 * 2) return 'вчера';
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
}
const avatar = (a, cls = '') => {
  const ini = a.name.replace('@', '').split(' ').map((w) => w[0] || '').join('').slice(0, 2).toUpperCase();
  return `<span class="rv-av ${cls}">${a.photo_url ? `<img src="${esc(a.photo_url)}" alt="">` : esc(ini)}</span>`;
};

// ---------- one review ----------
function card(r, { full = false, product = true } = {}) {
  return `<article class="rv-card" data-rv="${r.id}">
    <div class="rv-head">${avatar(r.author)}
      <div class="rv-who"><b>${esc(r.author.name)}</b>
        <span>${r.verified ? `<em class="rv-ok">${icon('check', 11, 'stroke-width="3"')} купил(а) в 103</em> · ` : ''}${esc(when(r.created_at))}${r.edited_by ? ` · ${r.edited_by === 'staff' ? 'изм. магазином' : 'изменён'}` : ''}</span></div>
      ${r.can_edit ? `<button class="rv-more" data-menu="${r.id}" aria-label="Ещё">${icon('dots', 20)}</button>` : ''}
    </div>
    <div class="rv-rate">${stars(r.rating, 15)}<span>${RATE_WORD[r.rating]}</span></div>
    ${r.text ? `<div class="rv-text ${full ? '' : 'clamp'}">${esc(r.text)}</div>` : ''}
    ${r.photos.length ? `<div class="rv-photos">${r.photos.map((u, i) => `<button class="rv-ph" data-ph="${i}">${img(u)}</button>`).join('')}</div>` : ''}
    ${product && r.product ? `<a class="rv-prod" href="#/p/${r.product.id}">${img(r.product.image, r.product.title)}<span><b>${esc(r.product.title)}</b><small>${money(r.product.price)}</small></span>${icon('chevron', 16)}</a>` : ''}
    <div class="rv-foot">
      <button class="rv-like ${r.liked ? 'on' : ''}" data-like="${r.id}">${icon('heart', 18)}<span>${r.likes || ''}</span></button>
      ${full ? `<span class="rv-cnt">${icon('chat', 18)}<span>${r.comments || ''}</span></span>` : `<a class="rv-cnt" href="#/reviews/${r.id}">${icon('chat', 18)}<span>${r.comments ? r.comments : 'Ответить'}</span></a>`}
    </div>
  </article>`;
}

// likes, photo viewer, edit/delete menu on any list of cards; get(id) returns the review object
function bindCards(root, get, onChange) {
  $$('[data-like]', root).forEach((b) => b.addEventListener('click', async (e) => {
    e.preventDefault();
    const r = get(Number(b.dataset.like)); if (!r) return;
    const on = !r.liked;
    r.liked = on; r.likes += on ? 1 : -1;
    b.classList.toggle('on', on); b.querySelector('span').textContent = r.likes || '';
    haptic(on ? 'medium' : 'light');
    try { const x = await api(`/reviews/${r.id}/like`, { method: 'POST', body: { on } }); r.likes = x.likes; b.querySelector('span').textContent = x.likes || ''; } catch (err) { toast(err.message); }
  }));
  $$('.rv-card', root).forEach((c) => {
    const r = get(Number(c.dataset.rv)); if (!r) return;
    $$('[data-ph]', c).forEach((b) => b.addEventListener('click', () => viewer(r.photos, Number(b.dataset.ph))));
  });
  $$('[data-menu]', root).forEach((b) => b.addEventListener('click', () => {
    const r = get(Number(b.dataset.menu)); if (!r) return;
    menu([
      ['edit', r.mine ? 'Изменить отзыв' : 'Изменить (как магазин)', () => go(`#/reviews/${r.id}/edit`)],
      ['trash', 'Удалить отзыв', async () => {
        if (!(await confirmDialog(r.mine ? 'Удалить ваш отзыв?' : `Удалить отзыв ${r.author.name}?`))) return;
        try { await api(`/reviews/${r.id}`, { method: 'DELETE' }); haptic('success'); toast('Отзыв удалён'); loadCatalog(true); onChange?.('deleted', r); } catch (err) { toast(err.message); }
      }, 'danger'],
    ]);
  }));
}

function menu(items) {
  const w = document.createElement('div');
  w.className = 'sheet-wrap rv-sheet';
  w.innerHTML = `<div class="sheet-bg"></div><div class="sheet"><div class="sheet-grip"></div>
    <div class="rv-menu">${items.map(([ic, t, , cls], i) => `<button data-i="${i}" class="${cls || ''}">${icon(ic, 20)}${esc(t)}</button>`).join('')}</div></div>`;
  document.body.appendChild(w);
  const close = () => { w.classList.remove('open'); setTimeout(() => w.remove(), 250); };
  requestAnimationFrame(() => w.classList.add('open'));
  w.querySelector('.sheet-bg').addEventListener('click', close);
  $$('[data-i]', w).forEach((b) => b.addEventListener('click', () => { close(); items[Number(b.dataset.i)][2](); }));
}

const viewer = (photos, i) => photoViewer(photos, i);

function summary(st, { compact = false } = {}) {
  const max = Math.max(1, ...Object.values(st.dist));
  return `<div class="rv-sum ${compact ? 'compact' : ''}">
    <div class="rv-avg"><b>${st.count ? comma(st.avg.toFixed(1)) : '—'}</b>${stars(st.avg, 14)}<span>${nReviews(st.count)}</span></div>
    <div class="rv-bars">${[5, 4, 3, 2, 1].map((k) => `<div><span>${k}</span><i><em style="width:${Math.round((st.dist[k] / max) * 100)}%"></em></i><small>${st.dist[k] || ''}</small></div>`).join('')}</div>
  </div>`;
}

// ---------- the wall ----------
async function viewReviews(params) {
  state.tab = 'reviews';
  await loadCatalog();
  const product = Number(params?.get('product')) || 0;
  const p = product ? state.catalog.products.find((x) => x.id === product) : null;
  let filter = params?.get('filter') || '';
  let sort = params?.get('sort') || 'new';
  let items = [], more = false, stats = null;
  app.innerHTML = `${product ? topbar('Отзывы о товаре', `#/p/${product}`) : '<div style="height:14px"></div>'}
    <div class="rv-top"><h1>${product ? esc(p?.title || 'Отзывы') : 'Отзывы'}</h1>
      ${product ? '' : '<div class="muted small">Что говорят покупатели 103 MARKET</div>'}</div>
    <div id="sum"></div>
    <a class="btn rv-write" href="#/reviews/new${product ? `?product=${product}` : ''}">${icon('edit', 19)} Написать отзыв</a>
    <div class="chips" id="flt">${FILTERS.map(([k, t]) => `<button class="chip ${k === filter ? 'active' : ''}" data-f="${k}">${t}</button>`).join('')}</div>
    <div class="rv-sort"><select class="select" id="sort">${SORTS.map(([k, t]) => `<option value="${k}" ${k === sort ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
    <div id="list"><div class="muted" style="padding:20px 0">Загрузка…</div></div>
    <div id="more"></div>`;
  const load = async (reset) => {
    const r = await api(`/reviews?${new URLSearchParams({ ...(product ? { product } : {}), filter, sort, offset: reset ? 0 : items.length })}`);
    items = reset ? r.items : items.concat(r.items); more = r.more; stats = r.stats;
    render();
  };
  const render = () => {
    if (!$('#list')) return;
    $('#sum').innerHTML = stats.count ? summary(stats) : '';
    $('#list').innerHTML = items.length ? items.map((r) => card(r, { product: !product })).join('')
      : `<div class="empty">${icon('star', 44)}<div class="tt">${filter ? 'Таких отзывов пока нет' : 'Отзывов пока нет'}</div>${filter ? '' : 'Купили у нас? Расскажите, как вам вещь — это поможет другим.'}</div>`;
    $('#more').innerHTML = more ? '<button class="btn light" id="moreBtn">Показать ещё</button>' : '';
    $('#moreBtn')?.addEventListener('click', () => load(false));
    bindCards($('#list'), (id) => items.find((x) => x.id === id), () => load(true));
  };
  $('#flt').addEventListener('click', (e) => {
    const b = e.target.closest('[data-f]'); if (!b) return;
    filter = b.dataset.f; $$('#flt .chip').forEach((x) => x.classList.toggle('active', x === b)); haptic('light'); load(true);
  });
  $('#sort').addEventListener('change', (e) => { sort = e.target.value; load(true); });
  await load(true);
}

// ---------- one review with comments ----------
async function viewReview(id) {
  state.tab = 'reviews';
  let data;
  try { data = await api(`/reviews/${id}`); } catch (e) {
    app.innerHTML = `${topbar('', '#/reviews')}<div class="empty"><div class="tt">Отзыв не найден</div>Возможно, его удалили<br><a class="btn sm" href="#/reviews">Все отзывы</a></div>`;
    return;
  }
  const r = data.review;
  let comments = data.comments;
  app.innerHTML = `${topbar('Отзыв', '#/reviews')}
    <div id="rv">${card(r, { full: true })}</div>
    <div class="rv-ch">Комментарии <span class="muted" id="cc">${comments.length || ''}</span></div>
    <div id="cm"></div>
    <div class="sticky-cta rv-input"><div>
      <textarea class="textarea" id="ctext" rows="1" maxlength="1000" placeholder="Написать комментарий…"></textarea>
      <button class="btn" id="csend" aria-label="Отправить">${icon('send', 19)}</button>
    </div></div>`;
  bindCards($('#rv'), () => r, () => go('#/reviews'));
  const renderComments = () => {
    $('#cc').textContent = comments.length || '';
    $('#cm').innerHTML = comments.length ? comments.map((c) => `<div class="rv-c">${avatar(c.author, 'sm')}
      <div><div class="rv-c-h"><b>${esc(c.author.name)}</b><span>${esc(when(c.created_at))}</span>
        ${c.can_delete ? `<button class="rv-c-x" data-del="${c.id}" aria-label="Удалить">${icon('trash', 15)}</button>` : ''}</div>
      <div class="rv-c-t">${esc(c.text)}</div></div></div>`).join('')
      : '<div class="muted small" style="padding:6px 0 14px">Пока никто не ответил. Будьте первым.</div>';
    $$('[data-del]', $('#cm')).forEach((b) => b.addEventListener('click', async () => {
      if (!(await confirmDialog('Удалить комментарий?'))) return;
      try { await api(`/reviews/comments/${b.dataset.del}`, { method: 'DELETE' }); comments = comments.filter((c) => c.id !== Number(b.dataset.del)); renderComments(); } catch (e) { toast(e.message); }
    }));
  };
  renderComments();
  const ta = $('#ctext');
  ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(120, ta.scrollHeight)}px`; });
  $('#csend').addEventListener('click', async () => {
    const text = ta.value.trim();
    if (!text) { ta.focus(); return; }
    $('#csend').disabled = true;
    try {
      comments = (await api(`/reviews/${id}/comments`, { method: 'POST', body: { text } })).comments;
      ta.value = ''; ta.style.height = ''; haptic('success'); renderComments();
      window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
    } catch (e) { toast(e.message); }
    $('#csend').disabled = false;
  });
}

// ---------- write / edit ----------
async function viewReviewForm(id, params) {
  state.tab = 'reviews';
  await loadCatalog();
  const editing = id ? (await api(`/reviews/${id}`)).review : null;
  let productId = editing?.product?.id || Number(params?.get('product')) || 0;
  let rating = editing?.rating || 0;
  const photos = [...(editing?.photos || [])];
  let bought = [];
  try { bought = await api('/reviews/mine/bought'); } catch {}
  const prods = state.catalog.products;
  const byId = (pid) => prods.find((x) => x.id === pid) || (editing?.product?.id === pid ? { ...editing.product, images: [editing.product.image] } : null);
  app.innerHTML = `${topbar(editing ? 'Изменить отзыв' : 'Новый отзыв', productId && !editing ? `#/p/${productId}` : '#/reviews')}
    <h1>${editing ? 'Изменить отзыв' : 'Ваш отзыв'}</h1>
    ${editing && !editing.mine ? `<div class="note warn">${icon('shield', 18)}<span>Вы меняете отзыв покупателя ${esc(editing.author.name)}. Под ним будет пометка «изм. магазином».</span></div>` : ''}
    <div class="field"><label>Товар</label><div id="prod"></div></div>
    <div class="field"><label>Оценка</label>
      <div class="rv-pick" id="rate">${[1, 2, 3, 4, 5].map((i) => `<button type="button" data-r="${i}" aria-label="${i}">${icon('star', 38, 'fill="currentColor" stroke-width="1"')}</button>`).join('')}</div>
      <div class="hint" id="rateW"></div></div>
    <div class="field"><label>Отзыв</label>
      <textarea class="textarea" id="text" rows="5" maxlength="3000" placeholder="Как сидит, качество, размер, доставка — всё, что поможет другим с выбором">${esc(editing?.text || '')}</textarea></div>
    <div class="field"><label>Фото <span class="muted small">до 4</span></label><div class="rv-up" id="photos"></div>
      <input type="file" id="pfile" accept="image/*" multiple hidden></div>
    <div class="sticky-cta"><div><button class="btn" id="send">${editing ? 'Сохранить' : 'Опубликовать'}</button></div></div>`;

  const renderProd = () => {
    const p = byId(productId);
    if (p && (editing || params?.get('product'))) {
      $('#prod').innerHTML = `<div class="rv-prod sel">${img(p.images?.[0], p.title)}<span><b>${esc(p.title)}</b><small>${money(p.price)}</small></span></div>`;
      return;
    }
    const mine = bought.filter((b) => byId(b.id));
    $('#prod').innerHTML = `${p ? `<div class="rv-prod sel">${img(p.images?.[0], p.title)}<span><b>${esc(p.title)}</b><small>${money(p.price)}</small></span><button type="button" class="rv-x" id="unpick">${icon('x', 16)}</button></div>`
      : `${mine.length ? `<div class="muted small" style="margin-bottom:6px">Ваши покупки</div><div class="rv-picks">${mine.map((b) => { const x = byId(b.id); return `<button type="button" class="rv-pk" data-p="${x.id}" ${b.reviewed ? 'disabled' : ''}>${img(x.images?.[0], x.title)}<span>${esc(x.title)}</span>${b.reviewed ? '<em>уже есть отзыв</em>' : ''}</button>`; }).join('')}</div>` : ''}
        <input class="input" id="q" placeholder="Найти товар по названию" autocomplete="off"><div id="found"></div>`}`;
    $('#unpick')?.addEventListener('click', () => { productId = 0; renderProd(); });
    $$('[data-p]', $('#prod')).forEach((b) => b.addEventListener('click', () => { productId = Number(b.dataset.p); haptic('light'); renderProd(); }));
    $('#q')?.addEventListener('input', (e) => {
      const q = e.target.value.trim().toLowerCase();
      const list = q.length < 2 ? [] : prods.filter((x) => `${x.title} ${x.brand}`.toLowerCase().includes(q)).slice(0, 8);
      $('#found').innerHTML = list.map((x) => `<button type="button" class="rv-prod" data-p="${x.id}">${img(x.images[0], x.title)}<span><b>${esc(x.title)}</b><small>${money(x.price)}</small></span></button>`).join('')
        || (q.length >= 2 ? '<div class="muted small" style="padding:8px 2px">Ничего не нашлось</div>' : '');
      $$('[data-p]', $('#found')).forEach((b) => b.addEventListener('click', () => { productId = Number(b.dataset.p); haptic('light'); renderProd(); }));
    });
  };
  const renderRate = () => {
    $$('#rate [data-r]').forEach((b) => b.classList.toggle('on', Number(b.dataset.r) <= rating));
    $('#rateW').textContent = rating ? RATE_WORD[rating] : 'Нажмите на звезду';
  };
  const renderPhotos = () => {
    $('#photos').innerHTML = photos.map((u, i) => `<div class="rv-uph">${img(u)}<button type="button" data-x="${i}" aria-label="Убрать">${icon('x', 12, 'stroke-width="2.6"')}</button></div>`).join('')
      + (photos.length < 4 ? `<button type="button" class="rv-add" id="addPh">${icon('camera', 24)}<span>Добавить</span></button>` : '');
    $$('[data-x]', $('#photos')).forEach((b) => b.addEventListener('click', () => { photos.splice(Number(b.dataset.x), 1); renderPhotos(); }));
    $('#addPh')?.addEventListener('click', () => $('#pfile').click());
  };
  renderProd(); renderRate(); renderPhotos();
  $('#rate').addEventListener('click', (e) => { const b = e.target.closest('[data-r]'); if (!b) return; rating = Number(b.dataset.r); haptic('light'); renderRate(); });
  $('#pfile').addEventListener('change', async (e) => {
    const files = [...e.target.files].slice(0, 4 - photos.length); e.target.value = '';
    if (!files.length) return;
    try {
      toast('Загружаем фото…');
      const form = new FormData();
      for (const f of files) form.append('files', await compressImage(f));
      const { urls } = await api('/reviews/upload', { method: 'POST', form });
      photos.push(...urls); renderPhotos();
    } catch (err) { toast(err.message); }
  });
  $('#send').addEventListener('click', async () => {
    if (!productId) { toast('Выберите товар'); haptic('error'); return; }
    if (!rating) { toast('Поставьте оценку'); haptic('error'); return; }
    const body = { product_id: productId, rating, text: $('#text').value, photos };
    $('#send').disabled = true;
    try {
      const r = editing ? await api(`/reviews/${editing.id}`, { method: 'PUT', body }) : await api('/reviews', { method: 'POST', body });
      haptic('success'); toast(editing ? 'Отзыв сохранён' : 'Спасибо за отзыв!');
      loadCatalog(true);
      location.replace(`#/reviews/${r.id}`);
    } catch (err) { toast(err.message); $('#send').disabled = false; }
  });
}

// ---------- block on the product page ----------
export async function productReviews(el, p) {
  if (!el) return;
  let r;
  try { r = await api(`/reviews?product=${p.id}`); } catch { return; }
  if (!el.isConnected) return;
  const items = r.items.slice(0, 3);
  el.innerHTML = `<div class="divider"></div>
    <div class="rv-pp-h"><h2>Отзывы</h2>${r.stats.count ? `<a href="#/reviews?product=${p.id}">Все ${r.stats.count} ${icon('chevron', 15)}</a>` : ''}</div>
    ${r.stats.count ? summary(r.stats, { compact: true }) + items.map((x) => card(x, { product: false })).join('')
      : '<div class="muted small" style="margin:-2px 0 10px">Отзывов пока нет. Купили эту вещь? Расскажите, как она вам.</div>'}
    <a class="btn light" href="#/reviews/new?product=${p.id}" style="margin:4px 0 8px">${icon('edit', 18)} Написать отзыв</a>`;
  bindCards(el, (id) => items.find((x) => x.id === id), () => productReviews(el, p));
}

export const reviewRoutes = [
  [/^\/reviews$/, (params) => viewReviews(params)],
  [/^\/reviews\/new$/, (params) => viewReviewForm(0, params)],
  [/^\/reviews\/(\d+)$/, (id) => viewReview(Number(id))],
  [/^\/reviews\/(\d+)\/edit$/, (id, params) => viewReviewForm(Number(id), params)],
];
