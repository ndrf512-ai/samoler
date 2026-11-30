// Система не даёт создать WebGL (так бывает после сброса видеочипа): игра ждёт, пробует снова,
// затем сама перезапускает приложение, а если это не помогло — показывает кнопку и подсказку.
const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const run = async (opts) => {
    const page = await browser.newPage({ viewport: { width: 915, height: 412 } });
    await page.addInitScript((o) => {
      let fails = o.fails;
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (t, a) {
        if (/webgl/.test(t) && fails > 0) { fails--; return null; }
        return orig.call(this, t, a);
      };
      if (o.android) window.AndroidBridge = { restartApp() { window.__restarted = (window.__restarted || 0) + 1; }, vibrate() {}, speak() {}, ttsAvailable() { return false; } };
      if (o.recent) localStorage.setItem('__probe', '1');
    }, opts);
    await page.goto('file://' + path.resolve('dist/www/index.html'));
    if (opts.recent) await page.evaluate(() => { const k = Object.keys(localStorage).find((x) => /settings/i.test(x)); const s = k ? JSON.parse(localStorage.getItem(k)) : {}; s.restartAt = Date.now(); localStorage.setItem(k || 'sirin.settings', JSON.stringify(s)); });
    if (opts.recent) await page.reload();
    const t0 = Date.now();
    if (opts.expectTitle) await page.waitForSelector('.title-wrap', { timeout: 60000 });
    else await page.waitForFunction(() => !document.getElementById('ld-act').classList.contains('hidden'), null, { timeout: 60000 });
    if (opts.android) await page.waitForTimeout(2000);
    const r = await page.evaluate(() => ({ sub: document.getElementById('ld-sub').textContent, diag: document.getElementById('ld-diag').textContent, restarted: window.__restarted || 0, safe: window.__app.safe }));
    r.ms = Date.now() - t0;
    await page.close();
    return r;
  };
  // 1) отказ на первых попытках — дождались и запустились
  const a = await run({ fails: 4, expectTitle: true });
  console.log('retry:', JSON.stringify(a));
  // 2) отказ всегда, Android — сами перезапускаем приложение
  await new Promise((r) => setTimeout(r, 1800));
  const b = await run({ fails: 999, android: true });
  await new Promise((r) => setTimeout(r, 200));
  console.log('android:', JSON.stringify(b));
  const ok = a.safe === true && b.restarted === 1 && /Перезапускаю/.test(b.sub);
  console.log(ok ? 'WEBGLBLOCK OK' : 'WEBGLBLOCK FAIL');
  await browser.close();
  if (!ok) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
