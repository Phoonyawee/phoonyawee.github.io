// Truck Loader: หน้าเกม (ภาพ 3 มิติด้วย Three.js และการควบคุม) กติกาทั้งหมดอยู่ใน lib/game.js
import * as T from "three-lite";
import { PRODUCTS, sizeText, weightOf } from "./lib/catalog.js";
import { LEVELS, levelById } from "./lib/levels.js";
import * as G from "./lib/game.js";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// สีกล่องตามสินค้า (ใช้คู่กับตัวอักษรย่อและชื่อบนกล่องเสมอ)
const BOX_COLORS = ["#4a8fe0", "#f08a4b", "#2fb594", "#f0b429", "#e98bb5", "#a87452", "#8f7ee0", "#ebe6da", "#8a94a6"];
const colorOf = (product) => BOX_COLORS[(PRODUCTS[product].color - 1) % BOX_COLORS.length];
const inkOf = (hex) => {
  const n = parseInt(hex.slice(1), 16), [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? "#17181a" : "#ffffff";
};

// ---------- เก็บความคืบหน้า ----------
const KEY = "truck-loader:v1";
const store = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })();
store.games ??= {}; store.best ??= {};
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* เต็มหรือปิดไว้ */ } };
const unlocked = (id) => id === 1 || (store.best[id - 1]?.stars ?? 0) >= 1;

let level = levelById(store.current) ?? LEVELS[0];
if (!unlocked(level.id)) level = LEVELS[0];
let game = G.restore(level, store.games[level.id]);
let held = null; // { id, dims, x, z, check }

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
function faceTexture(box, w, h, big) {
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
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

const meshes = new Map(); // id → mesh ของกล่องที่อยู่บนรถ
const GAP = 0.04;
function boxMesh(box, p) {
  const [dx, dy, dz] = p.dims;
  const geo = new T.BoxGeometry(dx - GAP, dy - GAP, dz - GAP);
  // ลำดับหน้า: +x (ประตูท้าย), -x, +y (บน), -y, +z, -z
  const mat = (w, h, big) => new T.MeshStandardMaterial({ map: faceTexture(box, w, h, big), roughness: 0.85 });
  const side = mat(dz, dy, false);
  const mats = [mat(dz, dy, true), side, mat(dx, dz, true), side, mat(dx, dy, true), mat(dx, dy, true)];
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
  ghostEdges = new T.LineSegments(new T.EdgesGeometry(geo), new T.LineBasicMaterial({ color: 0x0aac23 }));
  ghostFoot = new T.Mesh(new T.PlaneGeometry(dx, dz), new T.MeshBasicMaterial({ color: 0x0aac23, transparent: true, opacity: 0.25, depthWrite: false }));
  ghostFoot.rotation.x = -Math.PI / 2;
  ghost.add(ghostBox, ghostEdges, ghostFoot);
  updateGhost();
}
function updateGhost() {
  if (!held || !ghostBox) return;
  const [dx, dy, dz] = held.dims;
  held.check = G.check(game, held.id, held);
  const ok = held.check.ok, y = held.check.y;
  const c = ok ? 0x0aac23 : 0xdc3c3d;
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
    top: [0.01, r * 1.25, 0.01],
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
  if (b) setCamera(b.dataset.cam);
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
}

let down = null;
if (renderer) {
  const el = renderer.domElement;
  el.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
  el.addEventListener("pointermove", (e) => {
    if (e.pointerType === "mouse" && !e.buttons && held) aimAt(cellAt(e));
  });
  el.addEventListener("pointerup", (e) => {
    if (!down) return;
    const tap = Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6 && performance.now() - down.t < 600;
    down = null;
    if (!tap) return;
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
  const d = dims ?? [box.size[0], box.size[2], box.size[1]]; // เริ่มแบบวางราบ: ด้านยาวตามความยาวรถ ด้านสั้นสุดเป็นความสูง
  const { L, W } = level.bay;
  const start = held ? { x: held.x, z: held.z } : { x: L - d[0], z: Math.floor((W - d[2]) / 2) };
  held = { id, dims: d, ...G.clampPos(game, start.x, start.z, d), check: null };
  buildGhost();
  renderHold();
  renderTray();
  stage.focus({ preventScroll: true });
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
  held.dims = fn(held.dims);
  Object.assign(held, G.clampPos(game, held.x, held.z, held.dims));
  buildGhost();
  renderHold();
}
function drop() {
  if (!held) return;
  const r = G.check(game, held.id, held);
  if (!r.ok) { setStatus(`วางตรงนี้ไม่ได้: ${r.reason}`, "bad"); return; }
  const id = held.id;
  G.place(game, id, held);
  held = null;
  buildGhost();
  syncMeshes(id);
  afterChange();
  // ถือกล่องถัดไปอัตโนมัติให้วางต่อได้เร็ว
  const next = level.boxes.find((b) => !game.placed.has(b.id));
  if (next) hold(next.id);
  else { renderHold(); setStatus("ขึ้นรถครบทุกกล่องแล้ว", "ok"); }
}
function pickUp(id) {
  try {
    const p = G.remove(game, id);
    syncMeshes();
    afterChange();
    hold(id, p.dims);
    held.x = p.x; held.z = p.z;
    updateGhost();
    setStatus(`ยก ${id} ขึ้นมาแล้ว เลือกตำแหน่งใหม่ได้เลย`, "ok");
  } catch (err) {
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
  $("#holdName").innerHTML = `${swatch(box, true)}${esc(PRODUCTS[box.product].name)} ${esc(box.id)} <span class="hint num">${sizeText(held.dims)} ซม.</span>`;
}
function renderTray() {
  const left = level.boxes.filter((b) => !game.placed.has(b.id));
  $("#trayCount").textContent = `${left.length} กล่อง`;
  $("#tray").innerHTML = left.length
    ? left.map((b) => `<button type="button" role="listitem" data-box="${b.id}" aria-pressed="${held?.id === b.id}" aria-label="${esc(`${PRODUCTS[b.product].name} ${b.id} ขนาด ${sizeText(b.size)} ซม.`)}">
        ${swatch(b)}<span class="nm">${esc(PRODUCTS[b.product].name)} <small>${b.id}</small></span><span class="sz num">${sizeText(b.size)} ซม.<span class="kg">${weightOf(b)} กก.</span></span></button>`).join("")
    : '<p class="empty">ขึ้นรถครบทุกกล่องแล้ว</p>';
}
$("#tray").addEventListener("click", (e) => {
  const b = e.target.closest("[data-box]");
  if (!b) return;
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
  $("#undoBtn").disabled = !game.history.length;
  return s;
}
function afterChange() {
  store.games[level.id] = G.serialize(game);
  const s = renderScore();
  const best = store.best[level.id];
  if (!best || s.boxPct > best.boxPct) store.best[level.id] = { stars: s.stars, boxPct: s.boxPct };
  save();
  renderTray();
  if (s.done) {
    $("#doneText").textContent = `${level.name}: จัดครบ ${s.total} กล่อง ใช้พื้นที่ท้ายรถ ${s.fillPct}%`;
    const next = levelById(level.id + 1);
    $("#nextBtn").hidden = !next;
    setTimeout(() => $("#doneDlg").showModal(), 350);
  }
}

// ---------- ด่าน ----------
function loadLevel(l) {
  level = l;
  store.current = l.id;
  save();
  for (const m of meshes.values()) { world.remove(m); disposeMesh(m); }
  meshes.clear();
  game = G.restore(l, store.games[l.id]);
  held = null;
  $("#levelLabel").textContent = `ด่าน ${l.id}: ${l.name}`;
  $("#levelIntro").textContent = `${l.intro} · ท้ายรถ ${sizeText([l.bay.L, l.bay.W, l.bay.H])} ซม. (ยาว×กว้าง×สูง)`;
  buildTruck();
  buildGhost();
  syncMeshes();
  renderScore();
  renderHold();
  renderTray();
  setCamera("angle");
  release();
}
function renderLevels() {
  $("#levelList").innerHTML = LEVELS.map((l) => {
    const b = store.best[l.id];
    const open = unlocked(l.id);
    return `<li><button type="button" data-level="${l.id}" ${open ? "" : "disabled"} aria-current="${l.id === level.id}">
      <b>ด่าน ${l.id}: ${esc(l.name)}</b>
      <span class="st" aria-label="${b?.stars ?? 0} ดาว">${starsHtml(b?.stars ?? 0)}</span>
      <span class="meta">${open ? `${l.boxes.length} กล่อง · ท้ายรถ ${sizeText([l.bay.L, l.bay.W, l.bay.H])} ซม.${b ? ` · ดีสุด ${b.boxPct}%` : ""}` : "ได้ 1 ดาวในด่านก่อนหน้าเพื่อปลดล็อก"}</span>
    </button></li>`;
  }).join("");
}
$("#levelList").addEventListener("click", (e) => {
  const b = e.target.closest("[data-level]");
  if (!b || b.disabled) return;
  $("#levelDlg").close();
  loadLevel(levelById(b.dataset.level));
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
  if (a === "undo") {
    const h = G.undo(game);
    if (!h) return;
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
  if (a === "next") {
    $("#doneDlg").close();
    const n = levelById(level.id + 1);
    if (n) loadLevel(n);
  }
});
document.addEventListener("keydown", (e) => {
  if (e.target.closest("input, textarea, select, dialog[open]") || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase();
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

// เริ่มต้น: รอฟอนต์ไทยก่อนวาดป้ายบนกล่อง
await document.fonts.load('600 20px "Noto Sans Thai"', "ไข่").catch(() => {});
loadLevel(level);
resize();
if (!store.seenHelp) { store.seenHelp = true; save(); $("#helpDlg").showModal(); }
