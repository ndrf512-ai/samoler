// Графика: самопроверка белого кадра включает режим совместимости; оба режима рисуют картинку.
const { chromium } = require('playwright');
const path = require('path');
const OUT = process.env.SHOTS || '/tmp/claude-0/shots4';
require('fs').mkdirSync(OUT, { recursive: true });
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 915, height: 412 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('file://' + path.resolve('dist/www/index.html'));
  await page.waitForSelector('.title-wrap', { timeout: 60000 });
  await page.click('text=Новая карьера');
  await page.click('text=Занять кресло пилота');
  await page.click('text=На взлёт');
  await page.waitForTimeout(7000);
  const st = () => page.evaluate(() => JSON.stringify({ white: window.__app.lastWhite, auto: window.__app.settings.gfxAutoCompat, cockpit: !!window.__app.cockpit.compat, world: !!window.__app.w3d.compat }));
  console.log('normal start on runway:', await st());
  await page.screenshot({ path: `${OUT}/g1_runway_normal.png` });
  // искусственно белый кадр → самопроверка должна включить совместимость
  await page.evaluate(() => { const a = window.__app; a.renderer.setClearColor(0xffffff, 1); a.w3d.scene.visible = false; a.cockpit.scene.visible = false; a.scheduleWhiteChecks(); });
  await page.waitForTimeout(3500);
  console.log('after white frame:', await st());
  await page.evaluate(() => { const a = window.__app; a.renderer.setClearColor(0x000000, 1); a.w3d.scene.visible = true; a.cockpit.scene.visible = true; });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}/g2_runway_compat.png` });
  const ok = await page.evaluate(() => window.__app.settings.gfxAutoCompat && window.__app.w3d.compat && window.__app.cockpit.compat);
  console.log(ok ? 'GFX OK' : 'GFX FAIL');
  console.log('ERRORS:', errors.length ? errors.slice(0, 5).join('\n') : 'none');
  await browser.close();
  if (!ok || errors.length) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
