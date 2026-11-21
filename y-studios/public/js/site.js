// y-studios storefront. Everything here is progressive enhancement: with JS off,
// forms still post and the bag lives at /cart.
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const post = (url, data) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(data) })
    .then(async (r) => ({ status: r.status, ...(await r.json().catch(() => ({}))) }));
  const formData = (f, submitter) => { const d = Object.fromEntries(new FormData(f)); if (submitter && submitter.name) d[submitter.name] = submitter.value; return d; };

  // ----- bag drawer -----
  const drawer = $('#bag');
  let lastFocus = null;
  function renderBag(r) {
    $$('[data-bag-body]').forEach((el) => { el.innerHTML = r.html; });
    $$('[data-bag-count]').forEach((el) => { el.textContent = r.count; el.classList.add('bump'); setTimeout(() => el.classList.remove('bump'), 600); });
  }
  function openBag() {
    if (!drawer) return;
    lastFocus = document.activeElement; drawer.hidden = false; document.body.style.overflow = 'hidden'; $('.drawer-panel', drawer).focus();
  }
  function closeBag() { if (!drawer || drawer.hidden) return; drawer.hidden = true; document.body.style.overflow = ''; if (lastFocus) lastFocus.focus(); }
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-open-bag],[data-close-bag],[data-open-modal],[data-sticky-add]');
    if (!t) return;
    if (t.matches('[data-open-bag]') && drawer && !document.body.classList.contains('is-checkout')) { e.preventDefault(); openBag(); }
    else if (t.matches('[data-close-bag]')) { if (t.tagName !== 'A') e.preventDefault(); closeBag(); }
    else if (t.matches('[data-open-modal]')) { const m = document.getElementById(t.dataset.openModal); if (m && m.showModal) m.showModal(); }
    else if (t.matches('[data-sticky-add]')) { e.preventDefault(); const f = $('[data-add]'); if (f) f.requestSubmit(); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeBag();
    if (e.key === 'Tab' && drawer && !drawer.hidden) { // keep focus inside the open drawer
      const f = $$('a[href],button:not([disabled]),input', $('.drawer-panel', drawer)); if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
  });
  $$('dialog.modal').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m) m.close(); }));

  document.addEventListener('submit', async (e) => {
    const f = e.target;
    if (f.matches('[data-add],[data-qty]')) {
      e.preventDefault();
      const btn = e.submitter; if (btn) btn.setAttribute('aria-busy', 'true');
      const msg = $('[data-msg]', f);
      try {
        const r = await post(f.action, formData(f, e.submitter));
        if (r.html !== undefined) renderBag(r);
        if (msg) msg.textContent = r.ok ? '' : (r.message || '');
        if (f.matches('[data-add]') && r.ok) openBag();
      } catch { f.submit(); }
      if (btn) btn.removeAttribute('aria-busy');
    } else if (f.matches('[data-signup]')) {
      e.preventDefault();
      const msg = $('[data-msg]', f), btn = $('button', f);
      btn.setAttribute('aria-busy', 'true');
      try {
        const r = await post(f.action, formData(f));
        msg.textContent = r.message || (r.ok ? 'done.' : 'something went wrong.'); msg.classList.toggle('err', !r.ok);
        if (r.ok) f.reset();
      } catch { msg.textContent = 'could not reach us. try again.'; msg.classList.add('err'); }
      btn.removeAttribute('aria-busy');
    } else if (f.matches('[data-checkout]')) {
      const b = $('[data-submit]', f); if (b.getAttribute('aria-busy')) return e.preventDefault(); // no double orders
      b.setAttribute('aria-busy', 'true'); b.textContent = 'placing your order…';
    }
  });
  window.addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });

  // ----- product page: show the sticky bar once the main button scrolls away -----
  const sticky = $('[data-sticky]'), mainBtn = $('[data-add] .btn');
  if (sticky && mainBtn && 'IntersectionObserver' in window) new IntersectionObserver(([en]) => sticky.classList.toggle('on', !en.isIntersecting && en.boundingClientRect.top < 0)).observe(mainBtn);

  // ----- lock screen countdown (the date itself is already in the page as text) -----
  const cd = $('[data-countdown]');
  if (cd) {
    const end = new Date(cd.dataset.countdown).getTime(), pad = (n) => String(n).padStart(2, '0');
    const tick = () => {
      const s = Math.max(0, Math.floor((end - Date.now()) / 1000));
      cd.textContent = s ? `${Math.floor(s / 86400)}d ${pad(Math.floor(s / 3600) % 24)}h ${pad(Math.floor(s / 60) % 60)}m ${pad(s % 60)}s` : 'any minute now.';
    };
    tick(); setInterval(tick, 1000);
  }

  // ----- checkout: jump to the first problem -----
  const bad = $('.co-form [aria-invalid="true"]'); if (bad) bad.focus();
})();
