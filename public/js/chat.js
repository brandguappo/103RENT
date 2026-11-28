// «Чат»: the customer's conversation with the shop, and the staff inbox of all conversations.
import { api, esc, icon, toast, haptic, inVK, $, $$ } from './lib.js';
import { state, topbar } from './app.js';

const app = $('#app');
const POLL_MS = 4000;
let timer = null;
let gen = 0; // bumps on every page change, so a request still in flight does not restart polling
const stop = () => { clearTimeout(timer); timer = null; gen++; };
window.addEventListener('hashchange', stop);

const isStaff = () => !!state.me?.permissions?.includes('orders');

// ---------- unread badge on the tab ----------
export async function refreshChatBadge() {
  if (!state.me) return;
  try {
    const r = await api('/chat/unread');
    if (r.n !== state.chatUnread) { state.chatUnread = r.n; window.dispatchEvent(new Event('chat-unread')); }
  } catch {}
}
setInterval(() => { if (!document.hidden) refreshChatBadge(); }, 25000);

const time = (iso) => {
  const d = new Date(String(iso).replace(' ', 'T') + (String(iso).includes('Z') ? '' : 'Z'));
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};
const dayKey = (iso) => new Date(String(iso).replace(' ', 'T') + 'Z').toDateString();
const dayLabel = (iso) => {
  const d = new Date(String(iso).replace(' ', 'T') + 'Z');
  const now = new Date();
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return 'Сегодня';
  if (d.toDateString() === y.toDateString()) return 'Вчера';
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
};
const linkify = (s) => esc(s).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`).replace(/\n/g, '<br>');

export const platformBadge = (p) => (p === 'vk'
  ? '<b class="plat vk" title="ВКонтакте"><svg viewBox="0 0 24 24" width="9" height="9" fill="currentColor"><path d="M12.8 18.5C6.3 18.5 2.6 14 2.4 6.6h3.3c.1 5.4 2.5 7.7 4.4 8.2V6.6h3.1v4.7c1.9-.2 3.9-2.3 4.5-4.7h3.1c-.5 2.9-2.6 5-4.1 5.9 1.5.7 3.9 2.6 4.8 6h-3.4c-.7-2.3-2.6-4.1-4.9-4.3v4.3h-.4z"/></svg></b>'
  : '<b class="plat tg" title="Telegram"><svg viewBox="0 0 24 24" width="9" height="9" fill="currentColor"><path d="M21.5 3.6 2.9 10.8c-1.3.5-1.3 1.2-.2 1.5l4.8 1.5 1.8 5.6c.2.6.4.8.8.8.4 0 .6-.2.9-.5l2.3-2.2 4.8 3.5c.9.5 1.5.2 1.7-.8l3.1-14.7c.3-1.3-.5-1.9-1.4-1.5zM8.8 13.5l9.3-5.9c.5-.3.8-.1.4.2l-7.6 6.9-.3 3.3-1.8-4.5z"/></svg></b>');
const avatar = (u) => {
  const initials = (u.name || '?').split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  return `<span class="act-av">${u.photo_url ? `<img src="${esc(u.photo_url)}" alt="">` : esc(initials)}${platformBadge(u.platform)}</span>`;
};

// ---------- one conversation (customer: own; staff: with a customer) ----------
function conversation({ title, sub, head = '', load, send, mine }) {
  app.innerHTML = `${head}
    <div class="ch-head">${title}${sub ? `<div class="muted small">${sub}</div>` : ''}</div>
    <div class="ch-list" id="chList"><div class="muted small" style="text-align:center;padding:30px 0">Загрузка…</div></div>
    <form class="ch-bar" id="chForm"><div>
      <textarea id="chText" rows="1" maxlength="2000" placeholder="Сообщение…"></textarea>
      <button class="ch-send" id="chSend" type="submit" aria-label="Отправить">${icon('send', 20)}</button>
    </div></form>`;
  document.body.classList.add('chat-open');
  const list = $('#chList');
  const ta = $('#chText');
  let last = 0;
  let lastDay = '';
  let readId = 0;
  let first = true;
  const bubble = (m) => {
    const own = mine(m);
    const day = dayKey(m.created_at);
    const sep = day !== lastDay ? `<div class="ch-day">${dayLabel(m.created_at)}</div>` : '';
    lastDay = day;
    return `${sep}<div class="ch-msg ${own ? 'own' : ''}" data-id="${m.id}">
      ${!own && m.from_staff && m.author_name ? `<div class="ch-who">${esc(m.author_name)}</div>` : ''}
      <div class="ch-txt">${linkify(m.text)}</div>
      <div class="ch-meta">${m.via === 'telegram' ? 'через Telegram · ' : ''}${time(m.created_at)}${own ? `<i class="ch-tick" data-tick="${m.id}">${icon('check', 13, 'stroke-width="2.4"')}</i>` : ''}</div></div>`;
  };
  const paintRead = () => $$('[data-tick]', list).forEach((t) => t.classList.toggle('read', Number(t.dataset.tick) <= readId));
  const atBottom = () => window.innerHeight + window.scrollY >= document.body.scrollHeight - 80;
  const toBottom = (smooth) => window.scrollTo({ top: document.body.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  const append = (msgs) => {
    if (!msgs.length) return;
    const stick = first || atBottom();
    if (first) list.innerHTML = '';
    list.insertAdjacentHTML('beforeend', msgs.filter((m) => m.id > last).map(bubble).join(''));
    last = Math.max(last, ...msgs.map((m) => m.id));
    if (stick) toBottom(!first);
  };
  const my = gen + 1;
  const poll = async () => {
    if (my !== gen) return;
    try {
      const r = await load(last);
      if (r.read_id != null) { readId = r.read_id; }
      if (first && !r.messages.length) list.innerHTML = r.empty;
      append(r.messages);
      paintRead();
      first = false;
      refreshChatBadge();
    } catch (e) {
      if (first) list.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
    }
    if (my === gen) timer = setTimeout(poll, POLL_MS);
  };
  const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(140, ta.scrollHeight) + 'px'; };
  ta.addEventListener('input', grow);
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); $('#chForm').requestSubmit(); }
  });
  let busy = false;
  $('#chForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = ta.value.trim();
    if (!text || busy) return;
    busy = true; $('#chSend').disabled = true;
    try {
      const m = await send(text);
      ta.value = ''; grow();
      if (list.querySelector('.empty')) list.innerHTML = '';
      first = false;
      append([m]); paintRead();
      toBottom(true);
      haptic('light');
    } catch (err) { toast(err.message); haptic('error'); }
    busy = false; $('#chSend').disabled = false;
    ta.focus();
  });
  window.addEventListener('hashchange', () => document.body.classList.remove('chat-open'), { once: true });
  stop(); poll();
}

// customer
async function viewMyChat() {
  state.tab = 'chat';
  const where = inVK ? 'сообщением от сообщества ВКонтакте' : 'сообщением от бота в Telegram';
  conversation({
    title: '<h1 style="margin:0">Чат</h1>',
    sub: `Пиши менеджеру: свободные даты, стили, доставка. Ответ придёт сюда и ${where}.`,
    load: async (after) => {
      const r = await api('/chat?after=' + after);
      return { messages: r.messages, read_id: r.staff_read_id,
        empty: `<div class="empty">${icon('chat', 44)}<div class="tt">Напишите нам</div>Спроси про свободные даты, кастом или доставку. Менеджер ответит здесь.</div>` };
    },
    send: (text) => api('/chat', { method: 'POST', body: { text } }),
    mine: (m) => !m.from_staff,
  });
}

// staff: one customer
async function viewStaffChat(uid) {
  state.tab = 'chat';
  if (!isStaff()) return viewMyChat();
  const first = await api(`/admin/chats/${uid}?after=0`);
  const u = first.user;
  let pre = first;
  conversation({
    head: topbar('Чаты', '#/chat'),
    title: `<div class="ch-user">${avatar(u)}<div><b>${esc(u.name)}</b><div class="muted small">${u.platform === 'vk'
      ? `<a href="https://vk.com/id${Math.abs(u.id)}" target="_blank">ВКонтакте</a>` : u.username ? `<a href="https://t.me/${esc(u.username)}" target="_blank">@${esc(u.username)}</a> · Telegram` : 'Telegram'}</div></div></div>`,
    sub: `Ответ придёт покупателю в ${u.platform === 'vk' ? 'ВКонтакте' : 'Telegram'}`,
    load: async (after) => {
      const r = pre && after === 0 ? pre : await api(`/admin/chats/${uid}?after=${after}`);
      pre = null;
      return { messages: r.messages, read_id: r.user_read_id, empty: '<div class="empty"><div class="tt">Сообщений пока нет</div></div>' };
    },
    send: (text) => api(`/admin/chats/${uid}`, { method: 'POST', body: { text } }),
    mine: (m) => m.from_staff,
  });
}

// staff: inbox
async function viewInbox() {
  state.tab = 'chat';
  app.innerHTML = `<div style="height:14px"></div><h1>Чаты</h1>
    <div class="muted small" style="margin:-6px 0 12px">Сообщения покупателей из ВК и Telegram. Каждое новое приходит вам в Telegram: ответьте на него там, и ответ уйдёт покупателю.</div>
    <div class="search">${icon('search', 18)}<input id="q" type="search" placeholder="Имя, @username или ID"></div>
    <div id="list"><div class="muted">Загрузка…</div></div>`;
  const render = async () => {
    const rows = await api('/admin/chats?q=' + encodeURIComponent($('#q').value.trim()));
    $('#list').innerHTML = rows.length ? rows.map((c) => `<a class="ch-row ${c.unread ? 'unread' : ''}" href="#/chat/${c.user.id}">
        ${avatar(c.user)}
        <div class="ch-row-b"><div class="ch-row-t"><b>${esc(c.user.name)}</b><span class="muted small">${time(c.last.created_at)}</span></div>
          <div class="ch-row-s"><span>${c.last.from_staff ? '<span class="muted">Вы: </span>' : ''}${esc(c.last.text.slice(0, 120))}</span>${c.unread ? `<i class="ch-unread">${c.unread}</i>` : ''}</div></div></a>`).join('')
      : `<div class="empty">${icon('chat', 44)}<div class="tt">Пока никто не писал</div>Когда покупатель напишет в «Чат», диалог появится здесь</div>`;
  };
  let t; $('#q').addEventListener('input', () => { clearTimeout(t); t = setTimeout(render, 300); });
  stop();
  const my = gen;
  const loop = async () => {
    if (my !== gen) return;
    try { await render(); refreshChatBadge(); } catch (e) { $('#list').innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
    if (my === gen) timer = setTimeout(loop, 8000);
  };
  loop();
}

export const chatRoutes = [
  [/^\/chat$/, () => (isStaff() ? viewInbox() : viewMyChat())],
  [/^\/chat\/me$/, () => viewMyChat()],
  [/^\/chat\/(-?\d+)$/, (uid) => viewStaffChat(Number(uid))],
];
