// 장면 하나를 녹화한다: 화면을 연속 캡처하면서 커서를 부드럽게 움직이고, 클릭·입력·스크롤한다.
// 결과: <out>/frames/000001.jpg … 와 <out>/rec.json (프레임 시각, 커서 궤적, 클릭, 표시 지점)
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { chromium } = require('playwright');

const DEVICES = {
  desktop: { width: 1280, height: 800, dpr: 2, mobile: false },
  mobile: {
    width: 390, height: 844, dpr: 3, mobile: true,
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  },
};

// 읽기 전용 장면에서 실수로 누르면 안 되는 버튼(결제·삭제·좋아요 등)
const RISKY = /결제|주문하기|구매하기|바로 ?구매|구매 ?확정|송금|이체|삭제|탈퇴|해지|좋아요|팔로우|팔로잉|댓글 ?(달기|등록)|게시|공유하기|보내기|전송|등록하기|^like$|follow|delete|remove|^pay|buy now|checkout|^send$|^post$|submit/i;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ease = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);

function parseArgs() {
  const a = process.argv.slice(2);
  const o = { scene: null, out: null, headed: false };
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--out') o.out = a[++i];
    else if (a[i] === '--headed') o.headed = true;
    else if (!o.scene) o.scene = a[i];
  }
  if (!o.scene) { console.error('사용법: record_scene.cjs <scene.json> [--out 폴더] [--headed]'); process.exit(2); }
  return o;
}

function resolveUrl(u, baseDir) {
  if (/^(https?|file|about|data):/i.test(u)) return u;
  return pathToFileURL(path.resolve(baseDir, u)).href;
}

(async () => {
  const opt = parseArgs();
  const sceneFile = path.resolve(opt.scene);
  const baseDir = path.dirname(sceneFile);
  const scene = JSON.parse(fs.readFileSync(sceneFile, 'utf8'));
  const id = scene.id || path.basename(sceneFile, '.json');
  const out = opt.out || path.join(baseDir, '..', 'rec', id);
  const framesDir = path.join(out, 'frames');
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(framesDir, { recursive: true });

  const dev = Object.assign({}, DEVICES[scene.device || 'desktop'] || DEVICES.desktop, scene.viewport || {});
  const readonly = (scene.mode || 'readonly') !== 'test';

  // 실제 배율을 dpr 로 맞춰야 화면 송출(screencast)이 선명하게 나온다. 에뮬레이션만으로는 1배로 찍힌다.
  const browser = await chromium.launch({ headless: !opt.headed, args: ['--force-device-scale-factor=' + dev.dpr] });
  const ctxOpt = {
    viewport: { width: dev.width, height: dev.height },
    deviceScaleFactor: dev.dpr,
    isMobile: !!dev.mobile,
    hasTouch: !!dev.mobile,
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
  };
  if (dev.ua) ctxOpt.userAgent = dev.ua;
  if (scene.auth) {
    const authFile = path.resolve(baseDir, scene.auth);
    if (!fs.existsSync(authFile)) { console.error('✗ 로그인 세션 파일이 없어요: ' + authFile + '\n  먼저 `kad.py login <주소> --auth ' + scene.auth + '` 로 직접 로그인해 주세요.'); process.exit(1); }
    ctxOpt.storageState = authFile;
  }
  const context = await browser.newContext(ctxOpt);

  // 가릴 것·흐리게 할 것·스크롤 막대 숨김은 페이지가 바뀌어도 계속 적용한다.
  const css = []
    .concat(scene.scrollbar ? [] : ['::-webkit-scrollbar{display:none!important}'])
    .concat((scene.hide || []).map((s) => `${s}{visibility:hidden!important}`))
    .concat((scene.remove || []).map((s) => `${s}{display:none!important}`))
    .concat((scene.blur || []).map((s) => `${s}{filter:blur(9px)!important}`))
    .join('\n');
  if (css) {
    // 화면 요소를 건드리지 않는 방식(문서에 스타일시트를 덧붙임)으로 넣는다.
    // <style> 태그를 끼워 넣으면 React·Next.js 사이트가 화면을 통째로 다시 그리며 입력이 날아갈 수 있다.
    await context.addInitScript((cssText) => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(cssText);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    }, css);
  }

  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);

  const rec = {
    id, url: scene.url || null, device: scene.device || 'desktop',
    viewport: { width: dev.width, height: dev.height, dpr: dev.dpr, mobile: !!dev.mobile },
    frames: [], cursor: [], clicks: [], ranges: [], marks: [], targets: [], layouts: [], engine: 2,
  };

  let t0 = 0;
  let recording = false;
  let stopCapture = false;
  const now = () => (recording ? Math.round(performance.now() - t0) : 0);
  const cur = { x: Math.round(dev.width * 0.62), y: Math.round(dev.height * 0.72) };

  // 화면 송출(screencast)로 찍는다: 화면이 바뀔 때마다 지금 보이는 영역이 그대로 온다.
  // (clip 을 준 스크린샷은 스크롤하면 문서 맨 위를 찍어 버려서 쓰지 않는다.)
  let frameNo = 0;
  const writes = [];
  const saveFrame = (data, t) => {
    frameNo += 1;
    const f = String(frameNo).padStart(6, '0') + '.jpg';
    rec.frames.push({ t, f });
    writes.push(fs.promises.writeFile(path.join(framesDir, f), Buffer.from(data, 'base64')));
  };
  cdp.on('Page.screencastFrame', (fr) => {
    cdp.send('Page.screencastFrameAck', { sessionId: fr.sessionId }).catch(() => {});
    if (recording && !stopCapture) saveFrame(fr.data, Math.round(performance.now() - t0));
  });
  async function startCapture() {
    const first = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 92 });
    saveFrame(first.data, 0); // 송출은 화면이 바뀌어야 오므로 첫 장은 직접 찍는다
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: dev.width * dev.dpr, maxHeight: dev.height * dev.dpr, everyNthFrame: 1 });
  }
  async function endCapture() {
    stopCapture = true;
    await cdp.send('Page.stopScreencast').catch(() => {});
    // 마지막 장면이 멈춰 있던 시간까지 길이에 넣는다
    if (rec.frames.length) rec.frames.push({ t: Math.round(performance.now() - t0), f: rec.frames[rec.frames.length - 1].f });
    await Promise.all(writes);
  }


  // ── 잘림 방지용 기록 ─────────────────────────────────────────────
  // 확대하거나 일부만 보여 줄 때 글·그림·카드를 중간에서 자르지 않도록, 화면에 무엇이 어디 있는지 적어 둔다.
  // blocks: [x, y, w, h, 종류]  종류 0 = 글·버튼·아이콘 한 덩이, 1 = 카드·상자, 2 = 큰 그림(잘려도 덜 거슬린다)
  const LAYOUT_FN = () => {
    const vw = innerWidth, vh = innerHeight, out = [];
    const LEAF = new Set(['IMG', 'SVG', 'VIDEO', 'CANVAS', 'INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'svg']);
    const PIC = new Set(['IMG', 'SVG', 'VIDEO', 'CANVAS', 'svg']);
    const all = document.body ? document.body.getElementsByTagName('*') : [];
    for (let i = 0; i < all.length && out.length < 700; i++) {
      const el = all[i], tag = el.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'BR') continue;
      let kind = -1, r = null;
      if (LEAF.has(tag)) { r = el.getBoundingClientRect(); kind = PIC.has(tag) && r.width * r.height > 14400 ? 2 : 0; }
      else {
        let text = false;
        for (const n of el.childNodes) if (n.nodeType === 3 && n.nodeValue.trim().length > 1) { text = true; break; }
        if (text) { const rg = document.createRange(); rg.selectNodeContents(el); r = rg.getBoundingClientRect(); kind = 0; }
      }
      if (kind < 0) {
        const b = el.getBoundingClientRect();
        if (b.width < 48 || b.height < 36 || b.width > vw * 0.72 || b.height > vh * 0.8) continue;
        const cs = getComputedStyle(el);
        if (parseFloat(cs.borderTopWidth) > 0 || cs.boxShadow !== 'none' || (parseFloat(cs.borderTopLeftRadius) > 0 && cs.backgroundColor !== 'rgba(0, 0, 0, 0)')) { kind = 1; r = b; }
      }
      if (kind < 0 || !r) continue;
      if (r.width < 6 || r.height < 6) continue;
      if (r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh) continue;
      if (r.width > vw * 0.9 && r.height > vh * 0.6) continue; // 배경급은 뺀다
      if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      out.push([Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height), kind]);
    }
    return out;
  };
  let lastLayout = '';
  async function snapLayout() {
    if (!recording || stopCapture) return;
    try {
      const blocks = await page.evaluate(LAYOUT_FN);
      const key = JSON.stringify(blocks);
      if (key === lastLayout) return;
      lastLayout = key;
      rec.layouts.push({ t: now(), blocks });
    } catch (_) { /* 화면이 넘어가는 중이면 다음 기회에 */ }
  }
  // 대상 요소와, 그것이 속한 "한 덩어리"(카드·입력 상자·표 한 줄 등)의 자리
  const TARGET_FN = (el) => {
    const vw = innerWidth, vh = innerHeight;
    const R = (r) => { const x = Math.max(0, r.left), y = Math.max(0, r.top); return { x: Math.round(x), y: Math.round(y), width: Math.round(Math.min(vw, r.right) - x), height: Math.round(Math.min(vh, r.bottom) - y) }; };
    const r0 = el.getBoundingClientRect();
    const TAGS = new Set(['FORM', 'SECTION', 'ARTICLE', 'LI', 'DIALOG', 'TR', 'FIELDSET', 'TABLE', 'ASIDE']);
    let ctx = null;
    for (let e = el.parentElement; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
      const r = e.getBoundingClientRect();
      if (r.width > vw * 0.94 && r.height > vh * 0.7) break; // 페이지 전체급
      if (r.width < Math.max(r0.width * 1.25, 160) && r.height < Math.max(r0.height * 1.6, 60)) continue; // 대상과 거의 같은 크기
      const cs = getComputedStyle(e);
      const boxy = (parseFloat(cs.borderTopWidth) > 0 && parseFloat(cs.borderLeftWidth) > 0) || cs.boxShadow !== 'none' || (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && parseFloat(cs.borderTopLeftRadius) > 0)
        || TAGS.has(e.tagName) || /dialog|group|listitem|region|form|search|row/.test(e.getAttribute('role') || '');
      if (boxy) { ctx = R(r); break; }
    }
    return { box: R(r0), ctx };
  };
  async function noteTarget(loc, kind, name) {
    if (!recording) return null;
    try {
      const info = await loc.evaluate(TARGET_FN);
      rec.targets.push(Object.assign({ t: now(), kind }, name ? { name } : {}, info));
      return info;
    } catch (_) { return null; }
  }

  function logCursor() { if (recording) rec.cursor.push([now(), Math.round(cur.x), Math.round(cur.y)]); }

  async function moveTo(x, y, ms) {
    const sx = cur.x, sy = cur.y;
    const dist = Math.hypot(x - sx, y - sy);
    const dur = ms != null ? ms : Math.max(320, Math.min(950, dist * 1.25));
    const start = performance.now();
    while (true) {
      const p = Math.min(1, (performance.now() - start) / dur);
      const e = ease(p);
      cur.x = sx + (x - sx) * e; cur.y = sy + (y - sy) * e;
      await page.mouse.move(cur.x, cur.y);
      logCursor();
      if (p >= 1) break;
      await sleep(14);
    }
  }

  async function smoothScroll(dy, ms) {
    const dur = ms != null ? ms : Math.max(450, Math.min(1600, Math.abs(dy) * 1.1));
    const a = now();
    const start = performance.now();
    let done = 0;
    while (true) {
      const p = Math.min(1, (performance.now() - start) / dur);
      const want = dy * ease(p);
      const step = want - done;
      if (Math.abs(step) >= 1) { await page.mouse.wheel(0, step); done += step; }
      if (p >= 1) break;
      await sleep(14);
    }
    await sleep(120);
    if (recording) rec.ranges.push({ t0: a, t1: now(), kind: 'scroll' });
    await snapLayout();
  }

  async function locate(sel, timeout) {
    const loc = page.locator(sel).first();
    await loc.waitFor({ state: 'visible', timeout: timeout || 15000 });
    let box = await loc.boundingBox();
    if (!box) throw new Error('화면에서 위치를 찾지 못했어요: ' + sel);
    // 화면 밖이면 순간 이동 대신 부드럽게 스크롤해서 가운데로 가져온다.
    // 화면에 붙어 있는 요소(하단 고정 막대 등)는 스크롤해도 안 움직이므로 건너뛴다.
    const cy = box.y + box.height / 2;
    const pinned = await loc.evaluate((el) => { for (let e = el; e && e !== document.body; e = e.parentElement) { const p = getComputedStyle(e).position; if (p === 'fixed' || p === 'sticky') return true; } return false; }).catch(() => false);
    if (!pinned && (cy < 60 || cy > dev.height - 60)) {
      await smoothScroll(cy - dev.height / 2);
      box = await loc.boundingBox();
    }
    return { loc, box };
  }

  function pointIn(box, at) {
    const fx = at ? at[0] : 0.5, fy = at ? at[1] : 0.5;
    return { x: box.x + box.width * fx, y: box.y + box.height * fy };
  }

  async function guard(loc, step) {
    if (!readonly || step.allow === true) return;
    const label = await loc.evaluate((el) => (el.innerText || el.getAttribute('aria-label') || el.value || el.getAttribute('title') || '').trim().slice(0, 60)).catch(() => '');
    if (RISKY.test(label)) {
      throw new Error(`읽기 전용 장면에서 "${label}" 버튼은 누르지 않아요(결제·삭제·좋아요 같은 동작을 막는 안전장치). ` +
        '테스트 환경이라 눌러도 된다면 scene 에 "mode":"test" 를, 이 한 번만 허용하려면 step 에 "allow":true 를 넣으세요.');
    }
  }

  async function runStep(s) {
    const d = s.do;
    if (d === 'goto') {
      await page.goto(resolveUrl(s.url, baseDir), { waitUntil: s.until || 'load', timeout: 45000 });
    } else if (d === 'wait') {
      if (s.ms != null) await sleep(s.ms);
      if (s.selector) await page.locator(s.selector).first().waitFor({ state: s.state || 'visible', timeout: s.timeout || 20000 });
      if (s.text) await page.getByText(s.text).first().waitFor({ state: 'visible', timeout: s.timeout || 20000 });
      if (s.gone) await page.locator(s.gone).first().waitFor({ state: 'hidden', timeout: s.timeout || 20000 });
      if (s.load) await page.waitForLoadState(s.load, { timeout: s.timeout || 30000 });
      await snapLayout();
    } else if (d === 'hold') {
      const end = performance.now() + (s.ms || 600);
      while (performance.now() < end) { logCursor(); await sleep(50); }
    } else if (d === 'move' || d === 'hover') {
      if (Array.isArray(s.to)) await moveTo(s.to[0], s.to[1], s.ms);
      else { const { loc, box } = await locate(s.to || s.target); const p = pointIn(box, s.at); await moveTo(p.x, p.y, s.ms); await noteTarget(loc, 'move'); }
    } else if (d === 'click') {
      const { loc, box } = await locate(s.target);
      await guard(loc, s);
      let p = pointIn(box, s.at);
      await moveTo(p.x, p.y, s.ms);
      // 커서가 가는 동안 화면이 밀렸을 수 있다(늦게 뜨는 배너, 등장 애니메이션). 누르기 직전에 자리를 다시 잰다.
      const again = await loc.boundingBox();
      if (again) { const q = pointIn(again, s.at); if (Math.hypot(q.x - p.x, q.y - p.y) > 3) { p = q; await moveTo(p.x, p.y, 180); } }
      await sleep(s.pause != null ? s.pause : 140);
      await snapLayout();
      await noteTarget(loc, s._kind || 'click');
      if (recording) rec.clicks.push([now(), Math.round(p.x), Math.round(p.y)]);
      await page.mouse.down(); await sleep(70); await page.mouse.up();
      await sleep(s.after != null ? s.after : 250);
      await snapLayout();
    } else if (d === 'type') {
      if (s.target) {
        await runStep({ do: 'click', target: s.target, allow: true, after: 150, _kind: 'type' });
        await page.locator(s.target).first().focus().catch(() => {}); // 글자가 엉뚱한 곳에 들어가지 않게
      }
      const a = now();
      const gap = 1000 / (s.cps || 13);
      for (const ch of Array.from(s.text || '')) { await page.keyboard.type(ch); await sleep(gap * (0.7 + Math.random() * 0.6)); }
      if (recording) rec.ranges.push({ t0: a, t1: now(), kind: 'type' });
      await sleep(200);
      await snapLayout();
    } else if (d === 'press') {
      await page.keyboard.press(s.key);
      await sleep(s.after != null ? s.after : 200);
      await snapLayout();
    } else if (d === 'scroll') {
      if (s.to) {
        const loc = page.locator(s.to).first();
        await loc.waitFor({ state: 'attached', timeout: 15000 });
        const box = await loc.boundingBox();
        if (box) await smoothScroll(box.y + box.height / 2 - dev.height * (s.align != null ? s.align : 0.5), s.ms);
      } else await smoothScroll(s.by || 400, s.ms);
    } else if (d === 'mark') {
      // target 은 선택자 하나 또는 여러 개(여러 개면 모두를 감싸는 자리). 그 요소가 속한 덩어리(ctx)도 함께 적는다.
      const at = now(); // 자리를 재는 데 걸린 시간은 빼고, 표시를 찍은 순간을 적는다
      let box = null, ctx = null;
      for (const sel of [].concat(s.target || [])) {
        const r = await locate(sel);
        const info = await noteTarget(r.loc, 'mark', s.name);
        const b = (info && info.box) || { x: r.box.x, y: r.box.y, width: r.box.width, height: r.box.height };
        const uni = (a, c) => { if (!a) return c; if (!c) return a; const x = Math.min(a.x, c.x), y = Math.min(a.y, c.y); return { x, y, width: Math.max(a.x + a.width, c.x + c.width) - x, height: Math.max(a.y + a.height, c.y + c.height) - y }; };
        box = uni(box, b); ctx = uni(ctx, (info && info.ctx) || b);
      }
      await snapLayout();
      if (recording) rec.marks.push({ t: at, name: s.name, box, ctx });
    } else if (d === 'eval') {
      await page.evaluate(s.js);
    } else {
      throw new Error('알 수 없는 동작: ' + d);
    }
  }

  let failed = null;
  let where = '첫 화면 열기';
  try {
    if (scene.url) await page.goto(resolveUrl(scene.url, baseDir), { waitUntil: scene.until || 'load', timeout: 45000 });
    let i = 0;
    for (const s of scene.prepare || []) { i += 1; where = `준비 ${i}번째(${s.do})`; await runStep(s); }
    await page.mouse.move(cur.x, cur.y);
    await sleep(scene.settle != null ? scene.settle : 400);

    t0 = performance.now();
    recording = true;
    await startCapture();
    logCursor();
    await snapLayout();
    await sleep(350);
    i = 0;
    for (const s of scene.steps || []) { i += 1; where = `${i}번째 동작(${s.do}${s.target ? ' ' + s.target : ''})`; await runStep(s); }
    await sleep(scene.tail != null ? scene.tail : 700);
    logCursor();
    await snapLayout();
    await endCapture();
  } catch (e) {
    failed = e;
    await endCapture().catch(() => {});
    try { await page.screenshot({ path: path.join(out, 'error.png') }); } catch (_) {}
  }

  rec.duration = rec.frames.length ? rec.frames[rec.frames.length - 1].t : 0;
  fs.writeFileSync(path.join(out, 'rec.json'), JSON.stringify(rec));
  await browser.close();

  if (failed) {
    console.error(`✗ 녹화 중 ${where} 에서 멈췄어요: ${failed.message.split('\n')[0]}`);
    console.error(`  그때 화면: ${path.join(out, 'error.png')}`);
    process.exit(1);
  }
  const sec = rec.duration / 1000;
  console.log(`✓ 녹화 완료: ${id} — ${sec.toFixed(1)}초, ${frameNo}장(화면이 바뀔 때만 찍어요), 클릭 ${rec.clicks.length}회`);
  console.log(`  저장: ${out}`);
})().catch((e) => { console.error('✗ ' + (e && e.message ? e.message : e)); process.exit(1); });
