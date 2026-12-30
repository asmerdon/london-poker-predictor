/* Toothpick pages: pub, pubs, player, player rankings, settings, how it works. */
(function () {
  'use strict';
  const A = window.App, TP = window.TP, S = A.S, esc = A.esc;
  const $ = (s, r = document) => r.querySelector(s);
  // Everyone after 8th scores the same 10 points, so the order beyond 8th is unknown: "9th+".
  const POS_LABELS = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th+'];

  const tile = (k, v, d, cls = '') => `<div class="tile"><div class="k">${k}</div><div class="v ${cls}">${v}</div>${d ? `<div class="d">${d}</div>` : ''}</div>`;
  const eloText = p => `Elo ${A.eloOf(A.M.theta[p])} ± ${Math.round(A.M.sd[p] * TP.ELO_PER_THETA)}`;
  /* Percentile, with the Elo rating on hover. */
  const pctlCell = p => `<span title="${eloText(p)}">${A.pctlOf(p)}</span>`;
  const place = (pos, n, pts) => pts > 10 ? A.ord(pos) : n <= 9 ? A.ord(n) : `9th–${n}th`;
  const gmaps = v => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(`${v.name} ${v.postcode || v.town || ''}`);
  const weeksText = w => w % 52 === 0 ? `${w / 52 === 1 ? '12 months' : w / 52 + ' years'}` : `${w} weeks`;

  function polarityText(x) {
    if (x == null) return '–';
    return `×${x.toFixed(1)}`;
  }
  A.earnings = () => { if (!A.earn) A.earn = TP.earningsAll(A.D, A.payFor); return A.earn; };

  // ------------------------------------------------------------- rankings
  let rankCache = null;
  A.rankings = () => {
    const key = [A.M.key, A.M.s, S.rank.minNights, S.rank.k, S.rank.activeOnly].join('|');
    if (rankCache && rankCache.key === key) return rankCache;
    const rows = [];
    for (let p = 0; p < A.D.P; p++) {
      const n = TP.nightsOf(A.D, p);
      if (n < S.rank.minNights) continue;
      const last = A.D.nights[A.D.eNight[A.D.start[p + 1] - 1]].t;
      if (S.rank.activeOnly && last < A.D.tMax - 1) continue;
      rows.push({ p, n, theta: A.M.theta[p], sd: A.M.sd[p], cons: A.M.theta[p] - S.rank.k * A.M.sd[p], last });
    }
    rows.sort((a, b) => b.cons - a.cons);
    const byP = new Map();
    rows.forEach((r, i) => {
      r.rank = i + 1;
      const f = i / rows.length;
      r.tier = f < 0.05 ? 0 : f < 0.2 ? 1 : f < 0.5 ? 2 : f < 0.8 ? 3 : 4;
      byP.set(r.p, r);
    });
    rankCache = { key, rows, byP };
    return rankCache;
  };
  const TIERS = ['Shark', 'Strong', 'Solid', 'Average', 'Weak'];
  const tierPill = t => t == null ? '' : `<span class="tier tier-${t}">${TIERS[t]}</span>`;
  const tierOf = p => A.rankings().byP.get(p)?.tier;

  // ------------------------------------------------------ a night's result
  /* The full result of one night: top 8 in order with points, percentile and
     prize; everyone else (10 points each, order unknown) in one line. */
  function resultHTML(nt, me) {
    const pay = A.payFor(nt.v), pr = TP.prizes(pay, nt.n);
    const top = [], rest = [];
    for (let k = 0; k < nt.n; k++) (nt.pts[k] > 10 ? top : rest).push(k);
    let pct = 0;
    for (const p of nt.p) pct += A.M.pct[p];
    const rows = top.map(k => {
      const p = nt.p[k], pos = nt.pos[k], cls = p === me ? 'me' : '';
      const prize = Number.isInteger(pos) && pos <= pr.length ? pr[pos - 1] : 0;
      return `<div class="${cls}">${A.ord(pos)}</div><div class="${cls}">${A.playerLink(p)} ${tierPill(tierOf(p))}</div>
        <div class="r">${nt.pts[k]}</div><div class="r">${pctlCell(p)}</div><div class="r">${prize ? '£' + Math.round(prize) : ''}</div>`;
    }).join('');
    const restHTML = rest.length ? `<div class="rest"><b>${place(nt.pos[rest[0]], nt.n, 10)}</b> <span class="muted">(10 points each, order unknown)</span>:
      ${rest.map(k => `<span class="${nt.p[k] === me ? 'me' : ''}">${A.playerLink(nt.p[k])} <span class="muted small">${A.pctlOf(nt.p[k])}</span></span>`).join(', ')}</div>` : '';
    return `<div class="result"><div class="rtop"><div class="h">Place</div><div class="h">Player</div><div class="h r">Pts</div><div class="h r">Pctl</div><div class="h r">Prize</div>${rows}</div>
      ${restHTML}<div class="meta">${A.pubLink(nt.v)} · ${TP.whenLabel(nt)} · ${nt.n} players · pot £${Math.round(nt.n * TP.costOf(pay))} · average player ${A.pctl(pct / nt.n)} percentile · prizes from the money settings for this pub</div></div>`;
  }
  /* Click a row with data-night to open / close its result underneath. */
  function expandable(host, cols, me) {
    host.addEventListener('click', e => {
      if (e.target.closest('a, button')) return;
      const tr = e.target.closest('tr[data-night]');
      if (!tr) return;
      if (tr.nextElementSibling && tr.nextElementSibling.classList.contains('sub')) { tr.nextElementSibling.remove(); tr.classList.remove('open'); return; }
      const sub = document.createElement('tr');
      sub.className = 'sub';
      sub.innerHTML = `<td colspan="${cols}">${resultHTML(A.D.nights[+tr.dataset.night], me)}</td>`;
      tr.after(sub);
      // Keep the result in view when the table scrolls sideways (phones).
      const sc = tr.closest('.scroll');
      if (sc) sub.querySelector('.result').style.width = sc.clientWidth + 'px';
      tr.classList.add('open');
    });
  }

  // ------------------------------------------- how a pub compares to others
  /* "high" / "avg" / "low" against the other active pubs (thirds). */
  function levelTag(get, x) {
    if (x == null) return '';
    const vals = [];
    A.D.venues.forEach((_, i) => { const s = A.stat(i); const v = s && s.active && s.recentNights >= 10 ? get(s) : null; if (v != null && isFinite(v)) vals.push(v); });
    if (vals.length < 6) return '';
    vals.sort((a, b) => a - b);
    const below = vals.filter(v => v < x).length / vals.length;
    const [lab, cls] = below >= 2 / 3 ? ['high', 'hi'] : below < 1 / 3 ? ['low', 'lo'] : ['average', ''];
    return `<span class="level ${cls}" title="Higher than ${Math.round(100 * below)}% of active pubs">${lab}</span>`;
  }

  // ------------------------------------------------------------------ pub
  A.pages.pub = (el, id) => {
    const vi = A.D.venueById.get(+id);
    if (vi == null) { el.innerHTML = '<p>Unknown pub. <a href="#/">Back to the map</a></p>'; return; }
    const v = A.D.venues[vi], r = A.sim(vi), st = A.stat(vi), fr = A.fieldRank(vi), info = A.pubInfo(vi), pay = A.payFor(vi);
    const you = A.you();
    const links = [`<a href="${esc(v.url)}" target="_blank" rel="noopener">Redtooth league ↗</a>`,
      `<a href="${gmaps(v)}" target="_blank" rel="noopener">Google Maps &amp; reviews ↗</a>`];
    if (info.website) links.push(`<a href="${esc(info.website)}" target="_blank" rel="noopener">Website ↗</a>`);
    const range = r ? `80% likely between ${A.money(r.evLo)} and ${A.money(r.evHi)}` : '';
    const pinned = A.isPinned('pub', v.id);
    el.innerHTML = `
      <div class="crumbs"><a href="#/pubs">← Pubs</a> · <a href="#/">Map</a></div>
      <div class="head"><div><h2>${esc(v.name)}</h2>
        <div class="muted">${esc([v.address, v.town, v.postcode].filter(Boolean).join(', '))}${v.night ? ' · ' + esc(v.night) + ' nights' : ''}${st && !st.active ? ' · <b>no games in the last 6 months</b>' : ''}</div>
        <div class="links">${links.join('')}</div></div>
        <button class="btn ${pinned ? 'on' : ''}" id="pin">${pinned ? '★ Pinned' : '☆ Pin to top bar'}</button></div>
      <div class="grid">
        <div class="card">
          <h3>If you played here every week</h3>
          ${r ? `<div class="hero"><span class="v ${A.signCls(r.ev)}">${A.money(r.ev)}</span><span class="muted">a night</span></div>
            <div class="muted small">${range} (rating uncertainty${S.uncertainty ? '' : ' off'})</div>
            <div class="tiles" style="margin-top:12px">
              ${tile(`Cash (top ${r.paidPlaces})`, A.pct(r.pCash), 'of nights')}${r.paidPlaces !== 3 ? tile('Top 3', A.pct(r.pTop3), 'of nights') : ''}${tile('1st place', A.pct(r.pWin, 1), 'of nights')}
              ${tile('Final table', A.pct(r.pFT), 'top 8')}${tile('Qualify', A.pct(r.pQualify), 'season top 3')}
              ${tile('Players a night', st && st.avgField6m != null ? st.avgField6m.toFixed(1) : '–', 'last 6 months')}</div>
            <p class="small muted">As ${esc(you.label)}, model ${esc(TP.MODEL[S.model].short)}. Replays the last ${r.seasons} season${r.seasons > 1 ? 's' : ''}
              (${r.nights} nights, ${A.when(r.firstSeason.t)} to ${A.when(r.lastSeason.t)}) with the people who actually turned up, adding you.
              Money: ${payText(pay)}.${A.excludeArr ? ' Players you’ve left out are replaced by a typical player.' : ''}${r.nights < 20 ? ' <b>Limited data.</b>' : ''}</p>
            <h3 style="margin-top:10px">Where you'd finish</h3><div id="posdist"></div>`
          : '<p class="muted">Not enough recent seasons here to simulate (needs a season with 6+ nights).</p>'}
        </div>
        <div class="card"><h3>The field</h3><div class="muted small">Tags compare this pub with the other active pubs.</div>${st ? fieldKV(vi, st, fr) : '<p class="muted">No data.</p>'}</div>
        <div class="card wide"><h3>Regulars</h3>
          <div class="muted small">${st ? `${st.regMin}+ nights here in the last ${weeksText(st.regWeeks)}` : ''} (<a href="#/model">change</a>). Strongest first.</div>
          <div id="regs"></div></div>
        <div class="card"><h3>Money &amp; structure here</h3><div class="muted small">Saved in this browser. Defaults come from <a href="#/model">settings</a>.</div>
          <div id="payform" style="margin-top:10px"></div></div>
        <div class="card"><h3>Is it getting easier?</h3>
          <div class="muted small">Each year replayed with today's ratings: what you'd have made, how strong the opposition was, and how many turned up.</div>
          <div class="grid3"><div><div class="small"><b>Your expected £ a night</b></div><div id="tr-ev"></div></div>
          <div><div class="small"><b>Average opponent (percentile)</b></div><div id="tr-field"></div></div>
          <div><div class="small"><b>Players a night</b></div><div id="tr-n"></div></div></div></div>
        <div class="card wide"><h3>Every night</h3><div class="muted small">Click a night for the full result.</div><div id="nights"></div></div>
      </div>`;

    $('#pin').addEventListener('click', () => { A.togglePin('pub', v.id); A.route(); });
    if (r) Charts.bars($('#posdist'), { data: r.dist.map((x, i) => ({ label: POS_LABELS[i], value: x, tip: `${POS_LABELS[i]}: <b>${A.pct(x, 1)}</b> of nights` })),
      yFmt: x => A.pct(x), height: 130 });

    // Trend by year.
    const trend = TP.venueTrend(A.D, A.M, vi);
    const evYears = trend.map(t => {
      const s = TP.simulateVenue(A.D, A.M, vi, you, pay, { ...A.simOpts(), year: t.y, minNights: 1, draws: 6, sims: 12 });
      return s ? { x: t.y, y: s.ev, lo: s.evLo, hi: s.evHi, tip: `${TP.yearLabel(t.y)}: <b>${A.money(s.ev)}</b> a night (${s.nights} nights)` } : null;
    }).filter(Boolean);
    const yearTicks = trend.map(t => t.y);
    const yfmt = y => TP.yearLabel(y).slice(2);
    Charts.line($('#tr-ev'), { line: evYears, xFmt: yfmt, yFmt: x => '£' + x.toFixed(x && Math.abs(x) < 10 ? 1 : 0), zero: true, height: 160, xTicks: yearTicks });
    const fp = trend.map(t => 100 * t.fieldPct), fMid = (Math.min(...fp) + Math.max(...fp)) / 2, fHalf = Math.max(6, (Math.max(...fp) - Math.min(...fp)) / 2 + 2);
    Charts.line($('#tr-field'), { line: trend.map(t => ({ x: t.y, y: 100 * t.fieldPct, tip: `${TP.yearLabel(t.y)}: average opponent <b>${A.pctl(t.fieldPct)}</b> percentile` })),
      xFmt: yfmt, yFmt: x => Math.round(x), height: 160, xTicks: yearTicks, yMin: Math.max(0, Math.floor(fMid - fHalf)), yMax: Math.min(100, Math.ceil(fMid + fHalf)) });
    Charts.line($('#tr-n'), { line: trend.map(t => ({ x: t.y, y: t.avgField, tip: `${TP.yearLabel(t.y)}: <b>${t.avgField.toFixed(1)}</b> players, ${t.nights} nights` })),
      xFmt: yfmt, yFmt: x => x.toFixed(0), height: 160, xTicks: yearTicks, zero: true });

    payForm($('#payform'), pay, info, saved => {
      A.setPubInfo(vi, saved);
      A.refresh({ model: false });
    }, () => { A.setPubInfo(vi, null); A.refresh({ model: false }); }, st && st.avgField6m ? Math.round(st.avgField6m) : 15);

    regulars($('#regs'), vi, st);
    const nightIdx = A.D.venueNights[vi].slice().reverse();
    nightsTable($('#nights'), nightIdx);
  };

  function regulars(host, vi, st) {
    if (!st || !st.regulars) { host.innerHTML = '<p class="muted">No data.</p>'; return; }
    const regs = st.regulars, w = weeksText(st.regWeeks);
    if (!regs.length) { host.innerHTML = `<p class="muted">Nobody played ${st.regMin}+ nights here in the last ${w}.</p>`; return; }
    const verdict = Math.abs(st.regProfit) < 1 ? 'Regulars are breaking even.'
      : st.regProfit > 0 ? 'Regulars are taking money off the occasional players: the regulars are the ones to beat.'
      : 'Regulars are losing money to the occasional players: the regulars are weak.';
    host.innerHTML = `<div class="netrow">
        ${tile(`Regulars' net, last ${w}`, A.money(st.regProfit, true), `${regs.length} regulars, ${st.regNights} nights`, A.signCls(st.regProfit))}</div>
      <div class="small muted" style="margin-bottom:8px">${verdict} Estimated from places 1–8 and this pub's money settings.</div>
      <div class="scroll"><table class="t" id="regtable"><tr><th class="sort">Player</th><th class="r sort">Percentile</th><th class="r sort">Nights</th><th class="r sort">Top 3</th><th class="r sort">1st</th><th class="r sort">£ here</th><th class="r sort">Pubs</th><th></th></tr>
      ${regs.map(x => {
        const out = A.isExcluded(x.p), manual = A.manualExcluded(x.p);
        return `<tr class="${out ? 'out' : ''}"><td>${A.playerLink(x.p)} ${tierPill(tierOf(x.p))}${out ? ' <span class="badge">left out</span>' : ''}</td><td class="r" data-v="${A.M.theta[x.p]}">${pctlCell(x.p)}</td>
        <td class="r">${x.nights}</td><td class="r">${x.top3} <span class="muted small">${A.pct(x.top3 / x.nights)}</span></td><td class="r">${x.wins}</td>
        <td class="r ${A.signCls(x.profit)}">${A.money(x.profit, true)}</td><td class="r">${A.D.pVenues[x.p].size}</td>
        <td class="r"><button class="xbtn" data-x="${x.p}" data-on="${manual ? 0 : 1}" title="${manual ? 'Put back into the pub calculations' : 'Leave out of the pub calculations (e.g. retired)'}">${manual ? 'put back' : 'leave out'}</button></td></tr>`;
      }).join('')}</table></div>`;
    sortable(host.querySelector('#regtable'));
    host.addEventListener('click', e => {
      const b = e.target.closest('button[data-x]');
      if (b) A.setExcluded(+b.dataset.x, b.dataset.on === '1');
    });
  }

  function payText(p) {
    const places = A.payoutText(p);
    return `£${p.buyin} buy-in${p.rebuy && p.rebuys ? `, £${p.rebuy} rebuys (${p.rebuys} a player on average)` : ''}, paying ${places}`
      + (p.qualValue ? `, qualifying worth £${p.qualValue}` : '');
  }

  function fieldKV(vi, st, fr) {
    const rows = [];
    const add = (k, v, tag, why) => rows.push(`<div class="kvr"><span>${k}${tag || ''}</span><b>${v}</b></div>${why ? `<div class="why">${why}</div>` : ''}`);
    if (st.fieldPct != null) add('Average opponent', `${A.pctl(st.fieldPct)} percentile${fr.rank ? ` · ${A.ord(fr.rank)} toughest of ${fr.of}` : ''}`, levelTag(s => s.fieldPct, st.fieldPct),
      `The typical person at the table is better than ${Math.round(100 * st.fieldPct)}% of active players (last ${S.windowYears} years).`);
    if (st.avgField != null) add('Players a night', `${st.avgField6m != null ? st.avgField6m.toFixed(1) + ' last 6 months · ' : ''}${st.avgField.toFixed(1)} over ${S.windowYears} years`,
      levelTag(s => s.avgField6m ?? s.avgField, st.avgField6m ?? st.avgField));
    if (st.travelShare != null) add('Connectedness', `${A.pct(st.travelShare)} · linked to ${st.linkedPubs} pubs`, levelTag(s => s.travelShare, st.travelShare),
      'Share of seats taken by players who also play elsewhere (3+ nights at 2+ pubs). Low = an island of locals: ratings here are less certain.');
    if (st.churn != null) add('Churn', A.pct(st.churn), levelTag(s => s.churn, st.churn), 'Share of one season’s regulars (2+ nights) who don’t come back next season.');
    if (st.regularShare != null) add('Regulars’ share', A.pct(st.regularShare), levelTag(s => s.regularShare, st.regularShare), 'Seats taken by people who played at least half the nights of that season.');
    if (st.newPerNight != null) add('New faces a night', st.newPerNight.toFixed(1), levelTag(s => s.newPerNight, st.newPerNight), 'Players there for the first time.');
    add('Polarity', polarityText(st.polarity), levelTag(s => s.polarity, st.polarity), 'How much more players’ average finishes differ than luck alone would make them. ×1 = pure luck; high = the same people win and lose.');
    if (st.topWinnerShare != null) add('Most 1sts by one player', `${A.pct(st.topWinnerShare)} of nights`, levelTag(s => s.topWinnerShare, st.topWinnerShare), `${st.distinctWinners} different players came 1st in ${st.recentNights} nights.`);
    add('Nights recorded', `${st.totalNights} since ${A.when(st.firstT)}`);
    add('Last game', A.ago(st.lastT));
    return rows.join('');
  }

  /* Buy-in, rebuys, paid places and qualifying value. `n` = field size for the preview. */
  function payForm(host, pay, info, onSave, onReset, n = 15) {
    host.innerHTML = `<div class="formgrid">
      <label class="field"><span>Buy-in £</span><input type="number" name="buyin" min="0" step="1" value="${pay.buyin}"></label>
      <label class="field"><span>Rebuy £</span><input type="number" name="rebuy" min="0" step="1" value="${pay.rebuy || 0}"></label>
      <label class="field"><span>Rebuys per player</span><input type="number" name="rebuys" min="0" step="0.1" value="${pay.rebuys || 0}"></label></div>
      <label class="field" style="margin-top:10px"><span>Paid places, 1st first</span><input type="text" name="payouts" value="${esc(A.payoutText(pay))}"></label>
      <div class="hint">% = share of the pot. £ = a fixed prize, taken out first; the % places share what’s left. Examples: <code>50%, 30%, 20%</code> ·
        <code>60%, 40%, £10</code> (3rd gets £10 back, 1st and 2nd split the rest 60/40; “buy-in” also works).</div>
      <div class="hint" data-preview></div>
      <div class="hint">Rebuys per player: how many rebuys the average player makes a night (e.g. 0.3). They go into the pot, and you’re assumed to rebuy as often as everyone else.</div>
      <label class="field" style="margin-top:10px"><span>Qualifying worth £ (optional)</span><input type="number" name="qualValue" min="0" step="10" value="${pay.qualValue || 0}"></label>
      <div class="hint">Finishing a season in the top 3 qualifies you for Redtooth’s regional final. If that’s worth money to you, put what it’s worth here and it’s spread over the season’s nights in the expected £. Leave 0 to ignore.</div>
      ${info !== null ? `<div class="formgrid" style="grid-template-columns:1fr;margin-top:10px">
      <label class="field"><span>Blinds / structure</span><textarea name="blinds">${esc(info.blinds || '')}</textarea></label>
      <label class="field"><span>Cash games</span><textarea name="cash">${esc(info.cash || '')}</textarea></label>
      <label class="field"><span>Notes</span><textarea name="notes">${esc(info.notes || '')}</textarea></label>
      <label class="field"><span>Pub website</span><input type="text" name="website" value="${esc(info.website || '')}" placeholder="https://"></label></div>` : ''}
      <div class="row" style="margin-top:10px"><button class="btn primary" data-act="save">Save</button>${onReset ? '<button class="btn" data-act="reset">Use defaults</button>' : ''}<span class="small muted" data-msg></span></div>`;
    const f = nm => host.querySelector(`[name=${nm}]`);
    const read = () => ({ buyin: +f('buyin').value || 0, rebuy: +f('rebuy').value || 0, rebuys: +f('rebuys').value || 0,
      payouts: f('payouts').value.split(/[,/;]+/).map(x => x.trim()).filter(Boolean), qualValue: +f('qualValue').value || 0 });
    const preview = () => {
      const p = read(), places = TP.payPlaces(p), pr = TP.prizes(p, n);
      const pctSum = places.reduce((a, x) => a + (x.pct || 0), 0);
      host.querySelector('[data-preview]').innerHTML = places.length
        ? `With ${n} players (pot £${Math.round(n * TP.costOf(p))}): ${pr.map((x, i) => `${A.ord(i + 1)} <b>£${x.toFixed(x % 1 ? 2 : 0)}</b>`).join(', ')}.`
          + (pctSum && Math.abs(pctSum - 100) > 0.5 ? ' <span class="err">The percentages add up to ' + pctSum + '%, not 100%.</span>' : '')
        : '<span class="err">Enter at least one paid place.</span>';
    };
    host.addEventListener('input', preview);
    preview();
    host.addEventListener('click', e => {
      const act = e.target.dataset.act;
      if (act === 'reset') onReset();
      if (act !== 'save') return;
      const newPay = read();
      if (!TP.payPlaces(newPay).length) newPay.payouts = ['100%'];
      newPay.payouts = TP.payPlaces(newPay).map(x => x.gbp != null ? '£' + x.gbp : x.pct + '%');
      const out = info !== null ? { pay: newPay, ...Object.fromEntries(['blinds', 'cash', 'notes', 'website'].map(nm => [nm, f(nm).value.trim()]).filter(([, x]) => x)) } : newPay;
      onSave(out);
    });
  }

  function nightsTable(host, nightIdx) {
    let page = 0;
    const per = 40;
    const draw = () => {
      const slice = nightIdx.slice(page * per, (page + 1) * per);
      host.innerHTML = `<div class="scroll"><table class="t"><tr><th>When</th><th class="r">Players</th><th>1st</th><th class="hide-sm">2nd</th><th class="hide-sm">3rd</th><th class="r">Avg pctl</th></tr>
        ${slice.map((i, j) => {
          const nt = A.D.nights[i], prev = j ? A.D.nights[slice[j - 1]] : null;
          let pc = 0;
          for (const p of nt.p) pc += A.M.pct[p];
          const who = k => nt.n > k && nt.pts[k] > 10 ? A.playerLink(nt.p[k]) : '–';
          return `<tr class="click ${prev && prev.season !== nt.season ? 'newseason' : ''}" data-night="${i}"><td class="nw">▸ ${TP.whenLabel(nt)}</td><td class="r">${nt.n}</td><td>${who(0)}</td><td class="hide-sm">${who(1)}</td><td class="hide-sm">${who(2)}</td><td class="r">${A.pctl(pc / nt.n)}</td></tr>`;
        }).join('')}</table></div>
        <div class="pager">${pager(page, nightIdx.length, per)}</div>`;
    };
    host.addEventListener('click', e => {
      const pg = e.target.dataset.page;
      if (pg != null) { page = +pg; draw(); }
    });
    expandable(host, 6, null);
    draw();
  }

  function pager(page, total, per) {
    const pages = Math.ceil(total / per);
    if (pages <= 1) return `<span class="small muted">${total} rows</span>`;
    return `<button class="btn" data-page="${Math.max(0, page - 1)}" ${page === 0 ? 'disabled' : ''}>‹ Newer</button>
      <span class="small muted">${page * per + 1}–${Math.min(total, (page + 1) * per)} of ${total}</span>
      <button class="btn" data-page="${Math.min(pages - 1, page + 1)}" ${page >= pages - 1 ? 'disabled' : ''}>Older ›</button>`;
  }

  /* Click a header (th.sort) to sort the rows; click again to reverse. Cells
     sort by data-v if set, else the number they start with, else their text.
     A first column headed # is renumbered to the position in the new order. */
  function sortable(table) {
    const ths = [...table.rows[0].cells];
    let cur = -1, dir = 1;
    const val = td => {
      if (td.dataset.v != null) return +td.dataset.v;
      const t = td.textContent.trim(), n = parseFloat(t.replace(/−/g, '-').replace(/[£,+]/g, ''));
      return isNaN(n) ? t.toLowerCase() : n;
    };
    ths.forEach((th, i) => {
      if (!th.classList.contains('sort')) return;
      th.dataset.l = th.textContent;
      th.addEventListener('click', () => {
        dir = cur === i ? -dir : (th.classList.contains('r') ? -1 : 1);
        cur = i;
        const rows = [...table.rows].slice(1);
        rows.sort((a, b) => { const x = val(a.cells[i]), y = val(b.cells[i]); return (x < y ? -1 : x > y ? 1 : 0) * dir; });
        rows.forEach((r, k) => { r.parentNode.appendChild(r); if (ths[0].textContent === '#') r.cells[0].textContent = k + 1; });
        ths.forEach((h, j) => { if (h.dataset.l != null) h.textContent = h.dataset.l + (j === i ? (dir > 0 ? ' ▲' : ' ▼') : ''); });
      });
    });
  }

  // ----------------------------------------------------------------- pubs
  let pubSort = null;   // {key, dir}; null = sort by the chosen score
  const PUB_COLS = [
    { key: 'name', label: 'Pub', val: x => x.v.name.toLowerCase(), dir: 1 },
    { key: 'dist', label: 'Miles', val: x => x.dist, dir: 1, r: true, cond: () => !!S.loc },
    { key: 'ev', label: '£ a night', val: x => x.r && x.r.ev, dir: -1, r: true },
    { key: 'pCash', label: 'Cash', val: x => x.r && x.r.pCash, dir: -1, r: true },
    { key: 'pTop3', label: 'Top 3', val: x => x.r && x.r.pTop3, dir: -1, r: true, cond: () => anyNot3 },
    { key: 'pWin', label: '1st', val: x => x.r && x.r.pWin, dir: -1, r: true },
    { key: 'pFT', label: 'Top 8', val: x => x.r && x.r.pFT, dir: -1, r: true },
    { key: 'pQualify', label: 'Qualify', val: x => x.r && x.r.pQualify, dir: -1, r: true },
    { key: 'avgField', label: 'Players', val: x => x.st.avgField6m ?? x.st.avgField, dir: -1, r: true },
    { key: 'field', label: 'Avg opp.', val: x => x.st.fieldPct, dir: 1, r: true },
    { key: 'regNet', label: 'Regulars £', val: x => x.st.regulars && x.st.regulars.length ? x.st.regProfit : null, dir: 1, r: true },
    { key: 'travel', label: 'Connected', val: x => x.st.travelShare, dir: -1, r: true },
    { key: 'churn', label: 'Churn', val: x => x.st.churn, dir: -1, r: true },
    { key: 'polarity', label: 'Polarity', val: x => x.st.polarity, dir: -1, r: true },
    { key: 'last', label: 'Last game', val: x => x.st.lastT, dir: -1 },
  ];

  let anyNot3 = false;   // show a separate Top 3 column only if some pub doesn't pay exactly 3 places
  A.pages.pubs = el => {
    const pending = A.simsPending();
    anyNot3 = A.D.venues.some((_, vi) => TP.payPlaces(A.payFor(vi)).length !== 3);
    let rows = A.visibleVenues();
    const allVals = A.D.venues.map((_, vi) => A.metric(vi, S.colourBy));
    const col = A.colourScale(allVals, A.COLOUR_BY[S.colourBy].better);
    const cols = PUB_COLS.filter(c => !c.cond || c.cond());
    if (pubSort) {
      const c = PUB_COLS.find(x => x.key === pubSort.key);
      rows = rows.slice().sort((a, b) => {
        const x = c.val(a), y = c.val(b);
        if (x == null || y == null) return (x == null) - (y == null);
        return (x < y ? -1 : x > y ? 1 : 0) * pubSort.dir;
      });
    }
    const cell = (k, x) => {
      const r = x.r, st = x.st;
      switch (k) {
        case 'name': return `<td><span class="dot" style="display:inline-block;vertical-align:-2px;margin-right:6px;background:${col(allVals[x.vi])}"></span>${A.pubLink(x.vi)}`
          + `${A.isPinned('pub', x.v.id) ? ' ★' : ''}${!st.active ? '<span class="badge">inactive</span>' : ''}${r && r.nights < 20 ? '<span class="badge warn">limited data</span>' : ''}`
          + `<div class="small muted">${esc([x.v.town, x.v.night].filter(Boolean).join(' · '))}</div></td>`;
        case 'dist': return `<td class="r">${x.dist != null ? x.dist.toFixed(1) : '–'}</td>`;
        case 'ev': return `<td class="r"><b class="${r ? A.signCls(r.ev) : ''}">${r ? A.money(r.ev) : '–'}</b>${r ? `<div class="small muted nw">${A.money(r.evLo)} to ${A.money(r.evHi)}</div>` : ''}</td>`;
        case 'pWin': return `<td class="r">${r ? A.pct(r.pWin, 1) : '–'}</td>`;
        case 'pCash': return `<td class="r"><b>${r ? A.pct(r.pCash) : '–'}</b></td>`;
        case 'pTop3': case 'pFT': case 'pQualify': return `<td class="r">${r ? A.pct(r[k]) : '–'}</td>`;
        case 'avgField': { const n = st.avgField6m ?? st.avgField; return `<td class="r">${n != null ? n.toFixed(1) : '–'}</td>`; }
        case 'field': return `<td class="r">${st.fieldPct != null ? A.pctl(st.fieldPct) : '–'}</td>`;
        case 'regNet': return `<td class="r ${st.regulars && st.regulars.length ? A.signCls(st.regProfit) : ''}">${st.regulars && st.regulars.length ? A.money(st.regProfit, true) : '–'}</td>`;
        case 'travel': return `<td class="r">${A.pct(st.travelShare)}</td>`;
        case 'churn': return `<td class="r">${A.pct(st.churn)}</td>`;
        case 'polarity': return `<td class="r">${st.polarity != null ? '×' + st.polarity.toFixed(1) : '–'}</td>`;
        case 'last': return `<td class="small nw">${A.ago(st.lastT)}</td>`;
      }
      return '<td></td>';
    };
    const arrow = k => pubSort ? (pubSort.key === k ? (pubSort.dir > 0 ? ' ▲' : ' ▼') : '') : (k === S.colourBy ? (A.COLOUR_BY[k].better < 0 ? ' ▲' : ' ▼') : '');
    el.innerHTML = `
      <div class="head"><div><h2>Pubs</h2>
        <div class="muted">Best for you first: ${esc(A.COLOUR_BY[S.colourBy].label.toLowerCase())}, as ${esc(A.you().label)} (<a href="#/">change on the map</a>).</div>
        <div class="small muted" id="pubsprog">${pending ? 'Simulating…' : ''}</div></div></div>
      <div class="card" style="margin-bottom:14px"><div class="row" style="gap:16px">
        <label class="field"><span>Score by</span><select id="ps-score">${Object.entries(A.COLOUR_BY).map(([k, c]) => `<option value="${k}" ${S.colourBy === k ? 'selected' : ''}>${c.label}</option>`).join('')}</select></label>
        <label style="align-self:flex-end"><input type="checkbox" id="ps-active" ${S.activeOnly ? 'checked' : ''}> active only</label>
        <label style="align-self:flex-end"><input type="checkbox" id="ps-limited" ${S.hideLimited ? 'checked' : ''}> hide limited data</label>
        ${pubSort ? '<button class="btn" id="ps-reset" style="align-self:flex-end">Sort by score</button>' : ''}</div>
        ${S.loc ? `<div class="hint">Near ${esc(S.loc.label)}${S.radius ? `, within ${S.radius} miles` : ''}. Set on the map.</div>` : ''}</div>
      <div class="card"><div class="scroll"><table class="t" id="pubtable"><tr><th class="r">#</th>
        ${cols.map(c => `<th class="sort ${c.r ? 'r' : ''}" data-k="${c.key}">${c.label}${arrow(c.key)}</th>`).join('')}</tr>
        ${rows.map((x, i) => `<tr><td class="r muted">${i + 1}</td>${cols.map(c => cell(c.key, x)).join('')}</tr>`).join('')}</table></div>
        <div class="small muted" style="margin-top:8px">${rows.length} pubs. Click a column to sort. Cash / 1st / Top 8: your chance each night (with 3 paid places, cash = top 3). Players: a night, last 6 months.
          Avg opp.: the typical opponent's percentile (higher = tougher). Regulars £: what the regulars won or lost there in the last ${weeksText(S.regulars.weeks)} (negative = weak regulars).
          Connected: seats taken by players who also play elsewhere. Polarity ×1 = results are pure luck.</div></div>`;
    $('#pubtable').addEventListener('click', e => {
      const k = e.target.closest('th')?.dataset.k;
      if (!k) return;
      const c = PUB_COLS.find(x => x.key === k);
      // Default order is by the score; clicking that score's column again reverses it.
      const now = pubSort || (PUB_COLS.some(x => x.key === S.colourBy) ? { key: S.colourBy, dir: -A.COLOUR_BY[S.colourBy].better } : null);
      pubSort = now && now.key === k ? { key: k, dir: -now.dir } : { key: k, dir: c.dir };
      A.pages.pubs(el);
    });
    $('#ps-score').addEventListener('change', e => { S.colourBy = e.target.value; pubSort = null; A.save(); A.pages.pubs(el); });
    $('#ps-active').addEventListener('change', e => { S.activeOnly = e.target.checked; A.save(); A.pages.pubs(el); });
    $('#ps-limited').addEventListener('change', e => { S.hideLimited = e.target.checked; A.save(); A.pages.pubs(el); });
    const rs = $('#ps-reset');
    if (rs) rs.addEventListener('click', () => { pubSort = null; A.pages.pubs(el); });
  };

  // --------------------------------------------------------------- player
  A.pages.player = (el, idx) => {
    const p = +idx;
    if (!(p >= 0 && p < A.D.P)) { el.innerHTML = '<p>Unknown player. <a href="#/players">All players</a></p>'; return; }
    const ps = TP.playerStats(A.D, p, A.payFor);
    const R = A.rankings(), rk = R.byP.get(p);
    const pubs = [...ps.venues].sort((a, b) => b[1] - a[1]);
    const key = A.keyOf(p), pinned = A.isPinned('player', key), manual = A.manualExcluded(p), out = A.isExcluded(p);
    el.innerHTML = `
      <div class="crumbs"><a href="#/players">← Players</a></div>
      <div class="head"><div><h2>${esc(A.name(p))} ${tierPill(rk?.tier)}</h2>
        <div class="muted"><b>${A.pctlOf(p)} percentile</b> (better than ${Math.floor(100 * A.M.pct[p])}% of active players) · ${rk ? `ranked <b>${rk.rank.toLocaleString()}</b> of ${R.rows.length.toLocaleString()}` : `unranked (under ${S.rank.minNights} nights or filtered)`}
          · ${eloText(p)} · last played ${A.ago(ps.lastT)}</div>
        ${(A.D.finals.get(p) || []).map(f => `<div style="margin-top:6px"><span class="badge rf">🏆 Won the ${esc(A.finalText(f))}</span></div>`).join('')}
        <div class="links"><a href="#" id="playas">Simulate the pubs as this player →</a></div>
        ${out ? `<div class="small" style="margin-top:6px"><span class="badge">left out of pub calculations</span> ${manual ? '' : `(hasn’t played for ${S.retiredMonths}+ months; see <a href="#/model">settings</a>)`}</div>` : ''}</div>
        <div class="row"><button class="btn ${pinned ? 'on' : ''}" id="pin">${pinned ? '★ Pinned' : '☆ Pin to top bar'}</button>
          <button class="btn ${manual ? 'on' : ''}" id="excl" title="Leave this player out of the pub numbers, e.g. because they've retired. Their seats are filled by a typical player.">${manual ? 'Left out · put back' : 'Leave out of pub numbers'}</button></div></div>
      <div class="card" style="margin-bottom:14px"><div class="tiles">
        ${tile('Percentile', A.pctlOf(p), rk ? `rank ${rk.rank.toLocaleString()} of ${R.rows.length.toLocaleString()}` : 'unranked')}
        ${tile('Nights', ps.nights, `since ${A.when(ps.firstT)}`)}
        ${tile('Top 3', ps.top3, A.pct(ps.top3 / ps.nights) + ' of nights')}
        ${tile('1st places', ps.wins, A.pct(ps.wins / ps.nights, 1) + ' of nights')}
        ${tile('Final tables', ps.ft, A.pct(ps.ft / ps.nights) + ' (top 8)')}
        ${tile('Est. earnings', A.money(ps.earnings, true), `${A.money(ps.earnings / ps.nights)} a night`, A.signCls(ps.earnings))}
        ${tile('Field beaten', A.pct(ps.beat), 'average share of players finished above')}
        ${tile('Pubs', ps.venues.size, `spread over ${ps.effVenues.toFixed(1)} effective`)}
        ${tile('Connectedness', A.pct(ps.oppTravelShare), 'of opponents also play elsewhere')}
      </div><div class="small muted" style="margin-top:8px">Earnings: £${Math.round(ps.won)} won − £${Math.round(ps.spent)} in buy-ins, using each pub’s money settings (default ${esc(payText(S.pay))}); only places 1–8 are known.</div></div>
      <div class="grid">
        <div class="card wide"><h3>Rating over time</h3><div class="muted small" id="histnote"></div><div id="c-rating"></div></div>
        <div class="card"><h3>Estimated earnings</h3><div id="c-earn"></div></div>
        <div class="card"><h3>Share of the field beaten</h3><div class="muted small">Each night (dots) and the average of the last 20 (line). 10-pointers count as finishing mid-way between 9th and last.</div><div id="c-beat"></div></div>
        <div class="card"><h3>Pubs</h3><div class="scroll"><table class="t" id="ppubs"><tr><th class="sort">Pub</th><th class="r sort">Nights</th><th class="r sort">Top 3</th><th class="r sort">1st</th><th class="r sort">Top 8</th><th class="r sort">Est. £</th></tr>
          ${pubs.map(([v, n]) => {
            const g = ps.games.filter(x => x.v === v);
            const t3 = g.filter(x => x.pts >= 70).length, prof = g.reduce((a, x) => a + x.profit, 0);
            return `<tr><td>${A.pubLink(v)}</td><td class="r">${n}</td><td class="r">${t3} <span class="muted small">${A.pct(t3 / n)}</span></td><td class="r">${g.filter(x => x.pts === 100).length}</td>
              <td class="r">${g.filter(x => x.pts >= 20).length}</td><td class="r ${A.signCls(prof)}">${A.money(prof, true)}</td></tr>`;
          }).join('')}</table></div></div>
        <div class="card"><h3>Rating by model</h3><div id="bymodel"><button class="btn" id="allmodels">Compare across all models</button></div></div>
        <div class="card wide"><details class="fold" id="h2hbox"><summary><h3>Head to head</h3><span class="muted small" id="h2hsum"></span></summary>
          <div class="row" style="margin-top:10px"><label>Played at least</label><input type="number" id="h2hmin" value="3" min="1" style="width:70px"><label>times</label>
          <input type="text" id="h2hq" placeholder="Filter by name" style="flex:1;min-width:120px"></div><div id="h2h" style="margin-top:8px"></div>
          <div class="hint">Net: times finished above minus times below. Avg net: that per game played (+1 = always above, −1 = always below). Est. £: money this player took off them (positive) or lost to them (negative): on each night they both played, the losers’ buy-ins pay the winners’ profits, split in proportion to what each winner won. Uses each pub’s money settings and places 1–8.</div></details></div>
        <div class="card wide"><h3>Every game</h3><div class="muted small">Click a game for the full result.</div><div id="games"></div></div>
      </div>`;

    sortable($('#ppubs'));
    $('#playas').addEventListener('click', e => { e.preventDefault(); S.you = { ...S.you, mode: 'player', key }; A.refresh({ model: false }); location.hash = '#/'; });
    $('#pin').addEventListener('click', () => { A.togglePin('player', key); A.route(); });
    $('#excl').addEventListener('click', () => A.setExcluded(p, !manual));

    const h = TP.historyOf(A.D, A.M, S.params, p);
    $('#histnote').textContent = (h.label !== TP.MODEL[S.model].short ? `From ${h.label} (the ${TP.MODEL[S.model].short} model has no game-by-game history). ` : '')
      + 'Elo scale: 1500 = a typical opponent. Shaded: ± 1 standard deviation.' + (A.D.finals.has(p) ? ' 🏆 Flag: regional final win (end of that season).' : '');
    Charts.line($('#c-rating'), {
      line: h.points.map(x => ({ x: x.t, y: TP.elo(x.theta), lo: x.sd != null ? TP.elo(x.theta - x.sd) : undefined, hi: x.sd != null ? TP.elo(x.theta + x.sd) : undefined,
        tip: `${A.when(x.t)}: <b>${Math.round(TP.elo(x.theta))}</b>${x.sd != null ? ' ± ' + Math.round(x.sd * TP.ELO_PER_THETA) : ''} (${A.pctl(A.M.pctOf(x.theta))} percentile today)` })),
      marks: (A.D.finals.get(p) || []).map(f => ({ x: f.t, tip: `🏆 Won the <b>${esc(A.finalText(f))}</b>` })),
      xFmt: t => TP.yearLabel(Math.floor(t)).slice(0, 4), yFmt: x => Math.round(x), height: 200 });
    Charts.line($('#c-earn'), { line: ps.games.map(g => ({ x: g.t, y: g.cum, tip: `${A.when(g.t)}: <b>${A.money(g.cum, true)}</b> total` })),
      xFmt: t => String(2006 + Math.floor(t)), yFmt: x => '£' + Math.round(x), zero: true, height: 170 });
    const roll = [];
    let sum = 0;
    ps.games.forEach((g, i) => { sum += g.beat; if (i >= 20) sum -= ps.games[i - 20].beat; roll.push({ x: g.t, y: sum / Math.min(i + 1, 20), tip: `${A.when(g.t)}: last-20 average <b>${A.pct(sum / Math.min(i + 1, 20))}</b>` }); });
    Charts.line($('#c-beat'), { line: roll, dots: ps.games.map(g => ({ x: g.t, y: g.beat })), xFmt: t => String(2006 + Math.floor(t)), yFmt: x => A.pct(x), yMin: 0, yMax: 1, height: 170 });

    $('#allmodels').addEventListener('click', () => {
      $('#bymodel').innerHTML = '<span class="muted">Computing…</span>';
      setTimeout(() => {
        const rows = TP.MODELS.map(m => {
          const M = TP.model(A.D, m.key, S.params);
          return `<tr><td>${esc(m.short)}</td><td class="r">${A.pctl(M.pct[p])}</td><td class="r">${A.eloOf(M.theta[p])}</td><td class="r">± ${Math.round(M.sd[p] * TP.ELO_PER_THETA)}</td></tr>`;
        });
        $('#bymodel').innerHTML = `<table class="t"><tr><th>Model</th><th class="r">Percentile</th><th class="r">Elo</th><th class="r">Uncertainty</th></tr>${rows.join('')}</table>`;
      }, 10);
    });

    const h2h = TP.headToHead(A.D, p, A.payFor);
    const H2H_SORT = { pct: r => A.M.theta[r.q], met: r => r.met, beat: r => r.beat, lost: r => r.lost, level: r => r.level,
      net: r => r.beat - r.lost, avg: r => (r.beat - r.lost) / r.met, money: r => r.money };
    let sortKey = 'met', sortDir = -1, showAll = false;
    {
      const reg = h2h.filter(r => r.met >= 3);
      const best = reg.reduce((a, r) => !a || r.money > a.money ? r : a, null), worst = reg.reduce((a, r) => !a || r.money < a.money ? r : a, null);
      $('#h2hsum').innerHTML = ` · ${reg.length} opponents played 3+ times${best && best.money > 0 ? ` · took most off ${esc(A.name(best.q))} (${A.money(best.money, true)})` : ''}${worst && worst.money < 0 ? ` · lost most to ${esc(A.name(worst.q))} (${A.money(worst.money, true)})` : ''}`;
    }
    const drawH2H = () => {
      const min = +$('#h2hmin').value || 1, q = $('#h2hq').value.trim().toLowerCase();
      const rows = h2h.filter(r => r.met >= min && (!q || A.name(r.q).toLowerCase().includes(q)));
      const f = H2H_SORT[sortKey];
      rows.sort((a, b) => (f(a) - f(b)) * sortDir);
      const n = showAll ? rows.length : Math.min(rows.length, 50);
      const th = (k, label) => `<th class="r sort" data-k="${k}">${label}${sortKey === k ? (sortDir > 0 ? ' ▲' : ' ▼') : ''}</th>`;
      const sgn = (x, d) => (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x).toFixed(d);
      $('#h2h').innerHTML = `<div class="scroll"><table class="t"><tr><th>Opponent</th>${th('pct', 'Percentile')}${th('met', 'Times played')}${th('beat', 'Finished above')}${th('lost', 'Below')}${th('level', 'Both 10 pts')}${th('net', 'Net')}${th('avg', 'Avg net')}${th('money', 'Est. £')}</tr>
        ${rows.slice(0, n).map(r => { const net = r.beat - r.lost; return `<tr><td>${A.playerLink(r.q)} ${tierPill(tierOf(r.q))}</td><td class="r">${pctlCell(r.q)}</td><td class="r">${r.met}</td><td class="r">${r.beat}</td><td class="r">${r.lost}</td><td class="r">${r.level}</td>
          <td class="r ${A.signCls(net)}">${sgn(net, 0)}</td><td class="r ${A.signCls(net)}">${sgn(net / r.met, 2)}</td><td class="r ${A.signCls(r.money)}">${A.money(r.money, true)}</td></tr>`; }).join('')}</table></div>
        <div class="row small muted" style="margin-top:6px">${rows.length} opponents${n < rows.length ? `, first ${n} shown.` : '.'} Click a column to sort.${n < rows.length ? ' <button class="btn" id="h2hall">Show all</button>' : ''}</div>`;
    };
    $('#h2h').addEventListener('click', e => {
      if (e.target.id === 'h2hall') { showAll = true; drawH2H(); return; }
      const k = e.target.closest('th')?.dataset.k;
      if (!k) return;
      if (sortKey === k) sortDir = -sortDir; else { sortKey = k; sortDir = -1; }
      drawH2H();
    });
    $('#h2hmin').addEventListener('input', drawH2H);
    $('#h2hq').addEventListener('input', drawH2H);
    drawH2H();

    const games = ps.games.slice().reverse();
    let page = 0;
    const per = 50;
    const drawGames = () => {
      $('#games').innerHTML = `<div class="scroll"><table class="t"><tr><th>When</th><th>Pub</th><th class="r">Players</th><th>Finish</th><th class="r">Points</th><th class="r">Profit</th></tr>
        ${games.slice(page * per, (page + 1) * per).map((g, j, arr) => `<tr class="click ${j && (arr[j - 1].y !== g.y || arr[j - 1].s !== g.s) ? 'newseason' : ''}" data-night="${g.night}"><td class="nw">▸ ${A.when(g.t)} W${g.w}</td><td>${A.pubLink(g.v)}</td><td class="r">${g.n}</td><td>${place(g.pos, g.n, g.pts)}</td><td class="r">${g.pts}</td><td class="r ${A.signCls(g.profit)}">${A.money(g.profit, true)}</td></tr>`).join('')}</table></div>
        <div class="pager">${pager(page, games.length, per)}</div>`;
    };
    $('#games').addEventListener('click', e => { if (e.target.dataset.page != null) { page = +e.target.dataset.page; drawGames(); } });
    expandable($('#games'), 6, p);
    drawGames();
  };

  // -------------------------------------------------------------- players
  let rankSort = null;   // {key, dir}; null = by rank
  const RANK_COLS = [
    { key: 'rank', label: '#', r: true, dir: 1, val: r => r.rank },   // shows the position in the current order
    { key: 'name', label: 'Player', dir: 1, val: r => A.name(r.p).toLowerCase() },
    { key: 'tier', label: '', dir: 1, val: r => r.tier, nosort: true },
    { key: 'pct', label: 'Percentile', r: true, dir: -1, val: r => r.theta },
    { key: 'elo', label: 'Elo ± sd', r: true, dir: -1, val: r => r.theta },
    { key: 'n', label: 'Nights', r: true, dir: -1, val: r => r.n },
    { key: 'pubs', label: 'Pubs', r: true, dir: -1, val: r => A.D.pVenues[r.p].size },
    { key: 'top3', label: 'Top 3', r: true, dir: -1, val: r => A.earnings().top3[r.p] / r.n },
    { key: 'wins', label: '1sts', r: true, dir: -1, val: r => A.earnings().wins[r.p] },
    { key: 'ft', label: 'Top 8', r: true, dir: -1, val: r => A.earnings().ft[r.p] / r.n },
    { key: 'earn', label: 'Est. £', r: true, dir: -1, val: r => A.earnings().profit[r.p] },
    { key: 'earnN', label: '£ a night', r: true, dir: -1, val: r => A.earnings().profit[r.p] / r.n },
    { key: 'last', label: 'Last played', dir: -1, val: r => r.last },
  ];

  A.pages.players = el => {
    const R = A.rankings();
    const pubOpts = A.D.venues.map((v, i) => [v.name, i]).sort().map(([n, i]) => `<option value="${i}">${esc(n)}</option>`).join('');
    el.innerHTML = `
      <div class="head"><div><h2>Player rankings</h2>
        <div class="muted">${R.rows.length.toLocaleString()} players · model ${esc(TP.MODEL[S.model].short)} (<a href="#/model">change</a>)${A.names ? '' : ' · names hidden: use “Show names” at the top'}</div></div></div>
      <div class="card" style="margin-bottom:14px"><div class="row" style="gap:16px">
        <label class="field"><span>Minimum nights: <b id="mnv">${S.rank.minNights}</b></span><input type="range" id="mn" min="1" max="100" value="${S.rank.minNights}"></label>
        <label class="field"><span>Rank by</span><select id="k">${[[0, 'rating'], [1, 'rating − 1 sd (cautious)'], [2, 'rating − 2 sd (very cautious)']].map(([k, l]) => `<option value="${k}" ${+S.rank.k === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="field"><span>Pub</span><select id="pub"><option value="">All pubs</option>${pubOpts}</select></label>
        <label class="field"><span>Search</span><input type="text" id="q" placeholder="${A.names ? 'Name' : '#number'}"></label>
        <label style="align-self:flex-end"><input type="checkbox" id="act" ${S.rank.activeOnly ? 'checked' : ''}> played in the last year</label></div>
        <div class="hint">Percentile: share of active players (10+ nights, played in the last 2 years) rated lower; hover it for the Elo-scale rating. “Cautious” ranks by how good a player is at least likely to be, so players with few nights drop down.
          Tiers: top 5% <span class="tier tier-0">Shark</span>, next 15% <span class="tier tier-1">Strong</span>, 30% <span class="tier tier-2">Solid</span>, 30% <span class="tier tier-3">Average</span>, bottom 20% <span class="tier tier-4">Weak</span> (green: who you want at your table).
          Est. £ uses each pub’s money settings and places 1–8.</div></div>
      <div class="card"><div id="tbl"></div></div>`;
    let page = 0;
    const per = 100;
    const draw = () => {
      const R2 = A.rankings(), q = $('#q').value.trim().toLowerCase(), pub = $('#pub').value, E = A.earnings();
      let rows = R2.rows;
      if (pub !== '') rows = rows.filter(r => A.D.pVenues[r.p].has(+pub));
      if (q) rows = rows.filter(r => A.name(r.p).toLowerCase().includes(q) || ('#' + r.p) === q);
      if (rankSort) {
        const c = RANK_COLS.find(x => x.key === rankSort.key);
        rows = rows.slice().sort((a, b) => { const x = c.val(a), y = c.val(b); return (x < y ? -1 : x > y ? 1 : 0) * rankSort.dir; });
      }
      const slice = rows.slice(page * per, (page + 1) * per);
      const cur = rankSort || { key: 'rank', dir: 1 };
      const arrow = k => cur.key === k ? (cur.dir > 0 ? ' ▲' : ' ▼') : '';
      $('#tbl').innerHTML = `<div class="scroll"><table class="t"><tr>${RANK_COLS.map(c => `<th class="${c.r ? 'r' : ''} ${c.nosort ? '' : 'sort'}" data-k="${c.nosort ? '' : c.key}">${c.label}${arrow(c.key)}</th>`).join('')}</tr>
        ${slice.map((r, i) => {
          const p = r.p, prof = E.profit[p];
          return `<tr class="${A.isExcluded(p) ? 'out' : ''}"><td class="r" title="Overall rank ${r.rank.toLocaleString()}">${page * per + i + 1}</td><td>${A.playerLink(p)}${A.isPinned('player', A.keyOf(p)) ? ' ★' : ''}</td><td>${tierPill(r.tier)}</td>
            <td class="r"><b>${A.pctlOf(p)}</b></td><td class="r nw muted">${A.eloOf(r.theta)} ± ${Math.round(r.sd * TP.ELO_PER_THETA)}</td>
            <td class="r">${r.n}</td><td class="r">${A.D.pVenues[p].size}</td><td class="r">${A.pct(E.top3[p] / r.n)}</td><td class="r">${E.wins[p]}</td><td class="r">${A.pct(E.ft[p] / r.n)}</td>
            <td class="r ${A.signCls(prof)}">${A.money(prof, true)}</td><td class="r ${A.signCls(prof)}">${A.money(prof / r.n)}</td><td class="small nw">${A.ago(r.last)}</td></tr>`;
        }).join('')}</table></div><div class="pager">${pager(page, rows.length, per).replace('‹ Newer', '‹ Previous').replace('Older ›', 'Next ›')}</div>`;
    };
    const redo = () => { page = 0; A.save(); draw(); };
    $('#mn').addEventListener('input', e => { S.rank.minNights = +e.target.value; $('#mnv').textContent = e.target.value; redo(); });
    $('#k').addEventListener('change', e => { S.rank.k = +e.target.value; redo(); });
    $('#act').addEventListener('change', e => { S.rank.activeOnly = e.target.checked; redo(); });
    $('#pub').addEventListener('change', redo);
    $('#q').addEventListener('input', redo);
    $('#tbl').addEventListener('click', e => {
      if (e.target.dataset.page != null) { page = +e.target.dataset.page; draw(); return; }
      const k = e.target.closest('th')?.dataset.k;
      if (!k) return;
      const c = RANK_COLS.find(x => x.key === k);
      const now = rankSort || { key: 'rank', dir: 1 };
      // The default order (by rank) is also best-rated first: a first click on Percentile/Elo reverses it.
      const same = now.key === k || (!rankSort && +S.rank.k === 0 && (k === 'pct' || k === 'elo'));
      rankSort = same ? { key: k, dir: now.key === k ? -now.dir : -c.dir } : { key: k, dir: c.dir };
      if (rankSort.key === 'rank' && rankSort.dir === 1) rankSort = null;
      page = 0; draw();
    });
    draw();
  };

  // ---------------------------------------------------------------- model
  const PARAM_SPECS = {
    openskill: [['beta', 'Beta: performance noise (higher = more luck)', 1], ['tau', 'Tau: uncertainty added per game (lets ratings drift)', 0.01],
      ['sigma0', 'Starting uncertainty', 0.5], ['epsilon', 'Draw margin (Thurstone–Mosteller only)', 0.05], ['kappa', 'Minimum variance factor', 0.0001]],
    elo: [['K', 'K-factor: how far one night moves a rating', 1]],
    naive: [['shrink', 'Shrinkage: pretend each player also had this many average nights', 1], ['halfLife', 'Half-life in years (0 = all nights count equally)', 0.5]],
  };

  A.pages.model = el => {
    const m = TP.MODEL[S.model];
    const evals = TP.MODELS.map(x => [x, cachedModel(x.key)]);
    const excluded = S.excluded.map(k => [k, A.pOfKey(k)]);
    el.innerHTML = `
      <div class="head"><div><h2>Settings</h2><div class="muted">${A.sync.state === 'off' ? 'Saved in this browser. Show names to save them for every device.' : 'Saved in this browser and, once connected, for every device.'} <a href="#" id="resetall">Reset everything</a></div></div></div>
      <div class="grid">
        <div class="card wide"><h3>Sync and updates</h3>
          <div class="row" style="gap:24px;align-items:flex-start">
            <div style="flex:1;min-width:240px"><b>Settings on every device</b><div class="small" id="syncstate" style="margin-top:4px">${A.syncText()}</div>
              ${A.names && !A.sync.token ? `<details class="fold" style="margin-top:8px" ${A.sync.state === 'no-token' ? 'open' : ''}><summary><span class="small">Connect (once, on any device)</span></summary>
                <div class="small muted" style="margin:6px 0">Paste a GitHub token for this repo (Contents and Actions: read and write). It's saved encrypted with the names password, so every device you unlock can save settings and update the data.</div>
                <div class="row"><input type="password" id="ghtoken" placeholder="github_pat_…" style="flex:1;min-width:200px" autocomplete="off"><button class="btn" id="connect">Connect</button></div>
                <div class="small" id="connmsg"></div></details>` : ''}</div>
            <div style="flex:1;min-width:240px"><b>Data</b><div class="small" style="margin-top:4px">Results up to <b>${esc(A.meta && A.meta.generated ? new Date(A.meta.generated).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '?')}</b>. Updates itself every Tuesday morning.</div>
              <div class="small muted" id="runstate" style="margin-top:4px"></div>
              ${A.sync.token ? '<button class="btn" id="runupdate" style="margin-top:8px">Update tables now</button>' : ''}</div>
          </div></div>
        <div class="card"><h3>Default money settings</h3><div class="muted small">Used for every pub you haven't set up on its own page.</div><div id="defpay" style="margin-top:10px"></div></div>
        <div class="card"><h3>Display</h3>
          <label style="display:block"><input type="checkbox" id="suffix" ${S.pctlSuffix ? 'checked' : ''}> Show percentiles with a suffix (23rd); untick for plain numbers (23)</label></div>
        <div class="card"><h3>Regulars</h3>
          <div class="muted small">Who counts as a regular on the pub pages.</div>
          <div class="formgrid" style="margin-top:10px">
            <label class="field"><span>At least this many nights</span><input type="number" min="1" max="100" id="regmin" value="${S.regulars.minNights}"></label>
            <label class="field"><span>In the last … weeks</span><input type="number" min="4" max="520" id="regweeks" value="${S.regulars.weeks}"></label></div>
          <div class="hint">A pub runs about one night a week, so 10 in 26 weeks means turning up roughly 40% of the time. Regulars’ winnings on the pub pages use the same weeks.</div>
          <div class="row" style="margin-top:8px"><button class="btn" id="saveregs">Apply</button></div>
          <h3 style="margin-top:18px">Players left out of pub numbers</h3>
          <div class="muted small">For players who have retired or moved away. Their seats in the replayed nights are filled by a typical player, so turnout and prize pools stay the same.</div>
          <label class="field" style="margin-top:10px"><span>Also leave out anyone who hasn’t played anywhere for this many months (0 = off)</span><input type="number" min="0" max="60" id="retired" value="${S.retiredMonths}"></label>
          <div class="row" style="margin-top:8px"><button class="btn" id="saveretired">Apply</button></div>
          <div style="margin-top:10px">${excluded.length ? `<table class="t">${excluded.map(([k, p]) => `<tr><td>${p != null ? A.playerLink(p) : '<span class="muted">(no longer in the data)</span>'}</td>
            <td class="r"><button class="xbtn" data-unx="${esc(k)}">put back</button></td></tr>`).join('')}</table>`
            : '<p class="small muted">Nobody left out by hand. Use “leave out” on a pub’s regulars or a player’s page.</p>'}</div></div>
        <div class="card wide"><h3>Rating model</h3>
          <div class="muted small">Which way of rating players drives the map, the pub pages and the rankings. Every model is put on the same scale (fitted to predict the last 12 months of results), so they can be compared and blended.</div>
          <div class="scroll" style="margin-top:10px"><table class="t" id="models"><tr><th></th><th>Model</th><th class="r">Prediction score</th><th class="r">Favourite 1st</th><th class="r">Favourite top 3</th></tr>
          ${evals.map(([x, M]) => `<tr class="click" data-key="${x.key}"><td><input type="radio" name="model" ${x.key === S.model ? 'checked' : ''}></td><td><b>${esc(x.label)}</b><div class="small muted">${esc(x.about)}</div></td>
            ${M ? `<td class="r">${score(M)}</td><td class="r">${A.pct(M.eval.fav, 1)}</td><td class="r">${A.pct(M.eval.fav3, 1)}</td>` : '<td class="r muted" colspan="3">not run yet</td>'}</tr>`).join('')}</table></div>
          <div class="row" style="margin-top:10px"><button class="btn" id="runall">Score all models</button><span class="small muted">Prediction score: how much better than guessing the model predicts each place in the top 8, on the last 12 months of results it wasn't fitted on (Plackett–Luce log-likelihood, % gain over “everyone equal”). Chance: a random player wins ${A.pct(A.M.eval.chance, 1)} and makes the top 3 ${A.pct(A.M.eval.chance3, 1)} of the time.</span></div></div>
        <div class="card"><h3>${esc(m.short)} settings</h3><div id="params"></div></div>
        <div class="card"><h3>Blend weights</h3><div class="muted small">Used by “Blend of models”.</div><div class="formgrid" id="weights" style="margin-top:8px">
          ${TP.MODELS.filter(x => x.key !== 'ensemble').map(x => `<label class="field"><span>${esc(x.short)}</span><input type="number" min="0" step="0.5" data-w="${x.key}" value="${S.params.ensemble[x.key] || 0}"></label>`).join('')}</div>
          <div class="row" style="margin-top:8px"><button class="btn" id="saveweights">Apply</button></div></div>
        <div class="card"><h3>Simulation</h3><div class="formgrid">
          <label class="field"><span>Seasons replayed per pub</span><input type="number" min="1" max="20" data-sim="seasons" value="${S.sim.seasons}"></label>
          <label class="field"><span>Min nights in a season</span><input type="number" min="1" max="13" data-sim="minNights" value="${S.sim.minNights}"></label>
          <label class="field"><span>Rating draws</span><input type="number" min="1" max="200" data-sim="draws" value="${S.sim.draws}"></label>
          <label class="field"><span>Seasons per draw</span><input type="number" min="1" max="500" data-sim="sims" value="${S.sim.sims}"></label>
          <label class="field"><span>Pub stats window (years)</span><input type="number" min="0.5" max="10" step="0.5" id="win" value="${S.windowYears}"></label></div>
          <label style="display:block;margin-top:10px"><input type="checkbox" id="unc" ${S.uncertainty ? 'checked' : ''}> Use rating uncertainty (each draw samples every player's rating from its uncertainty)</label>
          <div class="hint">More draws × seasons = smoother numbers but slower. Draws give the 80% ranges.</div>
          <div class="row" style="margin-top:8px"><button class="btn" id="savesim">Apply</button></div></div>
        <div class="card"><h3>Pub notes &amp; payouts</h3>
          <p class="small muted">${Object.keys(A.exportPubs()).length} pubs have their own settings. Export them to share or back up; to make them the default for everyone, save the file as <code>docs/data/pub_settings.json</code> in the repository.</p>
          <div class="row"><button class="btn" id="exp">Export</button><label class="btn">Import<input type="file" id="imp" accept=".json,application/json" hidden></label><button class="btn" id="clr">Clear mine</button></div>
          <div class="err" id="imperr"></div></div>
      </div>`;

    $('#models').addEventListener('click', e => {
      const tr = e.target.closest('tr[data-key]');
      if (!tr) return;
      S.model = tr.dataset.key;
      busy(() => A.refresh());
    });
    $('#runall').addEventListener('click', () => busy(() => { TP.MODELS.forEach(x => TP.model(A.D, x.key, S.params)); A.route(); }));
    $('#resetall').addEventListener('click', e => {
      e.preventDefault();
      if (!confirm('Reset all settings, pins and left-out players (not your pub settings)?' + (A.sync.token ? ' This resets them on every device.' : ''))) return;
      A.resetSettings().finally(() => location.reload());
    });
    const conn = $('#connect');
    if (conn) conn.addEventListener('click', async () => {
      const msg = $('#connmsg');
      msg.textContent = 'Checking…';
      try { await A.connect($('#ghtoken').value); A.route(); } catch (err) { msg.innerHTML = `<span class="neg">Couldn’t connect: ${A.esc(err.message)}</span>`; }
    });
    const showRun = async () => {
      const n = $('#runstate');
      try {
        const r = await A.lastUpdate();
        if (!n || !r) return;
        const when = new Date(r.run_started_at || r.created_at).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
        const what = r.status !== 'completed' ? 'running now (about 15–40 minutes; the site updates a few minutes after)'
          : r.conclusion === 'success' ? 'finished' : `<span class="neg">failed</span>`;
        n.innerHTML = `Last update: ${when}, ${what}. <a href="${r.html_url}" target="_blank" rel="noopener">Details</a>`;
        if (r.status !== 'completed') setTimeout(() => { if (document.body.contains(n)) showRun(); }, 30000);
      } catch (err) { /* GitHub unreachable or rate-limited: leave blank */ }
    };
    showRun();
    const run = $('#runupdate');
    if (run) run.addEventListener('click', async () => {
      run.disabled = true;
      try {
        const r = await A.lastUpdate().catch(() => null);
        if (r && r.status !== 'completed') { $('#runstate').innerHTML += ' Already running.'; return; }
        await A.runUpdate();
        $('#runstate').textContent = 'Started. It takes about 15–40 minutes; the site updates a few minutes after.';
        setTimeout(showRun, 8000);
      } catch (err) { $('#runstate').innerHTML = `<span class="neg">Couldn’t start it: ${A.esc(err.message)}</span>`; run.disabled = false; }
    });
    $('#suffix').addEventListener('change', e => { S.pctlSuffix = e.target.checked; A.save(); A.renderPins(); A.route(); });
    $('#saveregs').addEventListener('click', () => {
      S.regulars = { minNights: Math.max(1, +$('#regmin').value || 10), weeks: Math.max(1, +$('#regweeks').value || 26) };
      busy(() => A.refresh({ model: false }));
    });
    $('#saveretired').addEventListener('click', () => { S.retiredMonths = Math.max(0, +$('#retired').value || 0); busy(() => A.refresh({ model: false })); });
    el.querySelectorAll('[data-unx]').forEach(b => b.addEventListener('click', () => {
      S.excluded = S.excluded.filter(k => k !== b.dataset.unx);
      A.refresh({ model: false });
    }));

    const group = m.group, specs = PARAM_SPECS[group];
    const target = group === 'openskill' ? S.params[m.key] : group === 'elo' ? S.params.elo : group === 'naive' ? S.params.naive : null;
    $('#params').innerHTML = specs ? `<div class="formgrid" style="grid-template-columns:1fr">${specs.filter(([k]) => !(k === 'epsilon' && m.algo !== 'TMA'))
      .map(([k, label, step]) => `<label class="field"><span>${label}</span><input type="number" step="${step}" data-p="${k}" value="${+target[k].toFixed(4)}"></label>`).join('')}</div>
      <div class="row" style="margin-top:8px"><button class="btn" id="saveparams">Apply</button><button class="btn" id="defparams">Defaults</button></div>
      ${group === 'naive' ? '<div class="hint">Shared by both simple models.</div>' : ''}`
      : `<p class="muted small">${group === 'batch' ? 'Fitted ahead of time (poker/ratings.py); the prior strength was tuned on the last 12 months. Pick a different half-life with the other batch models.' : 'Set the weights in “Blend weights”.'}</p>`;
    if (specs) {
      $('#saveparams').addEventListener('click', () => {
        document.querySelectorAll('[data-p]').forEach(i => { target[i.dataset.p] = +i.value; });
        busy(() => A.refresh());
      });
      $('#defparams').addEventListener('click', () => {
        const d = TP.DEFAULT_PARAMS[group === 'openskill' ? m.key : group];
        Object.assign(target, JSON.parse(JSON.stringify(d)));
        busy(() => A.refresh());
      });
    }
    $('#saveweights').addEventListener('click', () => {
      document.querySelectorAll('[data-w]').forEach(i => { S.params.ensemble[i.dataset.w] = +i.value || 0; });
      busy(() => A.refresh());
    });
    $('#savesim').addEventListener('click', () => {
      document.querySelectorAll('[data-sim]').forEach(i => { S.sim[i.dataset.sim] = Math.max(1, +i.value || 1); });
      S.windowYears = +$('#win').value || 2;
      S.uncertainty = $('#unc').checked;
      busy(() => A.refresh({ model: false }));
    });
    payForm($('#defpay'), S.pay, null, saved => { S.pay = saved; A.refresh({ model: false }); });
    $('#exp').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(A.exportPubs(), null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'pub_settings.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
    $('#imp').addEventListener('change', async e => {
      try { A.importPubs(JSON.parse(await e.target.files[0].text())); A.refresh({ model: false }); }
      catch (err) { $('#imperr').textContent = 'That file isn’t a pub settings export.'; }
    });
    $('#clr').addEventListener('click', () => { if (confirm('Delete the pub settings saved in this browser?')) { A.clearPubs(); A.refresh({ model: false }); } });
  };

  function cachedModel(key) {
    // Only show scores for models already computed (computing all takes a few seconds).
    try { return TP.MODEL[key].group === 'batch' || key === S.model ? TP.model(A.D, key, S.params) : TP.peek(key); }
    catch (e) { return null; }
  }
  function score(M) { return '+' + (100 * (M.eval.ll - M.eval.nullLL) / Math.abs(M.eval.nullLL)).toFixed(2) + '%'; }
  function busy(fn) {
    document.body.style.cursor = 'progress';
    $('#progress').style.width = '30%';
    setTimeout(() => { try { fn(); } finally { document.body.style.cursor = ''; } }, 20);
  }

  // ---------------------------------------------------------------- about
  A.pages.about = el => {
    const meta = A.meta, M = A.M;
    el.innerHTML = `<div class="card prose">
      <h2>How Toothpick works</h2>
      <p>Toothpick looks at every Redtooth pub poker league in Greater London and works out where a player of your standard can expect to make the most money. Green pubs on the map are the best bets for you, red the worst.</p>
      <h3>The data</h3>
      <p>${meta.n_league_tables.toLocaleString()} league tables (${esc(meta.years)}) and ${meta.n_nights.toLocaleString()} individual game nights at ${meta.n_venues} pubs: ${meta.n_player_nights.toLocaleString()} results by ${meta.n_persons.toLocaleString()} players. It comes from redtoothpoker.com, last updated ${esc(meta.generated)}.
      Names are encrypted in the public site; use “Show names” with the password.</p>
      <p>Redtooth gives each player a new id at every pub, and pubs often re-register a player and rename the old account with a marker (“Z_”, “ZZ”, “Xx”, “Y”, “(old)”). Toothpick strips those markers and merges accounts with the same name at the same pub or at pubs within 10 miles (any distance for unusual names), but never two accounts that played the same night, which must be different people.</p>
      <h3>Points and places</h3>
      <p>1st to 8th get 100, 80, 70, 60, 50, 40, 30, 20 points; everyone else gets 10, however many played. So for the top 8 we know the exact order; the 10-pointers are tied (“9th+”). Where a single finishing place is needed, a 10-pointer counts as finishing midway between 9th and last (19.5th of 30, 10.5th of 12), so a 10 in a big field counts as a worse result than in a small one. The rating models never need this: they treat the 10-pointers as “lost to the top 8, order unknown”.</p>
      <h3>Rating players</h3>
      <p>Every model rates each player from who they finished above and below, so beating strong players counts for more than beating weak ones, and a player who only ever plays the same few locals can’t build up an inflated rating: their rating is only as certain as the links between their pub and the rest of London (players who play at more than one pub). Each pub page shows this as <b>connectedness</b>.</p>
      <p>Ratings are shown mainly as a <b>percentile</b>: the share of active players (10+ nights, played in the last 2 years; ${M.poolSize.toLocaleString()} people) rated below. 90th = better than 90% of them. Underneath is an Elo-style rating (1500 = a typical opponent; +100 = finishing ahead of an average opponent 64% of the time). Most players are within ±150 of 1500, because a single night is mostly luck, which is why the percentile is easier to read.</p>
      <p>The default model (Plackett–Luce) treats a night as repeatedly picking “who finishes next” from the players still in, with stronger players more likely to be picked. Nights fade with age (half weight after 2 years), and players with few nights are pulled toward average. Each rating comes with an uncertainty (± one standard deviation); the rankings can rank by rating minus 1 or 2 standard deviations, so unproven players don’t top the table on a lucky run.</p>
      <p>There are ${TP.MODELS.length} models to choose from in <a href="#/model">Settings</a>, each scored on the last 12 months of results it wasn’t fitted on. The highest-rated player at the table comes 1st ${A.pct(M.eval.fav, 1)} of the time against ${A.pct(M.eval.chance, 1)} for a random player. The edge is real but small, which is why the money estimates come with ranges.</p>
      <h3>Expected £ a night</h3>
      <p>For each pub Toothpick replays its last few seasons night by night with the people who actually turned up, adds you at your chosen standard, and plays each night out thousands of times. Each run draws every player's rating from its uncertainty. Your prizes minus your buy-in (and rebuys), averaged over nights, is the <b>expected £ a night</b>; the 80% range shows how sure that is. The same runs give your chance to <b>win</b>, make the <b>top 3</b>, <b>cash</b> (finish in a paid place) and make the final table.</p>
      <p>Money settings: buy-in, rebuys (average number per player, which go into the pot) and the paid places, each either a % of the pot or a fixed £ amount (e.g. “60%, 40%, £10” when 3rd gets their buy-in back). Set the defaults in <a href="#/model">Settings</a> and each pub’s own on its page. An average player breaks even when the whole pot is paid out; a good player makes most at pubs with weak fields, which is what the map shows.</p>
      <p>The simulation also plays out the season league table, giving your <b>chance of qualifying</b> (top 3 of the season, which gets you into Redtooth’s regional final). If that is worth money to you, set its value and it is added to the expected £.</p>
      <p>Players you <b>leave out</b> (retired, moved away), by hand or by “hasn’t played for N months” in Settings, are replaced by a typical player in the replayed nights, so turnout and prize pools stay the same.</p>
      <h3>Pub measures</h3>
      <ul>
        <li><b>Average opponent</b>: the typical player's percentile at that pub (last ${S.windowYears} years). Each measure on a pub page is tagged high / average / low against the other active pubs.</li>
        <li><b>Regulars</b>: ${S.regulars.minNights}+ nights there in the last ${S.regulars.weeks} weeks (change in Settings). <b>Regulars' net</b> is what they won or lost there over those weeks: negative means the regulars are losing to the occasional players, i.e. they're weak.</li>
        <li><b>Connectedness</b>: share of seats taken by players who also play elsewhere. Low means the pub is an island: its players' ratings mostly come from playing each other.</li>
        <li><b>Churn</b>: share of a season's regulars who don't return the next season. <b>Regulars' share</b>: seats taken by people who play at least half the nights.</li>
        <li><b>Polarity</b>: how much more players' average results differ than pure luck would produce (×1 = all luck). High means the same people keep winning and the same people keep losing.</li>
        <li><b>Is it getting easier?</b>: each year replayed with today's ratings: your expected £, the average opponent, and turnout.</li>
      </ul>
      <h3>Limitations</h3>
      <p>Players are matched by name, so two people with the same name near each other may be merged, and nicknames aren't linked. Buy-ins and payouts aren't in Redtooth's data, so the money estimates are only as good as the pub settings you enter. Seasons with few nights and pubs with little history give rough numbers; look for the “limited data” tag.</p>
    </div>`;
  };
})();
