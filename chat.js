// AI-чат DermaLens (chat.html)
// Працює у двох режимах:
//  • демо - відповіді з підготовлених сценаріїв прямо в браузері (за замовчуванням);
//  • справжній AI - якщо в ai-config.js вказано endpoint сервера з папки worker/ (Claude).
// Фото стискаються в браузері, для кожного рахується якість (освітлення, чіткість).
// Розмова на екрані зберігається в localStorage цього браузера, «Новий чат» її очищає.
// AI-щоденник: кожне повідомлення додається в Firestore через window.CD_STORE (firebase.js) -
// текст, кількість фото та їх якість, терміновість. Самі фото в хмару не йдуть.
// «Новий чат» не стирає щоденник: записи лишаються для лікарки.
// Розмова: users/{uid}/chats/{chatId} оновлюється після кожної відповіді (останнє питання,
// кількість, терміновість) - список розмов видно в «Мій щоденник» (account.html).
// chat.html?chat=ID відкриває розмову з хмари - на будь-якому пристрої після входу з Google.
// Правило продукту: AI ніколи не ставить діагноз - рішення ухвалює лікарка.
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const page = document.body;
  const list = $('.thread__list');
  const thread = $('.thread');
  const form = $('.composer');
  const input = $('#composer-text');
  const fileInput = $('#composer-file');
  const sendBtn = $('.composer__send');
  const hint = $('.composer__hint');
  const previews = $('.composer__previews');
  const newChatBtn = $('[data-new-chat]');

  const ENDPOINT = (window.COSMODERM_AI && window.COSMODERM_AI.endpoint || '').replace(/\/$/, '');
  const STORE_KEY = 'cosmoderm-chat-v1';
  const CHAT_ID_KEY = 'cosmoderm-chat-id';
  const store = window.CD_STORE || null;
  const MAX_PHOTOS = 4;
  const MAX_BYTES = 15 * 1024 * 1024;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const track = (event, data = {}) => { (window.dataLayer = window.dataLayer || []).push({ event, ...data }); };

  /** @type {{role:'user'|'assistant', text:string, photos?:string[], card?:object, replies?:string[], note?:string}[]} */
  let messages = [];
  let pending = [];   // фото, додані до поля, ще не надіслані: {full, thumb, check}
  let busy = false;

  /* ---------------- Storage ---------------- */
  const save = () => {
    const data = JSON.stringify(messages);
    try { localStorage.setItem(STORE_KEY, data); }
    catch {
      // Переповнено: прибираємо фото зі старих повідомлень, текст лишаємо.
      messages.slice(0, -4).forEach((m) => { if (m.photos) m.photos = []; });
      try { localStorage.setItem(STORE_KEY, JSON.stringify(messages)); } catch { /* not critical */ }
    }
  };
  const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
  let chatId = (() => { try { return localStorage.getItem(CHAT_ID_KEY); } catch { return null; } })() || newId();
  const keepChatId = () => { try { localStorage.setItem(CHAT_ID_KEY, chatId); } catch { /* not critical */ } };
  keepChatId();

  // Diary entry for Firestore: no photos, only their count and light/sharpness.
  const qualityTags = (photos) => {
    const checks = photos.map((p) => p.check).filter(Boolean);
    if (!checks.length) return {};
    const worstB = checks.reduce((a, c) => (Math.abs(c.brightness - 128) > Math.abs(a.brightness - 128) ? c : a));
    const minSharp = Math.min(...checks.map((c) => c.sharpness));
    return { light: worstB.brightness < 70 ? 'dark' : worstB.brightness > 205 ? 'bright' : 'good', sharp: minSharp < 40 ? 'blurry' : 'good' };
  };
  const toDiary = (entry) => { if (store) store.diary.add({ chatId, mode: ENDPOINT ? 'ai' : 'demo', ...entry }); };

  const load = () => {
    try { messages = JSON.parse(localStorage.getItem(STORE_KEY) || '[]'); } catch { messages = []; }
    if (!Array.isArray(messages)) messages = [];
  };

  /* ---------------- Safe rich text: **bold** and "- " lists, no innerHTML ---------------- */
  const inline = (parent, text) => {
    text.split(/(\*\*[^*]+\*\*)/g).forEach((part) => {
      if (!part) return;
      if (/^\*\*[^*]+\*\*$/.test(part)) { const b = document.createElement('strong'); b.textContent = part.slice(2, -2); parent.append(b); }
      else parent.append(document.createTextNode(part));
    });
  };
  const richText = (el, text) => {
    const lines = String(text).split('\n');
    let ul = null, para = [];
    const flush = () => { if (para.length) { const span = document.createElement('span'); inline(span, para.join('\n')); el.append(span); para = []; } };
    lines.forEach((line) => {
      const m = line.match(/^\s*[-•]\s+(.*)$/);
      if (m) { flush(); if (!ul) { ul = document.createElement('ul'); el.append(ul); } const li = document.createElement('li'); inline(li, m[1]); ul.append(li); }
      else { ul = null; if (line.trim() || para.length) para.push(line); }
    });
    flush();
  };

  /* ---------------- Rendering ---------------- */
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

  const renderCard = (card) => {
    if (card.type === 'photo-check') {
      const wrap = el('div', 'photo-check');
      card.rows.forEach(([label, value, ok]) => {
        const row = el('div', 'photo-check__row');
        row.append(el('span', '', label), el('span', `tag ${ok ? 'tag--success-soft' : 'tag--attention-soft'}`, value));
        wrap.append(row);
      });
      return wrap;
    }
    const box = el('div', `triage${card.type === 'urgent' ? ' triage--urgent' : ''}`);
    const lead = el('div', 'triage__lead');
    if (card.type === 'urgent') lead.append(el('span', 'triage__icon', '!'));
    else { const img = el('img'); img.src = card.photo || 'assets/img/skin-care.jpg'; img.alt = ''; img.width = 48; img.height = 48; lead.append(img); }
    const t = el('div');
    t.append(el('p', 'triage__title', card.title), el('p', 'triage__sub', card.sub));
    lead.append(t);
    box.append(lead);
    if (card.tag) box.append(el('span', `tag ${card.type === 'urgent' ? 'tag--attention-soft' : 'tag--success-soft'}`, card.tag));
    if (card.link) {
      const a = el('a', 'btn btn--s btn--primary', card.link.label);
      a.href = card.link.href;
      box.append(a);
    }
    return box;
  };

  const renderMessage = (m, i) => {
    const li = el('li', `msg msg--${m.role}`);
    if (reduce || i < messages.length - 2) li.style.animation = 'none';
    const body = el('div', 'msg__body');
    // Avatar only next to a text bubble; card-only follow-ups keep the same indent without repeating it.
    if (m.role === 'assistant') li.append(Object.assign(el('span', m.text ? 'avatar' : 'avatar avatar--spacer', m.text ? 'CD' : ''), { ariaHidden: 'true' }));
    if (m.photos && m.photos.length) {
      const ph = el('div', 'msg__photos');
      m.photos.forEach((src, k) => { const img = el('img'); img.src = src; img.alt = `Ваше фото ${k + 1}`; ph.append(img); });
      body.append(ph);
    }
    if (m.text) {
      const b = el('div', `bubble ${m.role === 'user' ? 'bubble--patient' : 'bubble--assistant'}`);
      if (m.role === 'assistant' && m.tag) b.append(el('span', 'bubble__tag', m.tag));
      if (m.role === 'assistant') richText(b, m.text); else b.append(document.createTextNode(m.text));
      if (m.card && m.card.type === 'photo-check') b.append(renderCard(m.card));
      body.append(b);
    }
    if (m.card && m.card.type !== 'photo-check') body.append(renderCard(m.card));
    if (m.note) body.append(el('p', 'mode-note', m.note));
    if (m.replies && m.replies.length && i === messages.length - 1) {
      const r = el('div', 'msg__replies');
      m.replies.forEach((q) => { const btn = el('button', 'suggestion', q); btn.type = 'button'; btn.dataset.prompt = q; r.append(btn); });
      body.append(r);
    }
    li.append(body);
    return li;
  };

  const scrollToEnd = () => {
    requestAnimationFrame(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: reduce ? 'auto' : 'smooth' }));
  };

  const render = () => {
    const has = messages.length > 0;
    page.classList.toggle('has-thread', has);
    thread.hidden = !has;
    newChatBtn.hidden = !has || locked;
    list.replaceChildren(...messages.map(renderMessage));
    $('.suggestions').hidden = has;
  };

  const showTyping = () => {
    const li = el('li', 'msg msg--assistant msg--typing');
    li.append(Object.assign(el('span', 'avatar', 'CD'), { ariaHidden: 'true' }));
    const b = el('div', 'bubble bubble--assistant typing');
    b.setAttribute('aria-label', 'AI-помічник пише');
    b.append(el('span'), el('span'), el('span'));
    li.append(b);
    list.append(li);
    scrollToEnd();
    return () => li.remove();
  };

  /* ---------------- Photos: downscale + quality check ---------------- */
  const loadImage = (file) => new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode')); };
    img.src = url;
  });
  const drawTo = (img, max) => {
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c;
  };
  // Освітлення: середня яскравість. Чіткість: дисперсія лапласіана на зменшеній сірій копії.
  const qualityOf = (img) => {
    const c = drawTo(img, 256), ctx = c.getContext('2d');
    const { data, width: w, height: h } = ctx.getImageData(0, 0, c.width, c.height);
    const g = new Float32Array(w * h);
    let sum = 0;
    for (let p = 0, q = 0; p < data.length; p += 4, q++) { g[q] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]; sum += g[q]; }
    const brightness = sum / (w * h);
    let n = 0, mean = 0, m2 = 0;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const lap = g[i - 1] + g[i + 1] + g[i - w] + g[i + w] - 4 * g[i];
      n++; const d = lap - mean; mean += d / n; m2 += d * (lap - mean);
    }
    return { brightness, sharpness: n ? m2 / n : 0 };
  };

  const addFiles = async (files) => {
    const imgs = [...files].filter((f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name));
    if (!imgs.length) { setHint('Можна додати лише фото (JPG, PNG, WebP).', true); return; }
    for (const f of imgs) {
      if (pending.length >= MAX_PHOTOS) { setHint(`Не більше ${MAX_PHOTOS} фото в одному повідомленні.`, true); break; }
      if (f.size > MAX_BYTES) { setHint('Фото завелике - до 15 МБ.', true); continue; }
      try {
        const img = await loadImage(f);
        pending.push({
          full: drawTo(img, 1280).toDataURL('image/jpeg', 0.85),
          thumb: drawTo(img, 480).toDataURL('image/jpeg', 0.8),
          check: qualityOf(img),
        });
        setHint('');
      } catch {
        setHint('Не вдалося відкрити фото. Спробуйте JPG або PNG.', true);
      }
    }
    renderPreviews();
    updateSend();
  };

  const renderPreviews = () => {
    previews.hidden = !pending.length;
    previews.replaceChildren(...pending.map((p, i) => {
      const box = el('div', 'preview');
      const img = el('img'); img.src = p.thumb; img.alt = `Фото ${i + 1} до надсилання`;
      const x = el('button', 'preview__remove', '×'); x.type = 'button'; x.setAttribute('aria-label', `Прибрати фото ${i + 1}`);
      x.addEventListener('click', () => { pending.splice(i, 1); renderPreviews(); updateSend(); input.focus(); });
      box.append(img, x);
      return box;
    }));
  };

  const setHint = (text, error = false) => { hint.textContent = text; hint.classList.toggle('is-error', error); };
  const updateSend = () => { sendBtn.disabled = busy || (!input.value.trim() && !pending.length); };
  const autosize = () => { input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 200)}px`; };

  /* ---------------- Demo brain (prepared scenarios) ---------------- */
  const PHOTO_TIPS = 'Щоб лікарка бачила динаміку, знімайте щоразу однаково:\n- денне світло з вікна, без спалаху й фільтрів;\n- той самий ракурс: анфас і два профілі;\n- чиста шкіра, без макіяжу;\n- телефон на рівні обличчя, на відстані витягнутої руки.';
  const NO_DIAGNOSIS = 'Я не оцінюю стан шкіри й не ставлю діагноз - це робить лікарка.';
  const SENT_CARD = (photo) => ({ type: 'routine', title: 'Передано лікарці', sub: 'Позначено: не терміново · відповідь у робочий час', tag: 'Передано', photo });
  const BOOK_CARD = { type: 'routine', title: 'Консультація в DermaLens', sub: 'Адміністратор передзвонить і підбере час', link: { label: 'Записатися', href: 'index.html?book=chat-reply' } };

  const RULES = [
    { re: /набряк|задиха|дихат|температур|гній|кровит|сильн\S* біл|опік|алергі|кропив/i, reply: () => ({
      text: 'Це може потребувати швидкої допомоги, тому не чекайте відповіді в чаті.\n- **Набряк обличчя чи губ, утруднене дихання** - одразу телефонуйте **103**.\n- Сильний біль, гній, температура або реакція після процедури - зателефонуйте в клініку сьогодні.\nЯ позначила ваше повідомлення як термінове для лікарки.',
      card: { type: 'urgent', title: 'Позначено: терміново', sub: 'Лікарка побачить першочергово', tag: 'Терміново' },
      tag: '✦ Важливо' }) },
    { re: /як.*(фото|знім|сфот)|фото.*(як|правил)/i, reply: () => ({ text: PHOTO_TIPS, tag: '✦ Фото тижня', replies: ['Надіслати фото', 'Що з доглядом сьогодні?'] }) },
    { re: /червон|пілінг|подразн|пече|печі|свербі|лущ/i, reply: () => ({
      text: `Легке почервоніння в перші дні після пілінгу часто буває очікуваним, але як саме у вас - підкаже лікарка. ${NO_DIAGNOSIS}\nПоки що:\n- без нових засобів і скрабів;\n- м'яке очищення й зволоження за вашим планом;\n- SPF 50 перед виходом на вулицю.\nНадішліть фото - я передам його лікарці разом із питанням.`,
      tag: '✦ За планом вашого курсу', replies: ['Надіслати фото', 'Записатися на консультацію'] }) },
    { re: /догляд|рутин|сьогодні|ранок|вечір|крем|сироват|очищ/i, reply: () => ({
      text: 'Ваш догляд на сьогодні:\n- **Ранок:** м\'яке очищення, зволоження, **SPF 50**.\n- **Вечір:** очищення і засіб, який призначила лікарка.\n- **Неділя:** фото тижня за підказками.\nТочні засоби й дозування - у вашому плані від лікарки. Нові засоби без її згоди краще не додавати.',
      tag: '✦ План догляду', replies: ['Як зробити фото?', 'Почервоніння після пілінгу'] }) },
    { re: /spf|сонц|засмаг|ультрафіол/i, reply: () => ({
      text: 'Під час курсу шкіра чутливіша до сонця, тому **SPF 50 щоранку** - навіть узимку й у хмарну погоду. Оновлюйте кожні 2–3 години на вулиці. Який саме засіб - краще погодити з лікаркою.',
      tag: '✦ Захист', replies: ['Що з доглядом сьогодні?'] }) },
    { re: /акне|прищ|висип|розацеа|пігмент|пляма|родимк|бородав|лишай|екзем/i, reply: () => ({
      text: `${NO_DIAGNOSIS} Щоб лікарка побачила, що відбувається, надішліть фото за підказками - я збережу його в щоденник і передам їй. Якщо це нове утворення або воно швидко змінюється - краще записатися на огляд.`,
      tag: '✦ Передам лікарці', replies: ['Надіслати фото', 'Записатися на консультацію'] }) },
    { re: /ціна|вартіст|скільки кошту|коштує|оплат/i, reply: () => ({
      text: 'Вартість залежить від процедури й плану лікування - її назве адміністратор, коли передзвонить після запису. Я не можу називати ціни, щоб не ввести вас в оману.',
      card: BOOK_CARD }) },
    { re: /запис|консультац|прийом|візит|лікар/i, reply: () => ({
      text: 'Залиште заявку - адміністратор передзвонить, уточнить, що турбує, і підбере зручний час у лікарки.',
      card: BOOK_CARD }) },
    // No \b here: in JS it only knows Latin letters, so it never matches after a Cyrillic word.
    { re: /^\s*(привіт|вітаю|добр\S* (день|ранок|вечір)|hello|hi)(?=$|[\s!,.?)])/i, reply: () => ({
      text: 'Вітаю! Я AI-помічник DermaLens. Можу підказати щодо догляду за вашим планом, прийняти фото шкіри для щоденника й передати питання лікарці.',
      replies: ['Що з доглядом сьогодні?', 'Як зробити фото?'] }) },
    { re: /дякую|спасибі|дяки/i, reply: () => ({ text: 'Будь ласка! Якщо щось зміниться - пишіть або надсилайте фото, я поруч.' }) },
  ];

  const photoReply = (photos) => {
    const checks = photos.map((p) => p.check);
    const worstB = checks.reduce((a, c) => (Math.abs(c.brightness - 128) > Math.abs(a.brightness - 128) ? c : a));
    const minSharp = Math.min(...checks.map((c) => c.sharpness));
    const light = worstB.brightness < 70 ? ['темнувато', false] : worstB.brightness > 205 ? ['пересвічено', false] : ['добре', true];
    const sharp = minSharp < 40 ? ['розмито', false] : ['чітко', true];
    const ok = light[1] && sharp[1];
    const rows = [['Освітлення', light[0], light[1]], ['Чіткість', sharp[0], sharp[1]], ['Кількість фото', String(photos.length), true]];
    const text = ok
      ? `Фото збережено в щоденник. Якість хороша - лікарка зможе порівняти з попередніми тижнями.\n${NO_DIAGNOSIS} Я передала фото їй, відповідь буде в робочий час.`
      : `Фото збережено, але ${!light[1] ? 'освітлення варто покращити' : 'кадр трохи розмитий'} - так лікарці складніше порівняти тижні.\n- Станьте обличчям до вікна, без спалаху.\n- Тримайте телефон нерухомо й торкніться екрана, щоб сфокусувати.\nЯ все одно передала фото лікарці. ${NO_DIAGNOSIS}`;
    return { text, tag: '✦ Фото тижня', card: { type: 'photo-check', rows }, after: SENT_CARD(photos[0].thumb), replies: ok ? ['Що з доглядом сьогодні?', 'Записатися на консультацію'] : ['Як зробити фото?', 'Записатися на консультацію'] };
  };

  const demoReply = (text, photos) => {
    const urgent = RULES[0];
    if (text && urgent.re.test(text)) return urgent.reply();
    if (photos.length) return photoReply(photos);
    for (const r of RULES) if (r.re.test(text)) return r.reply();
    return {
      text: 'Дякую, я записала ваше питання. Я допомагаю з доглядом за вашим планом і фото шкіри, а все, що стосується лікування, вирішує лікарка - передаю їй.',
      card: { type: 'routine', title: 'Питання передано', sub: 'Лікарка відповість у робочий час', tag: 'Передано' },
      replies: ['Що з доглядом сьогодні?', 'Записатися на консультацію'],
    };
  };

  /* ---------------- Real AI (worker/) ---------------- */
  const askAI = async (photos) => {
    const history = messages.slice(-20).map((m, i, arr) => ({
      role: m.role,
      text: m.text || '',
      // Фото надсилаємо лише з останнього повідомлення - так запит менший.
      images: i === arr.length - 1 && m.role === 'user'
        ? photos.map((p) => ({ media_type: 'image/jpeg', data: p.full.split(',')[1] }))
        : [],
    }));
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 60000);
    try {
      const res = await fetch(`${ENDPOINT}/chat`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ messages: history }), signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data.reply) throw new Error('empty');
      // House style: a plain hyphen instead of the long dash.
      const out = { text: String(data.reply).replace(/—/g, '-'), tag: '✦ AI-помічник' };
      if (data.triage === 'urgent') out.card = { type: 'urgent', title: 'Позначено: терміново', sub: 'Лікарка побачить першочергово', tag: 'Терміново' };
      else if (photos.length) out.after = SENT_CARD(photos[0].thumb);
      return out;
    } finally { clearTimeout(timer); }
  };

  /* ---------------- Send ---------------- */
  const send = async (textArg) => {
    const text = (textArg ?? input.value).trim();
    const photos = textArg != null ? [] : pending.slice();
    if (busy || (!text && !photos.length)) return;
    busy = true;
    messages.push({ role: 'user', text, photos: photos.map((p) => p.thumb) });
    if (textArg == null) { input.value = ''; pending = []; renderPreviews(); autosize(); }
    setHint('');
    updateSend();
    render(); save(); scrollToEnd();
    toDiary({ role: 'user', text, photos: photos.length, quality: qualityTags(photos), triage: RULES[0].re.test(text) ? 'urgent' : 'none' });
    track('ai_chat_send', { photos: photos.length, mode: ENDPOINT ? 'ai' : 'demo' });

    const hide = showTyping();
    let reply;
    const started = performance.now();
    if (ENDPOINT) {
      try { reply = await askAI(photos); }
      catch { reply = { ...demoReply(text, photos), note: 'AI зараз недоступний - показую підготовлену відповідь.' }; }
    } else {
      reply = demoReply(text, photos);
    }
    // Природна пауза «друкує…» для демо, щоб відповідь не з'являлась миттєво.
    const wait = Math.max(0, (reduce ? 300 : 900 + Math.min(text.length * 8, 700)) - (performance.now() - started));
    await new Promise((r) => setTimeout(r, wait));
    hide();

    const { after, ...first } = reply;
    messages.push({ role: 'assistant', ...first, replies: after ? undefined : first.replies });
    if (after) messages.push({ role: 'assistant', text: '', card: after, replies: first.replies });
    const cardTitle = (first.card && first.card.type !== 'photo-check' && first.card.title) || (after && after.title);
    toDiary({
      role: 'assistant',
      text: [first.text, cardTitle && `[${cardTitle}]`].filter(Boolean).join('\n'),
      triage: first.card?.type === 'urgent' ? 'urgent' : (after || first.card?.type === 'routine') ? 'routine' : 'none',
      mode: ENDPOINT && !first.note ? 'ai' : 'demo',
    });
    if (store) store.chats.touch(chatId, { text: text || `Фото шкіри (${photos.length})`, urgent: first.card?.type === 'urgent' || RULES[0].re.test(text) });
    busy = false;
    updateSend();
    render(); save(); scrollToEnd();
    track('ai_chat_reply', { triage: reply.card?.type || (after ? 'routine' : 'none') });
    if (!matchMedia('(max-width: 767px)').matches) input.focus();
  };

  /* ---------------- Events ---------------- */
  form.addEventListener('submit', (e) => { e.preventDefault(); send(); });
  input.addEventListener('input', () => { autosize(); updateSend(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
  });
  fileInput.addEventListener('change', () => { addFiles(fileInput.files); fileInput.value = ''; });
  input.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { e.preventDefault(); addFiles(files); }
  });
  ['dragenter', 'dragover'].forEach((t) => form.addEventListener(t, (e) => {
    if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); form.classList.add('is-dragover'); }
  }));
  ['dragleave', 'drop'].forEach((t) => form.addEventListener(t, (e) => {
    if (t === 'dragleave' && form.contains(e.relatedTarget)) return;
    form.classList.remove('is-dragover');
  }));
  form.addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files); });

  document.addEventListener('click', (e) => {
    const s = e.target.closest('[data-prompt]');
    if (s) {
      const q = s.dataset.prompt;
      if (q === 'Надіслати фото') { fileInput.click(); return; }
      if (q === 'Записатися на консультацію') {
        if (window.CD_BOOKING) window.CD_BOOKING.open('chat-reply', s); else location.href = 'index.html?book=chat-reply';
        return;
      }
      send(q);
      return;
    }
    // «Записатися» in the composer, action card and reply cards: open the form right here, without leaving the diary.
    const book = e.target.closest('a[href^="index.html?book="]');
    if (book && window.CD_BOOKING) {
      e.preventDefault();
      window.CD_BOOKING.open(new URL(book.href).searchParams.get('book') || 'chat', book);
      return;
    }
    const a = e.target.closest('[data-action]');
    if (a?.dataset.action === 'photo') fileInput.click();
    if (a?.dataset.action === 'care') send('Що з доглядом сьогодні?');
  });
  /* ---------------- Gate: the diary opens after the first booking ---------------- */
  // New visitors see «Записатися на консультацію» instead of the composer. Unlocked when this device
  // has sent a booking (localStorage) or the account has one in Firestore (e.g. after Google sign-in).
  const BOOKED_KEY = 'cosmoderm-booked';
  const gate = $('[data-gate]');
  const gateSignIn = $('[data-gate-sign-in]');
  const introSub = $('.chat-intro__sub');
  const SUB_OPEN = introSub.textContent;
  const SUB_LOCKED = 'Спершу запишіться на консультацію - після заявки тут можна питати про догляд і надсилати фото. Діагноз ставить лише лікар.';
  const bookedHere = () => { try { return localStorage.getItem(BOOKED_KEY) === '1'; } catch { return false; } };
  let locked = !bookedHere();
  const paintGate = () => {
    page.classList.toggle('is-locked', locked);
    gate.hidden = !locked;
    introSub.textContent = locked ? SUB_LOCKED : SUB_OPEN;
    if (locked) newChatBtn.hidden = true;
  };
  const unlock = () => {
    try { localStorage.setItem(BOOKED_KEY, '1'); } catch { /* not critical */ }
    if (!locked) return;
    locked = false; paintGate(); render();
    track('ai_chat_unlock');
  };
  const checkCloudBooking = async () => {
    if (!locked || !store) return;
    try { if ((await store.booking.listMine()).length) unlock(); } catch { /* stays locked */ }
  };
  window.addEventListener('cd:user', (e) => {
    const u = e.detail;
    if (gateSignIn) gateSignIn.hidden = !u || !u.isAnonymous;
    checkCloudBooking();
  });
  gateSignIn?.addEventListener('click', () => window.CD_SIGN_IN && window.CD_SIGN_IN('chat-gate'));

  // After a booking from the diary: a note in the conversation that leads to «Мій щоденник», where the status is.
  window.addEventListener('cd:booking-success', () => {
    const first = locked;
    unlock();
    messages.push({
      role: 'assistant', tag: '✦ Запис на консультацію',
      text: first
        ? 'Заявку надіслано - адміністраторка зателефонує у робочий час клініки й підбере час. Статус заявки - у «Мій щоденник».\n\nЩоденник уже відкрито: поки чекаєте дзвінка, можете запитати про догляд або надіслати фото - я передам їх лікарці.'
        : 'Заявку надіслано. Адміністраторка зателефонує у робочий час клініки й підбере час. Статус заявки - у «Мій щоденник».',
      card: { type: 'routine', title: 'Заявка на консультацію', sub: 'Нова - чекає дзвінка', tag: 'Надіслано', link: { label: 'Мій щоденник', href: 'account.html' } },
    });
    render(); save(); scrollToEnd();
  });
  newChatBtn.addEventListener('click', () => {
    messages = []; pending = []; busy = false;
    try { localStorage.removeItem(STORE_KEY); } catch { /* ignore */ }
    chatId = newId(); keepChatId(); // the diary in Firestore stays; a new chat gets a new id
    renderPreviews(); render(); updateSend();
    window.scrollTo({ top: 0 });
    input.focus();
    track('ai_chat_new');
  });

  /* ---------------- Start ---------------- */
  // The full placeholder wraps and gets cut on phones - use a short one there.
  const mq = matchMedia('(max-width: 767px)');
  const setPlaceholder = () => { input.placeholder = mq.matches ? 'Питання або фото шкіри…' : 'Запитайте про догляд або опишіть, що турбує…'; };
  setPlaceholder();
  mq.addEventListener?.('change', setPlaceholder);

  load();
  paintGate();
  if (store && locked) store.ready().then(checkCloudBooking);
  render();
  const q = new URLSearchParams(location.search).get('q');
  if (q) { input.value = q.slice(0, 2000); autosize(); }
  updateSend();
  if (messages.length) scrollToEnd();

  // Where the diary is saved - shown under the chat; depends on sign-in.
  const sync = $('[data-sync]');
  const paintSync = (u) => {
    if (!sync || !store) return;
    sync.textContent = !u || store.mode !== 'cloud'
      ? 'Щоденник зараз зберігається лише в цьому браузері.'
      : u.isAnonymous
        ? 'Щоденник зберігається в хмарі (Firebase), але лише на цьому пристрої. Увійдіть з Google, щоб відкрити його з будь-якого телефона. Фото лишаються на вашому пристрої.'
        : `Щоденник збережено у вашому акаунті ${u.email}. Фото лишаються на вашому пристрої. Не пишіть адресу чи паспортні дані.`;
    sync.hidden = false;
  };
  window.addEventListener('cd:user', (e) => paintSync(e.detail));

  // chat.html?chat=ID - reopen a conversation from the cloud diary («Мій щоденник»).
  const openId = new URLSearchParams(location.search).get('chat');
  if (store && openId) {
    store.ready().then(async (mode) => {
      if (mode !== 'cloud') return;
      try {
        const entries = await store.diary.listChat(openId);
        if (!entries.length) return;
        chatId = openId.slice(0, 40); keepChatId();
        messages = entries.map((e) => {
          if (e.role === 'user') {
            const note = e.photos ? `${e.photos} фото - лишились на пристрої, з якого їх надсилали` : undefined;
            return { role: 'user', text: e.text || '', photos: [], ...(note ? { note } : {}) };
          }
          const lines = String(e.text || '').split('\n');
          const last = lines[lines.length - 1];
          const cardTitle = /^\[.+\]$/.test(last) ? last.slice(1, -1) : '';
          const text = (cardTitle ? lines.slice(0, -1) : lines).join('\n');
          const card = e.triage === 'urgent'
            ? { type: 'urgent', title: 'Позначено: терміново', sub: 'Лікарка побачить першочергово', tag: 'Терміново' }
            : cardTitle ? { type: 'routine', title: cardTitle, sub: 'Збережено в щоденнику', tag: 'Передано' } : undefined;
          return { role: 'assistant', text, tag: '✦ AI-помічник', ...(card ? { card } : {}) };
        });
        save(); render(); scrollToEnd();
        track('ai_chat_open', { from: 'diary' });
      } catch (err) { console.warn('[DermaLens] Не вдалося відкрити розмову', err && (err.code || err.message)); }
      finally { history.replaceState(null, '', location.pathname); }
    });
  }
})();
