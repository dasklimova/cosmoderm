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
  const fillAvatar = (node, u) => {
    node.replaceChildren();
    if (u.photo) { const img = el('img'); img.src = u.photo; img.alt = ''; img.referrerPolicy = 'no-referrer'; img.onerror = () => { node.textContent = initials(u); }; node.append(img); }
    else node.textContent = initials(u);
  };
  const paintWho = (u) => {
    const signedIn = !!(u && !u.isAnonymous);
    document.body.classList.toggle('is-cabinet', signedIn);
    $('[data-intro]').hidden = signedIn;
    $('[data-who-anon]').hidden = signedIn;
    document.querySelectorAll('[data-cabinet]').forEach((n) => { n.hidden = !signedIn; });
    if (!signedIn) return;
    $('[data-who-name]').textContent = (u.name || '').split(' ')[0] || 'у щоденнику';
    document.querySelectorAll('[data-who-fullname]').forEach((n) => { n.textContent = u.name || u.email; });
    $('#p-email').value = u.email;
    fillAvatar($('[data-who-avatar]'), u);
    fillAvatar($('[data-who-avatar-l]'), u);
  };

  /* ---------- Dashboard: only real data, honest empty states ---------- */
  // Plan (course, visit, care) comes from the clinic: users/{uid}/plan/current, read-only.
  // Photos stay on this device (the chat keeps them in localStorage) - the cloud has only count + quality.
  const DAY = 864e5, WEEK = 7 * DAY;
  const ICON = { sun: 'sun', moon: 'moon', calendar: 'calendar', camera: 'camera', list: 'file-check-green' };
  const icon = (name, w = 18) => { const i = el('img'); i.src = `assets/icons/${name}.svg`; i.alt = ''; i.width = w; i.height = w; return i; };
  const badge = (name, mod) => { const b = el('span', `dash-badge${mod ? ` dash-badge--${mod}` : ''}`); b.append(icon(name)); return b; };
  const ms = (t) => (t && t.toDate ? t.toDate().getTime() : t && t.seconds ? t.seconds * 1000 : typeof t === 'string' || typeof t === 'number' ? new Date(t).getTime() : 0);
  const dayStart = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
  const monday = (d) => { const x = dayStart(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
  const DAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'];

  const localPhotos = () => {
    try {
      const msgs = JSON.parse(localStorage.getItem('cosmoderm-chat-v1') || '[]');
      return msgs.filter((m) => m.role === 'user' && m.photos && m.photos.length).flatMap((m) => m.photos);
    } catch { return []; }
  };

  const paintPatient = (plan) => {
    const parts = [];
    if (plan && plan.courseName) parts.push(plan.courseName);
    if (plan && plan.doctor) parts.push(`лікарка ${plan.doctor}`);
    $('[data-course-line]').textContent = parts.length ? parts.join(' · ') : 'Курс складе лікарка на першій консультації';
    $('[data-course-short]').textContent = (plan && plan.courseName) || 'Кабінет пацієнта';
  };

  const paintPhoto = (diary) => {
    const box = $('[data-compare]');
    const photos = localPhotos();
    const withPhotos = diary.filter((e) => e.role === 'user' && e.photos > 0);
    const first = withPhotos.length ? ms(withPhotos[withPhotos.length - 1].createdAt) : 0;
    const weekTag = $('[data-photo-week]');
    if (first) { weekTag.textContent = `Тиждень ${Math.floor((Date.now() - first) / WEEK) + 1}`; weekTag.hidden = false; } else weekTag.hidden = true;
    const fig = (src, cap) => { const f = el('figure'); if (src) { const i = el('img'); i.src = src; i.alt = cap; f.append(i); } else { f.className = 'dash-compare__empty'; f.append(el('span', '', 'Фото цього тижня ще немає')); } f.append(el('figcaption', '', cap)); return f; };
    box.classList.toggle('dash-compare--none', !photos.length);
    // Patient card: the latest own photo as background (it never leaves this device), like in the design.
    const card = $('.dash-patient');
    card.classList.toggle('has-photo', photos.length > 0);
    card.style.backgroundImage = photos.length ? `linear-gradient(180deg, rgba(255,255,255,.94) 0%, rgba(255,255,255,0) 42%, rgba(255,255,255,0) 72%, rgba(28,29,39,.35) 100%), url("${photos[photos.length - 1]}")` : '';
    if (!photos.length) {
      const f = el('figure', 'dash-compare__empty');
      f.append(el('span', '', 'Тут з’явиться ваше перше фото поруч із фото цього тижня. Фото лишаються на цьому телефоні.'));
      box.replaceChildren(f);
    } else if (photos.length === 1) box.replaceChildren(fig(photos[0], 'Перше фото'), fig(null, 'Цей тиждень'));
    else box.replaceChildren(fig(photos[0], 'Перше фото'), fig(photos[photos.length - 1], 'Останнє фото'));
    const q = withPhotos[0] && withPhotos[0].quality;
    $('[data-photo-check]').textContent = !q || !q.light
      ? 'Надішліть фото тижня в AI-щоденник - перевіримо світло й чіткість'
      : q.light === 'good' && q.sharp === 'good' ? 'Світло рівне, кадр чіткий - можна порівнювати'
        : q.light === 'dark' ? 'Темнувато - наступного разу станьте ближче до вікна'
          : q.light === 'bright' ? 'Засвічено - уникайте прямого сонця й спалаху'
            : 'Розмито - тримайте телефон нерухомо й зніміть ще раз';
  };

  const paintCourse = (plan) => {
    const box = $('[data-course]');
    const start = plan && ms(plan.startDate), total = plan && Number(plan.totalWeeks);
    if (!start || !total) {
      box.replaceChildren(el('p', 'dash-muted', 'Курс складе лікарка на першій консультації - тут буде видно, на якому ви тижні.'));
      return;
    }
    const week = Math.max(1, Math.min(total, Math.floor((Date.now() - start) / WEEK) + 1));
    const row = el('div', 'dash-course__row');
    row.append(el('span', 'dash-big', `Тиждень ${week}`), el('span', 'dash-note', `з ${total} · за планом лікарки`));
    const ticks = el('div', 'dash-ticks'); ticks.setAttribute('aria-hidden', 'true');
    const n = 40, on = Math.round((week / total) * n);
    for (let i = 0; i < n; i++) ticks.append(el('i', i < on ? 'is-on' : ''));
    box.replaceChildren(row, ticks);
  };

  const paintVisit = (plan, bookings) => {
    const box = $('[data-visit]'), tagEl = $('[data-visit-tag]');
    const at = plan && ms(plan.nextVisit);
    tagEl.hidden = true;
    if (at && at > Date.now() - DAY) {
      const d = new Date(at);
      box.replaceChildren(el('p', 'dash-big', d.toLocaleString('uk-UA', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })),
        el('p', 'dash-muted', plan.visitNote || 'Консультація в клініці'));
      tagEl.className = 'tag tag--success-soft'; tagEl.textContent = 'Підтверджено'; tagEl.hidden = false;
      return;
    }
    const last = bookings[0];
    if (last && (last.status === 'new' || last.status === 'confirmed')) {
      const [label, cls] = STATUS[last.status];
      box.replaceChildren(el('p', 'dash-big', last.status === 'new' ? 'Чекає дзвінка' : 'Дату погоджено'),
        el('p', 'dash-muted', last.status === 'new' ? 'Адміністраторка передзвонить і погодить дату й час.' : 'Дата й час - у дзвінку від адміністраторки.'));
      tagEl.className = `tag ${cls}`; tagEl.textContent = label; tagEl.hidden = false;
      return;
    }
    const b = el('button', 'btn btn--s btn--secondary', 'Записатися'); b.type = 'button';
    b.addEventListener('click', () => window.CD_BOOKING && window.CD_BOOKING.open('account-visit', b));
    box.replaceChildren(el('p', 'dash-muted', 'Запланованого візиту немає.'), b);
  };

  // care: [{ part: 'Ранок'|'День'|'Вечір', time, title, days: [1..7], icon }]
  const paintPlan = (plan) => {
    const box = $('[data-plan]');
    const care = (plan && Array.isArray(plan.care) ? plan.care : []).filter((c) => c && c.title);
    const mon = monday(Date.now());
    const today = (new Date().getDay() + 6) % 7;
    const extra = [];
    const visit = plan && ms(plan.nextVisit);
    if (visit && visit >= mon.getTime() && visit < mon.getTime() + WEEK) {
      const d = new Date(visit);
      extra.push({ part: d.getHours() < 12 ? 'Ранок' : d.getHours() < 18 ? 'День' : 'Вечір', title: 'Консультація', time: d.toTimeString().slice(0, 5), days: [((d.getDay() + 6) % 7) + 1], icon: 'calendar', mod: 'success' });
    }
    const items = care.concat(extra);
    if (!items.length) {
      box.replaceChildren(el('p', 'dash-muted', 'План з’явиться тут після консультації: лікарка складе його під вашу шкіру - ранок, вечір і процедури.'));
      return;
    }
    const iconFor = (c) => c.icon && ICON[c.icon] ? ICON[c.icon] : c.part === 'Вечір' ? 'moon' : 'sun';
    const sub = (c) => [c.time, c.days && c.days.length === 7 ? 'щодня' : (c.days || []).map((d) => DAYS[d - 1]).join(', ')].filter(Boolean).join(' · ');
    // desktop: week grid
    const grid = el('div', 'dash-week');
    const head = el('div', 'dash-week__days');
    DAYS.forEach((d, i) => { const n = new Date(mon); n.setDate(mon.getDate() + i); head.append(el('span', `dash-week__day${i === today ? ' is-today' : ''}`, `${d} ${n.getDate()}`)); });
    grid.append(head);
    ['Ранок', 'День', 'Вечір'].forEach((part, r) => {
      const rowItems = items.filter((c) => (c.part || 'Ранок') === part);
      if (!rowItems.length) return;
      const label = el('span', 'dash-week__part', part); label.style.gridRow = String(r + 2); grid.append(label);
      rowItems.forEach((c) => {
        const days = (c.days || []).map(Number).filter((d) => d >= 1 && d <= 7).sort((x, y) => x - y);
        // consecutive runs of days become one pill
        let runStart = null;
        days.forEach((d, i) => {
          if (runStart === null) runStart = d;
          if (days[i + 1] !== d + 1) {
            const ev = el('div', `dash-event${d === runStart ? ' dash-event--compact' : ''}`); ev.style.gridRow = String(r + 2); ev.style.gridColumn = `${runStart + 1} / ${d + 2}`;
            if (d === runStart) ev.title = `${c.title} · ${sub(c)}`;
            const t = el('span', 'dash-event__text'); t.append(el('b', '', c.title), el('span', '', sub(c)));
            ev.append(badge(iconFor(c), c.mod), t); grid.append(ev); runStart = null;
          }
        });
      });
    });
    // mobile: day chips + list
    const dayBox = el('div', 'dash-day');
    const chips = el('div', 'dash-day__chips'); const list = el('div', 'dash-day__list');
    const showDay = (i) => {
      chips.querySelectorAll('.dash-day__chip').forEach((c, k) => { c.classList.toggle('is-active', k === i); c.setAttribute('aria-pressed', String(k === i)); });
      const todays = items.filter((c) => (c.days || []).map(Number).includes(i + 1))
        .sort((a, b) => ['Ранок', 'День', 'Вечір'].indexOf(a.part) - ['Ранок', 'День', 'Вечір'].indexOf(b.part));
      list.replaceChildren(...(todays.length ? todays.map((c) => {
        const row = el('div', 'dash-day__item'); const t = el('span', 'dash-event__text');
        t.append(el('b', '', c.title), el('span', '', (c.part || '').toLowerCase()));
        row.append(badge(iconFor(c), c.mod), t, el('span', 'dash-day__time', c.time || '')); return row;
      }) : [el('p', 'dash-muted', 'На цей день у плані нічого немає.')]));
    };
    DAYS.forEach((d, i) => { const n = new Date(mon); n.setDate(mon.getDate() + i); const b = el('button', 'dash-day__chip'); b.type = 'button'; b.append(el('small', '', d), document.createTextNode(String(n.getDate()))); b.addEventListener('click', () => showDay(i)); chips.append(b); });
    dayBox.append(chips, list); showDay(today);
    box.replaceChildren(grid, dayBox);
  };

  const tile = (title, iconName, mod, value, subNode, bars, barsMod) => {
    const t = el('section', 'dash-card dash-tile');
    const h = el('div', 'dash-tile__head'); h.append(el('span', '', title), badge(iconName, mod));
    const row = el('div', 'dash-tile__row'); row.append(el('span', 'dash-big', value));
    if (bars) { const b = el('span', `dash-bars${barsMod ? ` dash-bars--${barsMod}` : ''}`); b.setAttribute('aria-hidden', 'true'); const max = Math.max(1, ...bars); bars.forEach((v) => { const i = el('i', v ? '' : 'is-low'); i.style.height = `${v ? Math.max(8, Math.round((v / max) * 28)) : 8}px`; b.append(i); }); row.append(b); }
    t.append(h, row, subNode);
    return t;
  };

  const paintTiles = (diary, chats, bookings) => {
    const now = Date.now();
    const mine = diary.filter((e) => e.role === 'user');
    // photo weeks: last 6 weeks, was there a photo?
    const weeks = Array.from({ length: 6 }, (_, k) => mine.some((e) => e.photos > 0 && now - ms(e.createdAt) >= (5 - k) * WEEK && now - ms(e.createdAt) < (6 - k) * WEEK) ? 1 : 0);
    const photoWeeks = weeks.reduce((a, b) => a + b, 0);
    // entries per day, last 7 days
    const days = Array.from({ length: 7 }, (_, k) => { const from = dayStart(now - (6 - k) * DAY).getTime(); return mine.filter((e) => ms(e.createdAt) >= from && ms(e.createdAt) < from + DAY).length; });
    const week = days.reduce((a, b) => a + b, 0);
    const last = bookings[0];
    const reqSub = last ? (() => { const [label, cls] = STATUS[last.status] || STATUS.new; return el('span', `tag ${cls}`, label); })() : el('span', 'dash-tile__sub', 'Заявок ще немає');
    $('[data-tiles]').replaceChildren(
      tile('Фото тижня', 'camera', 'success', `${photoWeeks} з 6`, el('span', 'dash-tile__sub', 'тижнів із фото'), weeks, 'success'),
      tile('Записи в щоденнику', 'file-check-green', '', String(week), el('span', 'dash-tile__sub', 'за останні 7 днів'), days),
      tile('Питання лікарці', 'message', '', String(mine.length), el('span', 'dash-tile__sub', `у ${chats.length} ${plural(chats.length, 'розмові', 'розмовах', 'розмовах')}`)),
      tile('Заявки', 'calendar', 'attention', String(bookings.length), reqSub),
    );
  };

  const paintDashboard = async (chats, bookings) => {
    const [plan, diary] = await Promise.all([store.plan.get(), store.diary.list(200)]);
    paintPatient(plan); paintPhoto(diary); paintCourse(plan); paintVisit(plan, bookings); paintPlan(plan); paintTiles(diary, chats, bookings);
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
      if (u && !u.isAnonymous) await paintDashboard(chats, bookings);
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
  let current = null;
  // A booking made right here (dashboard buttons) shows up at once.
  window.addEventListener('cd:booking-success', () => { if (current) setTimeout(() => loadAll(current), 800); });
  window.addEventListener('cd:user', (e) => {
    current = e.detail;
    if (!e.detail) { showState('Щоденник зараз недоступний. Перевірте інтернет і оновіть сторінку.'); return; }
    loadAll(e.detail);
  });
})();
