// Фигуры экипажа: катапультное кресло, тело, шлем, маска, руки с инверсной
// кинематикой (кисти следуют за органами управления).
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

export class CrewMember {
  constructor(opts) {
    const { hip, mats, self = false, name = '' } = opts;
    this.self = self;
    this.g = new THREE.Group();
    this.hip = hip.clone();
    const suit = mats.suit, dark = mats.dark, helmet = mats.helmet;
    const add = (geo, mat, pos, rot) => { const m = new THREE.Mesh(geo, mat); if (pos) m.position.copy(pos); if (rot) m.rotation.set(...rot); this.g.add(m); return m; };
    const H = hip;
    // катапультное кресло
    const seat = mats.seat;
    add(new THREE.BoxGeometry(0.46, 0.08, 0.46), seat, new THREE.Vector3(H.x, H.y - 0.06, H.z - 0.02));
    this.seatBack = add(new THREE.BoxGeometry(0.44, 0.74, 0.12), seat, new THREE.Vector3(H.x, H.y + 0.34, H.z + 0.26));
    this.headrest = add(new THREE.BoxGeometry(0.26, 0.2, 0.12), seat, new THREE.Vector3(H.x, H.y + 0.74, H.z + 0.27));
    this.rails = [-1, 1].map((sx) => add(new THREE.BoxGeometry(0.04, 0.86, 0.07), mats.rail, new THREE.Vector3(H.x + sx * 0.24, H.y + 0.36, H.z + 0.28)));
    add(new THREE.BoxGeometry(0.1, 0.05, 0.04), mats.yellow, new THREE.Vector3(H.x, H.y + 0.02, H.z - 0.27));
    // ноги
    this.legs = [];
    for (const sx of [-1, 1]) {
      const thigh = add(new THREE.CapsuleGeometry(0.075, 0.32, 4, 8), suit);
      bone(thigh, new THREE.Vector3(H.x + sx * 0.11, H.y + 0.04, H.z - 0.02), new THREE.Vector3(H.x + sx * 0.13, H.y + 0.1, H.z - 0.44), 0.47);
      const shin = add(new THREE.CapsuleGeometry(0.06, 0.36, 4, 8), suit);
      bone(shin, new THREE.Vector3(H.x + sx * 0.13, H.y + 0.1, H.z - 0.44), new THREE.Vector3(H.x + sx * 0.14, H.y - 0.36, H.z - 0.6), 0.48);
      const boot = add(new THREE.BoxGeometry(0.1, 0.08, 0.24), dark, new THREE.Vector3(H.x + sx * 0.14, H.y - 0.4, H.z - 0.68));
      this.legs.push(thigh, shin, boot);
    }
    // тело
    this.torso = add(new THREE.CapsuleGeometry(0.155, 0.28, 6, 12), suit, new THREE.Vector3(H.x, H.y + 0.36, H.z + 0.06));
    this.torso.scale.set(1.05, 1, 0.68);
    this.vest = add(new THREE.BoxGeometry(0.3, 0.3, 0.07), dark, new THREE.Vector3(H.x, H.y + 0.36, H.z - 0.04));
    this.shoulders = add(new THREE.BoxGeometry(0.44, 0.1, 0.2), suit, new THREE.Vector3(H.x, H.y + 0.58, H.z + 0.08));
    for (const sx of [-1, 1]) add(new THREE.BoxGeometry(0.05, 0.36, 0.02), mats.strap, new THREE.Vector3(H.x + sx * 0.1, H.y + 0.42, H.z - 0.08));
    // голова
    this.head = new THREE.Group();
    this.head.position.set(H.x, H.y + 0.76, H.z + 0.04);
    const helm = new THREE.Mesh(new THREE.SphereGeometry(0.128, 22, 16), helmet);
    helm.scale.set(0.95, 1.0, 1.06);
    this.head.add(helm);
    const visor = new THREE.Mesh(new THREE.SphereGeometry(0.132, 22, 12, Math.PI * 1.12, Math.PI * 0.76, Math.PI * 0.3, Math.PI * 0.3), mats.visor);
    visor.scale.set(0.98, 1.04, 1.1);
    this.head.add(visor);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.02, 0.22), mats.stripe);
    stripe.position.set(0, 0.125, 0.0);
    this.head.add(stripe);
    const mask = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.055, 0.09, 12), dark);
    mask.rotation.x = Math.PI / 2; mask.position.set(0, -0.065, -0.11);
    this.head.add(mask);
    const hose = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.34, 8), dark);
    hose.position.set(0.05, -0.2, -0.06); hose.rotation.set(0.45, 0, 0.35);
    this.head.add(hose);
    this.g.add(this.head);
    // руки
    this.arms = [-1, 1].map((sx) => {
      const S = new THREE.Vector3(H.x + sx * 0.2, H.y + 0.58, H.z + 0.06);
      const upper = add(new THREE.CapsuleGeometry(0.052, 0.24, 4, 8), suit);
      const fore = add(new THREE.CapsuleGeometry(0.046, 0.24, 4, 8), suit);
      const hand = add(new THREE.SphereGeometry(0.05, 12, 10), mats.glove);
      hand.scale.set(0.85, 0.65, 1.15);
      const T = new THREE.Vector3(H.x + sx * 0.2, H.y + 0.2, H.z - 0.3);
      return { sx, S, upper, fore, hand, T, cur: T.clone(), elbow: new THREE.Vector3() };
    });
    if (self) { this.head.visible = false; this.torso.visible = false; this.shoulders.visible = false; this.vest.visible = false; this.headrest.visible = false; this.seatBack.visible = false; for (const r of this.rails) r.visible = false; }
    this.yaw = 0; this.pitch = 0;
  }

  // цели для кистей в координатах кабины
  setHands(left, right) {
    if (left) this.arms[0].T.copy(left);
    if (right) this.arms[1].T.copy(right);
  }

  update(dt, look = { yaw: 0, pitch: 0.2 }) {
    const k = 1 - Math.pow(0.002, dt);
    for (const a of this.arms) {
      a.cur.lerp(a.T, k);
      const pole = new THREE.Vector3(a.sx * 0.6, -0.8, 0.2);
      solveArm(a.S, a.cur, 0.29, 0.29, pole, a.elbow);
      bone(a.upper, a.S, a.elbow, 0.34);
      bone(a.fore, a.elbow, a.cur, 0.33);
      a.hand.position.copy(a.cur);
      a.hand.quaternion.copy(a.fore.quaternion);
    }
    if (!this.self) {
      this.yaw = lerp(this.yaw, look.yaw, 1 - Math.pow(0.08, dt));
      this.pitch = lerp(this.pitch, look.pitch, 1 - Math.pow(0.08, dt));
      this.head.rotation.set(this.pitch, this.yaw, Math.sin(performance.now() / 2300) * 0.02, 'YXZ');
    }
  }
}
