// Осмотр кабины на троих: каждое кресло, окна на крыло, товарищи по экипажу,
// ночь, повреждения, вид снаружи, станции.
//   SEAT=pilot|recon|combat node tests/cockpit.e2e.cjs
const { chromium } = require('playwright');
const path = require('path');
const OUT = process.env.SHOTS || '/tmp/claude-0/shots3';
require('fs').mkdirSync(OUT, { recursive: true });
const BTN = { pilot: 'Занять кресло пилота', recon: 'Занять кресло разведчика', combat: 'Занять кресло оператора' };
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 915, height: 412 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}\n${e.stack}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[error] ${m.text()}`); });
  await page.goto('file://' + path.resolve('dist/www/index.html'));
  await page.waitForSelector('.title-wrap', { timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}/01_title.png` });
  const seat = process.env.SEAT || 'pilot';
  await page.click('text=Новая карьера');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/01b_roles.png` });
  await page.click(`text=${BTN[seat]}`);
  await page.click('text=На взлёт');
  await page.waitForTimeout(3500);
  const look = async (yaw, pitch, name, wait = 1600) => { await page.evaluate(([y, p]) => { const c = window.__app.cockpit; c.lookAt(y, p); c.yaw = y; c.pitch = p; }, [yaw, pitch]); await page.waitForTimeout(wait); await page.screenshot({ path: `${OUT}/${name}.png` }); };
  // тандем: у каждого окна с обеих сторон; пилот оглядывается на экипаж, задние смотрят вперёд через него
  const fwdP = -0.2, side = 1;
  // сначала дождаться отрыва — осмотр в наборе высоты
  await page.evaluate(() => { const G = window.__app.G; G.decisions.slice().forEach((d) => G.resolveDecision(d, 0)); if (G.ac.to?.stage === 'hold') G.ac.releaseBrakes(); G.timeScale = 8; });
  await page.waitForFunction(() => window.__app.G.ac.phase === 'cruise', null, { timeout: 180000 });
  await page.evaluate(() => { const G = window.__app.G; G.timeScale = 1; G.ac.altFt = 31000; G.ac.ap.alt = 31000; });
  await look(0, fwdP, `02_${seat}_fwd`);
  await look(1.35, -0.3, `03_${seat}_window_left`);
  await look(-1.35, -0.3, `04_${seat}_window_right`);
  await look(seat === 'pilot' ? 2.75 : 0, seat === 'pilot' ? -0.2 : -0.15, `05_${seat}_crew_view`);
  await look(0, -0.7, `06_${seat}_panel`);
  // закат: солнце сбоку — пятна света через окна
  await page.evaluate(() => { const G = window.__app.G; G.weather.clock = 17.6; G.ac.hdg = 20; window.__app.cockpit.envT = 0; });
  await look(side * 0.9, -0.45, `07_${seat}_sunset_light`, 2500);
  // ночь
  await page.evaluate(() => { window.__app.G.weather.clock = 23.3; window.__app.cockpit.envT = 0; });
  await look(0.2, fwdP, `08_${seat}_night`, 2500);
  // повреждения: правое крыло и двигатель, авионика
  await page.evaluate(() => { const G = window.__app.G; G.weather.clock = 18.6; window.__app.cockpit.envT = 0; G.airframe.hit([0.6, 0, -0.8], 0.7, 'тест'); G.airframe.hit([0.9, -0.2, -0.3], 0.6, 'тест'); G.airframe.hit([0, -0.5, 0.4], 0.6, 'тест'); });
  await page.waitForTimeout(4000);
  await look(side * 1.35, -0.25, `09_${seat}_damage_window`, 1500);
  await look(0, -0.6, `10_${seat}_damage_screens`, 1500);
  // вид снаружи
  await page.click('#tb-view');
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${OUT}/11_${seat}_outside.png` });
  await page.evaluate(() => { const c = window.__app.cockpit; c.orb.yawT = c.orb.yaw = 0.7; c.orb.pitchT = c.orb.pitch = 0.5; });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}/12_${seat}_outside_front.png` });
  await page.evaluate(() => { const c = window.__app.cockpit; c.orb.yawT = c.orb.yaw = 3.6; c.orb.pitchT = c.orb.pitch = -0.35; window.__app.G.ac.gearDown = true; });
  await page.waitForTimeout(8000);
  await page.screenshot({ path: `${OUT}/13_${seat}_outside_below_gear.png` });
  await page.click('#tb-view');
  await page.click('.tbtn[data-station="def"]');
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${OUT}/14_${seat}_defense.png` });
  await page.click('.tbtn[data-station="flight"]');
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${OUT}/15_${seat}_flight.png` });
  await page.click('#st-close');
  await page.fill('#chat-in', 'Экипаж, проверка систем');
  await page.press('#chat-in', 'Enter');
  await page.waitForTimeout(9000);
  await page.screenshot({ path: `${OUT}/16_${seat}_syscheck.png` });
  const fps = await page.evaluate(() => new Promise((res) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 3000) requestAnimationFrame(f); else res(n / 3); }; requestAnimationFrame(f); }));
  console.log('FPS (SwiftShader):', fps.toFixed(1));
  console.log('ERRORS:', errors.length ? '\n' + errors.slice(0, 8).join('\n') : 'none');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
