// DermaLens - Firebase connection (window.CD_STORE).
//
// Main scenario: the patient sends photos and questions in the AI diary (chat.html),
// gets care advice, and if something is wrong - books a consultation (index.html).
// The patient sees everything in «Мій щоденник» (account.html).
//
// Sign-in:
// - Everyone starts anonymously (no name, no email) - the diary works right away.
// - «Увійти з Google» LINKS the same account to Google, so everything written before stays.
//   After that the diary opens on any device with the same Google account.
//
// Data (shapes match firestore.rules):
//   users/{uid}                  profile: name, email, phone, createdAt, updatedAt  (read, create, update)
//   users/{uid}/chats/{chatId}   conversation: title, lastText, messageCount, urgent, startedAt, lastMessageAt
//   users/{uid}/diary/{entry}    every message: text, photo count + quality, urgency (append-only)
//   bookings/{id}                consultation request with status - the patient reads only their own
//   users/{uid}/demo/state       "Фото тижня" demo progress
// Photos never leave the device.
//
// Firebase loads only when a page first needs it. Without firebase-config.js, or if Firebase
// is blocked or slow, pages keep working from this browser (localStorage) and say so on screen.
(() => {
  const SDK = 'https://www.gstatic.com/firebasejs/13.4.0/';
  const LOCAL_KEY = 'cosmoderm-demo-v1';
  const CHAT_KEYS = ['cosmoderm-chat-v1', 'cosmoderm-chat-id'];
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
  const warn = (e) => console.warn('[DermaLens] Firebase недоступний - дані зберігаються лише в цьому браузері.', e && (e.code || e.message));

  let cloud = null; // { fs, db, A (auth SDK), auth }
  let mode = 'local';
  const listeners = new Set();

  const uid = () => cloud && cloud.auth.currentUser && cloud.auth.currentUser.uid;
  const summary = (u) => (u ? {
    uid: u.uid,
    isAnonymous: u.isAnonymous,
    name: u.displayName || '',
    email: u.email || '',
    photo: u.photoURL || '',
  } : null);
  const emit = () => { const u = summary(cloud && cloud.auth.currentUser); listeners.forEach((cb) => { try { cb(u); } catch { /* listener error */ } }); };

  let started = null;
  const ready = () => started || (started = (async () => {
    const config = window.COSMODERM_FIREBASE;
    if (!config) return mode;
    try {
      const [appSdk, A, fs] = await withTimeout(Promise.all([
        import(`${SDK}firebase-app.js`),
        import(`${SDK}firebase-auth.js`),
        import(`${SDK}firebase-firestore.js`),
      ]), TIMEOUT_MS);
      const app = appSdk.initializeApp(config);
      const auth = A.getAuth(app);
      auth.languageCode = 'uk';
      // Keep a returning Google user signed in; only start anonymously when nobody is.
      await withTimeout(auth.authStateReady(), TIMEOUT_MS);
      if (!auth.currentUser) await withTimeout(A.signInAnonymously(auth), TIMEOUT_MS);
      cloud = { fs, db: fs.getFirestore(app), A, auth };
      mode = 'cloud';
      A.onAuthStateChanged(auth, emit);
    } catch (e) { warn(e); }
    return mode;
  })());

  const col = (...path) => cloud.fs.collection(cloud.db, ...path);
  const ref = (...path) => cloud.fs.doc(cloud.db, ...path);
  const millis = (t) => (t && t.toMillis ? t.toMillis() : 0);

  // Shared fields only - the same shape firestore.rules accepts.
  const pick = (s) => ({
    patient: s.patient ?? null,
    plan: Array.isArray(s.plan) ? s.plan.slice(0, 8).map(Boolean) : [],
    saved: !!s.saved,
    photo: ['none', 'demo', 'own'].includes(s.photo) ? s.photo : 'none',
    check: s.check && s.check.light ? { light: s.check.light, sharp: s.check.sharp } : {},
    asked: Array.isArray(s.asked) ? s.asked.filter(Number.isInteger).slice(-10) : [],
  });

  const knownChats = new Map(); // chatId → { urgent } for chats already in Firestore

  window.CD_STORE = {
    ready,
    get mode() { return mode; },

    /* ---------- Sign-in ---------- */
    auth: {
      get user() { return summary(cloud && cloud.auth.currentUser); },
      // cb(user | null) now and on every change
      onChange(cb) {
        listeners.add(cb);
        ready().then(() => cb(summary(cloud && cloud.auth.currentUser)));
        return () => listeners.delete(cb);
      },
      // Google sign-in. An anonymous account is linked (same uid, data kept).
      // If this Google account already has a DermaLens diary, we switch to it.
      async signInWithGoogle() {
        await ready();
        if (!cloud) throw new Error('firebase-unavailable');
        const { A, auth } = cloud;
        const provider = new A.GoogleAuthProvider();
        provider.setCustomParameters({ prompt: 'select_account' });
        const current = auth.currentUser;
        try {
          if (current && current.isAnonymous) await A.linkWithPopup(current, provider);
          else await A.signInWithPopup(auth, provider);
        } catch (e) {
          if (e.code === 'auth/credential-already-in-use' || e.code === 'auth/email-already-in-use') {
            const cred = A.GoogleAuthProvider.credentialFromError(e);
            if (!cred) throw e;
            await A.signInWithCredential(auth, cred);
          } else throw e;
        }
        knownChats.clear();
        await CD_STORE.profile.ensure();
        emit();
        return summary(auth.currentUser);
      },
      // Sign out, forget this device's chat, and continue anonymously.
      async signOut() {
        await ready();
        CHAT_KEYS.forEach((k) => { try { localStorage.removeItem(k); } catch { /* ignore */ } });
        if (!cloud) return;
        knownChats.clear();
        await cloud.A.signOut(cloud.auth);
        await cloud.A.signInAnonymously(cloud.auth);
        emit();
      },
    },

    /* ---------- Profile: users/{uid} ---------- */
    profile: {
      async get() {
        await ready();
        if (!cloud) return null;
        const snap = await withTimeout(cloud.fs.getDoc(ref('users', uid())), TIMEOUT_MS);
        return snap.exists() ? snap.data() : null;
      },
      // Create the profile on first Google sign-in (name and email from Google).
      async ensure() {
        await ready();
        if (!cloud) return null;
        const u = cloud.auth.currentUser;
        const existing = await CD_STORE.profile.get();
        if (existing) {
          if (u.email && existing.email !== u.email) await CD_STORE.profile.save({ email: u.email });
          return existing;
        }
        return CD_STORE.profile.save({ name: u.displayName || '', phone: '' });
      },
      // Update name and/or phone. Email always comes from the sign-in account.
      async save(fields) {
        await ready();
        if (!cloud) throw new Error('firebase-unavailable');
        const { fs } = cloud;
        const u = cloud.auth.currentUser;
        const r = ref('users', u.uid);
        const snap = await withTimeout(fs.getDoc(r), TIMEOUT_MS);
        const prev = snap.exists() ? snap.data() : {};
        const data = {
          name: String(fields.name ?? prev.name ?? '').trim().slice(0, 80),
          phone: String(fields.phone ?? prev.phone ?? ''),
          email: u.email || '',
          updatedAt: fs.serverTimestamp(),
        };
        if (snap.exists()) await withTimeout(fs.updateDoc(r, data), TIMEOUT_MS);
        else await withTimeout(fs.setDoc(r, { ...data, createdAt: fs.serverTimestamp() }), TIMEOUT_MS);
        return data;
      },
    },

    /* ---------- Conversations: users/{uid}/chats/{chatId} ---------- */
    chats: {
      // Called after every message: creates the chat on the first one, then updates it.
      async touch(chatId, { text = '', urgent = false } = {}) {
        await ready();
        if (!cloud || !chatId) return;
        const { fs } = cloud;
        const r = ref('users', uid(), 'chats', String(chatId).slice(0, 40));
        const short = String(text).replace(/\s+/g, ' ').trim();
        try {
          let known = knownChats.get(chatId);
          if (!known) {
            const snap = await withTimeout(fs.getDoc(r), TIMEOUT_MS);
            known = snap.exists() ? { urgent: !!snap.data().urgent } : null;
          }
          if (known) {
            await fs.updateDoc(r, {
              lastText: short.slice(0, 200),
              messageCount: fs.increment(1),
              urgent: known.urgent || !!urgent,
              lastMessageAt: fs.serverTimestamp(),
            });
          } else {
            await fs.setDoc(r, {
              title: (short || 'Фото шкіри').slice(0, 80),
              lastText: short.slice(0, 200),
              messageCount: 1,
              urgent: !!urgent,
              startedAt: fs.serverTimestamp(),
              lastMessageAt: fs.serverTimestamp(),
            });
          }
          knownChats.set(chatId, { urgent: (known && known.urgent) || !!urgent });
        } catch (e) { warn(e); }
      },
      // Newest first.
      async list(max = 50) {
        await ready();
        if (!cloud) return [];
        const { fs } = cloud;
        const snap = await withTimeout(fs.getDocs(fs.query(col('users', uid(), 'chats'), fs.orderBy('lastMessageAt', 'desc'), fs.limit(max))), TIMEOUT_MS);
        return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      },
    },

    /* ---------- Bookings ---------- */
    // add: 'cloud' when saved, 'local' when Firebase is off (the form then works as a demo).
    // Throws if Firebase is on but the request failed, so the form can show its error.
    booking: {
      async add(b) {
        await ready();
        // Firebase configured but unreachable: never pretend the request was sent.
        if (!cloud) { if (window.COSMODERM_FIREBASE) throw new Error('firebase-unavailable'); return 'local'; }
        const { fs } = cloud;
        await withTimeout(fs.addDoc(col('bookings'), {
          uid: uid(),
          name: String(b.name || '').trim().slice(0, 80),
          phone: String(b.phone || ''),
          reason: String(b.reason || ''),
          time: String(b.time || ''),
          source: String(b.source || '').slice(0, 40),
          chatId: String(b.chatId || '').slice(0, 40),
          consent: b.consent === true,
          status: 'new',
          createdAt: fs.serverTimestamp(),
        }), TIMEOUT_MS * 2);
        return 'cloud';
      },
      // The patient's own requests, newest first. The clinic changes status in the console.
      async listMine() {
        await ready();
        if (!cloud) return [];
        const { fs } = cloud;
        const snap = await withTimeout(fs.getDocs(fs.query(col('bookings'), fs.where('uid', '==', uid()))), TIMEOUT_MS);
        return snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => millis(b.createdAt) - millis(a.createdAt));
      },
    },

    /* ---------- Treatment plan from the clinic: users/{uid}/plan/current (read-only) ---------- */
    // Filled by the clinic in the Firebase console. null when there is none yet (or rules not published).
    plan: {
      async get() {
        await ready();
        if (!cloud) return null;
        try {
          const snap = await withTimeout(cloud.fs.getDoc(ref('users', uid(), 'plan', 'current')), TIMEOUT_MS);
          return snap.exists() ? snap.data() : null;
        } catch (e) { warn(e); return null; }
      },
    },

    /* ---------- AI skin diary: users/{uid}/diary (append-only) ---------- */
    diary: {
      async add(entry) {
        await ready();
        if (!cloud) return false;
        const q = entry.quality && entry.quality.light ? { light: entry.quality.light, sharp: entry.quality.sharp } : {};
        try {
          await cloud.fs.addDoc(col('users', uid(), 'diary'), {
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
          const snap = await withTimeout(fs.getDocs(fs.query(col('users', uid(), 'diary'), fs.orderBy('createdAt', 'desc'), fs.limit(max))), TIMEOUT_MS);
          return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        } catch (e) { warn(e); return []; }
      },
      // One conversation, oldest first - to reopen it on any device.
      async listChat(chatId) {
        await ready();
        if (!cloud) return [];
        const { fs } = cloud;
        const snap = await withTimeout(fs.getDocs(fs.query(col('users', uid(), 'diary'), fs.where('chatId', '==', String(chatId)), fs.limit(400))), TIMEOUT_MS);
        return snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => millis(a.createdAt) - millis(b.createdAt));
      },
    },

    /* ---------- "Фото тижня" demo progress ---------- */
    // → { patient, plan, saved, photo, check, asked, extras } or null
    async load() {
      await ready();
      const saved = local.load();
      if (!cloud) return saved;
      try {
        const snap = await withTimeout(cloud.fs.getDoc(ref('users', uid(), 'demo', 'state')), TIMEOUT_MS);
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
      try { await cloud.fs.setDoc(ref('users', uid(), 'demo', 'state'), { ...shared, updatedAt: cloud.fs.serverTimestamp() }); }
      catch (e) { warn(e); }
    },
    async clear() {
      local.clear();
      await ready();
      if (!cloud) return;
      try { await cloud.fs.deleteDoc(ref('users', uid(), 'demo', 'state')); } catch (e) { warn(e); }
    },
  };
})();
