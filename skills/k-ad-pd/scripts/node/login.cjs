// 사용자가 창에서 직접 로그인하게 하고, 창을 닫으면 세션(쿠키)을 파일에 남긴다.
// 비밀번호는 어디에도 기록하지 않는다. 세션 파일은 영상·저장소에 넣지 않는다.
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

(async () => {
  const a = process.argv.slice(2);
  const url = a[0];
  const auth = a[a.indexOf('--auth') + 1];
  const mobile = a.includes('--mobile');
  if (!url || !auth) { console.error('사용법: login.cjs <주소> --auth <세션파일> [--mobile]'); process.exit(2); }
  fs.mkdirSync(path.dirname(path.resolve(auth)), { recursive: true });

  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    locale: 'ko-KR', timezoneId: 'Asia/Seoul',
  });
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
  console.log('열린 창에서 직접 로그인한 뒤, 창을 닫아 주세요. (비밀번호는 저장하지 않아요)');

  let closed = false;
  browser.on('disconnected', () => { closed = true; });
  page.on('close', () => { closed = true; });
  // 창이 닫히면 세션을 읽을 수 없으므로 열려 있는 동안 계속 저장해 둔다.
  while (!closed) {
    try { await context.storageState({ path: auth }); } catch (_) { break; }
    await new Promise((r) => setTimeout(r, 1200));
  }
  try { await browser.close(); } catch (_) {}
  if (fs.existsSync(auth)) console.log('✓ 로그인 세션을 저장했어요: ' + auth);
  else { console.error('✗ 세션을 저장하지 못했어요. 다시 시도해 주세요.'); process.exit(1); }
})().catch((e) => { console.error('✗ ' + e.message); process.exit(1); });
