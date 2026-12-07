(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  // Analytics hook (spec: booking_open / booking_submit / booking_success / booking_error)
  const track = (event, data = {}) => {
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({ event, ...data });
  };

  /* ---------- Header shadow on scroll ---------- */
  const header = $('.site-header');
  const onScroll = () => header.classList.toggle('is-scrolled', window.scrollY > 8);
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });

  /* ---------- Statement: words fill with colour while scrolling ---------- */
  const lead = $('.statement .lead');
  if (lead && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const text = lead.textContent.trim();
    lead.setAttribute('aria-label', text);
    lead.innerHTML = text.split(/\s+/).map((w) => `<span class="w" aria-hidden="true">${w}</span>`).join(' ');
    lead.classList.add('is-scrubbing');
    const words = $$('.w', lead);
    let ticking = false;
    const paint = () => {
      ticking = false;
      const r = lead.getBoundingClientRect();
      const vh = window.innerHeight;
      // 0 when the paragraph top reaches 85% of the viewport, 1 when its bottom reaches 55%
      const start = vh * 0.85;
      const end = vh * 0.55;
      const p = Math.min(1, Math.max(0, (start - r.top) / (r.height + start - end)));
      const lit = Math.round(p * words.length);
      words.forEach((w, i) => w.classList.toggle('is-on', i < lit));
    };
    const requestPaint = () => { if (!ticking) { ticking = true; requestAnimationFrame(paint); } };
    window.addEventListener('scroll', requestPaint, { passive: true });
    window.addEventListener('resize', requestPaint);
    paint();
  }

  /* ---------- FAQ accordion: one open at a time ---------- */
  $$('.faq-item').forEach((item) => {
    const btn = $('.faq-q', item);
    btn.addEventListener('click', () => {
      const willOpen = !item.classList.contains('is-open');
      $$('.faq-item.is-open').forEach((o) => {
        o.classList.remove('is-open');
        $('.faq-q', o).setAttribute('aria-expanded', 'false');
      });
      if (willOpen) {
        item.classList.add('is-open');
        btn.setAttribute('aria-expanded', 'true');
      }
    });
  });

  /* ---------- Quiz ---------- */
  const quizResult = $('#quiz-result');
  $$('.quiz-option').forEach((opt) => {
    opt.addEventListener('click', () => {
      $$('.quiz-option').forEach((o) => o.setAttribute('aria-pressed', String(o === opt)));
      if (opt.dataset.quiz === 'plan') {
        quizResult.textContent = '';
        window.CD_BOOKING?.open('quiz', opt);
      } else {
        quizResult.innerHTML = 'Чудово! Якщо захочете підтримати результат - <a href="https://instagram.com/cosmodermlviv" target="_blank" rel="noopener">напишіть нам в Instagram</a>.';
      }
    });
  });

  /* ---------- Sticky CTA (mobile): after hero, hidden near CTA banner / footer ---------- */
  const sticky = $('#sticky-cta');
  const hero = $('.hero');
  const blockers = [$('#cta'), $('#footer')];
  let heroGone = false;
  const blockerVisible = new Set();
  const updateSticky = () => sticky.classList.toggle('is-visible', heroGone && blockerVisible.size === 0);

  new IntersectionObserver(([entry]) => {
    heroGone = !entry.isIntersecting && entry.boundingClientRect.top < 0;
    updateSticky();
  }).observe(hero);

  const blockObs = new IntersectionObserver((entries) => {
    entries.forEach((en) => (en.isIntersecting ? blockerVisible.add(en.target) : blockerVisible.delete(en.target)));
    updateSticky();
  });
  blockers.forEach((b) => blockObs.observe(b));
})();
