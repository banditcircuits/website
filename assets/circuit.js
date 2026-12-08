/* Bandit Circuits: circuit layer.
 *
 * Markup hooks (all optional):
 *   data-tap             fed from the main signal trace (the spine) on the left
 *   id + data-link=ID    fed pin-to-pin from element ID
 *   data-pair            that link is a differential pair (D+ / D-)
 *   data-oneway="D1"     that link runs through a diode: one direction only
 *   data-match="group"   right-side outputs of a group, length-matched into one receiver
 *   data-led             right-side output drives a status LED
 *   data-seq             container whose parts must all light before the page scrolls on
 *   .ic                  card drawn as a leaded IC (first lead is pin 1)
 *
 * The signal follows the reader both ways: scroll down and it advances,
 * scroll up and it falls back, un-lighting everything past it.
 * Same-site links open through a via. Honors prefers-reduced-motion.
 */
(() => {
  const root = document.documentElement;
  const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const NS = 'http://www.w3.org/2000/svg';
  const VIA_NAV_MS = 1550;

  // Arriving through a via: cover the page before first paint; CSS opens it.
  try {
    if (sessionStorage.getItem('bc-via')) {
      sessionStorage.removeItem('bc-via');
      if (!RM) { root.classList.add('via-in'); setTimeout(() => root.classList.remove('via-in'), 1100); }
    }
  } catch (e) {}
  addEventListener('pageshow', e => {
    if (e.persisted) document.querySelectorAll('.via-layer,.via-ring').forEach(n => n.remove());
  });

  document.addEventListener('DOMContentLoaded', () => { viaLinks(); boardPackets(); circuit(); });

  /* ================= via transition ================= */
  function viaLinks() {
    document.addEventListener('click', e => {
      const a = e.target.closest('a[href]');
      if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      if (a.target && a.target !== '_self') return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin || !/^https?:$/.test(url.protocol)) return;
      if (url.pathname === location.pathname) return;
      if (RM) return;
      e.preventDefault();
      let x = e.clientX, y = e.clientY;
      if (!e.detail) { const r = a.getBoundingClientRect(); x = r.left + r.width / 2; y = r.top + r.height / 2; }
      const name = (a.dataset.layer || a.querySelector('h3')?.textContent || a.textContent).trim().replace(/\s+/g, ' ');
      const layer = el('div', 'via-layer');
      layer.style.setProperty('--x', x + 'px');
      layer.style.setProperty('--y', y + 'px');
      layer.innerHTML = `<span class="via-drill" style="left:${x}px;top:${y}px"></span><span class="via-tag">L2 · ${esc(name.slice(0, 48))}</span>`;
      const ring = el('div', 'via-ring');
      ring.style.left = x + 'px'; ring.style.top = y + 'px';
      document.body.append(layer, ring);
      try { sessionStorage.setItem('bc-via', '1'); } catch (err) {}
      setTimeout(() => { location.href = url.href; }, VIA_NAV_MS);
    });
  }

  /* ================= hero board ================= */
  function boardPackets() {
    if (RM) return;
    document.querySelectorAll('svg.traces path.t').forEach((p, i) => {
      const L = p.getTotalLength();
      const k = p.cloneNode();
      k.removeAttribute('class');
      k.style.cssText = 'fill:none;stroke:#e9f9ff;stroke-width:3.5;stroke-linecap:round';
      p.after(k);
      k.style.strokeDasharray = `9 ${L + 20}`;
      k.animate([{ strokeDashoffset: 9 }, { strokeDashoffset: -L }],
        { duration: Math.max(700, L * 7), iterations: Infinity, delay: Math.random() * 1500, endDelay: 900 + (i % 4) * 300 });
    });
  }

  /* ================= page circuit ================= */
  function circuit() {
    const wrap = document.querySelector('main .wrap') || document.querySelector('.wrap');
    if (!wrap) return;
    root.classList.add('circuit-on');

    let taps = [...document.querySelectorAll('[data-tap]')];
    if (!taps.length) {
      taps = [...document.querySelectorAll('main .head .label, footer .label')];
      taps.forEach(t => t.setAttribute('data-tap', ''));
    }

    const svg = node('svg', { class: 'circuit', 'aria-hidden': 'true' });
    document.body.append(svg);

    let G = null, nodes = [], cur = 0, target = 0, lastT = 0, down = true, raf = 0, lastFrame = 0;
    const lock = { on: false, done: false, t: 0 };

    // Input is held while a sequence runs; programmatic scrolling still works.
    const KEYS = new Set([' ', 'PageDown', 'PageUp', 'ArrowDown', 'ArrowUp', 'Home', 'End']);
    const hold = e => { if (lock.on && (e.type !== 'keydown' || KEYS.has(e.key))) e.preventDefault(); };
    addEventListener('wheel', hold, { passive: false });
    addEventListener('touchmove', hold, { passive: false });
    addEventListener('keydown', hold);

    /* ---------- build the whole layer from the current layout ---------- */
    function build() {
      nodes.forEach(n => n.pk.forEach(k => k.anim?.cancel()));
      nodes = [];
      svg.style.height = '0px';
      const W = root.clientWidth, H = root.scrollHeight;
      attr(svg, { width: W, height: H, viewBox: `0 0 ${W} ${H}` });
      svg.style.height = H + 'px';
      svg.innerHTML = '';
      const layer = c => { const g = node('g', c ? { class: c } : {}); svg.append(g); return g; };
      const g = { defs: layer(), silk: layer('silk'), amb: layer(), base: layer(), live: layer(), pkt: layer(), top: layer() };

      const cs = getComputedStyle(wrap), wr = wrap.getBoundingClientRect();
      const cl = wr.left + parseFloat(cs.paddingLeft) + scrollX;
      const cr = wr.right - parseFloat(cs.paddingRight) + scrollX;
      const spine = cl >= 100;
      G = { W, H, cl, cr, spine, sx: Math.round(cl - 44), g, occ: [], byEl: new Map(), sp: null, seq: null, rnd: mulberry32(1006) };

      const tapInfo = taps.map(t => ({ el: t, a: anchorIn(t) })).filter(t => t.a).sort((p, q) => p.a.y - q.a.y);
      if (spine && tapInfo.length) buildSpine(tapInfo);
      else tapInfo.forEach(t => addNode({ el: t.el, y: t.a.y - 60 }));
      buildLinks();
      if (spine) { buildMatch(); buildLed(); buildUart(); buildPinParts(); buildSatellites(tapInfo); buildPinVias(); silkscreen(); fences(); }
      buildSeq();

      // Settle to where the reader already is, without replaying animations.
      readTarget(); cur = target;
      drawSpine();
      for (const n of nodes) if (want(n)) finish(n, true);
      if (G.seq && G.seq.first.state === 'on') lock.done = true;
      kick();
    }

    /* ---------- spine: the main signal down the left side ---------- */
    function buildSpine(tapInfo) {
      const { sx, g } = G;
      const hero = document.querySelector('header');
      const y0 = hero ? pageRect(hero).b + 28 : tapInfo[0].a.y - 120;
      const yEnd = tapInfo[tapInfo.length - 1].a.y + 26;
      const d = `M${sx} ${y0} V${yEnd}`, L = yEnd - y0;
      g.base.append(node('path', { class: 'base', d }));
      const halo = node('path', { class: 'halo', d }), live = node('path', { class: 'live', d });
      halo.style.strokeDasharray = live.style.strokeDasharray = `${L} ${L + 10}`;
      g.live.append(halo, live);
      // data stream running inside the lit part
      g.defs.innerHTML = `<clipPath id="bc-clip"><rect x="${sx - 12}" y="${y0}" width="24" height="0"/></clipPath>`;
      const clip = g.defs.querySelector('rect');
      const stream = node('path', { class: 'stream', d, 'clip-path': 'url(#bc-clip)' });
      g.pkt.append(stream);
      if (!RM) stream.animate([{ strokeDashoffset: 0 }, { strokeDashoffset: -30 }], { duration: 420, iterations: Infinity });
      buildPower(sx, y0);
      const gnd = gndSym(g.top, sx, yEnd);
      const dot = node('g', { class: 'head-dot' });
      dot.innerHTML = '<circle r="13" opacity=".22"/><circle r="5"/>';
      g.top.append(dot);
      G.sp = { y0, yEnd, L, live, halo, clip, dot, gnd };
      occupy(sx - 2, y0 - 10, sx + 12, yEnd + 20);

      for (const { el: t, a } of tapInfo) {
        const jy = a.y - 16;
        const n = addNode({ el: t, y: jy, ms: 260 });
        const dd = `M${sx} ${jy} L${sx + 16} ${a.y} H${a.x}`;
        trace(dd, n); pkt(dd, n);
        if (!t.classList.contains('ic') && !t.classList.contains('cap')) {
          const end = node('circle', { class: 'end', cx: a.x, cy: a.y, r: 5 });
          g.top.append(end); n.extras.push(end);
        }
      }
    }

    // Supply: 5 V in, LDO regulator, 3V3 out feeding the spine. Always powered.
    function buildPower(x, y) {
      const g = G.g.top;
      const rail = d => { G.g.live.append(node('path', { class: 'halo', d }), node('path', { class: 'live', d })); };
      const cap = (xc, yy, ref) => {
        rail(`M${xc} ${y} V${yy}`);
        g.append(node('rect', { class: 'lead', x: xc - 5, y: yy, width: 10, height: 5 }), node('rect', { class: 'cb', x: xc - 4.5, y: yy + 5, width: 9, height: 13 }),
          node('rect', { class: 'lead', x: xc - 5, y: yy + 18, width: 10, height: 5 }), node('path', { class: 'base', d: `M${xc} ${yy + 23} V${yy + 30}` }));
        gndSym(g, xc, yy + 30).classList.add('on');
        silkText(g, xc + 8, yy + 16, ref);
      };
      if (x < 150) {
        g.append(node('path', { class: 'sym on', d: `M${x - 9} ${y} H${x + 9}` }));
        silkText(g, x + 14, y + 4, '3V3');
        occupy(x - 12, y - 12, x + 40, y + 6);
        return;
      }
      const bx = x - 74, bw = 34, xv = bx - 36;
      rail(`M${xv} ${y - 14} V${y} H${bx - 7}`);
      rail(`M${bx + bw + 7} ${y} H${x}`);
      g.append(node('path', { class: 'sym on', d: `M${xv - 8} ${y - 14} H${xv + 8}` }));
      silkText(g, xv - 7, y - 20, '5V');
      g.append(node('rect', { class: 'ic-b', x: bx, y: y - 16, width: bw, height: 32, rx: 2 }),
        node('rect', { class: 'lead', x: bx - 7, y: y - 2, width: 7, height: 4 }), node('rect', { class: 'lead', x: bx + bw, y: y - 2, width: 7, height: 4 }),
        node('rect', { class: 'lead', x: bx + bw / 2 - 2, y: y + 16, width: 4, height: 7 }),
        node('path', { class: 'base', d: `M${bx + bw / 2} ${y + 23} V${y + 30}` }));
      gndSym(g, bx + bw / 2, y + 30).classList.add('on');
      silkText(g, bx + 6, y + 4, 'LDO');
      silkText(g, bx, y - 22, 'U21');
      silkText(g, bx + bw + 6, y - 7, '3V3');
      cap(xv + 16, y + 8, 'C1');
      cap(x - 14, y + 8, 'C2');
      occupy(xv - 12, y - 32, x + 4, y + 44);
    }

    function drawSpine() {
      const s = G.sp;
      if (!s) return;
      const len = clamp(cur - s.y0, 0, s.L);
      s.live.style.strokeDashoffset = s.halo.style.strokeDashoffset = s.L - len;
      s.clip.setAttribute('height', len);
      s.dot.setAttribute('transform', `translate(${G.sx} ${s.y0 + len})`);
      s.dot.style.opacity = len >= s.L ? 0 : 1;
      s.gnd.classList.toggle('on', len >= s.L);
    }

    /* ---------- pin-to-pin links (plain, differential, one-way) ---------- */
    function buildLinks() {
      document.querySelectorAll('[data-link]').forEach(t => {
        const src = document.getElementById(t.dataset.link), sn = src && G.byEl.get(src);
        if (!sn) return;
        const oneway = t.hasAttribute('data-oneway');
        const n = addNode({ el: t, parents: [sn], ms: oneway ? 1050 : 520, delay: oneway ? 180 : 60 });
        if (!G.spine) return;
        const p1 = pinOut(src, 0), p2 = anchorIn(t);
        if (!p1 || !p2 || p2.x <= p1.x) return;
        if (t.hasAttribute('data-pair')) {
          const x1 = p1.x, x2 = p2.x, y1 = p1.y, y2 = p2.y, q1 = pinOut(src, 1).y, q2 = (pins(t, -1)[1] || { y: y2 + 16 }).y;
          const P = `M${x1} ${y1} H${x1 + 8} L${x1 + 13} ${y1 + 5} H${x2 - 13} L${x2 - 8} ${y2} H${x2}`;
          const N = `M${x1} ${q1} H${x1 + 8} L${x1 + 13} ${q1 - 5} H${x2 - 13} L${x2 - 8} ${q2} H${x2}`;
          trace(P, n, 'thin'); trace(N, n, 'thin');
          n.sync = Math.random() * 900;
          pkt(P, n, { cls: 'thin' }); pkt(N, n, { cls: 'thin' });
          const mx = (x1 + x2) / 2;
          silkText(G.g.silk, mx - 8, y1 - 5, 'D+');
          silkText(G.g.silk, mx - 8, y1 + 30, 'D−');
        } else {
          const d = route(p1, p2);
          trace(d, n); pkt(d, n);
          if (oneway) {
            const x = (p1.x + p2.x) / 2, y = p2.y;
            const sym = node('path', { class: 'sym', d: `M${x - 7} ${y - 8} L${x + 7} ${y} L${x - 7} ${y + 8} Z M${x + 7} ${y - 8} V${y + 8}` });
            G.g.top.append(sym); n.extras.push(sym);
            silkText(G.g.top, x - 7, y - 14, t.dataset.oneway || 'D');
          }
        }
      });
    }

    /* ---------- length-matched outputs into one receiver ---------- */
    function buildMatch() {
      const group = [...document.querySelectorAll('[data-match]')];
      if (group.length !== 2 || G.W - G.cr < 186) return;
      const [A, B] = group.sort((p, q) => pageRect(p).t - pageRect(q).t);
      const nA = G.byEl.get(A), nB = G.byEl.get(B);
      if (!nA || !nB) return;
      const pa = pinOut(A, 1), pb = pinOut(B, 1);
      const x = pa.x, ya = pa.y, yb = pb.y;
      const px = Math.min(G.W - 66, x + 172);
      const yRa = yb + 74, yRb = yRa + 16;
      const dA = `M${x} ${ya} H${x + 30} L${x + 36} ${ya + 6} V${yRa - 6} L${x + 42} ${yRa} H${px - 7}`;
      const headB = `M${x} ${yb} H${x + 12} L${x + 18} ${yb + 6} V${yRb - 6} L${x + 24} ${yRb}`;
      const LA = measure(dA), LB0 = measure(headB + ` H${px - 7}`);
      const dB = headB + meander(x + 24, yRb, px - 7, LA - LB0);
      const n = addNode({ parents: [nA, nB], ms: 1100, delay: 120 });
      n.sync = 300;
      trace(dA, n, 'thin'); trace(dB, n, 'thin');
      pkt(dA, n, { cls: 'thin' }); pkt(dB, n, { cls: 'thin' });
      // receiver
      const top = yRa - 18, bot = yRb + 18, gg = G.g.top;
      gg.append(node('rect', { class: 'ic-b', x: px, y: top, width: 34, height: bot - top, rx: 2 }));
      [yRa, yRb].forEach(y => gg.append(node('rect', { class: 'lead', x: px - 7, y: y - 2, width: 7, height: 4 })));
      gg.append(node('circle', { cx: px + 7, cy: top + 7, r: 2, fill: '#3a444b' }));
      n.extras.push(silkText(gg, px, top - 8, 'U10', true));
      gg.append(node('path', { class: 'base', d: `M${px + 17} ${bot} V${bot + 14}` }));
      gndSym(gg, px + 17, bot + 14);
      silkText(G.g.silk, x + 30, yRb + 62, 'LENGTH MATCHED');
      silkText(G.g.silk, x + 30, yRb + 75, 'ΔL < 0.1 mm');
      occupy(x, ya - 10, G.W - 20, bot + 84);
    }

    /* ---------- status LED driven by the last step ---------- */
    function buildLed() {
      const t = document.querySelector('[data-led]'), tn = t && G.byEl.get(t);
      if (!tn || G.W - G.cr < 130) return;
      const p = pinOut(t, 1), x = p.x, y = p.y, g = G.g.top;
      const n = addNode({ parents: [tn], ms: 600, delay: 150 });
      trace(`M${x} ${y} H${x + 20}`, n); trace(`M${x + 48} ${y} H${x + 60}`, n); trace(`M${x + 76} ${y} H${x + 86} V${y + 14}`, n);
      pkt(`M${x} ${y} H${x + 20}`, n);
      g.append(node('rect', { class: 'lead', x: x + 18, y: y - 5, width: 8, height: 10 }), node('rect', { class: 'lead', x: x + 42, y: y - 5, width: 8, height: 10 }),
        node('rect', { class: 'rb', x: x + 24, y: y - 4.5, width: 20, height: 9 }));
      silkText(g, x + 24, y - 10, 'R20');
      const glow = node('circle', { class: 'led', cx: x + 68, cy: y, r: 16 });
      const sym = node('path', { class: 'sym', d: `M${x + 61} ${y - 8} L${x + 75} ${y} L${x + 61} ${y + 8} Z M${x + 75} ${y - 8} V${y + 8} M${x + 66} ${y - 11} l5 -7 M${x + 71} ${y - 10} l5 -7` });
      g.append(glow, sym); n.extras.push(glow, sym);
      gndSym(g, x + 86, y + 14);
      silkText(g, x + 60, y + 24, 'D3');
      silkText(g, x + 56, y - 22, 'DONE');
      occupy(x, y - 30, x + 100, y + 40);
    }

    /* ---------- contact: UART transceiver, TX/RX lines, ground ---------- */
    function buildUart() {
      const rows = document.querySelector('footer .contact .rows');
      const btn = document.querySelector('footer .contact > .btn');
      const label = document.querySelector('footer .label[data-tap]');
      const ln = label && G.byEl.get(label);
      if (!rows || !btn || !ln) return;
      const items = [...rows.children].map(pageRect).filter(Boolean);
      if (!items.length) return;
      const rr = pageRect(rows), br = pageRect(btn);
      const xs = rr.r + 14, icL = xs + 130, icR = icL + 66;
      if (br.l - icR < 90) return;
      const top = items[0].t - 6, bot = items[items.length - 1].b + 6, g = G.g.top;
      const n = addNode({ parents: [ln], ms: 700, delay: 200 });
      g.append(node('rect', { class: 'ic-b', x: icL, y: top, width: 66, height: bot - top, rx: 2 }));
      occupy(icL - 10, top - 20, icR + 10, bot + 30);
      g.append(node('circle', { cx: icL + 8, cy: top + 8, r: 2, fill: '#3a444b' }));
      const names = ['TX1', 'RX1', 'TX2', 'RX2'];
      items.forEach((r, i) => {
        const y = r.t + r.h / 2, d = `M${xs} ${y} H${icL - 8}`;
        trace(d, n, 'thin'); pkt(d, n, { rev: i % 2 === 1, cls: 'thin' });
        g.append(node('rect', { class: 'lead', x: icL - 8, y: y - 2, width: 8, height: 4 }));
        silkText(G.g.silk, xs + 44, y - 6, i % 2 ? 'RX ←' : 'TX →');
        silkText(g, icL + 6, y + 3, names[i] || 'IO');
      });
      const my = (top + bot) / 2 + 14;
      silkText(g, icR - 12, my, 'UART').setAttribute('transform', `rotate(-90 ${icR - 12} ${my})`);
      n.extras.push(silkText(g, icL, top - 8, 'U20', true));
      const by = br.t + br.h / 2, oy = clamp(by, top + 12, bot - 12);
      g.append(node('rect', { class: 'lead', x: icR, y: oy - 2, width: 8, height: 4 }));
      const out = route({ x: icR + 8, y: oy }, { x: br.l - 6, y: by });
      trace(out, n); pkt(out, n);
      g.append(node('path', { class: 'base', d: `M${icL + 33} ${bot} V${bot + 16}` }));
      gndSym(g, icL + 33, bot + 16);
    }

    /* ---------- passives on spare IC pins: decoupling caps, pull-ups, ground ---------- */
    function buildPinParts() {
      const ics = [...document.querySelectorAll('.ic')].filter(e => !e.classList.contains('dnp') && G.byEl.get(e));
      document.querySelectorAll('.ic').forEach(e => { const r = pageRect(e); if (r) occupy(r.l - 13, r.t - 24, r.r + 13, r.b + 2); });
      const num = { C: 40, R: 40 };
      let k = 0;
      for (const e of ics) {
        const n = addNode({ parents: [G.byEl.get(e)], ms: 260, delay: 90 });
        for (const d of [1, -1]) {
          const P = pins(e, d);
          if (P.length < 5) continue;
          const last = P[P.length - 1];
          gndPin(n, last.x, last.y, d);
          let i = 3, end = P.length - 2;
          while (i < end) {
            const kind = k % 3 === 1 ? 'R' : 'C';
            const b = passive(n, P[i].x, P[i].y, d, kind, num);
            if (b) { k++; while (i < end && P[i].y < b + 10) i++; } else i++;
          }
        }
      }
    }
    // Footprint dropped vertically off a pin: C goes to ground, R to a 3V3 via.
    function passive(n, x0, y, d, kind, num) {
      const xc = x0 + d * 12, ref = kind + num[kind];
      const lx = d > 0 ? xc + 9 : xc - 9 - ref.length * 6.4;
      const [x1, x2] = outside(x0, d, Math.min(xc - 11, lx), Math.max(xc + 11, lx + ref.length * 6.4)), y2 = y + 52;
      if (x1 < 30 || x2 > G.W - 30 || !isFree(x1, y - 4, x2, y2)) return 0;
      num[kind]++;
      const g = G.g.top, R = kind === 'R';
      trace(`M${x0} ${y} H${xc} V${y + 8}`, n, 'thin');
      g.append(node('rect', { class: 'lead', x: xc - 5, y: y + 8, width: 10, height: 5 }), node('rect', { class: R ? 'rb' : 'cb', x: xc - 4.5, y: y + 13, width: 9, height: 15 }),
        node('rect', { class: 'lead', x: xc - 5, y: y + 28, width: 10, height: 5 }));
      trace(`M${xc} ${y + 33} V${y + 40}`, n, 'thin');
      if (R) {
        g.append(node('circle', { class: 'tp', cx: xc, cy: y + 44, r: 4 }));
        silkText(G.g.silk, lx, y + 48, '3V3');
      } else gndSym(g, xc, y + 40);
      silkText(g, lx, y + 24, ref);
      occupy(x1, y - 4, x2, y2);
      return y2;
    }
    // Clip a part's x-extent to the outside of the IC's own lead row.
    function outside(x0, d, a, b) { return d > 0 ? [x0 + 2, Math.max(x0 + 2, b)] : [Math.min(x0 - 2, a), x0 - 2]; }
    function gndPin(n, x0, y, d) {
      const xg = x0 + d * 6, [x1, x2] = outside(x0, d, xg - 11, xg + 11);
      if (!isFree(x1, y - 3, x2, y + 20)) return;
      trace(`M${x0} ${y} H${xg} V${y + 8}`, n, 'thin');
      gndSym(G.g.top, xg, y + 8);
      occupy(x1, y - 3, x2, y + 20);
    }

    /* ---------- spare pins: short stub to a via, brightening when the IC is live ---------- */
    function buildPinVias() {
      for (const e of document.querySelectorAll('.ic')) {
        const pn = G.byEl.get(e);
        if (!pn) continue;
        const ex = [];
        for (const d of [1, -1]) pins(e, d).forEach((p, i) => {
          const L = i % 2 ? 14 : 7, [xa, xb] = outside(p.x, d, p.x + d * (L + 7), p.x + d * (L + 7));
          if (!isFree(xa, p.y - 5, xb, p.y + 5)) return;
          const st = node('path', { class: 'amb', d: `M${p.x} ${p.y} H${p.x + d * L}` });
          const v = node('circle', { class: 'av', cx: p.x + d * (L + 3), cy: p.y, r: 2.8 });
          G.g.amb.append(st, v); ex.push(st, v);
          occupy(xa, p.y - 5, xb, p.y + 5);
        });
        if (ex.length) addNode({ parents: [pn], extras: ex, ms: 0 });
      }
    }

    /* ---------- parts along the spine that belong to it ---------- */
    function buildSatellites(tapInfo) {
      const { sx, g } = G;
      if (sx < 80) return;
      const kinds = ['C', 'TP', 'TVS', 'R'];
      const num = { C: 30, TP: 1, D: 10, R: 30 };
      let last = -1e9, k = 0;
      for (const { a } of tapInfo) {
        const y = Math.round(a.y + 34);
        if (y > G.sp.yEnd - 34 || y - last < 130 || !isFree(sx - 70, y - 26, sx - 4, y + 30)) continue;
        last = y;
        const kind = kinds[k++ % kinds.length];
        const n = addNode({ y, ms: 220 });
        const gg = g.top;
        if (kind === 'TP') {
          trace(`M${sx} ${y} H${sx - 24}`, n);
          gg.append(node('circle', { class: 'tp', cx: sx - 31, cy: y, r: 6.5 }), node('circle', { cx: sx - 31, cy: y, r: 2.4, fill: 'var(--tin)' }));
          silkText(gg, sx - 40, y - 12, 'TP' + num.TP++);
        } else if (kind === 'TVS') {
          trace(`M${sx} ${y} H${sx - 22}`, n); trace(`M${sx - 38} ${y} H${sx - 50} V${y + 14}`, n);
          const sym = node('path', { class: 'sym', d: `M${sx - 22} ${y - 7} L${sx - 36} ${y} L${sx - 22} ${y + 7} Z M${sx - 38} ${y - 7} V${y + 7}` });
          gg.append(sym); n.extras.push(sym);
          gndSym(gg, sx - 50, y + 14);
          silkText(gg, sx - 40, y - 12, 'D' + num.D++);
        } else {
          const R = kind === 'R';
          trace(`M${sx} ${y} H${sx - 20}`, n);
          trace(R ? `M${sx - 48} ${y} H${sx - 58} V${y - 16}` : `M${sx - 48} ${y} H${sx - 58} V${y + 14}`, n);
          gg.append(node('rect', { class: 'lead', x: sx - 28, y: y - 5, width: 8, height: 10 }), node('rect', { class: 'lead', x: sx - 48, y: y - 5, width: 8, height: 10 }),
            node('rect', { class: R ? 'rb' : 'cb', x: sx - 42, y: y - 4.5, width: 16, height: 9 }));
          silkText(gg, sx - 44, y - 11, (R ? 'R' : 'C') + num[kind]++);
          if (R) { gg.append(node('path', { class: 'bs', d: `M${sx - 64} ${y - 16} H${sx - 52}` })); silkText(gg, sx - 68, y - 21, '3V3'); }
          else gndSym(gg, sx - 58, y + 14);
        }
        occupy(sx - 72, y - 28, sx, y + 34);
      }
    }

    /* ---------- ground-stitching via fences along the board edges ---------- */
    function fences() {
      const { W, H, rnd } = G;
      for (const x of [22, W - 22]) {
        let y = 120;
        while (y < H - 80) {
          const run = 5 + Math.floor(rnd() * 9);
          for (let i = 0; i < run && y < H - 80; i++, y += 22)
            if (isFree(x - 5, y - 5, x + 5, y + 5)) G.g.silk.append(node('circle', { class: 'bv', cx: x, cy: y, r: 3.5 }));
          y += 22 * (6 + Math.floor(rnd() * 14));
        }
      }
    }

    /* ---------- silkscreen: board markings in the margins ---------- */
    function silkscreen() {
      const { W, H, sx, cr, rnd } = G;
      const zones = [[36, sx - 22], [cr + 24, W - 36]].filter(([a, b]) => b - a >= 30);
      const vtext = s => {
        const h = s.length * 6.4 + 4;
        return { w: 12, h, draw: (x, y) => `<text class="silk-t" transform="translate(${x + 9} ${y + h}) rotate(-90)">${s}</text>` };
      };
      const items = [
        { w: 24, h: 24, draw: (x, y) => `<circle cx="${x + 12}" cy="${y + 12}" r="3.6" fill="var(--tin)"/><circle class="bs" cx="${x + 12}" cy="${y + 12}" r="10"/>` },
        vtext('BANDIT CIRCUITS'), vtext('BC-PCB-001 REV A'), vtext('MADE IN LOS ANGELES'), vtext('ASSEMBLED + INSPECTED BY HAND'),
        vtext('L1 TOP · 1 OZ CU · ENIG'), vtext('94V-0  RoHS'),
        { w: 46, h: 18, draw: (x, y) => `<rect class="bs" x="${x}" y="${y}" width="46" height="18"/><text class="silk-t" x="${x + 7}" y="${y + 12.5}">REV A</text>` },
        { w: 52, h: 30, draw: (x, y) => `<text class="silk-t" x="${x}" y="${y + 9}">YYWW</text><rect class="bs" x="${x}" y="${y + 13}" width="52" height="17"/><text class="silk-t" x="${x + 12}" y="${y + 25}">2649</text>` },
        { w: 16, h: 16, draw: (x, y) => `<path class="bs" d="M${x} ${y + 16} V${y} H${x + 16}"/>` },
        { w: 26, h: 24, draw: (x, y) => `<path class="bs" d="M${x + 13} ${y} L${x + 26} ${y + 22} H${x} Z"/><text class="silk-t" x="${x + 10.5}" y="${y + 19}">!</text>` },
        { w: 28, h: 28, draw: (x, y) => `<rect class="bs" x="${x}" y="${y}" width="28" height="28" rx="5"/><path class="bs" d="M${x + 9} ${y + 21} V${y + 7} h6 a3.5 3.5 0 0 1 0 7 h-6 m6 0 h1 a3.5 3.5 0 0 1 0 7 h-7"/>` },
      ];
      let out = '';
      for (const [a, b] of zones) {
        let y = 150 + rnd() * 120;
        while (y < H - 120) {
          const it = items[Math.floor(rnd() * items.length)];
          if (it.w <= b - a) {
            const x = Math.round(a + rnd() * (b - a - it.w));
            if (isFree(x - 6, y - 6, x + it.w + 6, y + it.h + 6)) {
              out += it.draw(x, Math.round(y)); occupy(x, y, x + it.w, y + it.h);
              y += it.h + 110 + rnd() * 200; continue;
            }
          }
          y += 40;
        }
      }
      G.g.silk.insertAdjacentHTML('beforeend', out);
    }

    /* ---------- sequence: hold scrolling until every part has lit ---------- */
    function buildSeq() {
      const box = document.querySelector('[data-seq]');
      if (!box || !G.spine || RM) return;
      const all = nodes.filter(n => n.el && box.contains(n.el));
      const first = all.find(n => !n.parents.length);
      const extra = nodes.filter(n => !n.el && n.parents.length && n.parents.every(p => all.includes(p)));
      if (first) G.seq = { box, first, all: all.concat(extra) };
    }

    /* ---------- node state machine ---------- */
    function addNode(o) {
      const n = Object.assign({ el: null, y: null, parents: [], paths: [], pk: [], extras: [], ms: 300, delay: 0, state: 'off', anims: [], sync: null }, o);
      nodes.push(n);
      if (n.el) G.byEl.set(n.el, n);
      return n;
    }
    function want(n) { return n.parents.length ? n.parents.every(p => p.state === 'on') : cur >= n.y; }

    function start(n) {
      n.state = 'drawing';
      if (RM || !n.paths.length) return finish(n);
      n.anims = n.paths.map(({ p, L }) => p.animate([{ strokeDashoffset: L }, { strokeDashoffset: 0 }],
        { duration: n.ms, delay: n.delay, easing: 'cubic-bezier(.5,0,.4,1)', fill: 'forwards' }));
      n.anims[0].onfinish = () => { if (n.state === 'drawing') finish(n); };
    }
    function finish(n, instant) {
      n.anims.forEach(a => a.cancel()); n.anims = [];
      n.paths.forEach(({ p }) => { p.style.strokeDashoffset = 0; });
      n.state = 'on';
      n.el?.classList.add('live');
      n.extras.forEach(x => x.classList.add('on'));
      if (!RM) {
        const synced = n.sync != null;
        const dur = Math.max(800, Math.max(0, ...n.pk.map(k => k.L)) * 6);
        n.pk.forEach(k => {
          k.p.style.visibility = 'visible';
          const kf = [{ strokeDashoffset: 9 }, { strokeDashoffset: -k.L }];
          k.anim = k.p.animate(k.rev ? kf.reverse() : kf, {
            duration: synced ? dur : Math.max(700, k.L * 6), iterations: Infinity,
            delay: synced ? n.sync : Math.random() * 1400, endDelay: synced ? 900 : 900 + Math.random() * 900,
          });
        });
      }
      if (!instant) kick();
    }
    function stop(n) {
      const was = n.state;
      n.state = 'off';
      n.anims.forEach(a => a.cancel()); n.anims = [];
      n.paths.forEach(({ p, L }) => {
        p.style.strokeDashoffset = L;
        if (was === 'on' && !RM) p.animate([{ strokeDashoffset: 0 }, { strokeDashoffset: L }], { duration: 220, easing: 'ease-in' });
      });
      n.el?.classList.remove('live');
      n.extras.forEach(x => x.classList.remove('on'));
      n.pk.forEach(k => { k.anim?.cancel(); k.anim = null; k.p.style.visibility = 'hidden'; });
    }

    function trace(d, n, cls = '') {
      const { g } = G;
      const c = s => (s + ' ' + cls).trim();
      g.base.append(node('path', { class: c('base'), d }));
      const halo = node('path', { class: c('halo'), d }), live = node('path', { class: c('live'), d });
      const L = measure(d), bb = scratch.getBBox();
      occupy(bb.x - 2, bb.y - 2, bb.x + bb.width + 2, bb.y + bb.height + 2);
      for (const q of [halo, live]) { q.style.strokeDasharray = `${L} ${L + 10}`; q.style.strokeDashoffset = L; }
      g.live.append(halo, live);
      n.paths.push({ p: live, L }, { p: halo, L });
    }
    function pkt(d, n, o = {}) {
      const p = node('path', { class: ('pkt ' + (o.cls || '')).trim(), d });
      const L = measure(d);
      p.style.strokeDasharray = `9 ${L + 40}`;
      p.style.visibility = 'hidden';
      G.g.pkt.append(p);
      n.pk.push({ p, L, rev: !!o.rev });
    }

    /* ---------- scroll + frame loop ---------- */
    function readTarget() {
      const atEnd = scrollY + innerHeight >= root.scrollHeight - 4;
      target = atEnd ? root.scrollHeight + 200 : scrollY + innerHeight * 0.68;
      down = target >= lastT; lastT = target;
    }
    function frame() {
      raf = 0; lastFrame = performance.now();
      const d = target - cur;
      if (RM || !G.spine || Math.abs(d) < 2) cur = target;
      else cur += Math.sign(d) * Math.max(2, Math.min(Math.abs(d) * 0.14, 34));
      drawSpine();
      for (const n of nodes) {
        const w = want(n);
        if (w && n.state === 'off') start(n);
        else if (!w && n.state !== 'off') stop(n);
      }
      const s = G.seq;
      if (s) {
        if (s.first.state === 'off') lock.done = false;
        else if (!lock.on && !lock.done) {
          const r = s.box.getBoundingClientRect();
          if (!down || r.top < 0 || r.top > innerHeight) lock.done = true;
          else { lock.on = true; lock.t = performance.now(); scrollTo({ top: scrollY + r.top - innerHeight * 0.36, behavior: 'smooth' }); }
        }
        if (lock.on && (s.all.every(n => n.state === 'on') || performance.now() - lock.t > 8000)) { lock.on = false; lock.done = true; }
      }
      if (cur !== target || lock.on || nodes.some(n => n.state === 'drawing')) raf = requestAnimationFrame(frame);
    }
    function kick() {
      readTarget();
      // a frame request that never ran (throttled tab, dropped frame) must not freeze the signal
      if (raf && performance.now() - lastFrame > 300) { cancelAnimationFrame(raf); raf = 0; }
      if (!raf) raf = requestAnimationFrame(frame);
    }
    addEventListener('scroll', kick, { passive: true });

    let tm = 0;
    const rebuild = () => { clearTimeout(tm); tm = setTimeout(build, 140); };
    addEventListener('resize', rebuild);
    addEventListener('load', rebuild);
    document.fonts?.ready.then(rebuild);
    if ('ResizeObserver' in window) new ResizeObserver(rebuild).observe(document.body);
    build();

    /* ---------- helpers that draw into the current build ---------- */
    function occupy(x1, y1, x2, y2) { G.occ.push([x1, y1, x2, y2]); }
    function isFree(x1, y1, x2, y2) { return G.occ.every(([a, b, c, d]) => x2 < a || x1 > c || y2 < b || y1 > d); }
    function silkText(g, x, y, s, lightable) {
      const t = node('text', { class: 'silk-t' + (lightable ? ' refl' : ''), x, y });
      t.textContent = s; g.append(t); return t;
    }
    function gndSym(g, x, y) {
      const p = node('path', { class: 'sym gnd', d: `M${x - 10} ${y} H${x + 10} M${x - 6} ${y + 5} H${x + 6} M${x - 2} ${y + 10} H${x + 2}` });
      g.append(p); return p;
    }
  }

  /* ================= geometry ================= */
  function pageRect(e) {
    const r = e.getBoundingClientRect();
    if (!r.width && !r.height) return null;
    return { l: r.left + scrollX, r: r.right + scrollX, t: r.top + scrollY, b: r.bottom + scrollY, h: r.height };
  }
  // Lead centres as circuit.css draws them: 6px leads on a 16px tile, spaced to fill.
  function pins(e, side) {
    const r = pageRect(e);
    if (!r) return [];
    const A = r.h - 2 - 36, n = Math.floor(A / 16), gap = n > 1 ? (A - n * 16) / (n - 1) : 0;
    return Array.from({ length: n }, (_, i) => ({ x: side > 0 ? r.r + 12 : r.l - 12, y: r.t + 22 + i * (16 + gap) }));
  }
  function anchorIn(e) {
    const r = pageRect(e);
    if (!r) return null;
    if (e.classList.contains('ic')) return pins(e, -1)[0] || { x: r.l - 12, y: r.t + 22 };
    if (e.classList.contains('cap')) return { x: r.l - 16, y: r.t + 32.5 };
    return { x: r.l - 12, y: r.t + r.h / 2 };
  }
  function pinOut(e, k = 0) {
    const r = pageRect(e);
    return r && (pins(e, 1)[k] || { x: r.r + 12, y: r.t + 22 + 16 * k });
  }
  function route(p1, p2) {
    const dy = p2.y - p1.y;
    if (Math.abs(dy) < 2) return `M${p1.x} ${p1.y} H${p2.x}`;
    const mx = (p1.x + p2.x) / 2, h = Math.abs(dy) / 2;
    return `M${p1.x} ${p1.y} H${mx - h} L${mx + h} ${p2.y} H${p2.x}`;
  }
  // Accordion meander from x0 to x1 at height y that adds dL of length.
  function meander(x0, y, x1, dL) {
    const pitch = 12, w = 6, n = Math.max(1, Math.floor((x1 - x0 - 16) / pitch));
    const h = Math.max(0, Math.min(70, dL / (2 * n)));
    let x = x0 + 8, d = ` H${x}`;
    for (let i = 0; i < n; i++) { d += ` V${y + h} H${x + w} V${y} H${x + pitch}`; x += pitch; }
    return d + ` H${x1}`;
  }
  let scratch = null;
  function measure(d) {
    if (!scratch) {
      const s = node('svg', { width: 0, height: 0, style: 'position:absolute;width:0;height:0;overflow:hidden', 'aria-hidden': 'true' });
      scratch = node('path', {});
      s.append(scratch); document.body.append(s);
    }
    scratch.setAttribute('d', d);
    return scratch.getTotalLength();
  }

  /* ================= utilities ================= */
  function node(tag, attrs) { const n = document.createElementNS(NS, tag); attr(n, attrs); return n; }
  function attr(n, attrs) { for (const k in attrs) n.setAttribute(k, attrs[k]); }
  function el(tag, cls) { const n = document.createElement(tag); n.className = cls; return n; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function esc(s) { return s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
  function mulberry32(a) {
    return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }
})();
