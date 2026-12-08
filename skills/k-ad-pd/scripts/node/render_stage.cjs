// 스테이지(HTML 한 장)를 영상으로 만든다: 시각을 한 프레임씩 옮기며 찍어 ffmpeg 로 보낸다.
//   render  <stage.html> --format 16:9 --out a.mp4 [--fps 30] [--ss 2] [--from 초 --to 초]
//   still   <stage.html> --format 16:9 --at 1.2,5,9 --out 폴더
//   info    <stage.html> --format 16:9          장면·글·효과음 정보를 JSON 으로
//   serve   <stage.html>                         미리보기 서버(브라우저에서 재생·넘겨 보기)
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

const FORMATS = { '16:9': [1920, 1080], '9:16': [1080, 1920], '1:1': [1080, 1080], '4:5': [1080, 1350] };
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.ico': 'image/x-icon',
};

function args() {
  const a = process.argv.slice(2);
  const o = { cmd: a[0], html: a[1], format: '16:9', fps: 30, ss: 1, at: '', out: '', from: null, to: null, port: 0 };
  for (let i = 2; i < a.length; i++) {
    const k = a[i].replace(/^--/, '');
    if (['format', 'out', 'at'].includes(k)) o[k] = a[++i];
    else if (['fps', 'ss', 'from', 'to', 'port'].includes(k)) o[k] = Number(a[++i]);
  }
  if (!o.cmd || !o.html) { console.error('사용법: render_stage.cjs <render|still|info|serve> <stage.html> [옵션]'); process.exit(2); }
  if (!FORMATS[o.format]) { console.error('✗ 화면 비율은 ' + Object.keys(FORMATS).join(', ') + ' 중 하나여야 해요.'); process.exit(2); }
  return o;
}

function fontsCss() {
  // 받아 둔 글꼴만 @font-face 로 내보낸다.
  const dir = process.env.KAD_FONTS || '';
  let reg = {};
  try { reg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'fonts.json'), 'utf8')).fonts; } catch (_) {}
  let css = '';
  for (const f of Object.values(reg)) {
    if (!f.family || !dir || !fs.existsSync(path.join(dir, f.file))) continue;
    const fmt = f.file.endsWith('.woff2') ? 'woff2' : 'truetype';
    css += `@font-face{font-family:"${f.family}";font-weight:${f.weight};font-style:normal;font-display:block;src:url("/_fonts/${encodeURIComponent(f.file)}") format("${fmt}");}\n`;
  }
  return css;
}

function serve(root, port) {
  const runtime = path.join(__dirname, '..', 'stage');
  const fonts = process.env.KAD_FONTS || '';
  const server = http.createServer((req, res) => {
    let p;
    try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch (_) { res.writeHead(400); return res.end(); }
    if (p === '/_kad/fonts.css') { res.writeHead(200, { 'Content-Type': MIME['.css'], 'Cache-Control': 'no-store' }); return res.end(fontsCss()); }
    let base = root, rel = p;
    if (p.startsWith('/_kad/')) { base = runtime; rel = p.slice(5); }
    else if (p.startsWith('/_fonts/')) { base = fonts; rel = p.slice(7); }
    const file = path.normalize(path.join(base, rel));
    if (!base || !file.startsWith(path.normalize(base))) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(buf);
    });
  });
  return new Promise((resolve) => server.listen(port || 0, '127.0.0.1', () => resolve(server)));
}

(async () => {
  const o = args();
  const html = path.resolve(o.html);
  if (!fs.existsSync(html)) { console.error('✗ 스테이지 파일이 없어요: ' + html); process.exit(1); }
  // 스테이지가 ../rec, ../brand 를 가리키므로 한 단계 위(프로젝트 폴더)를 뿌리로 삼는다.
  const root = path.dirname(path.dirname(html));
  const rel = '/' + path.relative(root, html).split(path.sep).map(encodeURIComponent).join('/');
  const server = await serve(root, o.port);
  const origin = 'http://127.0.0.1:' + server.address().port;

  if (o.cmd === 'serve') {
    console.log('미리보기: ' + origin + rel + '?format=' + o.format);
    console.log('(스페이스바 = 재생/멈춤. 끝내려면 Ctrl+C)');
    return;
  }

  const { chromium } = require('playwright');
  const [W, H] = FORMATS[o.format];
  const ss = o.cmd === 'info' ? 1 : Math.max(1, Math.min(3, o.ss || 1));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: ss, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  const page = await ctx.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push('스크립트 오류: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  page.on('response', (r) => { if (r.status() >= 400) problems.push('불러오지 못함(' + r.status() + '): ' + decodeURIComponent(r.url().replace(origin, ''))); });
  const fail = async (msg) => { console.error('✗ ' + msg); for (const p of [...new Set(problems)].slice(0, 8)) console.error('  · ' + p); await browser.close(); server.close(); process.exit(1); };

  await page.goto(`${origin}${rel}?format=${encodeURIComponent(o.format)}&render=1`, { waitUntil: 'load', timeout: 60000 });
  const hasKad = await page.evaluate(() => !!window.KAD);
  if (!hasKad) await fail('스테이지에 런타임이 없어요. <script src="/_kad/kad-stage.js"></script> 를 넣었는지 확인하세요.');
  const err = await page.evaluate(() => window.KAD.ready.then(() => null, (e) => e.message));
  if (err) await fail('스테이지를 준비하지 못했어요: ' + err);
  const tl = await page.evaluate(() => window.KAD.timeline());
  const cdp = await ctx.newCDPSession(page);
  const shot = async (format, quality) => Buffer.from((await cdp.send('Page.captureScreenshot', {
    format, quality, optimizeForSpeed: format === 'png', clip: { x: 0, y: 0, width: W, height: H, scale: ss },
  })).data, 'base64');
  const seek = (t) => page.evaluate((x) => window.KAD.seek(x), t);

  if (o.cmd === 'info') {
    const texts = await page.evaluate(() => window.KAD.texts);
    const roles = await page.evaluate(() => [...document.querySelectorAll('[data-role]')].map((e) => ({ role: e.dataset.role, text: e.textContent.replace(/\s+/g, ' ').trim() })));
    const cuts = await page.evaluate(() => (window.KAD.audit ? window.KAD.audit() : []));
    process.stdout.write(JSON.stringify({ timeline: tl, texts, roles, cuts, problems: [...new Set(problems)] }));
  } else if (o.cmd === 'still') {
    const outDir = path.resolve(o.out || path.join(root, 'stills'));
    fs.mkdirSync(outDir, { recursive: true });
    const times = o.at ? o.at.split(',').map(Number) : tl.items.map((it) => it.start + it.dur * 0.6);
    const tag = path.basename(path.dirname(html)) + '_' + o.format.replace(':', 'x');
    const files = [];
    for (const t of times) {
      await seek(Math.min(tl.duration, Math.max(0, t)));
      const f = path.join(outDir, `${tag}_${t.toFixed(2).padStart(6, '0')}.png`);
      fs.writeFileSync(f, await shot('png'));
      files.push({ t, f });
    }
    process.stdout.write(JSON.stringify({ files, timeline: tl }));
  } else if (o.cmd === 'render') {
    const out = path.resolve(o.out || path.join(root, 'out', 'video.mp4'));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const from = o.from != null ? o.from : 0, to = o.to != null ? Math.min(o.to, tl.duration) : tl.duration;
    const n = Math.max(1, Math.round((to - from) * o.fps));
    const vf = (ss > 1 ? `scale=${W}:${H}:flags=lanczos,` : '') + 'format=yuv420p';
    const ff = spawn(process.env.KAD_FFMPEG || 'ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(o.fps), '-c:v', 'png', '-i', '-',
      '-an', '-vf', vf, '-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
      '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'pipe'] });
    let fferr = '';
    ff.stderr.on('data', (d) => { fferr += d; });
    const done = new Promise((r) => ff.on('close', r));
    const t0 = Date.now();
    let last = -1;
    for (let i = 0; i < n; i++) {
      await seek(from + i / o.fps);
      const buf = await shot('png');
      if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
      const pct = Math.floor(((i + 1) / n) * 10);
      if (pct !== last) { last = pct; process.stderr.write(`  · 합성 ${pct * 10}% (${((Date.now() - t0) / 1000).toFixed(0)}초 경과)\n`); }
    }
    ff.stdin.end();
    const code = await done;
    if (code !== 0) await fail('영상으로 묶지 못했어요: ' + fferr.trim().slice(-300));
    tl.video = path.basename(out);
    tl.fps = o.fps;
    if (o.from == null && o.to == null) fs.writeFileSync(out.replace(/\.mp4$/i, '') + '.timeline.json', JSON.stringify(tl, null, 2));
    process.stdout.write(JSON.stringify({ out, duration: (to - from), frames: n, seconds: (Date.now() - t0) / 1000, problems: [...new Set(problems)] }));
  }
  await browser.close();
  server.close();
})().catch((e) => { console.error('✗ ' + (e && e.message ? e.message.split('\n')[0] : e)); process.exit(1); });
