// CosmoDerm - Firebase connection (window.CD_STORE).
//
// Main scenario: the patient sends photos and questions in the AI diary (chat.html),
// gets care advice, and if something is wrong - books a consultation (index.html).
// - chat.html: every message is added to users/{uid}/diary/{entry} - text, photo count and
//   photo quality, urgency. Photos stay in the browser.
// - index.html booking form: a request goes to bookings/{id} - write-only from the site,
//   only the clinic reads it (Firebase console). Linked to the diary by chatId.
// - demo.html ("Фото тижня"): progress users/{uid}/demo/state - choices only.
//
// Firebase loads only when a page first needs it (the landing page loads it on submit).
//
// Sign-in is anonymous (no name, no email). Access is limited by firestore.rules.
// Without firebase-config.js, or if Firebase is blocked or slow, both pages keep working
// from this browser (localStorage) and say so on screen.
(() => {
  const SDK = 'https://www.gstatic.com/firebasejs/13.4.0/';
  const LOCAL_KEY = 'cosmoderm-demo-v1';
  const TIMEOUT_MS = 6000;

  const local = {
    load() { try { return JSON.parse(localStorage.getItem(LOCAL_KEY)); } catch { return null; } },
    save(v) {
      try { localStorage.setItem(LOCAL_KEY, JSON.stringify(v)); }
      catch { // quota: keep progress, drop the large own photo
        try { localStorage.setItem(LOCAL_KEY, JSON.stringify({ ...v, extras: { ...v.extras, ownPhoto: null } })); } catch { /* storage off */ }
      }
    },
    clear() { try { localStorage.removeItem(LOCAL_KEY); } catch { /* storage off */ } },
  };

  const withTimeout = (p, ms) => Promise.race([p, new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);
  const warn = (e) => console.warn('[CosmoDerm] Firebase недоступний - прогрес зберігається лише в цьому браузері.', e && e.message);

  let cloud = null; // { fs, db, uid, ref }
  let mode = 'local';

  let started = null;
  const ready = () => started || (started = (async () => {
    const config = window.COSMODERM_FIREBASE;
    if (!config) return mode;
    try {
      const [appSdk, authSdk, fs] = await withTimeout(Promise.all([
        import(`${SDK}firebase-app.js`),
        import(`${SDK}firebase-auth.js`),
        import(`${SDK}firebase-firestore.js`),
      ]), TIMEOUT_MS);
      const app = appSdk.initializeApp(config);
      const { user } = await withTimeout(authSdk.signInAnonymously(authSdk.getAuth(app)), TIMEOUT_MS);
      const db = fs.getFirestore(app);
      cloud = { fs, db, uid: user.uid, ref: fs.doc(db, 'users', user.uid, 'demo', 'state') };
      mode = 'cloud';
    } catch (e) { warn(e); }
    return mode;
  })());

  // Shared fields only - the same shape firestore.rules accepts.
  const pick = (s) => ({
    patient: s.patient ?? null,
    plan: Array.isArray(s.plan) ? s.plan.slice(0, 8).map(Boolean) : [],
    saved: !!s.saved,
    photo: ['none', 'demo', 'own'].includes(s.photo) ? s.photo : 'none',
    check: s.check && s.check.light ? { light: s.check.light, sharp: s.check.sharp } : {},
    asked: Array.isArray(s.asked) ? s.asked.filter(Number.isInteger).slice(-10) : [],
  });

  window.CD_STORE = {
    ready,
    get mode() { return mode; },

    // → { patient, plan, saved, photo, check, asked, extras } or null
    async load() {
      await ready();
      const saved = local.load();
      if (!cloud) return saved;
      try {
        const snap = await withTimeout(cloud.fs.getDoc(cloud.ref), TIMEOUT_MS);
        if (!snap.exists()) return saved;
        const data = pick(snap.data());
        // Local extras (own photo, typed text) belong to the same patient only.
        const extras = saved && saved.patient === data.patient ? saved.extras : {};
        return { ...data, extras };
      } catch (e) { warn(e); return saved; }
    },

    // state: shared fields; extras: stays in this browser only
    async save(state, extras = {}) {
      const shared = pick(state);
      local.save({ ...shared, extras });
      await ready();
      if (!cloud) return;
      try { await cloud.fs.setDoc(cloud.ref, { ...shared, updatedAt: cloud.fs.serverTimestamp() }); }
      catch (e) { warn(e); }
    },

    async clear() {
      local.clear();
      await ready();
      if (!cloud) return;
      try { await cloud.fs.deleteDoc(cloud.ref); } catch (e) { warn(e); }
    },

    // Booking request. Returns 'cloud' when saved in Firestore, 'local' when Firebase is off
    // (the form then works as a demo). Throws if Firebase is on but the request failed,
    // so the form can show its error and the patient can retry.
    booking: {
      async add(b) {
        await ready();
        // Firebase configured but unreachable: never pretend the request was sent.
        if (!cloud) { if (window.COSMODERM_FIREBASE) throw new Error('firebase-unavailable'); return 'local'; }
        const { fs } = cloud;
        await withTimeout(fs.addDoc(fs.collection(cloud.db, 'bookings'), {
          uid: cloud.uid,
          name: String(b.name || '').trim().slice(0, 80),
          phone: String(b.phone || ''),
          reason: String(b.reason || ''),
          time: String(b.time || ''),
          source: String(b.source || '').slice(0, 40),
          chatId: String(b.chatId || '').slice(0, 40),
          consent: b.consent === true,
          createdAt: fs.serverTimestamp(),
        }), TIMEOUT_MS * 2);
        return 'cloud';
      },
    },

    // AI skin diary: append-only entries the clinic can read. Same shape as firestore.rules.
    diary: {
      async add(entry) {
        await ready();
        if (!cloud) return false;
        const q = entry.quality && entry.quality.light ? { light: entry.quality.light, sharp: entry.quality.sharp } : {};
        try {
          await cloud.fs.addDoc(cloud.fs.collection(cloud.db, 'users', cloud.uid, 'diary'), {
            chatId: String(entry.chatId || '').slice(0, 40),
            role: entry.role === 'assistant' ? 'assistant' : 'user',
            text: String(entry.text || '').slice(0, 4000),
            photos: Math.max(0, Math.min(4, entry.photos | 0)),
            quality: q,
            triage: ['none', 'routine', 'urgent'].includes(entry.triage) ? entry.triage : 'none',
            mode: entry.mode === 'ai' ? 'ai' : 'demo',
            createdAt: cloud.fs.serverTimestamp(),
          });
          return true;
        } catch (e) { warn(e); return false; }
      },
      // Newest first; [] when Firebase is off.
      async list(max = 50) {
        await ready();
        if (!cloud) return [];
        const { fs } = cloud;
        try {
          const snap = await withTimeout(fs.getDocs(fs.query(fs.collection(cloud.db, 'users', cloud.uid, 'diary'), fs.orderBy('createdAt', 'desc'), fs.limit(max))), TIMEOUT_MS);
          return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        } catch (e) { warn(e); return []; }
      },
    },
  };
})();
