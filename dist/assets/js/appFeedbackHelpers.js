/**
 * appFeedbackHelpers.ts — Standalone UI feedback, theme, toast & modal view helpers.
 * Extracted from src/app.ts (Build 234 Modular Split).
 */

export function applyThemeState(theme) {
  if (theme === 'dark') {
    document.documentElement.setAttribute('data-theme', 'dark');
  } else {
    document.documentElement.removeAttribute('data-theme');
  }
}

export function showToastMessage(container, message, type = 'success') {
  const icons = {
    success: '<path d="M20 6 9 17l-5-5"/>',
    error: '<path d="M18 6 6 18M6 6l12 12"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/>'
  };
  const div = document.createElement('div');
  const t = type === 'error' ? 'error' : type === 'info' ? 'info' : 'success';
  div.className = 'toast toast-' + t;
  div.innerHTML = `<span class="toast-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${icons[t] || icons.success}</svg></span><span class="toast-msg"></span>`;
  const msgEl = div.querySelector('.toast-msg');
  if (msgEl) msgEl.textContent = message;
  if (container) container.appendChild(div);
  setTimeout(() => {
    div.classList.add('toast-leave');
    setTimeout(() => div.remove(), 220);
  }, 2400);
}

let autoCopyToastEl = null;
let autoCopyTimer = null;

export function dismissAutoCopyToast() {
  if (autoCopyTimer) {
    clearTimeout(autoCopyTimer);
    autoCopyTimer = null;
  }
  if (autoCopyToastEl) {
    autoCopyToastEl.remove();
    autoCopyToastEl = null;
  }
}

export function showAutoCopyToast(container, label) {
  dismissAutoCopyToast();
  const div = document.createElement('div');
  div.className = 'toast toast-success toast-auto-copy';
  div.innerHTML =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg><span></span>';
  const spanEl = div.querySelector('span');
  if (spanEl) spanEl.textContent = String(label || 'SKU') + ' Copied Successfully';
  if (container) container.appendChild(div);
  autoCopyToastEl = div;
  autoCopyTimer = setTimeout(() => {
    div.remove();
    if (autoCopyToastEl === div) autoCopyToastEl = null;
    autoCopyTimer = null;
  }, 2000);
}

export function openTeamModalView(teamModal, ev) {
  if (!teamModal) return;
  teamModal.classList.remove('is-closing', 'from-top', 'from-bottom');
  const fromTop =
  ev &&
  ev.currentTarget && (
  ev.currentTarget.id === 'teamRotator' ||
  ev.currentTarget.classList && ev.currentTarget.classList.contains('team-rotator'));
  teamModal.classList.add(fromTop ? 'from-top' : 'from-bottom');
  teamModal.removeAttribute('hidden');
  void teamModal.offsetWidth;
  teamModal.classList.add('open');
}

export function closeTeamModalView(teamModal) {
  if (!teamModal) return false;
  const wasOpen = teamModal.classList.contains('open');
  if (!wasOpen) return false;
  teamModal.classList.add('is-closing');
  teamModal.classList.remove('open');
  setTimeout(() => {
    if (teamModal) {
      teamModal.classList.remove('is-closing', 'from-top', 'from-bottom');
    }
  }, 260);
  return true;
}