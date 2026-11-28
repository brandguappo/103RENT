// Minimal Telegram Bot API helper: notifications, /start reply, menu button.
const { db, getSettings } = require('./db');
const { BOT_TOKEN, OWNER_IDS, OWNER_USERNAMES } = require('./auth');
const vk = require('./vk');
const chat = require('./chat');

// Normalize: add https:// and a trailing slash if missing ("shop.up.railway.app" → "https://shop.up.railway.app/")
function normalizeUrl(u) {
  u = String(u || '').trim().replace(/["']/g, '');
  if (!u) return '';
  u = u.replace(/^http:\/\//i, 'https://');
  if (!/^https:\/\//i.test(u)) u = `https://${u}`;
  u = u.replace(/#.*$/, '');
  return u.endsWith('/') ? u : `${u}/`;
}
const WEBAPP_URL = normalizeUrl(process.env.WEBAPP_URL);
const API = `https://api.telegram.org/bot${BOT_TOKEN}`;

async function call(method, payload) {
  if (!BOT_TOKEN) return null;
  try {
    const r = await fetch(`${API}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const j = await r.json();
    if (!j.ok) console.warn(`[bot] ${method}:`, j.description);
    return j.ok ? j.result : null;
  } catch (e) {
    console.warn(`[bot] ${method} failed:`, e.message);
    return null;
  }
}

const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const fmt = (n) => Number(n).toLocaleString('ru-RU').replace(/ /g, ' ');

// Telegram chat ids are positive; negative ids are VK users (see vk.js)
function orderRecipients() {
  const ids = new Set([...OWNER_IDS, ...vk.OWNER_VK_IDS.map(vk.toInternal)]);
  // Owners given as @username: notify them once they have opened the app (id is known then)
  for (const u of OWNER_USERNAMES) {
    const row = db.prepare('SELECT id FROM users WHERE id > 0 AND lower(username) = ?').get(u);
    if (row) ids.add(row.id);
  }
  for (const s of db.prepare('SELECT telegram_id, permissions FROM staff WHERE telegram_id IS NOT NULL').all()) {
    if (JSON.parse(s.permissions).includes('orders')) ids.add(s.telegram_id);
  }
  return [...ids];
}

function notifyNewOrder(order) {
  const items = JSON.parse(order.items);
  const i = items[0] || {};
  const d = (s) => (s ? new Date(`${s}T00:00:00Z`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '');
  const text = [
    `🛵 <b>Новая бронь №${order.id}</b>`,
    '',
    `<b>${esc(i.title || '')}</b> · ${esc(i.size || '')}`,
    `📅 ${d(order.date_from)} → ${d(order.date_to)} (${order.days} дн.)${order.delivery_time ? `, к ${esc(order.delivery_time)}` : ''}`,
    `Аренда: ${fmt(i.price)} ฿${order.delivery_fee ? ` + доставка ${fmt(order.delivery_fee)} ฿` : ''}`,
    ...(order.discount_amount ? [`🎁 Скидка ${order.discount_pct}%: −${fmt(order.discount_amount)} ฿`] : []),
    ...(order.points_used ? [`💎 Баллами: −${fmt(order.points_used)} ฿`] : []),
    `<b>Итого:</b> ${fmt(order.total)} ฿ + депозит ${fmt(order.deposit)} ฿`,
    `<b>Оплата:</b> ${esc(order.currency)}`,
    ...(i.extras?.length ? [`Допы: ${esc(i.extras.join(', '))}`] : []),
    '',
    `👤 ${esc(order.name)}${order.username ? ` (@${esc(order.username)})` : ''}`,
    `📞 ${esc(order.phone)}`,
    order.delivery === 'pickup' ? '🏁 <b>Самовывоз</b> с точки выдачи' : `🚚 <b>Доставка:</b> ${esc(order.address)}`,
    order.lat ? `📍 https://maps.google.com/?q=${order.lat},${order.lng}` : '',
    order.comment ? `💬 ${esc(order.comment)}` : '',
  ].filter((l) => l !== null).join('\n');
  const markup = WEBAPP_URL
    ? { inline_keyboard: [[{ text: 'Открыть бронь', web_app: { url: `${WEBAPP_URL}#/admin/orders/${order.id}` } }]] }
    : undefined;
  for (const chat_id of orderRecipients()) {
    if (vk.isVkId(chat_id)) vk.send(chat_id, text, vk.appLink(`/admin/orders/${order.id}`));
    else call('sendMessage', { chat_id, text, parse_mode: 'HTML', reply_markup: markup });
  }
}

// ---------- chat ----------
const PLATFORM_NAME = { vk: 'ВКонтакте', tg: 'Telegram' };
const short = (s, n = 1500) => (String(s).length > n ? String(s).slice(0, n) + '…' : String(s));

// A customer wrote to the shop: every staff member gets it; a Telegram reply to this message goes back to the customer
function notifyChat(userId, name, username, text) {
  const where = PLATFORM_NAME[chat.platformOf(userId)];
  const head = `💬 <b>${esc(name)}</b>${username ? ` (@${esc(username)})` : ''} · ${where}`;
  const body = `${head}\n\n${esc(short(text))}\n\n<i>↩️ Ответьте на это сообщение, и ответ придёт покупателю в ${where}</i>`;
  const markup = WEBAPP_URL ? { inline_keyboard: [[{ text: 'Открыть чат', web_app: { url: `${WEBAPP_URL}#/chat/${userId}` } }]] } : undefined;
  for (const chat_id of orderRecipients()) {
    if (chat_id === userId) continue;
    if (vk.isVkId(chat_id)) { vk.send(chat_id, `Сообщение от ${name} (${where}):\n\n${short(text)}`, vk.appLink(`/chat/${userId}`)); continue; }
    call('sendMessage', { chat_id, text: body, parse_mode: 'HTML', reply_markup: markup })
      .then((r) => { if (r) chat.linkTg(chat_id, r.message_id, userId); });
  }
}

// The shop answered: tell the customer where they are
function notifyChatAnswer(userId, text) {
  if (vk.isVkId(userId)) { vk.send(userId, `Ответ 103 RENT:\n\n${short(text)}`, vk.appLink('/chat')); return; }
  const markup = WEBAPP_URL ? { inline_keyboard: [[{ text: 'Открыть чат', web_app: { url: `${WEBAPP_URL}#/chat` } }]] } : undefined;
  call('sendMessage', { chat_id: userId, text: `💬 <b>Ответ 103 RENT</b>\n\n${esc(short(text))}\n\n<i>Можно ответить прямо здесь</i>`, parse_mode: 'HTML', reply_markup: markup });
}

// Short note to everyone who handles orders, with a button into the app (skip the author)
function notifyStaff(text, hash = '', exceptId = 0) {
  const markup = WEBAPP_URL && hash ? { inline_keyboard: [[{ text: 'Открыть', web_app: { url: `${WEBAPP_URL}#${hash}` } }]] } : undefined;
  for (const chat_id of orderRecipients()) {
    if (chat_id === exceptId) continue;
    if (vk.isVkId(chat_id)) vk.send(chat_id, text, vk.appLink(hash));
    else call('sendMessage', { chat_id, text, reply_markup: markup });
  }
}
function notifyUser(userId, text, hash = '') {
  if (vk.isVkId(userId)) { vk.send(userId, text, vk.appLink(hash)); return; }
  const markup = WEBAPP_URL && hash ? { inline_keyboard: [[{ text: 'Открыть', web_app: { url: `${WEBAPP_URL}#${hash}` } }]] } : undefined;
  call('sendMessage', { chat_id: userId, text, reply_markup: markup });
}

const isStaffChat = (id) => orderRecipients().includes(id);

// Text sent to the bot: staff replies go to the customer, customers' messages go to the shop chat
function handleChatMessage(m) {
  const from = m.from || {};
  const text = String(m.text || m.caption || '').trim();
  if (isStaffChat(m.chat.id)) {
    const uid = m.reply_to_message ? chat.userByTgReply(m.chat.id, m.reply_to_message.message_id) : 0;
    if (!uid) {
      if (m.reply_to_message || text) call('sendMessage', { chat_id: m.chat.id, text: 'Чтобы ответить покупателю, ответьте на его сообщение: свайп влево по сообщению или «Ответить».' });
      return;
    }
    if (!text) { call('sendMessage', { chat_id: m.chat.id, text: 'Пока можно отвечать только текстом.', reply_to_message_id: m.message_id }); return; }
    chat.addMessage(uid, { fromStaff: true, authorId: m.chat.id, authorName: from.first_name || '', text: text.slice(0, chat.MAX_LEN), via: 'telegram' });
    notifyChatAnswer(uid, text);
    call('sendMessage', { chat_id: m.chat.id, text: `✅ Отправлено покупателю (${PLATFORM_NAME[chat.platformOf(uid)]})`, reply_to_message_id: m.message_id });
    return;
  }
  if (!text) { call('sendMessage', { chat_id: m.chat.id, text: 'Пока можно отправлять только текст. Напишите вопрос словами, менеджер ответит здесь.' }); return; }
  db.prepare(`INSERT INTO users (id, username, first_name, last_name, last_seen, first_seen) VALUES (?, ?, ?, ?, datetime('now'), datetime('now'))
    ON CONFLICT(id) DO UPDATE SET username = excluded.username, last_seen = excluded.last_seen`)
    .run(m.chat.id, from.username || null, from.first_name || '', from.last_name || '');
  chat.addMessage(m.chat.id, { fromStaff: false, authorId: m.chat.id, text: text.slice(0, chat.MAX_LEN), via: 'telegram' });
  notifyChat(m.chat.id, chat.nameOf(from), from.username, text);
  call('sendMessage', { chat_id: m.chat.id, text: '✉️ Передали менеджеру. Ответ придёт сюда и в «Чат» в приложении.' });
}

const STATUS_TEXT = {
  calculating: 'Подтверждена, байк закреплён за тобой',
  payment: 'Байк едет к тебе',
  shipped: 'В аренде. Катайся аккуратно 🤙',
  delivered: 'Байк возвращён, депозит отдан. Спасибо!',
  cancelled: 'Отменена',
};

function notifyStatus(order) {
  const label = STATUS_TEXT[order.status];
  if (!label) return;
  if (vk.isVkId(order.user_id)) {
    vk.send(order.user_id, `Бронь №${order.id}: ${label}`, vk.appLink(`/orders/${order.id}`));
    return;
  }
  const markup = WEBAPP_URL
    ? { inline_keyboard: [[{ text: 'Моя бронь', web_app: { url: `${WEBAPP_URL}#/orders/${order.id}` } }]] }
    : undefined;
  call('sendMessage', {
    chat_id: order.user_id,
    text: `Бронь №${order.id}: <b>${label}</b>`,
    parse_mode: 'HTML',
    reply_markup: markup,
  });
}

const appUrl = (hash = '') => WEBAPP_URL.replace(/#.*$/, '') + hash;

// Profile texts, commands and menu button: applied on every start, so the bot always matches settings
async function setupProfile() {
  const s = getSettings();
  await call('setMyShortDescription', {
    short_description: `${s.shop_name} — ${s.tagline}. ${s.location}. ${s.slogan}`.slice(0, 120),
  });
  await call('setMyDescription', {
    description: [
      `👑 ${s.shop_name}`,
      `📍 ${s.location}`,
      s.tagline,
      '',
      `Оплата: ${s.currencies}`,
      `🌍 ${s.delivery_text}`,
      `🏃 ${s.pickup_text || ''}`,
      '',
      'Нажмите «Старт», чтобы открыть каталог.',
    ].join('\n').slice(0, 512),
  });
  await call('setMyCommands', { commands: [{ command: 'start', description: 'Выбрать байк' }] });
  if (WEBAPP_URL) {
    await call('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Байки', web_app: { url: appUrl() } } });
  }
}

let botUsername = '';
let welcomeFileId = null; // Telegram caches the photo after the first upload
async function sendWelcome(chatId, payload) {
  const s = getSettings();
  // /start p_12 → open a specific product
  const hash = /^p_\d+$/.test(payload || '') ? `#/p/${payload.slice(2)}` : '';
  const pickup = (s.pickup_text || 'Самовывоз: Патонг').replace(/^Самовывоз:\s*/, '');
  const caption = [
    `<b>${esc(s.shop_name)}</b>: кастомные байки в аренду на Пхукете.`,
    '',
    'Как взять байк:',
    '1. Открой приложение, выбери байк и стиль',
    '2. Выбери даты и точку доставки на карте',
    '3. Менеджер подтвердит бронь и привезёт байк',
    '',
    `📍 ${esc(pickup)}`,
    `🛵 ${esc(s.delivery_text)}`,
  ].join('\n');
  const webBtn = WEBAPP_URL
    ? { inline_keyboard: [[{ text: hash ? '🛵 Открыть байк' : '🛵 Выбрать байк', web_app: { url: appUrl(hash) } }]] }
    : null;
  // Fallback button: opens the bot's Main Mini App via a regular link
  const linkBtn = botUsername
    ? { inline_keyboard: [[{ text: '🛵 Выбрать байк', url: `https://t.me/${botUsername}?startapp${payload && hash ? `=${payload}` : ''}` }]] }
    : null;
  // Try the nicest variant first; each failure falls back to a simpler one, so the user always gets an answer
  const attempts = [];
  if (WEBAPP_URL) attempts.push(['sendPhoto', { photo: welcomeFileId || appUrl('img/welcome.jpg?v=rent1'), caption, reply_markup: webBtn }]);
  if (webBtn) attempts.push(['sendMessage', { text: caption, reply_markup: webBtn }]);
  if (linkBtn) attempts.push(['sendMessage', { text: caption, reply_markup: linkBtn }]);
  attempts.push(['sendMessage', { text: caption }]);
  for (const [method, extra] of attempts) {
    const r = await call(method, { chat_id: chatId, parse_mode: 'HTML', ...extra, reply_markup: extra.reply_markup || undefined });
    if (r) {
      if (method === 'sendPhoto') welcomeFileId = r.photo?.[r.photo.length - 1]?.file_id || welcomeFileId;
      return;
    }
  }
  console.warn('[bot] не удалось отправить приветствие ни одним способом');
}

// Long polling for /start (only when no webhook is used)
async function startPolling() {
  if (!BOT_TOKEN) return;
  const me = await call('getMe', {});
  console.log(me ? `[config] Бот: @${me.username}` : '[config] BOT_TOKEN не принят Telegram — проверьте токен');
  if (me) botUsername = me.username;
  if (process.env.BOT_POLLING === '0') return;
  await setupProfile();
  await call('deleteWebhook', {});
  let offset = 0;
  console.log('[bot] polling started');
  for (;;) {
    try {
      const r = await fetch(`${API}/getUpdates?timeout=50&offset=${offset}&allowed_updates=["message"]`);
      const j = await r.json();
      if (!j.ok) {
        console.warn(`[bot] getUpdates: ${j.description}${j.error_code === 409 ? ' — бот уже запущен в другом месте (второй сервер или вебхук)' : ''}`);
        await new Promise((s) => setTimeout(s, 5000));
        continue;
      }
      for (const u of j.result) {
        offset = u.update_id + 1;
        const m = u.message;
        if (m && m.chat?.type === 'private' && m.text && m.text.startsWith('/start')) {
          console.log(`[bot] /start от ${m.from?.username ? '@' + m.from.username : m.chat.id}`);
          const payload = m.text.split(' ')[1] || '';
          if (payload.startsWith('r_') && m.from) {
            try { require('./referrals').bindReferral(m.from, payload.slice(2)); } catch (e) { console.warn('[bot] referral:', e.message); }
          }
          sendWelcome(m.chat.id, payload).catch((e) => console.warn('[bot] welcome:', e.message));
        } else if (m && m.chat?.type === 'private' && !(m.text || '').startsWith('/')) {
          try { handleChatMessage(m); } catch (e) { console.warn('[bot] chat:', e.message); }
        }
      }
    } catch (e) {
      console.warn('[bot] polling error:', e.message);
      await new Promise((s) => setTimeout(s, 5000));
    }
  }
}

const send = (chat_id, text) => (vk.isVkId(chat_id) ? vk.send(chat_id, text, vk.appLink()) : call('sendMessage', { chat_id, text }));
const username = () => botUsername || process.env.BOT_USERNAME || '';

module.exports = { WEBAPP_URL, notifyStaff, notifyUser, notifyChat, notifyChatAnswer, handleChatMessage, notifyNewOrder, notifyStatus, startPolling, setupProfile, send, username };
