// node tests/js/real_eval.js : evaluate every model on the exported data.
const fs = require('fs'), path = require('path');
const TP = require(path.join(__dirname, '../../docs/engine.js'));
const d = f => JSON.parse(fs.readFileSync(path.join(__dirname, '../../docs/data', f)));
let t0 = Date.now();
const D = TP.prepare(d('games.json'), d('venues.json'), d('batch.json'));
console.log(`prepare ${Date.now() - t0} ms; ${D.nights.length} nights, holdout ${D.hold.length}`);
const params = JSON.parse(JSON.stringify(TP.DEFAULT_PARAMS));
for (const m of TP.MODELS) {
  t0 = Date.now();
  const M = TP.model(D, m.key, params);
  const e = M.eval;
  console.log(`${m.short.padEnd(14)} ${String(Date.now() - t0).padStart(5)} ms  ll ${e.ll.toFixed(4)} (null ${e.nullLL.toFixed(4)})  fav win ${(100 * e.fav).toFixed(1)}% (chance ${(100 * e.chance).toFixed(1)}%)  top3 ${(100 * e.fav3).toFixed(1)}%  s=${M.s.toPrecision(3)}  sd~${median(M.sd).toFixed(3)} levels good=${M.levels.good.toFixed(3)}`);
}
function median(a) { const b = Array.from(a).sort((x, y) => x - y); return b[b.length >> 1]; }
const M = TP.model(D, 'pl_hl2', params);
t0 = Date.now();
let n = 0;
for (let v = 0; v < D.venues.length; v++) if (TP.simulateVenue(D, M, v, { theta: M.levels.good, sd: 0 }, TP.DEFAULT_PAY, { seasons: 4, minNights: 6, draws: 20, sims: 20, uncertainty: true })) n++;
console.log(`simulated ${n} venues in ${Date.now() - t0} ms`);
