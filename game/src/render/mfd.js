// Рисование страниц МФИ на 2D-канвасе (используется в кабине и в интерфейсе).
import { DEG, clamp, norm360, angDiff, bearing, dist, fmtInt, fmtHdg, pad, fmtClock, makeRng } from '../core/util.js';
import { borderY, coastX, W, H, HOME } from '../world/world.js';
import { KINDS } from '../sim/catalog.js';

export const C = {
  g: '#5ce0a8', g2: '#2f8f6a', c: '#6fd6ff', a: '#ffb347', r: '#ff5a4f', w: '#e8f0f0', m: '#e070ff', dim: '#3c5a55', bg: '#03080a', y: '#ffe66d',
};
const F = (px, bold = true) => `${bold ? '600 ' : ''}${px}px "Roboto Mono", "DejaVu Sans Mono", monospace`;

const BORDER = [];
for (let x = -100; x <= W + 100; x += 4) BORDER.push([x, borderY(x)]);
const COAST = [];
for (let y = -100; y <= H + 120; y += 4) COAST.push([coastX(y), y]);

function frame(ctx, w, h, title, sub) {
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(92,224,168,0.08)';
  ctx.lineWidth = 1;
  for (let y = 0; y < h; y += 3) { ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(w, y + 0.5); ctx.stroke(); }
  if (title) {
    ctx.fillStyle = C.g; ctx.font = F(Math.round(w * 0.042));
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText(title, w * 0.03, h * 0.02);
    if (sub) { ctx.textAlign = 'right'; ctx.fillStyle = C.g2; ctx.fillText(sub, w * 0.97, h * 0.02); }
  }
}

// ---------- ПИЛОТАЖНЫЙ ----------
export function drawPFD(ctx, G, w, h) {
  const ac = G.ac;
  frame(ctx, w, h);
  const cx = w / 2, cy = h * 0.5, R = w * 0.3;
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip();
  ctx.translate(cx, cy);
  ctx.rotate(-ac.bank * DEG);
  const ppd = R / 25;
  const off = ac.pitch * ppd;
  ctx.fillStyle = '#1d5a8a'; ctx.fillRect(-R * 2, -R * 2 + off, R * 4, R * 2);
  ctx.fillStyle = '#5a3a1e'; ctx.fillRect(-R * 2, off, R * 4, R * 2);
  ctx.strokeStyle = C.w; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(-R * 2, off); ctx.lineTo(R * 2, off); ctx.stroke();
  ctx.font = F(w * 0.028, false); ctx.fillStyle = C.w; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  for (let p = -20; p <= 20; p += 5) {
    if (!p) continue;
    const y = off - p * ppd;
    const L = p % 10 ? R * 0.18 : R * 0.32;
    ctx.beginPath(); ctx.moveTo(-L, y); ctx.lineTo(L, y); ctx.stroke();
    if (!(p % 10)) ctx.fillText(String(Math.abs(p)), L + 4, y);
  }
  ctx.restore();
  // силуэт самолёта
  ctx.strokeStyle = C.y; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(cx - R * 0.5, cy); ctx.lineTo(cx - R * 0.15, cy); ctx.lineTo(cx, cy + R * 0.08); ctx.lineTo(cx + R * 0.15, cy); ctx.lineTo(cx + R * 0.5, cy); ctx.stroke();
  // дуга крена
  ctx.strokeStyle = C.w; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx, cy, R + 6, -Math.PI * 0.83, -Math.PI * 0.17); ctx.stroke();
  ctx.save(); ctx.translate(cx, cy); ctx.rotate(-ac.bank * DEG);
  ctx.fillStyle = C.w; ctx.beginPath(); ctx.moveTo(0, -R - 6); ctx.lineTo(-7, -R - 18); ctx.lineTo(7, -R - 18); ctx.closePath(); ctx.fill();
  ctx.restore();
  // ленты скорости/высоты
  const tapeW = w * 0.16;
  const tape = (x, val, step, fmt, label, col) => {
    ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(x, cy - R, tapeW, R * 2);
    ctx.strokeStyle = C.dim; ctx.strokeRect(x, cy - R, tapeW, R * 2);
    ctx.save(); ctx.beginPath(); ctx.rect(x, cy - R, tapeW, R * 2); ctx.clip();
    ctx.font = F(w * 0.03, false); ctx.fillStyle = C.w; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const px = R / 4 / step;
    const base = Math.floor(val / step) * step;
    for (let k = -6; k <= 6; k++) {
      const v = base + k * step;
      const y = cy - (v - val) * px;
      ctx.fillText(fmt(v), x + tapeW / 2, y);
    }
    ctx.restore();
    ctx.fillStyle = '#000'; ctx.fillRect(x - 2, cy - 16, tapeW + 4, 32);
    ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.strokeRect(x - 2, cy - 16, tapeW + 4, 32);
    ctx.fillStyle = col; ctx.font = F(w * 0.036); ctx.fillText(fmt(val, true), x + tapeW / 2, cy + 1);
    ctx.font = F(w * 0.026); ctx.fillStyle = C.g2; ctx.fillText(label, x + tapeW / 2, cy - R - 14);
  };
  tape(w * 0.02, ac.mach * 100, 5, (v, b) => (b ? `M${(v / 100).toFixed(2)}` : (v / 100).toFixed(2).replace(/^0/, '')), 'MACH', C.g);
  tape(w * 0.82, ac.altFt, 1000, (v, b) => (b ? fmtInt(Math.round(v / 10) * 10) : String(Math.round(v / 1000))), 'ALT', C.g);
  // курс
  const hy = h * 0.88;
  ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(w * 0.2, hy - 18, w * 0.6, 34);
  ctx.save(); ctx.beginPath(); ctx.rect(w * 0.2, hy - 18, w * 0.6, 34); ctx.clip();
  ctx.font = F(w * 0.028, false); ctx.fillStyle = C.w; ctx.textAlign = 'center';
  for (let k = -40; k <= 40; k += 10) {
    const hh = Math.round(ac.hdg / 10) * 10 + k;
    const x = cx + angDiff(ac.hdg, hh) * (w * 0.006);
    ctx.fillText(fmtHdg(hh), x, hy);
  }
  ctx.restore();
  ctx.fillStyle = C.y; ctx.font = F(w * 0.034); ctx.textAlign = 'center';
  ctx.fillText(fmtHdg(ac.hdg), cx, hy - 28);
  // вертикальная скорость
  ctx.fillStyle = C.g; ctx.font = F(w * 0.026); ctx.textAlign = 'right';
  ctx.fillText(`${ac.vsFpm >= 0 ? '+' : ''}${Math.round(ac.vsFpm / 100) * 100}`, w * 0.98, cy + R + 22);
  // табло режимов
  const ap = ac.ap;
  ctx.textAlign = 'left'; ctx.font = F(w * 0.034);
  ctx.fillStyle = ap.mode === 'MAN' ? C.a : C.g;
  ctx.fillText(ap.mode === 'MAN' ? 'AP OFF' : `AP ${ap.mode}`, w * 0.03, h * 0.06);
  ctx.fillStyle = C.c; ctx.textAlign = 'center';
  ctx.fillText(`ALT ${fmtInt(Math.round(ap.alt / 100) * 100)}`, cx, h * 0.06);
  ctx.textAlign = 'right'; ctx.fillStyle = ap.dash ? C.a : C.c;
  ctx.fillText(ap.dash ? 'DASH' : `M ${ap.mach.toFixed(2)}`, w * 0.97, h * 0.06);
  if (ac.turb > 0.2) { ctx.fillStyle = C.a; ctx.textAlign = 'center'; ctx.fillText('TURB', cx, h * 0.13); }
}

// ---------- ТАКТИЧЕСКАЯ КАРТА ----------
export function drawTSD(ctx, G, w, h, range = 120, opts = {}) {
  const ac = G.ac;
  const fs = opts.fs || w * 0.026;
  frame(ctx, w, h, opts.fs ? null : 'TSD', `${range} KM`);
  const cx = w / 2, cy = h * (opts.north ? 0.5 : 0.62);
  const k = (h * (opts.north ? 0.46 : 0.55)) / range;
  const rot = opts.north ? 0 : -ac.hdg * DEG;
  const vx = opts.view ? opts.view.x : ac.x, vy = opts.view ? opts.view.y : ac.y;
  const T = (x, y) => {
    const dx = (x - vx) * k, dy = -(y - vy) * k;
    const c = Math.cos(rot), s = Math.sin(rot);
    return [cx + dx * c - dy * s, cy + dx * s + dy * c];
  };
  const poly = (pts, col, wdt = 1.5, dash = null) => {
    ctx.strokeStyle = col; ctx.lineWidth = wdt; ctx.setLineDash(dash || []);
    ctx.beginPath();
    pts.forEach(([x, y], i) => { const [px, py] = T(x, y); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
    ctx.stroke(); ctx.setLineDash([]);
  };
  poly(COAST, 'rgba(111,214,255,0.35)');
  poly(BORDER, 'rgba(255,90,79,0.55)', 1.5, [6, 4]);
  // кольца дальности
  ctx.strokeStyle = 'rgba(92,224,168,0.18)'; ctx.lineWidth = 1;
  for (let r = range / 2; r <= range * 1.01; r += range / 2) { ctx.beginPath(); ctx.arc(cx, cy, r * k, 0, Math.PI * 2); ctx.stroke(); }
  // грозы (метеорадар)
  if (G.sys.ok('wxr') || opts.full) for (const s of G.weather.storms) { const [x, y] = T(s.x, s.y); ctx.fillStyle = 'rgba(255,90,79,0.18)'; ctx.beginPath(); ctx.arc(x, y, s.r * k, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = 'rgba(255,179,71,0.25)'; ctx.beginPath(); ctx.arc(x, y, s.r * 0.5 * k, 0, Math.PI * 2); ctx.fill(); }
  // район задания
  const a = G.mission.aoi;
  { const [x, y] = T(a.x, a.y); ctx.strokeStyle = 'rgba(224,112,255,0.6)'; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.arc(x, y, a.r * k, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); }
  if (G.mission.emergency) { const e = G.mission.emergency; const [x, y] = T(e.x, e.y); ctx.strokeStyle = C.a; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.arc(x, y, 25 * k, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); }
  // маршрут
  const rt = [[ac.x, ac.y], ...ac.route.slice(ac.wp).map((p) => [p.x, p.y])];
  if (rt.length > 1) poly(rt, C.m, 2);
  if (ac.ap.mode === 'ORBIT' && ac.ap.orbit) { const o = ac.ap.orbit; const [x, y] = T(o.x, o.y); ctx.strokeStyle = 'rgba(224,112,255,0.5)'; ctx.beginPath(); ctx.arc(x, y, o.r * k, 0, Math.PI * 2); ctx.stroke(); }
  // прошлые объекты (поиск изменений)
  if (G.mission.type === 'change') for (const v of Object.values(G.intel.prior)) { const [x, y] = T(v.x, v.y); ctx.strokeStyle = 'rgba(200,200,200,0.4)'; ctx.strokeRect(x - 4, y - 4, 8, 8); }
  // пеленги РТР
  ctx.lineWidth = 1;
  for (const tr of G.sensors.tracks) {
    if (!tr.active || tr.fix && tr.fix.errMaj < 3) continue;
    const L = Math.min(range * 1.2, 400);
    const own = { x: ac.x, y: ac.y };
    const ex = own.x + Math.sin(tr.brg * DEG) * L, ey = own.y + Math.cos(tr.brg * DEG) * L;
    poly([[own.x, own.y], [ex, ey]], tr.air ? 'rgba(255,90,79,0.35)' : tr === G.sensors.focus ? 'rgba(255,230,109,0.7)' : 'rgba(255,179,71,0.28)', tr === G.sensors.focus ? 1.5 : 1);
  }
  // контакты
  ctx.font = F(Math.max(10, fs)); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  for (const c of G.intel.contacts) {
    if (c.dropped) continue;
    const [x, y] = T(c.x, c.y);
    if (x < -20 || y < -20 || x > w + 20 || y > h + 20) continue;
    const th = G.intel.threatOf(c);
    const decoy = c.best === 'decoy' || c.mark === 'decoy';
    const col = decoy ? C.dim : th ? C.r : c.confirmed ? C.a : C.y;
    if (c.err > 1 && c.err < range) { ctx.strokeStyle = col; ctx.globalAlpha = 0.35; ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.arc(x, y, c.err * k, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1; }
    if (th && !decoy && c.conf > 0.5 && opts.rings !== false) { ctx.strokeStyle = 'rgba(255,90,79,0.4)'; ctx.beginPath(); ctx.arc(x, y, Math.min(th.range, 36) * k, 0, Math.PI * 2); ctx.stroke(); }
    ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 2;
    const sel = G.ui?.selected === c;
    ctx.beginPath();
    if (th) { ctx.moveTo(x, y - 7); ctx.lineTo(x + 7, y + 6); ctx.lineTo(x - 7, y + 6); ctx.closePath(); }
    else ctx.rect(x - 5, y - 5, 10, 10);
    ctx.stroke();
    if (sel) { ctx.strokeStyle = C.w; ctx.beginPath(); ctx.arc(x, y, 12, 0, Math.PI * 2); ctx.stroke(); }
    if (opts.labels !== false) ctx.fillText(`${c.id.slice(2)} ${G.intel.short(c)}`, x + 9, y);
  }
  // союзники
  for (const f of G.allies.flights) {
    if (f.lost || f.gone) continue;
    const [x, y] = T(f.x, f.y);
    ctx.fillStyle = C.g; ctx.strokeStyle = C.g;
    ctx.beginPath(); ctx.arc(x, y, 5, Math.PI, 0); ctx.stroke();
    ctx.fillText(f.call, x + 8, y - 6);
    if (f.jamming && f.jamSector != null) {
      ctx.strokeStyle = 'rgba(92,224,168,0.25)';
      const b1 = (f.jamSector - 25) * DEG + rot - Math.PI / 2, b2 = (f.jamSector + 25) * DEG + rot - Math.PI / 2;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, 300 * k, b1, b2); ctx.closePath(); ctx.stroke();
    }
  }
  // воздушные цели противника (известные нам)
  for (const p of G.allies.picture.values()) {
    const [x, y] = T(p.x, p.y);
    ctx.strokeStyle = C.r; ctx.fillStyle = C.r;
    ctx.beginPath(); ctx.moveTo(x - 6, y); ctx.lineTo(x, y - 6); ctx.lineTo(x + 6, y); ctx.stroke();
    const hd = p.hdg * DEG + rot;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.sin(hd) * 14, y - Math.cos(hd) * 14); ctx.stroke();
    ctx.fillText(`${Math.round(p.alt / 1000)}`, x + 8, y + 8);
  }
  for (const i of G.sensors.irs) {
    if (G.allies.picture.has(i.a)) continue;
    const [x, y] = T(i.a.x, i.a.y);
    ctx.strokeStyle = C.a; ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.stroke();
  }
  // ракеты
  for (const m of G.combat.missiles) {
    if (m.done) continue;
    const [x, y] = T(m.x, m.y);
    ctx.fillStyle = C.r; ctx.fillRect(x - 3, y - 3, 6, 6);
  }
  // точки съёмки
  for (const t of G.sensors.tasks) { const [x, y] = T(t.x, t.y); ctx.strokeStyle = C.c; ctx.beginPath(); ctx.arc(x, y, Math.max(4, t.r * k), 0, Math.PI * 2); ctx.stroke(); }
  // свой самолёт
  const [ox, oy] = T(ac.x, ac.y);
  ctx.save(); ctx.translate(ox, oy); ctx.rotate(opts.north ? ac.hdg * DEG : 0);
  ctx.fillStyle = C.w; ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(8, 8); ctx.lineTo(0, 4); ctx.lineTo(-8, 8); ctx.closePath(); ctx.fill();
  ctx.restore();
  if (!opts.north) { ctx.fillStyle = C.g; ctx.font = F(fs * 1.2); ctx.textAlign = 'center'; ctx.fillText(fmtHdg(ac.hdg), cx, h * 0.07); }
  const wp = ac.currentWp();
  if (wp) { ctx.textAlign = 'left'; ctx.font = F(fs * 1.05); ctx.fillStyle = C.m; ctx.fillText(`${wp.name} ${Math.round(dist(ac.x, ac.y, wp.x, wp.y))}KM`, w * 0.03, h * 0.95); }
}

// ---------- РТР / СПО ----------
export function drawESM(ctx, G, w, h) {
  const ac = G.ac, s = G.sensors;
  frame(ctx, w, h, 'ESM/RWR', G.sys.ok('esm') ? `${s.activeTracks().length} EMIT` : 'FAIL');
  const cx = w / 2, cy = h * 0.47, R = w * 0.36;
  ctx.strokeStyle = 'rgba(92,224,168,0.35)'; ctx.lineWidth = 1.2;
  for (const r of [R, R * 0.66, R * 0.33]) { ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke(); }
  for (let a = 0; a < 360; a += 30) { const t = a * DEG; ctx.beginPath(); ctx.moveTo(cx + Math.sin(t) * R * 0.95, cy - Math.cos(t) * R * 0.95); ctx.lineTo(cx + Math.sin(t) * R, cy - Math.cos(t) * R); ctx.stroke(); }
  ctx.font = F(w * 0.03); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const tr of s.tracks) {
    if (!tr.active) continue;
    const rel = angDiff(ac.hdg, tr.brg) * DEG;
    const rr = R * clamp(0.25 + 0.75 * (tr.d || 200) / 400, 0.25, 1);
    const x = cx + Math.sin(rel) * rr, y = cy - Math.cos(rel) * rr;
    const col = tr.air ? C.r : tr.em.type === 'fc' ? C.a : tr.decoySusp > 0.5 ? C.dim : C.g;
    ctx.strokeStyle = col; ctx.globalAlpha = 0.5; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(x, y); ctx.stroke(); ctx.globalAlpha = 1;
    ctx.fillStyle = col;
    const lbl = tr.classified ? (tr.air ? tr.obj.def.short : (KINDS[tr.obj.kind]?.short || '?')) : tr.band;
    ctx.fillText(lbl, x, y);
    if (tr === s.focus) { ctx.strokeStyle = C.y; ctx.strokeRect(x - 20, y - 11, 40, 22); }
  }
  // захваты
  for (const r of s.rwr) {
    if (!r.lock) continue;
    const rel = angDiff(ac.hdg, r.brg) * DEG;
    const x = cx + Math.sin(rel) * R * 0.5, y = cy - Math.cos(rel) * R * 0.5;
    ctx.strokeStyle = C.r; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, y, 16, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = C.r; ctx.fillText(r.sym, x, y);
  }
  ctx.fillStyle = C.w; ctx.beginPath(); ctx.moveTo(cx, cy - 8); ctx.lineTo(cx + 6, cy + 6); ctx.lineTo(cx - 6, cy + 6); ctx.closePath(); ctx.fill();
  // фокус анализатора
  const f = s.focus;
  ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.font = F(w * 0.028);
  const y0 = h * 0.86;
  if (f) {
    ctx.fillStyle = C.y; ctx.fillText(`${f.id} ${fmtHdg(f.brg)}°  ${f.band}`, w * 0.04, y0);
    ctx.fillStyle = C.g2; ctx.fillRect(w * 0.04, y0 + h * 0.06, w * 0.92, 6);
    ctx.fillStyle = C.g; ctx.fillRect(w * 0.04, y0 + h * 0.06, w * 0.92 * f.progress, 6);
  } else { ctx.fillStyle = C.g2; ctx.fillText('ANALYZER IDLE', w * 0.04, y0); }
}

// ---------- снимки ----------
const NOISE = (() => { const r = makeRng(77); const a = new Float32Array(4096); for (let i = 0; i < a.length; i++) a[i] = r(); return a; })();
export function drawImage(ctx, img, w, h, G) {
  const t = img.type;
  ctx.fillStyle = t === 'flir' ? '#0b0b0b' : t === 'sar' ? '#050607' : '#3a3d38';
  ctx.fillRect(0, 0, w, h);
  const r = makeRng(Math.floor(img.x * 13 + img.y * 7));
  // фон
  for (let i = 0; i < 900; i++) {
    const x = r() * w, y = r() * h;
    const v = t === 'sar' ? (r() < 0.2 ? 60 + r() * 60 : 15 + r() * 25) : t === 'flir' ? 25 + r() * 35 : 60 + r() * 70;
    ctx.fillStyle = `rgb(${v},${v},${v * (t === 'eo' || t === 'lorop' ? 0.95 : 1)})`;
    ctx.fillRect(x, y, 2 + r() * 6, 2 + r() * 6);
  }
  const k = w / (img.r * 2);
  for (const f of img.found) {
    const x = w / 2 + (f.x - img.x) * k, y = h / 2 - (f.y - img.y) * k;
    const kind = f.kind;
    const hot = t === 'flir' ? (KINDS[kind].ir > 0.12 ? 235 : 45) : t === 'sar' ? (KINDS[kind].sar > 0.3 ? 240 : 90) : 200;
    ctx.fillStyle = `rgb(${hot},${hot},${hot})`;
    const n = kind.startsWith('ship') ? 1 : kind.includes('sam') || kind === 'decoy_visual' ? 6 : kind === 'aircraft_group' ? 5 : kind === 'convoy' || kind === 'artillery' ? 8 : 3;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, rr = n > 1 ? 10 + (i % 2) * 6 : 0;
      const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
      if (kind.startsWith('ship')) { ctx.fillRect(px - 22, py - 4, 44, 8); }
      else if (kind === 'aircraft_group') { ctx.fillRect(px - 6, py - 1.5, 12, 3); ctx.fillRect(px - 1.5, py - 6, 3, 12); }
      else ctx.fillRect(px - 3, py - 2, 6, 4);
    }
    if (kind.includes('radar') || kind === 'sam_lr') { ctx.strokeStyle = `rgb(${hot},${hot},${hot})`; ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.stroke(); }
    ctx.strokeStyle = C.y; ctx.lineWidth = 1.5; ctx.strokeRect(x - 26, y - 22, 52, 44);
    const c = G?.intel?.get(G.objects.find((o) => o.id === f.id));
    ctx.fillStyle = C.y; ctx.font = F(Math.max(11, w * 0.028)); ctx.textAlign = 'left';
    ctx.fillText(c ? c.id : '?', x + 28, y - 18);
  }
  ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(0, h - 26, w, 26);
  ctx.fillStyle = C.g; ctx.font = F(13); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText(`${{ sar: 'РСА', eo: 'ОПТИКА', lorop: 'ЛОРОП', flir: 'ТЕПЛОВИЗОР' }[t]}  Q ${(img.q * 100).toFixed(0)}%  ${img.found.length} ОБЪЕКТ.`, 8, h - 13);
}

export function drawSENS(ctx, G, w, h) {
  const s = G.sensors;
  const img = s.images[0];
  if (img && G.t - img.t < 240) { drawImage(ctx, img, w, h, G); return; }
  frame(ctx, w, h, 'SENSORS', `EMCON ${['FREE', 'LTD', 'SILENT'][G.sys.emcon]}`);
  ctx.font = F(w * 0.034); ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  const rows = [['radar', 'SAR'], ['esm', 'ESM'], ['elint', 'ELINT'], ['comint', 'COMINT'], ['eo', 'EO'], ['lorop', 'LOROP'], ['flir', 'FLIR'], ['irs', 'IRS']];
  rows.forEach(([id, n], i) => {
    const sy = G.sys.by[id];
    const busy = s.tasks.find((t) => ({ sar: 'radar', eo: 'eo', lorop: 'lorop', flir: 'flir' }[t.type] === id));
    const st = !G.sys.avail(id) ? 'FAIL' : busy ? `${Math.round((busy.t / busy.dur) * 100)}%` : sy.shed ? 'SHED' : sy.mode.toUpperCase();
    ctx.fillStyle = st === 'FAIL' ? C.r : busy ? C.c : st === 'ON' ? C.g : C.g2;
    ctx.fillText(n.padEnd(7) + st, w * 0.06, h * 0.13 + i * h * 0.095);
  });
}

// ---------- системы ----------
export function drawSYS(ctx, G, w, h) {
  const sys = G.sys;
  frame(ctx, w, h, 'SYSTEMS', sys.nominal() ? 'NOMINAL' : 'CAUTION');
  const groups = {};
  for (const s of sys.list) (groups[s.group] ||= []).push(s);
  const keys = Object.keys(groups);
  const cw = w / 2, ch = (h * 0.62) / Math.ceil(keys.length / 2);
  ctx.font = F(w * 0.028); ctx.textBaseline = 'middle';
  keys.forEach((g, i) => {
    const x = (i % 2) * cw + w * 0.04, y = h * 0.12 + Math.floor(i / 2) * ch;
    const arr = groups[g];
    const worst = arr.reduce((m, s) => Math.min(m, s.health), 1);
    const shed = arr.some((s) => s.shed);
    const col = worst <= 0.15 ? C.r : worst < 0.55 ? C.a : shed ? C.c : C.g;
    ctx.fillStyle = col; ctx.textAlign = 'left';
    ctx.fillText(g.toUpperCase().padEnd(7), x, y + ch / 2);
    for (let j = 0; j < arr.length; j++) {
      const s = arr[j];
      ctx.fillStyle = s.health <= 0.15 ? C.r : s.health < 0.55 ? C.a : s.shed ? C.c : s.mode === 'on' ? C.g : C.g2;
      ctx.fillRect(x + cw * 0.5 + j * (cw * 0.42 / arr.length), y + ch * 0.3, cw * 0.36 / arr.length, ch * 0.4);
    }
  });
  // питание/охлаждение
  const bar = (y, label, v, cap) => {
    ctx.fillStyle = C.g2; ctx.textAlign = 'left'; ctx.fillText(label, w * 0.04, y);
    ctx.strokeStyle = C.g2; ctx.strokeRect(w * 0.3, y - 7, w * 0.6, 14);
    const r = clamp(v / Math.max(1, cap), 0, 1.3);
    ctx.fillStyle = r > 1 ? C.r : r > 0.85 ? C.a : C.g;
    ctx.fillRect(w * 0.3, y - 7, w * 0.6 * Math.min(1, r), 14);
  };
  bar(h * 0.8, 'POWER', sys.power.demand, sys.power.supply);
  bar(h * 0.87, 'COOL', sys.cool.load, sys.cool.cap);
  const caut = sys.cautions().slice(0, 2);
  ctx.textAlign = 'left';
  caut.forEach((c, i) => { ctx.fillStyle = c.lvl === 'W' ? C.r : c.lvl === 'C' ? C.a : C.c; ctx.fillText(c.text, w * 0.04 + i * w * 0.48, h * 0.95); });
}

// ---------- двигатели ----------
export function drawENG(ctx, G, w, h) {
  const sys = G.sys;
  frame(ctx, w, h, 'ENG', `FF ${(sys.fuel.flow * 3.6).toFixed(1)} T/H`);
  const gauge = (cx, cy, r, v, max, label, warn) => {
    ctx.strokeStyle = C.g2; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.arc(cx, cy, r, Math.PI * 0.75, Math.PI * 2.25); ctx.stroke();
    const f = clamp(v / max, 0, 1);
    ctx.strokeStyle = v > warn ? C.r : C.g;
    ctx.beginPath(); ctx.arc(cx, cy, r, Math.PI * 0.75, Math.PI * (0.75 + 1.5 * f)); ctx.stroke();
    ctx.fillStyle = C.w; ctx.font = F(w * 0.036); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(Math.round(v)), cx, cy);
    ctx.fillStyle = C.g2; ctx.font = F(w * 0.026); ctx.fillText(label, cx, cy + r * 0.75);
  };
  sys.eng.forEach((e, i) => {
    const x = w * (0.27 + i * 0.46);
    gauge(x, h * 0.28, w * 0.11, e.n1, 105, `N1 ${i + 1}`, 101);
    gauge(x, h * 0.55, w * 0.09, e.egt, 900, 'EGT', 820);
    if (e.fire) { ctx.fillStyle = C.r; ctx.font = F(w * 0.04); ctx.fillText('FIRE', x, h * 0.12); }
    else if (!e.run) { ctx.fillStyle = C.a; ctx.font = F(w * 0.04); ctx.fillText('OFF', x, h * 0.12); }
  });
  ctx.font = F(w * 0.032); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillStyle = C.g; ctx.fillText(`FUEL ${fmtInt(Math.round(sys.fuel.kg / 10) * 10)} KG`, w * 0.05, h * 0.75);
  ctx.fillStyle = sys.fuel.leak > 0.05 ? C.r : C.g2; ctx.fillText(sys.fuel.leak > 0.05 ? `LEAK ${Math.round(sys.fuel.leak * 3600)} KG/H` : 'BAL AUTO', w * 0.55, h * 0.75);
  const hy = sys.hyd;
  ctx.fillStyle = C.g; ctx.fillText(`HYD A ${Math.round(hy.A)}  B ${Math.round(hy.B)}  E ${Math.round(hy.E)}`, w * 0.05, h * 0.84);
  ctx.fillText(`GEN ${Math.round(sys.power.g1)}/${Math.round(sys.power.g2)} APU ${sys.apuRun ? 'ON' : 'OFF'} BAT ${Math.round(sys.batt * 100)}%`, w * 0.05, h * 0.92);
}

// ---------- табло ----------
export function drawUFD(ctx, G, w, h) {
  const ac = G.ac, sys = G.sys;
  ctx.fillStyle = '#020504'; ctx.fillRect(0, 0, w, h);
  const caut = sys.cautions();
  const warn = caut.find((c) => c.lvl === 'W');
  const lock = G.sensors.rwr.some((r) => r.lock);
  const msl = G.combat.threatToUs().length;
  const mode = ac.phase === 'approach' ? 'APPROACH' : msl ? 'MISSILE' : ac.ap.mode === 'EVADE' ? 'EVADE' : ac.ap.mode === 'ORBIT' ? 'ORBIT' : isFinite(ac.mach) && ac.ap.dash ? 'DASH' : 'CRUISE';
  ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  ctx.font = F(h * 0.36);
  ctx.fillStyle = msl || lock ? C.r : C.g;
  ctx.fillText(mode, w * 0.02, h * 0.3);
  ctx.fillStyle = C.g;
  ctx.fillText(`ALT ${fmtInt(Math.round(ac.altFt / 100) * 100)} FT`, w * 0.36, h * 0.3);
  ctx.fillStyle = C.c;
  ctx.textAlign = 'right';
  ctx.fillText(fmtClock(G.weather.clock), w * 0.98, h * 0.3);
  ctx.textAlign = 'left';
  ctx.fillStyle = warn || lock || msl ? C.r : caut.length ? C.a : C.g;
  const blink = (Date.now() / 400) % 2 < 1;
  const txt = msl ? 'MISSILE LAUNCH' : lock ? 'RADAR LOCK' : warn ? warn.text : caut.length ? caut[0].text : 'SYSTEMS NOMINAL';
  if (!(msl || lock) || blink) ctx.fillText(txt, w * 0.02, h * 0.74);
  ctx.fillStyle = C.g2; ctx.textAlign = 'right';
  ctx.fillText(`EMCON ${['0', '1', '2'][sys.emcon]}  M${ac.mach.toFixed(2)}`, w * 0.98, h * 0.74);
}

export const PAGES = { PFD: drawPFD, TSD: drawTSD, ESM: drawESM, SENS: drawSENS, SYS: drawSYS, ENG: drawENG, UFD: drawUFD };
export { F, HOME, pad, norm360, bearing };

// ---------- EICAS: двигатели, топливо, гидравлика, электрика, сигнализация ----------
export function drawEICAS(ctx, G, w, h) {
  const sys = G.sys;
  frame(ctx, w, h, 'EICAS', sys.engines.auto ? 'FADEC AUTO' : 'FADEC MAN');
  const fs = Math.round(w * 0.04);
  ctx.textBaseline = 'middle';
  const bar = (x, y, bw, bh, v, max, warn, label, txt) => {
    ctx.strokeStyle = C.g2; ctx.strokeRect(x, y, bw, bh);
    const f = clamp(v / max, 0, 1);
    ctx.fillStyle = v > warn ? C.r : v > warn * 0.94 ? C.a : C.g;
    ctx.fillRect(x + 1, y + bh * (1 - f), bw - 2, bh * f);
    ctx.fillStyle = C.g2; ctx.font = F(fs * 0.8); ctx.textAlign = 'center';
    ctx.fillText(label, x + bw / 2, y + bh + fs * 0.7);
    ctx.fillStyle = C.w; ctx.font = F(fs * 0.85);
    ctx.fillText(txt, x + bw / 2, y - fs * 0.6);
  };
  sys.eng.forEach((e, i) => {
    const x0 = w * (0.05 + i * 0.25);
    const st = e.fire ? 'FIRE' : e.state === 'START' ? 'START' : !e.run ? 'OFF' : e.autoLimit < 0.99 || e.limit < 0.99 ? 'LIM' : 'RUN';
    ctx.fillStyle = st === 'FIRE' ? C.r : st === 'RUN' ? C.g : C.a; ctx.font = F(fs); ctx.textAlign = 'center';
    ctx.fillText(`${i + 1} ${st}`, x0 + w * 0.1, h * 0.14);
    bar(x0, h * 0.26, w * 0.06, h * 0.38, e.n1, 105, 101, 'N1', Math.round(e.n1));
    bar(x0 + w * 0.08, h * 0.26, w * 0.06, h * 0.38, e.egt, 950, 870, 'EGT', Math.round(e.egt));
    ctx.fillStyle = e.vib > 2.2 ? C.r : e.vib > 1.1 ? C.a : C.g2; ctx.font = F(fs * 0.8); ctx.textAlign = 'left';
    ctx.fillText(`VIB ${e.vib.toFixed(1)}`, x0, h * 0.77);
    ctx.fillStyle = e.oilP < 25 ? C.r : e.oilP < 40 ? C.a : C.g2;
    ctx.fillText(`OIL ${Math.round(e.oilP)}`, x0, h * 0.83);
  });
  // топливо по бакам
  const fx = w * 0.56;
  ctx.textAlign = 'left'; ctx.font = F(fs); ctx.fillStyle = sys.fuel.totalLeak() > 0.02 ? C.r : C.g;
  ctx.fillText(`FUEL ${(sys.fuel.kg / 1000).toFixed(1)} T`, fx, h * 0.14);
  const T = sys.fuel.t;
  const tanks = [['fwd', 0.5, 0.24], ['L', 0.2, 0.42], ['ctr', 0.5, 0.42], ['R', 0.8, 0.42], ['aft', 0.5, 0.6]];
  for (const [id, u, v] of tanks) {
    const t = T[id];
    const x = fx + u * w * 0.36 - w * 0.045, y = h * v - h * 0.06, bw = w * 0.09, bh = h * 0.12;
    ctx.strokeStyle = t.leak > 0.01 ? C.r : C.g2; ctx.strokeRect(x, y, bw, bh);
    ctx.fillStyle = t.leak > 0.01 ? C.r : C.c;
    const f = t.kg / t.cap;
    ctx.fillRect(x + 1, y + bh * (1 - f), bw - 2, bh * f);
  }
  ctx.fillStyle = C.g2; ctx.font = F(fs * 0.8);
  ctx.fillText(`${sys.fuel.crossfeed ? 'XFEED' : ''} ${(sys.fuel.flow * 3.6).toFixed(1)}T/H`, fx, h * 0.74);
  // гидравлика и электрика
  const hy = sys.hyd.c;
  ctx.fillStyle = hy.A.press < 1500 || hy.B.press < 1500 ? C.a : C.g;
  ctx.fillText(`HYD ${Math.round(hy.A.press / 100) * 100}/${Math.round(hy.B.press / 100) * 100}${sys.hyd.edp.on ? ' EDP' : ''}`, fx, h * 0.8);
  ctx.fillStyle = sys.elec.mode === 'NORM' ? C.g : sys.elec.mode === 'SINGLE' ? C.a : C.r;
  ctx.fillText(`ELEC ${sys.elec.mode}${sys.apuRun ? ' APU' : ''}`, fx, h * 0.86);
  // сигнализация
  const caut = sys.cautions().slice(0, 2);
  ctx.textAlign = 'left'; ctx.font = F(fs * 0.85);
  caut.forEach((c, i) => { ctx.fillStyle = c.lvl === 'W' ? C.r : c.lvl === 'C' ? C.a : C.c; ctx.fillText(c.text, w * 0.04, h * (0.9 + i * 0.055)); });
}

// ---------- схема повреждений (вид сверху) ----------
const SIL = {
  nose: [[0, 12], [-0.8, 6], [0.8, 6]], cockpit: [[-0.8, 6], [0.8, 6], [0.9, 2.2], [-0.9, 2.2]],
  sensorBay: [[-0.5, 2.2], [0.5, 2.2], [0.5, 0.6], [-0.5, 0.6]], avionics: [[-0.9, 0.6], [0.9, 0.6], [0.9, -1.8], [-0.9, -1.8]],
  fuseCtr: [[-1, -1.8], [1, -1.8], [1, -5.2], [-1, -5.2]], fuseAft: [[-0.9, -5.2], [0.9, -5.2], [0.7, -9.5], [-0.7, -9.5]],
  wingL: [[-1, 0.4], [-14.6, -7.5], [-14.8, -8.5], [-1, -9.2]], wingR: [[1, 0.4], [14.6, -7.5], [14.8, -8.5], [1, -9.2]],
  engL: [[-2.0, -2.2], [-0.95, -2.2], [-0.95, -8.8], [-2.0, -8.8]], engR: [[0.95, -2.2], [2.0, -2.2], [2.0, -8.8], [0.95, -8.8]],
  tail: [[-2.6, -8.5], [2.6, -8.5], [2.2, -11.8], [-2.2, -11.8]],
};
export function drawDMG(ctx, G, w, h) {
  const af = G.airframe;
  const lvl = af.level;
  frame(ctx, w, h, 'DMG', ['NORMAL', 'DAMAGED', 'SERIOUS', 'CRITICAL', 'EMERGENCY'][lvl]);
  const k = Math.min(w / 32, h / 27);
  const cx = w / 2, cy = h * 0.47;
  const order = ['wingL', 'wingR', 'tail', 'fuseAft', 'fuseCtr', 'engL', 'engR', 'avionics', 'sensorBay', 'cockpit', 'nose'];
  const blink = Math.floor(Date.now() / 300) % 2;
  for (const id of order) {
    const c = af.c[id];
    const pts = SIL[id];
    const I = c.integrity;
    const col = c.fire > 0 && blink ? C.r : I > 0.9 ? '#2f8f6a' : I > 0.55 ? '#c9a040' : I > 0.2 ? '#d0602a' : '#b0302a';
    ctx.fillStyle = col; ctx.globalAlpha = 0.85;
    ctx.strokeStyle = '#0c1a16'; ctx.lineWidth = 1.5;
    ctx.beginPath();
    pts.forEach(([x, y], i) => { const px = cx + x * k, py = cy - y * k; i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.globalAlpha = 1;
  }
  ctx.font = F(w * 0.042); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = [C.g, C.a, C.a, C.r, C.r][lvl];
  ctx.fillText(['САМОЛЁТ ИСПРАВЕН', 'ПОВРЕЖДЕНИЯ', 'СЕРЬЁЗНЫЕ ПОВРЕЖДЕНИЯ', 'КРИТИЧЕСКОЕ', 'АВАРИЙНЫЙ РЕЖИМ'][lvl], cx, h * 0.86);
  ctx.font = F(w * 0.034); ctx.fillStyle = C.g2;
  const s = G.sys;
  const auto = (on, n) => `${n}${on ? '' : '·M'}`;
  ctx.fillText(`${auto(s.engines.auto, 'ENG')} ${auto(s.fuel.auto, 'FUEL')} ${auto(s.elec.auto, 'ELEC')} ${auto(s.hyd.auto, 'HYD')} ${auto(s.cooling.auto, 'COOL')} · FCS ${s.flightLaw.slice(0, 3)}`, cx, h * 0.94);
}

// ---------- строка задания для задней кабины ----------
export function drawMSN(ctx, G, w, h) {
  ctx.fillStyle = '#020504'; ctx.fillRect(0, 0, w, h);
  const m = G.mission;
  const done = m.objectives.filter((o) => o.check(G).done).length;
  const tx = G.intel.pendingTx;
  ctx.textBaseline = 'middle'; ctx.font = F(h * 0.36);
  ctx.textAlign = 'left'; ctx.fillStyle = C.g;
  ctx.fillText(`«${m.code}» ${done}/${m.objectives.length}`, w * 0.02, h * 0.3);
  ctx.textAlign = 'right'; ctx.fillStyle = tx ? C.a : C.g2;
  ctx.fillText(tx ? `TX ${tx.method === 'satcom' ? 'SAT' : 'RELAY'} ${Math.round(tx.t)}s` : `UNSENT ${G.intel.unreported().length}`, w * 0.98, h * 0.3);
  ctx.textAlign = 'left'; ctx.fillStyle = G.sys.emcon >= 2 ? C.c : C.g2;
  ctx.fillText(`EMCON ${G.sys.emcon} · ESM ${G.sensors.activeTracks().length} · OBJ ${G.intel.contacts.length}`, w * 0.02, h * 0.74);
  ctx.textAlign = 'right'; ctx.fillStyle = G.sensors.tasks.length ? C.c : C.g2;
  const t = G.sensors.tasks[0];
  ctx.fillText(t ? `${t.type.toUpperCase()} ${Math.round(t.t / t.dur * 100)}%` : 'SENS READY', w * 0.98, h * 0.74);
}

// ---------- экипажи и связь ----------
export function drawCREW(ctx, G, w, h) {
  frame(ctx, w, h, 'CREW/COMM', G.sys.ok('comms') ? 'SECURE' : 'DEGR');
  const fs = w * 0.032;
  ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  let y = h * 0.15;
  ctx.font = F(fs * 0.9);
  for (const m of G.crew.members) {
    ctx.fillStyle = { pilot: '#7fd3ff', recon: '#9cff8a', combat: '#ffb347' }[m.key];
    ctx.fillText(`${m.short.padEnd(9)}${m.isPlayer ? '—' : m.activity.text}`.slice(0, 40), w * 0.04, y);
    y += h * 0.085;
  }
  y += h * 0.03;
  for (const f of G.allies.flights) {
    if (f.gone) continue;
    ctx.fillStyle = f.lost ? C.r : f.pending ? C.a : C.g;
    ctx.font = F(fs);
    ctx.fillText(f.call.toUpperCase().padEnd(9), w * 0.04, y);
    ctx.fillStyle = C.g2; ctx.font = F(fs * 0.85);
    const d = Math.round(dist(f.x, f.y, G.ac.x, G.ac.y));
    ctx.fillText(f.lost ? 'LOST' : `${d}KM ${f.dir.type.toUpperCase()}${f.pending ? ' ?' : ''}`, w * 0.4, y);
    y += h * 0.1;
    if (y > h * 0.95) break;
  }
}

// ---------- панель автопилота на козырьке ----------
export const AP_BUTTONS = ['AP', 'A/T', 'HDG', 'NAV', 'ALT', 'ORB'];
export function drawAPP(ctx, G, w, h) {
  const ap = G.ac.ap;
  const lim = G.sys.flightLimits();
  ctx.fillStyle = '#101416'; ctx.fillRect(0, 0, w, h);
  const bw = w / AP_BUTTONS.length;
  AP_BUTTONS.forEach((b, i) => {
    const x = i * bw;
    const on = b === 'AP' ? ap.mode !== 'MAN' : b === 'A/T' ? ap.at : b === 'HDG' ? ap.mode === 'HDG' : b === 'NAV' ? ap.mode === 'NAV' : b === 'ALT' ? ap.mode !== 'MAN' : ap.mode === 'ORBIT';
    const avail = b === 'A/T' ? lim.atOk : lim.apOk;
    ctx.fillStyle = '#1d2326'; ctx.fillRect(x + 3, 3, bw - 6, h - 6);
    ctx.fillStyle = !avail ? '#5a2a20' : on ? '#7dffb8' : '#3c5a52';
    ctx.font = F(h * 0.3); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(b, x + bw / 2, h * 0.32);
    const val = b === 'HDG' ? fmtHdg(ap.mode === 'HDG' ? ap.hdg : G.ac.hdg) : b === 'ALT' ? `${Math.round(ap.alt / 1000)}K` : b === 'A/T' ? `M.${Math.round((ap.dash ? G.ac.maxMach() : ap.mach) * 100)}` : '';
    ctx.fillStyle = '#b8f0d8'; ctx.font = F(h * 0.24, false);
    ctx.fillText(val, x + bw / 2, h * 0.72);
    if (on && avail) { ctx.fillStyle = '#7dffb8'; ctx.fillRect(x + bw * 0.3, h - 8, bw * 0.4, 3); }
  });
}

// ---------- СПО: круговой индикатор облучения, ракеты, воздушные цели ----------
export function drawRWR(ctx, G, w, h) {
  const pic = G.crew.pic, ac = G.ac;
  frame(ctx, w, h, 'RWR/MAWS', ['CLEAR', 'SEARCH', 'TRACK', 'LOCK', 'MISSILE'][pic.level]);
  const cx = w / 2, cy = h * 0.55, R = Math.min(w, h) * 0.4;
  ctx.strokeStyle = C.g2; ctx.lineWidth = 1.5;
  for (const k of [0.33, 0.66, 1]) { ctx.beginPath(); ctx.arc(cx, cy, R * k, 0, Math.PI * 2); ctx.stroke(); }
  ctx.beginPath(); ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy); ctx.stroke();
  // самолёт в центре
  ctx.fillStyle = C.w; ctx.beginPath(); ctx.moveTo(cx, cy - 8); ctx.lineTo(cx + 9, cy + 6); ctx.lineTo(cx - 9, cy + 6); ctx.fill();
  const blink = Math.floor(performance.now() / 300) % 2 === 0;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const r of G.sensors.rwr) {
    const a = angDiff(ac.hdg, r.brg) * DEG;
    // близость по уровню сигнала: захват и наведение — ближе к центру
    const k = r.lock ? 0.3 : r.type === 'fc' ? 0.5 : r.air ? 0.62 : 0.85;
    const x = cx + Math.sin(a) * R * k, y = cy - Math.cos(a) * R * k;
    ctx.fillStyle = r.lock ? (blink ? C.r : C.a) : r.type === 'fc' ? C.a : C.g;
    ctx.font = F(Math.round(w * 0.05));
    ctx.fillText(r.sym, x, y);
    if (r.lock) { ctx.strokeStyle = C.r; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, w * 0.05, 0, Math.PI * 2); ctx.stroke(); }
  }
  for (const m of G.combat.threatToUs()) {
    if (!m.warned) continue;
    const a = angDiff(ac.hdg, bearing(ac.x, ac.y, m.x, m.y)) * DEG;
    const d = clamp(dist(ac.x, ac.y, m.x, m.y) / 30, 0.08, 1);
    const x = cx + Math.sin(a) * R * d, y = cy - Math.cos(a) * R * d;
    ctx.fillStyle = blink ? C.r : C.w; ctx.font = F(Math.round(w * 0.06)); ctx.fillText('M', x, y);
  }
  for (const r of pic.airThreats()) {
    const a = (r.side ?? 0) * DEG;
    const d = r.d != null ? clamp(r.d / 150, 0.1, 1) : 1;
    const x = cx + Math.sin(a) * R * d, y = cy - Math.cos(a) * R * d;
    ctx.strokeStyle = r.closure < -0.05 ? C.a : C.c; ctx.lineWidth = 2;
    ctx.strokeRect(x - 6, y - 6, 12, 12);
  }
  const d = G.sys.defense;
  ctx.font = F(Math.round(w * 0.035)); ctx.textAlign = 'left'; ctx.fillStyle = d.ecmOn ? C.a : C.g2;
  ctx.fillText(`ECM ${d.ecmOn ? 'ON' : 'SBY'} ${d.program.band || 'WB'}`, w * 0.03, h * 0.93);
  ctx.textAlign = 'right'; ctx.fillStyle = C.g2;
  ctx.fillText(`CH${G.sys.cm.chaff} FL${G.sys.cm.flares}`, w * 0.97, h * 0.93);
}

// ---------- оборонительный комплекс ----------
export function drawDEF(ctx, G, w, h) {
  const d = G.sys.defense, sys = G.sys;
  frame(ctx, w, h, 'DEF SUITE', `RDY ${Math.round(d.readiness * 100)}%`);
  const fs = w * 0.045;
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  const row = (y, k, v, col) => { ctx.font = F(fs * 0.8); ctx.fillStyle = C.g2; ctx.fillText(k, w * 0.05, y); ctx.font = F(fs); ctx.fillStyle = col; ctx.fillText(v, w * 0.38, y); };
  row(h * 0.2, 'ECM', !sys.avail('ecm') ? 'FAIL' : d.ecmOn ? 'RADIATE' : 'STBY', !sys.avail('ecm') ? C.r : d.ecmOn ? C.a : C.g);
  row(h * 0.32, 'PROG', d.program.band ? `${d.program.kind === 'deceive' ? 'RGPO' : 'NOISE'} ${d.program.band}` : 'WIDEBAND', d.program.band ? C.g : C.y);
  row(h * 0.44, 'CMDS', `${d.cmMode === 'auto' ? 'AUTO' : 'MAN'} C${sys.cm.chaff} F${sys.cm.flares}`, sys.ok('cmds') ? C.g : C.r);
  row(h * 0.56, 'TOWED', { stowed: 'STOWED', deploying: `OUT ${Math.round(d.towed.cable * 100)}%`, deployed: 'DEPLOYED', lost: d.towed.spares ? 'LOST/SPARE' : 'LOST' }[d.towed.state], d.towed.state === 'deployed' ? C.c : d.towed.state === 'lost' ? C.a : C.g);
  row(h * 0.68, 'AAM', `${d.aam}/2`, d.aam ? C.g : C.dim);
  row(h * 0.8, 'MAWS', sys.ok('maws') ? 'ACTIVE' : 'FAIL', sys.ok('maws') ? C.g : C.r);
  ctx.fillStyle = C.g2; ctx.fillRect(w * 0.05, h * 0.9, w * 0.9, 4);
  ctx.fillStyle = C.g; ctx.fillRect(w * 0.05, h * 0.9, w * 0.9 * d.readiness, 4);
}

// Помехи на экране: повреждённая авионика, перегрев, своя РЭП, просадка питания
export function screenNoise(ctx, w, h, k) {
  if (k <= 0) return;
  const t = performance.now();
  const n = Math.ceil(k * 14);
  for (let i = 0; i < n; i++) {
    const y = ((NOISE[(i * 37 + Math.floor(t / 70)) % 4096] * h) | 0);
    const hh = 1 + NOISE[(i * 13 + Math.floor(t / 50)) % 4096] * 7 * k;
    ctx.fillStyle = `rgba(${150 + (i % 3) * 30},${200 - (i % 2) * 60},${180},${0.15 + k * 0.35})`;
    ctx.fillRect(0, y, w, hh);
  }
  if (k > 0.5 && NOISE[Math.floor(t / 90) % 4096] < k * 0.25) { ctx.fillStyle = 'rgba(0,0,0,0.85)'; ctx.fillRect(0, 0, w, h); }
}

PAGES.EICAS = drawEICAS; PAGES.DMG = drawDMG; PAGES.MSN = drawMSN; PAGES.CREW = drawCREW; PAGES.APP = drawAPP; PAGES.RWR = drawRWR; PAGES.DEF = drawDEF;
export { dist };
