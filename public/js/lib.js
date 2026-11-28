// Shared helpers: Telegram / VK bridge, API client, local state, icons
export const tg = window.Telegram?.WebApp;
export const inTelegram = !!(tg && tg.initData);

// ---------- VK Mini App ----------
// VK opens the app as <url>?vk_user_id=…&sign=…; the same shop and server, signed by VK instead of Telegram
const vkQuery = new URLSearchParams(location.search);
export const inVK = !inTelegram && vkQuery.has('vk_app_id') && vkQuery.has('sign');
const vkLaunch = inVK ? location.search.slice(1) : '';
export const vkb = inVK ? window.vkBridge : null;
export const platform = inVK ? 'vk' : 'tg';
export const vkSend = (method, params = {}) => (vkb ? vkb.send(method, params) : Promise.reject(new Error('no vk')));
// Deep links: vk.com/app<ID>#r_<code> (invite) or #p_<id> (product); our router uses #/…, so read and translate these once
export const vkStart = (() => {
  if (!inVK) return '';
  const h = location.hash.replace(/^#/, '');
  if (/^[rp]_[0-9A-Za-z_-]{1,40}$/.test(h)) { history.replaceState(null, '', location.pathname + location.search); return h; }
  return '';
})();
let vkUser = '';
export async function vkInit() {
  if (!vkb) return;
  vkb.send('VKWebAppInit').catch(() => {});
  const soon = (p, ms = 2500) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
  vkb.send('VKWebAppSetViewSettings', { status_bar_style: 'light', action_bar_color: '#0A090C', navigation_bar_color: '#0D0C10' }).catch(() => {});
  try {
    const u = await soon(vkb.send('VKWebAppGetUserInfo'));
    vkUser = encodeURIComponent(JSON.stringify({ first_name: u.first_name, last_name: u.last_name, photo: u.photo_200 || u.photo_100 || '' }));
  } catch {}
}
// Ask once for permission to send order updates from the community
export const vk = { groupId: null, appId: null };
export async function vkAllowMessages(force = false) {
  if (!vkb || !vk.groupId) return false;
  try { if (!force && localStorage.getItem('r103_vk_msg') === '1') return true; } catch {}
  try {
    const r = await vkb.send('VKWebAppAllowMessagesFromGroup', { group_id: Number(vk.groupId) });
    if (r?.result) { try { localStorage.setItem('r103_vk_msg', '1'); } catch {} }
    return !!r?.result;
  } catch { return false; }
}
export async function copyText(text) {
  if (vkb) { try { await vkb.send('VKWebAppCopyText', { text }); return true; } catch {} }
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}
// Open an external link the way the current platform likes it
export function openLink(url) {
  if (inTelegram && /^https:\/\/t\.me\//.test(url) && tg.openTelegramLink) tg.openTelegramLink(url);
  else if (inTelegram && tg.openLink) tg.openLink(url);
  else window.open(url, '_blank');
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmt = (n) => Number(n || 0).toLocaleString('ru-RU').replace(/ /g, ' ');
export const money = (n) => `${fmt(n)} ฿`;
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// ---------- API ----------
function devUser() {
  const q = new URLSearchParams(location.search).get('dev');
  if (q) localStorage.setItem('r103_dev_user', q);
  return localStorage.getItem('r103_dev_user') || '';
}
export async function api(path, { method = 'GET', body, form } = {}) {
  const headers = {};
  if (inTelegram) headers.authorization = `tma ${tg.initData}`;
  else if (inVK) {
    headers.authorization = `vk ${vkLaunch}`;
    if (vkUser) headers['x-vk-user'] = vkUser;
    if (vkStart) headers['x-start'] = vkStart;
  } else if (devUser()) {
    headers['x-dev-user'] = devUser();
    const ds = new URLSearchParams(location.search).get('start');
    if (ds) headers['x-dev-start'] = ds;
  }
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(`/api${path}`, { method, headers, body: form || (body !== undefined ? JSON.stringify(body) : undefined) });
  let data = null;
  try { data = await r.json(); } catch {}
  if (!r.ok) throw new Error(data?.error || `Ошибка ${r.status}`);
  return data;
}

// ---------- local state (cart, favorites, checkout details) ----------
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const listeners = new Set();
export const onState = (fn) => listeners.add(fn);
const likeListeners = new Set();
export const onLikes = (fn) => likeListeners.add(fn);
// fire-and-forget customer action for the staff feed
export const track = (type, product_id, extra = {}) => api('/activity', { method: 'POST', body: { type, product_id, ...extra } }).catch(() => {});
const emit = () => listeners.forEach((fn) => fn());

export const store = {
  cart: load('r103_cart', []),          // [{product_id, qty, size}]
  favs: load('r103_favs', []),          // [product_id]
  details: load('r103_details', {}),    // {name, phone, address, currency}
  cartCount() { return this.cart.reduce((s, i) => s + i.qty, 0); },
  addToCart(product_id, size = '', qty = 1, look = false) {
    const ex = this.cart.find((i) => i.product_id === product_id && i.size === size);
    if (ex) { ex.qty = Math.min(20, ex.qty + qty); if (look) ex.look = true; } else this.cart.push({ product_id, size, qty, ...(look ? { look: true } : {}) });
    save('r103_cart', this.cart); emit();
  },
  setQty(idx, qty) {
    if (qty <= 0) this.cart.splice(idx, 1); else this.cart[idx].qty = Math.min(20, qty);
    save('r103_cart', this.cart); emit();
  },
  clearCart() { this.cart = []; save('r103_cart', this.cart); emit(); },
  pruneCart(validIds) {
    const before = this.cart.length;
    this.cart = this.cart.filter((i) => validIds.has(i.product_id));
    if (before !== this.cart.length) { save('r103_cart', this.cart); emit(); }
  },
  isFav(id) { return this.favs.includes(id); },
  toggleFav(id) {
    const on = !this.isFav(id);
    this.favs = on ? [id, ...this.favs] : this.favs.filter((x) => x !== id);
    save('r103_favs', this.favs); emit();
    haptic('light');
    // likes are counted on the server; the reply has the fresh total for this product
    api(`/favs/${id}`, { method: 'PUT', body: { on } }).then((r) => likeListeners.forEach((fn) => fn(id, r.likes))).catch(() => {});
    return on;
  },
  setFavs(ids) { this.favs = ids; save('r103_favs', ids); emit(); },
  saveDetails(d) { this.details = { ...this.details, ...d }; save('r103_details', this.details); },
};

// ---------- UI helpers ----------
let toastTimer;
export function toast(msg) {
  const el = $('#toast');
  el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2400);
}
export function haptic(kind = 'light') {
  if (vkb) {
    const m = kind === 'success' || kind === 'error' ? ['VKWebAppTapticNotificationOccurred', { type: kind }] : ['VKWebAppTapticImpactOccurred', { style: kind }];
    vkb.send(...m).catch(() => {});
    return;
  }
  try {
    if (kind === 'success' || kind === 'error') tg?.HapticFeedback?.notificationOccurred(kind);
    else tg?.HapticFeedback?.impactOccurred(kind);
  } catch {}
}
export function confirmDialog(text) {
  return new Promise((res) => {
    if (inTelegram && tg.showConfirm) tg.showConfirm(text, (ok) => res(ok));
    else res(window.confirm(text));
  });
}
// VK: the chat with the community; the order text is copied so the buyer just pastes it
export async function openOperator(username, text) {
  if (inVK && vk.groupId) {
    if (text && await copyText(text)) toast('Текст скопирован: вставьте его в чат');
    window.open(`https://vk.me/club${vk.groupId}`, '_blank');
    return;
  }
  const url = `https://t.me/${encodeURIComponent(username)}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
  if (inTelegram && tg.openTelegramLink) tg.openTelegramLink(url);
  else window.open(url, '_blank');
}
export function img(src, alt = '') {
  return src
    ? `<img src="${esc(src)}" alt="${esc(alt)}" loading="lazy">`
    : '<div class="noimg">103</div>';
}

// ---------- order statuses ----------
export const STATUS = {
  new: { badge: 'Ожидает подтверждения', short: 'Новая' },
  calculating: { badge: 'Подтверждена', short: 'Подтверждена' },
  payment: { badge: 'Байк едет к тебе', short: 'Доставка' },
  shipped: { badge: 'В аренде', short: 'В аренде' },
  delivered: { badge: 'Завершена', short: 'Возвращён' },
  cancelled: { badge: 'Отменена', short: 'Отменена' },
};
export const STEPS = [
  { key: 'new', t: 'Бронь принята', d: '' },
  { key: 'calculating', t: 'Подтверждена', d: 'Байк закреплён за тобой' },
  { key: 'payment', t: 'Доставка или выдача', d: 'Везём байк к тебе' },
  { key: 'shipped', t: 'В аренде', d: 'Катайся аккуратно' },
  { key: 'delivered', t: 'Байк возвращён', d: 'Депозит вернули' },
];
export const dt = (iso) => {
  if (!iso) return '';
  const d = new Date(iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`);
  return d.toLocaleString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(' г.', '');
};

// Compose the message the customer sends to the operator
export function orderMessage(o, settings) {
  const i = o.items[0] || {};
  const d = (s) => (s ? new Date(`${s}T00:00:00Z`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '');
  return [
    `Привет! Моя бронь №${o.id} в ${settings.shop_name || '103 RENT'}:`,
    '',
    `${i.brand || ''} ${i.title || ''} · ${i.size || ''}`.trim(),
    `${d(o.date_from)} → ${d(o.date_to)} (${o.days} дн.)${o.delivery_time ? `, к ${o.delivery_time}` : ''}`,
    '',
    ...(o.discount_amount ? [`Скидка ${o.discount_pct}%: −${money(o.discount_amount)}`] : []),
    ...(o.look_discount ? [`Полный лук: −${money(o.look_discount)}`] : []),
    ...(o.points_used ? [`Баллами: −${money(o.points_used)}`] : []),
    `Итого: ${money(o.total)} + депозит ${money(o.deposit || 0)}`,
    `Оплата: ${o.currency}`,
    '',
    `Имя: ${o.name}`,
    `Телефон: ${o.phone}`,
    o.delivery === 'pickup' ? 'Получение: самовывоз' : `Доставка: ${o.address}`,
    o.lat ? `Точка: https://maps.google.com/?q=${o.lat},${o.lng}` : '',
    o.comment ? `Комментарий: ${o.comment}` : '',
  ].filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n').trim();
}

// Shrink photos in the browser before upload (keeps uploads fast on mobile)
export async function compressImage(file, max = 1600, quality = 0.86) {
  if (!file.type.startsWith('image/')) return file;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', quality));
    return blob ? new File([blob], 'photo.jpg', { type: 'image/jpeg' }) : file;
  } catch {
    return file;
  }
}

// ---------- icons (stroke, 24px) ----------
const P = {
  map: '<path d="M9 4 3.5 6v14L9 18l6 2 5.5-2V4L15 6z"/><path d="M9 4v14M15 6v14"/>',
  bike: '<circle cx="6" cy="16.5" r="3"/><circle cx="18" cy="16.5" r="3"/><path d="M6 16.5h7.5l3-7.5H19M10 9h4.5"/>',
  cal: '<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M8 3v4M16 3v4M4 10h16"/>',
  hanger: '<path d="M12 7.5a2 2 0 1 1 2-2c0 1.2-2 1.6-2 3.2v.8M12 9.5 3.5 16a1.3 1.3 0 0 0 .8 2.3h15.4a1.3 1.3 0 0 0 .8-2.3z"/>',
  cap: '<path d="M4 15a8 8 0 0 1 16 0z"/><path d="M12 7v-1.5M20 15h2.5"/>',
  shirt: '<path d="M8.5 4 4 6.5 5.5 11 8 10v10h8V10l2.5 1L20 6.5 15.5 4a3.5 3.5 0 0 1-7 0z"/>',
  pants: '<path d="M7 3.5h10l1.5 17h-4L12 10l-2.5 10.5h-4z"/>',
  shoe: '<path d="M3 16.5V9.5c2 0 3.5-1 4.5-2.5l3 2.5c2 1.6 5 2 7.5 2.6A3 3 0 0 1 21 15v1.5z"/><path d="M3 16.5h18v2H3z"/>',
  dice: '<rect x="4" y="4" width="16" height="16" rx="3.5"/><circle cx="9" cy="9" r="1.1" fill="currentColor"/><circle cx="15" cy="15" r="1.1" fill="currentColor"/><circle cx="15" cy="9" r="1.1" fill="currentColor"/><circle cx="9" cy="15" r="1.1" fill="currentColor"/>',
  share: '<path d="M12 15V4M7.5 8.5 12 4l4.5 4.5"/><path d="M5 12.5V19a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19v-6.5"/>',
  save: '<path d="M6 3.5h12v17l-6-4-6 4z"/>',
  spark: '<path d="M12 3.5 13.8 10 20.5 12l-6.7 2L12 20.5 10.2 14 3.5 12l6.7-2z"/>',
  pulse: '<path d="M3 12h4l2.5-6 5 12 2.5-6h4"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
  user: '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>',
  gift: '<rect x="4" y="9" width="16" height="11" rx="1.5"/><path d="M3 9h18M12 9v11M12 9c-2-4-6-4-6-1.5S10 9 12 9zm0 0c2-4 6-4 6-1.5S14 9 12 9z"/>',
  grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>',
  heart: '<path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.3a4.3 4.3 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20z"/>',
  bag: '<path d="M5.5 8.5h13l-1 11.5h-11z"/><path d="M9 8.5V7a3 3 0 0 1 6 0v1.5"/>',
  receipt: '<path d="M6 3.5h12v17l-2-1.3-2 1.3-2-1.3-2 1.3-2-1.3-2 1.3z"/><path d="M9 8h6M9 11.5h6M9 15h4"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>',
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  truck: '<path d="M3 6.5h11v9H3zM14 9.5h3.5l3 3v3H14"/><circle cx="7" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/>',
  send: '<path d="M21 3 10 14M21 3l-7 18-4-7-7-4z"/>',
  chat: '<path d="M12 4c4.7 0 8.5 3.2 8.5 7.2s-3.8 7.2-8.5 7.2c-1 0-2-.1-2.9-.4L5 20l1.1-3.4A6.9 6.9 0 0 1 3.5 11.2C3.5 7.2 7.3 4 12 4z"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14a6.5 6.5 0 0 1 3 6"/>',
  box: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9"/>',
  tag: '<path d="M3.5 12.5V4.5h8l9 9-8 8z"/><circle cx="8" cy="9" r="1.3"/>',
  shield: '<path d="M12 3.5 19 6v6c0 4.5-3 7.5-7 8.5-4-1-7-4-7-8.5V6z"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  left: '<path d="m15 6-6 6 6 6"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  camera: '<path d="M4 8h3l2-2.5h6L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  ruler: '<path d="M3 15 15 3l6 6L9 21z"/><path d="m7 11 2 2M10 8l2 2M13 5l2 2"/>',
  palette: '<circle cx="12" cy="12" r="8.5"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/>',
  pin: '<path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  card: '<rect x="3" y="5.5" width="18" height="13" rx="2"/><path d="M3 10h18"/>',
  star: '<path d="m12 3.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z"/>',
  thumb: '<path d="M7.5 10.5v9h-3v-9zM7.5 10.5 11 3.8c1.6 0 2.6 1.3 2.2 2.9l-.8 3h6a1.9 1.9 0 0 1 1.9 2.2l-1.2 6.2a2 2 0 0 1-2 1.6H7.5"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2.2"/><path d="M15.5 8.5V6.7a2.2 2.2 0 0 0-2.2-2.2H6.7a2.2 2.2 0 0 0-2.2 2.2v6.6a2.2 2.2 0 0 0 2.2 2.2h1.8"/>',
  zoom: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2M11 8.3v5.4M8.3 11h5.4"/>',
  dots: '<circle cx="5.5" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="18.5" cy="12" r="1.3" fill="currentColor"/>',
};
export function icon(name, size = 22, extra = '') {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" ${extra}>${P[name] || ''}</svg>`;
}
