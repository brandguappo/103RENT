// Comments under a product: questions and talk, separate from reviews.
import { api, esc, icon, toast, haptic, confirmDialog, $, $$ } from './lib.js';

const when = (iso) => {
  const d = new Date(String(iso).replace(' ', 'T') + 'Z');
  const s = (Date.now() - d) / 1000;
  if (s < 60) return 'только что';
  if (s < 3600) return `${Math.floor(s / 60)} мин назад`;
  if (s < 86400) return `${Math.floor(s / 3600)} ч назад`;
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
};
const avatar = (a) => {
  if (a.staff) return '<span class="rv-av sm pc-staff">103</span>';
  const ini = a.name.replace('@', '').split(' ').map((w) => w[0] || '').join('').slice(0, 2).toUpperCase();
  return `<span class="rv-av sm">${a.photo_url ? `<img src="${esc(a.photo_url)}" alt="">` : esc(ini)}</span>`;
};
const plural = (n) => (n % 10 === 1 && n % 100 !== 11 ? 'комментарий' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'комментария' : 'комментариев');

export async function productComments(el, p) {
  if (!el) return;
  let list = [];
  let replyTo = null;
  let open = false;
  el.innerHTML = `<div class="divider"></div>
    <div class="rv-pp-h"><h2>Комментарии <span class="muted" id="pcN"></span></h2></div>
    <div id="pcList"></div>
    <div class="pc-form">
      <div class="pc-reply" id="pcReply" hidden></div>
      <div class="pc-in"><textarea class="textarea" id="pcText" rows="1" maxlength="1000" placeholder="Вопрос или мнение…"></textarea>
      <button class="btn" id="pcSend" aria-label="Отправить">${icon('send', 19)}</button></div>
    </div>`;
  const render = () => {
    $('#pcN', el).textContent = list.length || '';
    const shown = open || list.length <= 5 ? list : list.slice(-5);
    $('#pcList', el).innerHTML = (shown.length < list.length ? `<button class="pc-more" id="pcMore">Показать ещё ${list.length - shown.length} ${plural(list.length - shown.length)}</button>` : '')
      + (shown.length ? shown.map((c) => `<div class="rv-c pc-c ${c.author.staff ? 'staff' : ''}">${avatar(c.author)}
        <div><div class="rv-c-h"><b>${esc(c.author.name)}</b>${c.author.staff ? '<em class="pc-badge">магазин</em>' : ''}<span>${esc(when(c.created_at))}</span>
          ${c.can_delete ? `<button class="rv-c-x" data-del="${c.id}" aria-label="Удалить">${icon('trash', 15)}</button>` : ''}</div>
        ${c.reply_to ? `<div class="pc-to">${icon('back', 12)} ${esc(c.reply_to.name)}</div>` : ''}
        <div class="rv-c-t">${esc(c.text)}</div>
        <button class="pc-ans" data-ans="${c.id}">Ответить</button></div></div>`).join('')
        : '<div class="muted small" style="margin:-2px 0 10px">Комментариев пока нет. Спросите про размер, наличие или посадку, ответим здесь.</div>');
    $('#pcMore', el)?.addEventListener('click', () => { open = true; render(); });
    $$('[data-del]', el).forEach((b) => b.addEventListener('click', async () => {
      if (!(await confirmDialog('Удалить комментарий?'))) return;
      try { await api(`/product-comments/${b.dataset.del}`, { method: 'DELETE' }); list = list.filter((c) => c.id !== Number(b.dataset.del)); render(); } catch (e) { toast(e.message); }
    }));
    $$('[data-ans]', el).forEach((b) => b.addEventListener('click', () => {
      const c = list.find((x) => x.id === Number(b.dataset.ans));
      replyTo = c;
      $('#pcReply', el).hidden = false;
      $('#pcReply', el).innerHTML = `<span>Ответ для <b>${esc(c.author.name)}</b></span><button id="pcRx" aria-label="Отменить">${icon('x', 15)}</button>`;
      $('#pcRx', el).addEventListener('click', () => { replyTo = null; $('#pcReply', el).hidden = true; });
      $('#pcText', el).focus();
    }));
  };
  try { list = await api(`/products/${p.id}/comments`); } catch { list = []; }
  render();
  const ta = $('#pcText', el);
  ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(120, ta.scrollHeight)}px`; });
  $('#pcSend', el).addEventListener('click', async () => {
    const text = ta.value.trim();
    if (!text) { ta.focus(); return; }
    $('#pcSend', el).disabled = true;
    try {
      list = await api(`/products/${p.id}/comments`, { method: 'POST', body: { text, reply_to: replyTo?.id || null } });
      ta.value = ''; ta.style.height = ''; replyTo = null; $('#pcReply', el).hidden = true;
      open = true; haptic('success'); render();
    } catch (e) { toast(e.message); }
    $('#pcSend', el).disabled = false;
  });
}
