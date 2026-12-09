// DermaLens - sign-in controls in the header (chat.html, account.html).
// Needs firebase.js (window.CD_STORE). Fills:
//   [data-sign-in]     «Увійти в мій щоденник» (Google) - shown while the visitor is anonymous;
//                      a header button opens «Мій щоденник» (account.html) after sign-in
//   [data-diary-link]  plain link to «Мій щоденник» - only when cloud sign-in is unavailable
//   nav.cabinet-nav     «Кабінет · AI-щоденник · Мої заявки · Розмови» - added to the header of every
//                       page after Google sign-in, removed after sign-out
//   [data-avatar]      Google photo or initials - shown after sign-in
// Emits 'cd:user' on window with the user summary, so pages can react.
(() => {
  const store = window.CD_STORE;
  if (!store) return;
  const $ = (s) => document.querySelector(s);
  const diaryLink = $('[data-diary-link]');
  const signInBtns = [...document.querySelectorAll('[data-sign-in]')];
  const avatar = $('[data-avatar]');
  const track = (event, data = {}) => { (window.dataLayer = window.dataLayer || []).push({ event, ...data }); };

  const initials = (u) => (u.name || u.email || '?').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

  // Cabinet navigation in the header - same on every page once the patient is signed in.
  const NAV = [['Кабінет', 'account.html', /account\.html$/], ['AI-щоденник', 'chat.html', /chat\.html$/],
    ['Мої заявки', 'account.html#bookings'], ['Розмови', 'account.html#chats']];
  const paintNav = (show) => {
    const header = document.querySelector('.site-header');
    if (!header) return;
    let nav = header.querySelector('.cabinet-nav');
    header.classList.toggle('has-nav', show);
    if (!show) { if (nav) nav.remove(); return; }
    if (nav) return;
    nav = document.createElement('nav');
    nav.className = 'cabinet-nav';
    nav.setAttribute('aria-label', 'Кабінет пацієнта');
    for (const [label, href, here] of NAV) {
      const a = document.createElement('a');
      a.className = 'cabinet-nav__item';
      a.href = href; a.textContent = label;
      if (here && here.test(location.pathname)) { a.classList.add('is-active'); a.setAttribute('aria-current', 'page'); }
      nav.append(a);
    }
    const logo = header.querySelector('.logo');
    if (logo) logo.after(nav); else header.prepend(nav);
  };

  const paint = (u) => {
    const on = store.mode === 'cloud' && !!u;
    const signedIn = on && !u.isAnonymous;
    if (diaryLink) diaryLink.hidden = on;
    paintNav(signedIn);
    signInBtns.forEach((b) => { b.hidden = !on || signedIn; });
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

  const onAccount = /account\.html$/.test(location.pathname);
  signInBtns.forEach((b) => b.addEventListener('click', async () => {
    const u = await window.CD_SIGN_IN(b.dataset.signIn || 'header');
    // One entry point: from the header, a successful sign-in opens the patient cabinet.
    if (u && !onAccount && /header/.test(b.dataset.signIn || '')) location.href = 'account.html';
  }));
  store.auth.onChange(paint);
})();
