// DermaLens - «Мій щоденник» (account.html).
// Reads and updates the patient's data in Firestore through window.CD_STORE (firebase.js):
//   profile  users/{uid}               read + update (name, phone)
//   chats    users/{uid}/chats         read - each opens chat.html?chat=ID
//   bookings bookings where uid == me  read - status is set by the clinic
// Without sign-in: «Увійдіть у мій щоденник» + chats and bookings of this device.
// After Google sign-in: the patient cabinet (photo of the week, questions, care plan, contacts) and «Вийти».
(() => {
  const store = window.CD_STORE;
  const $ = (s) => document.querySelector(s);
  const state = $('[data-state]');
  const content = $('[data-content]');
  const track = (event, data = {}) => { (window.dataLayer = window.dataLayer || []).push({ event, ...data }); };

  const showState = (text) => { state.textContent = text; state.hidden = false; content.hidden = true; };

  if (!store || !window.COSMODERM_FIREBASE) {
    showState('Щоденник зараз недоступний: хмарне збереження не підключено. AI-щоденник працює в цьому браузері.');
    return;
  }

  /* ---------- Formatting ---------- */
  const toDate = (t) => (t && t.toDate ? t.toDate() : null);
  const fmt = (t) => {
    const d = toDate(t);
    if (!d) return 'щойно';
    return d.toLocaleString('uk-UA', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  };
  const plural = (n, one, few, many) => {
    const m10 = n % 10, m100 = n % 100;
    return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
  };
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const STATUS = {
    new: ['Нова - чекає дзвінка', 'tag--accent-soft'],
    confirmed: ['Підтверджено', 'tag--success-soft'],
    done: ['Консультація відбулась', 'tag--success-soft'],
    cancelled: ['Скасовано', 'tag--attention-soft'],
  };
  const TIME = { Зранку: 'зранку', Вдень: 'вдень', Ввечері: 'ввечері' };

  /* ---------- Who is signed in: login card or patient cabinet ---------- */
  const initials = (u) => (u.name || u.email || '?').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const paintWho = (u) => {
    const signedIn = !!(u && !u.isAnonymous);
    $('[data-intro]').hidden = signedIn;
    $('[data-cabinet-head]').hidden = !signedIn;
    $('[data-who-anon]').hidden = signedIn;
    document.querySelectorAll('[data-cabinet]').forEach((n) => { n.hidden = !signedIn; });
    if (!signedIn) return;
    $('[data-who-name]').textContent = (u.name || '').split(' ')[0] || 'у щоденнику';
    $('[data-who-email]').textContent = u.email;
    $('#p-email').value = u.email;
    const av = $('[data-who-avatar]');
    av.replaceChildren();
    if (u.photo) { const img = el('img'); img.src = u.photo; img.alt = ''; img.referrerPolicy = 'no-referrer'; img.onerror = () => { av.textContent = initials(u); }; av.append(img); }
    else av.textContent = initials(u);
  };

  /* ---------- Profile (read + update) ---------- */
  const form = $('[data-profile]');
  const nameInput = $('#p-name');
  const phoneInput = $('#p-phone');
  const statusEl = $('[data-profile-status]');
  const saveBtn = $('[data-profile-save]');
  const digits = () => phoneInput.value.replace(/\D/g, '').replace(/^380/, '');
  const phoneOk = () => !digits().length || digits().length === 9;
  phoneInput.addEventListener('focus', () => { if (!phoneInput.value) phoneInput.value = '+380 '; });
  phoneInput.addEventListener('input', () => {
    const d = digits().slice(0, 9);
    phoneInput.value = '+380 ' + [d.slice(0, 2), d.slice(2, 5), d.slice(5, 7), d.slice(7, 9)].filter(Boolean).join(' ');
    if (phoneOk()) $('#field-p-phone').classList.remove('has-error');
    statusEl.textContent = '';
  });
  phoneInput.addEventListener('blur', () => {
    if (phoneInput.value.trim() === '+380') phoneInput.value = '';
    $('#field-p-phone').classList.toggle('has-error', !phoneOk());
  });
  nameInput.addEventListener('input', () => { statusEl.textContent = ''; });

  const fillProfile = (p) => {
    nameInput.value = (p && p.name) || '';
    phoneInput.value = (p && p.phone) || '';
    statusEl.textContent = p && p.updatedAt ? `Оновлено ${fmt(p.updatedAt)}` : '';
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!phoneOk()) { $('#field-p-phone').classList.add('has-error'); phoneInput.focus(); return; }
    saveBtn.disabled = true;
    statusEl.textContent = 'Зберігаємо…';
    try {
      await store.profile.save({ name: nameInput.value, phone: digits().length === 9 ? phoneInput.value : '' });
      const p = await store.profile.get();
      fillProfile(p);
      statusEl.textContent = 'Збережено';
      track('profile_update');
    } catch (err) {
      statusEl.textContent = 'Не вдалося зберегти. Спробуйте ще раз.';
      console.warn('[DermaLens] profile', err && (err.code || err.message));
    } finally { saveBtn.disabled = false; }
  });

  /* ---------- Chats + bookings (read) ---------- */
  const paintChats = (chats) => {
    const list = $('[data-chats]');
    list.replaceChildren(...chats.map((c) => {
      const li = el('li');
      const a = el('a', 'account-row');
      a.href = `chat.html?chat=${encodeURIComponent(c.id)}`;
      const body = el('span', 'account-row__body');
      body.append(el('span', 'account-row__title', c.title || 'Розмова'));
      const n = c.messageCount || 0;
      body.append(el('span', 'account-row__meta', `${fmt(c.lastMessageAt)} · ${n} ${plural(n, 'питання', 'питання', 'питань')}`));
      if (c.lastText && c.lastText !== c.title) body.append(el('span', 'account-row__last', c.lastText));
      a.append(body);
      if (c.urgent) a.append(el('span', 'tag tag--attention-soft', 'Терміново'));
      const arrow = el('img', 'account-row__arrow'); arrow.src = 'assets/icons/arrow-right.svg'; arrow.alt = ''; arrow.width = 16; arrow.height = 16;
      a.append(arrow);
      li.append(a);
      return li;
    }));
    $('[data-chats-empty]').hidden = chats.length > 0;
  };

  const paintBookings = (bookings) => {
    const list = $('[data-bookings]');
    list.replaceChildren(...bookings.map((b) => {
      const li = el('li', 'account-row account-row--static');
      const body = el('span', 'account-row__body');
      body.append(el('span', 'account-row__title', `${b.reason || 'Консультація'}${b.source && b.source.startsWith('chat') ? ' · з AI-щоденника' : ''}`));
      body.append(el('span', 'account-row__meta', `Заявка від ${fmt(b.createdAt)} · дзвінок ${TIME[b.time] || b.time || ''}`));
      const [label, cls] = STATUS[b.status] || STATUS.new;
      li.append(body, el('span', `tag ${cls}`, label));
      return li;
    }));
    $('[data-bookings-empty]').hidden = bookings.length > 0;
  };

  let loading = 0;
  const loadAll = async (u) => {
    const run = ++loading;
    paintWho(u);
    try {
      const [profile, chats, bookings] = await Promise.all([store.profile.get(), store.chats.list(), store.booking.listMine()]);
      if (run !== loading) return; // a newer sign-in state replaced this one
      fillProfile(profile);
      paintChats(chats);
      paintBookings(bookings);
      state.hidden = true;
      content.hidden = false;
    } catch (err) {
      console.warn('[DermaLens] account', err && (err.code || err.message));
      showState('Не вдалося завантажити щоденник. Перевірте інтернет і оновіть сторінку.');
    }
  };

  $('[data-sign-out]').addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try { await store.auth.signOut(); track('auth_sign_out'); }
    finally { e.currentTarget.disabled = false; }
  });

  // account-ui.js tells us who is signed in - on load and after every sign-in / sign-out.
  window.addEventListener('cd:user', (e) => {
    if (!e.detail) { showState('Щоденник зараз недоступний. Перевірте інтернет і оновіть сторінку.'); return; }
    loadAll(e.detail);
  });
})();
