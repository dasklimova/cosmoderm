// CosmoDerm - sign-in controls in the header (chat.html, account.html).
// Needs firebase.js (window.CD_STORE). Fills:
//   [data-diary-link]  «Мій щоденник» - shown whenever Firebase is on
//   [data-sign-in]     «Увійти з Google» - shown while the visitor is anonymous
//   [data-avatar]      Google photo or initials - shown after sign-in
// Emits 'cd:user' on window with the user summary, so pages can react.
(() => {
  const store = window.CD_STORE;
  if (!store) return;
  const $ = (s) => document.querySelector(s);
  const diaryLink = $('[data-diary-link]');
  const signInBtn = $('[data-sign-in]');
  const avatar = $('[data-avatar]');
  const track = (event, data = {}) => { (window.dataLayer = window.dataLayer || []).push({ event, ...data }); };

  const initials = (u) => (u.name || u.email || '?').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

  const paint = (u) => {
    const on = store.mode === 'cloud' && !!u;
    const signedIn = on && !u.isAnonymous;
    if (diaryLink) diaryLink.hidden = !on || signedIn;
    if (signInBtn) signInBtn.hidden = !on || signedIn;
    if (avatar) {
      avatar.hidden = !signedIn;
      if (signedIn) {
        avatar.replaceChildren();
        if (u.photo) {
          const img = document.createElement('img');
          img.src = u.photo; img.alt = ''; img.referrerPolicy = 'no-referrer'; img.width = 40; img.height = 40;
          img.onerror = () => { avatar.textContent = initials(u); };
          avatar.append(img);
        } else avatar.textContent = initials(u);
        avatar.setAttribute('aria-label', `Мій щоденник - ${u.name || u.email}`);
        avatar.title = u.email || u.name || '';
      }
    }
    window.dispatchEvent(new CustomEvent('cd:user', { detail: on ? u : null }));
  };

  // Shared by every «Увійти» on the page.
  window.CD_SIGN_IN = async (source = 'header') => {
    track('auth_sign_in_start', { source });
    try {
      const u = await store.auth.signInWithGoogle();
      track('auth_sign_in_success', { source });
      return u;
    } catch (e) {
      const code = e && e.code;
      track('auth_sign_in_error', { source, code: code || String(e) });
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return null;
      const msg = code === 'auth/popup-blocked'
        ? 'Браузер заблокував вікно входу. Дозвольте спливні вікна для цього сайту й спробуйте ще раз.'
        : code === 'auth/operation-not-allowed'
          ? 'Вхід через Google ще не увімкнено. Спробуйте пізніше.'
          : 'Не вдалося увійти. Перевірте інтернет і спробуйте ще раз.';
      alert(msg);
      return null;
    }
  };

  if (signInBtn) signInBtn.addEventListener('click', () => window.CD_SIGN_IN(signInBtn.dataset.signIn || 'header'));
  store.auth.onChange(paint);
})();
