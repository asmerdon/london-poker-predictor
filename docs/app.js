/* Toothpick app: settings, data loading, names, routing, the map view.
   Page views (pub, player, rankings, settings, how it works) are in pages.js. */
(function () {
  'use strict';
  const TP = window.TP;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ------------------------------------------------------------ settings
  const LEVELS = [
    { key: 'casual', label: 'Casual', pct: 25 }, { key: 'average', label: 'Average', pct: 50 },
    { key: 'good', label: 'Good', pct: 75 }, { key: 'strong', label: 'Strong', pct: 90 }, { key: 'top', label: 'Shark', pct: 97 },
  ];
  const COLOUR_BY = {
    ev: { label: 'Expected £ per night', better: 1 },
    pWin: { label: 'Chance of 1st place on a night', better: 1 },
    pCash: { label: 'Chance of cashing (a paid place)', better: 1 },
    pFT: { label: 'Chance of the final table (top 8)', better: 1 },
    pQualify: { label: 'Chance of qualifying (season top 3)', better: 1 },
    field: { label: 'Field strength (weaker = greener)', better: -1 },
  };
  const DEFAULTS = {
    model: 'pl_hl2',
    params: JSON.parse(JSON.stringify(TP.DEFAULT_PARAMS)),
    you: { mode: 'level', level: 'good', elo: 1550, player: null },
    uncertainty: true,
    sim: { seasons: 4, minNights: 6, draws: 15, sims: 20 },
    windowYears: 2,
    colourBy: 'ev', sort: 'best', activeOnly: true, hideLimited: false,
    loc: null, radius: 0,
    rank: { minNights: 10, k: 1, activeOnly: false },
    pay: { ...TP.DEFAULT_PAY },
    basemap: 'streets',
    regulars: { minNights: 10, weeks: 26 },
    excluded: [],          // player keys left out of pub calculations
    retiredMonths: 0,      // also leave out anyone who hasn't played anywhere for this long (0 = off)
    pins: [],              // [{t: 'pub', id} | {t: 'player', key}]
    pctlSuffix: true,      // percentiles as "23rd" (true) or "23"
  };
  function load(key, fallback) {
    try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch (e) { return fallback; }
  }
  function store(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* private mode */ } }
  function merge(base, over) {
    if (!over || typeof over !== 'object' || Array.isArray(over)) return over === undefined ? base : over;
    const out = Array.isArray(base) ? base.slice() : { ...base };
    for (const [k, v] of Object.entries(over)) out[k] = (base && typeof base[k] === 'object' && !Array.isArray(base[k])) ? merge(base[k], v) : v;
    return out;
  }
  const S = merge(DEFAULTS, load('toothpick-settings', {}));
  if (S.colourBy === 'pTop3') S.colourBy = 'pCash';   // top 3 = cash with the usual 3 paid places

  let pubLocal = load('toothpick-pubs', {});
  let pubRepo = {};
  /* Old settings: house cut and added money are gone; payouts were numbers
     plus a % / £ mode, now each place says which ("50%", "£10"). */
  function upgradePay(pay) {
    if (!pay) return pay;
    delete pay.rake; delete pay.added;
    if (pay.payouts && pay.payouts.some(x => typeof x === 'number'))
      pay.payouts = TP.payPlaces(pay).map(x => x.gbp != null ? '£' + x.gbp : x.pct + '%');
    delete pay.mode;
    return pay;
  }
  upgradePay(S.pay);
  for (const info of Object.values(pubLocal)) upgradePay(info && info.pay);
  if (S.you.player != null && S.you.key == null) delete S.you.player;   // old index-based "play as"

  // ------------------------------------------------------------- state
  const A = window.App = { S, LEVELS, COLOUR_BY, esc, $, D: null, M: null, names: null, meta: null,
    sims: new Map(), stats: new Map(), gen: 0 };

  A.save = () => { store('toothpick-settings', S); schedulePush(); };
  A.payFor = vi => {
    const id = A.D.venues[vi].id;
    return merge(merge(S.pay, pubRepo[id] && pubRepo[id].pay), pubLocal[id] && pubLocal[id].pay);
  };
  A.pubInfo = vi => {
    const id = A.D.venues[vi].id;
    return { ...(pubRepo[id] || {}), ...(pubLocal[id] || {}) };
  };
  A.setPubInfo = (vi, info) => {
    const id = A.D.venues[vi].id;
    if (info) pubLocal[id] = info; else delete pubLocal[id];
    store('toothpick-pubs', pubLocal);
    schedulePush();
    A.sims.delete(vi);
  };
  A.exportPubs = () => ({ ...pubRepo, ...pubLocal });
  A.importPubs = obj => { pubLocal = { ...pubLocal, ...obj }; store('toothpick-pubs', pubLocal); schedulePush(); A.sims.clear(); };
  A.clearPubs = () => { pubLocal = {}; store('toothpick-pubs', pubLocal); schedulePush(); A.sims.clear(); };

  // ---------------------------------------------------------------- sync
  /* Settings that follow you between devices. With the names password, the
     settings and pub money settings are saved encrypted (same password) to
     the repo's `sync` branch through the GitHub API. Writing needs a GitHub
     token; it's stored there too, encrypted with the password, after you
     paste it once (Settings → Sync and updates). The same token starts the
     data update workflow ("Update tables now"). */
  const REPO = 'asmerdon/london-poker-predictor', SYNC_REF = 'sync', GH = `https://api.github.com/repos/${REPO}`;
  const WORKFLOW = 'update.yml';
  const sync = A.sync = { pw: null, token: null, sha: {}, timer: null, state: 'off', msg: '', savedAt: null, last: null, REPO, WORKFLOW };
  const b64e = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
  const b64d = s => Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0));
  async function encrypt(obj, password) {
    const enc = new TextEncoder(), iter = 310000;
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj))));
    return { v: 2, kdf: 'PBKDF2-SHA256', iter, salt: b64e(salt), iv: b64e(iv), ct: b64e(ct) };
  }
  const ghHeaders = token => ({ Accept: 'application/vnd.github+json', ...(token ? { Authorization: `Bearer ${token}` } : {}) });
  A.gh = async (path, opts = {}, token = sync.token) => {
    const r = await fetch(GH + path, { ...opts, headers: ghHeaders(token), cache: 'no-store' });
    if (!r.ok) {
      const why = r.status === 401 ? 'the token has expired or been revoked' : r.status === 403 || r.status === 404 ? 'the token isn’t allowed to do that' : 'GitHub error';
      const err = new Error(`${why} (${r.status})`); err.status = r.status; throw err;
    }
    return r.status === 204 ? null : r.json();
  };
  async function ghRead(path) {
    try {
      const j = await A.gh(`/contents/${path}?ref=${SYNC_REF}`);
      sync.sha[path] = j.sha;
      return JSON.parse(new TextDecoder().decode(b64d(j.content)));
    } catch (e) { if (e.status === 404) { sync.sha[path] = null; return null; } throw e; }
  }
  async function ghWrite(path, obj, message, token = sync.token) {
    for (let attempt = 0; ; attempt++) {
      const body = { message, branch: SYNC_REF, content: b64e(new TextEncoder().encode(JSON.stringify(obj))), ...(sync.sha[path] ? { sha: sync.sha[path] } : {}) };
      try {
        const j = await A.gh(`/contents/${path}`, { method: 'PUT', body: JSON.stringify(body) }, token);
        sync.sha[path] = j.content.sha;
        return;
      } catch (e) {   // saved from another device meanwhile: pick up the new version id and retry
        if (attempt || (e.status !== 409 && e.status !== 422)) throw e;
        await ghRead(path).catch(() => null);
      }
    }
  }
  /* Saving merges rather than overwrites. `base` is the last version this
     browser read from or wrote to GitHub. For every setting and every pub:
     changed here since base -> keep this browser's value, otherwise take the
     saved one. So two devices changing different things both keep their
     changes; the same thing changed on both: the later save wins. */
  const J = x => JSON.stringify(x === undefined ? null : x, (k, v) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(key => [key, v[key]])) : v);
  const mine = () => ({ settings: S, pubs: pubLocal });
  function merge3(base, my, their) {
    base = base || {}; my = my || {}; their = their || {};
    const out = {};
    for (const k of new Set([...Object.keys(base), ...Object.keys(my), ...Object.keys(their)])) {
      const v = J(my[k]) !== J(base[k]) ? my[k] : their[k];
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  const mergeAll = (base, my, their) => ({ settings: merge3(base.settings, my.settings, their.settings), pubs: merge3(base.pubs, my.pubs, their.pubs) });
  const setBase = x => { sync.base = JSON.parse(J(x)); store('toothpick-sync-base', sync.base); };
  sync.base = load('toothpick-sync-base', null);
  /* Replace this browser's settings. Returns true if anything changed. */
  function applyLocal(obj) {
    const before = J(mine());
    const next = merge(JSON.parse(JSON.stringify(DEFAULTS)), JSON.parse(J(obj.settings || {})));
    for (const k of Object.keys(S)) delete S[k];
    Object.assign(S, next);
    upgradePay(S.pay);
    pubLocal = JSON.parse(J(obj.pubs || {}));
    for (const info of Object.values(pubLocal)) upgradePay(info && info.pay);
    store('toothpick-settings', S); store('toothpick-pubs', pubLocal);
    return J(mine()) !== before;
  }
  /* Settings changed underneath an open page: redraw. */
  function afterSync(modelBefore) {
    if (!A.M) return;
    A.refresh({ model: J([S.model, S.params]) !== modelBefore ? undefined : false });
    renderPins();
    route();
  }
  async function readSaved() {
    const blob = await ghRead('settings.enc.json');
    if (!blob) return null;
    const r = await decrypt(blob, sync.pw);
    return { settings: r.settings || {}, pubs: r.pubs || {} };
  }
  /* After unlocking: fetch the token and the saved settings and merge them in.
     Returns true if this browser's settings changed. */
  async function syncPull(pw) {
    sync.pw = pw;
    try {
      const tok = await ghRead('token.enc.json');
      sync.token = tok ? (await decrypt(tok, pw)).token : null;
      sync.state = sync.token ? 'on' : 'no-token';
      const theirs = await readSaved();
      let changed = false;
      if (theirs) {
        let next;
        if (sync.base) next = mergeAll(sync.base, mine(), theirs);
        else if (load('toothpick-sync-seen', false))   // browsers set up with the first version of sync
          next = load('toothpick-dirty', false) ? mergeAll(theirs, mine(), theirs) : theirs;
        else {
          // First sync in this browser. If it has its own settings, ask which to keep; pub settings are combined either way.
          const custom = Object.keys(pubLocal).length > 0 || localStorage.getItem('toothpick-settings') != null;
          const keepMine = custom && !confirm('Toothpick: settings saved from another device were found.\n\nOK = use those here.\nCancel = keep this browser’s settings and save them for every device.\n\nPub money settings from both are kept either way.');
          next = keepMine ? { settings: S, pubs: { ...theirs.pubs, ...pubLocal } } : { settings: theirs.settings, pubs: { ...pubLocal, ...theirs.pubs } };
        }
        changed = applyLocal(next);
        setBase(theirs);
      }
      store('toothpick-sync-seen', true);
      if (sync.token && J(mine()) !== J(sync.base)) syncPush();
      return changed;
    } catch (e) { sync.state = 'error'; sync.msg = e.message; return false; }
  }
  /* Back on an open page: pick up what other devices saved meanwhile. */
  let lastLook = 0;
  async function syncLook() {
    if (!sync.pw || sync.pushing || Date.now() - lastLook < 20000) return;
    lastLook = Date.now();
    try {
      const theirs = await readSaved();
      if (!theirs || J(theirs) === J(sync.base)) return;
      const modelBefore = J([S.model, S.params]);
      const changed = applyLocal(mergeAll(sync.base || theirs, mine(), theirs));
      setBase(theirs);
      if (changed) afterSync(modelBefore);
      if (sync.token && J(mine()) !== J(sync.base)) schedulePush();
    } catch (e) { /* offline or rate-limited: try again next time */ }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncLook(); });
  window.addEventListener('focus', syncLook);
  function schedulePush() {
    if (!sync.pw || !sync.token) return;
    if (J(mine()) === J(sync.base)) return;
    clearTimeout(sync.timer);
    sync.state = 'saving';
    syncStatus();
    sync.timer = setTimeout(syncPush, 2000);
  }
  async function syncPush() {
    clearTimeout(sync.timer);
    if (!sync.token || !sync.pw) return;
    if (sync.pushing) { sync.again = true; return; }
    sync.pushing = true;
    try {
      // Fold in anything saved from another device since we last looked, then write.
      const theirs = await readSaved();
      if (theirs && J(theirs) !== J(sync.base)) {
        const modelBefore = J([S.model, S.params]);
        const changed = applyLocal(mergeAll(sync.base || theirs, mine(), theirs));
        if (changed) afterSync(modelBefore);
      }
      const snap = JSON.parse(J(mine()));
      if (!theirs || J(snap) !== J(theirs))
        await ghWrite('settings.enc.json', await encrypt({ v: 1, updated: Date.now(), ...snap }, sync.pw), 'Save settings');
      setBase(snap);
      sync.state = 'on'; sync.msg = ''; sync.savedAt = new Date();
    } catch (e) { sync.state = 'error'; sync.msg = e.message; }
    sync.pushing = false;
    syncStatus();
    if (sync.again) { sync.again = false; schedulePush(); }
  }
  A.syncNow = syncPush;
  function syncStatus() { const n = document.getElementById('syncstate'); if (n) n.innerHTML = A.syncText(); }
  A.syncText = () => ({
    off: 'Off: show names (enter the password) to load and save your settings.',
    'no-token': 'Loading works; saving needs connecting once (below).',
    saving: 'Saving…',
    on: sync.savedAt ? `On · saved ${sync.savedAt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : 'On: changes save automatically.',
    error: `<span class="neg">Not saving: ${esc(sync.msg)}</span>`,
  })[sync.state];
  /* Connect: check the token can write to the repo, then save it encrypted. */
  A.connect = async token => {
    token = token.trim();
    const repo = await A.gh('', {}, token);
    if (!repo.permissions || !repo.permissions.push) throw new Error('that token can’t write to the repo: give it Contents read and write');
    await ghRead('token.enc.json');
    await ghWrite('token.enc.json', await encrypt({ token }, sync.pw), 'Save the (encrypted) GitHub token', token);
    sync.token = token; sync.state = 'on';
    await syncPush();
  };
  A.resetSettings = async () => {
    for (const k of Object.keys(S)) delete S[k];
    Object.assign(S, JSON.parse(JSON.stringify(DEFAULTS)));
    store('toothpick-settings', S);
    if (sync.token) await syncPush();
  };
  A.runUpdate = () => A.gh(`/actions/workflows/${WORKFLOW}/dispatches`, { method: 'POST', body: JSON.stringify({ ref: 'main' }) });
  A.lastUpdate = async () => {
    const j = await A.gh(`/actions/workflows/${WORKFLOW}/runs?per_page=1`, {}, sync.token || null);
    return j.workflow_runs && j.workflow_runs[0];
  };

  // ---------------------------------------------------------- formatting
  const gbp = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const gbp0 = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 0 });
  A.money = (x, whole) => {
    if (x == null || isNaN(x)) return '–';
    const r = whole ? Math.round(x) : Math.round(x * 100) / 100;   // no "−£0"
    return (r > 0 ? '+' : r < 0 ? '−' : '') + (whole ? gbp0 : gbp).format(Math.abs(r));
  };
  A.pct = (x, d = 0) => x == null || isNaN(x) ? '–' : (100 * x).toFixed(d) + '%';
  A.ord = n => { const m = n % 100; return n + (m >= 11 && m <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'); };
  /* Percentile as an ordinal: 0.973 -> "97th". */
  A.pctl = x => { if (x == null || isNaN(x)) return '–'; const n = Math.min(99, Math.max(1, Math.floor(100 * x))); return S.pctlSuffix ? A.ord(n) : String(n); };
  A.pctlOf = p => A.pctl(A.M.pct[p]);
  A.payoutText = pay => TP.payPlaces(pay).map(x => x.gbp != null ? '£' + +x.gbp.toFixed(2) : +x.pct.toFixed(2) + '%').join(', ');
  A.eloOf = th => Math.round(TP.elo(th));
  A.signCls = x => x > 0.005 ? 'pos' : x < -0.005 ? 'neg' : '';
  A.name = p => A.names ? (A.names[p] || `Player #${p}`) : `Player #${p}`;
  A.finalText = f => `${f.region === 'London' ? 'London' : f.region} regional final, ${TP.yearLabel(f.y)} season ${f.s}`;
  A.trophy = p => {
    const f = A.D.finals && A.D.finals.get(p);
    return f ? ` <span class="trophy" title="Won the ${esc(f.map(A.finalText).join('; '))}">🏆${f.length > 1 ? '×' + f.length : ''}</span>` : '';
  };
  A.playerLink = p => `<a href="#/player/${p}">${esc(A.name(p))}</a>${A.trophy(p)}`;
  A.pubLink = vi => `<a href="#/pub/${A.D.venues[vi].id}">${esc(A.D.venues[vi].name)}</a>`;
  A.keyOf = p => A.D.keys ? A.D.keys[p] : String(p);
  A.pOfKey = k => A.D.pByKey ? A.D.pByKey.get(k) : (Number.isInteger(+k) ? +k : undefined);
  A.when = t => { const y = Math.floor(t + 1e-9), s = Math.floor((t - y) * 4 + 1e-9) + 1; return `${TP.yearLabel(y)} S${s}`; };
  A.ago = t => {
    const d = A.D.tMax - t;
    return d < 0.05 ? 'this week' : d < 0.25 ? `${Math.round(d * 52)} weeks ago` : d < 1 ? `${Math.round(d * 12)} months ago` : `${d.toFixed(1)} years ago`;
  };

  // --------------------------------------------------------------- "you"
  A.you = () => {
    const M = A.M, y = S.you;
    const yp = y.key != null ? A.pOfKey(y.key) : null;
    if (y.mode === 'player' && yp != null)
      return { theta: M.theta[yp], sd: M.sd[yp], label: A.name(yp), short: A.name(yp) };
    if (y.mode === 'elo') return { theta: TP.thetaFromElo(+y.elo || 1500), sd: 0, label: `a player with Elo ${y.elo}`, short: `Elo ${y.elo}` };
    const L = LEVELS.find(l => l.key === y.level) || LEVELS[2];
    return { theta: M.levels[L.key], sd: 0, label: `a${L.key === 'average' ? 'n' : ''} ${L.label.toLowerCase()} player (${A.ord(L.pct)} percentile)`, short: L.label };
  };

  // -------------------------------------------------------- computation
  A.simOpts = () => ({ ...S.sim, uncertainty: S.uncertainty, exclude: A.excludeArr });

  /* Left out of pub calculations: players excluded by hand, plus (optionally)
     anyone who hasn't played anywhere for S.retiredMonths months. */
  A.isExcluded = p => !!(A.excludeArr && A.excludeArr[p]);
  A.manualExcluded = p => S.excluded.includes(A.keyOf(p));
  function buildExclude() {
    const D = A.D, arr = new Uint8Array(D.P);
    let any = false;
    for (const k of S.excluded) { const p = A.pOfKey(k); if (p != null) { arr[p] = 1; any = true; } }
    if (S.retiredMonths > 0) {
      const cut = D.tMax - S.retiredMonths / 12;
      for (let p = 0; p < D.P; p++) if (D.nights[D.eNight[D.start[p + 1] - 1]].t < cut) { arr[p] = 1; any = true; }
    }
    A.excludeArr = any ? arr : null;
  }
  A.setExcluded = (p, on) => {
    const k = A.keyOf(p);
    S.excluded = S.excluded.filter(x => x !== k);
    if (on) S.excluded.push(k);
    A.refresh({ model: false });
  };

  // Pins in the top bar.
  A.isPinned = (t, id) => S.pins.some(x => x.t === t && x.id === id);
  A.togglePin = (t, id) => {
    if (A.isPinned(t, id)) S.pins = S.pins.filter(x => !(x.t === t && x.id === id));
    else S.pins.push({ t, id });
    A.save(); renderPins();
  };
  function renderPins() {
    const bar = $('#pinbar');
    const items = S.pins.map(x => {
      if (x.t === 'pub') { const vi = A.D.venueById.get(x.id); return vi == null ? null : { ...x, href: `#/pub/${x.id}`, label: A.D.venues[vi].name, icon: '🍺' }; }
      const p = A.pOfKey(x.id);
      return p == null ? null : { ...x, href: `#/player/${p}`, label: A.name(p), icon: '👤' };
    }).filter(Boolean);
    bar.innerHTML = items.map(x => `<span class="pin"><a href="${x.href}">${x.icon} ${esc(x.label)}</a><button title="Unpin" data-t="${x.t}" data-id="${esc(x.id)}">×</button></span>`).join('');
    bar.classList.toggle('hide', !items.length);
    document.body.classList.toggle('haspins', items.length > 0);
    if (map) setTimeout(() => map.resize(), 0);
  }
  A.renderPins = renderPins;
  A.sim = vi => {
    if (!A.sims.has(vi)) A.sims.set(vi, TP.simulateVenue(A.D, A.M, vi, A.you(), A.payFor(vi), A.simOpts()));
    return A.sims.get(vi);
  };
  A.stat = vi => {
    if (!A.stats.has(vi)) A.stats.set(vi, TP.venueStats(A.D, A.M, vi, { windowYears: S.windowYears,
      regMin: S.regulars.minNights, regWeeks: S.regulars.weeks, pay: A.payFor(vi), exclude: A.excludeArr }));
    return A.stats.get(vi);
  };
  A.metric = (vi, key) => {
    if (key === 'field') { const st = A.stat(vi); return st && st.fieldPct != null ? st.fieldPct : null; }
    const r = A.sims.get(vi);
    return r ? r[key] : null;
  };

  /* Re-fit the model (if needed) and re-run everything. */
  A.refresh = (opts = {}) => {
    if (opts.model !== false) A.M = TP.model(A.D, S.model, S.params);
    buildExclude();
    A.earn = null;
    A.sims.clear();
    A.stats.clear();
    fieldRanks = null;
    A.save();
    runSims();
    route();
  };

  let fieldRanks = null;
  A.fieldRank = vi => {
    if (!fieldRanks) {
      const list = A.D.venues.map((_, i) => [i, A.stat(i)]).filter(([, s]) => s && s.fieldPct != null && s.recentNights >= 10 && s.active)
        .sort((a, b) => b[1].fieldPct - a[1].fieldPct);
      fieldRanks = { of: list.length, rank: new Map(list.map(([i], r) => [i, r + 1])) };
    }
    return { rank: fieldRanks.rank.get(vi), of: fieldRanks.of };
  };

  function runSims() {
    const gen = ++A.gen, todo = A.D.venues.map((_, i) => i).filter(i => !A.sims.has(i));
    const bar = $('#progress');
    let done = 0;
    const step = () => {
      if (gen !== A.gen) return;
      const t0 = performance.now();
      while (todo.length && performance.now() - t0 < 30) { A.sim(todo.shift()); done++; }
      bar.style.width = todo.length ? (100 * done / (done + todo.length)) + '%' : '0';
      if (current.view === 'map') renderMapData();
      if (current.view === 'pubs') {
        if (!todo.length) route();
        else { const n = $('#pubsprog'); if (n) n.textContent = `Simulating… ${done} of ${done + todo.length} pubs`; }
      }
      if (todo.length) setTimeout(step, 0);
    };
    step();
  }

  // -------------------------------------------------------------- names
  async function decrypt(blob, password) {
    const b = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
    const enc = new TextEncoder();
    const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: b(blob.salt), iterations: blob.iter, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b(blob.iv) }, key, b(blob.ct));
    return JSON.parse(new TextDecoder().decode(pt));
  }
  A.unlock = async (pw, remember) => {
    if (!window.PLAYERS_ENC) throw new Error('No name file on this site.');
    const data = await decrypt(window.PLAYERS_ENC, pw);
    A.names = data.names;
    if (remember) store('toothpick-pw', pw);
    lockButton();
    renderPins();
    route();
  };
  A.lock = () => {
    A.names = null; sync.pw = null; sync.token = null; sync.state = 'off';
    try { localStorage.removeItem('toothpick-pw'); } catch (e) { /* ignore */ }
    lockButton(); renderPins(); route();
  };
  function lockButton() { $('#lockbtn').innerHTML = A.names ? '🔓<span> Names shown</span>' : '🔒<span> Show names</span>'; }
  $('#lockbtn').addEventListener('click', () => {
    if (A.names) { A.lock(); return; }
    const pw = prompt('Password to show player names:');
    if (!pw) return;
    A.unlock(pw, true).then(async () => {
      if (await syncPull(pw)) location.reload();   // this device now has your saved settings
      else route();
    }, () => alert('Wrong password.'));
  });

  // ------------------------------------------------------------ routing
  let current = { view: null };
  A.pages = {};
  function route() {
    const h = location.hash.replace(/^#\/?/, '');
    const [view, arg] = h.split('/');
    const v = view || 'map';
    document.querySelectorAll('[data-nav]').forEach(a => a.classList.toggle('on', a.dataset.nav === v || (v === 'pub' && a.dataset.nav === 'pubs') || (v === 'player' && a.dataset.nav === 'players')));
    Charts.hideTip();
    $('#loading').classList.add('hide');
    const mapMode = v === 'map';
    $('#mapview').classList.toggle('hide', !mapMode);
    $('#page').classList.toggle('hide', mapMode);
    const changed = current.view !== v || current.arg !== arg;
    current = { view: v, arg };
    if (mapMode) { renderSide(); renderMapData(); if (map) setTimeout(() => map.resize(), 0); return; }
    const fn = A.pages[v];
    const page = $('#page');
    if (!fn) { page.innerHTML = '<p>Page not found. <a href="#/">Back to the map</a></p>'; return; }
    fn(page, arg);
    if (changed) window.scrollTo(0, 0);
  }
  A.route = route;
  window.addEventListener('hashchange', route);

  // ------------------------------------------------------------ map view
  let map = null, markers = new Map(), popup = null, selected = null;
  const STYLES = {
    streets: 'https://tiles.openfreemap.org/styles/liberty',
    light: 'https://tiles.openfreemap.org/styles/positron',
    dark: 'https://tiles.openfreemap.org/styles/dark',
  };
  const STYLE_LABEL = { streets: 'Streets', light: 'Light', dark: 'Dark' };
  const RASTER = { version: 8, sources: { osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
    tileSize: 256, maxzoom: 19, attribution: '© OpenStreetMap contributors' } }, layers: [{ id: 'osm', type: 'raster', source: 'osm' }] };

  function initMap() {
    const host = $('#map');
    if (!window.maplibregl) { host.innerHTML = '<div class="maperr">The map library did not load. The list still works.</div>'; return; }
    try {
      map = new maplibregl.Map({ container: host, style: STYLES[S.basemap] || STYLES.streets, center: [-0.11, 51.505], zoom: 9.6,
        attributionControl: { compact: true }, cooperativeGestures: false });
    } catch (e) {
      host.innerHTML = '<div class="maperr">This browser can’t draw the map (WebGL is off). The list still works.</div>';
      map = null; return;
    }
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    let loaded = false, fellBack = false;
    map.on('style.load', () => { loaded = true; });
    map.on('error', () => { if (!loaded && !fellBack) { fellBack = true; map.setStyle(RASTER); } });
    setTimeout(() => { if (!loaded && !fellBack) { fellBack = true; map.setStyle(RASTER); } }, 8000);
    const ctl = document.createElement('div');
    ctl.className = 'mapctl';
    ctl.innerHTML = Object.keys(STYLES).map(k => `<button class="chip ${S.basemap === k ? 'on' : ''}" data-style="${k}">${STYLE_LABEL[k]}</button>`).join('');
    ctl.addEventListener('click', e => {
      const k = e.target.dataset.style;
      if (!k) return;
      S.basemap = k; A.save();
      ctl.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c.dataset.style === k));
      loaded = false; fellBack = false; map.setStyle(STYLES[k]);
    });
    host.appendChild(ctl);
    popup = new maplibregl.Popup({ offset: 14, maxWidth: '300px', focusAfterOpen: false });
    A.D.venues.forEach((v, vi) => {
      const elm = document.createElement('div');
      elm.className = 'marker';
      elm.title = v.name;
      elm.addEventListener('click', ev => { ev.stopPropagation(); select(vi, false); });
      const mk = new maplibregl.Marker({ element: elm }).setLngLat([v.lng, v.lat]).addTo(map);
      markers.set(vi, { mk, elm });
    });
  }

  function colourScale(values, better) {
    const vals = values.filter(v => v != null && isFinite(v)).sort((a, b) => a - b);
    if (!vals.length) return () => '#9aa0a6';
    const lo = vals[Math.floor(0.05 * (vals.length - 1))], hi = vals[Math.ceil(0.95 * (vals.length - 1))];
    const stops = [[217, 48, 37], [249, 171, 0], [30, 142, 62]];   // red, amber, green
    return v => {
      if (v == null || !isFinite(v)) return '#9aa0a6';
      let f = hi > lo ? (v - lo) / (hi - lo) : 0.5;
      f = Math.min(1, Math.max(0, better > 0 ? f : 1 - f));
      const i = f < 0.5 ? 0 : 1, g = f < 0.5 ? f * 2 : (f - 0.5) * 2;
      const c = stops[i].map((x, j) => Math.round(x + (stops[i + 1][j] - x) * g));
      return `rgb(${c.join(',')})`;
    };
  }

  function visibleVenues() {
    const out = [];
    A.D.venues.forEach((v, vi) => {
      const st = A.stat(vi);
      if (!st) return;
      if (S.activeOnly && !st.active) return;
      const r = A.sims.get(vi);
      if (S.hideLimited && (!r || r.nights < 20)) return;
      const dist = S.loc ? TP.miles(S.loc.lat, S.loc.lng, v.lat, v.lng) : null;
      if (S.loc && S.radius > 0 && dist > S.radius) return;
      out.push({ vi, v, st, r, dist, m: A.metric(vi, S.colourBy) });
    });
    const better = COLOUR_BY[S.colourBy].better;
    if (S.sort === 'near' && S.loc) out.sort((a, b) => a.dist - b.dist);
    else out.sort((a, b) => (a.m == null) - (b.m == null) || (b.m - a.m) * better || 0);
    return out;
  }
  A.visibleVenues = visibleVenues;
  A.colourScale = colourScale;
  A.simsPending = () => A.sims.size < A.D.venues.length;

  function metricText(key, x) {
    if (x == null) return '–';
    if (key === 'ev') return A.money(x);
    if (key === 'field') return A.pctl(x);
    return A.pct(x, key === 'pWin' ? 1 : 0);
  }
  /* Caption under a pub's headline number, so a bare % or number says what it is. */
  const METRIC_CAPTION = { ev: 'a night', pWin: '1st place', pTop3: 'to make top 3', pCash: 'to cash', pFT: 'to make top 8',
    pQualify: 'to qualify', field: 'pctl opponent' };
  A.metricCaption = key => METRIC_CAPTION[key] || '';
  A.metricText = metricText;

  function renderMapData() {
    if (!A.D) return;
    const list = visibleVenues();
    const allVals = A.D.venues.map((_, vi) => A.metric(vi, S.colourBy));
    const col = colourScale(allVals, COLOUR_BY[S.colourBy].better);
    const shown = new Set(list.map(x => x.vi));
    for (const [vi, { elm }] of markers) {
      elm.style.background = col(allVals[vi]);
      elm.classList.toggle('hide', !shown.has(vi));
      elm.classList.toggle('sel', vi === selected);
    }
    const ul = $('#publist');
    if (!ul) return;
    ul.innerHTML = list.map(({ vi, v, st, r, dist, m }) => {
      const limited = r && r.nights < 20;
      const sub = [v.town, v.night, dist != null ? dist.toFixed(1) + ' mi' : null].filter(Boolean).join(' · ');
      const second = !r ? 'not enough recent data'
        : S.colourBy === 'ev' ? `${A.pct(r.pCash)} cash · ${A.pct(r.pWin)} 1st`
        : S.colourBy === 'pCash' ? `${A.money(r.ev)} a night · ${A.pct(r.pWin)} 1st`
        : `${A.money(r.ev)} a night · ${A.pct(r.pCash)} cash`;
      return `<li class="pub ${vi === selected ? 'sel' : ''}" data-vi="${vi}">
        <span class="dot" style="background:${col(allVals[vi])}"></span>
        <div><div class="nm">${esc(v.name)}${!st.active ? '<span class="badge">inactive</span>' : ''}${limited ? '<span class="badge warn">limited data</span>' : ''}</div>
          <div class="sub">${esc(sub)}</div></div>
        <div class="val"><b class="${S.colourBy === 'ev' ? A.signCls(m) : ''}">${metricText(S.colourBy, m)}</b> <span class="cap">${m == null ? '' : A.metricCaption(S.colourBy)}</span><div>${second}</div></div></li>`;
    }).join('') || '<li class="pub"><span></span><div class="muted">No pubs match these filters.</div></li>';
    $('#listcount').textContent = `${list.length} pubs`;
    if (selected != null && popup && popup.isOpen()) popup.setHTML(popupHTML(selected));
  }

  function popupHTML(vi) {
    const v = A.D.venues[vi], r = A.sims.get(vi), st = A.stat(vi), fr = A.fieldRank(vi);
    const rows = r ? [
      ['Expected £ a night', `<span class="${A.signCls(r.ev)}">${A.money(r.ev)}</span>`],
      ['Cash (top ' + r.paidPlaces + ')', A.pct(r.pCash)], ...(r.paidPlaces !== 3 ? [['Top 3', A.pct(r.pTop3)]] : []), ['1st place', A.pct(r.pWin, 1)],
      ['Final table (top 8)', A.pct(r.pFT)], ['Qualify (season top 3)', A.pct(r.pQualify)],
    ] : [['Recent data', 'not enough']];
    if (st && st.avgField6m != null) rows.push(['Players a night', `${st.avgField6m.toFixed(1)} <span class="muted small">(6 mo)</span>`]);
    if (st && st.fieldPct != null) rows.push(['Average opponent', `${A.pctl(st.fieldPct)} pctl`]);
    if (fr.rank) rows.push(['Toughness rank', `${fr.rank} of ${fr.of} (1 = toughest)`]);
    return `<div class="pop"><h3>${esc(v.name)}</h3><div class="muted small">${esc([v.town, v.night].filter(Boolean).join(' · '))}${st && !st.active ? ' · inactive' : ''}</div>
      <table>${rows.map(([k, x]) => `<tr><td>${k}</td><td>${x}</td></tr>`).join('')}</table>
      <div class="small muted">You: ${esc(A.you().short)} · ${esc(TP.MODEL[S.model].short)}</div>
      <div style="margin-top:8px"><a href="#/pub/${v.id}"><b>Open pub page →</b></a></div></div>`;
  }

  function select(vi, fly) {
    selected = vi;
    const v = A.D.venues[vi];
    if (map && popup) {
      popup.setLngLat([v.lng, v.lat]).setHTML(popupHTML(vi)).addTo(map);
      if (fly) map.easeTo({ center: [v.lng, v.lat], zoom: Math.max(map.getZoom(), 12) });
    }
    renderMapData();
    const li = document.querySelector(`.pub[data-vi="${vi}"]`);
    if (li && !fly) li.scrollIntoView({ block: 'nearest' });
  }

  function renderSide() {
    const side = $('#side');
    const y = S.you, M = A.M;
    const levelChips = LEVELS.map(l => `<button class="chip ${y.mode === 'level' && y.level === l.key ? 'on' : ''}" data-level="${l.key}">${l.label}</button>`).join('');
    const playerOpts = y.mode === 'player' ? playerDatalist() : '';
    side.innerHTML = `
      <div class="side-sec">
        <h3>How good are you?</h3>
        <div class="chips" id="youchips">${levelChips}
          <button class="chip ${y.mode === 'elo' ? 'on' : ''}" data-mode="elo">Elo…</button>
          <button class="chip ${y.mode === 'player' ? 'on' : ''}" data-mode="player">Play as…</button></div>
        ${y.mode === 'elo' ? `<div class="row" style="margin-top:8px"><label>Your Elo</label><input type="number" id="youelo" value="${esc(y.elo)}" step="10"></div>` : ''}
        ${y.mode === 'player' ? `<div class="row" style="margin-top:8px"><input type="text" id="youplayer" list="plist" placeholder="${A.names ? 'Type a name' : 'Player number, e.g. #123'}" value="${y.key != null && A.pOfKey(y.key) != null ? esc(A.name(A.pOfKey(y.key))) : ''}" style="flex:1">${playerOpts}</div>` : ''}
        <div class="hint">${youHint()}</div>
      </div>
      <div class="side-sec">
        <h3>Near</h3>
        <div class="row"><input type="text" id="pc" placeholder="Postcode" value="${S.loc ? esc(S.loc.label) : ''}" style="width:120px">
          <button class="btn" id="pcgo">Go</button><button class="btn" id="geo" title="Use my location">📍</button>
          <select id="radius">${[0, 1, 2, 3, 5, 8, 12].map(r => `<option value="${r}" ${+S.radius === r ? 'selected' : ''}>${r ? 'within ' + r + ' mi' : 'any distance'}</option>`).join('')}</select>
          ${S.loc ? '<button class="btn" id="pcclear">Clear</button>' : ''}</div>
        <div class="err" id="pcerr"></div>
      </div>
      <div class="side-sec">
        <div class="row"><label>Colour by</label><select id="colourby" style="flex:1">${Object.entries(COLOUR_BY).map(([k, c]) => `<option value="${k}" ${S.colourBy === k ? 'selected' : ''}>${c.label}</option>`).join('')}</select></div>
        <div class="row" style="margin-top:8px"><label>Sort</label><select id="sort"><option value="best">best first</option><option value="near" ${S.sort === 'near' ? 'selected' : ''} ${S.loc ? '' : 'disabled'}>nearest first</option></select>
          <label><input type="checkbox" id="active" ${S.activeOnly ? 'checked' : ''}> active only</label>
          <label><input type="checkbox" id="limited" ${S.hideLimited ? 'checked' : ''}> hide limited data</label></div>
        <div class="legend" style="margin-top:10px"><span>${COLOUR_BY[S.colourBy].better > 0 ? 'worse' : 'stronger'}</span><div class="bar" style="background:linear-gradient(90deg,#d93025,#f9ab00,#1e8e3e)"></div><span>${COLOUR_BY[S.colourBy].better > 0 ? 'better' : 'weaker'}</span></div>
      </div>
      <div class="side-sec small muted" style="padding-top:8px;padding-bottom:8px"><span id="listcount"></span> · model: <a href="#/model">${esc(TP.MODEL[S.model].short)}</a> · £${S.pay.buyin} buy-in, top ${TP.payPlaces(S.pay).length} paid (<a href="#/model">change</a>)</div>
      <ul class="pubs" id="publist"></ul>
      <div class="side-sec small muted">Data: ${esc(A.meta.years)} · ${A.meta.n_nights.toLocaleString()} nights · updated ${esc(A.meta.generated)}</div>`;

    side.querySelector('#youchips').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.level) { S.you.mode = 'level'; S.you.level = b.dataset.level; }
      else S.you.mode = b.dataset.mode;
      A.refresh({ model: false });
    });
    const eloIn = $('#youelo');
    if (eloIn) eloIn.addEventListener('change', () => { S.you.elo = +eloIn.value || 1500; A.refresh({ model: false }); });
    const pIn = $('#youplayer');
    if (pIn) pIn.addEventListener('change', () => {
      const p = findPlayer(pIn.value);
      if (p != null) { S.you.key = A.keyOf(p); A.refresh({ model: false }); }
    });
    $('#colourby').addEventListener('change', e => { S.colourBy = e.target.value; A.save(); renderSide(); renderMapData(); });
    $('#sort').addEventListener('change', e => { S.sort = e.target.value; A.save(); renderMapData(); });
    $('#active').addEventListener('change', e => { S.activeOnly = e.target.checked; A.save(); renderMapData(); });
    $('#limited').addEventListener('change', e => { S.hideLimited = e.target.checked; A.save(); renderMapData(); });
    $('#radius').addEventListener('change', e => { S.radius = +e.target.value; A.save(); renderMapData(); });
    $('#pcgo').addEventListener('click', lookupPostcode);
    $('#pc').addEventListener('keydown', e => { if (e.key === 'Enter') lookupPostcode(); });
    $('#geo').addEventListener('click', () => {
      if (!navigator.geolocation) { $('#pcerr').textContent = 'Location not available in this browser.'; return; }
      navigator.geolocation.getCurrentPosition(p => setLoc(p.coords.latitude, p.coords.longitude, 'my location'),
        () => { $('#pcerr').textContent = 'Could not get your location.'; });
    });
    const clr = $('#pcclear');
    if (clr) clr.addEventListener('click', () => { S.loc = null; S.sort = 'best'; A.save(); renderSide(); renderMapData(); });
    $('#publist').addEventListener('click', e => {
      const li = e.target.closest('.pub');
      if (li && li.dataset.vi) select(+li.dataset.vi, true);
    });
    $('#publist').addEventListener('dblclick', e => {
      const li = e.target.closest('.pub');
      if (li && li.dataset.vi) location.hash = `#/pub/${A.D.venues[+li.dataset.vi].id}`;
    });
  }

  function youHint() {
    const you = A.you();
    if (S.you.mode === 'player' && (S.you.key == null || A.pOfKey(S.you.key) == null)) return 'Pick a player to simulate as them.';
    if (S.you.mode === 'level') return `Better than ${Math.round(100 * A.M.pctOf(you.theta))}% of active players (Elo ${A.eloOf(you.theta)}).`;
    return `Simulated as ${esc(you.label)}: ${A.pctl(A.M.pctOf(you.theta))} percentile (better than ${Math.floor(100 * A.M.pctOf(you.theta))}% of active players), Elo ${A.eloOf(you.theta)}.`;
  }

  function playerDatalist() {
    if (!A.names) return '';
    const opts = [];
    for (let p = 0; p < A.D.P; p++) if (TP.nightsOf(A.D, p) >= 5) opts.push(`<option value="${esc(A.name(p))}">`);
    return `<datalist id="plist">${opts.join('')}</datalist>`;
  }
  function findPlayer(text) {
    const t = String(text).trim();
    const m = t.match(/^#?(\d+)$/);
    if (m && +m[1] < A.D.P) return +m[1];
    if (!A.names) return null;
    const lower = t.toLowerCase();
    let best = null;
    for (let p = 0; p < A.D.P; p++) if ((A.names[p] || '').toLowerCase() === lower && (best == null || TP.nightsOf(A.D, p) > TP.nightsOf(A.D, best))) best = p;
    return best;
  }
  A.findPlayer = findPlayer;

  function setLoc(lat, lng, label) {
    S.loc = { lat, lng, label }; S.sort = 'near'; A.save(); renderSide(); renderMapData();
    if (map) {
      map.easeTo({ center: [lng, lat], zoom: 11.5 });
      if (!A._home) {
        const e = document.createElement('div');
        e.style.cssText = 'width:14px;height:14px;border-radius:50%;background:#1a73e8;border:3px solid #fff;box-shadow:0 0 0 6px rgba(26,115,232,.25)';
        A._home = new maplibregl.Marker({ element: e });
      }
      A._home.setLngLat([lng, lat]).addTo(map);
    }
  }
  async function lookupPostcode() {
    const pc = $('#pc').value.trim();
    if (!pc) return;
    $('#pcerr').textContent = '';
    try {
      const r = await fetch('https://api.postcodes.io/postcodes/' + encodeURIComponent(pc));
      const j = await r.json();
      if (j.status !== 200) throw new Error();
      setLoc(j.result.latitude, j.result.longitude, j.result.postcode);
    } catch (e) { $('#pcerr').textContent = 'Postcode not found.'; }
  }

  // ------------------------------------------------------------- start
  async function start() {
    const get = async f => { const r = await fetch(f, { cache: 'no-cache' }); if (!r.ok) throw new Error(f); return r.json(); };
    try {
      const [games, venues, batch, meta] = await Promise.all(['data/games.json', 'data/venues.json', 'data/batch.json', 'data/meta.json'].map(get));
      try { pubRepo = await get('data/pub_settings.json'); for (const info of Object.values(pubRepo)) upgradePay(info && info.pay); } catch (e) { pubRepo = {}; }
      A.meta = meta;
      A.D = TP.prepare(games, venues, batch);
      A.D.venueById = new Map(venues.map((v, i) => [v.id, i]));
      A.D.keys = games.keys || null;
      // London regional final wins: player -> [{y, s, region, t}] (t = end of that season)
      A.D.finals = new Map();
      for (const [p, y, s, region] of games.finals || []) {
        if (!A.D.finals.has(p)) A.D.finals.set(p, []);
        A.D.finals.get(p).push({ y, s, region, t: y + s / 4 });
      }
      A.D.pByKey = games.keys ? new Map(games.keys.map((k, i) => [k, i])) : null;
      const savedPw = load('toothpick-pw', null);
      if (savedPw) await syncPull(savedPw);   // settings saved from another device
      if (!TP.MODEL[S.model]) S.model = 'pl_hl2';
      A.M = TP.model(A.D, S.model, S.params);
      buildExclude();
    } catch (e) {
      $('#loading').innerHTML = `Could not load the data (${esc(e.message)}).<br>If you opened the file directly, serve the folder instead: <code>cd docs && python3 -m http.server</code>`;
      return;
    }
    const pw = load('toothpick-pw', null);
    if (pw && window.PLAYERS_ENC) { try { await A.unlock(pw, false); } catch (e) { /* stale password */ } }
    lockButton();
    renderPins();
    $('#pinbar').addEventListener('click', e => {
      const b = e.target.closest('button[data-t]');
      if (b) { A.togglePin(b.dataset.t, b.dataset.t === 'pub' ? +b.dataset.id : b.dataset.id); A.route(); }
    });
    $('#mapview').classList.remove('hide');
    initMap();
    runSims();
    route();
  }
  // pages.js registers A.pages before this runs (scripts load in order).
  window.addEventListener('DOMContentLoaded', start);
})();
