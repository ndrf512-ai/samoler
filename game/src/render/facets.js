// Сборка интерьера из плоских граней (стелс-корпус — гранёный и внутри):
// грань — многоугольник в 3D, в нём можно вырезать окна; вокруг выреза —
// рама, в вырезе — стекло. Вся статика копится по материалам и сливается
// в одну сетку на материал: мало вызовов отрисовки на мобильном GPU.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export class Builder {
  constructor() { this.lists = new Map(); }
  add(geo, mat, m) {
    let g = geo.index ? geo.toNonIndexed() : geo;
    if (m) g.applyMatrix4(m);
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!this.lists.has(mat)) this.lists.set(mat, []);
    this.lists.get(mat).push(g);
    return g;
  }
  box(w, h, d, mat, x, y, z, rx = 0, ry = 0, rz = 0) {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
    return this.add(new THREE.BoxGeometry(w, h, d), mat, m);
  }
  cyl(r0, r1, h, mat, x, y, z, rx = 0, ry = 0, rz = 0, seg = 12) {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
    return this.add(new THREE.CylinderGeometry(r0, r1, h, seg), mat, m);
  }
  tube(points, r, mat, seg = 24) {
    const curve = new THREE.CatmullRomCurve3(points);
    return this.add(new THREE.TubeGeometry(curve, seg, r, 6, false), mat);
  }
  // shadow: { cast:Set|bool, receive:bool }
  flush(parent, { cast = true, receive = true, noCast = [] } = {}) {
    const out = [];
    for (const [mat, gs] of this.lists) {
      const mesh = new THREE.Mesh(mergeGeometries(gs, false), mat);
      mesh.castShadow = cast && !noCast.includes(mat) && !mat.transparent;
      mesh.receiveShadow = receive && !mat.transparent;
      mesh.matrixAutoUpdate = false;
      parent.add(mesh);
      out.push(mesh);
    }
    this.lists.clear();
    return out;
  }
}

// прямоугольник со скруглёнными углами в параметрах (s, t) четырёхугольника
function paramRect(P, h, steps = 5) {
  const L1 = P[1].distanceTo(P[0]), L2 = P[3].distanceTo(P[0]);
  const at = (s, t) => {
    const a = new THREE.Vector2().lerpVectors(P[0], P[1], s), b = new THREE.Vector2().lerpVectors(P[3], P[2], s);
    return a.lerp(b, t);
  };
  const r = h.r ?? 0.04;
  const rs = Math.min(r / L1, (h.s1 - h.s0) / 2), rt = Math.min(r / L2, (h.t1 - h.t0) / 2);
  const pts = [];
  const corner = (cs, ct, a0) => { for (let i = 0; i <= steps; i++) { const a = a0 + (i / steps) * (Math.PI / 2); pts.push(at(cs + Math.cos(a) * rs, ct + Math.sin(a) * rt)); } };
  corner(h.s1 - rs, h.t0 + rt, -Math.PI / 2);
  corner(h.s1 - rs, h.t1 - rt, 0);
  corner(h.s0 + rs, h.t1 - rt, Math.PI / 2);
  corner(h.s0 + rs, h.t0 + rt, Math.PI);
  return pts;
}

function map2to3(geo, c0, u, v, n, off = 0, uvs = 1) {
  const p = geo.attributes.position;
  const nor = new Float32Array(p.count * 3), uv = new Float32Array(p.count * 2);
  const out = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    out.copy(c0).addScaledVector(u, x).addScaledVector(v, y).addScaledVector(n, z + off);
    p.setXYZ(i, out.x, out.y, out.z);
    nor[i * 3] = n.x; nor[i * 3 + 1] = n.y; nor[i * 3 + 2] = n.z;
    uv[i * 2] = x * uvs; uv[i * 2 + 1] = y * uvs;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return nor;
}

// Грань: corners — вершины плоского многоугольника; inside — точка внутри кабины
// (лицевая сторона смотрит на неё). holes: [{s0,s1,t0,t1,r}] — окна в
// параметрах первых четырёх вершин, или [{poly: Vector3[]}] — произвольный вырез.
export function facet(B, mat, corners, { inside, holes = [], frame = null, glass = null, frameW = 0.045, frameD = 0.05, uvScale = 1, seat = null } = {}) {
  const c0 = corners[0];
  const e1 = corners[1].clone().sub(c0), e2 = corners[corners.length - 1].clone().sub(c0);
  const n = new THREE.Vector3().crossVectors(e1, e2).normalize();
  if (inside && n.dot(inside.clone().sub(c0)) < 0) n.negate();
  const u = e1.clone().normalize();
  const v = new THREE.Vector3().crossVectors(n, u).normalize();
  const to2 = (p) => { const d = p.clone().sub(c0); return new THREE.Vector2(d.dot(u), d.dot(v)); };
  const P2 = corners.map(to2);
  const shape = new THREE.Shape(P2);
  const holePts = [];
  for (const h of holes) {
    const pts = h.poly ? h.poly.map(to2) : paramRect(P2, h);
    shape.holes.push(new THREE.Path(pts));
    holePts.push(pts);
  }
  const geo = new THREE.ShapeGeometry(shape, 4);
  const nor = map2to3(geo, c0, u, v, n, 0, uvScale);
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  B.add(geo, mat);
  const info = [];
  for (const pts of holePts) {
    const cen = pts.reduce((a, p) => a.add(p), new THREE.Vector2()).multiplyScalar(1 / pts.length);
    if (frame) {
      const outer = pts.map((p) => { const d = p.clone().sub(cen); return p.clone().add(d.normalize().multiplyScalar(frameW)); });
      const ring = new THREE.Shape(outer);
      ring.holes.push(new THREE.Path(pts));
      const fg = new THREE.ExtrudeGeometry(ring, { depth: frameD, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 1, curveSegments: 4 });
      map2to3(fg, c0, u, v, n, 0);
      fg.computeVertexNormals();
      B.add(fg, frame);
    }
    if (glass) {
      const gs = new THREE.ShapeGeometry(new THREE.Shape(pts));
      const gn = map2to3(gs, c0, u, v, n, -0.01);
      gs.setAttribute('normal', new THREE.BufferAttribute(gn, 3));
      B.add(gs, glass);
    }
    const c3 = c0.clone().addScaledVector(u, cen.x).addScaledVector(v, cen.y);
    info.push({ center: c3, n: n.clone() });
  }
  return { n, u, v, c0, holes: info };
}

export const V = (x, y, z) => new THREE.Vector3(x, y, z);
