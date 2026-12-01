// Home page chat - a looping visual demo of the AI chat (section «Питання між візитами»).
// When the section is on screen: the patient's question appears → the assistant "types" → the answer →
// the triage card slides in and its tag pops → quick replies → a question is typed into the AI-chat field
// and "sent". Pause, then the scene replays. Off screen everything stays visible and still.
// All text lives in the HTML, so screen readers and reduced-motion users get the full static content.
(() => {
  const root = document.querySelector('[data-home-chat]');
  if (!root || matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const q = (s) => root.querySelector(s);
  const steps = {
    patient: q('.bubble--patient'),
    assistant: q('.assistant-row'),
    triage: q('.triage'),
    replies: q('.quick-replies'),
    field: q('.ai-chat'),
  };
  if (Object.values(steps).some((n) => !n)) return;
  const bubble = q('.bubble--assistant');
  const tag = q('.triage .tag');
  const chips = [...steps.replies.children];
  const ph = q('.ai-chat__placeholder');
  const sendBtn = q('.ai-chat__send');
  const PH = ph.textContent;
  const TYPED = ['Що з доглядом сьогодні?', 'Коли наступне фото?'];

  root.classList.add('hc');
  let timers = [], running = false, round = 0;
  const at = (ms, fn) => timers.push(setTimeout(fn, ms));
  const clear = () => { timers.forEach(clearTimeout); timers = []; };

  const show = (n) => n.classList.add('is-in');
  const resetScene = () => {
    Object.values(steps).forEach((n) => n.classList.remove('is-in'));
    chips.forEach((c) => c.classList.remove('is-in'));
    bubble.classList.remove('is-typing');
    tag?.classList.remove('is-pop');
    sendBtn.classList.remove('is-pulse');
    ph.textContent = PH; ph.classList.remove('is-typed');
  };
  const showAll = () => {
    clear(); resetScene();
    root.classList.remove('hc--play');
  };

  const typeInto = (text, start, speed = 55) => {
    ph.classList.add('is-typed');
    for (let i = 1; i <= text.length; i++) at(start + i * speed, () => { ph.textContent = text.slice(0, i); });
    return start + text.length * speed;
  };

  const play = () => {
    clear(); resetScene();
    root.classList.add('hc--play');
    // force the hidden state to apply before steps animate in
    void root.offsetWidth;
    at(300, () => show(steps.patient));
    at(1100, () => { bubble.classList.add('is-typing'); show(steps.assistant); });
    at(2600, () => bubble.classList.remove('is-typing'));
    at(3500, () => show(steps.triage));
    at(4200, () => tag?.classList.add('is-pop'));
    at(4800, () => show(steps.replies));
    chips.forEach((c, i) => at(4900 + i * 160, () => c.classList.add('is-in')));
    at(5600, () => show(steps.field));
    const typed = TYPED[round++ % TYPED.length];
    const end = typeInto(typed, 6300);
    at(end + 350, () => sendBtn.classList.add('is-pulse'));
    at(end + 800, () => { ph.textContent = PH; ph.classList.remove('is-typed'); sendBtn.classList.remove('is-pulse'); });
    at(end + 3800, () => { root.classList.add('hc--out'); });
    at(end + 4400, () => { root.classList.remove('hc--out'); if (running) play(); });
  };

  new IntersectionObserver(([en]) => {
    if (en.isIntersecting && !running) { running = true; play(); }
    else if (!en.isIntersecting && running) { running = false; showAll(); }
  }, { threshold: 0.35 }).observe(root);
})();
