// สร้างฉาก 3 มิติของ SKYDROP (พื้น ทะเล บ้าน ต้นไม้ ตัวละคร เครื่องบิน วงปลอดภัย)
import * as THREE from "three-sky";
import { WORLD } from "../lib/world.js";

const lam = (color, extra = {}) => new THREE.MeshLambertMaterial({ color, ...extra });

/** พื้นเกาะ low-poly ลงสีตามความสูง */
function terrainMesh(world, seg) {
  const g = new THREE.PlaneGeometry(WORLD, WORLD, seg, seg).toNonIndexed();
  g.rotateX(-Math.PI / 2);
  const pos = g.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) pos.setY(i, world.heightAt(pos.getX(i), pos.getZ(i)));
  const c = new THREE.Color();
  const th = world.theme ?? { sand: 0xe8d49a, grass: 0x7cbf5a, grass2: 0x5e9e48 };
  const sand = new THREE.Color(th.sand), grass = new THREE.Color(th.grass), grass2 = new THREE.Color(th.grass2),
    rock = new THREE.Color(0x9a9488), sea = new THREE.Color(0xc9b77f);
  for (let i = 0; i < pos.count; i += 3) {
    // สีต่อสามเหลี่ยม (ดู low-poly)
    const y = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
    const ax = pos.getX(i + 1) - pos.getX(i), ay = pos.getY(i + 1) - pos.getY(i), az = pos.getZ(i + 1) - pos.getZ(i);
    const bx = pos.getX(i + 2) - pos.getX(i), by = pos.getY(i + 2) - pos.getY(i), bz = pos.getZ(i + 2) - pos.getZ(i);
    const ny = Math.abs(az * bx - ax * bz) / Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx);
    if (y < 0) c.copy(sea);
    else if (y < 1.6) c.copy(sand);
    else if (ny < 0.8 || y > 15) c.copy(rock);
    else c.copy(grass).lerp(grass2, Math.min(1, Math.max(0, (y - 3) / 10)));
    const j = ((i * 7919) % 13) / 13 * 0.06 - 0.03; // สีต่างกันเล็กน้อยต่อแผ่น
    c.offsetHSL(0, 0, j);
    for (let k = 0; k < 3; k++) colors.set([c.r, c.g, c.b], (i + k) * 3);
  }
  g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
}

const HOUSE_COLORS = [0xf2e3c6, 0xd7e6f0, 0xf0d0c0, 0xe2eccc];
const ROOF_COLORS = [0xb5523b, 0x4f6d8f, 0x8a5a3c, 0x6b8f4f];

const nightGlass = new THREE.MeshBasicMaterial({ color: 0xffd27a }); // หน้าต่างเปิดไฟตอนกลางคืน
function houseMesh(h, night) {
  const grp = new THREE.Group();
  const height = h.top - h.base;
  const body = new THREE.Mesh(new THREE.BoxGeometry(h.w, height, h.d), lam(HOUSE_COLORS[h.color]));
  body.position.set(h.x, h.base + height / 2, h.z);
  grp.add(body);
  // หลังคาจั่ว (ปริซึมสามเหลี่ยม)
  const rh = h.big ? 2.2 : 1.6;
  const shape = new THREE.BufferGeometry();
  const w = h.w / 2 + 0.3, d = h.d / 2 + 0.3;
  const v = [
    -w, 0, -d, w, 0, -d, 0, rh, -d, // หน้าจั่ว
    w, 0, d, -w, 0, d, 0, rh, d,
    -w, 0, -d, 0, rh, -d, 0, rh, d, -w, 0, -d, 0, rh, d, -w, 0, d, // ลาดซ้าย
    w, 0, -d, w, 0, d, 0, rh, d, w, 0, -d, 0, rh, d, 0, rh, -d, // ลาดขวา
  ];
  shape.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
  shape.computeVertexNormals();
  const roof = new THREE.Mesh(shape, lam(ROOF_COLORS[h.color], { side: THREE.DoubleSide }));
  roof.position.set(h.x, h.top, h.z);
  grp.add(roof);
  // ประตูและหน้าต่าง (แผ่นสีเข้มแปะผนัง)
  const dark = lam(0x4a3a30), glass = night ? nightGlass : lam(0x8fc3dc);
  const door = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2, 0.08), dark);
  door.position.set(h.x, h.base + 1.4, h.z + h.d / 2 + 0.03);
  grp.add(door);
  for (const sx of [-1, 1]) {
    const win = new THREE.Mesh(new THREE.BoxGeometry(1, 0.9, 0.08), glass);
    win.position.set(h.x + sx * h.w * 0.3, h.base + 2.3, h.z + h.d / 2 + 0.03);
    grp.add(win);
    const win2 = win.clone();
    win2.position.z = h.z - h.d / 2 - 0.03;
    grp.add(win2);
  }
  return grp;
}

function instanced(geo, mat, items, place) {
  const mesh = new THREE.InstancedMesh(geo, mat, items.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), e = new THREE.Euler();
  items.forEach((it, i) => {
    place(it, p, e, s, i);
    q.setFromEuler(e);
    m.compose(p, q, s);
    mesh.setMatrixAt(i, m);
  });
  mesh.instanceMatrix.needsUpdate = true;
  return mesh;
}

/** สร้างฉากทั้งหมด คืนวัตถุที่เกมต้องขยับ */
export function buildScene(world, { mobile }) {
  const scene = new THREE.Scene();
  const tm = world.time ?? { sky: 0x9fd4f0, fogNear: 90, hemi: [0xdff2ff, 0x6a8a4a, 1.6], sun: [0xfff2d8, 1.6], sunPos: [80, 140, 40], water: 0x3fa7d6 };
  scene.background = new THREE.Color(tm.sky);
  scene.fog = new THREE.Fog(tm.sky, tm.fogNear, mobile ? 260 : 340);
  scene.add(new THREE.HemisphereLight(...tm.hemi));
  const sun = new THREE.DirectionalLight(...tm.sun);
  sun.position.set(...tm.sunPos);
  scene.add(sun);
  // ดวงอาทิตย์/ดวงจันทร์บนฟ้า (ไม่โดนหมอก) และดาวตอนกลางคืน — ขยับตามกล้องทุกเฟรม
  const sky = new THREE.Group();
  if (tm.disc) {
    const [col, size] = tm.disc, len = Math.hypot(...tm.sunPos);
    const disc = new THREE.Mesh(new THREE.SphereGeometry(size * 0.75, 16, 12), new THREE.MeshBasicMaterial({ color: col, fog: false }));
    disc.position.set(...tm.sunPos.map((v) => (v / len) * 280)); // ใกล้กว่าระยะมองเห็นต่ำสุดของกล้อง (320)
    sky.add(disc);
  }
  if (tm.night) {
    const r = (i) => ((Math.sin(i * 127.1 + world.seed) * 43758.5453) % 1 + 1) % 1, stars = [];
    for (let i = 0; i < 360; i++) {
      const a = r(i) * Math.PI * 2, e = 0.12 + r(i + 999) * 1.35;
      stars.push({ x: Math.cos(a) * Math.cos(e) * 290, y: Math.sin(e) * 290, z: Math.sin(a) * Math.cos(e) * 290, k: 0.7 + r(i + 77) * 0.8 });
    }
    sky.add(instanced(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }), stars,
      (t, p, e, sc, i) => { p.set(t.x, t.y, t.z); e.set(i, i * 1.3, 0); sc.setScalar(t.k); }));
  }
  scene.add(sky);

  scene.add(terrainMesh(world, mobile ? 96 : 128));
  const water = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400), lam(tm.water, { transparent: true, opacity: 0.88 }));
  water.rotation.x = -Math.PI / 2;
  water.position.y = 0.05;
  scene.add(water);

  for (const h of world.houses) scene.add(houseMesh(h, tm.night));

  const trunkGeo = new THREE.CylinderGeometry(0.22, 0.32, 1.6, 6);
  const crownGeo = new THREE.ConeGeometry(1.5, 3.4, 7);
  scene.add(instanced(trunkGeo, lam(0x7a5236), world.trees, (t, p, e, s) => { p.set(t.x, t.y + 0.7 * t.s, t.z); s.setScalar(t.s); }));
  const crowns = instanced(crownGeo, lam(0xffffff), world.trees, (t, p, e, s, i) => { p.set(t.x, t.y + 3 * t.s, t.z); e.set(0, i, 0); s.setScalar(t.s); });
  const tc = new THREE.Color();
  const hue = world.theme?.treeHue ?? 0.27, sat = hue < 0.15 ? 0.6 : 0.45; // ใบไม้เปลี่ยนสี = ส้ม-แดง-เหลือง
  world.trees.forEach((t, i) => crowns.setColorAt(i, tc.setHSL(hue + (i % 5) * (hue < 0.15 ? 0.02 : 0.015), sat, 0.3 + (i % 3) * 0.04)));
  scene.add(crowns);
  scene.add(instanced(new THREE.IcosahedronGeometry(1, 0), lam(0x9b968c, { flatShading: true }), world.rocks,
    (k, p, e, s, i) => { p.set(k.x, k.y - k.r * 0.25, k.z); e.set(i, i * 2, 0); s.set(k.r, k.r * 0.75, k.r); }));

  // ที่กำบัง: ลังไม้และกำแพงหิน
  const crates = world.covers.filter((c) => c.kind === "crate"), walls = world.covers.filter((c) => c.kind === "wall");
  const box1 = new THREE.BoxGeometry(1, 1, 1);
  if (crates.length) scene.add(instanced(box1, lam(0xa8743f), crates, (c, p, e, s) => { p.set(c.x, (c.base + c.top) / 2, c.z); s.set(c.w, c.top - c.base, c.d); }));
  if (crates.length) scene.add(instanced(new THREE.BoxGeometry(1.04, 0.12, 1.04), lam(0x6e4a26), crates, (c, p, e, s) => { p.set(c.x, c.top - 0.06, c.z); s.set(c.w, 1, c.d); }));
  if (walls.length) scene.add(instanced(box1, lam(0x9d9a92, { flatShading: true }), walls, (c, p, e, s) => { p.set(c.x, (c.base + c.top) / 2, c.z); s.set(c.w, c.top - c.base, c.d); }));

  // วงปลอดภัย: ผนังโปร่งสีฟ้า (ปรับขนาดทุกเฟรม)
  const zoneWall = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 120, 64, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x3d7dff, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false, fog: false }));
  zoneWall.position.y = 40;
  scene.add(zoneWall);

  // เส้นกระสุน (pool)
  const MAX_TR = 64;
  const trGeo = new THREE.BufferGeometry();
  trGeo.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(MAX_TR * 6), 3).setUsage(THREE.DynamicDrawUsage));
  const tracers = new THREE.LineSegments(trGeo, new THREE.LineBasicMaterial({ color: 0xfff1a0, transparent: true, opacity: 0.9 }));
  tracers.frustumCulled = false;
  scene.add(tracers);

  return { scene, sun, sky, zoneWall, tracers, MAX_TR };
}

// ---------- ตัวละคร (ประกอบจากกล่อง) ----------
const geo = {
  body: new THREE.BoxGeometry(0.62, 0.72, 0.36),
  head: new THREE.BoxGeometry(0.38, 0.38, 0.38),
  leg: new THREE.BoxGeometry(0.22, 0.72, 0.24),
  arm: new THREE.BoxGeometry(0.18, 0.62, 0.2),
  gun: new THREE.BoxGeometry(0.1, 0.14, 0.7),
  pack: new THREE.BoxGeometry(0.46, 0.5, 0.2),
  shadow: new THREE.CircleGeometry(0.5, 12),
  chute: new THREE.SphereGeometry(2.6, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2.4),
};
const skin = lam(0xf1c7a1), pants = lam(0x3c4a5c), gunMat = lam(0x2b2b2b), packMat = lam(0x6b5a3a);
const shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25, depthWrite: false });
export const SHIRTS = [0xe4572e, 0x2e86ab, 0xf3a712, 0x29bf12, 0x9b5de5, 0xf15bb5, 0x00bbf9, 0xff6f59, 0x5c80bc, 0xa1c181];

// ---------- ของตกแต่ง: หมวก และลายร่ม ----------
const hatGeo = {
  dome: new THREE.SphereGeometry(0.215, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2),
  capBrim: new THREE.BoxGeometry(0.34, 0.03, 0.22),
  beanie: new THREE.CylinderGeometry(0.19, 0.205, 0.17, 12),
  pom: new THREE.SphereGeometry(0.065, 8, 6),
  strawBrim: new THREE.CylinderGeometry(0.4, 0.4, 0.03, 16),
  strawTop: new THREE.CylinderGeometry(0.17, 0.2, 0.15, 12),
  band: new THREE.CylinderGeometry(0.205, 0.205, 0.04, 12),
  bandana: new THREE.BoxGeometry(0.41, 0.12, 0.41),
  knot: new THREE.BoxGeometry(0.1, 0.08, 0.12),
  goggles: new THREE.BoxGeometry(0.32, 0.08, 0.06),
  party: new THREE.ConeGeometry(0.13, 0.36, 12),
  crownRing: new THREE.CylinderGeometry(0.2, 0.2, 0.12, 12, 1, true),
  spike: new THREE.ConeGeometry(0.05, 0.12, 4),
};
const hatMat = {
  red: lam(0xd8343b), white: lam(0xf4f4f4), teal: lam(0x2fa7a0), straw: lam(0xe3c27d), brown: lam(0x8a5a33),
  dark: lam(0x3a2a20), glass: lam(0x7fd3ea), pink: lam(0xf15bb5), yellow: lam(0xffe066),
  gold: lam(0xffc93c, { side: THREE.DoubleSide }),
};
/** หมวกวางบนหัว (หัวกว้าง 0.38 ยอดหัวอยู่ที่ y = 0.19 ของหัว) */
export function makeHat(id) {
  if (!id || id === "none") return null;
  const g = new THREE.Group();
  const add = (geom, mat, x, y, z) => { const m = new THREE.Mesh(geom, mat); m.position.set(x, y, z); g.add(m); return m; };
  switch (id) {
    case "cap": add(hatGeo.dome, hatMat.red, 0, 0.17, 0); add(hatGeo.capBrim, hatMat.red, 0, 0.19, 0.24); break;
    case "beanie": add(hatGeo.beanie, hatMat.teal, 0, 0.24, 0); add(hatGeo.pom, hatMat.white, 0, 0.36, 0); break;
    case "straw": add(hatGeo.strawBrim, hatMat.straw, 0, 0.2, 0); add(hatGeo.strawTop, hatMat.straw, 0, 0.29, 0); add(hatGeo.band, hatMat.red, 0, 0.24, 0); break;
    case "bandana": add(hatGeo.bandana, hatMat.red, 0, 0.14, 0); add(hatGeo.knot, hatMat.red, 0, 0.12, -0.24); break;
    case "pilot": add(hatGeo.dome, hatMat.brown, 0, 0.15, 0).scale.set(1.08, 1, 1.08); add(hatGeo.goggles, hatMat.glass, 0, 0.21, 0.19); break;
    case "party": add(hatGeo.party, hatMat.pink, 0, 0.37, 0).rotation.z = 0.15; add(hatGeo.pom, hatMat.yellow, -0.03, 0.56, 0); break;
    case "crown":
      add(hatGeo.crownRing, hatMat.gold, 0, 0.25, 0);
      for (let i = 0; i < 6; i++) add(hatGeo.spike, hatMat.gold, Math.sin(i * 1.047) * 0.19, 0.36, Math.cos(i * 1.047) * 0.19);
      break;
    default: return null;
  }
  return g;
}

/** ลายร่ม: สร้างภาพจาก canvas ครั้งเดียวแล้วใช้ร่วมกัน (u = รอบร่ม → ลายเป็นกลีบ) */
const chuteMats = {};
function chuteMat(id) {
  if (chuteMats[id]) return chuteMats[id];
  const c = document.createElement("canvas"); c.width = 256; c.height = 64;
  const x = c.getContext("2d");
  const cols = (list) => list.forEach((col, i) => { x.fillStyle = col; x.fillRect((i * 256) / list.length, 0, 256 / list.length + 1, 64); });
  if (id === "stripe") cols(Array.from({ length: 12 }, (_, i) => (i % 2 ? "#f4f4f4" : "#e0393e")));
  else if (id === "rainbow") cols(["#e84a4a", "#f39a2f", "#f5d83a", "#5cc45a", "#3d8fe0", "#8f5ad8", "#e84a4a", "#f39a2f", "#f5d83a", "#5cc45a", "#3d8fe0", "#8f5ad8"]);
  else if (id === "check") { for (let i = 0; i < 16; i++) for (let j = 0; j < 4; j++) { x.fillStyle = (i + j) % 2 ? "#2f6fdb" : "#f4f4f4"; x.fillRect(i * 16, j * 16, 16, 16); } }
  else if (id === "stars") {
    x.fillStyle = "#243b7a"; x.fillRect(0, 0, 256, 64);
    x.fillStyle = "#ffd23f"; x.font = "20px sans-serif"; x.textAlign = "center"; x.textBaseline = "middle";
    for (let i = 0; i < 8; i++) { x.fillText("★", i * 32 + 16, 18 + (i % 2) * 24); }
  } else if (id === "gold") { cols(Array.from({ length: 12 }, (_, i) => (i % 2 ? "#ffd75e" : "#e8a923"))); }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  chuteMats[id] = lam(0xffffff, { side: THREE.DoubleSide, map: tex });
  SHARED.add(chuteMats[id]);
  return chuteMats[id];
}

export function makeActorMesh(color, isPlayer, look = {}) {
  const root = new THREE.Group();
  const body = new THREE.Group(); // หมุนตาม yaw
  root.add(body);
  const shirt = lam(color);
  const torso = new THREE.Mesh(geo.body, shirt); torso.position.y = 1.08; body.add(torso);
  const head = new THREE.Mesh(geo.head, skin); head.position.y = 1.65; body.add(head);
  const pack = new THREE.Mesh(geo.pack, packMat); pack.position.set(0, 1.1, -0.27); body.add(pack);
  const legL = new THREE.Mesh(geo.leg, pants), legR = new THREE.Mesh(geo.leg, pants);
  for (const [l, x] of [[legL, -0.15], [legR, 0.15]]) { l.geometry = geo.leg; l.position.set(x, 0.36, 0); body.add(l); }
  // แขนหมุนรอบหัวไหล่: ใช้ group ที่ไหล่
  const armL = new THREE.Group(), armR = new THREE.Group();
  for (const [g, x] of [[armL, -0.42], [armR, 0.42]]) {
    g.position.set(x, 1.4, 0);
    const m = new THREE.Mesh(geo.arm, shirt); m.position.y = -0.28; g.add(m);
    body.add(g);
  }
  const gun = new THREE.Mesh(geo.gun, gunMat); gun.position.set(0, -0.6, 0.3); armR.add(gun);
  const shadow = new THREE.Mesh(geo.shadow, shadowMat); shadow.rotation.x = -Math.PI / 2; root.add(shadow);
  const chute = new THREE.Mesh(geo.chute, look.chute && look.chute !== "match" ? chuteMat(look.chute) : lam(color, { side: THREE.DoubleSide }));
  chute.position.y = 5; chute.visible = false; root.add(chute);
  if (isPlayer) head.material = lam(0xf5cfa8);
  const hat = makeHat(look.hat);
  if (hat) head.add(hat);
  return { root, body, legL, legR, armL, armR, gun, shadow, chute, head };
}

/** ท่าทาง: เดิน (แกว่งขา) ถือปืน ร่วง/กางร่ม */
export function poseActor(m, a, t) {
  m.root.position.set(a.x, a.y, a.z);
  m.body.rotation.y = a.yaw;
  if (!a.alive) return; // ท่าล้มตั้งไว้ตอนแพ้แล้ว
  const crouch = a.crouch && a.phase === "ground";
  m.body.position.y = crouch ? -0.5 : 0;
  const swing = a.moving && a.phase === "ground" ? Math.sin(t * (a.sprint ? 15 : crouch ? 7 : 11) + a.id) * (crouch ? 0.25 : 0.6) : 0;
  m.legL.rotation.x = swing + (crouch ? -1.25 : 0); m.legR.rotation.x = -swing + (crouch ? -1.25 : 0);
  m.legL.position.z = m.legR.position.z = crouch ? 0.22 : 0;
  const armed = a.kit.weapon !== "fist";
  m.gun.visible = armed;
  if (a.car) { // นั่งในรถ: งอขา มือจับพวงมาลัย
    m.body.rotation.x = 0; m.body.position.y = 0;
    m.legL.rotation.x = m.legR.rotation.x = -1.4; m.legL.position.z = m.legR.position.z = 0.25;
    m.armL.rotation.set(-1.1, 0, 0.2); m.armR.rotation.set(-1.1, 0, -0.2);
    m.gun.visible = false; m.chute.visible = false; m.shadow.visible = false;
    return;
  }
  if (a.phase === "fall") {
    m.body.rotation.x = 1.2; m.armL.rotation.set(0, 0, -2.2); m.armR.rotation.set(0, 0, 2.2);
  } else {
    m.body.rotation.x = 0;
    if (armed) { m.armR.rotation.set(-1.45 - (a.pitch ?? 0) * 0.8, 0, 0); m.armL.rotation.set(-1.3 - (a.pitch ?? 0) * 0.8, 0, 0.55); }
    else if (a.punchT > 0) { m.armR.rotation.set(-1.6, 0, 0); m.armL.rotation.set(-swing * 0.6, 0, 0); }
    else { m.armR.rotation.set(-swing * 0.6, 0, 0); m.armL.rotation.set(swing * 0.6, 0, 0); }
  }
  m.chute.visible = a.phase === "chute";
  m.shadow.visible = a.phase === "ground";
  m.shadow.position.y = 0.04;
}

// ---------- รถบักกี้ ----------
export const CAR_COLORS = [0xe8553d, 0x2fb3a6, 0xf2c230, 0x8a5cd6];
const carGeo = {
  chassis: new THREE.BoxGeometry(1.9, 0.45, 3.3), nose: new THREE.BoxGeometry(1.7, 0.35, 0.9),
  seat: new THREE.BoxGeometry(1.5, 0.5, 0.45), bar: new THREE.BoxGeometry(0.12, 1.45, 0.12), top: new THREE.BoxGeometry(1.7, 0.12, 0.12),
  wheel: new THREE.CylinderGeometry(0.48, 0.48, 0.38, 10), hub: new THREE.CylinderGeometry(0.2, 0.2, 0.4, 6),
  light: new THREE.BoxGeometry(0.32, 0.18, 0.06),
};
const carDark = lam(0x2b2b30), carHub = lam(0xbfbfbf), carLight = new THREE.MeshBasicMaterial({ color: 0xfff3b0 });

/** รถบักกี้แนวการ์ตูน: root (ตำแหน่ง/ทิศ) > body (เอียงตามพื้น) > ล้อ */
export function makeCarMesh(colorIdx) {
  const root = new THREE.Group(), body = new THREE.Group();
  root.add(body);
  const paint = lam(CAR_COLORS[colorIdx % CAR_COLORS.length]);
  const ch = new THREE.Mesh(carGeo.chassis, paint); ch.position.y = 0.72; body.add(ch);
  const nose = new THREE.Mesh(carGeo.nose, paint); nose.position.set(0, 1.0, 1.15); nose.rotation.x = -0.25; body.add(nose);
  const seat = new THREE.Mesh(carGeo.seat, carDark); seat.position.set(0, 1.0, -0.75); body.add(seat);
  for (const x of [-0.8, 0.8]) for (const z of [-0.85, 0.25]) {
    const b = new THREE.Mesh(carGeo.bar, carDark); b.position.set(x, 1.65, z); b.rotation.x = z > 0 ? -0.3 : 0; body.add(b);
  }
  for (const z of [-0.85, 0.1]) { const t = new THREE.Mesh(carGeo.top, carDark); t.position.set(0, 2.37, z); body.add(t); }
  for (const x of [-0.55, 0.55]) { const l = new THREE.Mesh(carGeo.light, carLight); l.position.set(x, 0.8, 1.66); body.add(l); }
  const wheels = [];
  for (const x of [-1.02, 1.02]) for (const z of [-1.1, 1.1]) {
    const w = new THREE.Group(); w.position.set(x, 0.48, z); w.rotation.order = "YXZ";
    const tire = new THREE.Mesh(carGeo.wheel, carDark); tire.rotation.z = Math.PI / 2; w.add(tire);
    const hub = new THREE.Mesh(carGeo.hub, carHub); hub.rotation.z = Math.PI / 2; w.add(hub);
    body.add(w); wheels.push(w);
  }
  ch.castShadow = true;
  return { root, body, wheels };
}

export function poseCar(m, v, dt) {
  m.root.position.set(v.x, v.y, v.z);
  m.root.rotation.y = v.yaw;
  m.body.rotation.x += ((-(v.pitch || 0)) - m.body.rotation.x) * Math.min(1, dt * 8);
  m.body.rotation.z += ((v.roll || 0) - m.body.rotation.z) * Math.min(1, dt * 8);
  const spin = (v.speed || 0) * dt / 0.48;
  m.wheels.forEach((w, i) => {
    w.rotation.x += spin;
    if (i % 2 === 1) w.rotation.y = -(v.steerVis || 0) * 0.45; // ล้อหน้า
  });
}

// ---------- เรือ ----------
const boatGeo = {
  hull: new THREE.BoxGeometry(1.7, 0.6, 3.4), bow: new THREE.ConeGeometry(1.2, 1.5, 4, 1),
  deck: new THREE.BoxGeometry(1.35, 0.08, 3.0), seat: new THREE.BoxGeometry(1.3, 0.22, 0.5),
  stripe: new THREE.BoxGeometry(1.74, 0.1, 3.42), motor: new THREE.BoxGeometry(0.42, 0.7, 0.45),
};
const boatWhite = lam(0xf4f4f4), boatDeck = lam(0xb98b5a);

export function makeBoatMesh(colorIdx) {
  const root = new THREE.Group(), body = new THREE.Group();
  root.add(body);
  const paint = lam(CAR_COLORS[colorIdx % CAR_COLORS.length]);
  const hull = new THREE.Mesh(boatGeo.hull, paint); hull.position.y = 0.13; body.add(hull);
  const bow = new THREE.Mesh(boatGeo.bow, paint);
  bow.rotation.set(Math.PI / 2, Math.PI / 4, 0); bow.scale.set(1, 1, 0.42); bow.position.set(0, 0.13, 2.45); body.add(bow);
  const stripe = new THREE.Mesh(boatGeo.stripe, boatWhite); stripe.position.y = 0.3; body.add(stripe);
  const deck = new THREE.Mesh(boatGeo.deck, boatDeck); deck.position.y = 0.44; body.add(deck);
  const seat = new THREE.Mesh(boatGeo.seat, boatWhite); seat.position.set(0, 0.58, -0.55); body.add(seat);
  const motor = new THREE.Mesh(boatGeo.motor, carDark); motor.position.set(0, 0.55, -1.85); body.add(motor);
  return { root, body, wheels: [], boat: true };
}

/** เรือลอยขึ้นลงตามคลื่น และเชิดหัวเมื่อวิ่งเร็ว */
export function poseBoat(m, v, t) {
  const sp = Math.min(1, Math.abs(v.speed || 0) / 15);
  m.root.position.set(v.x, v.y + Math.sin(t * 1.7 + v.id) * 0.06, v.z);
  m.root.rotation.y = v.yaw;
  m.body.rotation.x = -sp * 0.13 + Math.sin(t * 1.3 + v.id) * 0.03;
  m.body.rotation.z = Math.sin(t * 1.1 + v.id * 2) * 0.04 - (v.steerVis || 0) * sp * 0.12;
}

// ---------- เครื่องบินและของที่เก็บได้ ----------
export function makePlane() {
  const g = new THREE.Group();
  const white = lam(0xf4f4f4), blue = lam(0x2f6fdb);
  const fus = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.3, 16, 10), white); fus.rotation.x = Math.PI / 2; g.add(fus);
  const wing = new THREE.Mesh(new THREE.BoxGeometry(22, 0.3, 3), blue); g.add(wing);
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.3, 3, 2.4), blue); tail.position.set(0, 1.8, -7); g.add(tail);
  const tw = new THREE.Mesh(new THREE.BoxGeometry(7, 0.25, 1.8), blue); tw.position.set(0, 0.6, -7); g.add(tw);
  for (const x of [-5, 5]) {
    const eng = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 2.4, 8), white);
    eng.rotation.x = Math.PI / 2; eng.position.set(x, -0.6, 0.8); g.add(eng);
  }
  return g;
}

const LOOT_COLORS = { weapon: 0x3b3b46, ammo: 0xc9a227, bandage: 0xf4f4f4, vest: 0x4a7a3a };
const lootGeo = { weapon: new THREE.BoxGeometry(0.9, 0.22, 0.32), ammo: new THREE.BoxGeometry(0.4, 0.3, 0.3), bandage: new THREE.BoxGeometry(0.4, 0.22, 0.4), vest: new THREE.BoxGeometry(0.6, 0.5, 0.2) };
const lootMat = Object.fromEntries(Object.entries(LOOT_COLORS).map(([k, c]) => [k, lam(c)]));
const ringGeo = new THREE.RingGeometry(0.45, 0.6, 16);
const ringMat = { weapon: new THREE.MeshBasicMaterial({ color: 0xffd24a, transparent: true, opacity: 0.8, side: THREE.DoubleSide }), other: new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, side: THREE.DoubleSide }) };
const crossMat = lam(0xd63b3b);

export function makeLootMesh(item) {
  const g = new THREE.Group();
  const box = new THREE.Mesh(lootGeo[item.kind], lootMat[item.kind]);
  box.position.y = 0.45;
  g.add(box);
  if (item.kind === "bandage") {
    const c = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.02, 0.08), crossMat); c.position.y = 0.57; g.add(c);
    const c2 = c.clone(); c2.rotation.y = Math.PI / 2; g.add(c2);
  }
  const ring = new THREE.Mesh(ringGeo, item.kind === "weapon" ? ringMat.weapon : ringMat.other);
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.06; g.add(ring);
  g.position.set(item.x, item.y, item.z);
  g.userData.box = box;
  return g;
}

// ของที่ใช้ร่วมกันทุกรอบ ห้ามทิ้ง
const SHARED = new Set([...Object.values(geo), skin, pants, gunMat, packMat, shadowMat, ...Object.values(lootGeo), ...Object.values(lootMat), ringGeo, ...Object.values(ringMat), crossMat, nightGlass]);
for (const g of [...Object.values(carGeo), carDark, carHub, carLight, ...Object.values(hatGeo), ...Object.values(hatMat), ...Object.values(boatGeo), boatWhite, boatDeck]) SHARED.add(g);

/** คืนหน่วยความจำ GPU ของฉากรอบก่อน (ยกเว้นของที่ใช้ร่วมกัน) */
export function disposeScene(scene) {
  scene.traverse((o) => {
    if (o.geometry && !SHARED.has(o.geometry)) o.geometry.dispose();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) if (!SHARED.has(m)) m.dispose();
  });
}
