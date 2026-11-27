(() => {
  'use strict';
  document.addEventListener('submit', (e) => { const q = e.target.dataset.confirm; if (q && !confirm(q)) e.preventDefault(); });
  document.addEventListener('change', (e) => { if (e.target.matches('[data-autosubmit]')) e.target.form.submit(); });
  const input = document.querySelector('[data-upload]');
  if (!input) return;
  const msg = document.querySelector('[data-upload-msg]');
  input.addEventListener('change', async () => {
    let done = 0; const errors = [];
    for (const file of input.files) {
      msg.textContent = `uploading ${done + 1} of ${input.files.length}…`;
      try {
        const r = await fetch(input.dataset.upload, { method: 'POST', headers: { 'Content-Type': file.type }, body: file });
        const j = await r.json().catch(() => ({}));
        if (j.ok) done += 1; else errors.push(`${file.name}: ${j.message || 'failed'}`);
      } catch { errors.push(`${file.name}: upload failed`); }
    }
    if (errors.length) msg.textContent = errors.join(' · '); else location.reload();
  });
})();
