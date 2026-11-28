// Admin «Статистика»: users, where they come from, how many use the app and for how long.
import { api, esc, icon, $, $$ } from './lib.js';
import { state, topbar } from './app.js';
import { platformBadge } from './chat.js';

const app = $('#app');
const fmt = (n) => Number(n || 0).toLocaleString('ru-RU');
const dur = (sec) => {
  sec = Math.round(sec || 0);
  if (sec < 60) return `${sec} с`;
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} мин`;
  const h = Math.floor(m / 60);
  return `${h} ч ${m % 60 ? `${m % 60} мин` : ''}`.trim();
};
const date = (iso) => (iso ? new Date(String(iso).replace(' ', 'T') + 'Z').toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }) : '—');
const ago = (iso) => {
  if (!iso) return '—';
  const s = (Date.now() - new Date(String(iso).replace(' ', 'T') + 'Z')) / 1000;
  if (s < 120) return 'сейчас в приложении';
  if (s < 3600) return `был(а) ${Math.floor(s / 60)} мин назад`;
  if (s < 86400) return `был(а) ${Math.floor(s / 3600)} ч назад`;
  return `был(а) ${date(iso)}`;
};
const avatar = (u) => {
  const ini = u.name.replace('@', '').split(' ').map((w) => w[0] || '').join('').slice(0, 2).toUpperCase();
  return `<span class="act-av">${u.photo_url ? `<img src="${esc(u.photo_url)}" alt="">` : esc(ini)}${platformBadge(u.platform)}${u.online ? '<i class="au-on"></i>' : ''}</span>`;
};

function bars(days, key, label, fmtV = fmt) {
  const max = Math.max(1, ...days.map((d) => d[key]));
  return `<div class="au-chart"><div class="au-ch-h">${label}</div><div class="au-bars">
    ${days.map((d, i) => `<div class="au-bar" title="${esc(d.date)}: ${fmtV(d[key])}">
      <span class="v">${d[key] ? fmtV(d[key]) : ''}</span>
      <i style="height:${Math.max(d[key] ? 4 : 0, Math.round((d[key] / max) * 100))}%"></i>
      <span class="d">${i % 2 === 1 || i === days.length - 1 ? Number(d.date.slice(8)) : ''}</span></div>`).join('')}
  </div></div>`;
}

async function viewAudience(params) {
  state.tab = 'admin';
  if (!state.me?.permissions?.length) { location.hash = '#/'; return; }
  let sort = params?.get('sort') || 'new';
  app.innerHTML = `${topbar('Управление', '#/admin')}<h1>Статистика</h1><div id="au"><div class="muted">Загрузка…</div></div>`;
  const load = async () => {
    const r = await api('/admin/audience?sort=' + sort);
    const { users: u, active: a, time: t } = r;
    const vkPct = u.total ? Math.round((u.vk / u.total) * 100) : 0;
    $('#au').innerHTML = `
      <div class="au-sec">Пользователи</div>
      <div class="adm-tiles au-tiles">
        <div class="tile"><div class="v">${fmt(u.total)}</div><div class="k">Всего</div></div>
        <div class="tile"><div class="v">+${fmt(u.new_today)}</div><div class="k">Новых сегодня</div></div>
        <div class="tile"><div class="v">+${fmt(u.new_7d)}</div><div class="k">За 7 дней</div></div>
        <div class="tile"><div class="v">+${fmt(u.new_30d)}</div><div class="k">За 30 дней</div></div>
      </div>
      <div class="au-split">
        <div class="au-split-bar"><i class="vk" style="width:${vkPct}%"></i><i class="tg" style="width:${u.total ? 100 - vkPct : 0}%"></i></div>
        <div class="au-split-l"><span><b class="dot vk"></b>ВКонтакте <b>${fmt(u.vk)}</b></span><span><b class="dot tg"></b>Telegram <b>${fmt(u.tg)}</b></span></div>
      </div>
      <div class="au-sec">Пользуются приложением</div>
      <div class="adm-tiles au-tiles">
        <div class="tile"><div class="v">${fmt(a.now)}${a.now ? '<i class="au-live"></i>' : ''}</div><div class="k">Сейчас</div></div>
        <div class="tile"><div class="v">${fmt(a.today)}</div><div class="k">Сегодня</div></div>
        <div class="tile"><div class="v">${fmt(a.d7)}</div><div class="k">За 7 дней</div></div>
        <div class="tile"><div class="v">${fmt(a.d30)}</div><div class="k">За 30 дней</div></div>
      </div>
      <div class="au-sec">Время в приложении</div>
      <div class="adm-tiles au-tiles">
        <div class="tile"><div class="v">${dur(t.today_sec)}</div><div class="k">Всего сегодня</div></div>
        <div class="tile"><div class="v">${dur(t.today_per_user_sec)}</div><div class="k">На человека сегодня</div></div>
        <div class="tile"><div class="v">${dur(t.avg_session_sec)}</div><div class="k">Средний заход, 7 дней</div></div>
        <div class="tile"><div class="v">${dur(t.d7_per_user_sec)}</div><div class="k">На человека за 7 дней</div></div>
      </div>
      <div class="muted small" style="margin:-4px 0 14px">Считается, пока приложение открыто на экране. Время до этого обновления не учитывалось.</div>
      ${bars(r.days, 'active', 'Заходили в приложение, 14 дней')}
      ${bars(r.days, 'new', 'Новые пользователи, 14 дней')}
      ${bars(r.days, 'sec', 'Минут в приложении, 14 дней', (s) => fmt(Math.round(s / 60)))}
      <div class="au-sec">Люди</div>
      <div class="chips" id="auSort">${[['new', 'Новые'], ['active', 'Недавно заходили'], ['time', 'Больше всего времени']]
        .map(([k, l]) => `<button class="chip ${k === sort ? 'active' : ''}" data-s="${k}">${l}</button>`).join('')}</div>
      <div>${r.people.map((p) => `<a class="ch-row" href="#/admin/activity?user=${p.id}">${avatar(p)}
        <div class="ch-row-b"><div class="ch-row-t"><b>${esc(p.name)}</b><span class="muted small">${sort === 'time' ? dur(p.week_sec) + ' за 7 дн' : 'с ' + date(p.first_seen)}</span></div>
          <div class="au-meta">${esc(ago(p.last_seen))} · ${p.sessions} ${p.sessions % 10 === 1 && p.sessions % 100 !== 11 ? 'заход' : [2, 3, 4].includes(p.sessions % 10) && ![12, 13, 14].includes(p.sessions % 100) ? 'захода' : 'заходов'} · ${dur(p.total_sec)}${p.orders ? ` · заказов: ${p.orders}` : ''}</div></div></a>`).join('')
        || '<div class="empty"><div class="tt">Пока никого</div></div>'}</div>`;
    $$('#auSort [data-s]').forEach((b) => b.addEventListener('click', () => { sort = b.dataset.s; load(); }));
  };
  try { await load(); } catch (e) { $('#au').innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

export const audienceRoutes = [[/^\/admin\/stats$/, viewAudience]];
