// Сквозная проверка интерфейса в Chromium: экраны, полёт, станции, приказы.
const { chromium } = require('playwright');
const path = require('path');
const OUT = process.env.SHOTS || '/tmp/claude-0/shots';
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 915, height: 412 }, deviceScaleFactor: 1, hasTouch: false });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}\n${e.stack}`));
  await page.goto('file://' + path.resolve('dist/www/index.html'));
  await page.waitForSelector('.title-wrap', { timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}/01_title.png` });
  await page.click('text=Новая карьера');
  await page.click('text=Занять переднее кресло');
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/02_hub.png` });
  await page.click('text=На взлёт');
  await page.waitForTimeout(3500);
  await page.screenshot({ path: `${OUT}/03_flight.png` });
  const send = async (t) => { await page.fill('#chat-in', t); await page.press('#chat-in', 'Enter'); await page.waitForTimeout(400); };
  await send('Держи курс, я занимаюсь разведкой.');
  await send('Сокол-2, что у вас по северному сектору?');
  await page.evaluate(() => { window.__app.G.timeScale = 32; });
  await page.waitForTimeout(6000);
  await page.evaluate(() => { window.__app.G.timeScale = 1; });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${OUT}/04_flight_msgs.png` });
  for (const st of ['map', 'intel', 'sys', 'comms']) {
    await page.click(`.tbtn[data-station="${st}"]`);
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${OUT}/05_station_${st}.png` });
  }
  await page.click('.tbtn[data-station="intel"]');
  await page.waitForTimeout(300);
  await page.click('#st-tabs >> text=Объекты');
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${OUT}/06_intel_objects.png` });
  await page.click('#st-close');
  // ночь и вид на напарника
  await page.evaluate(() => { const G = window.__app.G; G.weather.clock = 23.4; window.__app.cockpit.lookAt(-0.9, -0.15); });
  await page.waitForTimeout(1800);
  await page.screenshot({ path: `${OUT}/07_night_partner.png` });
  await page.evaluate(() => { const G = window.__app.G; G.weather.clock = 5.0; window.__app.cockpit.lookAt(0.3, 0.05); });
  await page.waitForTimeout(1800);
  await page.screenshot({ path: `${OUT}/08_dawn.png` });
  // решение и тревога
  await page.evaluate(() => { const G = window.__app.G; G.sys.damageZone('center', 0.6); });
  await page.waitForTimeout(3500);
  await page.screenshot({ path: `${OUT}/09_damage.png` });
  // конец вылета
  await page.evaluate(() => { const G = window.__app.G; G.ac.phase = 'landed'; G.finish(); });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}/10_debrief.png` });
  const fps = await page.evaluate(() => new Promise((res) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 2000) requestAnimationFrame(f); else res(n / 2); }; requestAnimationFrame(f); }));
  console.log('fps (swiftshader, headless):', fps);
  console.log('ERRORS:', errors.length ? '\n' + errors.join('\n') : 'none');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
