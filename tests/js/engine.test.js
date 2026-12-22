// Run: node tests/js/engine.test.js   (checks docs/engine.js)
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const TP = require(path.join(__dirname, '../../docs/engine.js'));

let failures = 0;
function test(name, fn) {
  try { fn(); console.log('ok   ', name); } catch (e) { failures++; console.log('FAIL ', name, '\n', e.message); }
}
const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

test('Weng-Lin updates match the openskill Python package', () => {
  const cases = JSON.parse(fs.readFileSync(path.join(__dirname, 'openskill_cases.json')));
  const prm = { ...TP.DEFAULT_PARAMS.os };
  for (const c of cases) {
    const v = c.sigma.map(s => s * s);
    const [nm, nv] = TP.wengLin(c.algo, Float64Array.from(c.mu), Float64Array.from(v), Int16Array.from(c.pts), prm);
    c.new_mu.forEach((m, k) => close(nm[k], m, 2e-5, `${c.algo} mu[${k}]`));
    c.new_sigma.forEach((s, k) => close(Math.sqrt(nv[k]), s, 2e-5, `${c.algo} sigma[${k}]`));
  }
});

// Synthetic league: 3 venues, players with known skill, PL finishing orders.
function synthetic(seed = 5) {
  const rand = TP.rng32(seed), skill = [];
  for (let p = 0; p < 60; p++) skill.push(p < 20 ? 0.8 - p * 0.04 : p < 40 ? -0.2 : -0.6 + (p % 5) * 0.05);
  const nights = [];
  for (let y = 18; y <= 20; y++) for (let s = 1; s <= 4; s++) for (let w = 1; w <= 13; w++) for (let v = 0; v < 3; v++) {
    const pool = [...Array(20).keys()].map(i => v * 20 + i);
    if (v === 0) pool.push(40, 41);           // two travellers link venues 0 and 2
    if (v === 2) pool.push(0, 1);
    const here = pool.filter(() => rand() < 0.7);
    const sc = here.map(p => [p, skill[p] - Math.log(-Math.log(rand()))]).sort((a, b) => b[1] - a[1]);
    const pts = sc.map((_, i) => (i < 8 ? TP.TOP_POINTS[i] : 10) / 10);
    nights.push([v, y, s, w, sc.map(x => x[0]), pts]);
  }
  const venues = [0, 1, 2].map(i => ({ id: i, name: 'V' + i, lat: 51.5, lng: -0.1 }));
  return { games: { n_persons: 60, nights }, venues, skill };
}

test('prepare: positions, 10-pointers share the median place', () => {
  const games = { n_persons: 12, nights: [[0, 20, 1, 1, [...Array(12).keys()], [10, 8, 7, 6, 5, 4, 3, 2, 1, 1, 1, 1]]] };
  const D = TP.prepare(games, [{ id: 1 }], null);
  const nt = D.nights[0];
  assert.deepStrictEqual(Array.from(nt.pos.slice(0, 9)), [1, 2, 3, 4, 5, 6, 7, 8, 10.5]);
  assert.strictEqual(nt.ordered, 8);
  close(TP.beatShare(nt, 0), 1, 1e-12, 'winner beat everyone');
  close(TP.beatShare(nt, 11), (12 - 10.5) / 11, 1e-12, '10-pointer');
});

test('every model recovers the skill order and beats chance', () => {
  const { games, venues, skill } = synthetic();
  const D = TP.prepare(games, venues, null);
  // Fake batch block (used for borrowed sd and holdout cut-off).
  D.batch = { variants: { pl_hl2: { sd: new Array(60).fill(0.2) } } };
  const params = JSON.parse(JSON.stringify(TP.DEFAULT_PARAMS));
  for (const key of ['os_pl', 'os_bt', 'os_tm', 'elo', 'naive_beat', 'naive_points']) {
    const M = TP.model(D, key, params);
    // Within venue 0 (players 0-19, skill falling from 0.8 to 0.04).
    const r = corr(Array.from(M.theta.slice(0, 20)), skill.slice(0, 20));
    assert.ok(r > 0.6, `${key} correlation ${r.toFixed(2)}`);
    assert.ok(M.eval.ll > M.eval.nullLL, `${key} loglik ${M.eval.ll} vs null ${M.eval.nullLL}`);
    assert.ok(M.eval.fav > M.eval.chance, `${key} favourite`);
    console.log(`      ${key.padEnd(13)} r=${r.toFixed(3)} s=${M.s.toPrecision(3)} ll=${M.eval.ll.toFixed(4)} null=${M.eval.nullLL.toFixed(4)} fav=${M.eval.fav.toFixed(3)}`);
  }
});

test('simulation: stronger you does better, payouts add up', () => {
  const { games, venues } = synthetic();
  const D = TP.prepare(games, venues, null);
  D.batch = { variants: { pl_hl2: { sd: new Array(60).fill(0.2) } } };
  const M = TP.model(D, 'os_pl', JSON.parse(JSON.stringify(TP.DEFAULT_PARAMS)));
  const opt = { seasons: 4, minNights: 6, draws: 10, sims: 20, uncertainty: true };
  const pay = TP.DEFAULT_PAY;
  const weak = TP.simulateVenue(D, M, 1, { theta: -0.5, sd: 0 }, pay, opt);
  const strong = TP.simulateVenue(D, M, 1, { theta: 1.0, sd: 0 }, pay, opt);
  assert.ok(strong.pWin > weak.pWin && strong.ev > weak.ev && strong.pQualify >= weak.pQualify);
  close(weak.dist.reduce((a, b) => a + b, 0), 1, 1e-9, 'position distribution sums to 1');
  // An exactly average player in an equal field breaks even (pot fully paid out).
  const flat = { ...M, theta: new Float64Array(60), sd: new Float64Array(60) };
  const even = TP.simulateVenue(D, flat, 1, { theta: 0, sd: 0 }, pay, { ...opt, draws: 20, sims: 40 });
  close(even.ev, 0, 0.35, 'zero edge -> ~£0 a night');
  assert.ok(weak.evLo <= weak.ev && weak.ev <= weak.evHi);
});

test('prizes: percentages, fixed amounts, mixed, rebuys', () => {
  assert.deepStrictEqual(TP.prizes({ buyin: 10, payouts: ['50%', '30%', '20%'] }, 10), [50, 30, 20]);
  assert.deepStrictEqual(TP.prizes({ buyin: 10, mode: 'pct', payouts: [50, 30, 20] }, 10), [50, 30, 20]);   // old format
  assert.deepStrictEqual(TP.prizes({ buyin: 5, mode: 'fixed', payouts: [50, 20] }, 30), [50, 20]);           // old format
  // 3rd gets the buy-in back; 1st and 2nd split the rest 60/40.
  assert.deepStrictEqual(TP.prizes({ buyin: 10, payouts: ['60%', '40%', 'buy-in'] }, 11), [60, 40, 10]);
  assert.deepStrictEqual(TP.prizes({ buyin: 10, payouts: ['60%', '40%', '£10'] }, 11), [60, 40, 10]);
  // Rebuys: 10 players, £5 rebuy, 0.4 rebuys each: pot 10 * (10 + 2) = 120.
  assert.deepStrictEqual(TP.prizes({ buyin: 10, rebuy: 5, rebuys: 0.4, payouts: ['100%'] }, 10), [120]);
  assert.strictEqual(TP.costOf({ buyin: 10, rebuy: 5, rebuys: 0.4 }), 12);
});

test('pub stats, polarity and head-to-head', () => {
  const { games, venues } = synthetic();
  const D = TP.prepare(games, venues, null);
  D.batch = { variants: { pl_hl2: { sd: new Array(60).fill(0.2) } } };
  const M = TP.model(D, 'elo', JSON.parse(JSON.stringify(TP.DEFAULT_PARAMS)));
  const st = TP.venueStats(D, M, 0, { windowYears: 2, regMin: 3, regWeeks: 52 });

test('head-to-head money adds up to each player profit', () => {
  const { games, venues } = synthetic();
  const D = TP.prepare(games, venues, null);
  const payFor = () => ({ buyin: 10, payouts: ['50%', '30%', '20%'] });
  const p = D.nights[0].p[0];
  const h = TP.headToHead(D, p, payFor);
  // Whole pot paid out, so money taken off everyone else = p's total profit.
  const total = h.reduce((a, r) => a + r.money, 0);
  const ps = TP.playerStats(D, p, payFor);
  close(total, ps.earnings, 1e-6, 'sum of transfers = earnings');
  // Pairwise transfers are antisymmetric.
  const q = h[0].q, back = TP.headToHead(D, q, payFor).find(r => r.q === p);
  close(h[0].money, -back.money, 1e-9, 'p→q = −(q→p)');
});

  assert.ok(st.avgField > 10 && st.avgField < 20);
  assert.ok(st.fieldPct > 0 && st.fieldPct < 1, 'field percentile');
  assert.ok(st.regulars.length > 0 && st.regulars.every(r => r.nights >= 3), 'regulars follow the rule');
  // Prize money only moves between players: regulars + everyone else = pot paid out - money put in = 0.
  close(st.regProfit + st.otherProfit, 0, 1e-6, 'regulars and others net to zero when the whole pot is paid');
  assert.ok(st.travelShare > 0 && st.linkedPubs === 1);
  // Venue 0 has a wide skill spread, venue 1 none: venue 0 is more polarised.
  const st1 = TP.venueStats(D, M, 1, { windowYears: 2 });
  assert.ok(st.polarity > st1.polarity, `polarity ${st.polarity} vs ${st1.polarity}`);
  close(st1.polarity, 1, 0.35, 'equal players ~ luck only');
  const h = TP.headToHead(D, 0);
  const vs1 = h.find(r => r.q === 19);
  assert.strictEqual(vs1.met, vs1.beat + vs1.lost + vs1.level);
  assert.ok(vs1.beat > vs1.lost);
  const ps = TP.playerStats(D, 0, () => TP.DEFAULT_PAY);
  assert.strictEqual(ps.nights, TP.nightsOf(D, 0));
  assert.ok(ps.traveller && ps.effVenues > 1.5);
});

function corr(a, b) {
  const n = a.length, ma = a.reduce((x, y) => x + y) / n, mb = b.reduce((x, y) => x + y) / n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { sab += (a[i] - ma) * (b[i] - mb); saa += (a[i] - ma) ** 2; sbb += (b[i] - mb) ** 2; }
  return sab / Math.sqrt(saa * sbb);
}

if (failures) { console.log(`${failures} failed`); process.exit(1); }
console.log('all passed');
