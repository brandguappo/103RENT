// 103 RENT screens: booking a bike (dates, style, delivery point) and the game-style map of Phuket
import { api, esc, money, fmt, icon, img, toast, haptic, store, tg, inVK, vkAllowMessages, openLink, $, $$ } from './lib.js';
import { state, topbar, go, loadCatalog } from './app.js';
import { createMap, blipEl, nearest, routeLink, PHUKET } from './map.js';

const app = $('#app');

// ---------- bike drawing (used until real photos are uploaded) ----------
const WRAPS = [['#8B5FCF', '#d9c8f5'], ['#2a2833', '#8B5FCF'], ['#c7c3cf', '#5b3d91'], ['#6a3fb0', '#f1eef6'], ['#3b2a5c', '#bba1e6'], ['#e9e6ec', '#8B5FCF']];
export function bikeArt(p, pkg = 'custom') {
  const [c, d] = pkg === 'stock' ? ['#cfcbd6', '#9b96a5'] : WRAPS[(p.id || 0) % WRAPS.length];
  const uid = `b${p.id}${pkg}${Math.random().toString(36).slice(2, 6)}`;
  const stripe = pkg === 'stock' ? '' : `<path d="M40 122 L250 104 L250 112 L40 130Z" fill="${d}" clip-path="url(#${uid})"/>`;
  const wheel = (x, r) => `<circle cx="${x}" cy="150" r="${r}" fill="#121116"/><circle cx="${x}" cy="150" r="${r - 12}" fill="${pkg === 'custom' ? d : '#8e8a96'}"/><circle cx="${x}" cy="150" r="${r - 17}" fill="#2c2833"/><circle cx="${x}" cy="150" r="4" fill="#e9e6ec"/>`;
  const body = 'M38 126 C36 102 66 92 108 92 L170 96 C186 98 194 110 206 112 L222 112 L236 62 L252 56 L260 66 L244 120 C252 126 254 134 250 142 L204 142 C192 118 166 118 148 132 L122 142 L52 142 C42 140 38 134 38 126Z';
  return `<svg class="bike-art" viewBox="0 0 320 200" role="img" aria-label="${esc(p.brand)} ${esc(p.title)}">
    <defs><clipPath id="${uid}"><path d="${body}"/></clipPath></defs>
    <ellipse cx="165" cy="190" rx="130" ry="6" fill="#000" opacity=".45"/>
    ${pkg === 'custom' ? '<ellipse cx="165" cy="188" rx="120" ry="9" fill="#8B5FCF" opacity=".35"/>' : ''}
    ${wheel(82, 36)}${wheel(250, 34)}
    <path d="M250 150 L238 106" stroke="#2c2833" stroke-width="7" stroke-linecap="round"/>
    <rect x="44" y="132" width="44" height="9" rx="4" fill="#5d5966"/>
    <path d="${body}" fill="${c}"/>${stripe}
    <path d="M48 104 C70 92 120 92 168 98" stroke="#fff" stroke-opacity=".4" stroke-width="3" fill="none" stroke-linecap="round"/>
    <path d="M204 142 C192 118 166 118 148 132 L122 142Z" fill="#000" opacity=".2"/>
    <path d="M68 94 C76 76 140 74 162 86 L164 96 L70 98Z" fill="#16141b"/>
    <path d="M236 62 L222 34 L232 32 L252 56Z" fill="#cfc3ee" opacity=".5"/>
    <path d="M226 44 L262 38" stroke="#1d1b22" stroke-width="6" stroke-linecap="round"/>
    <ellipse cx="256" cy="74" rx="6" ry="10" fill="#f4efff"/>
    <rect x="34" y="104" width="10" height="7" rx="3" fill="#ff5c7a"/></svg>`;
}
export const bikeImg = (p, pkg) => (p.images?.[0] ? img(p.images[0], p.title) : `<div class="art">${bikeArt(p, pkg)}</div>`);

// ---------- prices ----------
const DAY = 86400000;
const isoOf = (d) => d.toISOString().slice(0, 10);
const dateOf = (s) => new Date(`${s}T00:00:00Z`);
const short = (s) => dateOf(s).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' });
export const plural = (n, a, b, c) => (n % 10 === 1 && n % 100 !== 11 ? a : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? b : c);
export function quote(p, days, pkgId, delivery, rent) {
  const pkg = rent.packages.find((x) => x.id === pkgId) || rent.packages[0];
  const perDay = days >= 30 && p.price_month ? p.price_month / 30 : days >= 7 && p.price_week ? p.price_week / 7 : p.price;
  const sum = Math.round(perDay * pkg.k * days);
  const fee = delivery === 'delivery' && days < rent.free_delivery_days ? rent.delivery_price : 0;
  return { pkg, per_day: Math.round(perDay * pkg.k), rent: sum, fee, total: sum + fee };
}
export function priceTiers(p, k = 1, days = 0) {
  const t = [['день', p.price, 1], ['неделя', p.price_week, 7], ['месяц', p.price_month, 30]].filter((x) => x[1]);
  const on = days >= 30 && p.price_month ? 2 : days >= 7 && p.price_week ? 1 : 0;
  return `<div class="tiers">${t.map(([l, v, n], i) => `<div class="${i === on && days ? 'on' : ''}"><span>${l}</span><b>${money(Math.round(v * k))}</b>
    ${n > 1 ? `<small>${money(Math.round(v * k / n))} в день</small>` : '<small>от 1 дня</small>'}</div>`).join('')}</div>`;
}

// ---------- booking ----------
async function viewBook(id) {
  state.tab = 'catalog';
  const { products, settings } = await loadCatalog();
  const p = products.find((x) => x.id === Number(id));
  if (!p) { go('#/'); return; }
  const rent = settings.rent;
  const busy = await api(`/busy/${p.id}`).catch(() => ({ today: isoOf(new Date()), ranges: [] }));
  const today = dateOf(busy.today);
  // a day is busy when someone holds the bike that night: from ≤ day < to
  const busyDay = (s) => busy.ranges.some((r) => r.from <= s && s < r.to);
  const d = store.details;
  const tgUser = tg?.initDataUnsafe?.user;
  const b = {
    pkg: 'custom', from: null, to: null, time: '12:00', delivery: d.delivery === 'delivery' ? 'delivery' : 'pickup',
    lat: null, lng: null, extras: new Set(['helmet2']), payment: rent.payments.includes(d.payment) ? d.payment : rent.payments[0],
  };
  const name0 = d.name || [tgUser?.first_name, tgUser?.last_name].filter(Boolean).join(' ');
  // first free day becomes the default start
  for (let i = 0; i < 60; i++) { const s = isoOf(new Date(today.getTime() + i * DAY)); if (!busyDay(s)) { b.from = s; break; } }

  app.innerHTML = `${topbar(`${p.brand} ${p.title}`, `#/p/${p.id}`)}
    <div class="bk-hero" id="hero">${bikeImg(p, b.pkg)}</div>
    <h1 style="margin:6px 0 2px">Когда катаемся?</h1>
    <div class="muted small">Нажми день получения, потом день возврата. Серые дни заняты.</div>
    <div class="cal" id="cal"></div>
    <div class="cal-sum" id="calSum"></div>
    <h2>Стиль</h2>
    <div class="pk" id="pk">${rent.packages.map((x) => `<button type="button" data-pk="${x.id}"><b>${esc(x.name)}</b><span>${esc(x.text)}</span>
      <small>${x.k === 1 ? 'базовая цена' : `+${Math.round((x.k - 1) * 100)}%`}</small></button>`).join('')}</div>
    <div id="tiers"></div>
    <h2>Получение</h2>
    <div class="seg" id="dlv"><button type="button" data-d="pickup">Самовывоз</button><button type="button" data-d="delivery">Доставка</button></div>
    <div id="dlvBox"></div>
    <div class="field" style="margin-top:12px"><label>Время</label>
      <div class="chips-row" id="time">${['09:00', '11:00', '13:00', '15:00', '17:00', '19:00'].map((t) => `<button type="button" data-t="${t}">${t}</button>`).join('')}</div></div>
    <h2>Допы</h2>
    <div class="chips-row" id="ex">${rent.extras.map((e) => `<button type="button" data-x="${e.id}">${esc(e.name)} · ${e.price ? money(e.price) : 'бесплатно'}</button>`).join('')}</div>
    <h2>Почти готово</h2>
    <form id="f" novalidate>
      <div class="field"><label>Имя</label><input class="input" name="name" value="${esc(name0)}" autocomplete="name"></div>
      <div class="field"><label>Телефон / WhatsApp</label><input class="input" name="phone" type="tel" placeholder="+66 … или +7 …" value="${esc(d.phone || '')}" autocomplete="tel"></div>
      <div class="field"><label>Комментарий <span class="muted small">(необязательно)</span></label><textarea class="textarea" name="comment" rows="2" placeholder="Номер виллы, пожелания"></textarea></div>
      <label class="check"><input type="checkbox" id="lic"><span>У меня есть международные права с категорией A</span></label>
      <div class="field" style="margin-top:12px"><label>Оплата аренды</label>
        <div class="chips-row" id="pay">${rent.payments.map((x) => `<button type="button" data-p="${esc(x)}">${esc(x)}</button>`).join('')}</div>
        <div class="hint">Паспорт в залог не берём. Депозит наличными или переводом при получении.</div></div>
    </form>
    <div class="box" id="sum"></div>
    <div class="sticky-cta"><div><button class="btn" id="send">Забронировать</button></div></div>`;

  const days = () => (b.from && b.to ? Math.round((dateOf(b.to) - dateOf(b.from)) / DAY) : 0);
  const renderCal = () => {
    const cells = [];
    const start = new Date(today.getTime() - ((today.getUTCDay() + 6) % 7) * DAY); // from Monday
    for (let i = 0; i < 63; i++) {
      const dd = new Date(start.getTime() + i * DAY), s = isoOf(dd);
      const past = dd < today, bz = busyDay(s);
      const inR = b.from && b.to && s > b.from && s < b.to;
      const edge = s === b.from || s === b.to;
      // the return day may be busy from that day on: the bike comes back in the morning
      const canEnd = b.from && !b.to && s > b.from;
      const dis = past || (bz && !canEnd) || (canEnd && busy.ranges.some((r) => r.from < s && r.to > b.from));
      const m = dd.getUTCDate() === 1 || i === 0 ? dd.toLocaleDateString('ru-RU', { month: 'short', timeZone: 'UTC' }).replace('.', '') : '';
      cells.push(`<button type="button" class="d ${inR ? 'in' : ''} ${edge ? 'edge' : ''} ${bz && !past ? 'bz' : ''} ${m ? 'm1' : ''}" data-s="${s}" ${dis ? 'disabled' : ''}>
        ${dd.getUTCDate()}${m ? `<small>${m}</small>` : ''}</button>`);
    }
    $('#cal').innerHTML = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'].map((x) => `<div class="cal-h">${x}</div>`).join('') + cells.join('');
    const n = days();
    $('#calSum').innerHTML = b.from
      ? `<span>Получение <b>${short(b.from)}</b></span><span>Возврат <b>${b.to ? short(b.to) : '—'}</b></span>${n ? `<span><b>${n}</b> ${plural(n, 'день', 'дня', 'дней')}</span>` : ''}`
      : '<span>Выбери день получения</span>';
  };
  let radar = null;
  const renderDelivery = () => {
    $$('#dlv [data-d]').forEach((x) => x.classList.toggle('active', x.dataset.d === b.delivery));
    const box = $('#dlvBox');
    if (b.delivery === 'pickup') {
      box.innerHTML = `<div class="note">${icon('pin', 18)}<span>${esc(rent.base.name)}: ${esc(rent.base.text)}. Точную точку пришлёт менеджер.</span></div>`;
      radar = null;
      return;
    }
    box.innerHTML = `<div class="hint" style="margin:8px 0">Отметь точку доставки на радаре или впиши отель. ${esc(fmt(rent.delivery_price))} ฿, бесплатно от ${rent.free_delivery_days} дней.</div>
      <div class="radar" id="radar"><div class="radar-map" id="radarMap"></div><div class="radar-ring"></div><div class="radar-n">N</div>
        <div class="radar-msg" id="radarMsg">Загружаем карту…</div></div>
      <div class="field" style="margin-top:10px"><label>Отель или адрес доставки</label><input class="input" id="addr" placeholder="Например, Novotel Kamala, лобби" value="${esc(d.address || '')}"></div>`;
    createMap($('#radarMap'), { zoom: 10.2 }).then(({ map, ml }) => {
      radar = map;
      $('#radarMsg').textContent = 'Нажми на карту, чтобы поставить точку';
      let mk = null;
      const base = new ml.Marker({ element: blipEl('base') }).setLngLat([rent.base.lng, rent.base.lat]).addTo(map);
      base.getElement().tabIndex = -1;
      const put = (lng, lat) => {
        b.lng = lng; b.lat = lat;
        if (!mk) mk = new ml.Marker({ element: blipEl('drop', 'Сюда'), draggable: true }).addTo(map)
          .on('dragend', () => { const q = mk.getLngLat(); b.lng = q.lng; b.lat = q.lat; });
        mk.setLngLat([lng, lat]);
        $('#radarMsg').hidden = true;
        haptic('light');
      };
      map.on('click', (e) => put(e.lngLat.lng, e.lngLat.lat));
      if (b.lat) put(b.lng, b.lat);
    }).catch((e) => { $('#radarMsg').textContent = e.message; });
  };
  const renderSum = () => {
    const n = days();
    $('#tiers').innerHTML = priceTiers(p, rent.packages.find((x) => x.id === b.pkg).k, n);
    $$('#pk [data-pk]').forEach((x) => x.classList.toggle('active', x.dataset.pk === b.pkg));
    $$('#time [data-t]').forEach((x) => x.classList.toggle('active', x.dataset.t === b.time));
    $$('#ex [data-x]').forEach((x) => x.classList.toggle('active', b.extras.has(x.dataset.x)));
    $$('#pay [data-p]').forEach((x) => x.classList.toggle('active', x.dataset.p === b.payment));
    if (!n) { $('#sum').innerHTML = '<div class="muted small">Выбери даты, и здесь появится итог</div>'; $('#send').disabled = true; return; }
    if (n < (p.min_days || 1)) { $('#sum').innerHTML = `<div class="muted small">${esc(p.title)} сдаётся минимум на ${p.min_days} ${plural(p.min_days, 'день', 'дня', 'дней')}. Выбери дату возврата позже.</div>`; $('#send').disabled = true; return; }
    const q = quote(p, n, b.pkg, b.delivery, rent);
    $('#sum').innerHTML = `
      <div class="kv"><span>Аренда ${esc(q.pkg.name)}, ${n} × ${money(q.per_day)}</span><span>${money(q.rent)}</span></div>
      <div class="kv"><span>${b.delivery === 'pickup' ? 'Самовывоз' : 'Доставка'}</span><span>${b.delivery === 'pickup' ? 'бесплатно' : q.fee ? money(q.fee) : 'бесплатно от 7 дней'}</span></div>
      <div class="divider"></div>
      <div class="kv big"><span>Итого</span><span>${money(q.total)}</span></div>
      <div class="kv"><span>+ депозит, вернём при сдаче</span><span>${money(p.deposit || 0)}</span></div>`;
    $('#send').disabled = false;
    $('#send').textContent = `Забронировать · ${money(q.total)}`;
  };
  const rerender = () => { renderCal(); renderSum(); };
  renderCal(); renderDelivery(); renderSum();

  $('#cal').addEventListener('click', (e) => {
    const c = e.target.closest('[data-s]'); if (!c || c.disabled) return;
    const s = c.dataset.s;
    if (b.from && !b.to && s > b.from) b.to = s;
    else { b.from = busyDay(s) ? b.from : s; b.to = null; }
    haptic('light'); rerender();
  });
  $('#pk').addEventListener('click', (e) => {
    const x = e.target.closest('[data-pk]'); if (!x) return;
    b.pkg = x.dataset.pk; haptic('light');
    if (!p.images?.[0]) $('#hero').innerHTML = bikeImg(p, b.pkg);
    renderSum();
  });
  $('#dlv').addEventListener('click', (e) => { const x = e.target.closest('[data-d]'); if (!x) return; b.delivery = x.dataset.d; renderDelivery(); renderSum(); });
  $('#time').addEventListener('click', (e) => { const x = e.target.closest('[data-t]'); if (!x) return; b.time = x.dataset.t; renderSum(); });
  $('#ex').addEventListener('click', (e) => { const x = e.target.closest('[data-x]'); if (!x) return; b.extras.has(x.dataset.x) ? b.extras.delete(x.dataset.x) : b.extras.add(x.dataset.x); renderSum(); });
  $('#pay').addEventListener('click', (e) => { const x = e.target.closest('[data-p]'); if (!x) return; b.payment = x.dataset.p; renderSum(); });

  $('#send').addEventListener('click', async () => {
    const f = $('#f');
    const v = Object.fromEntries(new FormData(f));
    const addr = $('#addr')?.value.trim() || '';
    const miss = [];
    if (v.name.trim().length < 2) { miss.push('имя'); f.elements.name.classList.add('err'); }
    if (v.phone.replace(/\D/g, '').length < 7) { miss.push('телефон'); f.elements.phone.classList.add('err'); }
    if (b.delivery === 'delivery' && !addr && !b.lat) miss.push('точку доставки');
    if (!$('#lic').checked) miss.push('отметку о правах');
    if (miss.length) { toast(`Заполни: ${miss.join(', ')}`); haptic('error'); return; }
    const btn = $('#send');
    btn.disabled = true; btn.textContent = 'Отправляем…';
    try {
      store.saveDetails({ name: v.name, phone: v.phone, address: addr, delivery: b.delivery, payment: b.payment });
      const order = await api('/bookings', { method: 'POST', body: {
        bike_id: p.id, date_from: b.from, date_to: b.to, package: b.pkg, time: b.time, delivery: b.delivery,
        lat: b.lat, lng: b.lng, address: addr, extras: [...b.extras], payment: b.payment,
        name: v.name, phone: v.phone, comment: v.comment, license: true,
      } });
      haptic('success');
      state.lastOrder = order;
      if (inVK) await vkAllowMessages();
      go(`#/orders/${order.id}?new=1`);
    } catch (e) {
      toast(e.message); haptic('error');
      btn.disabled = false; renderSum();
    }
  });
}

// ---------- map ----------
async function viewMap() {
  state.tab = 'map';
  const { settings, products } = await loadCatalog();
  const rent = settings.rent;
  app.innerHTML = `<div class="gmap">
    <div class="gmap-canvas" id="gm"></div>
    <div class="hud-zone"><small>Зона</small><b id="zone">PHUKET</b></div>
    <div class="hud-compass" aria-hidden="true">N</div>
    <div class="hud-msg" id="gmMsg">Загружаем карту…</div>
    <div class="hud-legend">
      <span><i class="lg base"></i>Выдача</span><span><i class="lg spot"></i>Места</span><span><i class="lg drop"></i>${state.me?.permissions?.includes('orders') ? 'Доставки' : 'Мои брони'}</span>
    </div>
    <div class="hud-card" id="card" hidden></div>
  </div>`;
  let gm;
  try { gm = await createMap($('#gm'), { zoom: 10.3 }); } catch (e) { $('#gmMsg').textContent = e.message; return; }
  const { map, ml } = gm;
  $('#gmMsg').hidden = true;
  const card = $('#card');
  const show = (html) => { card.innerHTML = `<button class="hud-x" data-close aria-label="Закрыть">${icon('x', 18)}</button>${html}`; card.hidden = false; haptic('light'); };
  card.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) card.hidden = true;
    const r = e.target.closest('[data-route]');
    if (r) openLink(routeLink(r.dataset.lat, r.dataset.lng));
  });
  const route = (lat, lng) => `<button class="btn sm light" data-route data-lat="${lat}" data-lng="${lng}">${icon('send', 16)} Маршрут</button>`;
  for (const s of rent.spots) {
    const el = blipEl(s.kind, s.kind === 'base' ? '' : s.name);
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      show(s.kind === 'base'
        ? `<div class="hc-t">${esc(s.name)}</div><div class="muted small">${esc(s.text)}</div>
           <div class="hc-row"><a class="btn sm" href="#/">Выбрать байк</a>${route(s.lat, s.lng)}</div>`
        : `<div class="hc-t">${esc(s.name)}</div><div class="muted small">${esc(s.text)}</div><div class="hc-row">${route(s.lat, s.lng)}</div>`);
    });
    new ml.Marker({ element: el }).setLngLat([s.lng, s.lat]).addTo(map);
  }
  // deliveries: staff see all active ones, customers see their own
  const staff = state.me?.permissions?.includes('orders');
  const list = staff ? await api('/admin/map').catch(() => [])
    : (await api('/orders').catch(() => [])).filter((o) => o.lat && ['new', 'calculating', 'payment', 'shipped'].includes(o.status));
  for (const o of list) {
    const el = blipEl('drop', `№${o.id}`);
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const t = o.items?.[0]?.title || '';
      show(`<div class="hc-t">Бронь №${o.id}</div><div class="muted small">${esc(t)} · ${short(o.date_from)} → ${short(o.date_to)}${staff ? ` · ${esc(o.name)}` : ''}</div>
        <div class="muted small">${esc(o.address || '')}</div>
        <div class="hc-row"><a class="btn sm" href="${staff ? `#/admin/orders/${o.id}` : `#/orders/${o.id}`}">Открыть</a>${route(o.lat, o.lng)}</div>`);
    });
    new ml.Marker({ element: el }).setLngLat([o.lng, o.lat]).addTo(map);
  }
  const zone = () => { const c = map.getCenter(); const n = nearest(rent.spots, c.lng, c.lat); const z = $('#zone'); if (z) z.textContent = map.getZoom() < 10.8 ? 'PHUKET' : (n?.name || 'PHUKET'); };
  map.on('moveend', zone);
  const far = () => $('#gm')?.classList.toggle('far', map.getZoom() < 11.6);
  map.on('zoom', far); far();
  map.on('click', () => { card.hidden = true; });
  if (!products.length) toast('Каталог пока пуст');
}

export const rentRoutes = [
  [/^\/book\/(\d+)$/, viewBook],
  [/^\/map$/, viewMap],
];
export { PHUKET };
