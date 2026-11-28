// VK Mini App support: launch-params signature check and community messages.
//
// One shop, one database: VK users are stored in the same `users` table as Telegram users,
// under a negative id (VK id 12345 → user id -12345). Telegram ids are always positive,
// so the two never collide, and everything keyed by user id (orders, likes, reviews, points,
// staff) works the same for both platforms.
const crypto = require('crypto');

const clean = (v) => String(v || '').replace(/["'\s]/g, '');
const VK_APP_ID = clean(process.env.VK_APP_ID);
const VK_APP_SECRET = clean(process.env.VK_APP_SECRET);       // «Защищённый ключ» of the mini app
const VK_GROUP_TOKEN = clean(process.env.VK_GROUP_TOKEN);     // community key with «Сообщения сообщества»
const VK_GROUP_ID = clean(process.env.VK_GROUP_ID).replace(/^-|^club|^public/, '');
// Owners: numeric ids ("123", "id123", "vk.com/id123") or short page names ("south_west95",
// "vk.ru/south_west95", "@south_west95"); short names are turned into ids at startup (needs VK_GROUP_TOKEN).
const OWNER_VK_ENTRIES = String(process.env.OWNER_VK_IDS || '')
  .split(/[,;\s]+/).map((s) => s.replace(/["'@]/g, '').replace(/^(https?:\/\/)?(m\.)?vk\.(com|ru)\//i, '').replace(/[/?#].*$/, '').trim())
  .filter(Boolean);
const isNumId = (s) => /^(id)?\d+$/i.test(s);
const OWNER_VK_IDS = OWNER_VK_ENTRIES.filter(isNumId).map((s) => Number(s.replace(/^id/i, '')));
const OWNER_VK_NAMES = OWNER_VK_ENTRIES.filter((s) => !isNumId(s) && /^[a-z0-9_.]{2,64}$/i.test(s));
const MAX_AGE = 24 * 3600;
const API_V = '5.199';

const enabled = () => !!VK_APP_SECRET;
const isVkId = (id) => Number(id) < 0;
const toInternal = (vkId) => -Math.abs(Number(vkId));
const toVk = (id) => Math.abs(Number(id));

// https://dev.vk.com/ru/mini-apps/development/launch-params-sign
let lastError = '';
function validateLaunchParams(query) {
  lastError = '';
  if (!VK_APP_SECRET) { lastError = 'vk_no_secret'; return null; }
  const params = new URLSearchParams(String(query || '').replace(/^\?/, ''));
  const sign = params.get('sign');
  if (!sign) { lastError = 'vk_no_sign'; return null; }
  const vk = [...params.entries()].filter(([k]) => k.startsWith('vk_')).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const check = vk.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  const calc = crypto.createHmac('sha256', VK_APP_SECRET).update(check).digest('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  if (calc.length !== sign.length || !crypto.timingSafeEqual(Buffer.from(calc), Buffer.from(sign))) {
    lastError = 'vk_bad_signature'; return null;
  }
  if (VK_APP_ID && params.get('vk_app_id') !== VK_APP_ID) { lastError = 'vk_bad_app'; return null; }
  const ts = Number(params.get('vk_ts') || 0);
  if (ts && Date.now() / 1000 - ts > MAX_AGE) { lastError = 'vk_expired'; return null; }
  const vkId = Number(params.get('vk_user_id') || 0);
  if (!vkId) { lastError = 'vk_no_user'; return null; }
  return { vk_id: vkId, platform: params.get('vk_platform') || '', group_id: Number(params.get('vk_group_id') || 0) };
}
const error = () => lastError;

// Profile display data (name, photo) sent by the app from VK Bridge. It is not covered by the
// signature, so it is used only for display, never for roles.
function displayFrom(header) {
  try {
    const u = JSON.parse(decodeURIComponent(String(header || '')));
    const s = (v, n) => String(v ?? '').slice(0, n);
    const photo = s(u.photo, 500);
    return {
      first_name: s(u.first_name, 64),
      last_name: s(u.last_name, 64),
      photo_url: /^https:\/\/[a-z0-9.-]*(vk\.com|userapi\.com|vk-cdn\.net|mycdn\.me|vkuser\.net)\//i.test(photo) ? photo : '',
    };
  } catch {
    return { first_name: '', last_name: '', photo_url: '' };
  }
}

async function api(method, params) {
  if (!VK_GROUP_TOKEN) return null;
  try {
    const body = new URLSearchParams({ ...params, access_token: VK_GROUP_TOKEN, v: API_V });
    const r = await fetch(`https://api.vk.com/method/${method}`, { method: 'POST', body });
    const j = await r.json();
    if (j.error) { console.warn(`[vk] ${method}: ${j.error.error_code} ${j.error.error_msg}`); return null; }
    return j.response;
  } catch (e) {
    console.warn(`[vk] ${method} failed:`, e.message);
    return null;
  }
}

const appLink = (hash = '') => (VK_APP_ID ? `https://vk.com/app${VK_APP_ID}${hash ? `#${hash.replace(/^#\/?/, '')}` : ''}` : '');

// Telegram-style HTML → plain text for VK messages
const plain = (s) => String(s ?? '').replace(/<[^>]+>/g, '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// Send a message from the community to a VK user (internal id or VK id).
// Works only after the user allowed messages from the community (the app asks for it).
function send(userId, text, link = '') {
  if (!VK_GROUP_TOKEN) return Promise.resolve(null);
  const message = plain(text) + (link ? `\n\n${link}` : '');
  return api('messages.send', { user_id: String(toVk(userId)), message: message.slice(0, 4000), random_id: String(crypto.randomInt(1, 2 ** 31 - 1)) });
}

// Fill in the real name and photo from VK when a community key is set
async function refreshProfile(db, userId) {
  const r = await api('users.get', { user_ids: String(toVk(userId)), fields: 'photo_200,screen_name' });
  const u = r && r[0];
  if (!u) return;
  db.prepare('UPDATE users SET first_name = ?, last_name = ?, photo_url = COALESCE(?, photo_url) WHERE id = ?')
    .run(u.first_name || '', u.last_name || '', u.photo_200 || null, userId);
}

// Turn short page names from OWNER_VK_IDS into numeric ids (the array is shared, so auth sees them)
async function resolveOwnerNames() {
  if (!OWNER_VK_NAMES.length) return;
  const r = await api('users.get', { user_ids: OWNER_VK_NAMES.join(',') });
  for (const u of r || []) if (u && u.id && !OWNER_VK_IDS.includes(u.id)) OWNER_VK_IDS.push(u.id);
  console.log(`[vk] владельцы по коротким адресам: ${OWNER_VK_NAMES.join(', ')} → ${(r || []).map((u) => u.id).join(', ') || 'не найдены (нужен VK_GROUP_TOKEN)'}`);
}

const publicConfig = () => ({ app_id: VK_APP_ID ? Number(VK_APP_ID) : null, group_id: VK_GROUP_ID ? Number(VK_GROUP_ID) : null });

module.exports = {
  VK_APP_ID, VK_GROUP_ID, OWNER_VK_IDS, enabled, isVkId, toInternal, toVk,
  validateLaunchParams, error, displayFrom, resolveOwnerNames, send, appLink, refreshProfile, publicConfig, hasToken: () => !!VK_GROUP_TOKEN,
};
