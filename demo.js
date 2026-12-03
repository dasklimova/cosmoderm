// CosmoDerm demo - "Фото тижня" prototype.
// Screens (hash routes): #patients → #home → #tips → #check → #result → #ask
// Real: photo upload, light/sharpness check, compare slider, care-plan checkboxes, routing.
// Mocked (demo-data.js): patients, doctor's replies.
// Progress is saved through window.CD_STORE (firebase.js): Firestore when configured, else this browser.
// It survives a reload; own photos and typed text never leave the browser.
(() => {
  const D = window.COSMODERM_DEMO;
  const app = document.getElementById('app');
  const $ = (s, r = app) => r.querySelector(s);
  const $$ = (s, r = app) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const track = (event, data = {}) => { (window.dataLayer = window.dataLayer || []).push({ event, ...data }); };
  const MAX_BYTES = 15 * 1024 * 1024;

  document.querySelector('.demo-banner__text').textContent = D.disclaimer;

  /* ---------------- State (saved via CD_STORE, restored on reload) ---------------- */
  const store = window.CD_STORE || null;
  const fresh = () => ({ patient: null, photo: null, saved: false, plan: {}, thread: [], asked: [], texts: {} });
  let S = fresh();
  const P = () => D.patients.find((p) => p.id === S.patient);

  const persist = () => {
    if (!store) return;
    const p = P();
    const q = S.photo && S.photo.q;
    store.save({
      patient: S.patient,
      plan: p ? p.carePlan.map((_, i) => !!S.plan[i]) : [],
      saved: S.saved,
      photo: S.photo ? (S.photo.own ? 'own' : 'demo') : 'none',
      check: q ? { light: q.light, sharp: q.sharp } : {},
      asked: S.asked,
    }, { ownPhoto: S.photo && S.photo.own ? S.photo.src : null, texts: S.texts });
  };

  const threadFor = (p, i) => [
    { who: 'me', text: S.texts[i] || p.questions[i].text, photo: null },
    { who: 'sent' },
    { who: 'doctor', text: p.questions[i].reply, note: `${D.doctor.replyNote}.` },
  ];

  const restore = (data) => {
    const p = data && D.patients.find((x) => x.id === data.patient);
    if (!p) return;
    const extras = data.extras || {};
    S = fresh();
    S.patient = p.id;
    (data.plan || []).forEach((v, i) => { if (v && p.carePlan[i]) S.plan[i] = true; });
    if (data.photo === 'demo') S.photo = { src: p.now, own: false };
    else if (data.photo === 'own' && extras.ownPhoto) S.photo = { src: extras.ownPhoto, own: true };
    if (S.photo && data.check && data.check.light) {
      S.photo.q = { light: data.check.light, sharp: data.check.sharp, ok: data.check.light === 'good' && data.check.sharp === 'good' };
    }
    S.saved = !!(data.saved && S.photo && S.photo.q);
    S.texts = extras.texts || {};
    S.asked = (data.asked || []).filter((i) => Number.isInteger(i) && p.questions[i]);
    S.thread = S.asked.flatMap((i) => threadFor(p, i));
  };

  /* ---------------- Routing ---------------- */
  const go = (screen) => { if (location.hash === `#${screen}`) route(); else location.hash = screen; };
  const route = () => {
    let s = location.hash.slice(1) || 'patients';
    if (!screens[s]) s = 'patients';
    if (s !== 'patients' && !S.patient) s = 'patients';
    if (s === 'check' && !S.photo) s = 'tips';
    if (s === 'result' && !S.saved) s = 'home';
    if (`#${s}` !== location.hash) history.replaceState(null, '', `#${s}`);
    screens[s]();
    window.scrollTo(0, 0);
    const h = $('h1'); if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
    track('demo_screen', { screen: s, patient: S.patient });
  };
  window.addEventListener('hashchange', route);
  document.querySelector('[data-restart]').addEventListener('click', () => { S = fresh(); if (store) store.clear(); track('demo_restart'); go('patients'); });
  app.addEventListener('click', (e) => {
    const a = e.target.closest('[data-go]');
    if (a) { e.preventDefault(); go(a.dataset.go); }
  });

  const back = (to, label) => `<a class="demo-back" href="#${to}" data-go="${to}"><img src="assets/icons/arrow-right.svg" width="16" height="16" alt="">${label}</a>`;

  /* ---------------- Photo helpers (same maths as chat.js) ---------------- */
  const loadImage = (src) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('decode'));
    img.src = src;
  });
  const drawTo = (img, max) => {
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c;
  };
  // Light = mean brightness; sharpness = variance of the Laplacian on a small grey copy.
  const qualityOf = (img) => {
    const c = drawTo(img, 256), ctx = c.getContext('2d');
    const { data, width: w, height: h } = ctx.getImageData(0, 0, c.width, c.height);
    const g = new Float32Array(w * h);
    let sum = 0;
    for (let p = 0, q = 0; p < data.length; p += 4, q++) { g[q] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]; sum += g[q]; }
    let n = 0, mean = 0, m2 = 0;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const lap = g[i - 1] + g[i + 1] + g[i - w] + g[i + w] - 4 * g[i];
      n++; const d = lap - mean; mean += d / n; m2 += d * (lap - mean);
    }
    const brightness = sum / (w * h), sharpness = n ? m2 / n : 0;
    const light = brightness < 70 ? 'dark' : brightness > 205 ? 'bright' : 'good';
    const sharp = sharpness < 40 ? 'blurry' : 'good';
    return { light, sharp, ok: light === 'good' && sharp === 'good' };
  };

  /* ---------------- Shared pieces ---------------- */
  const carePlan = (p) => {
    const done = p.carePlan.filter((_, i) => S.plan[i]).length;
    return `
      <section class="demo-card" aria-labelledby="plan-title">
        <div class="demo-card__head">
          <h2 class="h5" id="plan-title">План догляду на тиждень</h2>
          <span class="tag tag--success-soft" data-plan-count>${done} з ${p.carePlan.length}</span>
        </div>
        <ul class="demo-plan">
          ${p.carePlan.map((t, i) => `
            <li><label class="checkbox demo-plan__item">
              <input type="checkbox" data-plan="${i}" ${S.plan[i] ? 'checked' : ''}>
              <span class="checkbox__box"><img src="assets/icons/check-white.svg" width="14" height="14" alt=""></span>
              <span><span class="demo-plan__time">${esc(t.time)}</span>${esc(t.text)}</span>
            </label></li>`).join('')}
        </ul>
        <p class="demo-hint">План складає лікарка. Відмічайте, що вже зробили, - вона бачитиме це на візиті.</p>
      </section>`;
  };
  const bindPlan = (p) => {
    $$('[data-plan]').forEach((cb) => cb.addEventListener('change', () => {
      S.plan[cb.dataset.plan] = cb.checked;
      persist();
      $('[data-plan-count]').textContent = `${p.carePlan.filter((_, i) => S.plan[i]).length} з ${p.carePlan.length}`;
      track('demo_plan_toggle', { item: Number(cb.dataset.plan), checked: cb.checked });
    }));
  };

  /* ---------------- Screens ---------------- */
  const screens = {};

  // 1. Choose a demo patient
  screens.patients = () => {
    app.innerHTML = `
      <section class="demo-screen demo-screen--center">
        <span class="chip chip--floating"><img src="assets/icons/sparkle.svg" width="16" height="16" alt="">Інтерактивний прототип</span>
        <h1 class="h3">Оберіть демо-пацієнта</h1>
        <p class="demo-sub">Пройдіть один тиждень курсу так, як його бачить пацієнт: фото тижня, порівняння з першим фото, план догляду й питання лікарці.</p>
        <div class="demo-patients">
          ${D.patients.map((p) => `
            <button class="demo-patient" type="button" data-patient="${p.id}">
              <img src="${p.week1}" width="120" height="120" alt="" loading="lazy">
              <span class="demo-patient__body">
                <span class="demo-patient__name">${esc(p.name)}</span>
                <span class="demo-patient__tag">${esc(p.tagline)}</span>
                <span class="demo-patient__course">${esc(p.course)}</span>
              </span>
              <img class="demo-patient__arrow" src="assets/icons/arrow-right.svg" width="18" height="18" alt="">
            </button>`).join('')}
        </div>
        <p class="demo-note">${esc(D.consent)}</p>
      </section>`;
    $$('[data-patient]').forEach((b) => b.addEventListener('click', () => {
      S = fresh(); S.patient = b.dataset.patient;
      persist();
      track('demo_patient', { patient: S.patient });
      go('home');
    }));
  };

  // 2. Patient's home
  screens.home = () => {
    const p = P();
    app.innerHTML = `
      <section class="demo-screen">
        ${back('patients', 'Інший пацієнт')}
        <p class="demo-eyebrow">Кабінет пацієнта</p>
        <h1 class="h3">Вітаємо, ${esc(p.name)}</h1>

        <section class="demo-card demo-course">
          <div>
            <p class="demo-course__name">${esc(p.course)}</p>
            <p class="demo-course__dx"><span class="tag tag--accent-soft">Запис лікарки</span> ${esc(p.diagnosisByDoctor)}</p>
          </div>
        </section>

        ${S.saved ? `
          <section class="demo-card demo-reminder is-done">
            <span class="icon-badge demo-reminder__icon"><img src="assets/icons/check-green.svg" width="22" height="22" alt=""></span>
            <div class="demo-reminder__body">
              <h2 class="h5">Фото тижня зроблено</h2>
              <p>Збережено в щоденник і передано лікарці. Наступне нагадування - через тиждень.</p>
            </div>
            <a class="btn btn--m btn--secondary" href="#result" data-go="result">Порівняння</a>
          </section>` : `
          <section class="demo-card demo-reminder">
            <span class="icon-badge demo-reminder__icon"><img src="assets/icons/camera.svg" width="22" height="22" alt=""></span>
            <div class="demo-reminder__body">
              <h2 class="h5">Час зробити фото тижня</h2>
              <p>Знімайте в тих самих умовах, що й першого разу, - так зміни видно чесно.</p>
            </div>
            <a class="btn btn--m btn--accent" href="#tips" data-go="tips"><img src="assets/icons/camera.svg" class="demo-icon-white" width="16" height="16" alt="">Зробити фото тижня</a>
          </section>`}

        <section class="demo-card" aria-labelledby="diary-title">
          <h2 class="h5" id="diary-title">Щоденник</h2>
          <div class="demo-diary">
            <figure><img src="${p.week1}" alt="${esc(p.firstLabel)}"><figcaption>${esc(p.firstLabel)}</figcaption></figure>
            ${S.saved
              ? `<figure><img src="${S.photo.src}" alt="${esc(p.nowLabel)}"><figcaption>${esc(p.nowLabel)}</figcaption></figure>`
              : `<figure class="demo-diary__empty"><span>Фото цього тижня ще немає</span><figcaption>${esc(p.nowLabel)}</figcaption></figure>`}
          </div>
        </section>

        ${carePlan(p)}

        <section class="demo-card demo-askcard">
          <div>
            <h2 class="h5">Є питання між візитами?</h2>
            <p>Лікарка бачить ваш щоденник, тож можна писати коротко.</p>
          </div>
          <a class="btn btn--m btn--secondary" href="#ask" data-go="ask"><img src="assets/icons/message.svg" width="16" height="16" alt="">Запитати лікарку</a>
        </section>
      </section>`;
    bindPlan(p);
  };

  // 3. Tips + upload
  screens.tips = () => {
    const p = P();
    app.innerHTML = `
      <section class="demo-screen">
        ${back('home', 'Кабінет')}
        <p class="demo-eyebrow">Крок 1 з 3</p>
        <h1 class="h3">Фото тижня</h1>
        <p class="demo-sub">Три правила, щоб фото можна було чесно порівняти з першим.</p>
        <ul class="demo-tips">
          ${D.photoTips.map((t) => `
            <li class="demo-card demo-tip">
              <span class="icon-badge"><img src="assets/icons/${t.icon === 'face' ? 'sparkle' : t.icon}.svg" width="20" height="20" alt=""></span>
              <span><strong>${esc(t.title)}</strong>${esc(t.text)}</span>
            </li>`).join('')}
        </ul>
        <div class="demo-card demo-upload">
          <figure class="demo-upload__ref">
            <img src="${p.week1}" alt="">
            <figcaption>${esc(p.firstLabel)}: ${esc(p.angle)}. Тримайте такий самий ракурс.</figcaption>
          </figure>
          <div class="demo-upload__actions">
            <button class="btn btn--l btn--accent" type="button" data-use-demo><img src="assets/icons/sparkle-white.svg" width="18" height="18" alt="">Використати демо-фото</button>
            <label class="btn btn--l btn--secondary demo-upload__file">
              <img src="assets/icons/camera.svg" width="18" height="18" alt="">Завантажити своє фото
              <input type="file" accept="image/*" data-file>
            </label>
            <p class="demo-hint" data-upload-hint>Демо-фото - справжній знімок цього пацієнта з дозволу. Своє фото залишається лише у вашому браузері.</p>
          </div>
        </div>
      </section>`;
    const hint = $('[data-upload-hint]');
    const setError = (t) => { hint.textContent = t; hint.classList.add('is-error'); };
    $('[data-use-demo]').addEventListener('click', () => {
      S.photo = { src: p.now, own: false }; S.saved = false;
      persist();
      track('demo_photo', { source: 'demo' });
      go('check');
    });
    $('[data-file]').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      if (!f.type.startsWith('image/')) { setError('Можна завантажити лише фото (JPG, PNG, WebP).'); return; }
      if (f.size > MAX_BYTES) { setError('Фото завелике - до 15 МБ.'); return; }
      const url = URL.createObjectURL(f);
      try {
        const img = await loadImage(url);
        S.photo = { src: drawTo(img, 1280).toDataURL('image/jpeg', 0.86), own: true }; S.saved = false;
        persist();
        track('demo_photo', { source: 'upload' });
        go('check');
      } catch {
        setError('Не вдалося відкрити фото. Спробуйте JPG або PNG.');
      } finally { URL.revokeObjectURL(url); }
    });
  };

  // 4. Checking the photo (real light/sharpness check + short demo "analysis" delay)
  screens.check = async () => {
    const p = P();
    const photo = S.photo;
    app.innerHTML = `
      <section class="demo-screen">
        ${back('tips', 'Інше фото')}
        <p class="demo-eyebrow">Крок 2 з 3</p>
        <h1 class="h3">Перевіряємо фото</h1>
        <div class="demo-check">
          <div class="demo-check__photo is-scanning"><img src="${photo.src}" alt="Фото цього тижня"><span class="demo-check__scan"></span></div>
          <div class="demo-check__side">
            <ol class="demo-steps">${D.quality.checking.map((t) => `<li><span class="demo-steps__dot"></span>${esc(t)}</li>`).join('')}</ol>
            <div class="demo-check__result" hidden></div>
          </div>
        </div>
      </section>`;
    let q;
    try { q = qualityOf(await loadImage(photo.src)); } catch { q = { light: 'good', sharp: 'good', ok: true }; }
    const steps = $$('.demo-steps li');
    for (const li of steps) {
      if (S.photo !== photo || !app.contains(li)) return; // user left the screen
      li.classList.add('is-active');
      await wait(reduce ? 150 : 850);
      li.classList.remove('is-active'); li.classList.add('is-done');
    }
    if (S.photo !== photo || !$('.demo-check__result')) return;
    $('.demo-check__photo').classList.remove('is-scanning');
    photo.q = q;
    persist();
    const row = (ok, label, text) => `<li class="${ok ? 'is-ok' : 'is-warn'}"><span class="tag ${ok ? 'tag--success-soft' : 'tag--attention-soft'}">${label}</span>${esc(text)}</li>`;
    const box = $('.demo-check__result');
    box.innerHTML = `
      <ul class="demo-quality">
        ${row(q.light === 'good', q.light === 'good' ? 'Світло: добре' : q.light === 'dark' ? 'Світло: темнувато' : 'Світло: засвічено', D.quality.light[q.light])}
        ${row(q.sharp === 'good', q.sharp === 'good' ? 'Чіткість: добре' : 'Чіткість: розмито', D.quality.sharp[q.sharp])}
      </ul>
      ${q.ok ? `<p class="demo-ai"><span class="bubble__tag">✦ AI-помічник</span>${esc(D.quality.compare)}</p>` : ''}
      <div class="demo-actions">
        ${q.ok
          ? `<button class="btn btn--l btn--accent" type="button" data-save>Зберегти і порівняти</button>`
          : `<a class="btn btn--l btn--accent" href="#tips" data-go="tips">Перезняти</a>
             <button class="btn btn--l btn--secondary" type="button" data-save>Все одно зберегти</button>`}
      </div>`;
    box.hidden = false;
    track('demo_check', { light: q.light, sharp: q.sharp });
    $('[data-save]').addEventListener('click', () => { S.saved = true; persist(); track('demo_saved', { own: photo.own }); go('result'); });
  };

  // 5. Result: compare first photo with this week's
  screens.result = () => {
    const p = P();
    const q = S.photo.q || { light: 'good', sharp: 'good', ok: true };
    app.innerHTML = `
      <section class="demo-screen">
        ${back('home', 'Кабінет')}
        <p class="demo-eyebrow">Крок 3 з 3</p>
        <span class="tag tag--success-soft demo-savedtag"><img src="assets/icons/check-green.svg" width="14" height="14" alt="">Збережено в щоденник</span>
        <h1 class="h3">Порівняйте з першим фото</h1>
        <p class="demo-sub">Перетягніть повзунок: зліва - ${esc(p.firstLabel.toLowerCase())}, справа - ${esc(p.nowLabel.toLowerCase())}.</p>
        <div class="demo-compare cmp" data-cmp>
          <img class="cmp__img cmp__before" src="${S.photo.src}" alt="${esc(p.nowLabel)}" draggable="false">
          <img class="cmp__img cmp__after" src="${p.week1}" alt="${esc(p.firstLabel)}" draggable="false">
          <span class="cmp__label cmp__label--after" style="opacity:1">${esc(p.firstLabel)}</span>
          <span class="cmp__label cmp__label--before" style="opacity:1">${esc(p.nowLabel)}</span>
          <div class="cmp__divider"><span class="cmp__handle" role="slider" tabindex="0" aria-label="Порівняння фото" aria-valuemin="0" aria-valuemax="100" aria-valuenow="50"></span></div>
        </div>
        ${S.photo.own ? '<p class="demo-hint">Ваше фото порівнюється з першим фото демо-пацієнта - лише щоб показати, як працює порівняння.</p>' : ''}

        <section class="demo-card demo-aicard">
          <span class="bubble__tag">✦ AI-помічник · лише якість фото, без діагнозу</span>
          <p>${esc(D.quality.light[q.light])} ${esc(D.quality.sharp[q.sharp])}</p>
          ${q.ok ? `<p>${esc(D.quality.compare)}</p>` : ''}
          <p>${esc(D.quality.saved)}</p>
        </section>

        <section class="demo-card demo-stage">
          <span class="tag tag--accent-soft">Запис лікарки</span>
          <p>${esc(p.progressLabel)}</p>
        </section>

        ${carePlan(p)}

        <div class="demo-actions">
          <a class="btn btn--l btn--accent" href="#ask" data-go="ask"><img src="assets/icons/message.svg" class="demo-icon-white" width="18" height="18" alt="">Запитати лікарку про фото</a>
          <a class="btn btn--l btn--secondary" href="#home" data-go="home">До кабінету</a>
        </div>
      </section>`;
    bindPlan(p);
    initCompare($('[data-cmp]'));
  };

  // 6. Ask the doctor
  screens.ask = () => {
    const p = P();
    app.innerHTML = `
      <section class="demo-screen">
        ${back(S.saved ? 'result' : 'home', S.saved ? 'Порівняння' : 'Кабінет')}
        <h1 class="h3">Питання лікарці</h1>
        <p class="demo-sub">Оберіть тему - текст можна змінити. Лікарка бачить щоденник і план догляду.</p>
        <ol class="demo-thread" aria-live="polite"></ol>
        <form class="demo-card demo-ask" novalidate>
          <fieldset class="demo-ask__topics">
            <legend class="demo-label">Тема</legend>
            <div class="choices">
              ${p.questions.map((qq, i) => `<label class="choice"><input type="radio" name="topic" value="${i}" ${i === 0 ? 'checked' : ''}><span>${esc(qq.topic)}</span></label>`).join('')}
            </div>
          </fieldset>
          <label class="demo-label" for="ask-text">Ваше питання</label>
          <textarea class="field__input demo-ask__text" id="ask-text" rows="3" maxlength="600"></textarea>
          <label class="checkbox">
            <input type="checkbox" data-attach ${S.saved ? 'checked' : 'disabled'}>
            <span class="checkbox__box"><img src="assets/icons/check-white.svg" width="14" height="14" alt=""></span>
            <span>${S.saved ? 'Додати фото тижня' : 'Додати фото тижня (спершу зробіть фото в кабінеті)'}</span>
          </label>
          <button class="btn btn--l btn--accent" type="submit" data-send><img src="assets/icons/arrow-up-white.svg" width="18" height="18" alt="">Надіслати лікарці</button>
        </form>
        <div class="demo-actions demo-after" hidden>
          <button class="btn btn--l btn--accent" type="button" data-again>Інше питання</button>
          <a class="btn btn--l btn--secondary" href="#home" data-go="home">До кабінету</a>
          <a class="btn btn--l btn--secondary" href="#patients" data-go="patients">Інший пацієнт</a>
        </div>
      </section>`;
    const form = $('.demo-ask');
    const text = $('#ask-text');
    const list = $('.demo-thread');
    const sendBtn = $('[data-send]');
    const topic = () => Number(form.querySelector('[name=topic]:checked').value);
    const fill = () => { text.value = p.questions[topic()].text; sendBtn.disabled = false; };
    fill();
    $$('[name=topic]').forEach((r) => r.addEventListener('change', fill));
    text.addEventListener('input', () => { sendBtn.disabled = !text.value.trim(); });

    const drawThread = () => {
      list.innerHTML = S.thread.map((m) => {
        if (m.who === 'me') return `<li class="bubble bubble--patient demo-bubble">${m.photo ? `<img src="${m.photo}" alt="Фото тижня">` : ''}<span>${esc(m.text)}</span></li>`;
        if (m.who === 'sent') return `<li class="demo-sent"><span class="tag tag--success-soft">Передано лікарці</span><span>Відповідь прийде в робочий час. У демо - за кілька секунд.</span></li>`;
        if (m.who === 'typing') return '<li class="bubble bubble--assistant demo-bubble is-typing"><span class="hc-dots" style="display:inline-flex"><i></i><i></i><i></i></span></li>';
        return `<li class="bubble bubble--assistant demo-bubble"><span class="bubble__tag">${esc(D.doctor.title)} · ${esc(D.doctor.role)}</span><span>${esc(m.text)}</span><span class="demo-note">${esc(m.note)}</span></li>`;
      }).join('');
    };
    drawThread();
    if (S.thread.length) { form.hidden = true; $('.demo-after').hidden = false; }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const msg = text.value.trim();
      if (!msg) return;
      const qq = p.questions[topic()];
      const attach = $('[data-attach]').checked && S.saved;
      const idx = topic();
      form.hidden = true;
      S.thread.push({ who: 'me', text: msg, photo: attach ? S.photo.src : null });
      S.thread.push({ who: 'sent' });
      S.thread.push({ who: 'typing' });
      drawThread();
      track('demo_ask', { topic: qq.topic, photo: attach });
      await wait(reduce ? 300 : D.doctor.replyDelayMs);
      S.thread = S.thread.filter((m) => m.who !== 'typing');
      const note = D.doctor.replyNote + (S.photo && S.photo.own && attach ? '. Вона написана для фото демо-пацієнта, а не для вашого.' : '.');
      S.thread.push({ who: 'doctor', text: qq.reply, note });
      S.asked = [...S.asked.filter((i) => i !== idx), idx].slice(-10);
      S.texts = { ...S.texts, [idx]: msg };
      persist();
      if (!app.contains(list)) return; // left the screen meanwhile: the reply is saved for later
      drawThread();
      $('.demo-after').hidden = false;
      track('demo_reply', { topic: qq.topic });
    });
    $('[data-again]').addEventListener('click', () => {
      form.hidden = false;
      $('.demo-after').hidden = true;
      fill();
      text.focus();
    });
  };

  /* ---------------- Compare slider (drag, keys) ---------------- */
  function initCompare(root) {
    const after = root.querySelector('.cmp__after');
    const divider = root.querySelector('.cmp__divider');
    const handle = root.querySelector('.cmp__handle');
    let p = 0.5;
    const render = () => {
      after.style.clipPath = `inset(0 ${(100 - p * 100).toFixed(2)}% 0 0)`;
      divider.style.left = `${(p * 100).toFixed(2)}%`;
      handle.setAttribute('aria-valuenow', Math.round(p * 100));
    };
    const setFromX = (x) => { const r = root.getBoundingClientRect(); p = Math.min(1, Math.max(0, (x - r.left) / r.width)); render(); };
    root.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' && !e.target.closest('.cmp__handle')) return;
      root.setPointerCapture(e.pointerId); root.classList.add('is-dragging'); setFromX(e.clientX);
    });
    root.addEventListener('pointermove', (e) => { if (root.hasPointerCapture?.(e.pointerId)) setFromX(e.clientX); });
    const end = (e) => { root.classList.remove('is-dragging'); if (root.hasPointerCapture?.(e.pointerId)) { root.releasePointerCapture(e.pointerId); track('demo_compare'); } };
    root.addEventListener('pointerup', end);
    root.addEventListener('pointercancel', end);
    handle.addEventListener('keydown', (e) => {
      const d = { ArrowLeft: -0.05, ArrowRight: 0.05, Home: -1, End: 1 }[e.key];
      if (d === undefined) return;
      e.preventDefault(); p = Math.min(1, Math.max(0, p + d)); render();
    });
    render();
  }

  /* ---------------- Start: restore saved progress, then show the screen ---------------- */
  const banner = document.querySelector('[data-sync]');
  const showSync = () => {
    if (!banner || !store) return;
    banner.textContent = store.mode === 'cloud' ? 'Прогрес зберігається в хмарі (Firebase)' : 'Прогрес зберігається в цьому браузері';
    banner.hidden = false;
  };
  if (!store) { route(); return; }
  app.innerHTML = '<p class="demo-loading">Завантажуємо ваш прогрес…</p>';
  Promise.race([store.load(), wait(9000).then(() => null)])
    .then(restore)
    .catch(() => {})
    .finally(() => { showSync(); route(); });
})();
