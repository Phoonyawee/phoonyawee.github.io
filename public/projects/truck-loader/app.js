// Truck Loader: หน้าเกม (ภาพ 3 มิติด้วย Three.js และการควบคุม) กติกาทั้งหมดอยู่ใน lib/game.js
import * as T from "three-lite";
import { PRODUCTS, sizeText, weightOf } from "./lib/catalog.js";
import { LEVELS, levelById, dailyId, randomId, MAX_SEED, PRESETS } from "./lib/levels.js";
import { sfx, setSound } from "./sound.js";
import { hintSnapshot, offlineHint, publicSnapshot } from "./lib/hints.js";
import { createAiMode, modelName, remainingText } from "./lib/ai-mode.js";
import * as G from "./lib/game.js";
import { solve } from "./lib/solver.js";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// สีกล่องตามสินค้า (ใช้คู่กับตัวอักษรย่อและชื่อบนกล่องเสมอ)
const BOX_COLORS = ["#4a8fe0", "#f08a4b", "#2fb594", "#f0b429", "#e98bb5", "#a87452", "#8f7ee0", "#ebe6da", "#8a94a6"];
// ชุดสีสำหรับผู้ที่แยกสียาก (Okabe-Ito) และสี "วางได้/วางไม่ได้" เป็นน้ำเงิน/ส้มแทนเขียว/แดง
const CVD_COLORS = ["#56b4e9", "#e69f00", "#009e73", "#f0e442", "#cc79a7", "#d55e00", "#0072b2", "#ebe6da", "#8a94a6"];
const cvd = () => !!store.settings.cvd;
const colorOf = (product) => (cvd() ? CVD_COLORS : BOX_COLORS)[(PRODUCTS[product].color - 1) % BOX_COLORS.length];
const okHex = () => (cvd() ? 0x0072b2 : 0x0aac23);
const badHex = () => (cvd() ? 0xe69f00 : 0xdc3c3d);
const inkOf = (hex) => {
  const n = parseInt(hex.slice(1), 16), [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? "#17181a" : "#ffffff";
};

// ---------- เก็บความคืบหน้า ----------
const KEY = "truck-loader:v1";
const store = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })();
store.games ??= {}; store.best ??= {}; store.seenRules ??= {};
store.settings = { sound: true, cvd: false, ...store.settings };
store.tutorialDone ??= !!store.seenHelp; // ผู้เล่นเดิมไม่ต้องเริ่มบทสอนใหม่
setSound(store.settings.sound);
document.body.classList.toggle("cvd", cvd());
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* เต็มหรือปิดไว้ */ } };
// ด่านหลักปลดล็อกทีละด่าน ด่านสุ่ม/ประจำวันเล่นได้เสมอ
const unlocked = (id) => typeof id !== "number" || id === 1 || (store.best[id - 1]?.stars ?? 0) >= 1;
const titleOf = (l) => (l.kind ? l.name : `ด่าน ${l.id}: ${l.name}`);

// เปิดด่านจากลิงก์ (?level=รหัสด่าน) ถ้ามี ไม่งั้นด่านล่าสุดที่เล่น
const linked = new URLSearchParams(location.search).get("level");
let level = levelById(linked) ?? levelById(store.current) ?? LEVELS[0];
const linkNote = linked && (!levelById(linked) ? "รหัสด่านในลิงก์ไม่ถูกต้อง เปิดด่านล่าสุดแทน" : !unlocked(level.id) ? "ด่านในลิงก์ยังล็อกอยู่ เล่นด่านก่อนหน้าให้ได้ 1 ดาวก่อน" : "");
if (!unlocked(level.id)) level = LEVELS[0];
let game = G.restore(level, store.games[level.id]);
let held = null; // { id, dims, x, z, check }
let replay = null; // โหมดดูตัวช่วยจัด: { steps, i, playing, timer, saved, title }

let toastTimer;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}

// ---------- ฉาก 3 มิติ ----------
const stage = $("#stage");
let renderer;
try {
  renderer = new T.WebGLRenderer({ antialias: true });
} catch {
  $("#webglError").hidden = false;
}
const scene = new T.Scene();
const camera = new T.PerspectiveCamera(40, 1, 0.1, 500);
const world = new T.Group(); // พิกัดเกม: มุมท้ายรถด้านหัวรถอยู่ที่ (0,0,0)
scene.add(world);
let controls = null;
if (renderer) {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.outputColorSpace = T.SRGBColorSpace;
  stage.append(renderer.domElement);
  controls = new T.OrbitControls(camera, renderer.domElement);
  controls.enableDamping = false;
  controls.maxPolarAngle = Math.PI * 0.49;
  controls.addEventListener("change", requestRender);
  controls.addEventListener("start", () => coachEvent("camera"));
}
scene.add(new T.HemisphereLight(0xffffff, 0x8a8f99, 1.6));
const sun = new T.DirectionalLight(0xffffff, 1.6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
scene.add(sun, sun.target);

let pending = false;
function requestRender() {
  if (pending || !renderer) return;
  pending = true;
  requestAnimationFrame(() => { pending = false; renderer.render(scene, camera); });
}
function resize() {
  if (!renderer) return;
  const { clientWidth: w, clientHeight: h } = stage;
  if (!w || !h) return;
  renderer.setSize(w, h);
  const was = camera.aspect;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  // เปลี่ยนระหว่างจอแนวตั้ง/แนวนอน: จัดมุมกล้องใหม่
  if ((was < 1) !== (camera.aspect < 1) && controls) setCamera(camKind);
  requestRender();
}
new ResizeObserver(resize).observe(stage);

// รถ: พื้น ผนัง หัวรถ ล้อ (เฉพาะฉากประกอบ ไม่เกี่ยวกับกติกา)
let truck = null, floor = null;
const edgeMat = () => new T.LineBasicMaterial({ color: matchMedia("(prefers-color-scheme: dark)").matches ? 0x9aa3ad : 0x5f6670 });
function buildTruck() {
  if (truck) { world.remove(truck); truck.traverse((o) => { o.geometry?.dispose(); o.material?.dispose?.(); }); }
  const { L, W, H } = level.bay;
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  truck = new T.Group();
  // พื้นท้ายรถ + เส้นตาราง
  floor = new T.Mesh(new T.BoxGeometry(L, 0.2, W), new T.MeshStandardMaterial({ color: dark ? 0x5a4a3a : 0xc9a27a, roughness: 0.9 }));
  floor.position.set(L / 2, -0.1, W / 2);
  floor.receiveShadow = true;
  truck.add(floor);
  const pts = [];
  for (let x = 0; x <= L; x++) pts.push(x, 0.005, 0, x, 0.005, W);
  for (let z = 0; z <= W; z++) pts.push(0, 0.005, z, L, 0.005, z);
  const gridGeo = new T.BufferGeometry();
  gridGeo.setAttribute("position", new T.Float32BufferAttribute(pts, 3));
  truck.add(new T.LineSegments(gridGeo, new T.LineBasicMaterial({ color: dark ? 0x7a6650 : 0xa8835c, transparent: true, opacity: 0.6 })));
  // ผนังโปร่ง (ฝั่งหัวรถและสองข้าง) และขอบหลังคา ประตูท้าย (x = L) เปิด
  const wallMat = new T.MeshStandardMaterial({ color: dark ? 0x8aa0b8 : 0xb8c6d6, transparent: true, opacity: 0.12, side: T.DoubleSide, depthWrite: false });
  const wall = (w, h, x, y, z, ry) => { const m = new T.Mesh(new T.PlaneGeometry(w, h), wallMat); m.position.set(x, y, z); m.rotation.y = ry; m.userData.wall = true; truck.add(m); };
  wall(W, H, 0, H / 2, W / 2, Math.PI / 2);
  wall(L, H, L / 2, H / 2, 0, 0);
  wall(L, H, L / 2, H / 2, W, 0);
  const frame = new T.LineSegments(new T.EdgesGeometry(new T.BoxGeometry(L, H, W)), edgeMat());
  frame.position.set(L / 2, H / 2, W / 2);
  truck.add(frame);
  // หัวรถ ตัวถัง ล้อ
  const body = new T.MeshStandardMaterial({ color: 0xf08a4b, roughness: 0.6 });
  const cabL = Math.max(3, W * 0.5);
  const cab = new T.Mesh(new T.BoxGeometry(cabL, H * 0.85, W), body);
  cab.position.set(-cabL / 2 - 0.3, H * 0.425 - 0.2, W / 2);
  cab.castShadow = true;
  const glass = new T.Mesh(new T.PlaneGeometry(W * 0.86, H * 0.3), new T.MeshStandardMaterial({ color: 0x23324a, roughness: 0.2 }));
  glass.position.set(-cabL - 0.31, H * 0.55, W / 2); glass.rotation.y = -Math.PI / 2;
  const chassis = new T.Mesh(new T.BoxGeometry(L + cabL + 0.6, 0.5, W * 0.9), new T.MeshStandardMaterial({ color: 0x3a3f47 }));
  chassis.position.set((L - cabL - 0.6) / 2, -0.45, W / 2);
  truck.add(cab, glass, chassis);
  const wheelGeo = new T.CylinderGeometry(1, 1, 0.8, 24), tire = new T.MeshStandardMaterial({ color: 0x22252a, roughness: 0.9 });
  for (const x of [-cabL * 0.55, L * 0.72]) for (const z of [-0.2, W + 0.2]) {
    const w = new T.Mesh(wheelGeo, tire); w.rotation.x = Math.PI / 2; w.position.set(x, -0.8, z); truck.add(w);
  }
  // ป้าย "ประตูท้าย" บนพื้นต่อจากรถ
  const tag = new T.Mesh(new T.PlaneGeometry(Math.min(W, 6), 1.1), new T.MeshBasicMaterial({ map: textTexture("ประตูท้าย ▼ ขนของเข้าทางนี้", 640, 120, dark ? "#a3a8b0" : "#5f6670"), transparent: true }));
  tag.rotation.set(-Math.PI / 2, 0, Math.PI / 2);
  tag.position.set(L + 0.9, 0.01, W / 2);
  truck.add(tag);
  world.add(truck);
  world.position.set(-L / 2, 0, -W / 2);
  sun.position.set(L * 0.3, H * 4 + 10, W * 1.5);
  sun.target.position.set(0, 0, 0);
  const s = Math.max(L, W) * 0.9;
  Object.assign(sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 1, far: H * 8 + 40 });
  sun.shadow.camera.updateProjectionMatrix();
  scene.background = new T.Color(css("--scene"));
}
function textTexture(text, w, h, color) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const x = c.getContext("2d");
  x.fillStyle = color; x.font = `600 ${h * 0.42}px "Noto Sans Thai", sans-serif`; x.textAlign = "center"; x.textBaseline = "middle";
  x.fillText(text, w / 2, h / 2);
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace;
  return t;
}

// ป้ายบนหน้ากล่อง: ตัวอักษรย่อ ชื่อสินค้า และรหัสกล่อง (ขนาดภาพตามสัดส่วนหน้ากล่อง)
function faceTexture(box, w, h, big, vertical) {
  const px = 72, c = document.createElement("canvas");
  c.width = Math.max(1, w) * px; c.height = Math.max(1, h) * px;
  const x = c.getContext("2d"), color = colorOf(box.product), ink = inkOf(color);
  x.fillStyle = color; x.fillRect(0, 0, c.width, c.height);
  x.strokeStyle = "rgba(0,0,0,.18)"; x.lineWidth = 6; x.strokeRect(3, 3, c.width - 6, c.height - 6);
  x.fillStyle = ink; x.textAlign = "center"; x.textBaseline = "middle";
  const m = Math.min(c.width, c.height);
  if (big) {
    x.font = `700 ${m * 0.34}px "Noto Sans Thai", sans-serif`;
    x.fillText(PRODUCTS[box.product].mark, c.width / 2, c.height / 2 - m * 0.14);
    x.font = `600 ${m * 0.16}px "Noto Sans Thai", sans-serif`;
    x.fillText(`${PRODUCTS[box.product].short} ${box.id}`, c.width / 2, c.height / 2 + m * 0.2);
  } else {
    x.font = `700 ${m * 0.4}px "Noto Sans Thai", sans-serif`;
    x.fillText(PRODUCTS[box.product].mark, c.width / 2, c.height / 2);
  }
  // ป้ายกติกา: เลขจุดส่ง (วงกลมมุมซ้ายบน), ตั้งขึ้น (ลูกศรมุมขวาบน บนหน้าด้านข้าง), แตกง่าย (แถบแดงด้านล่าง)
  const r = m * 0.13, pad = m * 0.06;
  if (box.stop) {
    x.fillStyle = "#17181a"; x.beginPath(); x.arc(pad + r, pad + r, r, 0, Math.PI * 2); x.fill();
    x.fillStyle = "#ffffff"; x.font = `700 ${r * 1.3}px "Noto Sans Thai", sans-serif`;
    x.fillText(String(box.stop), pad + r, pad + r * 1.05);
  }
  if (box.up && vertical) {
    x.fillStyle = ink; x.font = `700 ${r * 1.6}px "Noto Sans Thai", sans-serif`;
    x.fillText("↑↑", c.width - pad - r * 1.4, pad + r);
  }
  if (box.fragile) {
    const bh = m * 0.17;
    x.fillStyle = "#c62828"; x.fillRect(0, c.height - bh, c.width, bh);
    x.fillStyle = "#ffffff"; x.font = `700 ${bh * 0.62}px "Noto Sans Thai", sans-serif`;
    x.fillText(big ? "! แตกง่าย" : "!", c.width / 2, c.height - bh / 2);
  }
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

const meshes = new Map(); // id → mesh ของกล่องที่อยู่บนรถ
const GAP = 0.04;
function boxMesh(box, p) {
  const [dx, dy, dz] = p.dims;
  const geo = new T.BoxGeometry(dx - GAP, dy - GAP, dz - GAP);
  // ลำดับหน้า: +x (ประตูท้าย), -x, +y (บน), -y, +z, -z
  const mat = (w, h, big, vertical = true) => new T.MeshStandardMaterial({ map: faceTexture(box, w, h, big, vertical), roughness: 0.85 });
  const side = mat(dz, dy, false);
  const mats = [mat(dz, dy, true), side, mat(dx, dz, true, false), side, mat(dx, dy, true), mat(dx, dy, true)];
  const m = new T.Mesh(geo, mats);
  m.position.set(p.x + dx / 2, p.y + dy / 2, p.z + dz / 2);
  m.castShadow = true; m.receiveShadow = true;
  m.userData.id = box.id;
  const edges = new T.LineSegments(new T.EdgesGeometry(geo), new T.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25 }));
  m.add(edges);
  return m;
}
function disposeMesh(m) {
  m.geometry.dispose();
  for (const x of [].concat(m.material)) { x.map?.dispose(); x.dispose(); }
  m.children.forEach((c) => { c.geometry.dispose(); c.material.dispose(); });
}
function clearMeshes() {
  for (const m of meshes.values()) { world.remove(m); disposeMesh(m); }
  meshes.clear();
}
function syncMeshes(animateId = null) {
  for (const [id, m] of meshes) if (!game.placed.has(id)) { world.remove(m); disposeMesh(m); meshes.delete(id); }
  for (const [id, p] of game.placed) {
    if (meshes.has(id)) continue;
    const m = boxMesh(level.boxes.find((b) => b.id === id), p);
    meshes.set(id, m);
    world.add(m);
    if (id === animateId) dropAnim(m);
  }
  requestRender();
}
function dropAnim(m) {
  const end = m.position.y, start = end + 1.2, t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / 160);
    m.position.y = start + (end - start) * k * k;
    requestRender();
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// เงากล่องที่กำลังถือ + รอยบนพื้น
const ghost = new T.Group();
let ghostBox = null, ghostEdges = null, ghostFoot = null;
world.add(ghost);
function buildGhost() {
  ghost.clear();
  [ghostBox, ghostEdges, ghostFoot].forEach((m) => { m?.geometry.dispose(); m?.material.dispose(); });
  ghostBox = ghostEdges = ghostFoot = null;
  if (!held) { requestRender(); return; }
  const [dx, dy, dz] = held.dims;
  const geo = new T.BoxGeometry(dx - GAP, dy - GAP, dz - GAP);
  ghostBox = new T.Mesh(geo, new T.MeshStandardMaterial({ color: colorOf(boxById(held.id).product), transparent: true, opacity: 0.55, depthWrite: false }));
  ghostEdges = new T.LineSegments(new T.EdgesGeometry(geo), new T.LineBasicMaterial({ color: okHex() }));
  ghostFoot = new T.Mesh(new T.PlaneGeometry(dx, dz), new T.MeshBasicMaterial({ color: okHex(), transparent: true, opacity: 0.25, depthWrite: false }));
  ghostFoot.rotation.x = -Math.PI / 2;
  ghost.add(ghostBox, ghostEdges, ghostFoot);
  updateGhost();
}
function updateGhost() {
  if (!held || !ghostBox) return;
  const [dx, dy, dz] = held.dims;
  held.check = G.check(game, held.id, held);
  const ok = held.check.ok, y = held.check.y;
  const c = ok ? okHex() : badHex();
  ghostEdges.material.color.setHex(c);
  ghostFoot.material.color.setHex(c);
  const lift = ok ? 0 : 0.15;
  ghostBox.position.set(held.x + dx / 2, y + dy / 2 + lift, held.z + dz / 2);
  ghostEdges.position.copy(ghostBox.position);
  ghostFoot.position.set(held.x + dx / 2, 0.02, held.z + dz / 2);
  $("#dropBtn").disabled = !ok;
  setStatus(ok
    ? `วางได้ ${y ? `บนชั้นสูง ${y * 10} ซม.` : "บนพื้นรถ"} · ของรองรับใต้ฐาน ${Math.round(held.check.support * 100)}%`
    : `วางตรงนี้ไม่ได้: ${held.check.reason}`, ok ? "ok" : "bad");
  requestRender();
}

// ---------- กล้อง ----------
let camKind = "angle";
function setCamera(kind = "angle") {
  if (!controls) return;
  camKind = kind;
  const { L, W, H } = level.bay;
  // จอแนวตั้ง (มือถือ) ถอยกล้องออกให้เห็นทั้งคัน
  const r = Math.max(L, W, H * 1.6) * 1.55 * Math.max(1, 1.25 / Math.max(camera.aspect, 0.3));
  const pos = {
    angle: [L * 0.55 + r * 0.55, H * 1.1 + r * 0.55, W * 0.5 + r * 0.6],
    top: [0.5, r * 1.35, 0], // หัวรถอยู่ด้านบนของจอ ตรงกับแผนผังน้ำหนัก
    door: [L / 2 + r * 0.95, H * 0.9 + r * 0.3, 0],
  }[kind];
  camera.position.set(...pos);
  controls.target.set(kind === "top" ? 0 : L * 0.08, kind === "top" ? 0 : H * 0.3, 0);
  controls.minDistance = Math.max(L, W) * 0.4;
  controls.maxDistance = r * 2.5;
  controls.update();
  requestRender();
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-cam]");
  if (b) { setCamera(b.dataset.cam); coachEvent("camera"); }
});

// ---------- ชี้และวาง ----------
const ray = new T.Raycaster();
const ndc = new T.Vector2();
function hitAt(ev) {
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hits = ray.intersectObjects([...meshes.values(), floor], false);
  if (hits.length) return hits[0];
  // นอกตัวรถ: ใช้ระนาบพื้น
  const p = new T.Vector3();
  if (!ray.ray.intersectPlane(new T.Plane(new T.Vector3(0, 1, 0), 0), p)) return null;
  return { point: p, object: null, face: null };
}
/** ช่องตารางที่ชี้อยู่ (พิกัดเกม) และกล่องบนรถที่โดน */
function cellAt(ev) {
  const h = hitAt(ev);
  if (!h) return null;
  const p = h.point.clone().sub(world.position);
  if (h.face && h.object !== floor) {
    const n = h.face.normal;
    p.addScaledVector(n, 0.5);
  }
  return { x: Math.floor(p.x), z: Math.floor(p.z), id: h.object?.userData.id ?? null };
}
function aimAt(cell) {
  if (!held || !cell) return;
  const [dx, , dz] = held.dims;
  const c = G.clampPos(game, cell.x - Math.floor((dx - 1) / 2), cell.z - Math.floor((dz - 1) / 2), held.dims);
  if (c.x === held.x && c.z === held.z) return;
  Object.assign(held, c);
  updateGhost();
  coachEvent("aim");
}

let down = null;
if (renderer) {
  const el = renderer.domElement;
  el.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
  el.addEventListener("pointermove", (e) => {
    if (e.pointerType === "mouse" && !e.buttons && held && !replay) aimAt(cellAt(e));
  });
  el.addEventListener("pointerup", (e) => {
    if (!down) return;
    const tap = Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6 && performance.now() - down.t < 600;
    down = null;
    if (!tap || replay) return;
    const cell = cellAt(e);
    if (held) {
      if (e.pointerType === "mouse") { aimAt(cell); drop(); }
      else aimAt(cell); // จอสัมผัส: แตะเพื่อเล็ง แล้วกด "วาง"
    } else if (cell?.id) pickUp(cell.id);
  });
}

function boxById(id) { return level.boxes.find((b) => b.id === id); }
function hold(id, dims = null) {
  const box = boxById(id);
  let d = dims ?? [box.size[0], box.size[2], box.size[1]]; // เริ่มแบบวางราบ: ด้านยาวตามความยาวรถ ด้านสั้นสุดเป็นความสูง
  if (!dims && box.up) { // ของเหลว: เริ่มแบบตั้งขึ้น
    const rest = [...box.size];
    rest.splice(rest.indexOf(box.up), 1);
    d = [rest[0], box.up, rest[1]];
  }
  const { L, W } = level.bay;
  const start = held ? { x: held.x, z: held.z } : { x: L - d[0], z: Math.floor((W - d[2]) / 2) };
  held = { id, dims: d, ...G.clampPos(game, start.x, start.z, d), check: null };
  buildGhost();
  renderHold();
  renderTray();
  stage.focus({ preventScroll: true });
  coachEvent("hold");
}
function release() {
  held = null;
  buildGhost();
  renderHold();
  renderTray();
  setStatus(game.placed.size ? "เลือกกล่องถัดไปจากรายการ หรือคลิกกล่องบนรถเพื่อยกกลับมาจัดใหม่" : "เลือกกล่องจากรายการเพื่อเริ่มจัดของขึ้นรถ");
}
function turn(fn) {
  if (!held) return;
  if (fn === G.tip && boxById(held.id).up) { sfx.bad(); setStatus("ของเหลวต้องตั้งขึ้น ห้ามพลิกตะแคง (หมุนได้)", "bad"); return; }
  held.dims = fn(held.dims);
  sfx.turn();
  coachEvent("rotate");
  Object.assign(held, G.clampPos(game, held.x, held.z, held.dims));
  buildGhost();
  renderHold();
}
function drop() {
  if (!held) return;
  const r = G.check(game, held.id, held);
  if (!r.ok) { sfx.bad(); setStatus(`วางตรงนี้ไม่ได้: ${r.reason}`, "bad"); return; }
  const id = held.id;
  G.place(game, id, held);
  sfx.place();
  coachEvent("drop");
  held = null;
  buildGhost();
  syncMeshes(id);
  afterChange();
  // ถือกล่องถัดไปอัตโนมัติให้วางต่อได้เร็ว
  const next = trayOrder()[0];
  if (next) hold(next.id);
  else { renderHold(); setStatus("ขึ้นรถครบทุกกล่องแล้ว", "ok"); }
}
function pickUp(id) {
  try {
    const p = G.remove(game, id);
    sfx.pick();
    syncMeshes();
    afterChange();
    hold(id, p.dims);
    held.x = p.x; held.z = p.z;
    updateGhost();
    setStatus(`ยก ${id} ขึ้นมาแล้ว เลือกตำแหน่งใหม่ได้เลย`, "ok");
  } catch (err) {
    sfx.bad();
    setStatus(err.message, "bad");
  }
}

// ---------- แผงข้อมูล ----------
function setStatus(text, kind = "") {
  const s = $("#status");
  s.textContent = text;
  s.className = `status ${kind}`;
}
const swatch = (box, small = false) => {
  const c = colorOf(box.product);
  return `<span class="swatch${small ? " small" : ""}" style="--c:${c};--ink:${inkOf(c)}" aria-hidden="true">${PRODUCTS[box.product].mark}</span>`;
};
function renderHold() {
  $("#holdBar").hidden = !held;
  if (!held) return;
  const box = boxById(held.id);
  $("#holdName").innerHTML = `${swatch(box, true)}${esc(PRODUCTS[box.product].name)} ${esc(box.id)} <span class="hint num">${sizeText(held.dims)} ซม.</span>${tags(box)}`;
  const tipBtn = $('[data-action="tip"]');
  tipBtn.disabled = !!box.up;
  tipBtn.title = box.up ? "ของเหลวต้องตั้งขึ้น ห้ามพลิก" : "พลิกตะแคง (T)";
}
/** ป้ายกติกาของกล่อง (ข้อความคู่สัญลักษณ์ ไม่ใช้สีอย่างเดียว) */
function tags(b) {
  const t = [];
  if (b.stop) t.push(`<span class="tg stop">จุด ${b.stop}</span>`);
  if (b.up) t.push('<span class="tg up">↑ ตั้งขึ้น</span>');
  if (b.fragile) t.push('<span class="tg fragile">! แตกง่าย</span>');
  return t.length ? `<span class="tgs">${t.join("")}</span>` : "";
}
const ruleText = (b) => [b.stop && `ส่งจุดที่ ${b.stop}`, b.up && "ต้องตั้งขึ้น", b.fragile && "แตกง่าย ห้ามวางทับ"].filter(Boolean).join(" ");
/** ลำดับแนะนำ: ของส่งทีหลังขึ้นก่อน (ไปอยู่ชิดหัวรถ) ของแตกง่ายไว้ท้าย */
function trayOrder() {
  return level.boxes.filter((b) => !game.placed.has(b.id))
    .sort((a, b) => (b.stop ?? 0) - (a.stop ?? 0) || !!a.fragile - !!b.fragile || a.id.localeCompare(b.id));
}
function renderTray() {
  const left = trayOrder();
  $("#trayCount").textContent = `${left.length} กล่อง`;
  let group = null;
  $("#tray").innerHTML = left.length
    ? left.map((b) => {
      let head = "";
      if (b.stop && b.stop !== group) {
        group = b.stop;
        const last = b.stop === level.rules.stops, first = b.stop === 1;
        head = `<div class="grp" role="listitem">จุดส่งที่ ${b.stop}${last ? " · ส่งทีหลังสุด ขึ้นรถก่อน (ไว้ชิดหัวรถ)" : first ? " · ส่งก่อน ขึ้นรถทีหลัง (ไว้ใกล้ประตูท้าย)" : ""}</div>`;
      }
      return `${head}<button type="button" role="listitem" data-box="${b.id}" aria-pressed="${held?.id === b.id}" aria-label="${esc(`${PRODUCTS[b.product].name} ${b.id} ขนาด ${sizeText(b.size)} ซม. ${ruleText(b)}`)}">
        ${swatch(b)}<span class="nm">${esc(PRODUCTS[b.product].name)} <small>${b.id}</small>${tags(b)}</span><span class="sz num">${sizeText(b.size)} ซม.<span class="kg">${weightOf(b)} กก.</span></span></button>`;
    }).join("")
    : '<p class="empty">ขึ้นรถครบทุกกล่องแล้ว</p>';
}
$("#tray").addEventListener("click", (e) => {
  const b = e.target.closest("[data-box]");
  if (!b || replay) return;
  if (held?.id === b.dataset.box) release();
  else hold(b.dataset.box);
});
const starsHtml = (n) => [0, 1, 2].map((i) => `<span class="${i < n ? "on" : ""}">★</span>`).join("");
function renderScore() {
  const s = G.score(game);
  $("#loadedText").innerHTML = `${s.loaded}<small> / ${s.total} กล่อง</small>`;
  $("#stars").innerHTML = starsHtml(s.stars);
  $("#stars").setAttribute("aria-label", `${s.stars} จาก 3 ดาว`);
  $("#barFill").style.width = `${s.boxPct}%`;
  $("#fillText").textContent = `ปริมาตรกล่องขึ้นรถแล้ว ${s.boxPct}% · ใช้พื้นที่ท้ายรถ ${s.fillPct}% · ขีดบนแถบ = ★★ 75% และ 90%`;
  $("#undoBtn").disabled = !game.history.length || !!replay;
  renderBalance(s);
  return s;
}
/** น้ำหนักและสมดุล: แผนผังท้ายรถมองจากบน (หัวรถอยู่ด้านบน) จุด = จุดศูนย์ถ่วง แถบกลาง = ช่วงที่ถือว่าสมดุล */
function renderBalance(s) {
  $("#weightText").textContent = `น้ำหนักบนรถ ${s.kg.toLocaleString("th-TH")} / ${s.totalKg.toLocaleString("th-TH")} กก.`;
  const dot = $("#balDot");
  dot.hidden = !s.kg;
  dot.style.left = `${(0.5 - s.side) * 100}%`;
  dot.style.top = `${s.front * 100}%`;
  dot.classList.toggle("bad", !s.balanced);
  const pct = Math.round(Math.abs(s.side) * 100);
  const way = s.side < 0 ? "ขวา" : "ซ้าย";
  let text = !s.kg ? "ยังไม่มีของบนรถ"
    : s.balanced ? `✓ ซ้าย-ขวาสมดุล${pct ? ` (เอียงไปทาง${way} ${pct}%)` : ""}`
      : `✗ หนักไปทาง${way} ${pct}% (ต้องไม่เกิน ${G.MAX_TILT * 100}% ถึงจะได้ ★★★)`;
  if (s.kg && s.front > 0.65) text += " · ของหนักค่อนไปทางท้ายรถ";
  const t = $("#balText");
  t.textContent = text;
  t.className = `bal-text ${s.kg ? (s.balanced ? "ok" : "bad") : ""}`;
}
let lastStars = 0;
function afterChange() {
  store.games[level.id] = G.serialize(game);
  const s = renderScore();
  if (s.stars > lastStars && !s.done) sfx.star();
  lastStars = s.stars;
  const best = store.best[level.id];
  if (!best || s.stars > best.stars || (s.stars === best.stars && s.boxPct > best.boxPct)) store.best[level.id] = { stars: s.stars, boxPct: s.boxPct };
  save();
  renderTray();
  if (s.done) {
    $("#doneTitle").textContent = s.stars === 3 ? "ครบทุกกล่องแล้ว!" : "ครบทุกกล่อง แต่รถยังเอียง";
    $("#doneStars").textContent = "★".repeat(s.stars) + "☆".repeat(3 - s.stars);
    $("#doneStars").setAttribute("aria-label", `${s.stars} ดาว`);
    $("#doneText").textContent = s.stars === 3
      ? `${titleOf(level)}: จัดครบ ${s.total} กล่อง ใช้พื้นที่ท้ายรถ ${s.fillPct}% และรถสมดุล`
      : `${titleOf(level)}: ขึ้นรถครบแล้ว แต่น้ำหนักเอียงไปข้างหนึ่ง ${Math.round(Math.abs(s.side) * 100)}% ลองสลับกล่องหนักไปอีกฝั่งเพื่อรับ ★★★`;
    const next = nextLevel();
    $("#nextBtn").hidden = !next;
    $("#nextBtn").textContent = level.kind === "random" ? "สุ่มด่านใหม่" : level.kind === "daily" ? "ลองด่านสุ่ม" : "ด่านถัดไป";
    sfx.done();
    setTimeout(() => $("#doneDlg").showModal(), 350);
  }
}

// ---------- ด่าน ----------
const newSeed = () => 1 + Math.floor(Math.random() * MAX_SEED);
/** ด่านถัดไปหลังจบ: ด่านหลักไปด่านต่อไป ด่านสุ่มสุ่มใหม่ระดับเดิม ด่านประจำวันไปด่านสุ่มระดับกลาง */
function nextLevel() {
  if (level.kind === "random") return levelById(randomId(level.id[1], newSeed()));
  if (level.kind === "daily") return levelById(randomId(2, newSeed()));
  return levelById(level.id + 1);
}
/** เก็บความคืบหน้าของด่านสุ่ม/ประจำวันแค่ล่าสุดไม่กี่ด่าน ไม่ให้ที่เก็บในเบราว์เซอร์โตไม่หยุด */
function prune() {
  for (const [obj, keep] of [[store.games, 8], [store.best, 60]]) {
    const gen = Object.keys(obj).filter((k) => !/^\d+$/.test(k));
    gen.slice(0, Math.max(0, gen.length - keep)).forEach((k) => delete obj[k]);
  }
}
function loadLevel(l) {
  level = l;
  store.current = l.id;
  if (l.kind && store.games[l.id]) { const g = store.games[l.id]; delete store.games[l.id]; store.games[l.id] = g; } // ย้ายไปท้าย = ใช้ล่าสุด
  prune();
  save();
  history.replaceState(null, "", `?level=${encodeURIComponent(l.id)}`);
  if (replay) endReplay(false);
  clearMeshes();
  game = G.restore(l, store.games[l.id]);
  solved = null;
  held = null;
  $("#levelLabel").textContent = titleOf(l);
  $("#levelIntro").textContent = `${l.intro} · ท้ายรถ ${sizeText([l.bay.L, l.bay.W, l.bay.H])} ซม. (ยาว×กว้าง×สูง)${l.kind ? ` · รหัสด่าน ${l.id}` : ""}`;
  buildTruck();
  buildGhost();
  syncMeshes();
  renderScore();
  renderHold();
  renderTray();
  setCamera("angle");
  release();
  lastStars = G.score(game).stars;
  ruleTips();
}
const rulesText = (l) => ["กติกา: ไม่ล้น ไม่เกินหลังคา มีของรองรับ", l.rules.upright && "ของเหลวตั้งขึ้น", l.rules.fragile && "ของแตกง่ายห้ามทับ", l.rules.stops && `${l.rules.stops} จุดส่ง`].filter(Boolean).join(" · ");
function renderLevels() {
  $("#levelList").innerHTML = LEVELS.map((l) => {
    const b = store.best[l.id];
    const open = unlocked(l.id);
    return `<li><button type="button" data-level="${l.id}" ${open ? "" : "disabled"} aria-current="${l.id === level.id}">
      <b>ด่าน ${l.id}: ${esc(l.name)}</b>
      <span class="st" aria-label="${b?.stars ?? 0} ดาว">${starsHtml(b?.stars ?? 0)}</span>
      <span class="meta">${open ? `${l.boxes.length} กล่อง · ท้ายรถ ${sizeText([l.bay.L, l.bay.W, l.bay.H])} ซม.${b ? ` · ดีสุด ${b.boxPct}%` : ""}` : "ได้ 1 ดาวในด่านก่อนหน้าเพื่อปลดล็อก"}</span>
      ${open ? `<span class="meta">${esc(rulesText(l))}</span>` : ""}
    </button></li>`;
  }).join("");
  const d = levelById(dailyId()), db = store.best[d.id];
  $("#dailyList").innerHTML = `<li><button type="button" data-level="${d.id}" aria-current="${d.id === level.id}">
      <b>${esc(d.name)}</b>
      <span class="st" aria-label="${db?.stars ?? 0} ดาว">${starsHtml(db?.stars ?? 0)}</span>
      <span class="meta">${d.boxes.length} กล่อง · ท้ายรถ ${sizeText([d.bay.L, d.bay.W, d.bay.H])} ซม.${db ? ` · ดีสุด ${db.boxPct}%` : ""}</span>
      <span class="meta">${esc(rulesText(d))}</span>
    </button></li>`;
  $("#codeError").textContent = "";
}
$("#levelDlg").addEventListener("click", (e) => {
  const b = e.target.closest("[data-level], [data-random]");
  if (!b || b.disabled) return;
  $("#levelDlg").close();
  loadLevel(levelById(b.dataset.level ?? randomId(b.dataset.random, newSeed())));
});
$("#codeForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const l = levelById($("#codeInput").value);
  const err = !l ? "รหัสด่านไม่ถูกต้อง ตัวอย่าง: r2-4821, d-2026-12-17 หรือเลขด่าน 1-5" : !unlocked(l.id) ? "ด่านนี้ยังล็อกอยู่" : "";
  $("#codeError").textContent = err;
  if (err) return;
  $("#levelDlg").close();
  loadLevel(l);
});

// ---------- ปุ่มและคีย์บอร์ด ----------
document.addEventListener("click", (e) => {
  if (e.target.closest("[data-close]")) { e.target.closest("dialog").close(); return; }
  const b = e.target.closest("[data-action]");
  if (!b) return;
  const a = b.dataset.action;
  if (a === "levels") { renderLevels(); $("#levelDlg").showModal(); }
  if (a === "help") $("#helpDlg").showModal();
  if (a === "rotate") turn(G.rotate);
  if (a === "tip") turn(G.tip);
  if (a === "drop") drop();
  if (a === "cancel") release();
  if (replay && ["undo", "reset", "rotate", "tip", "drop", "hint"].includes(a)) return;
  if (a === "undo") {
    const h = G.undo(game);
    if (!h) return;
    sfx.undo();
    if (held?.id === h.id) { held = null; buildGhost(); }
    syncMeshes();
    afterChange();
    renderHold();
    setStatus(h.type === "place" ? `ย้อนกลับ: เอา ${h.id} ลงจากรถแล้ว` : `ย้อนกลับ: วาง ${h.id} คืนที่เดิมแล้ว`, "ok");
  }
  if (a === "reset") {
    if (game.placed.size && !confirm("เอากล่องทั้งหมดลงจากรถและเริ่มด่านนี้ใหม่?")) return;
    delete store.games[level.id];
    loadLevel(level);
  }
  if (a === "helper") openHelper();
  if (a === "solve") runSolver();
  if (a === "answer") { $("#helperDlg").close(); startReplay(level.solution, "เฉลย: วิธีที่ใส่ได้ครบทุกกล่อง"); }
  if (a === "rp-prev") { pauseReplay(); stepReplay(-1); }
  if (a === "rp-next") { pauseReplay(); stepReplay(1); }
  if (a === "rp-play") togglePlay();
  if (a === "rp-exit") endReplay();
  if (a === "next") {
    $("#doneDlg").close();
    const n = nextLevel();
    if (n) loadLevel(n);
  }
  if (a === "share") share();
  if (a === "hint") openHint();
  if (a === "hint-show") showHintMove();
  if (a === "settings") openSettings();
  if (a === "coach-ok" || a === "coach-skip") endCoach();
  if (a === "tutorial") {
    $("#settingsDlg").close();
    delete store.games[1];
    loadLevel(LEVELS[0]);
    startTutorial();
  }
});
document.addEventListener("keydown", (e) => {
  if (e.target.closest("input, textarea, select, dialog[open]") || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (replay) {
    if (k === "arrowleft") { pauseReplay(); stepReplay(-1); }
    else if (k === "arrowright") { pauseReplay(); stepReplay(1); }
    else if (k === " ") { e.preventDefault(); togglePlay(); }
    else if (k === "escape") endReplay();
    return;
  }
  if (k === "z" && game.history.length) { $("#undoBtn").click(); return; }
  if (!held) return;
  const move = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[k];
  if (move) {
    e.preventDefault();
    Object.assign(held, G.clampPos(game, held.x + move[0], held.z + move[1], held.dims));
    updateGhost();
  } else if (k === "r") turn(G.rotate);
  else if (k === "t") turn(G.tip);
  else if (k === "enter" || k === " ") { e.preventDefault(); drop(); }
  else if (k === "escape") release();
});
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { buildTruck(); requestRender(); });

// ---------- ตัวช่วยจัดของ + ดูย้อนเป็นขั้นๆ ----------
// ระหว่างดู ใช้รถจำลองแยกจากของผู้เล่น ออกมาแล้วกลับสู่สภาพเดิม และไม่มีผลกับดาว
let solved = null; // ผลของตัวช่วยในด่านปัจจุบัน (คิดครั้งเดียว)
function openHelper() {
  $("#solveResult").textContent = solved ? solvedText(solved) : "";
  $("#helperDlg").showModal();
}
const solvedText = (r) => `ระบบจัดได้ ${r.steps.length}/${level.boxes.length} กล่อง (${r.score.boxPct}% ของปริมาตร)${r.method === "exact" ? " ด้วยการค้นหาแบบย้อนรอย" : " ด้วยวิธีละโมบ ลอง " + r.tries + " แบบ"}`;
function runSolver() {
  const out = $("#solveResult");
  out.textContent = "กำลังคิด…";
  const btn = $('[data-action="solve"]');
  btn.disabled = true;
  setTimeout(() => {
    solved ??= solve(level);
    btn.disabled = false;
    $("#helperDlg").close();
    startReplay(solved.steps, solvedText(solved));
  }, 30);
}
function startReplay(steps, title) {
  if (replay) endReplay(false); // เปิดตัวช่วยซ้อนระหว่างดู: คืนของผู้เล่นก่อน
  if (held) release();
  replay = { steps, i: 0, playing: true, timer: 0, saved: game, title };
  game = G.createGame(level);
  clearMeshes();
  document.body.classList.add("replaying");
  renderScore();
  renderReplay();
  setStatus("โหมดดูตัวช่วย: ของที่คุณจัดไว้ยังอยู่ กด \"กลับไปเล่นต่อ\" เพื่อกลับ", "ok");
  replay.timer = setTimeout(tick, 400);
}
function stepReplay(dir) {
  if (!replay) return;
  if (dir > 0 && replay.i < replay.steps.length) {
    const s = replay.steps[replay.i++];
    G.place(game, s.id, s);
    sfx.place();
    syncMeshes(s.id);
  } else if (dir < 0 && replay.i > 0) {
    G.undo(game);
    replay.i--;
    syncMeshes();
  }
  renderScore();
  renderReplay();
}
function tick() {
  if (!replay?.playing) return;
  if (replay.i >= replay.steps.length) { replay.playing = false; renderReplay(); return; }
  stepReplay(1);
  replay.timer = setTimeout(tick, 600);
}
function pauseReplay() { if (replay) { replay.playing = false; clearTimeout(replay.timer); } }
function togglePlay() {
  if (!replay) return;
  if (replay.playing) { pauseReplay(); renderReplay(); return; }
  if (replay.i >= replay.steps.length) { game = G.createGame(level); clearMeshes(); replay.i = 0; }
  replay.playing = true;
  renderReplay();
  tick();
}
function renderReplay() {
  $("#replayBar").hidden = !replay;
  if (!replay) return;
  const s = replay.steps[replay.i - 1];
  const b = s && boxById(s.id);
  $("#replayName").innerHTML = `<b>${esc(replay.title)}</b><span class="hint num">ขั้น ${replay.i}/${replay.steps.length}${b ? ` · ${esc(PRODUCTS[b.product].name)} ${b.id} ${sizeText(s.dims)} ซม.` : ""}</span>`;
  $("#rpPlay").textContent = replay.playing ? "หยุด" : replay.i >= replay.steps.length ? "ดูอีกครั้ง" : "เล่น";
}
function endReplay(redraw = true) {
  if (!replay) return;
  pauseReplay();
  game = replay.saved;
  replay = null;
  document.body.classList.remove("replaying");
  renderReplay();
  if (!redraw) return;
  clearMeshes();
  syncMeshes();
  renderScore();
  release();
}

// ---------- บทสอนและคำแนะนำกติกาใหม่ ----------
// แถบคำแนะนำบนภาพ 3 มิติ เลื่อนขั้นเองเมื่อผู้เล่นทำตาม (ทำข้ามขั้นได้)
const TUTORIAL = [
  { on: "hold", text: "บทสอน 1/5 · เลือกกล่องจากรายการ \"กล่องที่รอขึ้นรถ\"" },
  { on: "aim", text: "บทสอน 2/5 · เลื่อนเงากล่อง: ชี้เมาส์หรือแตะบนท้ายรถ (หรือกดลูกศร) กรอบสีเขียว = วางได้" },
  { on: "rotate", text: "บทสอน 3/5 · ลองหมุนกล่อง: กดปุ่ม \"หมุน\" หรือปุ่ม R" },
  { on: "drop", text: "บทสอน 4/5 · วางกล่อง: คลิก หรือกดปุ่ม \"วาง\" / Enter (จอสัมผัส: แตะเพื่อเล็ง แล้วกด \"วาง\")" },
  { on: "camera", text: "บทสอน 5/5 · ลากบนภาพเพื่อหมุนมุมกล้อง หรือกดปุ่ม \"มองจากบน\"" },
  { on: "ok", text: "เยี่ยมเลย! จัดให้ครบทุกกล่องเพื่อรับ ★★★ วางผิดกด \"ย้อนกลับ\" หรือ Z ได้เสมอ" },
];
const RULE_TIPS = {
  balance: "สมดุล: ดูแผนผังน้ำหนักในแผงความคืบหน้า ดาวที่ 3 ต้องขึ้นรถครบและเอียงซ้าย-ขวาไม่เกิน 10%",
  upright: "กติกาใหม่ · ป้าย ↑ ตั้งขึ้น = ของเหลว หมุนได้แต่ห้ามพลิกตะแคง",
  fragile: "กติกาใหม่ · แถบแดง ! แตกง่าย = ห้ามวางอะไรทับ เก็บไว้ชั้นบนสุด",
  stops: "กติกาใหม่ · เลขในวงกลมคือจุดส่ง จุด 1 ลงก่อน ห้ามมีกล่องจุดหลังกว่าทับหรือขวางทางประตูท้าย จึงควรขึ้นรถกล่องจุดหลังก่อน (ชิดหัวรถ)",
};
let coach = null; // { steps, i, done:Set, tutorial }
function showCoach(steps, tutorial = false) {
  coach = { steps, i: 0, done: new Set(), tutorial };
  renderCoach();
}
function renderCoach() {
  $("#coach").hidden = !coach;
  if (!coach) return;
  const step = coach.steps[coach.i];
  $("#coachText").textContent = step.text;
  $("#coachOk").hidden = step.on !== "ok";
  $("#coachSkip").hidden = !coach.tutorial || step.on === "ok";
}
function coachEvent(ev) {
  if (!coach) return;
  coach.done.add(ev);
  const before = coach.i;
  while (coach.i < coach.steps.length && coach.done.has(coach.steps[coach.i].on)) coach.i++;
  if (coach.i >= coach.steps.length) endCoach();
  else if (coach.i !== before) renderCoach();
}
function endCoach() {
  const tutorial = coach?.tutorial;
  if (tutorial) { store.tutorialDone = true; store.seenHelp = true; save(); }
  coach = null;
  renderCoach();
  if (tutorial) ruleTips();
}
function startTutorial() { showCoach(TUTORIAL, true); }
/** ครั้งแรกที่เจอกติกาใหม่ แสดงคำอธิบายสั้นๆ ครั้งเดียว */
function ruleTips() {
  if (coach?.tutorial || !store.tutorialDone) return;
  const fresh = ["balance", "upright", "fragile", "stops"].filter((r) => !store.seenRules[r] && (r === "balance" ? level.id !== 1 : level.rules[r]));
  if (!fresh.length) { coach = null; renderCoach(); return; }
  fresh.forEach((r) => { store.seenRules[r] = true; });
  save();
  showCoach([{ on: "ok", text: fresh.map((r) => RULE_TIPS[r]).join("\n") }]);
}

// ---------- คำใบ้ (ออฟไลน์ + AI) ----------
// ระบบวิเคราะห์สภาพรถและคำนวณท่าที่วางได้เอง (lib/hints.js) โหมด AI ส่งเฉพาะข้อมูลเกมให้ AI เรียบเรียงคำใบ้และเลือกท่าจากรายการ
const cfg = window.AI_DASHBOARD_CONFIG || {};
const ai = createAiMode({ apiBase: cfg.apiBase, project: "truck", keywordHash: cfg.keywordHash || "", onChange: () => renderHintMode() });
let hint = null; // { snap, move }
let hintBusy = false;
function renderHintMode() {
  const pill = $("#hintMode");
  pill.className = `mode-pill ${ai.active ? "on" : ""}`;
  pill.textContent = ai.active ? `AI · ${modelName(ai.model)}${ai.status ? ` · ${remainingText(ai.status)}` : ""}` : "คำใบ้แบบออฟไลน์ (คำนวณในเบราว์เซอร์)";
  $("#hintLabel").textContent = ai.active ? "ถาม AI เพิ่มเติม (ไม่บังคับ) หรือกด \"ถาม\" เพื่อขอคำใบ้จาก AI" : "พิมพ์คีย์เวิร์ดสาธิตเพื่อเปิดคำใบ้โหมด AI";
  $("#hintInput").placeholder = ai.active ? "เช่น ทำไมวางกล่องนี้ไม่ได้" : "คีย์เวิร์ด";
  $("#hintAsk").textContent = ai.active ? "ถาม AI" : "เปิดโหมด AI";
}
function setHint(text, move, busy = false) {
  const box = $("#hintText");
  box.textContent = text;
  box.classList.toggle("busy", busy);
  hint.move = move;
  const b = move && boxById(move.id);
  $("#hintShow").hidden = !move;
  if (b) $("#hintShow").textContent = `แสดงตำแหน่ง ${b.id} บนรถ`;
}
function openHint() {
  if (replay) return;
  const snap = hintSnapshot(game);
  hint = { snap, move: null };
  const off = offlineHint(snap);
  setHint(off.text, off.move);
  $("#hintError").textContent = "";
  $("#hintInput").value = "";
  renderHintMode();
  $("#hintDlg").showModal();
  if (ai.active && G.score(game).loaded < level.boxes.length) askAiHint("");
}
async function askAiHint(question) {
  if (hintBusy || !hint) return;
  hintBusy = true;
  $("#hintAsk").disabled = true;
  const keep = { text: $("#hintText").textContent, move: hint.move };
  setHint("AI กำลังคิดคำใบ้…", null, true);
  const r = await ai.ask("/api/truck/hint", { snapshot: publicSnapshot(hint.snap), question });
  hintBusy = false;
  $("#hintAsk").disabled = false;
  if (!r.ok) {
    setHint(keep.text, keep.move);
    $("#hintError").textContent = `${r.error} · แสดงคำใบ้แบบออฟไลน์แทน`;
    return;
  }
  const i = r.data.move_index;
  setHint(r.data.hint, i >= 0 ? hint.snap._moves[i] ?? null : null);
}
$("#hintForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = $("#hintInput").value.trim();
  $("#hintError").textContent = "";
  if (await ai.isKeyword(text)) {
    $("#hintInput").value = "";
    if (!ai.active) {
      const r = await ai.unlock(text);
      if (!r.ok) { $("#hintError").textContent = r.message; return; }
      toast(`เปิดโหมด AI แล้ว · ${remainingText(ai.status)}`);
    }
    askAiHint("");
    return;
  }
  if (!ai.active) { $("#hintError").textContent = text ? "คีย์เวิร์ดไม่ถูกต้อง (คำใบ้แบบออฟไลน์ด้านบนใช้ได้เสมอ)" : "พิมพ์คีย์เวิร์ดก่อน"; return; }
  $("#hintInput").value = "";
  askAiHint(text);
});
/** ถือกล่องตามท่าที่แนะนำและเลื่อนเงาไปตำแหน่งนั้น ผู้เล่นกดวางเอง */
function showHintMove() {
  const m = hint?.move;
  if (!m || game.placed.has(m.id)) return;
  $("#hintDlg").close();
  hold(m.id, [...m.dims]);
  Object.assign(held, G.clampPos(game, m.x, m.z, held.dims));
  updateGhost();
  setStatus(`คำใบ้: เงากล่อง ${m.id} อยู่ตรงตำแหน่งที่แนะนำแล้ว กด "วาง" ถ้าเห็นด้วย`, "ok");
}

// ---------- แชร์ผล ----------
async function share() {
  const s = G.score(game);
  const url = `${location.origin}${location.pathname}?level=${encodeURIComponent(level.id)}`;
  const text = `Truck Loader · ${titleOf(level)}\n${"★".repeat(s.stars)}${"☆".repeat(3 - s.stars)} ขึ้นรถ ${s.loaded}/${s.total} กล่อง (${s.boxPct}%) · สมดุล ${s.balanced ? "✓" : "✗"}\nลองจัดรถคันเดียวกัน:`;
  try {
    if (navigator.share) { await navigator.share({ title: "Truck Loader", text, url }); return; }
  } catch (err) {
    if (err.name === "AbortError") return;
  }
  try {
    await navigator.clipboard.writeText(`${text} ${url}`);
    toast("คัดลอกผลและลิงก์แล้ว วางในแชทได้เลย");
  } catch {
    prompt("คัดลอกข้อความนี้ไปแชร์", `${text} ${url}`);
  }
}

// ---------- ตั้งค่า ----------
function openSettings() {
  $("#optSound").checked = store.settings.sound;
  $("#optCvd").checked = store.settings.cvd;
  $("#settingsDlg").showModal();
}
$("#optSound").addEventListener("change", (e) => {
  store.settings.sound = e.target.checked;
  setSound(e.target.checked);
  save();
  sfx.pick();
});
$("#optCvd").addEventListener("change", (e) => {
  store.settings.cvd = e.target.checked;
  document.body.classList.toggle("cvd", cvd());
  save();
  clearMeshes();
  syncMeshes();
  buildGhost();
  renderTray();
  renderHold();
  renderScore();
});

// เริ่มต้น: รอฟอนต์ไทยก่อนวาดป้ายบนกล่อง
await document.fonts.load('600 20px "Noto Sans Thai"', "ไข่").catch(() => {});
loadLevel(level);
resize();
if (linkNote) toast(linkNote);
renderHintMode();
ai.checkStatus();
if (!store.tutorialDone) {
  if (level.id === 1) startTutorial();
  else { store.seenHelp = store.tutorialDone = true; save(); $("#helpDlg").showModal(); }
}
