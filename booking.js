// DermaLens - booking dialog, shared by index.html and chat.html (Guideline §4).
// Injects <dialog id="booking"> if the page has none, wires [data-booking] buttons and ?book=… deep links,
// exposes window.CD_BOOKING.open(source, trigger) and fires 'cd:booking-success' on window.
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const track = (event, data = {}) => {
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({ event, ...data });
  };

  if (!$('#booking')) document.body.insertAdjacentHTML('beforeend', `
<dialog class="booking" id="booking" aria-labelledby="booking-title">
  <div class="booking-panel">
    <span class="drag-handle" aria-hidden="true"></span>

    <form id="booking-form" novalidate>
      <div class="booking-step">
        <div class="booking-head">
          <div>
            <h2 class="booking-title" id="booking-title">Запис на консультацію</h2>
            <p class="booking-sub">Залиште контакти - адміністраторка зателефонує й підбере зручний час.</p>
          </div>
          <button class="icon-btn" type="button" data-close aria-label="Закрити"><img src="assets/icons/close.svg" width="20" height="20" alt=""></button>
        </div>

        <div class="field" id="field-name">
          <label class="field__label" for="name">Ім'я</label>
          <input class="field__input" id="name" name="name" type="text" autocomplete="given-name" placeholder="Як до вас звертатися" required aria-describedby="name-error">
          <p class="field__error" id="name-error">Вкажіть, як до вас звертатися</p>
        </div>

        <div class="field" id="field-phone">
          <label class="field__label" for="phone">Телефон</label>
          <input class="field__input" id="phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="+380 __ ___ __ __" required aria-describedby="phone-error">
          <p class="field__error" id="phone-error">Перевірте номер: потрібно 9 цифр після +380</p>
        </div>

        <fieldset class="field">
          <legend class="field__label">Що турбує?</legend>
          <div class="choices" style="margin-top:8px">
            <label class="choice"><input type="radio" name="reason" value="Акне" checked><span>Акне</span></label>
            <label class="choice"><input type="radio" name="reason" value="Розацеа"><span>Розацеа</span></label>
            <label class="choice"><input type="radio" name="reason" value="Пігментація"><span>Пігментація</span></label>
            <label class="choice"><input type="radio" name="reason" value="Інше"><span>Інше</span></label>
          </div>
        </fieldset>

        <fieldset class="field">
          <legend class="field__label">Коли зручно прийняти дзвінок?</legend>
          <div class="choices" style="margin-top:8px">
            <label class="choice"><input type="radio" name="time" value="Зранку"><span>Ранок</span></label>
            <label class="choice"><input type="radio" name="time" value="Вдень" checked><span>День</span></label>
            <label class="choice"><input type="radio" name="time" value="Ввечері"><span>Вечір</span></label>
          </div>
        </fieldset>

        <label class="checkbox">
          <input type="checkbox" name="consent" id="consent" required>
          <span class="checkbox__box"><img src="assets/icons/check-white.svg" width="14" height="14" alt=""></span>
          Погоджуюся на обробку персональних даних для запису
        </label>

        <p class="form-error" id="form-error" role="alert" hidden>Не вдалося надіслати. Спробуйте ще раз або напишіть нам в Instagram.</p>

        <button class="btn btn--m btn--primary btn--block" type="submit" id="submit-btn" disabled>
          <span class="submit-label">Надіслати заявку</span><img src="assets/icons/arrow-right-white.svg" width="16" height="16" alt="">
        </button>
        <a class="booking-alt" href="https://instagram.com/cosmodermlviv" target="_blank" rel="noopener">Або напишіть нам в Instagram @cosmodermlviv</a>
      </div>
    </form>

    <div class="booking-success" id="booking-success" hidden>
      <div style="display:flex;flex-direction:column;gap:24px">
        <div class="booking-head">
          <span class="success-icon"><img src="assets/icons/check-green.svg" width="32" height="32" alt=""></span>
          <button class="icon-btn" type="button" data-close aria-label="Закрити"><img src="assets/icons/close.svg" width="20" height="20" alt=""></button>
        </div>
        <h2 class="success-title" tabindex="-1" id="success-title">Заявку надіслано</h2>
        <p class="booking-sub" style="margin:0">Адміністраторка DermaLens зателефонує вам у робочий час клініки, щоб підтвердити дату й час консультації. Статус заявки видно в «Мій щоденник».</p>
        <dl class="summary">
          <div><dt>Ім'я</dt><dd data-sum="name"></dd></div>
          <div><dt>Телефон</dt><dd data-sum="phone"></dd></div>
          <div><dt>Що турбує</dt><dd data-sum="reason"></dd></div>
          <div><dt>Дзвінок</dt><dd data-sum="time"></dd></div>
        </dl>
        <p class="success-next">Що далі: на першій консультації лікарка огляне шкіру, складе план лікування і зробить ваше перше фото «до».</p>
        <div class="success-actions">
          <button class="btn btn--m btn--primary" type="button" data-close>Готово</button>
          <a class="btn btn--m btn--secondary" href="account.html" data-booking-diary><img src="assets/icons/book.svg" width="16" height="16" alt="">Мій щоденник</a>
        </div>
      </div>
    </div>
  </div>
</dialog>
`);

  /* ---------- Booking dialog ---------- */
  const dialog = $('#booking');
  const form = $('#booking-form');
  const success = $('#booking-success');
  const submitBtn = $('#submit-btn');
  const submitLabel = $('.submit-label', submitBtn);
  const nameInput = $('#name');
  const phoneInput = $('#phone');
  const consent = $('#consent');
  const formError = $('#form-error');
  let lastTrigger = null;
  let lastScroll = 0;
  let bookingSource = '';
  const chatIdFromDiary = () => { try { return localStorage.getItem('cosmoderm-chat-id') || ''; } catch { return ''; } };

  const phoneDigits = () => phoneInput.value.replace(/\D/g, '').replace(/^380/, '');
  const validName = () => nameInput.value.trim().length >= 2;
  const validPhone = () => phoneDigits().length === 9;
  const canSubmit = () => validName() && validPhone() && consent.checked;
  const updateSubmit = () => { submitBtn.disabled = !canSubmit(); };

  const showError = (fieldId, show) => {
    const field = $('#' + fieldId);
    field.classList.toggle('has-error', show);
    $('input', field).setAttribute('aria-invalid', show ? 'true' : 'false');
  };

  // +380 mask: "+380 67 123 45 67"
  phoneInput.addEventListener('focus', () => { if (!phoneInput.value) phoneInput.value = '+380 '; });
  phoneInput.addEventListener('input', () => {
    const d = phoneDigits().slice(0, 9);
    const parts = [d.slice(0, 2), d.slice(2, 5), d.slice(5, 7), d.slice(7, 9)].filter(Boolean);
    phoneInput.value = '+380 ' + parts.join(' ');
    if ($('#field-phone').classList.contains('has-error') && validPhone()) showError('field-phone', false);
    updateSubmit();
  });
  nameInput.addEventListener('input', () => {
    if ($('#field-name').classList.contains('has-error') && validName()) showError('field-name', false);
    updateSubmit();
  });
  nameInput.addEventListener('blur', () => { if (nameInput.value) showError('field-name', !validName()); });
  phoneInput.addEventListener('blur', () => {
    if (phoneInput.value.trim() === '+380') { phoneInput.value = ''; return; }
    if (phoneInput.value) showError('field-phone', !validPhone());
  });
  consent.addEventListener('change', updateSubmit);

  const resetDialog = () => {
    form.reset();
    form.hidden = false;
    success.hidden = true;
    formError.hidden = true;
    showError('field-name', false);
    showError('field-phone', false);
    submitLabel.textContent = 'Надіслати заявку';
    $('.spinner', submitBtn)?.remove();
    updateSubmit();
  };

  const isMobile = () => window.matchMedia('(max-width: 767px)').matches;

  const openBooking = (source, trigger) => {
    lastTrigger = trigger || null;
    lastScroll = window.scrollY;
    bookingSource = String(source || '');
    resetDialog();
    dialog.showModal();
    document.body.style.overflow = 'hidden';
    // Desktop: focus first field. Mobile: no autofocus so the keyboard doesn't cover the sheet.
    if (!isMobile()) nameInput.focus(); else $('.icon-btn', dialog).focus();
    track('booking_open', { source });
    prefillFromProfile();
  };

  // Name and phone from «Мій щоденник» (Firestore profile), only into empty fields.
  const prefillFromProfile = async () => {
    const store = window.CD_STORE;
    if (!store || !window.COSMODERM_FIREBASE) return;
    try {
      const p = await store.profile.get();
      if (!p || !dialog.open || form.hidden) return;
      if (p.name && !nameInput.value) nameInput.value = p.name;
      if (p.phone && (!phoneInput.value || phoneInput.value.trim() === '+380')) phoneInput.value = p.phone;
      updateSubmit();
    } catch { /* no profile yet - the form stays empty */ }
  };

  const closeBooking = () => {
    if (!dialog.open) return;
    dialog.close();
  };
  dialog.addEventListener('close', () => {
    document.body.style.overflow = '';
    window.scrollTo({ top: lastScroll });
    lastTrigger?.focus({ preventScroll: true });
  });

  $$('[data-booking]').forEach((btn) => btn.addEventListener('click', () => openBooking(btn.dataset.booking, btn)));
  // Deep link from other pages (e.g. chat.html → index.html?book=chat): open the booking form straight away.
  const bookFrom = new URLSearchParams(location.search).get('book');
  if (bookFrom) {
    history.replaceState(null, '', location.pathname + location.hash);
    openBooking(bookFrom.slice(0, 40), $('[data-booking]'));
  }
  dialog.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) closeBooking();
    else if (e.target === dialog) closeBooking(); // click on backdrop
  });

  // Swipe down on the sheet handle area (mobile)
  let startY = null;
  const panel = $('.booking-panel');
  panel.addEventListener('touchstart', (e) => { if (panel.scrollTop <= 0) startY = e.touches[0].clientY; }, { passive: true });
  panel.addEventListener('touchend', (e) => {
    if (startY !== null && e.changedTouches[0].clientY - startY > 90 && isMobile()) closeBooking();
    startY = null;
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('field-name', !validName());
    showError('field-phone', !validPhone());
    if (!canSubmit()) return;

    const data = Object.fromEntries(new FormData(form));
    track('booking_submit', { reason: data.reason, time: data.time });
    formError.hidden = true;
    submitBtn.disabled = true;
    submitLabel.textContent = 'Надсилаємо…';
    submitBtn.insertAdjacentHTML('afterbegin', '<span class="spinner" aria-hidden="true"></span>');

    try {
      if (!navigator.onLine) throw new Error('offline');
      // Firestore (firebase.js) when configured; otherwise a demo delay without a backend.
      // A request from the AI diary carries its chatId, so the clinic sees the conversation behind it.
      const store = window.CD_STORE;
      const where = store
        ? await store.booking.add({
          name: data.name, phone: phoneInput.value, reason: data.reason, time: data.time,
          source: bookingSource, chatId: bookingSource.startsWith('chat') ? chatIdFromDiary() : '', consent: consent.checked,
        })
        : 'local';
      if (where === 'local') await new Promise((r) => setTimeout(r, 900));
      // Keep the latest contact in the profile, so the next form is filled in.
      else store.profile.save({ name: data.name, phone: phoneInput.value }).catch(() => {});

      $('[data-sum="name"]').textContent = data.name.trim();
      $('[data-sum="phone"]').textContent = phoneInput.value;
      $('[data-sum="reason"]').textContent = data.reason;
      $('[data-sum="time"]').textContent = data.time;
      form.hidden = true;
      success.hidden = false;
      $('#success-title').focus();
      track('booking_success', { source: bookingSource });
      window.dispatchEvent(new CustomEvent('cd:booking-success', { detail: { source: bookingSource, reason: data.reason, time: data.time } }));
    } catch (err) {
      formError.hidden = false;
      submitLabel.textContent = 'Надіслати заявку';
      $('.spinner', submitBtn)?.remove();
      updateSubmit();
      track('booking_error', { message: String(err) });
    }
  });

  window.CD_BOOKING = { open: openBooking };
})();
