// Длительный полёт в браузере с ускорением времени и приказами: ловим ошибки в динамике.
const { chromium } = require('playwright');
const path = require('path');
const OUT = process.env.SHOTS || '/tmp/claude-0/shots';
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 915, height: 412 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}\n${e.stack}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[error] ${m.text()}`); });
  await page.goto('file://' + path.resolve('dist/www/index.html'));
  await page.waitForSelector('.title-wrap', { timeout: 60000 });
  await page.click('text=Новая карьера');
  await page.click('text=Занять кресло разведчика');
  await page.evaluate(() => { const a = window.__app; a.career.missionsDone = 8; a.nextMission = null; a.plan = null; a.screens.hub(); });
  await page.click('text=На взлёт');
  await page.waitForTimeout(1500);
  const send = async (t) => { await page.fill('#chat-in', t); await page.press('#chat-in', 'Enter'); await page.waitForTimeout(300); };
  await send('Набери высоту до 64 тысяч');
  await send('Сокол-1, держитесь рядом');
  const t0 = Date.now();
  let shot = 0;
  while (Date.now() - t0 < 150000) {
    await page.evaluate(() => { const G = window.__app.G; if (G && !G.decisions.length) G.timeScale = 32; });
    await page.waitForTimeout(5000);
    const st = await page.evaluate(() => { const G = window.__app.G; if (!G) return null; return { t: Math.round(G.t), mode: G.ac.ap.mode, aware: Math.round(G.enemy.aware), dec: G.decisions.map((d) => d.title), msl: G.combat.engagements, contacts: G.intel.contacts.length, phase: G.ac.phase }; });
    if (!st) break;
    console.log(JSON.stringify(st));
    if (st.dec.length) { await page.click('.dec .chip.primary').catch(() => {}); }
    if (st.t > 900 && !st.sent) { await send('Передай данные через око'); }
    if (shot < 3 && st.t > 600 * (shot + 1)) { await page.screenshot({ path: `${OUT}/20_long_${shot}.png` }); shot++; }
    if (st.t > 2400) { await send('Уходим домой'); break; }
  }
  await page.click('.tbtn[data-station="map"]');
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/21_long_map.png` });
  await page.click('.tbtn[data-station="intel"]');
  await page.click('#st-tabs >> text=Объекты');
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/22_long_objects.png` });
  await page.click('#st-tabs >> text=Сигналы');
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/23_long_signals.png` });
  await page.click('#st-tabs >> text=Снимки');
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/24_long_images.png` });
  console.log('ERRORS:', errors.length ? '\n' + errors.slice(0, 10).join('\n') : 'none');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
