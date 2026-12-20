/* Toothpick pages: pub, player, player rankings, model & settings, how it works. */
(function () {
  'use strict';
  const A = window.App, TP = window.TP, S = A.S, esc = A.esc;
  const $ = (s, r = document) => r.querySelector(s);
  const POS_LABELS = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10+'];

  const tile = (k, v, d, cls = '') => `<div class="tile"><div class="k">${k}</div><div class="v ${cls}">${v}</div>${d ? `<div class="d">${d}</div>` : ''}</div>`;
  const eloPm = p => `<span class="nw">${A.eloOf(A.M.theta[p])}<span class="muted small"> ± ${Math.round(A.M.sd[p] * TP.ELO_PER_THETA)}</span></span>`;
  const place = (pos, n, pts) => pts > 10 ? POS_LABELS[pos - 1] || pos + 'th' : n <= 9 ? POS_LABELS[n - 1] : `9th–${n}th`;
  const gmaps = v => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(`${v.name} ${v.postcode || v.town || ''}`);

  function polarityText(x) {
    if (x == null) return '–';
    const lab = x < 1.25 ? 'low' : x < 1.8 ? 'medium' : 'high';
    return `${lab} (×${x.toFixed(1)})`;
  }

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
    el.innerHTML = `
      <div class="crumbs"><a href="#/pubs">← Pubs</a> · <a href="#/">Map</a></div>
      <div class="head"><div><h2>${esc(v.name)}</h2>
        <div class="muted">${esc([v.address, v.town, v.postcode].filter(Boolean).join(', '))}${v.night ? ' · ' + esc(v.night) + ' nights' : ''}${st && !st.active ? ' · <b>no games in the last 6 months</b>' : ''}</div>
        <div class="links">${links.join('')}</div></div></div>
      <div class="grid">
        <div class="card">
          <h3>If you played here every week</h3>
          ${r ? `<div class="hero"><span class="v ${A.signCls(r.ev)}">${A.money(r.ev)}</span><span class="muted">a night</span></div>
            <div class="muted small">${range} (rating uncertainty${S.uncertainty ? '' : ' off'})</div>
            <div class="tiles" style="margin-top:12px">
              ${tile('Win the night', A.pct(r.pWin, 1))}${tile('Top 3', A.pct(r.pTop3))}${tile('Final table', A.pct(r.pFT), 'top 8')}
              ${tile('Qualify', A.pct(r.pQualify), 'season top 3')}${tile('Players a night', r.avgField.toFixed(1))}</div>
            <p class="small muted">As ${esc(you.label)}, model ${esc(TP.MODEL[S.model].short)}. Replays the last ${r.seasons} season${r.seasons > 1 ? 's' : ''}
              (${r.nights} nights, ${A.when(r.firstSeason.t)} to ${A.when(r.lastSeason.t)}) with the people who actually turned up, adding you.
              Money: ${payText(pay)}.${r.nights < 20 ? ' <b>Limited data.</b>' : ''}</p>
            <h3 style="margin-top:10px">Where you'd finish</h3><div id="posdist"></div>`
          : '<p class="muted">Not enough recent seasons here to simulate (needs a season with 6+ nights).</p>'}
        </div>
        <div class="card"><h3>The field</h3>${st ? fieldKV(vi, st, fr) : '<p class="muted">No data.</p>'}</div>
        <div class="card wide"><h3>Is it getting easier?</h3>
          <div class="muted small">Each year replayed with today's ratings: what you'd have made, how strong the opposition was, and how many turned up.</div>
          <div class="grid3"><div><div class="small"><b>Your expected £ a night</b></div><div id="tr-ev"></div></div>
          <div><div class="small"><b>Average opponent (Elo)</b></div><div id="tr-field"></div></div>
          <div><div class="small"><b>Players a night</b></div><div id="tr-n"></div></div></div></div>
        <div class="card"><h3>Money &amp; structure here</h3><div class="muted small">Saved in this browser. Defaults come from <a href="#/model">settings</a>.</div>
          <div id="payform" style="margin-top:10px"></div></div>
        <div class="card"><h3>Strongest regulars</h3><div class="muted small">5+ nights in the last 12 months</div><div id="regs"></div></div>
        <div class="card wide"><h3>Every night</h3><div class="muted small">Click a night for the full result.</div><div id="nights"></div></div>
      </div>`;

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
    Charts.line($('#tr-field'), { line: trend.map(t => ({ x: t.y, y: TP.elo(t.fieldTheta), tip: `${TP.yearLabel(t.y)}: <b>${Math.round(TP.elo(t.fieldTheta))}</b> average Elo` })),
      xFmt: yfmt, yFmt: x => Math.round(x), height: 160, xTicks: yearTicks });
    Charts.line($('#tr-n'), { line: trend.map(t => ({ x: t.y, y: t.avgField, tip: `${TP.yearLabel(t.y)}: <b>${t.avgField.toFixed(1)}</b> players, ${t.nights} nights` })),
      xFmt: yfmt, yFmt: x => x.toFixed(0), height: 160, xTicks: yearTicks, zero: true });

    payForm($('#payform'), pay, info, saved => {
      A.setPubInfo(vi, saved);
      A.route();
    }, () => { A.setPubInfo(vi, null); A.route(); });

    const regs = st && st.regulars ? st.regulars.slice(0, 12) : [];
    $('#regs').innerHTML = regs.length ? `<table class="t"><tr><th>Player</th><th class="r">Elo</th><th class="r">Nights here</th><th class="r">Pubs</th></tr>
      ${regs.map(x => `<tr><td>${A.playerLink(x.p)} ${tierPill(A.rankings().byP.get(x.p)?.tier)}</td><td class="r">${eloPm(x.p)}</td><td class="r">${x.nights}</td><td class="r">${A.D.pVenues[x.p].size}</td></tr>`).join('')}</table>`
      : '<p class="muted">No regulars in the last year.</p>';

    nightsTable($('#nights'), A.D.venueNights[vi].slice().reverse());
  };

  function payText(p) {
    if (p.mode === 'fixed') return `£${p.buyin} buy-in, prizes ${p.payouts.map(x => '£' + x).join('/')}`;
    return `£${p.buyin} buy-in${p.rake ? `, ${p.rake}% kept by the house` : ''}${p.added ? `, £${p.added} added` : ''}, pot split ${p.payouts.join('/')}%`
      + (p.qualValue ? `, qualifying worth £${p.qualValue}` : '');
  }

  function fieldKV(vi, st, fr) {
    const rows = [];
    const add = (k, v, why) => rows.push(`<div class="kvr"><span>${k}</span><b>${v}</b></div>${why ? `<div class="why">${why}</div>` : ''}`);
    if (st.fieldTheta != null) add('Average opponent', `Elo ${A.eloOf(st.fieldTheta)}${fr.rank ? ` · ${fr.rank} of ${fr.of}` : ''}`,
      `Rating of the people at the table, last ${S.windowYears} years. Rank 1 = toughest active pub.`);
    if (st.avgField != null) add('Players a night', st.avgField.toFixed(1));
    if (st.travelShare != null) add('Connectedness', `${A.pct(st.travelShare)} · linked to ${st.linkedPubs} pubs`,
      'Share of seats taken by players who also play elsewhere (3+ nights at 2+ pubs). Low = an island of locals: ratings here are less certain.');
    if (st.churn != null) add('Churn', A.pct(st.churn), 'Share of one season’s regulars (2+ nights) who don’t come back next season.');
    if (st.regularShare != null) add('Regulars’ share', A.pct(st.regularShare), 'Seats taken by people who played at least half the nights of that season.');
    if (st.newPerNight != null) add('New faces a night', st.newPerNight.toFixed(1), 'Players there for the first time.');
    add('Polarity', polarityText(st.polarity), 'How much more players’ average finishes differ than luck alone would make them. ×1 = pure luck; high = the same people win and lose.');
    if (st.topWinnerShare != null) add('Top winner’s share', `${A.pct(st.topWinnerShare)} of nights`, `${st.distinctWinners} different winners in ${st.recentNights} nights.`);
    add('Nights recorded', `${st.totalNights} since ${A.when(st.firstT)}`);
    add('Last game', A.ago(st.lastT));
    return rows.join('');
  }

  function payForm(host, pay, info, onSave, onReset) {
    host.innerHTML = `<div class="formgrid">
      <label class="field"><span>Buy-in £</span><input type="number" name="buyin" min="0" step="1" value="${pay.buyin}"></label>
      <label class="field"><span>Prizes</span><select name="mode"><option value="pct">% of the pot</option><option value="fixed" ${pay.mode === 'fixed' ? 'selected' : ''}>fixed £</option></select></label>
      <label class="field"><span>Paid places (${pay.mode === 'fixed' ? '£' : '%'}, 1st first)</span><input type="text" name="payouts" value="${pay.payouts.join(', ')}"></label>
      <label class="field"><span>House keeps %</span><input type="number" name="rake" min="0" max="100" step="1" value="${pay.rake || 0}"></label>
      <label class="field"><span>Added to pot £</span><input type="number" name="added" min="0" step="5" value="${pay.added || 0}"></label>
      <label class="field"><span>Qualifying worth £</span><input type="number" name="qualValue" min="0" step="10" value="${pay.qualValue || 0}"></label></div>
      ${info !== null ? `<div class="formgrid" style="grid-template-columns:1fr;margin-top:10px">
      <label class="field"><span>Blinds / structure</span><textarea name="blinds">${esc(info.blinds || '')}</textarea></label>
      <label class="field"><span>Cash games</span><textarea name="cash">${esc(info.cash || '')}</textarea></label>
      <label class="field"><span>Notes</span><textarea name="notes">${esc(info.notes || '')}</textarea></label>
      <label class="field"><span>Pub website</span><input type="text" name="website" value="${esc(info.website || '')}" placeholder="https://"></label></div>` : ''}
      <div class="row" style="margin-top:10px"><button class="btn primary" data-act="save">Save</button>${onReset ? '<button class="btn" data-act="reset">Use defaults</button>' : ''}<span class="small muted" data-msg></span></div>`;
    host.addEventListener('click', e => {
      const act = e.target.dataset.act;
      if (act === 'reset') onReset();
      if (act !== 'save') return;
      const f = n => host.querySelector(`[name=${n}]`);
      const payouts = f('payouts').value.split(/[,\s/]+/).map(Number).filter(x => isFinite(x) && x >= 0);
      const newPay = { buyin: +f('buyin').value || 0, mode: f('mode').value, payouts: payouts.length ? payouts : [100],
        rake: +f('rake').value || 0, added: +f('added').value || 0, qualValue: +f('qualValue').value || 0 };
      const out = info !== null ? { pay: newPay, ...Object.fromEntries(['blinds', 'cash', 'notes', 'website'].map(n => [n, f(n).value.trim()]).filter(([, x]) => x)) } : newPay;
      if (newPay.mode === 'pct' && Math.abs(payouts.reduce((a, b) => a + b, 0) - 100) > 0.5)
        host.querySelector('[data-msg]').textContent = 'Note: percentages don’t add up to 100.';
      onSave(out);
    });
    host.querySelector('[name=mode]').addEventListener('change', e => {
      host.querySelector('[name=payouts]').previousElementSibling.textContent = `Paid places (${e.target.value === 'fixed' ? '£' : '%'}, 1st first)`;
    });
  }

  function nightsTable(host, nightIdx) {
    let page = 0;
    const per = 40;
    const draw = () => {
      const slice = nightIdx.slice(page * per, (page + 1) * per);
      host.innerHTML = `<div class="scroll"><table class="t"><tr><th>When</th><th class="r">Players</th><th>Winner</th><th>2nd</th><th>3rd</th><th class="r">Avg Elo</th></tr>
        ${slice.map(i => {
          const nt = A.D.nights[i];
          let th = 0;
          for (const p of nt.p) th += A.M.theta[p];
          const who = k => nt.n > k && nt.pts[k] > 10 ? A.playerLink(nt.p[k]) : '–';
          return `<tr class="click" data-night="${i}"><td>${TP.whenLabel(nt)}</td><td class="r">${nt.n}</td><td>${who(0)}</td><td>${who(1)}</td><td>${who(2)}</td><td class="r">${A.eloOf(th / nt.n)}</td></tr>`;
        }).join('')}</table></div>
        <div class="pager">${pager(page, nightIdx.length, per)}</div>`;
    };
    host.addEventListener('click', e => {
      if (e.target.closest('a')) return;
      const pg = e.target.dataset.page;
      if (pg != null) { page = +pg; draw(); return; }
      const tr = e.target.closest('tr[data-night]');
      if (!tr) return;
      if (tr.nextElementSibling && tr.nextElementSibling.classList.contains('sub')) { tr.nextElementSibling.remove(); return; }
      const nt = A.D.nights[+tr.dataset.night];
      const sub = document.createElement('tr');
      sub.className = 'sub';
      sub.innerHTML = `<td colspan="6">${Array.from(nt.p, (p, k) => `${place(nt.pos[k], nt.n, nt.pts[k])} ${A.playerLink(p)} <span class="muted small">(${nt.pts[k]} pts, Elo ${A.eloOf(A.M.theta[p])})</span>`).join(' · ')}</td>`;
      tr.after(sub);
    });
    draw();
  }

  function pager(page, total, per) {
    const pages = Math.ceil(total / per);
    if (pages <= 1) return `<span class="small muted">${total} rows</span>`;
    return `<button class="btn" data-page="${Math.max(0, page - 1)}" ${page === 0 ? 'disabled' : ''}>‹ Newer</button>
      <span class="small muted">${page * per + 1}–${Math.min(total, (page + 1) * per)} of ${total}</span>
      <button class="btn" data-page="${Math.min(pages - 1, page + 1)}" ${page >= pages - 1 ? 'disabled' : ''}>Older ›</button>`;
  }

  // ----------------------------------------------------------------- pubs
  let pubSort = null;   // {key, dir}; null = sort by the chosen score
  const PUB_COLS = [
    { key: 'name', label: 'Pub', val: x => x.v.name.toLowerCase(), dir: 1 },
    { key: 'dist', label: 'Miles', val: x => x.dist, dir: 1, r: true, cond: () => !!S.loc },
    { key: 'ev', label: '£ a night', val: x => x.r && x.r.ev, dir: -1, r: true },
    { key: 'pWin', label: 'Win', val: x => x.r && x.r.pWin, dir: -1, r: true },
    { key: 'pTop3', label: 'Top 3', val: x => x.r && x.r.pTop3, dir: -1, r: true },
    { key: 'pFT', label: 'Top 8', val: x => x.r && x.r.pFT, dir: -1, r: true },
    { key: 'pQualify', label: 'Qualify', val: x => x.r && x.r.pQualify, dir: -1, r: true },
    { key: 'avgField', label: 'Players', val: x => x.st.avgField, dir: -1, r: true },
    { key: 'field', label: 'Avg opp.', val: x => x.st.fieldTheta, dir: 1, r: true },
    { key: 'travel', label: 'Connected', val: x => x.st.travelShare, dir: -1, r: true },
    { key: 'churn', label: 'Churn', val: x => x.st.churn, dir: -1, r: true },
    { key: 'polarity', label: 'Polarity', val: x => x.st.polarity, dir: -1, r: true },
    { key: 'last', label: 'Last game', val: x => x.st.lastT, dir: -1 },
  ];

  A.pages.pubs = el => {
    const pending = A.simsPending();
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
          + `${!st.active ? '<span class="badge">inactive</span>' : ''}${r && r.nights < 20 ? '<span class="badge warn">limited data</span>' : ''}`
          + `<div class="small muted">${esc([x.v.town, x.v.night].filter(Boolean).join(' · '))}</div></td>`;
        case 'dist': return `<td class="r">${x.dist != null ? x.dist.toFixed(1) : '–'}</td>`;
        case 'ev': return `<td class="r"><b class="${r ? A.signCls(r.ev) : ''}">${r ? A.money(r.ev) : '–'}</b>${r ? `<div class="small muted nw">${A.money(r.evLo)} to ${A.money(r.evHi)}</div>` : ''}</td>`;
        case 'pWin': return `<td class="r">${r ? A.pct(r.pWin, 1) : '–'}</td>`;
        case 'pTop3': case 'pFT': case 'pQualify': return `<td class="r">${r ? A.pct(r[k]) : '–'}</td>`;
        case 'avgField': return `<td class="r">${st.avgField != null ? st.avgField.toFixed(1) : '–'}</td>`;
        case 'field': return `<td class="r">${st.fieldTheta != null ? A.eloOf(st.fieldTheta) : '–'}</td>`;
        case 'travel': return `<td class="r">${A.pct(st.travelShare)}</td>`;
        case 'churn': return `<td class="r">${A.pct(st.churn)}</td>`;
        case 'polarity': return `<td class="r">${st.polarity != null ? '×' + st.polarity.toFixed(1) : '–'}</td>`;
        case 'last': return `<td class="small nw">${A.ago(st.lastT)}</td>`;
      }
      return '<td></td>';
    };
    const arrow = k => pubSort && pubSort.key === k ? (pubSort.dir > 0 ? ' ▲' : ' ▼') : '';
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
        <div class="small muted" style="margin-top:8px">${rows.length} pubs. Click a column to sort. Avg opp. = average opponent's Elo (higher = tougher); Connected = seats taken by players who also play elsewhere; Polarity ×1 = results are pure luck.</div></div>`;
    $('#pubtable').addEventListener('click', e => {
      const k = e.target.closest('th')?.dataset.k;
      if (!k) return;
      const c = PUB_COLS.find(x => x.key === k);
      pubSort = pubSort && pubSort.key === k ? { key: k, dir: -pubSort.dir } : { key: k, dir: c.dir };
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
    const rk = A.rankings().byP.get(p);
    const pubs = [...ps.venues].sort((a, b) => b[1] - a[1]);
    el.innerHTML = `
      <div class="crumbs"><a href="#/players">← Players</a></div>
      <div class="head"><div><h2>${esc(A.name(p))} ${tierPill(rk?.tier)}</h2>
        <div class="muted">Elo ${eloPm(p)} · ${rk ? `ranked ${rk.rank} of ${A.rankings().rows.length}` : `unranked (under ${S.rank.minNights} nights or filtered)`} · ${esc(TP.MODEL[S.model].short)}
          · last played ${A.ago(ps.lastT)}</div>
        <div class="links"><a href="#" id="playas">Simulate the pubs as this player →</a></div></div></div>
      <div class="card" style="margin-bottom:14px"><div class="tiles">
        ${tile('Nights', ps.nights, `since ${A.when(ps.firstT)}`)}
        ${tile('Wins', ps.wins, A.pct(ps.wins / ps.nights, 1) + ' of nights')}
        ${tile('2nd / 3rd', `${ps.seconds} / ${ps.thirds}`)}
        ${tile('Final tables', ps.ft, A.pct(ps.ft / ps.nights) + ' (top 8)')}
        ${tile('Field beaten', A.pct(ps.beat), 'average share of players finished above')}
        ${tile('Est. earnings', A.money(ps.earnings, true), `£${Math.round(ps.won)} won − £${Math.round(ps.spent)} in buy-ins`, A.signCls(ps.earnings))}
        ${tile('Opponents', ps.opponents.toLocaleString(), 'different people faced')}
        ${tile('Pubs', ps.venues.size, `spread over ${ps.effVenues.toFixed(1)} effective`)}
        ${tile('Connectedness', A.pct(ps.oppTravelShare), 'of opponents also play elsewhere')}
      </div><div class="small muted" style="margin-top:8px">Earnings use each pub’s buy-in and payouts from <a href="#/model">settings</a> (default ${esc(payText(S.pay))}); only places 1–8 are known.</div></div>
      <div class="grid">
        <div class="card wide"><h3>Rating over time</h3><div class="muted small" id="histnote"></div><div id="c-rating"></div></div>
        <div class="card"><h3>Estimated earnings</h3><div id="c-earn"></div></div>
        <div class="card"><h3>Share of the field beaten</h3><div class="muted small">Each night (dots) and the average of the last 20 (line). 10-pointers count as finishing mid-way between 9th and last.</div><div id="c-beat"></div></div>
        <div class="card"><h3>Pubs</h3><table class="t"><tr><th>Pub</th><th class="r">Nights</th><th class="r">Wins</th><th class="r">Top 8</th></tr>
          ${pubs.map(([v, n]) => {
            const g = ps.games.filter(x => x.v === v);
            return `<tr><td>${A.pubLink(v)}</td><td class="r">${n}</td><td class="r">${g.filter(x => x.pts === 100).length}</td><td class="r">${g.filter(x => x.pts >= 20).length}</td></tr>`;
          }).join('')}</table></div>
        <div class="card"><h3>Rating by model</h3><div id="bymodel"><button class="btn" id="allmodels">Compare across all models</button></div></div>
        <div class="card wide"><h3>Head to head</h3><div class="row"><label>Met at least</label><input type="number" id="h2hmin" value="3" min="1" style="width:70px"><label>times</label>
          <input type="text" id="h2hq" placeholder="Filter by name" style="flex:1;min-width:120px"></div><div id="h2h" style="margin-top:8px"></div></div>
        <div class="card wide"><h3>Every game</h3><div id="games"></div></div>
      </div>`;

    $('#playas').addEventListener('click', e => { e.preventDefault(); S.you = { ...S.you, mode: 'player', player: p }; A.refresh({ model: false }); location.hash = '#/'; });

    const h = TP.historyOf(A.D, A.M, S.params, p);
    $('#histnote').textContent = h.label !== TP.MODEL[S.model].short ? `From ${h.label} (the ${TP.MODEL[S.model].short} model has no game-by-game history). Shaded: ± 1 sd.` : 'Shaded: ± 1 standard deviation.';
    Charts.line($('#c-rating'), {
      line: h.points.map(x => ({ x: x.t, y: TP.elo(x.theta), lo: x.sd != null ? TP.elo(x.theta - x.sd) : undefined, hi: x.sd != null ? TP.elo(x.theta + x.sd) : undefined,
        tip: `${A.when(x.t)}: <b>${Math.round(TP.elo(x.theta))}</b>${x.sd != null ? ' ± ' + Math.round(x.sd * TP.ELO_PER_THETA) : ''}` })),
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
          return `<tr><td>${esc(m.short)}</td><td class="r">${A.eloOf(M.theta[p])}</td><td class="r">± ${Math.round(M.sd[p] * TP.ELO_PER_THETA)}</td></tr>`;
        });
        $('#bymodel').innerHTML = `<table class="t"><tr><th>Model</th><th class="r">Elo</th><th class="r">Uncertainty</th></tr>${rows.join('')}</table>`;
      }, 10);
    });

    const h2h = TP.headToHead(A.D, p);
    let sortKey = 'met';
    const drawH2H = () => {
      const min = +$('#h2hmin').value || 1, q = $('#h2hq').value.trim().toLowerCase();
      const rows = h2h.filter(r => r.met >= min && (!q || A.name(r.q).toLowerCase().includes(q)));
      rows.sort((a, b) => sortKey === 'net' ? (b.beat - b.lost) - (a.beat - a.lost) : sortKey === 'elo' ? A.M.theta[b.q] - A.M.theta[a.q] : b[sortKey] - a[sortKey]);
      $('#h2h').innerHTML = `<div class="scroll"><table class="t"><tr><th>Opponent</th><th class="r sort" data-k="elo">Elo</th><th class="r sort" data-k="met">Met</th><th class="r sort" data-k="beat">Finished above</th><th class="r sort" data-k="lost">Below</th><th class="r sort" data-k="level">Both 10 pts</th><th class="r sort" data-k="net">Net</th></tr>
        ${rows.slice(0, 200).map(r => `<tr><td>${A.playerLink(r.q)}</td><td class="r">${A.eloOf(A.M.theta[r.q])}</td><td class="r">${r.met}</td><td class="r">${r.beat}</td><td class="r">${r.lost}</td><td class="r">${r.level}</td><td class="r ${A.signCls(r.beat - r.lost)}">${r.beat - r.lost > 0 ? '+' : ''}${r.beat - r.lost}</td></tr>`).join('')}</table></div>
        <div class="small muted">${rows.length} opponents${rows.length > 200 ? ' (first 200 shown)' : ''}. Click a column to sort.</div>`;
    };
    $('#h2h').addEventListener('click', e => { const k = e.target.dataset.k; if (k) { sortKey = k; drawH2H(); } });
    $('#h2hmin').addEventListener('input', drawH2H);
    $('#h2hq').addEventListener('input', drawH2H);
    drawH2H();

    const games = ps.games.slice().reverse();
    let page = 0;
    const per = 50;
    const drawGames = () => {
      $('#games').innerHTML = `<div class="scroll"><table class="t"><tr><th>When</th><th>Pub</th><th class="r">Players</th><th>Finish</th><th class="r">Points</th><th class="r">Profit</th></tr>
        ${games.slice(page * per, (page + 1) * per).map(g => `<tr><td>${A.when(g.t)} W${g.w}</td><td>${A.pubLink(g.v)}</td><td class="r">${g.n}</td><td>${place(g.pos, g.n, g.pts)}</td><td class="r">${g.pts}</td><td class="r ${A.signCls(g.profit)}">${A.money(g.profit, true)}</td></tr>`).join('')}</table></div>
        <div class="pager">${pager(page, games.length, per)}</div>`;
    };
    $('#games').addEventListener('click', e => { if (e.target.dataset.page != null) { page = +e.target.dataset.page; drawGames(); } });
    drawGames();
  };

  // -------------------------------------------------------------- players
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
        <div class="hint">“Cautious” ranks by how good a player is at least likely to be: players with few nights have wide uncertainty and drop down. Tiers: top 5% Shark, next 15% Strong, 30% Solid, 30% Average, 20% Weak.</div></div>
      <div class="card"><div id="tbl"></div></div>`;
    let page = 0;
    const per = 100;
    const draw = () => {
      const R2 = A.rankings(), q = $('#q').value.trim().toLowerCase(), pub = $('#pub').value;
      let rows = R2.rows;
      if (pub !== '') rows = rows.filter(r => A.D.pVenues[r.p].has(+pub));
      if (q) rows = rows.filter(r => A.name(r.p).toLowerCase().includes(q) || ('#' + r.p) === q);
      const slice = rows.slice(page * per, (page + 1) * per);
      $('#tbl').innerHTML = `<div class="scroll"><table class="t"><tr><th class="r">#</th><th>Player</th><th></th><th class="r">Elo</th><th class="r">± sd</th><th class="r">Ranked on</th><th class="r">Nights</th><th class="r">Pubs</th><th class="r">Wins</th><th class="r">Top 8</th><th>Last played</th></tr>
        ${slice.map(r => {
          let w = 0, ft = 0;
          for (let e = A.D.start[r.p]; e < A.D.start[r.p + 1]; e++) { const pts = A.D.nights[A.D.eNight[e]].pts[A.D.eK[e]]; w += pts === 100; ft += pts >= 20; }
          return `<tr><td class="r">${r.rank}</td><td>${A.playerLink(r.p)}</td><td>${tierPill(r.tier)}</td><td class="r">${A.eloOf(r.theta)}</td><td class="r">${Math.round(r.sd * TP.ELO_PER_THETA)}</td><td class="r">${A.eloOf(r.cons)}</td>
            <td class="r">${r.n}</td><td class="r">${A.D.pVenues[r.p].size}</td><td class="r">${w}</td><td class="r">${A.pct(ft / r.n)}</td><td class="small">${A.ago(r.last)}</td></tr>`;
        }).join('')}</table></div><div class="pager">${pager(page, rows.length, per).replace('‹ Newer', '‹ Previous').replace('Older ›', 'Next ›')}</div>`;
    };
    const redo = () => { page = 0; A.save(); draw(); };
    $('#mn').addEventListener('input', e => { S.rank.minNights = +e.target.value; $('#mnv').textContent = e.target.value; redo(); });
    $('#k').addEventListener('change', e => { S.rank.k = +e.target.value; redo(); });
    $('#act').addEventListener('change', e => { S.rank.activeOnly = e.target.checked; redo(); });
    $('#pub').addEventListener('change', redo);
    $('#q').addEventListener('input', redo);
    $('#tbl').addEventListener('click', e => { if (e.target.dataset.page != null) { page = +e.target.dataset.page; draw(); } });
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
    el.innerHTML = `
      <div class="head"><div><h2>Settings</h2><div class="muted">Everything is saved in this browser. <a href="#" id="resetall">Reset everything</a></div></div></div>
      <div class="grid">
        <div class="card wide"><h3>Rating model</h3>
          <div class="muted small">Which way of rating players drives the map, the pub pages and the rankings. Every model is put on the same scale (fitted to predict the last 12 months of results), so they can be compared and blended.</div>
          <div class="scroll" style="margin-top:10px"><table class="t" id="models"><tr><th></th><th>Model</th><th class="r">Prediction score</th><th class="r">Favourite wins</th><th class="r">Favourite top 3</th></tr>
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
        <div class="card"><h3>Default money settings</h3><div class="muted small">Used for every pub you haven't set up on its own page.</div><div id="defpay" style="margin-top:10px"></div></div>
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
      if (!confirm('Reset all settings (not your pub notes)?')) return;
      try { localStorage.removeItem('toothpick-settings'); } catch (err) { /* ignore */ }
      location.reload();
    });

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
      Redtooth gives each player a new id at every pub, so the same name at pubs within 10 miles is treated as the same person. Names are encrypted in the public site; use “Show names” with the password.</p>
      <h3>Points and places</h3>
      <p>1st to 8th get 100, 80, 70, 60, 50, 40, 30, 20 points; everyone else gets 10, however many played. So for the top 8 we know the exact order; the 10-pointers are tied. Where a single finishing place is needed, a 10-pointer counts as finishing midway between 9th and last (19.5th of 30, 10.5th of 12), so a 10 in a big field counts as a worse result than in a small one. The rating models never need this: they treat the 10-pointers as “lost to the top 8, order unknown”.</p>
      <h3>Rating players</h3>
      <p>Every model rates each player from who they finished above and below, so beating strong players counts for more than beating weak ones, and a player who only ever plays the same few locals can’t build up an inflated rating: their rating is only as certain as the links between their pub and the rest of London (players who play at more than one pub). Each pub page shows this as <b>connectedness</b>.</p>
      <p>The default model (Plackett–Luce) treats a night as repeatedly picking “who finishes next” from the players still in, with stronger players more likely to be picked. Nights fade with age (half weight after 2 years), and players with few nights are pulled toward average. Ratings are shown on an Elo-like scale where 1500 is a typical opponent and +100 means finishing ahead of an average opponent 64% of the time.</p>
      <p>Each rating comes with an uncertainty (± one standard deviation). Players with few nights, or who only play at one pub, have wide uncertainty. The rankings can rank by rating minus 1 or 2 standard deviations, so unproven players don’t top the table on a lucky run.</p>
      <p>There are ${TP.MODELS.length} models to choose from in <a href="#/model">Settings</a>, each scored on the last 12 months of results it wasn’t fitted on. Poker nights are mostly luck: the highest-rated player at the table wins ${A.pct(M.eval.fav, 1)} of the time against ${A.pct(M.eval.chance, 1)} for a random player. The edge is real but small, which is why the money estimates come with ranges.</p>
      <h3>Expected £ a night</h3>
      <p>For each pub Toothpick replays its last few seasons night by night with the people who actually turned up, adds you at your chosen standard, and plays each night out thousands of times. Each run draws every player's rating from its uncertainty. Your share of the prize pool minus your buy-in, averaged over nights, is the <b>expected £ a night</b>. The 80% range shows how sure that is.
      The default money settings (£${S.pay.buyin} buy-in, ${S.pay.payouts.join('/')}% of the pot to the top ${S.pay.payouts.length}) are placeholders: set each pub's real buy-in, payouts, house cut and added money on its page. An average player breaks even when the whole pot is paid out; a good player makes most at pubs with weak fields, which is what the map shows.</p>
      <p>The simulation also plays out the season league table, giving your <b>chance of qualifying</b> (top 3 of the season). If qualifying is worth money to you (e.g. a regional final), set its value and it is added to the expected £.</p>
      <h3>Pub measures</h3>
      <ul>
        <li><b>Average opponent</b>: mean rating of the players you'd sit with (last ${S.windowYears} years).</li>
        <li><b>Connectedness</b>: share of seats taken by players who also play elsewhere. Low means the pub is an island: its players' ratings mostly come from playing each other.</li>
        <li><b>Churn</b>: share of a season's regulars who don't return the next season. <b>Regulars' share</b>: seats taken by people who play at least half the nights.</li>
        <li><b>Polarity</b>: how much more players' average results differ than pure luck would produce (×1 = all luck). High means the same people keep winning and the same people keep losing.</li>
        <li><b>Is it getting easier?</b>: each year replayed with today's ratings: your expected £, the average opponent, and turnout.</li>
      </ul>
      <h3>Limitations</h3>
      <p>Players are matched across pubs by name, so two people with the same name near each other are merged, and nicknames aren't linked. Buy-ins and payouts aren't in Redtooth's data, so the money estimates are only as good as the pub settings you enter. Seasons with few nights and pubs with little history give rough numbers; look for the “limited data” tag.</p>
    </div>`;
  };
})();
