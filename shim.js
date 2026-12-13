/* Pont entre l'app i Firebase + micròfon del navegador (substitueix window.claude de l'artifact). */
(function () {
  const $g = (id) => document.getElementById(id);
  let appReady; const ready = new Promise((r) => (appReady = r));
  let fdb = null;
  /* Versió de proves: totes les dades van a proves/v2/... (la llista real no es toca). Els membres són els mateixos. */
  const NS = window.LLISTA_NS || "";
  const P = (path) => (NS && path !== "config/members" ? NS + "/" + path : path);

  function speech() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return null;
    const cb = { p: () => {}, f: () => {}, s: () => {} };
    let rec = null, active = false, text = "";
    const emit = (s) => cb.s({ state: s });
    return {
      active: () => active,
      onPartial: (f) => { cb.p = f; }, onFinal: (f) => { cb.f = f; }, onState: (f) => { cb.s = f; },
      stop: async () => { if (rec) rec.stop(); },
      start: (opts) => new Promise((resolve, reject) => {
        rec = new SR();
        rec.lang = opts && opts.language === "ca" ? "ca-ES" : "es-ES";
        rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
        text = ""; let started = false;
        active = true; emit("starting");
        rec.onstart = () => { started = true; emit("listening"); resolve(); };
        rec.onresult = (e) => { text = Array.from(e.results).map((r) => r[0].transcript).join(" ").trim(); cb.p({ text }); };
        rec.onerror = (e) => {
          const code = e.error === "not-allowed" || e.error === "service-not-allowed" ? "not_granted"
            : e.error === "language-not-supported" ? "unavailable"
            : e.error === "no-speech" || e.error === "aborted" ? "stopped" : e.error;
          if (!started) { active = false; emit("idle"); reject({ code }); }
          else if (code === "not_granted") reject({ code });
        };
        rec.onend = () => { if (text) cb.f({ text }); text = ""; active = false; emit("idle"); if (!started) reject({ code: "stopped" }); };
        try { rec.start(); } catch (err) { active = false; emit("idle"); reject({ code: "unavailable" }); }
      }),
    };
  }


  /* Sense cobertura, Firestore desa el canvi al mòbil a l'instant i l'envia quan torna la connexió.
     Les seves promeses, però, no es resolen fins que el servidor confirma; per no deixar l'app esperant, no les esperem més d'1 s. */
  const soon = (p) => Promise.race([p, new Promise((r) => setTimeout(r, 1000))]);
  function wrapDoc(ref) {
    return { id: ref.id, update: (d) => soon(ref.update(d)), set: (d) => soon(ref.set(d)), delete: () => soon(ref.delete()), onSnapshot: (...a) => ref.onSnapshot(...a), get: (...a) => ref.get(...a) };
  }
  function offlineSafe(db) {
    return {
      doc: (path) => wrapDoc(db.doc(P(path))),
      collection: (name) => {
        const col = db.collection(P(name));
        return { doc: (id) => wrapDoc(id ? col.doc(id) : col.doc()), add: async (d) => { const ref = col.doc(); await soon(ref.set(d)); return wrapDoc(ref); }, onSnapshot: (...a) => col.onSnapshot({ includeMetadataChanges: true }, ...a) };
      },
    };
  }

  /* Lectura de tiquets amb Firebase AI Logic (Gemini, pla gratuït). Mateixa interfície que el «sample» de l'artifact. */
  function aiSample() {
    const V = "https://www.gstatic.com/firebasejs/12.18.0/";
    let mk = null;
    const model = () => mk || (mk = (async () => {
      const { initializeApp } = await import(V + "firebase-app.js");
      const { getAI, getGenerativeModel, GoogleAIBackend } = await import(V + "firebase-ai.js");
      const ai = getAI(initializeApp(window.FIREBASE_CONFIG, "ia"), { backend: new GoogleAIBackend() });
      return (name) => getGenerativeModel(ai, { model: name, generationConfig: Object.assign({ responseMimeType: "application/json", temperature: 0 }, name === "gemini-flash-latest" ? { thinkingConfig: { thinkingBudget: 0 } } : {}) }, { timeout: name.includes("lite") ? 20000 : 30000 });
    })().catch((e) => { mk = null; throw e; }));
    const b64 = (blob) => new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1]); r.onerror = ko; r.readAsDataURL(blob); });
    return {
      limits: async () => ({ images: true }),
      json: async (prompt, opts) => {
        const get = await model(), parts = [prompt];
        for (const im of (opts && opts.images) || []) parts.push({ inlineData: { data: await b64(im), mimeType: im.type || "image/jpeg" } });
        let last = null;
        /* 30/11: igual a proves i a la real (abans la real anava amb el model lent i sense temps màxim). «fast» (foto de producte) = flash-lite, molt més ràpid; si falla o s'esgota la quota, l'altre model (quotes separades) */
        const names = opts && opts.modelTier === "fast" ? ["gemini-flash-lite-latest", "gemini-flash-latest"] : ["gemini-flash-latest", "gemini-flash-lite-latest"];
        for (const name of names) {
          try { const call = get(name).generateContent(parts); const r = await Promise.race([call, new Promise((_, ko) => setTimeout(() => ko(new Error("timeout " + name)), name.includes("lite") ? 20000 : 30000))]); return JSON.parse(r.response.text().trim().replace(/^```(?:json)?\s*|\s*```$/g, "")); }
          catch (e) { last = e; }
        }
        console.warn("IA tiquet:", last);
        const err = new Error("No s'ha pogut llegir"); err.detail = String((last && (last.message || last.code)) || "").slice(0, 300); err.code = /429|quota|exhausted/i.test(String(last && last.message)) ? "rate_limited" : /app.?check/i.test(String(last && last.message)) ? "app_check" : /403|permission|not enabled|disabled|api-not-enabled/i.test(String(last && last.message)) ? "not_enabled" : "failed"; throw err;
      },
    };
  }

  // Només a proves: lectura (sense escriure res) dels súpers associats a la llista real.
  // Només a proves: canvia ÚNICAMENT el camp "shops" d'un producte de la llista real (ho fa l'Albert amb un botó, confirmat).
  if (NS) window.__realSetShops = async (id, shops) => { await ready; await fdb.collection("items").doc(id).update({ shops }); };
  // Només a proves (30/11): «Passa a l'app real». Llegeix tota la llista real, en desa còpia a proves/v2/backups i hi aplica
  // els productes nous o modificats que l'Albert confirma. Mai toca creus, quantitats, historial ni preus, i mai esborra productes.
  if (NS) window.__realRead = async () => { await ready; const g = async (c) => (await fdb.collection(c).get()).docs.map((d) => Object.assign({ id: d.id }, d.data()));
    const cfg = await fdb.doc("config/main").get(); return { config: cfg.data() || {}, items: await g("items"), trips: await g("trips"), prices: await g("prices") }; };
  // Només a proves (13/12): llegeix de la real els tiquets, compres i preus per copiar-los a proves. No escriu res a la real.
  if (NS) window.__realReadData = async () => { await ready; const g = async (c) => (await fdb.collection(c).get()).docs.map((d) => Object.assign({ id: d.id }, d.data()));
    return { trips: await g("trips"), prices: await g("prices"), priceLog: await g("priceLog"), tickets: await g("tickets"), pricePhotos: await g("pricePhotos") }; };
  if (NS) window.__saveBackup = async (stamp, json) => { await ready; await fdb.doc(P("backups/" + stamp)).set({ at: new Date().toISOString(), json }); };
  if (NS) window.__realApply = async (ops) => {
    await ready; const del = firebase.firestore.FieldValue.delete(); const keep = ["needed", "bought", "qty", "unit"];
    const jobs = [];
    for (const a of ops.add || []) { const d = Object.assign({}, a.data, { needed: false, bought: false }); jobs.push((b) => b.set(a.id ? fdb.collection("items").doc(a.id) : fdb.collection("items").doc(), d)); }
    for (const u of ops.upd || []) { const p = {}; for (const k in u.patch) if (!keep.includes(k)) p[k] = u.patch[k] === null ? del : u.patch[k]; if (Object.keys(p).length) jobs.push((b) => b.update(fdb.collection("items").doc(u.id), p)); }
    if (ops.cfg && Object.keys(ops.cfg).length) jobs.push((b) => b.update(fdb.doc("config/main"), ops.cfg));
    for (let i = 0; i < jobs.length; i += 400) { const b = fdb.batch(); jobs.slice(i, i + 400).forEach((f) => f(b)); await b.commit(); }
  };
  // Només a proves (30/11): quina versió del disseny fa servir l'app real (config/main.release) i canviar-la. No toca cap altra dada.
  if (NS) window.__realRelease = async () => { await ready; const c = await fdb.doc("config/main").get(); return (c.data() || {}).release || ""; };
  if (NS) window.__realSetRelease = async (id) => { await ready; await fdb.doc("config/main").update({ release: id, releaseAt: new Date().toISOString() }); };
  if (NS) window.__realShops = async () => { await ready; const cfg = await fdb.doc("config/main").get(); const its = await fdb.collection("items").get(); return { config: cfg.data() || {}, items: its.docs.map((d) => Object.assign({ id: d.id }, d.data())) }; };
  window.claude = {
    use: async (name) => {
      if (name === "db") { await ready; return offlineSafe(fdb); }
      if (name === "dictation") return speech();
      if (name === "sample") { await ready; return aiSample(); }
      return null;
    },
  };

  function gate(html) { const g = $g("gate"); g.hidden = false; $g("gateBody").innerHTML = html; }
  function closeGate() { $g("gate").hidden = true; }
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  async function importSeed() {
    const btn = $g("btnSeed"); btn.disabled = true; btn.textContent = "Important…";
    try {
      const seed = await (await fetch((NS ? "../" : "") + "seed.json", { cache: "no-store" })).json();
      await fdb.doc(P("config/main")).set(seed.config);
      for (let i = 0; i < seed.items.length; i += 400) {
        const b = fdb.batch();
        for (const it of seed.items.slice(i, i + 400)) { const { id, ...d } = it; b.set(fdb.collection(P("items")).doc(id), d); }
        await b.commit();
      }
      closeGate(); appReady();
    } catch (e) { btn.disabled = false; btn.textContent = "Torna-ho a provar"; $g("gateErr").textContent = "No s'ha pogut importar (" + (e.code || e.message) + ")."; }
  }

  /* Només a proves: llegeix la llista real (sense modificar-la) i en fa una còpia a proves. */
  async function copyReal() {
    const btn = $g("btnSeed"); btn.disabled = true; btn.textContent = "Copiant…";
    try {
      const cfg = await fdb.doc("config/main").get(); const its = await fdb.collection("items").get();
      await fdb.doc(P("config/main")).set(cfg.data() || {});
      const docs = its.docs;
      for (let i = 0; i < docs.length; i += 400) { const b = fdb.batch(); for (const d of docs.slice(i, i + 400)) b.set(fdb.collection(P("items")).doc(d.id), d.data()); await b.commit(); }
      closeGate(); appReady();
    } catch (e) { btn.disabled = false; btn.textContent = "Torna-ho a provar"; $g("gateErr").textContent = "No s'ha pogut copiar (" + (e.code || e.message) + ")."; }
  }

  async function checkMember(user) {
    const email = (user.email || "").toLowerCase();
    const ref = fdb.doc("config/members");
    let snap = null;
    try { snap = await ref.get({ source: "server" }); }
    catch (e) {
      if (e.code === "unavailable") { try { snap = await ref.get(); } catch (e2) {} if (snap) return true; }
      try { await ref.set({ emails: [email] }); window.__llistaAdmin = true; return true; } catch (e3) { return false; }
    }
    /* La primera adreça de la llista és l'administrador: només ell pot afegir o treure persones */
    if (snap) { const em = (snap.data() || {}).emails || []; window.__llistaAdmin = em[0] === email; }
    return !!snap;
  }

  async function onUser(user) {
    if (!user) {
      gate('<h2>Llista de la compra</h2><p>Entra amb el teu compte de Google per veure i editar la llista de casa.</p><button class="btn primary" id="btnIn">Entra amb Google</button><p class="gerr" id="gateErr"></p>');
      $g("btnIn").onclick = async () => {
        const p = new firebase.auth.GoogleAuthProvider(); p.setCustomParameters({ prompt: "select_account" });
        try { await firebase.auth().signInWithPopup(p); }
        catch (e) { if (e.code === "auth/popup-blocked" || e.code === "auth/operation-not-supported-in-this-environment") firebase.auth().signInWithRedirect(p); else $g("gateErr").textContent = "No s'ha pogut entrar (" + e.code + ")."; }
      };
      return;
    }
    gate("<p>Comprovant l'accés…</p>");
    if (!(await checkMember(user))) {
      gate('<h2>Encara no tens accés</h2><p>Demana a qui porta la llista que afegeixi aquest correu a «Qui hi té accés»:</p><p class="mail">' + esc(user.email) + '</p><button class="btn" id="btnRetry">Ja m\'ha afegit, torna-ho a provar</button> <button class="btn" id="btnOut">Surt</button>');
      $g("btnRetry").onclick = () => onUser(user); $g("btnOut").onclick = () => firebase.auth().signOut();
      return;
    }
    let empty = false;
    try { empty = (await fdb.collection(P("items")).limit(1).get()).empty; } catch (e) {}
    if (empty) {
      gate('<h2>La llista és buida</h2><p>Vols carregar-hi la llista actual (323 productes, amb les creus i les botigues)?</p><button class="btn primary" id="btnSeed">Importa la llista inicial</button> <button class="btn" id="btnSkip">Comença buida</button><p class="gerr" id="gateErr"></p>');
      $g("btnSeed").onclick = importSeed; $g("btnSkip").onclick = () => { closeGate(); appReady(); };
      if (NS) { $g("gateBody").querySelector("h2").textContent = "Versió de proves"; $g("gateBody").querySelector("p").textContent = "Aquí pots fer totes les proves que vulguis. Per començar, copio la llista real tal com està ara (la real no es toca)."; $g("btnSeed").textContent = "Copia la llista real"; $g("btnSeed").onclick = copyReal; }
      return;
    }
    closeGate(); appReady();
  }

  /* Qui hi té accés */
  /* «Qui hi té accés»: es pinta dins del menú ☰ de l'app */
  window.__llistaAccess = function (pnl) {
    const u = firebase.auth().currentUser;
    const draw = (emails) => {
      const me = (u.email || "").toLowerCase(), adm = emails[0] === me;
      pnl.innerHTML = '<ul class="mlist">' + emails.map((m, i) => '<li><span>' + esc(m) + '</span>' + (m === me ? '<em>tu' + (i === 0 ? ' · admin' : '') + '</em>' : i === 0 ? '<em>administrador</em>' : adm ? '<button class="btn danger" data-m="' + esc(m) + '">Treu</button>' : '') + '</li>').join("") +
        '</ul>' + (adm ? '<div class="madd"><input id="newMail" type="email" placeholder="correu@gmail.com" autocomplete="off" aria-label="Correu de Google que vols afegir"><button class="btn primary" id="btnAddMail">Afegeix</button></div><p class="vhint">Cada persona entra amb el seu compte de Google. Afegeix el seu correu i després envia-li l\'enllaç.</p><button class="btn" id="btnInvite">Envia l\'enllaç de l\'app</button>' : '<p class="vhint">Només l\'administrador pot afegir o treure persones.</p>') + '<button class="btn" id="btnSignOut">Surt d\'aquest compte</button>';
      pnl.querySelectorAll("[data-m]").forEach((b) => (b.onclick = () => fdb.doc("config/members").update({ emails: firebase.firestore.FieldValue.arrayRemove(b.dataset.m) }).then(load)));
      if (adm) $g("btnInvite").onclick = async () => { const url = location.origin + location.pathname, text = "Llista de la compra de casa. Entra amb el teu compte de Google:"; try { if (navigator.share) { await navigator.share({ title: "Llista de la compra", text, url }); return; } } catch (e) { if (e && e.name === "AbortError") return; } try { await navigator.clipboard.writeText(text + " " + url); $g("btnInvite").textContent = "Enllaç copiat"; } catch (e) {} };
      if (adm) $g("btnAddMail").onclick = () => { const m = $g("newMail").value.trim().toLowerCase(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m)) return; fdb.doc("config/members").update({ emails: firebase.firestore.FieldValue.arrayUnion(m) }).then(load); };
      $g("btnSignOut").onclick = () => firebase.auth().signOut().then(() => location.reload());
    };
    const load = async () => { try { const s = await fdb.doc("config/members").get(); draw((s.data() || {}).emails || []); } catch (e) { pnl.textContent = "No s'ha pogut carregar."; } };
    load();
  }

  document.addEventListener("DOMContentLoaded", () => {
    if (!window.FIREBASE_CONFIG || !window.FIREBASE_CONFIG.apiKey) {
      gate("<h2>Falta configurar Firebase</h2><p>Enganxa les dades del projecte Firebase a <code>config.js</code>.</p>");
      return;
    }
    firebase.initializeApp(window.FIREBASE_CONFIG);
    fdb = firebase.firestore();
    fdb.enablePersistence({ synchronizeTabs: true }).catch(() => {});
    firebase.auth().getRedirectResult().catch(() => {});
    firebase.auth().onAuthStateChanged(onUser);
  });

  if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register((NS ? "../" : "") + "sw.js").catch(() => {}));
})();
