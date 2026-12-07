/* K-AD PD 스테이지 런타임
 *
 * 영상 한 편은 HTML 한 장이다. 디자인(구성·타이포·모션)은 그 HTML/CSS 가 정하고,
 * 이 런타임은 "지금이 몇 초인가"만 책임진다: 장면 순서, 녹화 화면 재생(확대·커서),
 * 자막 타이밍, CSS 애니메이션을 정확한 시각으로 옮기기. 그래서 한 프레임씩 찍어도 결과가 늘 같다.
 */
(function () {
  'use strict';
  const Q = new URLSearchParams(location.search);
  const FORMATS = { '16:9': [1920, 1080], '9:16': [1080, 1920], '1:1': [1080, 1080], '4:5': [1080, 1350] };
  // 화면 가장자리에서 비워 둘 곳(위, 아래, 옆 %). 릴스·쇼츠는 위아래를 앱 버튼이 덮는다.
  const SAFE = { '16:9': [5, 5, 4], '9:16': [10, 17, 6], '1:1': [5, 5, 5], '4:5': [5, 5, 5] };
  const format = FORMATS[Q.get('format')] ? Q.get('format') : '16:9';
  const RENDER = Q.get('render') === '1';
  const [W, H] = FORMATS[format];
  const MIN_CAP = 1.9; // 자막 하나가 머무는 최소 시간(초)
  const HZ = 60;

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const ease = (p) => { p = clamp(p, 0, 1); return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2; };
  const easeOut = (p) => 1 - Math.pow(1 - clamp(p, 0, 1), 3);
  const num = (v, d) => (v == null || v === '' || isNaN(+v) ? d : +v);
  const capNeed = (text) => Math.max(MIN_CAP, 0.9 + 0.085 * (text || '').replace(/\s/g, '').length);

  const KAD = (window.KAD = { format, W, H, duration: 0, scenes: [], texts: [], render: RENDER, _hooks: [], ease, easeOut, clamp });
  KAD.onFrame = (fn) => KAD._hooks.push(fn);
  // 장면별 프레임 훅: KAD.scene('id').onFrame((t, scene) => {…}). 런타임 준비 전에 불러도 된다.
  KAD._pending = {};
  KAD.scene = (id) => ({ onFrame: (fn) => { (KAD._pending[id] = KAD._pending[id] || []).push(fn); } });

  // ── 시간 늘이기·줄이기: 화면 동작은 빠르게, 자막은 읽을 만큼 머물게 ──
  class Warp {
    constructor(r0, r1, ranges, speed, fast, caps, tail) {
      const pts = new Set([r0, r1]);
      for (const r of ranges) { pts.add(clamp(r.t0, r0, r1)); pts.add(clamp(r.t1, r0, r1)); }
      for (const c of caps) pts.add(clamp(c.t, r0, r1));
      const p = [...pts].sort((a, b) => a - b);
      const pieces = [];
      for (let i = 0; i + 1 < p.length; i++) {
        const a = p[i], b = p[i + 1];
        if (b - a < 1e-6) continue;
        const mid = (a + b) / 2;
        const sp = ranges.some((r) => r.t0 <= mid && mid < r.t1) ? fast : speed;
        pieces.push([a, b, (b - a) / sp]);
      }
      const bounds = caps.map((c) => c.t).concat([r1]);
      caps.forEach((c, i) => {
        const a = clamp(c.t, r0, r1), b = clamp(bounds[i + 1], r0, r1);
        let have = 0;
        for (const q of pieces) if (q[1] > q[0] && q[0] >= a - 1e-6 && q[1] <= b + 1e-6) have += q[2];
        if (have < c.need) { // 자막이 너무 빨리 지나가면 화면을 잠깐 멈춰 채운다
          let idx = pieces.findIndex((q) => q[0] >= b - 1e-6);
          if (idx < 0) idx = pieces.length;
          pieces.splice(idx, 0, [b, b, c.need - have]);
        }
      });
      if (tail > 0) pieces.push([r1, r1, tail]);
      if (!pieces.length) pieces.push([r0, r0, 0.5]);
      this.pieces = pieces;
      this.starts = [];
      let t = 0;
      for (const q of pieces) { this.starts.push(t); t += q[2]; }
      this.duration = t;
    }
    recAt(out) {
      let i = this.starts.length - 1;
      while (i > 0 && this.starts[i] > out) i--;
      const [a, b, d] = this.pieces[i];
      return a + (b - a) * (d > 0 ? clamp((out - this.starts[i]) / d, 0, 1) : 0);
    }
    outAt(rec, afterHold) {
      const P = this.pieces;
      for (let i = 0; i < P.length; i++) {
        const [a, b, d] = P[i];
        if (b > a && a - 1e-6 <= rec && rec <= b + 1e-6 && (afterHold || rec < b - 1e-6 || i === P.length - 1)) return this.starts[i] + ((rec - a) / (b - a)) * d;
      }
      for (let i = 0; i < P.length; i++) if (P[i][0] >= rec - 1e-6) return this.starts[i];
      return this.duration;
    }
  }

  // ── 녹화 화면 <kad-screen> ────────────────────────────────────────
  const CURSOR_SVG = '<svg viewBox="0 0 28 36" xmlns="http://www.w3.org/2000/svg"><path d="M3 2.5v25.2l6.9-5.9 4.5 10.9 4.6-1.9-4.5-10.7h9.2z" fill="#111318" stroke="#fff" stroke-width="2.2" stroke-linejoin="round"/></svg>';

  class Screen {
    constructor(el) { this.el = el; this.sync = null; }
    srcFor() {
      const key = 'src-' + format.replace(':', 'x');
      return (this.el.getAttribute(key) || this.el.getAttribute('src') || '').replace(/\/$/, '');
    }
    async load() {
      const el = this.el;
      this.base = this.srcFor();
      if (!this.base) throw new Error('<kad-screen> 에 src(녹화 폴더)가 없어요.');
      const res = await fetch(this.base + '/rec.json');
      if (!res.ok) throw new Error('녹화 폴더를 찾지 못했어요: ' + this.base);
      const r = (this.rec = await res.json());
      this.cssW = r.viewport.width; this.cssH = r.viewport.height;
      this.mobile = !!r.viewport.mobile;
      this.times = r.frames.map((f) => f.t / 1000);
      this.files = r.frames.map((f) => f.f);
      this.recDur = this.times[this.times.length - 1] || 0;
      this.cursor = (r.cursor || []).map((c) => [c[0] / 1000, c[1], c[2]]);
      this.clicks = (r.clicks || []).map((c) => [c[0] / 1000, c[1], c[2]]);
      this.ranges = (r.ranges || []).map((x) => ({ t0: x.t0 / 1000, t1: x.t1 / 1000, kind: x.kind }));
      this.marks = {};
      for (const m of r.marks || []) this.marks[m.name] = m;

      const asp = el.getAttribute('aspect');
      let viewAsp = this.cssW / this.cssH;
      if (asp) { const [a, b] = asp.split('/').map(Number); viewAsp = b ? a / b : a; }
      // 틀 비율이 녹화와 다르면 꽉 채우도록 자른다(가운데 또는 anchor 기준)
      const recAsp = this.cssW / this.cssH;
      let bw = this.cssW, bh = this.cssH;
      if (recAsp > viewAsp) bw = this.cssH * viewAsp; else bh = this.cssW / viewAsp;
      const anchor = (el.getAttribute('anchor') || '0.5,0').split(',').map(Number);
      this.box = { x: (this.cssW - bw) * anchor[0], y: (this.cssH - bh) * (anchor[1] || 0), w: bw, h: bh };

      el.innerHTML = '';
      const view = (this.view = document.createElement('div'));
      view.className = 'kad-view';
      view.style.aspectRatio = String(viewAsp);
      const cam = (this.cam = document.createElement('div'));
      cam.className = 'kad-cam';
      cam.style.width = (this.cssW / bw) * 100 + '%';
      cam.style.height = (this.cssH / bh) * 100 + '%';
      const img = (this.img = document.createElement('img'));
      img.className = 'kad-frame'; img.alt = ''; img.decoding = 'sync';
      this.rippleBox = document.createElement('div');
      this.rippleBox.className = 'kad-ripples';
      const cur = (this.cur = document.createElement('div'));
      cur.className = 'kad-cursor' + (this.mobile ? ' touch' : '');
      cur.innerHTML = this.mobile ? '' : CURSOR_SVG;
      cam.append(img, this.rippleBox, cur);
      view.append(cam);
      el.append(view);
      this.showCursor = this.cursor.length > 0 && el.getAttribute('cursor') !== 'off';
      if (!this.showCursor) cur.style.display = 'none';
      this.ripples = [];
      this._src = null;
    }
    time(v) { // 숫자(녹화 초) 또는 "mark:이름", "mark:이름+0.5", "end"
      if (v == null || v === '' || v === 'start') return 0;
      if (v === 'end') return this.recDur;
      if (!isNaN(+v)) return +v;
      const m = /^mark:([^+\-]+)([+\-][\d.]+)?$/.exec(String(v).trim());
      if (m) {
        const mk = this.marks[m[1].trim()];
        if (!mk) throw new Error(`녹화에 "${m[1]}" 표시가 없어요. 있는 표시: ${Object.keys(this.marks).join(', ') || '없음'}`);
        return mk.t / 1000 + (m[2] ? +m[2] : 0);
      }
      throw new Error('시각을 이해하지 못했어요: ' + v);
    }
    setup(caps) {
      const el = this.el;
      const trim = (el.getAttribute('trim') || '').split(',');
      this.r0 = this.time(trim[0] || 0);
      this.r1 = Math.min(this.recDur, trim[1] ? this.time(trim[1]) : this.recDur);
      const speed = num(el.getAttribute('speed'), this.cursor.length ? 2 : 1);
      const fast = num(el.getAttribute('fast'), speed > 1 ? Math.max(speed, 3.5) : speed);
      const tail = num(el.getAttribute('tail'), 0.4);
      this.warp = new Warp(this.r0, this.r1, this.ranges, speed, fast, caps, tail);
      this.duration = this.warp.duration;
      this.buildCamera();
    }
    cursorAt(t) {
      const c = this.cursor;
      if (!c.length) return null;
      let lo = 0, hi = c.length - 1;
      if (t <= c[0][0]) return [c[0][1], c[0][2]];
      if (t >= c[hi][0]) return [c[hi][1], c[hi][2]];
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (c[mid][0] <= t) lo = mid; else hi = mid; }
      const a = c[lo], b = c[hi], k = b[0] > a[0] ? (t - a[0]) / (b[0] - a[0]) : 0;
      return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
    }
    focusPoint(f, rt) {
      if (Array.isArray(f)) return f;
      if (f === 'cursor') return this.cursorAt(rt) || [this.cssW / 2, this.cssH / 2];
      if (typeof f === 'string' && f.startsWith('mark:')) {
        const m = this.marks[f.slice(5)];
        if (m && m.box) return [m.box.x + m.box.width / 2, m.box.y + m.box.height / 2];
      }
      return [this.box.x + this.box.w / 2, this.box.y + this.box.h / 2];
    }
    buildCamera() {
      // 확대 키프레임: zoom='[{"at":"mark:x","scale":1.6,"focus":"cursor"}]' 또는 auto 또는 off
      const w = this.sync ? this.sync.warp : this.warp;
      let keys = [{ t: 0, s: 1, f: 'center' }];
      const z = (this.el.getAttribute('zoom') || (this.mobile ? 'off' : 'auto')).trim();
      const amount = num(this.el.getAttribute('zoom-scale'), 1.4);
      if (z === 'auto') {
        const ev = this.clicks.map((c) => c[0]).concat(this.ranges.filter((r) => r.kind === 'type').map((r) => r.t0))
          .filter((t) => t >= this.r0 && t <= this.r1).sort((a, b) => a - b);
        const spans = [];
        for (const t of ev) {
          const a = w.outAt(Math.max(this.r0, t - 0.9)), b = w.outAt(Math.min(this.r1, t + 1.3)) + 0.3;
          if (spans.length && a <= spans[spans.length - 1][1] + 0.8) spans[spans.length - 1][1] = b; else spans.push([a, b]);
        }
        for (const [a, b] of spans) { keys.push({ t: a, s: amount, f: 'cursor' }); keys.push({ t: b, s: 1, f: 'cursor' }); }
      } else if (z && z !== 'off') {
        let arr;
        try { arr = JSON.parse(z); } catch (e) { throw new Error('zoom 속성이 올바른 JSON 이 아니에요: ' + z); }
        for (const k of arr) keys.push({ t: w.outAt(this.time(k.at)), s: num(k.scale, 1), f: k.focus || 'cursor', d: k.dur });
      }
      keys.sort((a, b) => a.t - b.t);
      // 60Hz 로 미리 계산해 둔다(어느 시각을 찍어도 같은 값이 나오게)
      const n = Math.ceil(w.duration * HZ) + 2;
      const table = new Float32Array(n * 3);
      let fx = null, fy = null, ki = 0;
      for (let i = 0; i < n; i++) {
        const t = i / HZ, rt = w.recAt(t);
        while (ki + 1 < keys.length && keys[ki + 1].t <= t) ki++;
        const k = keys[ki], prev = ki > 0 ? keys[ki - 1].s : 1;
        const s = ki > 0 ? prev + (k.s - prev) * ease((t - k.t) / (k.d || 0.8)) : k.s;
        const [tx, ty] = this.focusPoint(k.f, rt);
        if (fx == null) { fx = tx; fy = ty; } else { const a = 1 - Math.exp(-(1 / HZ) / 0.32); fx += (tx - fx) * a; fy += (ty - fy) * a; }
        table[i * 3] = s; table[i * 3 + 1] = fx; table[i * 3 + 2] = fy;
      }
      this.camTable = table; this.camN = n;
    }
    camAt(t) {
      const x = clamp(t * HZ, 0, this.camN - 1), i = Math.min(this.camN - 2, Math.floor(x)), k = x - i, T = this.camTable;
      const L = (o) => T[i * 3 + o] + (T[(i + 1) * 3 + o] - T[i * 3 + o]) * k;
      return [L(0), L(1), L(2)];
    }
    async seek(local) {
      const w = this.sync ? this.sync.warp : this.warp;
      const t = clamp(local, 0, w.duration), rt = w.recAt(t);
      // 프레임
      let i = this.times.length - 1;
      let lo = 0, hi = i;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (this.times[mid] <= rt) lo = mid; else hi = mid - 1; }
      const src = this.base + '/frames/' + this.files[lo];
      if (src !== this._src) {
        this._src = src; this.img.src = src;
        try { await this.img.decode(); } catch (e) { /* 다음 프레임에서 다시 시도 */ }
      }
      // 카메라
      const [s, fx, fy] = this.camAt(t);
      const b = this.box, vw = b.w / s, vh = b.h / s;
      const l = clamp(fx - vw / 2, b.x, b.x + b.w - vw), tp = clamp(fy - vh / 2, b.y, b.y + b.h - vh);
      this.cam.style.transform = `translate(${(-l / this.cssW) * 100 * s}%, ${(-tp / this.cssH) * 100 * s}%) scale(${s})`;
      this.el.style.setProperty('--zoom', s.toFixed(4));
      // 커서
      if (this.showCursor) {
        const c = this.cursorAt(rt);
        this.cur.style.left = (c[0] / this.cssW) * 100 + '%';
        this.cur.style.top = (c[1] / this.cssH) * 100 + '%';
        this.cur.style.setProperty('--inv', (1 / s).toFixed(4));
      }
      // 클릭 물결
      const live = [];
      for (const c of this.clicks) {
        if (c[0] < this.r0 || c[0] > this.r1) continue;
        const p = (t - w.outAt(c[0])) / 0.6;
        if (p >= 0 && p < 1) live.push([c, p]);
      }
      while (this.ripples.length < live.length) { const d = document.createElement('div'); d.className = 'kad-ripple'; this.rippleBox.append(d); this.ripples.push(d); }
      this.ripples.forEach((d, j) => {
        if (j < live.length) {
          const [c, p] = live[j];
          d.style.display = ''; d.style.left = (c[1] / this.cssW) * 100 + '%'; d.style.top = (c[2] / this.cssH) * 100 + '%';
          d.style.setProperty('--p', p.toFixed(4)); d.style.setProperty('--inv', (1 / s).toFixed(4));
        } else d.style.display = 'none';
      });
    }
  }

  // ── 글 준비: 검사용 수집, 어절 쪼개기, 타자 효과 ──────────────────
  const INLINE = new Set(['SPAN', 'EM', 'STRONG', 'B', 'I', 'U', 'MARK', 'BR', 'SMALL', 'SUB', 'SUP']);
  function collectTexts(sceneEl, id) {
    const seen = new Set(), out = [];
    const walker = document.createTreeWalker(sceneEl, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      if (!n.nodeValue.trim()) continue;
      let b = n.parentElement;
      if (!b || b.closest('script,style,[data-nolint]')) continue;
      while (b !== sceneEl && INLINE.has(b.tagName)) b = b.parentElement;
      if (seen.has(b)) continue;
      seen.add(b);
      const copy = b.cloneNode(true);
      for (const br of copy.querySelectorAll('br')) br.replaceWith(' '); // 줄바꿈은 띄어쓰기로 읽는다
      const text = copy.textContent.replace(/\s+/g, ' ').trim();
      if (!text) continue;
      const roleEl = b.closest('[data-role]');
      out.push({ scene: id, role: roleEl ? roleEl.dataset.role : (b.closest('[data-cap]') ? 'caption' : 'text'), text });
    }
    return out;
  }
  function splitText(el) {
    // data-split="word"(어절) | "char"(글자). 각 조각은 <span class="kad-w" style="--i:n"><span>글</span></span>
    const mode = el.dataset.split || 'word';
    let i = 0;
    const walk = (node) => {
      for (const ch of [...node.childNodes]) {
        if (ch.nodeType === 3) {
          const frag = document.createDocumentFragment();
          const parts = mode === 'char' ? [...ch.nodeValue] : ch.nodeValue.split(/(\s+)/);
          for (const p of parts) {
            if (!p) continue;
            if (/^\s+$/.test(p)) { frag.append(document.createTextNode(' ')); continue; }
            const o = document.createElement('span'); o.className = 'kad-w'; o.style.setProperty('--i', i++);
            const inner = document.createElement('span'); inner.textContent = p; o.append(inner); frag.append(o);
          }
          ch.replaceWith(frag);
        } else if (ch.nodeType === 1 && ch.tagName !== 'BR') walk(ch);
      }
    };
    walk(el);
    el.style.setProperty('--n', i);
  }
  function prepType(el) {
    const chars = [];
    const walk = (node) => {
      for (const ch of [...node.childNodes]) {
        if (ch.nodeType === 3) {
          const frag = document.createDocumentFragment();
          for (const c of [...ch.nodeValue]) { const s = document.createElement('span'); s.className = 'kad-ch'; s.textContent = c; frag.append(s); chars.push(s); }
          ch.replaceWith(frag);
        } else if (ch.nodeType === 1) walk(ch);
      }
    };
    walk(el);
    const caret = document.createElement('span'); caret.className = 'kad-caret'; el.append(caret);
    return { el, chars, caret, cps: num(el.dataset.type, 14), delay: num(el.dataset.typeDelay, 0) };
  }

  // ── 초기화 ────────────────────────────────────────────────────────
  async function init() {
    const root = document.documentElement;
    root.dataset.format = format;
    root.dataset.orient = W > H ? 'wide' : W === H ? 'square' : 'tall';
    if (RENDER) root.dataset.render = '1';
    const stage = document.querySelector('.kad-stage');
    if (!stage) throw new Error('<div class="kad-stage"> 가 없어요.');
    stage.style.width = W + 'px'; stage.style.height = H + 'px';
    const [st, sb, sx] = SAFE[format];
    stage.style.setProperty('--safe-t', (st * H) / 100 + 'px');
    stage.style.setProperty('--safe-b', (sb * H) / 100 + 'px');
    stage.style.setProperty('--safe-x', (sx * W) / 100 + 'px');

    // 비율별로 다른 요소: data-only="9:16 4:5" / data-not="16:9"
    for (const el of [...stage.querySelectorAll('[data-only],[data-not]')]) {
      const only = el.dataset.only, not = el.dataset.not;
      if ((only && !only.split(/\s+/).includes(format)) || (not && not.split(/\s+/).includes(format))) el.remove();
    }

    const sceneEls = [...stage.querySelectorAll(':scope > .scene')];
    if (!sceneEls.length) throw new Error('장면(<section class="scene">)이 하나도 없어요.');
    const scenes = [];
    for (const [idx, el] of sceneEls.entries()) {
      const id = el.dataset.id || el.id || 'scene' + (idx + 1);
      el.dataset.id = id;
      KAD.texts.push(...collectTexts(el, id));
      const sc = { el, id, screens: [], timed: [], types: [], counts: [], sfx: [], hooks: (KAD._pending[id] = KAD._pending[id] || []) };
      // 녹화 화면
      for (const sel of el.querySelectorAll('kad-screen')) { const s = new Screen(sel); await s.load(); sel._kad = s; sc.screens.push(s); }
      for (const s of sc.screens) { const ref = s.el.getAttribute('sync'); if (ref) s.sync = (el.querySelector(ref) || {})._kad || null; }
      sc.main = sc.screens.find((s) => !s.sync) || null;
      // 자막: data-cap="mark:이름" 또는 녹화 초. 자막 사이 간격은 런타임이 읽을 만큼 벌린다.
      const capEls = [...el.querySelectorAll('[data-cap]')];
      if (capEls.length && !sc.main) throw new Error(`장면 "${id}" 에 data-cap 자막이 있는데 <kad-screen> 이 없어요. 녹화 없는 장면은 data-at(초)을 쓰세요.`);
      let caps = capEls.map((c) => ({ el: c, t: sc.main.time(c.dataset.cap), need: capNeed(c.textContent) + num(c.dataset.extra, 0) }));
      caps.sort((a, b) => a.t - b.t);
      if (sc.main) sc.main.setup(caps);
      for (const s of sc.screens) if (s.sync) { s.r0 = s.sync.r0; s.r1 = s.sync.r1; s.buildCamera(); }
      const mainAt = sc.main ? num(sc.main.el.dataset.at, 0) : 0;
      sc.dur = num(el.dataset.dur, sc.main ? mainAt + sc.main.duration : 3);
      el.style.setProperty('--dur', sc.dur);
      const tOf = (v, after) => { // 장면 안 시각: 숫자(초) 또는 mark:이름(녹화 기준 → 영상 시각)
        if (v == null || v === '') return null;
        if (!isNaN(+v)) return +v;
        if (v === 'end') return sc.dur;
        if (!sc.main) throw new Error(`장면 "${id}": "${v}" 는 <kad-screen> 이 있는 장면에서만 쓸 수 있어요.`);
        return mainAt + sc.main.warp.outAt(sc.main.time(v), after);
      };
      caps.forEach((c, i) => {
        const a = mainAt + sc.main.warp.outAt(c.t, true);
        const b = i + 1 < caps.length ? mainAt + sc.main.warp.outAt(caps[i + 1].t, true) : sc.dur;
        sc.timed.push({ el: c.el, a, b, out: num(c.el.dataset.out, 0) });
      });
      for (const te of el.querySelectorAll('[data-at]')) {
        if (te.tagName === 'KAD-SCREEN') continue;
        const a = tOf(te.dataset.at, true) || 0;
        const u = tOf(te.dataset.until, true);
        sc.timed.push({ el: te, a, b: u == null ? Infinity : u, out: num(te.dataset.out, 0) });
      }
      for (const t of sc.timed) { t.el.style.setProperty('--at', t.a + 's'); if (isFinite(t.b)) t.el.style.setProperty('--dur', t.b - t.a); t.el._kadTimed = t; }
      for (const s of sc.screens) s.at = num(s.el.dataset.at, 0);
      for (const se of el.querySelectorAll('[data-split]')) splitText(se);
      for (const ty of el.querySelectorAll('[data-type]')) sc.types.push(prepType(ty));
      for (const ce of el.querySelectorAll('[data-count]')) {
        const [from, to] = ce.dataset.count.split(',').map(Number);
        sc.counts.push({ el: ce, from, to, dur: num(ce.dataset.countDur, 1.2), delay: num(ce.dataset.countDelay, 0) });
      }
      // 효과음: data-sfx="pop|ding|tick|click" (+ data-sfx-at 초)
      const originOf = (x) => { const o = x.closest('[data-at],[data-cap]'); return o && o._kadTimed ? o._kadTimed.a : 0; };
      sc.originOf = originOf;
      for (const sx2 of el.querySelectorAll('[data-sfx]')) sc.sfx.push({ t: originOf(sx2) + num(sx2.dataset.sfxAt, 0), kind: sx2.dataset.sfx });
      if (el.dataset.sfx) sc.sfx.push({ t: num(el.dataset.sfxAt, 0), kind: el.dataset.sfx });
      if (sc.main && sc.main.showCursor) for (const c of sc.main.clicks) if (c[0] >= sc.main.r0 && c[0] <= sc.main.r1) sc.sfx.push({ t: mainAt + sc.main.warp.outAt(c[0]), kind: 'click' });
      scenes.push(sc);
    }
    // 장면 순서: 앞 장면 끝에서 시작. data-overlap="0.5" 면 0.5초 겹쳐 들어온다(전환용).
    let t = 0;
    scenes.forEach((sc, i) => {
      sc.start = i === 0 ? 0 : Math.max(0, t - num(sc.el.dataset.overlap, 0));
      t = sc.start + sc.dur;
      sc.el.style.zIndex = String(10 + i);
    });
    KAD.scenes = scenes;
    KAD.duration = t;
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    await KAD.seek(0);
    if (!RENDER) buildScrubber(stage);
    return KAD;
  }

  // ── 특정 시각으로 옮기기 ──────────────────────────────────────────
  KAD.seek = async function (t) {
    t = clamp(t, 0, KAD.duration);
    KAD.time = t;
    const scenes = KAD.scenes, jobs = [];
    scenes.forEach((sc, i) => {
      const local = t - sc.start;
      const last = i === scenes.length - 1;
      const on = local >= 0 && (local < sc.dur || (last && local <= sc.dur + 1e-6));
      sc.el.classList.toggle('kad-off', !on);
      if (!on) return;
      sc.el.style.setProperty('--t', local.toFixed(4));
      sc.el.style.setProperty('--p', (local / sc.dur).toFixed(4));
      for (const te of sc.timed) {
        let state = local < te.a ? 'before' : local < te.b ? 'on' : te.out > 0 && local < te.b + te.out ? 'out' : 'after';
        if (te.el.dataset.state !== state) te.el.dataset.state = state;
        te.el.classList.toggle('kad-off', state === 'before' || state === 'after');
        if (state === 'on' || state === 'out') te.el.style.setProperty('--t', (local - te.a).toFixed(4));
      }
      for (const s of sc.screens) jobs.push(s.seek(local - s.at));
      for (const ty of sc.types) {
        const lt = local - sc.originOf(ty.el) - ty.delay, n = Math.floor(Math.max(0, lt) * ty.cps);
        ty.chars.forEach((c, j) => { c.style.visibility = j < n ? 'visible' : 'hidden'; });
        const done = n >= ty.chars.length;
        if (ty.caret.parentNode) { const anchor = ty.chars[Math.min(n, ty.chars.length) - 1]; if (anchor && !done) anchor.after(ty.caret); else if (!anchor) ty.el.prepend(ty.caret); else ty.el.append(ty.caret); }
        ty.el.dataset.typing = lt < 0 ? 'wait' : done ? 'done' : 'on';
      }
      for (const c of sc.counts) {
        const p = easeOut((local - sc.originOf(c.el) - c.delay) / c.dur);
        c.el.textContent = Math.round(c.from + (c.to - c.from) * p).toLocaleString('ko-KR');
      }
      for (const h of sc.hooks) h(local, sc);
    });
    for (const h of KAD._hooks) h(t);
    await Promise.all(jobs);
    // CSS 애니메이션을 그 시각으로 옮긴다. 요소에 data-at 이 있으면 그 시각이 0초.
    for (const sc of scenes) {
      if (sc.el.classList.contains('kad-off')) continue;
      const local = t - sc.start;
      for (const a of sc.el.getAnimations({ subtree: true })) {
        const target = a.effect && a.effect.target;
        let origin = 0;
        if (target) { const o = target.closest('[data-at],[data-cap]'); if (o && o._kadTimed) origin = o.dataset.state === 'out' ? o._kadTimed.b : o._kadTimed.a; }
        if (a.playState !== 'paused') a.pause();
        a.currentTime = Math.max(0, local - origin) * 1000;
      }
    }
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  };

  KAD.timeline = function () {
    const sfx = [];
    for (const sc of KAD.scenes) for (const s of sc.sfx) sfx.push({ t: +(sc.start + s.t).toFixed(3), kind: s.kind });
    sfx.sort((a, b) => a.t - b.t);
    const first = KAD.scenes.find((s) => s.el.dataset.reveal != null) || KAD.scenes.find((s) => s.main);
    return {
      format, duration: +KAD.duration.toFixed(3), reveal: first ? +(first.start + num(first.el.dataset.reveal, 0)).toFixed(3) : null,
      items: KAD.scenes.map((s) => ({ id: s.id, start: +s.start.toFixed(3), dur: +s.dur.toFixed(3), screen: !!s.main })), sfx,
    };
  };

  // ── 미리보기 조작 막대(영상에는 안 나온다) ────────────────────────
  function buildScrubber(stage) {
    const fit = () => {
      const k = Math.min(innerWidth / W, (innerHeight - 64) / H);
      stage.style.transform = `translate(${(innerWidth - W * k) / 2}px, ${(innerHeight - 64 - H * k) / 2}px) scale(${k})`;
    };
    fit(); addEventListener('resize', fit);
    const bar = document.createElement('div');
    bar.className = 'kad-bar';
    bar.innerHTML = `<button data-a="play">▶</button><input type="range" min="0" max="${KAD.duration}" step="0.01" value="0"><span class="kad-time"></span>` +
      Object.keys(FORMATS).map((f) => `<a href="?format=${f}" class="${f === format ? 'on' : ''}">${f}</a>`).join('');
    document.body.append(bar);
    const range = bar.querySelector('input'), label = bar.querySelector('.kad-time'), btn = bar.querySelector('button');
    let playing = false, busy = false, t0 = 0, base = 0;
    const show = async (t) => {
      if (busy) return; busy = true;
      await KAD.seek(t); range.value = t;
      const sc = KAD.scenes.filter((s) => t >= s.start && t < s.start + s.dur).pop();
      label.textContent = `${t.toFixed(2)} / ${KAD.duration.toFixed(1)}초 · ${sc ? sc.id : ''}`;
      busy = false;
    };
    const tick = () => {
      if (!playing) return;
      const t = base + (performance.now() - t0) / 1000;
      if (t >= KAD.duration) { playing = false; btn.textContent = '▶'; show(KAD.duration); return; }
      show(t); requestAnimationFrame(tick);
    };
    btn.onclick = () => { playing = !playing; btn.textContent = playing ? '❚❚' : '▶'; if (playing) { base = +range.value >= KAD.duration - 0.05 ? 0 : +range.value; t0 = performance.now(); tick(); } };
    range.oninput = () => { playing = false; btn.textContent = '▶'; show(+range.value); };
    addEventListener('keydown', (e) => { if (e.code === 'Space') { e.preventDefault(); btn.click(); } });
    show(num(Q.get('t'), 0));
  }

  KAD.ready = new Promise((resolve, reject) => {
    const go = () => init().then(resolve, (e) => { KAD.error = e.message; console.error('[KAD] ' + e.message); reject(e); });
    if (document.readyState === 'loading') addEventListener('DOMContentLoaded', go); else go();
  });
  KAD.ready.catch(() => {});
})();
