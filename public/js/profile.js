// Profile: Telegram / VK account, personal invite link, referral tiers, points
import { api, esc, money, icon, toast, haptic, dt, tg, inTelegram, inVK, vk, vkSend, vkAllowMessages, copyText, openOperator, $ } from './lib.js';
import { state, openSizePicker } from './app.js';

const REASON = { ref_order: 'Заказ друга', ref_bonus: 'Бонус', spent: 'Оплата заказа', refund: 'Возврат', manual: 'Оператор' };
const plural = (n, one, few, many) => {
  const a = Math.abs(n) % 100, b = a % 10;
  return a > 10 && a < 20 ? many : b > 1 && b < 5 ? few : b === 1 ? one : many;
};

async function viewProfile() {
  state.tab = 'profile';
  const app = $('#app');
  app.innerHTML = '<div style="height:14px"></div><h1>Профиль</h1><div class="muted">Загрузка…</div>';
  let p;
  try { p = await api('/profile'); } catch (e) {
    app.innerHTML = `<div style="height:14px"></div><h1>Профиль</h1><div class="empty"><div class="tt">Не удалось загрузить</div>${esc(e.message)}</div>`;
    return;
  }
  const tgUser = tg?.initDataUnsafe?.user || {};
  const name = [p.user.first_name || tgUser.first_name, p.user.last_name || tgUser.last_name].filter(Boolean).join(' ') || 'Без имени';
  const username = p.user.username || tgUser.username;
  const photo = p.user.photo_url || tgUser.photo_url;
  const initials = name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const next = p.tiers.find((t) => p.invited < t.at);
  const prevAt = [...p.tiers].reverse().find((t) => p.invited >= t.at)?.at || 0;
  const pct = next ? Math.round(((p.invited - prevAt) / (next.at - prevAt)) * 100) : 100;
  const shareText = 'Кроссовки с Юго-Запада по всему миру. Заходи в 103 MARKET по моей ссылке 👟';

  app.innerHTML = `
    <div style="height:14px"></div>
    <div class="pf-head">
      ${photo ? `<img class="pf-av" src="${esc(photo)}" alt="">` : `<div class="pf-av pf-av-i">${esc(initials)}</div>`}
      <div class="pf-name"><div class="n">${esc(name)}</div>
        <div class="u">${username ? `@${esc(username)}` : inVK ? `ВКонтакте · ID ${-p.user.id}` : `ID ${p.user.id}`}${p.referrer ? ` · пригласил(а) ${esc(p.referrer)}` : ''}</div></div>
    </div>

    <div class="pf-stats">
      <div class="pf-stat"><div class="v">${p.balance}</div><div class="k">${plural(p.balance, 'балл', 'балла', 'баллов')}<br><span>1 балл = 1 ₽</span></div></div>
      <div class="pf-stat"><div class="v">${p.discount_pct ? `${p.discount_pct}%` : '0%'}</div><div class="k">личная скидка<br><span>${p.discount_pct ? 'на все заказы' : `с ${p.tiers[0].at} друзей`}</span></div></div>
      <div class="pf-stat"><div class="v">${p.invited}</div><div class="k">${plural(p.invited, 'друг', 'друга', 'друзей')}<br><span>${p.active} с покупкой</span></div></div>
    </div>

    <div class="pf-links">
      <a class="pf-card pf-size" href="#/orders"><span>${icon('receipt', 20)}</span><span class="tx"><b>Мои заказы</b><small>Статусы и детали</small></span><span>${icon('chevron', 18)}</span></a>
    </div>
    ${inVK && vk.groupId ? `<button class="pf-card pf-size" id="vkMsg">
      <span>${icon('chat', 20)}</span>
      <span class="tx"><b>Уведомления</b><small>Статусы заказов и ответы на отзывы придут сообщением от сообщества</small></span>
      <span class="v">Включить</span>
    </button>` : ''}
    <button class="pf-card pf-size" id="mySize">
      <span>${icon('filter', 20)}</span>
      <span class="tx"><b>Мой размер</b><small>${state.size ? 'Каталог показывает товары в этом размере' : 'Выберите, чтобы видеть только свои размеры'}</small></span>
      <span class="v">${state.size ? esc(state.size) : 'Выбрать'}</span>
    </button>

    <div class="pf-card">
      <div class="pf-title">Баллы: ${p.balance} = ${money(p.balance)}</div>
      <div class="pf-how" style="margin-top:0">
        <div>💸 Обменять на деньги у оператора</div>
        <div>👟 Или потратить как скидку на любую пару при оформлении</div>
      </div>
      ${p.operator_username || (inVK && vk.groupId) ? `<button class="btn light" id="cash" style="margin-top:12px;width:100%" ${p.balance ? '' : 'disabled'}>${icon('chat', 18)} Обменять у оператора</button>` : ''}
    </div>

    <div class="pf-card">
      <div class="pf-title">Ваша ссылка-приглашение</div>
      ${p.link ? `<div class="pf-link" id="link">${esc(p.link)}</div>
        <div class="pf-btns">
          <button class="btn" id="share">${icon('send', 18)} Поделиться</button>
          <button class="btn light" id="copy">Копировать</button>
        </div>
        ${inVK ? `<button class="btn light" id="story" style="margin-top:8px;width:100%">${icon('spark', 18)} В историю ВКонтакте</button>` : ''}` : '<div class="muted small">Ссылка появится, когда бот запустится на сервере.</div>'}
      <div class="pf-how">
        <div><b>1.</b> Друг открывает магазин по вашей ссылке.</div>
        <div><b>2.</b> Он засчитывается вам сразу. ${p.tiers.map((t) => `${t.at} друзей: скидка ${t.discount}%`).join(', ')}.</div>
        <div><b>3.</b> За каждый его полученный заказ вам +${p.points_per_order} баллов.</div>
      </div>
    </div>

    <div class="pf-card">
      <div class="pf-title">Уровни</div>
      ${next ? `<div class="pf-prog"><div class="bar"><i style="width:${pct}%"></i></div>
        <div class="muted small">Ещё ${next.at - p.invited} ${plural(next.at - p.invited, 'друг', 'друга', 'друзей')} до уровня «${esc(next.title)}»</div></div>`
        : '<div class="muted small" style="margin-bottom:10px">Все уровни открыты, спасибо, что вы с нами 👑</div>'}
      ${p.tiers.map((t) => {
        const done = p.invited >= t.at;
        return `<div class="pf-tier ${done ? 'done' : ''}"><span class="c">${done ? icon('check', 16, 'stroke-width="2.6"') : t.at}</span>
          <span><b>${t.at} друзей</b><small>${esc(t.title)}</small></span></div>`;
      }).join('')}
    </div>

    <div class="pf-card">
      <div class="pf-title">Приглашённые друзья <span class="muted">${p.invited}</span></div>
      ${p.friends.length ? p.friends.map((f) => `<div class="pf-row"><span>${esc(f.name)}</span>
        <span class="badge ${f.active ? 'delivered' : ''}">${f.active ? 'есть покупка' : 'ждём покупку'}</span></div>`).join('')
        : '<div class="muted small">Пока никого. Отправьте ссылку друзьям, и они появятся здесь.</div>'}
    </div>

    <div class="pf-card">
      <div class="pf-title">История баллов</div>
      ${p.history.length ? p.history.map((h) => `<div class="pf-row"><span><b>${esc(REASON[h.reason] || h.reason)}</b><small>${esc(h.note || '')} · ${esc(dt(h.created_at))}</small></span>
        <span class="pf-delta ${h.delta > 0 ? 'plus' : ''}">${h.delta > 0 ? '+' : ''}${h.delta}</span></div>`).join('')
        : `<div class="muted small">Баллов пока нет. За каждый полученный заказ друга придёт +${p.points_per_order}.</div>`}
    </div>`;

  $('#mySize').addEventListener('click', () => openSizePicker(() => viewProfile()));
  $('#vkMsg')?.addEventListener('click', async () => {
    if (await vkAllowMessages(true)) { toast('Готово, уведомления включены'); haptic('success'); }
  });
  $('#copy')?.addEventListener('click', async () => {
    if (await copyText(p.link)) { toast('Ссылка скопирована'); haptic('success'); }
    else { const r = document.createRange(); r.selectNodeContents($('#link')); getSelection().removeAllRanges(); getSelection().addRange(r); toast('Выделено, скопируйте вручную'); }
  });
  $('#cash')?.addEventListener('click', () => openOperator(p.operator_username,
    `Здравствуйте! Хочу обменять баллы 103 MARKET на деньги.\nБаланс: ${p.balance} баллов\nМой ID: ${p.user.id < 0 ? `ВК ${-p.user.id}` : p.user.id}${username ? ` (@${username})` : ''}`));
  $('#story')?.addEventListener('click', () => {
    vkSend('VKWebAppShowStoryBox', {
      background_type: 'image',
      url: new URL('/img/welcome.jpg?v=panels', location.origin).href,
      attachment: { text: 'go_to', type: 'url', url: p.link },
    }).catch(() => {});
  });
  $('#share')?.addEventListener('click', () => {
    if (inVK) { vkSend('VKWebAppShare', { link: p.link }).catch(() => {}); return; }
    const url = `https://t.me/share/url?url=${encodeURIComponent(p.link)}&text=${encodeURIComponent(shareText)}`;
    if (inTelegram && tg.openTelegramLink) tg.openTelegramLink(url); else window.open(url, '_blank');
  });
}

export const profileRoutes = [[/^\/profile$/, viewProfile]];
