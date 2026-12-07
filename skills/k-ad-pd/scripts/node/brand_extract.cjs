// 사이트에서 브랜드 단서를 뽑는다: 이름, 주색·보조색 후보, 글꼴 분위기, 로고, 첫 화면.
// 자동 추출은 틀릴 수 있다. 결과(brand.json)와 home.png 를 눈으로 보고 고쳐 쓴다.
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

(async () => {
  const a = process.argv.slice(2);
  const url = a[0];
  const out = a.includes('--out') ? a[a.indexOf('--out') + 1] : 'brand';
  if (!url) { console.error('사용법: brand_extract.cjs <주소> --out <폴더>'); process.exit(2); }
  fs.mkdirSync(out, { recursive: true });

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'load', timeout: 45000 });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(out, 'home.png') });

  const info = await page.evaluate(() => {
    const meta = (sel) => { const el = document.querySelector(sel); return el ? (el.content || el.getAttribute('href') || '').trim() : ''; };
    const parse = (c) => { const m = (c || '').match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[, /]+/).map(Number); if (p.length > 3 && p[3] < 0.5) return null; return p.slice(0, 3); };
    const sat = ([r, g, b]) => { const mx = Math.max(r, g, b), mn = Math.min(r, g, b); return mx === 0 ? 0 : (mx - mn) / mx; };
    const hex = (p) => '#' + p.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();
    const score = {};
    const add = (c, w) => { const p = parse(c); if (!p) return; if (sat(p) < 0.25) return; const mx = Math.max(...p); if (mx < 40) return; const k = hex(p.map((v) => Math.round(v / 8) * 8 > 255 ? 255 : Math.round(v / 8) * 8)); score[k] = (score[k] || 0) + w; };
    // 버튼·링크·머리글의 색이 브랜드색일 가능성이 높다.
    document.querySelectorAll('button, a, [role=button], input[type=submit], header, nav, [class*=btn], [class*=button], [class*=primary], h1, h2').forEach((el) => {
      const r = el.getBoundingClientRect(); if (r.width < 8 || r.height < 8) return;
      const cs = getComputedStyle(el);
      const isBtn = /button|btn|primary|submit/i.test(el.tagName + ' ' + el.className + ' ' + (el.type || ''));
      add(cs.backgroundColor, Math.min(r.width * r.height, 40000) / 400 * (isBtn ? 3 : 1));
      add(cs.color, isBtn ? 4 : 8);
      add(cs.borderTopColor, 2);
    });
    const ranked = Object.entries(score).sort((x, y) => y[1] - x[1]).map((e) => e[0]);
    const icon = meta('link[rel="apple-touch-icon"]') || meta('link[rel~="icon"]');
    const logoImg = Array.from(document.querySelectorAll('header img, nav img, img[alt*=logo i], img[class*=logo i], [class*=logo i] img')).map((i) => i.currentSrc || i.src).filter(Boolean)[0] || '';
    return {
      title: document.title,
      siteName: meta('meta[property="og:site_name"]') || meta('meta[name="application-name"]'),
      description: meta('meta[name="description"]') || meta('meta[property="og:description"]'),
      themeColor: meta('meta[name="theme-color"]'),
      colors: ranked.slice(0, 6),
      bodyFont: getComputedStyle(document.body).fontFamily,
      headingFont: (document.querySelector('h1,h2') ? getComputedStyle(document.querySelector('h1,h2')).fontFamily : ''),
      bodyBg: getComputedStyle(document.body).backgroundColor,
      icon: icon ? new URL(icon, location.href).href : '',
      logoImg: logoImg ? new URL(logoImg, location.href).href : '',
      ogImage: meta('meta[property="og:image"]'),
      headline: (document.querySelector('h1') || {}).innerText || '',
    };
  });

  // 로고 후보 내려받기(실패해도 넘어간다)
  let logo = '';
  for (const cand of [info.logoImg, info.icon]) {
    if (!cand || cand.startsWith('data:')) continue;
    try {
      const res = await context.request.get(cand, { timeout: 15000 });
      if (!res.ok()) continue;
      const ct = res.headers()['content-type'] || '';
      const ext = /svg/.test(ct) ? '.svg' : /png/.test(ct) ? '.png' : /jpe?g/.test(ct) ? '.jpg' : /webp/.test(ct) ? '.webp' : /icon/.test(ct) ? '.ico' : path.extname(new URL(cand).pathname) || '.png';
      const f = path.join(out, 'logo' + ext);
      fs.writeFileSync(f, await res.body());
      logo = f; break;
    } catch (_) {}
  }
  await browser.close();

  const theme = /^#[0-9a-f]{6}$/i.test(info.themeColor) ? info.themeColor.toUpperCase() : '';
  // 주색과 거의 같은 색(반올림 차이)은 후보에서 뺀다
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const far = (a, b) => Math.hypot(...rgb(a).map((v, i) => v - rgb(b)[i])) > 48;
  const uniq = [];
  for (const c of (theme ? [theme] : []).concat(info.colors)) if (uniq.every((u) => far(u, c))) uniq.push(c);
  const colors = uniq.filter((c) => c !== theme);
  const brand = {
    name: info.siteName || info.title.split(/[-|–—:·]/)[0].trim(),
    primary: theme || colors[0] || '#2B5CFF',
    secondary: (theme ? colors[0] : colors[1]) || '',
    candidates: [theme].concat(colors).filter(Boolean),
    logo: logo ? path.basename(logo) : '',
    slogan: '',
    cta: '',
    _site: { url, title: info.title, headline: info.headline, description: info.description, bodyFont: info.bodyFont, headingFont: info.headingFont, bodyBg: info.bodyBg },
    _note: '자동 추출값이에요. home.png 를 보고 primary/secondary 가 실제 브랜드색인지 확인한 뒤 project.json 의 brand 에 옮겨 적으세요. svg·ico 로고는 합성에 못 쓰니 png 로 바꾸거나 비워 두세요.',
  };
  fs.writeFileSync(path.join(out, 'brand.json'), JSON.stringify(brand, null, 2));
  console.log(`✓ 브랜드 단서를 뽑았어요: ${brand.name} / 주색 ${brand.primary}${brand.secondary ? ' / 보조색 ' + brand.secondary : ''}`);
  console.log(`  ${path.join(out, 'brand.json')} , ${path.join(out, 'home.png')}`);
})().catch((e) => { console.error('✗ ' + e.message.split('\n')[0]); process.exit(1); });
