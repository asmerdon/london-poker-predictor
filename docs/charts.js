/* Small SVG charts: line (with optional uncertainty band and dots) and bars.
   Every chart has a hover tooltip; values are in the tooltip, not on marks. */
(function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const tip = () => document.getElementById('tip');

  function el(name, attrs, parent) {
    const e = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
  }

  function niceTicks(lo, hi, n) {
    if (!(hi > lo)) { hi = lo + 1; }
    const step0 = (hi - lo) / n, mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= step0) || 10 * mag;
    const out = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(10));
    return out;
  }

  function showTip(html, ev) {
    const t = tip();
    t.innerHTML = html;
    t.style.display = 'block';
    const w = t.offsetWidth, x = ev.clientX + 14, y = ev.clientY - 10;
    t.style.left = (x + w > window.innerWidth - 8 ? ev.clientX - w - 14 : x) + 'px';
    t.style.top = Math.max(8, y - t.offsetHeight) + 'px';
  }
  function hideTip() { tip().style.display = 'none'; }

  /* opts: {line:[{x,y,lo?,hi?,tip?}], dots:[{x,y}], marks:[{x,tip}], xFmt, yFmt, height, zero, yMin, yMax}
     marks: flagged vertical lines (e.g. a regional final win), with their own tooltip. */
  function line(host, opts) {
    host.innerHTML = '';
    host.classList.add('chart');
    const W = Math.max(260, host.clientWidth || 600), H = opts.height || 180;
    const m = { l: 46, r: 12, t: opts.marks && opts.marks.length ? 18 : 10, b: 24 };
    const pts = opts.line || [], dots = opts.dots || [];
    const marks = opts.marks || [];
    const xs = pts.map(p => p.x).concat(dots.map(p => p.x), marks.map(p => p.x));
    const ys = pts.flatMap(p => [p.y, p.lo ?? p.y, p.hi ?? p.y]).concat(dots.map(p => p.y));
    if (!xs.length) { host.innerHTML = '<div class="muted small">No data</div>'; return; }
    let x0 = Math.min(...xs), x1 = Math.max(...xs);
    if (x1 === x0) { x0 -= 0.5; x1 += 0.5; }
    let y0 = opts.yMin ?? Math.min(...ys), y1 = opts.yMax ?? Math.max(...ys);
    if (opts.zero) { y0 = Math.min(y0, 0); y1 = Math.max(y1, 0); }
    const pad = (y1 - y0) * 0.08 || 1;
    if (opts.yMin == null) y0 -= pad;
    if (opts.yMax == null) y1 += pad;
    const X = x => m.l + (x - x0) / (x1 - x0) * (W - m.l - m.r);
    const Y = y => m.t + (1 - (y - y0) / (y1 - y0)) * (H - m.t - m.b);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': opts.label || 'chart' }, host);
    const g = el('g', { class: 'grid' }, svg), ax = el('g', { class: 'axis' }, svg);
    for (const v of niceTicks(y0, y1, 4)) {
      el('line', { x1: m.l, x2: W - m.r, y1: Y(v), y2: Y(v) }, g);
      el('text', { x: m.l - 6, y: Y(v) + 4, 'text-anchor': 'end' }, ax).textContent = (opts.yFmt || String)(v);
    }
    const xt = opts.xTicks || niceTicks(x0, x1, Math.max(2, Math.floor(W / 90)));
    for (const v of xt) if (v >= x0 && v <= x1)
      el('text', { x: X(v), y: H - 6, 'text-anchor': 'middle' }, ax).textContent = (opts.xFmt || String)(v);
    if (opts.zero) el('line', { class: 'zero', x1: m.l, x2: W - m.r, y1: Y(0), y2: Y(0) }, svg);
    if (pts.some(p => p.lo != null)) {
      const top = pts.map(p => `${X(p.x)},${Y(p.hi)}`), bot = pts.slice().reverse().map(p => `${X(p.x)},${Y(p.lo)}`);
      el('polygon', { class: 'band', points: top.concat(bot).join(' ') }, svg);
    }
    for (const d of dots) el('circle', { class: 'pt', cx: X(d.x), cy: Y(d.y), r: 3 }, svg);
    if (pts.length) el('path', { class: 'line', d: 'M' + pts.map(p => `${X(p.x)},${Y(p.y)}`).join('L') }, svg);
    if (pts.length === 1) el('circle', { class: 'hl', cx: X(pts[0].x), cy: Y(pts[0].y), r: 4 }, svg);
    // Hover: nearest point on the line.
    const cross = el('line', { class: 'cross', y1: m.t, y2: H - m.b, visibility: 'hidden' }, svg);
    const hl = el('circle', { class: 'hl', r: 4.5, visibility: 'hidden' }, svg);
    const hit = el('rect', { x: m.l, y: 0, width: W - m.l - m.r, height: H, fill: 'transparent' }, svg);
    const src = pts.length ? pts : dots;
    hit.addEventListener('mousemove', ev => {
      const r = svg.getBoundingClientRect(), mx = (ev.clientX - r.left) * W / r.width;
      let best = src[0];
      for (const p of src) if (Math.abs(X(p.x) - mx) < Math.abs(X(best.x) - mx)) best = p;
      cross.setAttribute('x1', X(best.x)); cross.setAttribute('x2', X(best.x)); cross.setAttribute('visibility', 'visible');
      hl.setAttribute('cx', X(best.x)); hl.setAttribute('cy', Y(best.y)); hl.setAttribute('visibility', 'visible');
      showTip(best.tip || `${(opts.xFmt || String)(best.x)}: <b>${(opts.yFmt || String)(best.y)}</b>`, ev);
    });
    hit.addEventListener('mouseleave', () => { cross.setAttribute('visibility', 'hidden'); hl.setAttribute('visibility', 'hidden'); hideTip(); });
    for (const mk of marks) {   // drawn over the hover area so the flags get their own tooltip
      const x = X(mk.x), gm = el('g', { class: 'mark' }, svg);
      el('line', { x1: x, x2: x, y1: m.t + 4, y2: H - m.b }, gm);
      el('path', { class: 'flag', d: `M${x},${m.t + 4}V${m.t - 6}L${x + 11},${m.t - 1}L${x},${m.t + 4}Z` }, gm);
      el('rect', { x: x - 6, y: 0, width: 18, height: H - m.b, fill: 'transparent' }, gm);
      gm.addEventListener('mousemove', ev => showTip(mk.tip, ev));
      gm.addEventListener('mouseleave', hideTip);
    }
  }

  /* opts: {data:[{label, value, tip?}], yFmt, height} */
  function bars(host, opts) {
    host.innerHTML = '';
    host.classList.add('chart');
    const W = Math.max(240, host.clientWidth || 500), H = opts.height || 150;
    const m = { l: 40, r: 6, t: 8, b: 22 };
    const data = opts.data;
    const y1 = Math.max(...data.map(d => d.value), 1e-9) * 1.08;
    const bw = (W - m.l - m.r) / data.length;
    const Y = y => m.t + (1 - y / y1) * (H - m.t - m.b);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': opts.label || 'bar chart' }, host);
    const g = el('g', { class: 'grid' }, svg), ax = el('g', { class: 'axis' }, svg);
    for (const v of niceTicks(0, y1, 3)) {
      el('line', { x1: m.l, x2: W - m.r, y1: Y(v), y2: Y(v) }, g);
      el('text', { x: m.l - 6, y: Y(v) + 4, 'text-anchor': 'end' }, ax).textContent = (opts.yFmt || String)(v);
    }
    data.forEach((d, i) => {
      const x = m.l + i * bw + 1, w = Math.max(1, bw - 2), y = Y(d.value), h = H - m.b - y;
      const r = Math.min(4, w / 2, h);
      el('path', { class: 'bar', d: `M${x},${H - m.b}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${H - m.b}Z` }, svg);
      el('text', { x: x + w / 2, y: H - 6, 'text-anchor': 'middle' }, ax).textContent = d.label;
      const hit = el('rect', { x: m.l + i * bw, y: m.t, width: bw, height: H - m.t - m.b, fill: 'transparent' }, svg);
      hit.addEventListener('mousemove', ev => showTip(d.tip || `${d.label}: <b>${(opts.yFmt || String)(d.value)}</b>`, ev));
      hit.addEventListener('mouseleave', hideTip);
    });
  }

  window.Charts = { line, bars, hideTip };
})();
