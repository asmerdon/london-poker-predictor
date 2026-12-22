/* Toothpick engine: data preparation, rating models, evaluation, simulation
   and pub/player statistics. No DOM code: runs in the browser (window.TP)
   and in Node for tests (module.exports). */
(function (root) {
  'use strict';

  const TOP_POINTS = [100, 80, 70, 60, 50, 40, 30, 20];
  const ELO_PER_THETA = 400 / Math.LN10;   // PL head-to-head odds == Elo odds

  // ---------------------------------------------------------------- random
  function rng32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function gauss(rand) {
    let u = 0;
    while (u === 0) u = rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
  }
  function gumbel(rand) {
    let u = 0;
    while (u === 0) u = rand();
    return -Math.log(-Math.log(u));
  }

  // ------------------------------------------------------------------ data
  /* games.json -> night objects in time order, plus per-person indexes.
     pos = finishing position (1 = winner); players tied on 10 points share
     the average of their places, so a 10-pointer in a field of 30 is placed
     19.5th and in a field of 12 10.5th (the median of 9th..last). */
  function prepare(games, venues, batch) {
    const P = games.n_persons;
    const nights = [];
    let off = 0;
    for (const row of games.nights) {
      const [v, y, s, w, ps, pt] = row;
      const n = ps.length;
      const pts = new Int16Array(n);
      for (let k = 0; k < n; k++) pts[k] = pt[k] * 10;
      const pos = new Float64Array(n);
      for (let i = 0; i < n;) {
        let j = i;
        while (j + 1 < n && pts[j + 1] === pts[i]) j++;
        for (let k = i; k <= j; k++) pos[k] = (i + j) / 2 + 1;
        i = j + 1;
      }
      let ordered = 0;
      for (let k = 0; k < n; k++) if (pts[k] > 10) ordered++;
      nights.push({ i: nights.length, v, y, s, w, t: y + (s - 1) / 4 + (w - 1) / 52,
        season: y * 10 + s, p: Int32Array.from(ps), pts, pos, n, ordered: Math.min(ordered, n - 1), off });
      off += n;
    }
    const count = new Int32Array(P);
    for (const nt of nights) for (const p of nt.p) count[p]++;
    const start = new Int32Array(P + 1);
    for (let p = 0; p < P; p++) start[p + 1] = start[p] + count[p];
    const eNight = new Int32Array(off), eK = new Int16Array(off), fill = start.slice(0, P);
    for (const nt of nights) for (let k = 0; k < nt.n; k++) {
      const p = nt.p[k], at = fill[p]++;
      eNight[at] = nt.i; eK[at] = k;
    }
    const venueNights = venues.map(() => []);
    for (const nt of nights) venueNights[nt.v].push(nt.i);
    const tMax = nights.length ? nights[nights.length - 1].t : 0;
    const maxN = nights.reduce((a, nt) => Math.max(a, nt.n), 0);
    const D = { P, maxN, nights, nEntries: off, start, eNight, eK, venues, venueNights, tMax,
      holdFrom: batch ? batch.holdout_from : tMax - 1, batch };
    D.hold = nights.filter(nt => nt.t >= D.holdFrom && nt.n >= 2);
    personIndex(D);
    return D;
  }

  /* Per person: nights per venue, and whether they "travel" (3+ nights at
     2+ venues). Travellers are what connects one pub's ratings to another's. */
  function personIndex(D) {
    D.pVenues = new Array(D.P);
    D.traveller = new Uint8Array(D.P);
    D.effVenues = new Float64Array(D.P);
    for (let p = 0; p < D.P; p++) {
      const m = new Map();
      for (let e = D.start[p]; e < D.start[p + 1]; e++) {
        const v = D.nights[D.eNight[e]].v;
        m.set(v, (m.get(v) || 0) + 1);
      }
      D.pVenues[p] = m;
      let big = 0, H = 0;
      const tot = D.start[p + 1] - D.start[p];
      for (const c of m.values()) {
        if (c >= 3) big++;
        const q = c / tot;
        H -= q * Math.log(q);
      }
      D.traveller[p] = big >= 2 ? 1 : 0;
      D.effVenues[p] = tot ? Math.exp(H) : 0;
    }
  }

  function nightsOf(D, p) { return D.start[p + 1] - D.start[p]; }

  // --------------------------------------------------------------- models
  const MODELS = [
    { key: 'pl_hl2', group: 'batch', label: 'Plackett–Luce, batch fit (2-year half-life)', short: 'PL batch 2y',
      about: 'Fits every result at once: the finishing order of the top 8 each night, everyone else tied. Nights count half after 2 years. Shrinks players with few nights toward average. Uncertainty from the curvature of the fit.' },
    { key: 'pl_hl1', group: 'batch', label: 'Plackett–Luce, batch fit (1-year half-life)', short: 'PL batch 1y',
      about: 'As above, but a night counts half after 1 year: reacts faster to players improving or declining, noisier.' },
    { key: 'pl_all', group: 'batch', label: 'Plackett–Luce, batch fit (no time decay)', short: 'PL batch all',
      about: 'As above, with every night since 2017 counting equally.' },
    { key: 'os_pl', group: 'openskill', algo: 'PL', label: 'OpenSkill Plackett–Luce (game by game)', short: 'OpenSkill PL',
      about: 'Bayesian rating updated after every night (Weng–Lin). Each player has a skill and an uncertainty; uncertainty grows slowly between games (tau).' },
    { key: 'os_bt', group: 'openskill', algo: 'BT', label: 'OpenSkill Bradley–Terry (all pairs)', short: 'OpenSkill BT',
      about: 'Weng–Lin update that treats a night as every pair of players playing a head-to-head match. In big fields one night moves ratings a lot, which hurts it here.' },
    { key: 'os_tm', group: 'openskill', algo: 'TMA', label: 'OpenSkill Thurstone–Mosteller (TrueSkill-style)', short: 'OpenSkill TM',
      about: 'Like TrueSkill: performances are normally distributed every pair of players compared, ties (the 10-pointers) handled with a draw margin. Pair updates are averaged rather than summed: the summed version is unstable in big fields full of tied 10-pointers.' },
    { key: 'elo', group: 'elo', label: 'Multiplayer Elo', short: 'Elo',
      about: 'Classic Elo: each night is every pair of players playing a mini-match, scaled by K/(players−1). No uncertainty of its own, so it borrows the batch Plackett–Luce uncertainty.' },
    { key: 'naive_beat', group: 'naive', stat: 'beat', label: 'Simple: share of opponents beaten', short: 'Beat %',
      about: 'Average share of the field each player finished above (10-pointers placed at the median of 9th..last). Ignores who the opponents were, so players at weak pubs look better than they are.' },
    { key: 'naive_points', group: 'naive', stat: 'points', label: 'Simple: average league points', short: 'Avg points',
      about: 'Average Redtooth points per night. Ignores opponents and field size.' },
    { key: 'ensemble', group: 'ensemble', label: 'Blend of models (weights below)', short: 'Blend',
      about: 'Weighted average of the calibrated ratings of the models you pick.' },
  ];
  const MODEL = Object.fromEntries(MODELS.map(m => [m.key, m]));

  /* Defaults tuned on the evaluation year (openskill's own defaults assume
     far less luck than poker has: beta 25/6). */
  const OS_BASE = { beta: 25 / 6, tau: 25 / 300, sigma0: 25 / 3, kappa: 1e-4, epsilon: 0.1 };
  const DEFAULT_PARAMS = {
    os: OS_BASE,
    os_pl: { ...OS_BASE, beta: 12 },
    os_bt: { ...OS_BASE, beta: 50 },
    os_tm: { ...OS_BASE, beta: 25 },
    elo: { K: 8 },
    naive: { shrink: 10, halfLife: 2 },
    ensemble: { pl_hl2: 2, os_pl: 1, os_tm: 1, elo: 1 },
  };

  // Normal distribution helpers (W. J. Cody-quality erfc approximation).
  function erfc(x) {
    const z = Math.abs(x), t = 1 / (1 + 0.5 * z);
    const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 +
      t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
    return x >= 0 ? r : 2 - r;
  }
  const cdf = x => 0.5 * erfc(-x / Math.SQRT2);
  const pdf = x => Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
  const EPS = 2.220446049250313e-16;
  function vF(x, t) { const xt = x - t, d = cdf(xt); return d < EPS ? -xt : pdf(xt) / d; }
  function wF(x, t) { const xt = x - t, d = cdf(xt); if (d < EPS) return x < 0 ? 1 : 0; const v = vF(x, t); return v * (v + xt); }
  function vtF(x, t) {
    const xx = Math.abs(x), b = cdf(t - xx) - cdf(-t - xx);
    if (b < 1e-5) return x < 0 ? -x - t : -x + t;
    const a = pdf(-t - xx) - pdf(t - xx);
    return (x < 0 ? -a : a) / b;
  }
  function wtF(x, t) {
    const xx = Math.abs(x), b = cdf(t - xx) - cdf(-t - xx);
    if (b < EPS) return 1;
    const vt = vtF(x, t);
    return ((t - xx) * pdf(t - xx) + (t + xx) * pdf(-t - xx)) / b + vt * vt;
  }

  /* One Weng–Lin update for single-player teams. m, v = mu and sigma^2 (tau
     already added); pts = points (higher is better, equal = tie). Returns new
     [mu, sigma^2] arrays. Matches the openskill Python package. */
  function wengLin(algo, m, v, pts, prm) {
    const n = m.length, b2 = prm.beta * prm.beta, nm = new Float64Array(n), nv = new Float64Array(n);
    if (algo === 'PL') {
      let c2 = 0, mx = -Infinity;
      for (let k = 0; k < n; k++) { c2 += v[k] + b2; if (m[k] > mx) mx = m[k]; }
      const c = Math.sqrt(c2), e = new Float64Array(n), sumQ = new Float64Array(n), A = new Float64Array(n);
      for (let k = 0; k < n; k++) e[k] = Math.exp((m[k] - mx) / c);
      for (let q = 0; q < n; q++) for (let s = 0; s < n; s++) {
        if (pts[s] <= pts[q]) sumQ[q] += e[s];
        if (pts[s] === pts[q]) A[q]++;
      }
      for (let i = 0; i < n; i++) {
        let omega = 0, delta = 0;
        for (let q = 0; q < n; q++) {
          if (pts[q] < pts[i]) continue;
          const r = e[i] / sumQ[q];
          delta += r * (1 - r) / A[q];
          omega += (q === i ? 1 - r : -r) / A[q];
        }
        omega *= v[i] / c;
        delta *= v[i] / (c * c) * (Math.sqrt(v[i]) / c);
        nm[i] = m[i] + omega;
        nv[i] = v[i] * Math.max(1 - delta, prm.kappa);
      }
      return [nm, nv];
    }
    for (let i = 0; i < n; i++) {
      let omega = 0, delta = 0;
      // 'TMP' (ladder): compare only with the players finishing just above and
      // below, as openskill's ThurstoneMostellerPart (c doubled).
      const ladder = algo === 'TMP';
      for (let q = ladder ? i - 1 : 0; q < (ladder ? Math.min(n, i + 2) : n); q++) {
        if (q === i || q < 0) continue;
        const ciq = (ladder ? 2 : 1) * Math.sqrt(v[i] + v[q] + 2 * b2), sig = v[i] / ciq, gamma = Math.sqrt(v[i]) / ciq;
        if (algo === 'BT') {
          const p = 1 / (1 + Math.exp((m[q] - m[i]) / ciq));
          const s = pts[q] < pts[i] ? 1 : pts[q] === pts[i] ? 0.5 : 0;
          omega += sig * (s - p);
          delta += gamma * sig / ciq * p * (1 - p);
        } else {
          const dm = (m[i] - m[q]) / ciq, t = prm.epsilon / ciq;   // TM, TMP, TMA
          if (pts[q] < pts[i]) { omega += sig * vF(dm, t); delta += gamma * sig / ciq * wF(dm, t); }
          else if (pts[q] > pts[i]) { omega -= sig * vF(-dm, t); delta += gamma * sig / ciq * wF(-dm, t); }
          else { omega += sig * vtF(dm, t); delta += gamma * sig / ciq * wtF(dm, t); }
        }
      }
      // 'TMA': all pairs, averaged instead of summed (each night counts like
      // one match, not n-1 independent ones; stable in big fields).
      if (algo === 'TMA') { omega /= n - 1; delta /= n - 1; }
      nm[i] = m[i] + omega;
      nv[i] = v[i] * Math.max(1 - delta, prm.kappa);
    }
    return [nm, nv];
  }

  /* Sequential models: walk the nights in order. "frozen" = ratings as they
     stood when the evaluation year began; hist = rating after each night. */
  function runSequential(D, init, step) {
    const st = init();
    let frozen = null;
    const hist = new Float32Array(D.nEntries), histSd = st.sd ? new Float32Array(D.nEntries) : null;
    for (const nt of D.nights) {
      if (!frozen && nt.t >= D.holdFrom) frozen = st.mu.slice();
      if (nt.n >= 2) step(st, nt);
      for (let k = 0; k < nt.n; k++) {
        const p = nt.p[k];
        hist[nt.off + k] = st.mu[p];
        if (histSd) histSd[nt.off + k] = st.sd(p);
      }
    }
    return { mu: st.mu, frozen: frozen || st.mu.slice(), hist, histSd, sd: st.sdAll ? st.sdAll() : null };
  }

  function runOpenSkill(D, algo, prm) {
    const tau2 = prm.tau * prm.tau;
    return runSequential(D, () => {
      const mu = new Float64Array(D.P).fill(25), s2 = new Float64Array(D.P).fill(prm.sigma0 * prm.sigma0);
      return { mu, s2, sd: p => Math.sqrt(s2[p]), sdAll: () => s2.map(Math.sqrt) };
    }, (st, nt) => {
      const n = nt.n, m = new Float64Array(n), v = new Float64Array(n);
      for (let k = 0; k < n; k++) { m[k] = st.mu[nt.p[k]]; v[k] = st.s2[nt.p[k]] + tau2; }
      const [nm, nv] = wengLin(algo, m, v, nt.pts, prm);
      for (let k = 0; k < n; k++) { st.mu[nt.p[k]] = nm[k]; st.s2[nt.p[k]] = nv[k]; }
    });
  }

  function runElo(D, prm) {
    return runSequential(D, () => ({ mu: new Float64Array(D.P).fill(1500) }), (st, nt) => {
      const n = nt.n, R = new Float64Array(n), d = new Float64Array(n);
      for (let k = 0; k < n; k++) R[k] = st.mu[nt.p[k]];
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        const e = 1 / (1 + Math.pow(10, (R[j] - R[i]) / 400));
        const s = nt.pts[i] > nt.pts[j] ? 1 : nt.pts[i] === nt.pts[j] ? 0.5 : 0;
        d[i] += s - e; d[j] -= s - e;
      }
      for (let k = 0; k < n; k++) st.mu[nt.p[k]] = R[k] + prm.K * d[k] / (n - 1);
    });
  }

  function beatShare(nt, k) { return nt.n > 1 ? (nt.n - nt.pos[k]) / (nt.n - 1) : 0.5; }

  function runNaive(D, stat, prm) {
    const val = (nt, k) => stat === 'beat' ? beatShare(nt, k) : nt.pts[k];
    function fit(until, now) {
      const sw = new Float64Array(D.P), sx = new Float64Array(D.P);
      let gw = 0, gx = 0, gxx = 0;
      for (const nt of D.nights) {
        if (nt.t >= until) break;
        const w = prm.halfLife > 0 ? Math.pow(0.5, (now - nt.t) / prm.halfLife) : 1;
        for (let k = 0; k < nt.n; k++) {
          const x = val(nt, k);
          sw[nt.p[k]] += w; sx[nt.p[k]] += w * x; gw += w; gx += w * x; gxx += w * x * x;
        }
      }
      const mean = gx / gw, sdx = Math.sqrt(Math.max(gxx / gw - mean * mean, 1e-9));
      const mu = new Float64Array(D.P), sd = new Float64Array(D.P);
      for (let p = 0; p < D.P; p++) {
        mu[p] = (sx[p] + prm.shrink * mean) / (sw[p] + prm.shrink);
        sd[p] = sdx / Math.sqrt(sw[p] + prm.shrink);
      }
      return { mu, sd, mean };
    }
    const all = fit(Infinity, D.tMax), train = fit(D.holdFrom, D.holdFrom);
    // History: unweighted running average, shrunk the same way.
    const hist = new Float32Array(D.nEntries), cn = new Float64Array(D.P), cx = new Float64Array(D.P);
    for (const nt of D.nights) for (let k = 0; k < nt.n; k++) {
      const p = nt.p[k];
      cn[p]++; cx[p] += val(nt, k);
      hist[nt.off + k] = (cx[p] + prm.shrink * all.mean) / (cn[p] + prm.shrink);
    }
    return { mu: all.mu, sd: all.sd, frozen: train.mu, hist, histSd: null };
  }

  // ------------------------------------------------------------ evaluation
  /* Plackett–Luce log-likelihood of the evaluation year's results, per
     "pick" (each of the top-8 places chosen from the players still in).
     Same definition as poker/ratings.py evaluate(). */
  function holdoutLL(D, raw, s) {
    let ll = 0, picks = 0;
    const th = new Float64Array(D.maxN + 1), suffix = new Float64Array(D.maxN + 2);
    for (const nt of D.hold) {
      const n = nt.n;
      for (let k = 0; k < n; k++) th[k] = s * raw[nt.p[k]];
      // suffix[k] = log(sum_{j>=k} exp(th[j])), computed stably.
      suffix[n] = -Infinity;
      for (let k = n - 1; k >= 0; k--) {
        const a = suffix[k + 1], b = th[k], m = a > b ? a : b;
        suffix[k] = m + Math.log(Math.exp(a - m) + Math.exp(b - m));
      }
      for (let k = 0; k < nt.ordered; k++) { ll += th[k] - suffix[k]; picks++; }
    }
    return picks ? ll / picks : 0;
  }

  function holdoutStats(D, raw) {
    let nullLL = 0, picks = 0, fav = 0, fav3 = 0, chance = 0, chance3 = 0, cnt = 0;
    for (const nt of D.hold) {
      for (let k = 0; k < nt.ordered; k++) { nullLL -= Math.log(nt.n - k); picks++; }
      if (nt.n < 3) continue;
      // Favourite = highest rated present; ties share the credit.
      let mx = -Infinity, nb = 0, w = 0, w3 = 0;
      for (let k = 0; k < nt.n; k++) mx = Math.max(mx, raw[nt.p[k]]);
      for (let k = 0; k < nt.n; k++) if (raw[nt.p[k]] === mx) { nb++; w += nt.pts[k] === 100; w3 += nt.pts[k] >= 70; }
      fav += w / nb;
      fav3 += w3 / nb;
      chance += 1 / nt.n; chance3 += Math.min(3, nt.n) / nt.n; cnt++;
    }
    return { nullLL: picks ? nullLL / picks : 0, fav: fav / cnt, fav3: fav3 / cnt, chance: chance / cnt,
      chance3: chance3 / cnt, nights: cnt };
  }

  /* Scale s so that theta = s * raw maximises the evaluation-year likelihood:
     puts every model on the same (Plackett–Luce) scale, so they can all be
     simulated, blended and shown as Elo. Golden-section search on log s. */
  function calibrate(D, frozen) {
    let a = Math.log(1e-5), b = Math.log(20);
    const g = (Math.sqrt(5) - 1) / 2, f = u => holdoutLL(D, frozen, Math.exp(u));
    let c = b - g * (b - a), d = a + g * (b - a), fc = f(c), fd = f(d);
    for (let it = 0; it < 60; it++) {
      if (fc > fd) { b = d; d = c; fd = fc; c = b - g * (b - a); fc = f(c); }
      else { a = c; c = d; fc = fd; d = a + g * (b - a); fd = f(d); }
    }
    const s = Math.exp((a + b) / 2);
    return { s, ll: holdoutLL(D, frozen, s) };
  }

  const _cache = new Map();
  function rawModel(D, key, params) {
    const m = MODEL[key];
    const sig = key + JSON.stringify(m.group === 'openskill' ? params[key] : m.group === 'elo' ? params.elo
      : m.group === 'naive' ? params.naive : m.group === 'ensemble' ? params.ensemble : null);
    if (_cache.has(sig)) return _cache.get(sig);
    let r;
    if (m.group === 'batch') {
      const b = D.batch.variants[key];
      r = { mu: Float64Array.from(b.mu), sd: Float64Array.from(b.sd), frozen: Float64Array.from(b.train_mu), hist: null };
      r.sdIsTheta = true;
    } else if (m.group === 'openskill') r = runOpenSkill(D, m.algo, params[key]);
    else if (m.group === 'elo') r = runElo(D, params.elo);
    else if (m.group === 'naive') r = runNaive(D, m.stat, params.naive);
    else r = runEnsemble(D, params);
    _cache.set(sig, r);
    return r;
  }

  function runEnsemble(D, params) {
    const mu = new Float64Array(D.P), fr = new Float64Array(D.P), sd = new Float64Array(D.P);
    let W = 0;
    for (const [k, w] of Object.entries(params.ensemble)) {
      if (!(w > 0) || !MODEL[k] || k === 'ensemble') continue;
      const M = model(D, k, params);
      for (let p = 0; p < D.P; p++) { mu[p] += w * M.theta[p]; fr[p] += w * M.frozenTheta[p]; sd[p] += w * M.sd[p]; }
      W += w;
    }
    if (W === 0) return rawModel(D, 'pl_hl2', params);
    for (let p = 0; p < D.P; p++) { mu[p] /= W; fr[p] /= W; sd[p] /= W; }
    return { mu, sd, frozen: fr, hist: null, sdIsTheta: true, histFrom: 'os_pl' };
  }

  const _models = new Map(), _last = new Map();
  /* A calibrated model: theta (PL scale, 0 = typical opponent), sd, metrics. */
  function model(D, key, params) {
    const raw = rawModel(D, key, params);
    if (_models.has(raw)) return _models.get(raw);
    const { s, ll } = calibrate(D, raw.frozen);
    const theta = new Float64Array(D.P), frozenTheta = new Float64Array(D.P), sd = new Float64Array(D.P);
    let borrowed = null;
    if (!raw.sd) borrowed = D.batch.variants.pl_hl2.sd;
    for (let p = 0; p < D.P; p++) {
      theta[p] = s * raw.mu[p];
      frozenTheta[p] = s * raw.frozen[p];
      sd[p] = borrowed ? borrowed[p] : raw.sdIsTheta ? raw.sd[p] : s * raw.sd[p];
    }
    // Centre on the typical opponent: median over recent player-nights.
    const recent = [];
    for (const nt of D.nights) if (nt.t >= D.tMax - 2) for (const p of nt.p) recent.push(theta[p]);
    recent.sort((a, b) => a - b);
    const q = f => recent.length ? recent[Math.min(recent.length - 1, Math.floor(f * recent.length))] : 0;
    const centre = q(0.5);
    for (let p = 0; p < D.P; p++) { theta[p] -= centre; }
    const levels = { casual: q(0.25) - centre, average: 0, good: q(0.75) - centre, strong: q(0.9) - centre, top: q(0.97) - centre };
    const M = { key, s, theta, sd, frozenTheta, raw, levels, centre,
      eval: Object.assign({ ll }, holdoutStats(D, raw.frozen)), sdBorrowed: !!borrowed };
    percentiles(D, M);
    _models.set(raw, M);
    _last.set(key, M);
    return M;
  }

  /* Percentile of every player: the share of active players (10+ nights,
     played in the last 2 years) rated below them. Elo-style numbers bunch up
     (most players sit within ±150 of 1500); percentiles spread them out. */
  function percentiles(D, M) {
    const pool = [];
    for (let p = 0; p < D.P; p++) {
      if (nightsOf(D, p) < 10) continue;
      if (D.nights[D.eNight[D.start[p + 1] - 1]].t < D.tMax - 2) continue;
      pool.push(M.theta[p]);
    }
    pool.sort((a, b) => a - b);
    const of = th => {
      let lo = 0, hi = pool.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (pool[m] < th) lo = m + 1; else hi = m; }
      return pool.length ? lo / pool.length : 0.5;
    };
    M.pct = new Float64Array(D.P);
    for (let p = 0; p < D.P; p++) M.pct[p] = of(M.theta[p]);
    M.pctOf = of;
    M.poolSize = pool.length;
    // "How good are you?" levels are percentiles of the same pool.
    const q = f => pool.length ? pool[Math.min(pool.length - 1, Math.floor(f * pool.length))] : 0;
    M.levels = { casual: q(0.25), average: q(0.5), good: q(0.75), strong: q(0.9), top: q(0.97) };
    return M.pct;
  }

  function historyOf(D, M, params, p) {
    let raw = M.raw, s = M.s, centre = M.centre, label = MODEL[M.key].short;
    if (!raw.hist) {
      const H = model(D, raw.histFrom || 'os_pl', params);
      raw = H.raw; s = H.s; centre = H.centre; label = MODEL[H.key].short;
    }
    const out = [];
    for (let e = D.start[p]; e < D.start[p + 1]; e++) {
      const nt = D.nights[D.eNight[e]], at = nt.off + D.eK[e];
      out.push({ t: nt.t, theta: s * raw.hist[at] - centre, sd: raw.histSd ? s * raw.histSd[at] : null });
    }
    return { label, points: out };
  }

  const elo = theta => 1500 + theta * ELO_PER_THETA;
  const thetaFromElo = e => (e - 1500) / ELO_PER_THETA;

  // ------------------------------------------------------------- payouts
  const DEFAULT_PAY = { buyin: 10, rebuy: 0, rebuys: 0, payouts: ['50%', '30%', '20%'], qualValue: 0 };

  /* Paid places, 1st first: {pct} = share of what's left of the pot after the
     fixed prizes, {gbp} = a fixed amount. "60%, 40%, £10" = 3rd gets £10, 1st
     and 2nd split the rest 60/40. "buy-in" = the buy-in back. Old settings
     (numbers plus mode 'pct'/'fixed') still read. */
  function payPlaces(pay) {
    return (pay.payouts || []).map(x => {
      if (typeof x === 'number') return pay.mode === 'fixed' ? { gbp: x } : { pct: x };
      const t = String(x).trim().toLowerCase();
      if (/^(b|buy[\s-]?in|bi)$/.test(t)) return { gbp: +pay.buyin || 0 };
      const num = parseFloat(t.replace(/[£%\s,]/g, ''));
      if (!isFinite(num) || num < 0) return null;
      return t.includes('£') ? { gbp: num } : t.includes('%') ? { pct: num } : pay.mode === 'fixed' ? { gbp: num } : { pct: num };
    }).filter(Boolean);
  }
  /* What one player puts in on a night: buy-in plus their average rebuys. */
  function costOf(pay) { return (+pay.buyin || 0) + (+pay.rebuy || 0) * (+pay.rebuys || 0); }

  /* Prize for each finishing place (index 0 = 1st) in a field of n. */
  function prizes(pay, n) {
    const pl = payPlaces(pay);
    const pot = Math.max(0, n * costOf(pay));
    const rest = Math.max(0, pot - pl.reduce((a, x) => a + (x.gbp || 0), 0));
    const div = Math.max(100, pl.reduce((a, x) => a + (x.pct || 0), 0));
    return pl.map(x => x.gbp != null ? x.gbp : rest * x.pct / div);
  }

  // ----------------------------------------------------------- simulation
  /* Seasons to replay at a venue: the most recent `seasons` with at least
     minNights nights (or the nights given). */
  function pickSeasons(D, vi, opt) {
    const by = new Map();
    for (const i of D.venueNights[vi]) {
      const nt = D.nights[i];
      if (opt.year != null && nt.y !== opt.year) continue;
      if (!by.has(nt.season)) by.set(nt.season, []);
      by.get(nt.season).push(nt);
    }
    let list = [...by.values()].filter(s => s.length >= opt.minNights);
    if (opt.year == null) list = list.slice(-opt.seasons);
    return list;
  }

  /* "If you had played every night of these seasons": real attendance, every
     opponent's rating drawn from its uncertainty once per draw, finishing
     orders from Plackett–Luce (rating + Gumbel noise). */
  function simulateVenue(D, M, vi, you, pay, opt) {
    const seasons = pickSeasons(D, vi, opt);
    if (!seasons.length) return null;
    const rand = rng32(opt.seed || (1000 + vi));
    const loc = new Map(), ids = [];
    for (const s of seasons) for (const nt of s) for (const p of nt.p) if (!loc.has(p)) { loc.set(p, ids.length); ids.push(p); }
    const L = ids.length, th = new Float64Array(L), YOU = L;
    const tot = new Float64Array(L + 1);
    const prizeCache = new Map();
    const prizeFor = n => { if (!prizeCache.has(n)) prizeCache.set(n, prizes(pay, n)); return prizeCache.get(n); };
    let nightsN = 0;
    for (const s of seasons) nightsN += s.length;
    const posHist = new Float64Array(9);   // 1st..8th, 9th+ (everyone after 8th gets 10 points)
    let qual = 0, seasonsSim = 0, cash = 0;
    const cost = costOf(pay), ex = opt.exclude || null;
    const evDraw = [];
    const sc = new Float64Array(D.maxN + 2), taken = new Uint8Array(D.maxN + 2);
    const qpos = opt.qualifyPos || 3;
    for (let d = 0; d < opt.draws; d++) {
      // Excluded players (retired, etc.) are replaced by a typical player, so
      // turnout and prize pools stay as they were.
      for (let l = 0; l < L; l++) th[l] = ex && ex[ids[l]] ? 0 : M.theta[ids[l]] + (opt.uncertainty ? M.sd[ids[l]] * gauss(rand) : 0);
      const youTh = you.theta + (opt.uncertainty && you.sd ? you.sd * gauss(rand) : 0);
      let money = 0, qualD = 0;
      for (let sim = 0; sim < opt.sims; sim++) {
        for (const s of seasons) {
          for (const nt of s) for (const p of nt.p) tot[loc.get(p)] = 0;
          tot[YOU] = 0;
          for (const nt of s) {
            const n = nt.n + 1;
            for (let k = 0; k < nt.n; k++) sc[k] = th[loc.get(nt.p[k])] + gumbel(rand);
            sc[nt.n] = youTh + gumbel(rand);
            let pos = 1;
            for (let k = 0; k < nt.n; k++) if (sc[k] > sc[nt.n]) pos++;
            posHist[Math.min(pos, 9) - 1]++;
            const pr = prizeFor(n), prize = pos <= pr.length ? pr[pos - 1] : 0;
            if (prize > 0) cash++;
            money += prize - cost;
            // League points: top 8 by selection, the rest get 10.
            taken.fill(0, 0, n);
            for (let r = 0; r < Math.min(8, n); r++) {
              let b = -1;
              for (let k = 0; k < n; k++) if (!taken[k] && (b < 0 || sc[k] > sc[b])) b = k;
              taken[b] = 1;
              tot[b === nt.n ? YOU : loc.get(nt.p[b])] += TOP_POINTS[r];
            }
            for (let k = 0; k < n; k++) if (!taken[k]) tot[k === nt.n ? YOU : loc.get(nt.p[k])] += 10;
          }
          let above = 0, tied = 0;
          const seen = new Set();
          for (const nt of s) for (const p of nt.p) {
            if (seen.has(p)) continue;
            seen.add(p);
            const x = tot[loc.get(p)];
            if (x > tot[YOU]) above++; else if (x === tot[YOU]) tied++;
          }
          const finish = above + Math.floor(rand() * (tied + 1));
          if (finish < qpos) { qual++; qualD++; }
          seasonsSim++;
        }
      }
      const perNight = money / (opt.sims * nightsN);
      const qualPerNight = (pay.qualValue || 0) * qualD / (opt.sims * nightsN);
      evDraw.push(perNight + qualPerNight);
    }
    const totalNights = posHist.reduce((a, b) => a + b, 0);
    const dist = Array.from(posHist, x => x / totalNights);
    const sorted = evDraw.slice().sort((a, b) => a - b);
    const pct = f => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(f * (sorted.length - 1))))];
    let field = 0;
    for (const s of seasons) for (const nt of s) field += nt.n;
    return {
      seasons: seasons.length, nights: nightsN, avgField: field / nightsN,
      pWin: dist[0], pTop3: dist[0] + dist[1] + dist[2], pFT: dist.slice(0, 8).reduce((a, b) => a + b, 0),
      pQualify: qual / seasonsSim, dist, pCash: cash / totalNights, paidPlaces: payPlaces(pay).length,
      ev: evDraw.reduce((a, b) => a + b, 0) / evDraw.length, evLo: pct(0.1), evHi: pct(0.9),
      firstSeason: seasons[0][0], lastSeason: seasons[seasons.length - 1][0],
    };
  }

  // ------------------------------------------------------------ pub stats
  function venueStats(D, M, vi, opt) {
    const all = D.venueNights[vi].map(i => D.nights[i]);
    if (!all.length) return null;
    const win = opt.windowYears || 2;
    const recent = all.filter(nt => nt.t >= D.tMax - win);
    const lastT = all[all.length - 1].t;
    const out = { totalNights: all.length, firstT: all[0].t, lastT, recentNights: recent.length,
      active: lastT >= D.tMax - 0.5 };
    if (!recent.length) return out;
    let entries = 0, thSum = 0, pctSum = 0, trav = 0, newbies = 0;
    const ex = opt.exclude || null, pct0 = M.pctOf ? M.pctOf(0) : 0.5;
    const firstSeen = new Map();
    for (const nt of all) for (const p of nt.p) if (!firstSeen.has(p)) firstSeen.set(p, nt.i);
    const linked = new Set();
    for (const nt of recent) for (const p of nt.p) {
      entries++;
      const out1 = ex && ex[p];
      thSum += out1 ? 0 : M.theta[p];
      pctSum += out1 ? pct0 : M.pct ? M.pct[p] : 0.5;
      if (D.traveller[p]) {
        trav++;
        for (const v of D.pVenues[p].keys()) if (v !== vi && D.pVenues[p].get(v) >= 3) linked.add(v);
      }
      if (firstSeen.get(p) === nt.i) newbies++;
    }
    out.avgField = entries / recent.length;
    out.fieldTheta = thSum / entries;
    out.fieldPct = pctSum / entries;
    const last6 = recent.filter(nt => nt.t >= D.tMax - 0.5);
    out.avgField6m = last6.length ? last6.reduce((a, nt) => a + nt.n, 0) / last6.length : null;
    out.nights6m = last6.length;
    out.travelShare = trav / entries;
    out.linkedPubs = linked.size;
    out.newPerNight = newbies / recent.length;

    // Seasons in the window: regulars' share and retention.
    const seasons = new Map();
    for (const nt of recent) { if (!seasons.has(nt.season)) seasons.set(nt.season, []); seasons.get(nt.season).push(nt); }
    const sList = [...seasons.values()].filter(s => s.length >= 4);
    let regEntries = 0, sEntries = 0;
    const retention = [];
    let prev = null;
    for (const s of sList) {
      const c = new Map();
      for (const nt of s) for (const p of nt.p) c.set(p, (c.get(p) || 0) + 1);
      for (const [, k] of c) { sEntries += k; if (k >= s.length / 2) regEntries += k; }
      const core = new Set([...c].filter(([, k]) => k >= 2).map(([p]) => p));
      if (prev && prev.size) retention.push([...prev].filter(p => c.has(p)).length / prev.size);
      prev = core;
    }
    out.regularShare = sEntries ? regEntries / sEntries : null;
    out.churn = retention.length ? 1 - retention.reduce((a, b) => a + b, 0) / retention.length : null;

    // Polarity: how much more players' average results differ than luck alone
    // would make them (ratio of variances vs randomly shuffled results).
    out.polarity = polarity(recent, opt.minNightsPolarity || 6, vi);
    const wins = new Map();
    for (const nt of recent) if (nt.pts[0] === 100) wins.set(nt.p[0], (wins.get(nt.p[0]) || 0) + 1);
    const winList = [...wins.values()].sort((a, b) => b - a);
    out.topWinnerShare = winList.length ? winList[0] / recent.length : null;
    out.distinctWinners = winList.length;

    // Regulars: regMin+ nights here in the last regWeeks weeks, strongest
    // first, with what they won or lost here over those weeks.
    const regWeeks = opt.regWeeks || 26, regMin = opt.regMin || 10;
    const since = D.tMax - regWeeks / 52 + 1e-9;
    const win2 = all.filter(nt => nt.t >= since);
    const per = new Map();
    const pay = opt.pay || DEFAULT_PAY, cost = costOf(pay);
    let allProfit = 0;
    for (const nt of win2) {
      const pr = prizes(pay, nt.n);
      for (let k = 0; k < nt.n; k++) {
        const p = nt.p[k], pts = nt.pts[k];
        let r = per.get(p);
        if (!r) { r = { p, nights: 0, top3: 0, wins: 0, profit: 0 }; per.set(p, r); }
        const place = pts > 10 ? nt.pos[k] : 0;
        const prize = place && place <= pr.length ? pr[place - 1] : 0;
        r.nights++; r.top3 += pts >= 70; r.wins += pts === 100; r.profit += prize - cost;
        allProfit += prize - cost;
      }
    }
    out.regulars = [...per.values()].filter(r => r.nights >= regMin).sort((a, b) => M.theta[b.p] - M.theta[a.p]);
    out.regWeeks = regWeeks; out.regMin = regMin; out.regNights = win2.length;
    out.regProfit = out.regulars.reduce((a, r) => a + r.profit, 0);
    out.otherProfit = allProfit - out.regProfit;
    out.otherPlayers = per.size - out.regulars.length;
    return out;
  }

  function polarity(nights, minN, seed) {
    const cnt = new Map();
    for (const nt of nights) for (const p of nt.p) cnt.set(p, (cnt.get(p) || 0) + 1);
    const keep = new Set([...cnt].filter(([, k]) => k >= minN).map(([p]) => p));
    if (keep.size < 4) return null;
    const variance = (assign) => {
      const sum = new Map();
      for (const nt of nights) {
        const vals = assign(nt);
        for (let k = 0; k < nt.n; k++) if (keep.has(nt.p[k])) sum.set(nt.p[k], (sum.get(nt.p[k]) || 0) + vals[k]);
      }
      const means = [...keep].map(p => sum.get(p) / cnt.get(p));
      const m = means.reduce((a, b) => a + b, 0) / means.length;
      return means.reduce((a, b) => a + (b - m) * (b - m), 0) / means.length;
    };
    const observed = variance(nt => Array.from({ length: nt.n }, (_, k) => beatShare(nt, k)));
    const rand = rng32(99 + seed);
    let luck = 0;
    const R = 12;
    for (let r = 0; r < R; r++) luck += variance(nt => {
      const v = Array.from({ length: nt.n }, (_, k) => beatShare(nt, k));
      for (let i = v.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [v[i], v[j]] = [v[j], v[i]]; }
      return v;
    });
    luck /= R;
    return luck > 0 ? observed / luck : null;
  }

  function venueTrend(D, M, vi) {
    const by = new Map();
    for (const i of D.venueNights[vi]) {
      const nt = D.nights[i];
      if (!by.has(nt.y)) by.set(nt.y, { y: nt.y, nights: 0, entries: 0, th: 0, pct: 0, travel: 0 });
      const r = by.get(nt.y);
      r.nights++;
      for (const p of nt.p) { r.entries++; r.th += M.theta[p]; r.pct += M.pct ? M.pct[p] : 0.5; r.travel += D.traveller[p]; }
    }
    return [...by.values()].map(r => ({ y: r.y, nights: r.nights, avgField: r.entries / r.nights,
      fieldTheta: r.th / r.entries, fieldPct: r.pct / r.entries, travelShare: r.travel / r.entries }));
  }

  // --------------------------------------------------------- player stats
  function playerStats(D, p, payFor) {
    const games = [];
    let wins = 0, seconds = 0, thirds = 0, ft = 0, beat = 0, earn = 0, spend = 0, won = 0, recentNights = 0;
    const opp = new Set();
    let oppTravel = 0, oppN = 0;
    for (let e = D.start[p]; e < D.start[p + 1]; e++) {
      const nt = D.nights[D.eNight[e]], k = D.eK[e], pts = nt.pts[k];
      if (pts === 100) wins++; else if (pts === 80) seconds++; else if (pts === 70) thirds++;
      if (pts >= 20) ft++;
      const b = beatShare(nt, k);
      beat += b;
      const pay = payFor(nt.v), pr = prizes(pay, nt.n), cost = costOf(pay);
      const place = pts > 10 ? nt.pos[k] : null;
      const prize = place && place <= pr.length && Number.isInteger(place) ? pr[place - 1] : 0;
      earn += prize - cost; spend += cost; won += prize;
      if (nt.t >= D.tMax - 0.5) recentNights++;
      for (const q of nt.p) if (q !== p) { opp.add(q); oppN++; oppTravel += D.traveller[q]; }
      games.push({ night: nt.i, t: nt.t, v: nt.v, y: nt.y, s: nt.s, w: nt.w, n: nt.n, pts, pos: nt.pos[k], beat: b,
        prize, profit: prize - cost, cum: earn });
    }
    const n = games.length;
    return { nights: n, wins, seconds, thirds, top3: wins + seconds + thirds, ft, recentNights, beat: n ? beat / n : null, earnings: earn, spent: spend, won,
      opponents: opp.size, oppTravelShare: oppN ? oppTravel / oppN : null, venues: D.pVenues[p],
      effVenues: D.effVenues[p], traveller: !!D.traveller[p], games,
      firstT: n ? games[0].t : null, lastT: n ? games[n - 1].t : null };
  }

  /* Estimated earnings of every player (prizes won minus buy-ins and
     rebuys), plus wins / top-3 / top-8 counts, in one pass. */
  function earningsAll(D, payFor) {
    const profit = new Float64Array(D.P), wins = new Int32Array(D.P), top3 = new Int32Array(D.P), ft = new Int32Array(D.P);
    for (const nt of D.nights) {
      const pay = payFor(nt.v), pr = prizes(pay, nt.n), cost = costOf(pay);
      for (let k = 0; k < nt.n; k++) {
        const p = nt.p[k], pts = nt.pts[k];
        const prize = pts > 10 && nt.pos[k] <= pr.length ? pr[nt.pos[k] - 1] : 0;
        profit[p] += prize - cost;
        wins[p] += pts === 100; top3[p] += pts >= 70; ft[p] += pts >= 20;
      }
    }
    return { profit, wins, top3, ft };
  }

  /* For each opponent: nights together, times p finished above, below, level
     (level = both on 10 points: order unknown), and the estimated £ that
     moved between them. On a night, the winners' profit is paid for by the
     losers' buy-ins: each loser's loss is split across the winners in
     proportion to what each won, so money(q) = what p took off q minus what q
     took off p, summed over their nights together. */
  function headToHead(D, p, payFor) {
    const m = new Map();
    const profit = new Float64Array(D.maxN + 1);
    for (let e = D.start[p]; e < D.start[p + 1]; e++) {
      const nt = D.nights[D.eNight[e]], k = D.eK[e];
      let gains = 0;
      if (payFor) {
        const pay = payFor(nt.v), pr = prizes(pay, nt.n), cost = costOf(pay);
        for (let j = 0; j < nt.n; j++) {
          const pos = nt.pos[j];
          profit[j] = (nt.pts[j] > 10 && pos <= pr.length ? pr[pos - 1] : 0) - cost;
          if (profit[j] > 0) gains += profit[j];
        }
      }
      for (let j = 0; j < nt.n; j++) {
        if (j === k) continue;
        const q = nt.p[j];
        let r = m.get(q);
        if (!r) { r = { q, met: 0, beat: 0, lost: 0, level: 0, money: 0 }; m.set(q, r); }
        r.met++;
        if (nt.pts[k] > nt.pts[j]) r.beat++; else if (nt.pts[k] < nt.pts[j]) r.lost++; else r.level++;
        if (gains > 0) {
          if (profit[k] > 0 && profit[j] < 0) r.money += -profit[j] * profit[k] / gains;
          else if (profit[k] < 0 && profit[j] > 0) r.money -= -profit[k] * profit[j] / gains;
        }
      }
    }
    return [...m.values()];
  }

  // ------------------------------------------------------------- helpers
  function yearLabel(y) { return `${2006 + y}–${String(2007 + y).slice(2)}`; }
  function whenLabel(nt) { return `${yearLabel(nt.y)} S${nt.s} W${nt.w}`; }
  function miles(a, b, c, d) {
    const r = Math.PI / 180, x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2;
    return 3958.8 * 2 * Math.asin(Math.sqrt(x));
  }

  const TP = { TOP_POINTS, ELO_PER_THETA, MODELS, MODEL, DEFAULT_PARAMS, DEFAULT_PAY, prepare, model, rawModel,
    wengLin, runElo, runOpenSkill, calibrate, holdoutLL, holdoutStats, historyOf, elo, thetaFromElo, prizes, payPlaces, costOf,
    percentiles, earningsAll,
    simulateVenue, pickSeasons, venueStats, venueTrend, polarity, playerStats, headToHead, beatShare, nightsOf,
    yearLabel, whenLabel, miles, rng32, peek: key => _last.get(key) || null,
    clearCache: () => { _cache.clear(); _models.clear(); _last.clear(); } };
  if (typeof module !== 'undefined' && module.exports) module.exports = TP;
  else root.TP = TP;
})(typeof self !== 'undefined' ? self : this);
