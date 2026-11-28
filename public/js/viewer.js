// Full-screen photo viewer.
// Swipe between photos, pinch or double-tap to zoom, drag a zoomed photo, swipe down or ✕ to close.
import { esc, icon, $, $$ } from './lib.js';

window.addEventListener('hashchange', () => $$('.pv').forEach((x) => x.remove()));

export function photoViewer(photos, start = 0) {
  photos = (photos || []).filter(Boolean);
  if (!photos.length) return;
  start = Math.max(0, Math.min(photos.length - 1, start));
  const w = document.createElement('div');
  w.className = 'pv';
  w.innerHTML = `<div class="pv-track">${photos.map((s) => `<div class="pv-slide"><img src="${esc(s)}" alt="" draggable="false"></div>`).join('')}</div>
    ${photos.length > 1 ? `<span class="pv-count">${start + 1} / ${photos.length}</span>` : ''}
    <button class="pv-x" aria-label="Закрыть">${icon('x', 22)}</button>
    <div class="pv-hint">Два пальца или двойное нажатие, чтобы увеличить</div>`;
  document.body.appendChild(w);
  document.documentElement.classList.add('pv-open');
  const track = $('.pv-track', w);
  const count = $('.pv-count', w);
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const close = () => {
    w.remove();
    document.documentElement.classList.remove('pv-open');
    document.removeEventListener('keydown', onKey);
  };
  document.addEventListener('keydown', onKey);
  $('.pv-x', w).addEventListener('click', close);
  requestAnimationFrame(() => { track.scrollLeft = start * track.clientWidth; });
  const cur = () => Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
  setTimeout(() => $('.pv-hint', w)?.classList.add('gone'), 2200);

  // zoom state of the current photo
  let z = 1, x = 0, y = 0, el = null;
  const apply = (anim) => {
    if (!el) return;
    el.style.transition = anim ? 'transform .2s ease' : 'none';
    el.style.transform = `translate(${x}px, ${y}px) scale(${z})`;
    w.classList.toggle('zoomed', z > 1.01);
  };
  const clamp = () => {
    if (!el) return;
    const r = el.getBoundingClientRect();
    const bw = r.width / z, bh = r.height / z;              // size at scale 1
    const vw = w.clientWidth, vh = w.clientHeight;
    const mx = Math.max(0, (bw * z - vw) / 2), my = Math.max(0, (bh * z - vh) / 2);
    x = Math.max(-mx, Math.min(mx, x)); y = Math.max(-my, Math.min(my, y));
  };
  const reset = (anim = true) => { z = 1; x = 0; y = 0; apply(anim); };
  const pick = () => {
    const img = $$('.pv-slide img', w)[cur()];
    if (img !== el) { if (el) reset(false); el = img; }
  };
  // zoom to nz keeping the point (cx, cy) on screen under the finger
  const zoomAt = (nz, cx, cy) => {
    const ox = cx - w.clientWidth / 2, oy = cy - w.clientHeight / 2;
    const k = nz / z;
    x = ox - (ox - x) * k; y = oy - (oy - y) * k; z = nz;
    clamp();
  };
  const toggleZoom = (cx, cy) => { pick(); if (z > 1.01) reset(); else { zoomAt(2.5, cx, cy); apply(true); } };

  track.addEventListener('scroll', () => {
    if (count) count.textContent = `${cur() + 1} / ${photos.length}`;
    if (z > 1.01 && el && $$('.pv-slide img', w)[cur()] !== el) reset(false);
  }, { passive: true });

  let pinch = null, pan = null, down = null, lastTap = 0;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const mid = (t) => [(t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2];
  w.addEventListener('touchstart', (e) => {
    if (e.target.closest('.pv-x')) return;
    pick();
    const t = e.touches;
    if (t.length === 2) {
      pinch = { d: dist(t), z, x, y, m: mid(t) }; pan = null; down = null;
    } else if (t.length === 1) {
      const now = Date.now();
      if (now - lastTap < 280) {
        e.preventDefault();
        toggleZoom(t[0].clientX, t[0].clientY);
        lastTap = 0; pan = null; down = null; return;
      }
      lastTap = now;
      if (z > 1.01) pan = { sx: t[0].clientX, sy: t[0].clientY, x, y };
      else down = { sx: t[0].clientX, sy: t[0].clientY, dy: 0 };
    }
  }, { passive: false });
  w.addEventListener('touchmove', (e) => {
    const t = e.touches;
    if (pinch && t.length === 2) {
      e.preventDefault();
      z = pinch.z; x = pinch.x; y = pinch.y;
      zoomAt(Math.max(1, Math.min(5, pinch.z * (dist(t) / pinch.d))), pinch.m[0], pinch.m[1]);
      const m = mid(t); x += m[0] - pinch.m[0]; y += m[1] - pinch.m[1]; clamp();
      apply(false);
    } else if (pan && t.length === 1) {
      e.preventDefault();
      x = pan.x + t[0].clientX - pan.sx; y = pan.y + t[0].clientY - pan.sy; clamp(); apply(false);
    } else if (down && t.length === 1) {
      const dx = t[0].clientX - down.sx, dy = t[0].clientY - down.sy;
      if (down.dy || (dy > 14 && dy > Math.abs(dx) * 1.5)) { // swipe down to close
        e.preventDefault(); down.dy = Math.max(0, dy);
        w.style.background = `rgba(0,0,0,${Math.max(0.3, 0.96 - down.dy / 500)})`;
        if (el) { el.style.transition = 'none'; el.style.transform = `translateY(${down.dy}px)`; }
      }
    }
  }, { passive: false });
  w.addEventListener('touchend', (e) => {
    if (pinch && e.touches.length < 2) { pinch = null; if (z < 1.05) reset(); }
    if (pan && !e.touches.length) pan = null;
    if (down && !e.touches.length) {
      if (down.dy > 110) close();
      else if (down.dy) { w.style.background = ''; if (el) { el.style.transition = 'transform .2s ease'; el.style.transform = ''; } }
      down = null;
    }
  });

  // computer: double click or wheel to zoom, drag to move
  w.addEventListener('dblclick', (e) => { if (!e.target.closest('.pv-x')) toggleZoom(e.clientX, e.clientY); });
  w.addEventListener('wheel', (e) => {
    if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    e.preventDefault(); pick();
    zoomAt(Math.max(1, Math.min(5, z * (e.deltaY < 0 ? 1.15 : 1 / 1.15))), e.clientX, e.clientY); apply(false);
  }, { passive: false });
  let drag = null;
  w.addEventListener('mousedown', (e) => { if (z > 1.01) { drag = { sx: e.clientX, sy: e.clientY, x, y }; e.preventDefault(); } });
  w.addEventListener('mousemove', (e) => { if (drag) { x = drag.x + e.clientX - drag.sx; y = drag.y + e.clientY - drag.sy; clamp(); apply(false); } });
  w.addEventListener('mouseup', () => { drag = null; });
  w.addEventListener('mouseleave', () => { drag = null; });
}
