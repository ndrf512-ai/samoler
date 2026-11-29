// Члены экипажа в кабине: кресло (каркас, подушки, подголовник, подлокотники,
// привязные ремни), тело, шлем с маской и шлангом, руки с инверсной
// кинематикой — кисти следуют за органами управления. Голова и корпус
// поворачиваются туда, куда человек смотрит: на свой пульт, в окно, на угрозу
// или на того, с кем говорит.
import * as THREE from 'three';
import { clamp, lerp } from '../core/util.js';

const UP = new THREE.Vector3(0, 1, 0);
const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tmpC = new THREE.Vector3();

function bone(mesh, a, b, len) {
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  tmpA.copy(b).sub(a);
  const l = tmpA.length();
  mesh.quaternion.setFromUnitVectors(UP, tmpA.normalize());
  mesh.scale.set(1, l / len, 1);
}

// двухзвенная ИК: плечо S, цель T, длины a,b, направление сгиба локтя pole
export function solveArm(S, T, a, b, pole, outElbow) {
  const d = Math.min(tmpA.copy(T).sub(S).length(), a + b - 0.001);
  const dir = tmpA.normalize();
  const along = (a * a - b * b + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, a * a - along * along));
  tmpB.copy(pole).sub(tmpC.copy(dir).multiplyScalar(pole.dot(dir))).normalize();
  outElbow.copy(S).add(tmpC.copy(dir).multiplyScalar(along)).add(tmpB.multiplyScalar(h));
  return outElbow;
}

// Кресло — отдельный объект: его видно и своё (подлокотники, ремни на ногах)
export function buildSeat(mats, hip, opts = {}) {
  const g = new THREE.Group();
  g.position.copy(hip);
  const add = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.castShadow = true; m.receiveShadow = true; g.add(m); return m; };
  const rb = (w, h, d, r = 0.02) => new THREE.BoxGeometry(w, h, d, 2, 2, 2);
  // чашка сиденья и подушка
  add(rb(0.5, 0.07, 0.48), mats.seat, 0, -0.08, -0.02);
  add(rb(0.44, 0.06, 0.42), mats.cushion, 0, -0.025, -0.04);
  // боковины чашки
  for (const sx of [-1, 1]) add(rb(0.04, 0.16, 0.5), mats.seat, sx * 0.25, -0.02, -0.02);
  // спинка с поясничной подушкой
  const back = new THREE.Group(); back.position.set(0, 0.36, 0.22); back.rotation.x = 0.12; g.add(back);
  const bk = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; back.add(m); return m; };
  bk(rb(0.48, 0.8, 0.09), mats.seat, 0, 0, 0.03);
  bk(rb(0.4, 0.62, 0.06), mats.cushion, 0, -0.04, -0.03);
  for (const sx of [-1, 1]) bk(rb(0.05, 0.7, 0.1), mats.seat, sx * 0.23, -0.02, -0.03);
  // подголовник с вырезом под шлем
  const hr = bk(rb(0.3, 0.2, 0.12), mats.cushion, 0, 0.47, -0.02);
  for (const sx of [-1, 1]) bk(rb(0.06, 0.24, 0.14), mats.seat, sx * 0.17, 0.47, -0.02);
  // направляющие катапульты и рукоятка
  const rails = [-1, 1].map((sx) => bk(new THREE.BoxGeometry(0.035, 0.98, 0.05), mats.rail, sx * 0.27, 0.06, 0.06));
  add(new THREE.TorusGeometry(0.06, 0.012, 6, 14, Math.PI), mats.yellow, 0, 0.0, -0.3, Math.PI / 2, 0, 0);
  // подлокотники
  const arms = [-1, 1].map((sx) => {
    const a = add(rb(0.07, 0.05, 0.36), mats.cushion, sx * 0.29, 0.2, -0.02);
    add(new THREE.BoxGeometry(0.03, 0.2, 0.04), mats.rail, sx * 0.29, 0.08, 0.12);
    return a;
  });
  // привязная система: плечевые и поясные ремни, замок
  const straps = [];
  for (const sx of [-1, 1]) {
    straps.push(bk(new THREE.BoxGeometry(0.045, 0.5, 0.012), mats.strap, sx * 0.09, 0.12, -0.11));
    straps.push(add(new THREE.BoxGeometry(0.045, 0.012, 0.26), mats.strap, sx * 0.14, 0.13, -0.15, 0, sx * 0.5, 0));
    straps.push(add(new THREE.BoxGeometry(0.035, 0.012, 0.3), mats.strap, sx * 0.07, 0.05, -0.2, 0.1, -sx * 0.15, 0));
  }
  straps.push(add(new THREE.CylinderGeometry(0.035, 0.035, 0.015, 14), mats.rail, 0, 0.12, -0.2, Math.PI / 2, 0, 0));
  // основание и ящик кресла
  add(new THREE.BoxGeometry(0.42, opts.base ?? 0.25, 0.42), mats.dark, 0, -0.12 - (opts.base ?? 0.25) / 2, 0.02);
  return { g, back, headrest: hr, rails, straps, arms };
}

export class CrewMember {
  constructor(opts) {
    const { hip, mats, self = false, color = 0xb03020, female = false, seatBase, floor = hip.y - 0.4 } = opts;
    this.self = self;
    this.g = new THREE.Group();
    this.hip = hip.clone();
    this.seat = buildSeat(mats, hip, { base: seatBase });
    this.g.add(this.seat.g);
    this.body = new THREE.Group(); // всё, что поворачивается корпусом
    this.body.position.copy(hip);
    this.g.add(this.body);
    const suit = mats.suit, dark = mats.dark, helmet = mats.helmet;
    const sh = (m) => { m.castShadow = true; m.receiveShadow = true; return m; };
    const add = (geo, mat, pos, parent = this.g) => { const m = sh(new THREE.Mesh(geo, mat)); if (pos) m.position.copy(pos); parent.add(m); return m; };
    const H = hip;
    // ноги (к педалям/подставке)
    this.legs = [];
    for (const sx of [-1, 1]) {
      const thigh = add(new THREE.CapsuleGeometry(0.075, 0.32, 4, 10), suit);
      bone(thigh, new THREE.Vector3(H.x + sx * 0.11, H.y + 0.05, H.z - 0.02), new THREE.Vector3(H.x + sx * 0.13, H.y + 0.1, H.z - 0.44), 0.47);
      const shin = add(new THREE.CapsuleGeometry(0.06, 0.36, 4, 10), suit);
      const ankle = new THREE.Vector3(H.x + sx * 0.14, floor + 0.1, H.z - 0.62);
      bone(shin, new THREE.Vector3(H.x + sx * 0.13, H.y + 0.1, H.z - 0.44), ankle, 0.48);
      const boot = add(new THREE.BoxGeometry(0.11, 0.09, 0.26), dark, new THREE.Vector3(ankle.x, floor + 0.05, ankle.z - 0.07));
      const pocket = add(new THREE.BoxGeometry(0.06, 0.12, 0.14), mats.vest, new THREE.Vector3(H.x + sx * 0.19, H.y + 0.1, H.z - 0.26));
      this.legs.push(thigh, shin, boot, pocket);
    }
    // корпус: торс, разгрузочный жилет, плечи
    const B = this.body;
    this.torso = add(new THREE.CapsuleGeometry(0.155, 0.28, 6, 14), suit, new THREE.Vector3(0, 0.36, 0.06), B);
    this.torso.scale.set(female ? 0.96 : 1.06, 1, 0.7);
    this.vest = add(new THREE.BoxGeometry(0.31, 0.32, 0.08), mats.vest, new THREE.Vector3(0, 0.36, -0.045), B);
    for (const [x, y] of [[-0.08, 0.42], [0.08, 0.42], [-0.08, 0.3], [0.08, 0.3]]) add(new THREE.BoxGeometry(0.07, 0.07, 0.03), mats.vest, new THREE.Vector3(x, y, -0.095), B);
    this.shoulders = add(new THREE.CapsuleGeometry(0.065, 0.3, 4, 8), suit, new THREE.Vector3(0, 0.58, 0.07), B);
    this.shoulders.rotation.z = Math.PI / 2;
    this.patch = add(new THREE.BoxGeometry(0.06, 0.04, 0.01), new THREE.MeshStandardMaterial({ color, roughness: 0.6 }), new THREE.Vector3(-0.2, 0.52, -0.02), B);
    // голова: шлем, светофильтр, полоса, маска, шланг
    this.head = new THREE.Group();
    this.head.position.set(0, 0.76, 0.04);
    B.add(this.head);
    const helm = sh(new THREE.Mesh(new THREE.SphereGeometry(0.128, 24, 18), helmet));
    helm.scale.set(0.95, 1.0, 1.06);
    this.head.add(helm);
    const visor = sh(new THREE.Mesh(new THREE.SphereGeometry(0.133, 24, 12, Math.PI * 1.12, Math.PI * 0.76, Math.PI * 0.3, Math.PI * 0.3), mats.visor));
    visor.scale.set(0.98, 1.04, 1.1);
    this.head.add(visor);
    const visorBox = sh(new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.035, 0.05), helmet));
    visorBox.position.set(0, 0.1, -0.1); this.head.add(visorBox);
    const stripe = sh(new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.02, 0.24), new THREE.MeshStandardMaterial({ color, roughness: 0.6 })));
    stripe.position.set(0, 0.125, 0.0); this.head.add(stripe);
    const mask = sh(new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.058, 0.09, 14), dark));
    mask.rotation.x = Math.PI / 2; mask.position.set(0, -0.065, -0.115); this.head.add(mask);
    this.mask = mask;
    const hose = sh(new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.36, 8), dark));
    hose.position.set(0.05, -0.21, -0.06); hose.rotation.set(0.45, 0, 0.35); this.head.add(hose);
    const cord = sh(new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.4, 6), mats.strap));
    cord.position.set(-0.08, -0.22, 0.0); cord.rotation.set(0.2, 0, -0.3); this.head.add(cord);
    // руки
    this.arms = [-1, 1].map((sx) => {
      const S = new THREE.Vector3(H.x + sx * 0.2, H.y + 0.58, H.z + 0.06);
      const upper = add(new THREE.CapsuleGeometry(0.052, 0.24, 4, 10), suit);
      const fore = add(new THREE.CapsuleGeometry(0.046, 0.24, 4, 10), suit);
      const hand = add(new THREE.SphereGeometry(0.05, 14, 10), mats.glove);
      hand.scale.set(0.85, 0.62, 1.2);
      const thumb = add(new THREE.CapsuleGeometry(0.014, 0.04, 3, 6), mats.glove);
      const T = new THREE.Vector3(H.x + sx * 0.2, H.y + 0.2, H.z - 0.3);
      return { sx, S, S0: S.clone(), upper, fore, hand, thumb, T, cur: T.clone(), elbow: new THREE.Vector3() };
    });
    this.yaw = 0; this.pitch = 0; this.twist = 0;
    this.setSelf(self);
  }

  // своё тело: видны руки, ноги и кресло (без головы и спинки, чтобы не закрывать взгляд)
  setSelf(self) {
    this.self = self;
    this.head.visible = !self; this.torso.visible = !self; this.shoulders.visible = !self; this.vest.visible = !self; this.patch.visible = !self;
    this.seat.back.visible = !self;
    for (const c of this.body.children) if (c !== this.head) c.visible = !self;
  }

  setHands(left, right) {
    if (left) this.arms[0].T.copy(left);
    if (right) this.arms[1].T.copy(right);
  }

  update(dt, look = { yaw: 0, pitch: 0.2 }, talking = false) {
    const k = 1 - Math.pow(0.002, dt);
    const t = performance.now() / 1000;
    if (!this.self) {
      const kk = 1 - Math.pow(0.08, dt);
      this.yaw = lerp(this.yaw, clamp(look.yaw, -1.9, 1.9), kk);
      this.pitch = lerp(this.pitch, clamp(look.pitch, -0.5, 0.6), kk);
      // голова поворачивается до ±80°, дальше — корпус
      const extra = Math.sign(this.yaw) * Math.max(0, Math.abs(this.yaw) - 1.2);
      this.twist = lerp(this.twist, extra * 0.8 + this.yaw * 0.12, kk);
      this.body.rotation.y = this.twist;
      const nod = talking ? Math.sin(t * 9) * 0.025 : 0;
      this.head.rotation.set(this.pitch + nod, this.yaw - this.twist, Math.sin(t / 2.3) * 0.02 + (talking ? Math.sin(t * 3.1) * 0.03 : 0), 'YXZ');
      // дыхание
      this.torso.scale.y = 1 + Math.sin(t * 1.6) * 0.012;
    }
    for (const a of this.arms) {
      // плечо следует за поворотом корпуса
      a.S.copy(a.S0).sub(this.hip).applyAxisAngle(UP, this.twist).add(this.hip);
      a.cur.lerp(a.T, k);
      const pole = new THREE.Vector3(a.sx * 0.6, -0.8, 0.2);
      solveArm(a.S, a.cur, 0.29, 0.29, pole, a.elbow);
      bone(a.upper, a.S, a.elbow, 0.34);
      bone(a.fore, a.elbow, a.cur, 0.33);
      a.hand.position.copy(a.cur);
      a.hand.quaternion.copy(a.fore.quaternion);
      a.thumb.position.copy(a.cur).add(new THREE.Vector3(-a.sx * 0.035, 0.015, -0.01));
      a.thumb.quaternion.copy(a.fore.quaternion);
    }
  }
}
