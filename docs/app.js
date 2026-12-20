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
    pWin: { label: 'Chance of winning a night', better: 1 },
    pTop3: { label: 'Chance of a top-3 finish', better: 1 },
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
  let pubLocal = load('toothpick-pubs', {});
  let pubRepo = {};

  // ------------------------------------------------------------- state
  const A = window.App = { S, LEVELS, COLOUR_BY, esc, $, D: null, M: null, names: null, meta: null,
    sims: new Map(), stats: new Map(), gen: 0 };

  A.save = () => store('toothpick-settings', S);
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
    A.sims.delete(vi);
  };
  A.exportPubs = () => ({ ...pubRepo, ...pubLocal });
  A.importPubs = obj => { pubLocal = { ...pubLocal, ...obj }; store('toothpick-pubs', pubLocal); A.sims.clear(); };
  A.clearPubs = () => { pubLocal = {}; store('toothpick-pubs', pubLocal); A.sims.clear(); };

  // ---------------------------------------------------------- formatting
  const gbp = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const gbp0 = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 0 });
  A.money = (x, whole) => x == null || isNaN(x) ? '–' : (x > 0 ? '+' : x < 0 ? '−' : '') + (whole ? gbp0 : gbp).format(Math.abs(x));
  A.pct = (x, d = 0) => x == null || isNaN(x) ? '–' : (100 * x).toFixed(d) + '%';
  A.eloOf = th => Math.round(TP.elo(th));
  A.signCls = x => x > 0.005 ? 'pos' : x < -0.005 ? 'neg' : '';
  A.name = p => A.names ? (A.names[p] || `Player #${p}`) : `Player #${p}`;
  A.playerLink = p => `<a href="#/player/${p}">${esc(A.name(p))}</a>`;
  A.pubLink = vi => `<a href="#/pub/${A.D.venues[vi].id}">${esc(A.D.venues[vi].name)}</a>`;
  A.when = t => { const y = Math.floor(t + 1e-9), s = Math.floor((t - y) * 4 + 1e-9) + 1; return `${TP.yearLabel(y)} S${s}`; };
  A.ago = t => {
    const d = A.D.tMax - t;
    return d < 0.05 ? 'this week' : d < 0.25 ? `${Math.round(d * 52)} weeks ago` : d < 1 ? `${Math.round(d * 12)} months ago` : `${d.toFixed(1)} years ago`;
  };

  // --------------------------------------------------------------- "you"
  A.you = () => {
    const M = A.M, y = S.you;
    if (y.mode === 'player' && y.player != null && y.player < A.D.P)
      return { theta: M.theta[y.player], sd: M.sd[y.player], label: A.name(y.player), short: A.name(y.player) };
    if (y.mode === 'elo') return { theta: TP.thetaFromElo(+y.elo || 1500), sd: 0, label: `a player with Elo ${y.elo}`, short: `Elo ${y.elo}` };
    const L = LEVELS.find(l => l.key === y.level) || LEVELS[2];
    return { theta: M.levels[L.key], sd: 0, label: `a${L.key === 'average' ? 'n' : ''} ${L.label.toLowerCase()} player (better than ${L.pct}% of opponents)`, short: L.label };
  };

  // -------------------------------------------------------- computation
  A.simOpts = () => ({ ...S.sim, uncertainty: S.uncertainty });
  A.sim = vi => {
    if (!A.sims.has(vi)) A.sims.set(vi, TP.simulateVenue(A.D, A.M, vi, A.you(), A.payFor(vi), A.simOpts()));
    return A.sims.get(vi);
  };
  A.stat = vi => {
    if (!A.stats.has(vi)) A.stats.set(vi, TP.venueStats(A.D, A.M, vi, { windowYears: S.windowYears }));
    return A.stats.get(vi);
  };
  A.metric = (vi, key) => {
    if (key === 'field') { const st = A.stat(vi); return st && st.fieldTheta != null ? st.fieldTheta : null; }
    const r = A.sims.get(vi);
    return r ? r[key] : null;
  };

  /* Re-fit the model (if needed) and re-run everything. */
  A.refresh = (opts = {}) => {
    if (opts.model !== false) A.M = TP.model(A.D, S.model, S.params);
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
      const list = A.D.venues.map((_, i) => [i, A.stat(i)]).filter(([, s]) => s && s.fieldTheta != null && s.recentNights >= 10 && s.active)
        .sort((a, b) => b[1].fieldTheta - a[1].fieldTheta);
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
    route();
  };
  A.lock = () => { A.names = null; try { localStorage.removeItem('toothpick-pw'); } catch (e) { /* ignore */ } lockButton(); route(); };
  function lockButton() { $('#lockbtn').innerHTML = A.names ? '🔓<span> Names shown</span>' : '🔒<span> Show names</span>'; }
  $('#lockbtn').addEventListener('click', () => {
    if (A.names) { A.lock(); return; }
    const pw = prompt('Password to show player names:');
    if (pw) A.unlock(pw, true).catch(() => alert('Wrong password.'));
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
  };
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
    ctl.innerHTML = Object.keys(STYLES).map(k => `<button class="chip ${S.basemap === k ? 'on' : ''}" data-style="${k}">${k === 'streets' ? 'Streets' : 'Light'}</button>`).join('');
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
    if (key === 'field') return String(A.eloOf(x));
    return A.pct(x, key === 'pWin' ? 1 : 0);
  }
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
      const second = S.colourBy === 'ev' ? (r ? `win ${A.pct(r.pWin, 1)} · top 8 ${A.pct(r.pFT)}` : 'not enough recent data')
        : (r ? `${A.money(r.ev)} a night` : 'not enough recent data');
      return `<li class="pub ${vi === selected ? 'sel' : ''}" data-vi="${vi}">
        <span class="dot" style="background:${col(allVals[vi])}"></span>
        <div><div class="nm">${esc(v.name)}${!st.active ? '<span class="badge">inactive</span>' : ''}${limited ? '<span class="badge warn">limited data</span>' : ''}</div>
          <div class="sub">${esc(sub)}</div></div>
        <div class="val"><b class="${S.colourBy === 'ev' ? A.signCls(m) : ''}">${metricText(S.colourBy, m)}</b><div>${second}</div></div></li>`;
    }).join('') || '<li class="pub"><span></span><div class="muted">No pubs match these filters.</div></li>';
    $('#listcount').textContent = `${list.length} pubs`;
    if (selected != null && popup && popup.isOpen()) popup.setHTML(popupHTML(selected));
  }

  function popupHTML(vi) {
    const v = A.D.venues[vi], r = A.sims.get(vi), st = A.stat(vi), fr = A.fieldRank(vi);
    const rows = r ? [
      ['Expected £ a night', `<span class="${A.signCls(r.ev)}">${A.money(r.ev)}</span>`],
      ['Win a night', A.pct(r.pWin, 1)], ['Final table (top 8)', A.pct(r.pFT)], ['Qualify (season top 3)', A.pct(r.pQualify)],
      ['Players a night', r.avgField.toFixed(1)],
    ] : [['Recent data', 'not enough']];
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
        ${y.mode === 'player' ? `<div class="row" style="margin-top:8px"><input type="text" id="youplayer" list="plist" placeholder="${A.names ? 'Type a name' : 'Player number, e.g. #123'}" value="${y.player != null ? esc(A.name(y.player)) : ''}" style="flex:1">${playerOpts}</div>` : ''}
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
      <div class="side-sec small muted" style="padding-top:8px;padding-bottom:8px"><span id="listcount"></span> · model: <a href="#/model">${esc(TP.MODEL[S.model].short)}</a> · ${S.pay.mode === 'pct' ? `£${S.pay.buyin} buy-in, top ${S.pay.payouts.length} paid` : 'fixed prizes'} (<a href="#/model">change</a>)</div>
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
      if (p != null) { S.you.player = p; A.refresh({ model: false }); }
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
    const base = `Simulated as ${esc(you.label)}: Elo ${A.eloOf(you.theta)}`;
    return S.you.mode === 'player' && S.you.player == null ? 'Pick a player to simulate as them.' :
      base + (you.sd ? ` ± ${Math.round(you.sd * TP.ELO_PER_THETA)}` : '') + '. 1500 = a typical opponent.';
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
      try { pubRepo = await get('data/pub_settings.json'); } catch (e) { pubRepo = {}; }
      A.meta = meta;
      A.D = TP.prepare(games, venues, batch);
      A.D.venueById = new Map(venues.map((v, i) => [v.id, i]));
      if (!TP.MODEL[S.model]) S.model = 'pl_hl2';
      A.M = TP.model(A.D, S.model, S.params);
    } catch (e) {
      $('#loading').innerHTML = `Could not load the data (${esc(e.message)}).<br>If you opened the file directly, serve the folder instead: <code>cd docs && python3 -m http.server</code>`;
      return;
    }
    const pw = load('toothpick-pw', null);
    if (pw && window.PLAYERS_ENC) { try { await A.unlock(pw, false); } catch (e) { /* stale password */ } }
    lockButton();
    $('#mapview').classList.remove('hide');
    initMap();
    runSims();
    route();
  }
  // pages.js registers A.pages before this runs (scripts load in order).
  window.addEventListener('DOMContentLoaded', start);
})();
