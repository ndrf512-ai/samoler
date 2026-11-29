// Взлёт глазами экипажа: на полосе, разбег, отрыв, набор; вид снаружи на полосе.
//   SEAT=pilot|recon|combat node tests/takeoff.e2e.cjs
const { chromium } = require('playwright');
const path = require('path');
const OUT = process.env.SHOTS || '/tmp/claude-0/shots4';
require('fs').mkdirSync(OUT, { recursive: true });
const BTN = { pilot: 'Занять кресло пилота', recon: 'Занять кресло разведчика', combat: 'Занять кресло оператора' };
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 915, height: 412 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('file://' + path.resolve('dist/www/index.html'));
  await page.waitForSelector('.title-wrap', { timeout: 60000 });
  const seat = process.env.SEAT || 'pilot';
  await page.click('text=Новая карьера');
  await page.click(`text=${BTN[seat]}`);
  await page.click('text=На взлёт');
  await page.waitForTimeout(2500);
  await page.evaluate(() => { const G = window.__app.G; G.weather.clock = 17.2; window.__app.cockpit.envT = 0; });
  const look = async (y, p) => page.evaluate(([y, p]) => { const c = window.__app.cockpit; c.lookAt(y, p); c.yaw = y; c.pitch = p; }, [y, p]);
  const shot = (n) => page.screenshot({ path: `${OUT}/${n}.png` });
  await look(0, -0.12); await page.waitForTimeout(1500); await shot(`t1_${seat}_lineup`);
  await look(1.3, -0.2); await page.waitForTimeout(1200); await shot(`t2_${seat}_side_ground`);
  // ускоряем до разбега
  await page.evaluate(() => { const G = window.__app.G; if (G.ac.to?.stage === 'hold') G.ac.releaseBrakes(); G.decisions.slice().forEach((d) => G.resolveDecision(d, 0)); });
  await look(0, -0.12);
  await page.waitForFunction(() => (window.__app.G.ac.to?.v ?? 999) > 55, null, { timeout: 120000 });
  await shot(`t3_${seat}_roll`);
  await page.waitForFunction(() => window.__app.G.ac.altFt > 300, null, { timeout: 120000 });
  await page.waitForTimeout(800);
  await shot(`t4_${seat}_liftoff`);
  await page.click('#tb-view');
  await page.evaluate(() => { const c = window.__app.cockpit; c.orb.yaw = c.orb.yawT = 2.7; c.orb.pitch = c.orb.pitchT = 0.12; });
  await page.waitForTimeout(1500);
  await shot(`t5_${seat}_outside_climb`);
  await page.click('#tb-view');
  console.log('PHASE', await page.evaluate(() => `${window.__app.G.ac.phase} ${Math.round(window.__app.G.ac.altFt)}`));
  console.log('ERRORS:', errors.length ? errors.slice(0, 6).join('\n') : 'none');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
