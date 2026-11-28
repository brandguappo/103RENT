// Telegram Mini App authentication + role checks
const crypto = require('crypto');
const { db } = require('./db');
const vk = require('./vk');

// Tolerate copy-paste noise: spaces, quotes, line breaks
const BOT_TOKEN = String(process.env.BOT_TOKEN || '').replace(/["'\s]/g, '');
// OWNER_IDS accepts numeric ids and/or @usernames: "5944825858, @owner"
const OWNER_TOKENS = String(process.env.OWNER_IDS || '')
  .split(/[,;\s]+/).map((s) => s.replace(/["']/g, '').trim()).filter(Boolean);
const OWNER_IDS = OWNER_TOKENS.filter((s) => /^\d+$/.test(s)).map(Number);
const OWNER_USERNAMES = OWNER_TOKENS.filter((s) => !/^\d+$/.test(s)).map((s) => s.replace(/^@/, '').toLowerCase());
const DEV_MODE = process.env.DEV_MODE === '1';
const MAX_AGE = 24 * 3600; // initData valid for 24h

// 'staff' (managing employees) is owner-only and cannot be granted
const ALL_PERMISSIONS = ['products', 'orders', 'staff', 'settings'];
const GRANTABLE = ['products', 'orders', 'settings'];

// https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
let lastAuthError = '';
function validateInitData(initData) {
  lastAuthError = '';
  if (!BOT_TOKEN) { lastAuthError = 'no_token'; return null; }
  if (!initData) { lastAuthError = 'no_init_data'; return null; }
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');
  const dataCheck = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
  const calc = crypto.createHmac('sha256', secret).update(dataCheck).digest('hex');
  if (calc.length !== hash.length ||
      !crypto.timingSafeEqual(Buffer.from(calc), Buffer.from(hash))) { lastAuthError = 'bad_signature'; return null; }
  const authDate = Number(params.get('auth_date') || 0);
  if (Date.now() / 1000 - authDate > MAX_AGE) { lastAuthError = 'expired'; return null; }
  try {
    const user = JSON.parse(params.get('user') || 'null');
    if (user) user.start_param = params.get('start_param') || '';
    return user;
  } catch {
    return null;
  }
}

const upsertUser = db.prepare(`
  INSERT INTO users (id, username, first_name, last_name, last_seen, first_seen)
  VALUES (?, ?, ?, ?, datetime('now'), datetime('now'))
  ON CONFLICT(id) DO UPDATE SET username=excluded.username, first_name=excluded.first_name,
    last_name=excluded.last_name, last_seen=excluded.last_seen`);

// Resolve the staff record: by Telegram id, or by @username (then bind the id)
function resolveRole(user) {
  if (user.platform === 'vk' && vk.OWNER_VK_IDS.includes(user.vk_id)) {
    return { role: 'owner', permissions: [...ALL_PERMISSIONS] };
  }
  if (user.platform !== 'vk' && OWNER_IDS.includes(user.id) ||
      (user.username && OWNER_USERNAMES.includes(user.username.toLowerCase()))) {
    return { role: 'owner', permissions: [...ALL_PERMISSIONS] };
  }
  let s = db.prepare('SELECT * FROM staff WHERE telegram_id = ?').get(user.id);
  if (!s && user.username) {
    s = db.prepare('SELECT * FROM staff WHERE telegram_id IS NULL AND username = ?')
      .get(user.username.toLowerCase());
    if (s) db.prepare('UPDATE staff SET telegram_id = ? WHERE id = ?').run(user.id, s.id);
  }
  if (s) {
    const perms = JSON.parse(s.permissions).filter((p) => GRANTABLE.includes(p));
    return { role: 'staff', permissions: perms, title: s.title };
  }
  return { role: 'customer', permissions: [] };
}

function authMiddleware(req, res, next) {
  const header = req.get('authorization') || '';
  let user = null;
  if (header.startsWith('tma ')) user = validateInitData(header.slice(4));
  let vkDisplay = null;
  if (header.startsWith('vk ')) {
    // VK Mini App: signed launch params; the same shop under a negative user id
    const v = vk.validateLaunchParams(header.slice(3));
    if (v) {
      vkDisplay = vk.displayFrom(req.get('x-vk-user'));
      user = { id: vk.toInternal(v.vk_id), vk_id: v.vk_id, platform: 'vk', username: null,
        first_name: vkDisplay.first_name, last_name: vkDisplay.last_name, photo_url: vkDisplay.photo_url,
        start_param: String(req.get('x-start') || '').slice(0, 64) };
    }
  }
  if (!user && DEV_MODE) {
    // Local testing outside Telegram: X-Dev-User: <id> (negative id = VK user)
    const id = Number(req.get('x-dev-user') || 0);
    if (id < 0) user = { id, vk_id: -id, platform: 'vk', first_name: 'DevVK', username: null };
    else if (id) user = { id, first_name: 'Dev', username: `dev${id}` };
  }
  if (!user || !user.id) {
    const reason = header.startsWith('vk ') ? vk.error() : !header.startsWith('tma ') ? 'no_init_data' : lastAuthError;
    const msg = {
      no_token: 'На сервере не задан BOT_TOKEN',
      bad_signature: 'BOT_TOKEN на сервере не совпадает с ботом, через который открыто приложение',
      expired: 'Сессия устарела, закройте и откройте приложение заново',
      vk_no_secret: 'На сервере не задан VK_APP_SECRET',
      vk_bad_signature: 'VK_APP_SECRET на сервере не совпадает с мини-аппом ВКонтакте',
      vk_bad_app: 'VK_APP_ID на сервере не совпадает с мини-аппом ВКонтакте',
      vk_expired: 'Сессия устарела, закройте и откройте приложение заново',
    }[reason] || 'Откройте приложение через Telegram или ВКонтакте';
    if (reason !== 'no_init_data') console.warn(`[auth] отказ: ${reason}`);
    return res.status(401).json({ error: msg, reason });
  }
  const isNew = !db.prepare('SELECT 1 FROM users WHERE id = ?').get(user.id);
  if (user.platform === 'vk') {
    // keep the name we already have when the app could not read it from VK Bridge
    const prev = db.prepare('SELECT first_name, last_name FROM users WHERE id = ?').get(user.id);
    if (!user.first_name && prev) { user.first_name = prev.first_name; user.last_name = prev.last_name; }
    if (vk.hasToken() && (isNew || !user.first_name)) {
      setImmediate(() => vk.refreshProfile(db, user.id).catch(() => {}));
    }
  }
  upsertUser.run(user.id, user.username || null, user.first_name || '', user.last_name || '');
  if (user.photo_url) db.prepare('UPDATE users SET photo_url = ? WHERE id = ?').run(String(user.photo_url).slice(0, 500), user.id);
  // Opened through a personal invite link: t.me/<bot>?startapp=r_<code>
  const sp = user.start_param || (DEV_MODE ? String(req.get('x-dev-start') || '') : '');
  if (sp.startsWith('r_')) require('./referrals').bindReferral(user, sp.slice(2));
  if (isNew) require('./activity').log(user.id, 'join', null, { via: sp.startsWith('r_') ? 'ref' : sp ? 'link' : '' });
  req.user = user;
  Object.assign(req, resolveRole(user));
  next();
}

const can = (perm) => (req, res, next) =>
  req.permissions && req.permissions.includes(perm)
    ? next()
    : res.status(403).json({ error: 'Недостаточно прав' });

module.exports = { authMiddleware, can, ALL_PERMISSIONS, GRANTABLE, OWNER_IDS, OWNER_USERNAMES, BOT_TOKEN, validateInitData };
