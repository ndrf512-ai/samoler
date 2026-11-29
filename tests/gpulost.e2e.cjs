// Потеря WebGL-контекста посреди вылета: игра перезапускается в безопасном режиме и работает.
const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 915, height: 412 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('file://' + path.resolve('dist/www/index.html'));
  await page.waitForSelector('.title-wrap', { timeout: 60000 });
  await page.click('text=Новая карьера');
  await page.click('text=Занять кресло пилота');
  await page.click('text=На взлёт');
  await page.waitForTimeout(4000);
  // имитируем сброс графики видеочипом
  await page.evaluate(() => window.__app.renderer.getContext().getExtension('WEBGL_lose_context').loseContext());
  await page.waitForTimeout(1000);
  const msg = await page.evaluate(() => document.getElementById('ld-sub').textContent);
  console.log('message:', msg);
  await page.waitForSelector('.title-wrap', { timeout: 90000 });
  const st = await page.evaluate(() => JSON.stringify({ safe: window.__app.safe, lost: window.__app.settings.gfxLost, compat: !!window.__app.cockpit.compat, shadows: window.__app.renderer.shadowMap.enabled, career: !!window.__app.career }));
  console.log('after reload:', st);
  // снова в вылет — в безопасном режиме
  await page.click('text=Продолжить');
  await page.click('text=На взлёт');
  await page.waitForTimeout(5000);
  await page.screenshot({ path: '/tmp/claude-0/shots4/s_safe_mission.png' });
  const ok = JSON.parse(st).safe && JSON.parse(st).compat && JSON.parse(st).career;
  console.log(ok ? 'GPULOST OK' : 'GPULOST FAIL', 'ERRORS:', errors.length ? errors.slice(0, 4).join(' | ') : 'none');
  await browser.close();
  if (!ok) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
