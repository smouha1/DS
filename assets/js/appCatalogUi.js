/* appCatalogUi.ts — session auth banner */
export function wireCatalogAndSessionUi() {
  function setSessionBanner(visible, text) {
    const el = document.getElementById('sessionAuthBanner');
    if (!el) return;
    if (!visible) {
      el.classList.remove('is-visible');
      el.textContent = '';
      return;
    }
    el.textContent =
    text ||
    'DMart session needs refresh — open the branch inventory page on the PC with the extension.';
    el.classList.add('is-visible');
  }

  window.addEventListener('smouha:session-auth-required', (ev) => {
    const msg = ev && ev.detail && ev.detail.message;
    setSessionBanner(true, msg);
  });
  window.addEventListener('smouha:session-auth-ok', () => setSessionBanner(false));
}