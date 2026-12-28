// SKYDROP — ร่มดิ่งเกาะร้าง: เกม battle royale ออฟไลน์ เล่นกับบอท (เกมต้นฉบับ ไม่อิงเกมใด)
import * as THREE from "three-sky";
import { makeWorld, makeTerrain, makeColliders, moveCircle, rayWorld, rayActor, SHORE } from "./lib/world.js";
import {
  WEAPONS, damageAt, applyDamage, spreadDir, makeCircles, zoneAt, newKit, pickUp, reload as reloadKit,
  dropsOf, lootLabel, botNames, fmtTime, BANDAGE, MAX_HP, lootValue, isDry, swapWeapon, otherReady,
  HEIGHT, SPEED, zoomOf, spreadMul, RANK,
} from "./lib/rules.js";
import { newBrain, chooseDrop, decide, checkStuck, aimError, engageRange, skillFor, DIFFICULTY } from "./lib/bots.js";
import { initSound, setSound, gunshot, sfx, planeHum, carEngine } from "./src/sound.js";
import { CAR, stepCar, exitSpot, ramDamage, BOAT, stepBoat, boatExit } from "./lib/vehicle.js";
import { LOOKS, LOOK_KINDS, KIND_NAME, findLook, isUnlocked, sanitizeLook, newUnlocks, nextUnlock, botLook } from "./lib/cosmetics.js";
import { missionsFor, freshState, progressOf, checkMissions, commitTally, progressText, emptyTally, msToReset, STARS, TIER_NAME } from "./lib/missions.js";
import { bangkokDate, dailySeed, parseIsland, recordMatch, emptyStats, shareText, QUALITY, createAutoQuality } from "./lib/meta.js";
import { buildScene, makeActorMesh, poseActor, makePlane, makeLootMesh, disposeScene, SHIRTS, makeCarMesh, poseCar, makeBoatMesh, poseBoat } from "./src/scene.js";
import { createInput } from "./src/input.js";

const $ = (s) => document.querySelector(s);
const N_BOTS = 19;
const FALL_V = 22, FALL_H = 13, CHUTE_V = 5.5, CHUTE_H = 8, CHUTE_AT = 42;
const BOT_WALK = 4.5, GRAV = 20, JUMP = 6.5;
const ZONE_DELAY = 25; // วงเริ่มนับหลังเริ่มเกมกี่วินาที (ให้ทุกคนลงพื้นก่อน)
const EDGE = 200; // ห้ามบินออกนอกระยะนี้

const mobile = matchMedia("(pointer: coarse)").matches || "ontouchstart" in window;
const canvas = $("#view");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !mobile, powerPreference: "high-performance" });
renderer.outputColorSpace = THREE.SRGBColorSpace;
const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 900);
const input = createInput(canvas, $("#touch"));
if (mobile) document.body.classList.add("touch");

// ตั้งค่าที่จำไว้ในเครื่อง: ระดับความยาก เสียง
const store = (() => { try { return JSON.parse(localStorage.getItem("skydrop") || "{}"); } catch { return {}; } })();
const settings = {
  diff: DIFFICULTY[store.diff] ? store.diff : "normal", sound: store.sound !== false,
  quality: ["auto", "0", "1", "2"].includes(store.quality) ? store.quality : "auto",
  vibrate: store.vibrate !== false, coach: Array.isArray(store.coach) ? store.coach : [],
  stats: { ...emptyStats(), ...(store.stats ?? {}) },
  missions: store.missions ?? null,
  look: store.look ?? null,
};
const saveSettings = () => { try { localStorage.setItem("skydrop", JSON.stringify(settings)); } catch { /* ไม่มีที่เก็บ */ } };
setSound(settings.sound);
const canVibrate = mobile && typeof navigator.vibrate === "function";
const vib = (pattern) => { if (canVibrate && settings.vibrate) try { navigator.vibrate(pattern); } catch { /* บางเครื่องไม่รองรับ */ } };

// คุณภาพภาพ: อัตโนมัติ (ลดเมื่อเฟรมเรตต่ำกว่า 30) หรือเลือกเอง
const autoStart = mobile ? 1 : 2;
let autoQ = createAutoQuality(autoStart), qLevel = -1;
function applyQuality(level) {
  if (level === qLevel) return;
  qLevel = level;
  const q = QUALITY[level];
  renderer.setPixelRatio(Math.min(devicePixelRatio, q.ratio));
  renderer.setSize(innerWidth, innerHeight, false);
  camera.far = q.far; camera.updateProjectionMatrix();
  if (G?.scene.fog) G.scene.fog.far = q.fog;
}
const wantQuality = () => (settings.quality === "auto" ? autoQ.level : Number(settings.quality));

let baseFov = 70;
function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  baseFov = camera.aspect < 1.2 ? 80 : 70;
  camera.fov = baseFov;
  camera.updateProjectionMatrix();
}
addEventListener("resize", resize);
resize();

let G = null; // สถานะรอบปัจจุบัน
const rand = Math.random;
const v3 = (x, y, z) => ({ x, y, z });
const norm = (d) => { const l = Math.hypot(d.x, d.y, d.z) || 1; return v3(d.x / l, d.y / l, d.z / l); };
const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

// ---------- เริ่มรอบใหม่ ----------
function newMatch(seed) {
  if (G) { disposeScene(G.scene); G.loot.clear(); }
  const world = makeWorld(seed);
  const cols = makeColliders(world);
  const built = buildScene(world, { mobile });
  const circles = makeCircles(seed, world.heightAt);
  const { from, to } = world.plane;
  const planeLen = Math.hypot(to.x - from.x, to.z - from.z);
  const plane = makePlane();
  plane.rotation.y = Math.atan2(to.x - from.x, to.z - from.z);
  built.scene.add(plane);

  const names = botNames(seed, N_BOTS);
  const actors = [];
  const mk = (i, bot) => {
    const look = bot ? botLook(rand) : myLook();
    const color = bot ? SHIRTS[(i + 1) % SHIRTS.length] : findLook("shirt", look.shirt).color;
    const a = {
      id: i, bot, name: bot ? names[i - 1] : "คุณ", x: from.x, y: world.plane.alt, z: from.z, vy: 0,
      yaw: plane.rotation.y, pitch: 0, phase: "plane", hp: MAX_HP, kit: newKit(), alive: true, kills: 0,
      fireT: 0, reloadT: 0, healT: 0, healing: false, moving: false, punchT: 0, hitBy: null, hitAt: -9, deadAt: 0,
      crouch: false, sprint: false, aiming: false, h: HEIGHT.stand, slot: 0, sndT: 0,
      mesh: makeActorMesh(color, !bot, look),
    };
    if (bot) {
      a.brain = newBrain(rand, skillFor(i - 1, N_BOTS, settings.diff), settings.diff);
      a.drop = chooseDrop(world, rand);
      a.thinkAt = rand() * 0.3;
      a.plan = null;
    }
    a.mesh.root.visible = false;
    built.scene.add(a.mesh.root);
    actors.push(a);
    return a;
  };
  const player = mk(0, false);
  for (let i = 1; i <= N_BOTS; i++) mk(i, true);

  const cars = world.vehicles.map((c, i) => {
    const v = { id: i, kind: "car", x: c.x, z: c.z, y: world.heightAt(c.x, c.z), yaw: c.yaw, speed: 0, pitch: 0, roll: 0, steerVis: 0, driver: null, mesh: makeCarMesh(c.color) };
    built.scene.add(v.mesh.root);
    return v;
  });
  for (const [i, b] of world.boats.entries()) {
    const v = { id: 100 + i, kind: "boat", x: b.x, z: b.z, y: 0.05, yaw: b.yaw, speed: 0, pitch: 0, roll: 0, steerVis: 0, driver: null, mesh: makeBoatMesh(b.color) };
    built.scene.add(v.mesh.root);
    cars.push(v);
  }
  const loot = new Map();
  G = {
    cars, nearCar: null, carFirst: false, lookAt: -9, carHint: 0,
    seed, world, cols, circles, actors, player, loot, ...built, tracerMesh: built.tracers, plane, planeLen, planeDur: planeLen / world.plane.speed,
    t: 0, over: false, endAt: 0, nextLootId: 10000, tracers: [], feed: [], lootTick: 0, zone: zoneAt(circles, 0),
    deathRank: 0, killLog: [], startedAt: performance.now(), aimK: 0, aimToggle: false, zoneBeep: 0,
    mode: { seed, daily: null }, heardShot: false, coachNow: null, coachT: 0,
  };
  for (const item of world.loot) addLoot(item);
  input.reset();
  hud.reset();
  if (G.scene.fog) G.scene.fog.far = QUALITY[Math.max(0, qLevel)].fog;
  window.__sky = G; // ใช้ตรวจในการทดสอบอัตโนมัติ
}

function addLoot(item) {
  const it = { ...item, id: item.id ?? G.nextLootId++ };
  it.y = G.world.heightAt(it.x, it.z);
  it.mesh = makeLootMesh(it);
  G.scene.add(it.mesh);
  G.loot.set(it.id, it);
  return it;
}
function removeLoot(it) {
  G.scene.remove(it.mesh);
  G.loot.delete(it.id);
}
function dropAround(x, z, items) {
  items.forEach((item, i) => {
    const a = (i / Math.max(1, items.length)) * Math.PI * 2 + rand();
    let px = x + Math.cos(a) * 0.9, pz = z + Math.sin(a) * 0.9;
    if (G.world.heightAt(px, pz) < SHORE) { px = x; pz = z; }
    addLoot({ ...item, x: px, z: pz, id: undefined });
  });
}

// ---------- กลไกการเล่น ----------
function planePos(t) {
  const { from, to, alt } = G.world.plane;
  const k = Math.min(1.08, t / G.planeDur);
  return v3(from.x + (to.x - from.x) * k, alt, from.z + (to.z - from.z) * k);
}

function exitPlane(a) {
  const p = planePos(G.t);
  a.x = p.x + (rand() - 0.5) * 3; a.z = p.z + (rand() - 0.5) * 3; a.y = p.y - 3;
  a.phase = "fall";
  a.mesh.root.visible = true;
}

function findLand(x, z) {
  const h = G.world.heightAt;
  for (let i = 0; i < 120 && h(x, z) < SHORE + 0.3; i++) {
    const d = Math.hypot(x, z) || 1;
    x -= (x / d) * 2; z -= (z / d) * 2;
  }
  return { x, z };
}

/** บินร่วง/กางร่ม: hx,hz = ทิศที่ต้องการ (ยาวไม่เกิน 1) */
function airMove(a, hx, hz, dt) {
  const ground = G.world.heightAt(a.x, a.z);
  const H = a.phase === "fall" ? FALL_H : CHUTE_H;
  a.x += hx * H * dt; a.z += hz * H * dt;
  const d = Math.hypot(a.x, a.z);
  if (d > EDGE) { a.x *= EDGE / d; a.z *= EDGE / d; }
  a.y -= (a.phase === "fall" ? FALL_V : CHUTE_V) * dt;
  if (Math.hypot(hx, hz) > 0.1) a.yaw = Math.atan2(hx, hz);
  if (a.phase === "fall" && a.y - Math.max(0, ground) < CHUTE_AT) a.phase = "chute";
  const g = G.world.heightAt(a.x, a.z);
  if (a.phase === "chute" && a.y <= Math.max(g, 0)) {
    const p = findLand(a.x, a.z);
    // ห้ามลงในบ้าน
    const q = moveCircle(G.world, G.cols, p.x, p.z, 0, 0);
    a.x = q.x; a.z = q.z;
    a.y = G.world.heightAt(a.x, a.z);
    a.phase = "ground"; a.vy = 0;
  }
}

function groundMove(a, dx, dz, dt) {
  const before = { x: a.x, z: a.z };
  if (dx || dz) {
    const p = moveCircle(G.world, G.cols, a.x, a.z, dx, dz);
    a.x = p.x; a.z = p.z;
  }
  pushFromCars(a);
  const g = G.world.heightAt(a.x, a.z);
  a.vy -= GRAV * dt;
  a.y += a.vy * dt;
  if (a.y <= g) { a.y = g; a.vy = 0; a.onGround = true; } else a.onGround = a.y - g < 0.05;
  a.moving = Math.hypot(a.x - before.x, a.z - before.z) > 0.2 * dt;
}

// ---------- รถบักกี้ ----------
const CAR_REACH = 3.4;
/** รถเป็นสิ่งกีดขวาง: ตัวรถประมาณเป็นวงกลม 2 วง (หน้า/หลัง) */
function pushFromCars(a) {
  for (const c of G.cars) {
    if (c.kind === "boat") continue;
    if (Math.abs(c.x - a.x) > 4 || Math.abs(c.z - a.z) > 4 || Math.abs(c.y - a.y) > 2.2) continue;
    for (const k of [-0.8, 0.8]) {
      const cx = c.x + Math.sin(c.yaw) * k, cz = c.z + Math.cos(c.yaw) * k;
      const ex = a.x - cx, ez = a.z - cz, d = Math.hypot(ex, ez), r = 1.05 + 0.45;
      if (d < r && d > 1e-4) { a.x = cx + (ex / d) * r; a.z = cz + (ez / d) * r; }
    }
  }
}
function nearestCar(a, maxD = CAR_REACH, kind = null) {
  let best = null, bd = maxD;
  for (const c of G.cars) {
    if (kind && c.kind !== kind) continue;
    const d = Math.hypot(c.x - a.x, c.z - a.z) - (c.kind === "boat" ? 3.2 : 1.2); // เรือจอดในน้ำ: เอื้อมจากชายหาดได้
    if (!c.driver && d < bd && Math.abs(c.y - a.y) < 2.5) { bd = d; best = c; }
  }
  return best;
}
function enterCar(a, c) {
  if (c.driver || a.car) return;
  c.driver = a; a.car = c;
  G.carRides = (G.carRides || 0) + 1;
  a.crouch = false; a.aiming = false; a.sprint = false; a.healing = false; a.h = HEIGHT.stand;
  a.carT = 0; a.carStuck = 0; a.carRev = 0; a.carCrash = 0;
  if (a === G.player) { sfx("door"); G.aimToggle = false; G.carHint = 5; G.lookAt = -9; }
}
const vName = (c) => (c.kind === "boat" ? "เรือ" : "รถ");
function leaveCar(a, force = false) {
  const c = a.car;
  if (!c) return false;
  let p = c.kind === "boat" ? boatExit(c, G.world, G.cols) : exitSpot(c, G.world, G.cols);
  if (!p) { // เรือกลางทะเล: ลงไม่ได้
    if (!force) { if (a === G.player) hud.toast("ไกลฝั่งเกินไป — ขับเข้าใกล้ฝั่งก่อนลงเรือ", 2.2); return false; }
    p = { x: c.x, z: c.z };
  }
  a.x = p.x; a.z = p.z; a.y = G.world.heightAt(p.x, p.z); a.vy = 0;
  c.driver = null; a.car = null;
  c.speed *= 0.5;
  if (a.bot) a.carCool = G.t + 20;
  if (a === G.player) { sfx("door"); carEngine(null); }
  return true;
}
/** ขับรถ 1 ช่วง: ฟิสิกส์ ชนรถคันอื่น ชนคน แล้วพาคนขับไปด้วย */
function driveCar(c, ctl, dt) {
  const a = c.driver;
  const boat = c.kind === "boat";
  const r = boat ? stepBoat(c, ctl, dt, G.world) : stepCar(c, ctl, dt, G.world, G.cols);
  for (const o of G.cars) {
    if (o === c || o.kind !== c.kind) continue;
    const ex = c.x - o.x, ez = c.z - o.z, d = Math.hypot(ex, ez);
    if (d < 2.7 && d > 1e-4) {
      c.x = o.x + (ex / d) * 2.7; c.z = o.z + (ez / d) * 2.7;
      if (Math.abs(c.speed) > 3) { r.crash = Math.max(r.crash, Math.abs(c.speed)); o.speed += c.speed * 0.3; c.speed *= -0.25; }
    }
  }
  c.steerVis = ctl.steer || 0;
  if (r.crash > 8) {
    sfx("crash", hearing(c.x, c.z, 60).pan);
    if (a) {
      a.carCrash = (a.carCrash || 0) + 1;
      if (r.crash > 11) { // ชนแรง: เจ็บเล็กน้อย แต่ไม่ตายเพราะชนเอง
        a.hp = Math.max(1, a.hp - Math.round((r.crash - 11) * 3));
        if (a === G.player) { hud.hurt(null); vib(60); }
      }
    }
  }
  // ชนคน
  if (Math.abs(c.speed) > CAR.ramMin && a && !boat) {
    const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw), dir = Math.sign(c.speed);
    for (const b of G.actors) {
      if (!b.alive || b === a || b.car || b.phase !== "ground" || Math.abs(b.y - c.y) > 2) continue;
      const rx = b.x - c.x, rz = b.z - c.z;
      const along = (rx * fx + rz * fz) * dir, side = rx * fz - rz * fx;
      if (along < 0 || along > 2.5 || Math.abs(side) > 1.4 || G.t - (b.ramAt ?? -9) < 0.8) continue;
      b.ramAt = G.t;
      const dmg = ramDamage(c.speed);
      const push = moveCircle(G.world, G.cols, b.x, b.z, (side >= 0 ? 1 : -1) * fz * 1.8 + fx * dir * 1.2, -(side >= 0 ? 1 : -1) * fx * 1.8 + fz * dir * 1.2);
      b.x = push.x; b.z = push.z;
      const died = hurt(b, dmg, a, "ชนรถ");
      if (a === G.player) { hud.hitMark(false, died); hud.dmgNum(chest(b), dmg, false); }
      sfx("crash", hearing(c.x, c.z, 60).pan);
      c.speed *= 0.7;
    }
  }
  if (a === G.player && G.tally && !boat) G.tally.drive += Math.abs(c.speed) * dt;
  if (a) { a.x = c.x - Math.sin(c.yaw) * 0.55; a.z = c.z - Math.cos(c.yaw) * 0.55; a.y = c.y + (boat ? -0.05 : 0.5); a.yaw = c.yaw; a.moving = Math.abs(c.speed) > 0.5; a.vy = 0; }
  return r;
}

/** บอทขับรถไปวงถัดไป ลงเมื่อถึง โดนยิง หรือติด */
function botDrive(a, dt) {
  const c = a.car, z = G.zone;
  const dest = z.next && z.next.r > 0 ? z.next : z;
  const gx = dest.x - c.x, gz = dest.z - c.z, d = Math.hypot(gx, gz);
  a.carT += dt;
  const shot = a.hitBy && a.hitBy.alive && G.t - a.hitAt < 0.6;
  if (d < Math.max(14, dest.r * 0.45) || shot || a.carT > 50 || a.carCrash > 5) {
    if (Math.abs(c.speed) < 4 || a.carT > 50 || shot) { leaveCar(a); a.plan = null; return; }
  }
  let want = Math.atan2(gx, gz);
  // น้ำข้างหน้า: หักเข้าหากลางเกาะ
  const ahead = 7 + Math.abs(c.speed) * 0.5;
  if (G.world.heightAt(c.x + Math.sin(c.yaw) * ahead, c.z + Math.cos(c.yaw) * ahead) < SHORE + 0.4) want = Math.atan2(-c.x, -c.z);
  const diff = angDiff(want, c.yaw);
  let steer = Math.max(-1, Math.min(1, -diff * 1.8));
  let throttle = d < Math.max(14, dest.r * 0.45) ? -0.6 : Math.abs(diff) > 1.4 ? 0.45 : 1;
  if (a.carRev > 0) { a.carRev -= dt; throttle = -1; steer = -steer; }
  else if (Math.abs(c.speed) < 1.5 && throttle > 0) { if ((a.carStuck += dt) > 1.2) { a.carStuck = 0; a.carRev = 1.1; } }
  else a.carStuck = 0;
  driveCar(c, { throttle, steer }, dt);
}

const eye = (a) => v3(a.x, a.y + a.h - 0.3, a.z);
const chest = (a) => v3(a.x, a.y + a.h * 0.6, a.z);

/** เสียงที่ได้ยินจากตำแหน่งนี้: ความดัง (ลดตามระยะ) และซ้าย/ขวา เทียบกับกล้อง */
function hearing(x, z, range = 140) {
  const dx = x - camera.position.x, dz = z - camera.position.z, d = Math.hypot(dx, dz);
  const vol = Math.max(0, 1 - d / range) ** 2;
  const rel = angDiff(Math.atan2(dx, dz), cam.yaw);
  return { vol, pan: -Math.sin(rel) * Math.min(1, d / 6), d, rel };
}

function visible(from, to) {
  const d = v3(to.x - from.x, to.y - from.y, to.z - from.z);
  const len = Math.hypot(d.x, d.y, d.z);
  if (len < 0.5) return true;
  return rayWorld(G.world, G.cols, from, norm(d), len) >= len - 0.4;
}

function canFight(a) { return a.alive && (a.phase === "ground" || a.phase === "chute"); }

/** ยิง: origin/dir = เส้นเล็ง, muzzle = ปากกระบอก (ตรวจว่ามีอะไรบังระหว่างปืนกับเป้า) */
function shoot(a, origin, dir, muzzle) {
  const w = WEAPONS[a.kit.weapon];
  const spread = w.spread * spreadMul({ bot: a.bot, moving: a.moving, air: a.onGround === false, crouch: a.crouch, aim: a.aiming });
  const pellets = w.pellets;
  let hits = 0, head = false, killed = false;
  for (let p = 0; p < pellets; p++) {
    const d = spreadDir(dir, spread);
    let wallT = rayWorld(G.world, G.cols, origin, d, w.max);
    let best = null;
    for (const b of G.actors) {
      if (b === a || !canFight(b)) continue;
      const h = rayActor(b, origin, d, Math.min(wallT, w.max));
      if (h && (!best || h.t < best.h.t)) best = { b, h };
    }
    let endT = best ? best.h.t : Math.min(wallT, w.max);
    const end = v3(origin.x + d.x * endT, origin.y + d.y * endT, origin.z + d.z * endT);
    // ปืนอยู่หลังกำแพงแต่กล้องมองเห็น: กระสุนชนกำแพงแทน
    if (best && !visible(muzzle, v3(end.x, end.y, end.z))) best = null;
    if (p < 3) addTracer(muzzle, end);
    if (best) {
      const dist = Math.hypot(best.b.x - a.x, best.b.z - a.z);
      let dmg = damageAt(a.kit.weapon, dist, best.h.head);
      if (a.bot) dmg *= a.brain.dmg;
      if (dmg > 0) {
        hits++; head ||= best.h.head;
        if (a === G.player) hud.dmgNum(end, dmg, best.h.head);
        if (hurt(best.b, dmg, a, w.short)) killed = true;
      }
    }
  }
  if (a === G.player && hits) { hud.hitMark(head, killed); if (head && G.tally) G.tally.head++; }
}

function punch(a) {
  a.punchT = 0.25;
  const fx = Math.sin(a.yaw), fz = Math.cos(a.yaw);
  let best = null;
  for (const b of G.actors) {
    if (b === a || !canFight(b)) continue;
    const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz);
    if (d > 1.9 || Math.abs(b.y - a.y) > 1.5) continue;
    if ((dx * fx + dz * fz) / (d || 1) < 0.5) continue;
    if (!best || d < best.d) best = { b, d };
  }
  const near = hearing(a.x, a.z, 40);
  sfx("punch", near.pan);
  if (best) {
    const dmg = WEAPONS.fist.dmg * (a.bot ? a.brain.dmg : 1);
    if (a === G.player) hud.dmgNum(chest(best.b), dmg, false);
    const killed = hurt(best.b, dmg, a, "หมัด");
    if (a === G.player) hud.hitMark(false, killed);
  }
}

function hurt(b, dmg, by, how) {
  const r = applyDamage({ hp: b.hp, armor: b.kit.armor }, dmg);
  b.hp = r.hp; b.kit.armor = r.armor;
  b.hitBy = by; b.hitAt = G.t;
  if (b.healing) { b.healing = false; }
  if (b === G.player) { hud.hurt(by); sfx("hurt"); vib(35); }
  if (r.dead) { kill(b, by, how); return true; }
  return false;
}

function kill(b, by, how) {
  if (!b.alive) return;
  if (b.car) leaveCar(b, true);
  b.alive = false; b.deadAt = G.t;
  b.mesh.body.rotation.z = Math.PI / 2;
  b.mesh.body.position.y = 0.3;
  dropAround(b.x, b.z, dropsOf(b.kit));
  const aliveNow = G.actors.filter((a) => a.alive).length;
  if (by) by.kills++;
  if (by === G.player && G.tally) {
    const k = how === "หมัด" ? "fist" : how === "ชนรถ" ? "car" : by.kit.weapon;
    G.tally.kills++; G.tally.by[k] = (G.tally.by[k] || 0) + 1;
  }
  G.killLog.push({ t: G.t, by: by ? (how === "หมัด" ? (by.kit.weapon === "fist" ? "fist" : "fist-dry") : how === "ชนรถ" ? "car" : by.kit.weapon) : "zone" });
  hud.feed(by ? `${by.name} ล้ม ${b.name} (${how})` : `${b.name} ล้มนอกวง`, by === G.player || b === G.player);
  if (b === G.player) {
    G.deathRank = aliveNow + 1;
    b.crouch = false;
    endMatch(false);
  } else if (aliveNow === 1 && G.player.alive) {
    G.deathRank = 1;
    endMatch(true);
  }
}

function addTracer(a, b) {
  G.tracers.push({ a: { ...a }, b: { ...b }, life: 0.07 });
  if (G.tracers.length > G.MAX_TR) G.tracers.shift();
}

function tryFire(a, origin, dir, muzzle) {
  if (a.fireT > 0 || a.reloadT > 0) return;
  if (a.healing) a.healing = false;
  if (isDry(a.kit) && otherReady(a.kit)) { doSwap(a); return; } // ปืนในมือหมด สลับไปอีกกระบอกให้อัตโนมัติ
  const w = WEAPONS[a.kit.weapon];
  if (a.kit.weapon === "fist" || isDry(a.kit)) { // มือเปล่าหรือปืนหมดกระสุน: ต่อย/ฟาดระยะประชิด
    punch(a); a.fireT = 60 / WEAPONS.fist.rpm;
    if (a === G.player && isDry(a.kit)) hud.toast("กระสุนหมด ใช้ตีระยะประชิดแทน หากระสุนเพิ่ม");
    return;
  }
  if (a.kit.mag <= 0) { startReload(a); return; }
  a.kit.mag--;
  a.fireT = 60 / w.rpm;
  a.sprint = false;
  shoot(a, origin, dir, muzzle);
  shotSound(a);
  if (a === G.player && (a.kit.weapon === "shotgun" || a.kit.weapon === "rifle")) vib(12);
  if (a.kit.mag === 0) startReload(a);
}

/** เสียงปืน + ลูกศรบอกทิศเสียงปืนที่อยู่ใกล้ผู้เล่น */
function shotSound(a) {
  if (a === G.player) { gunshot(a.kit.weapon, 1, 0); return; }
  if (Math.hypot(a.x - G.player.x, a.z - G.player.z) < 70) G.heardShot = true;
  if (G.t - a.sndT < 0.07) return; // บอทยิงรัวไม่ต้องเล่นทุกนัด
  a.sndT = G.t;
  const h = hearing(a.x, a.z);
  gunshot(a.kit.weapon, h.vol * 0.9, h.pan);
  if (h.d < 70 && G.player.alive && G.player.phase === "ground") hud.shotFrom(a);
}

function startReload(a) {
  if (a.reloadT > 0 || !reloadKit(a.kit)) {
    if (a === G.player && a.kit.weapon !== "fist" && a.kit.mag === 0 && !reloadKit(a.kit)) { hud.toast("กระสุนหมด หากระสุนเพิ่ม"); sfx("empty"); }
    return;
  }
  a.healing = false;
  a.reloadT = WEAPONS[a.kit.weapon].reload;
  if (a === G.player) sfx("reload");
}

/** สลับปืนสองช่อง (ยกเลิกการรีโหลดที่ค้าง) */
function doSwap(a) {
  const k = swapWeapon(a.kit);
  if (!k) { if (a === G.player) hud.toast("มีปืนกระบอกเดียว"); return false; }
  a.kit = k; a.reloadT = 0; a.fireT = Math.max(a.fireT, 0.35); a.slot = 1 - a.slot;
  if (a === G.player) sfx("swap");
  return true;
}

function startHeal(a) {
  if (a.healing || a.kit.bandages <= 0 || a.hp >= BANDAGE.max || a.phase !== "ground") {
    if (a === G.player) hud.toast(a.kit.bandages <= 0 ? "ไม่มีผ้าพันแผล" : a.hp >= BANDAGE.max ? "เลือดเต็มแล้ว" : "");
    return;
  }
  a.healing = true; a.healT = BANDAGE.time;
}

function timers(a, dt) {
  a.fireT = Math.max(0, a.fireT - dt);
  a.punchT = Math.max(0, a.punchT - dt);
  if (a.reloadT > 0) {
    a.reloadT -= dt;
    if (a.reloadT <= 0) { a.reloadT = 0; a.kit = reloadKit(a.kit) ?? a.kit; }
  }
  if (a.healing) {
    a.healT -= dt;
    if (a.healT <= 0) {
      a.healing = false; a.hp = Math.min(BANDAGE.max, a.hp + BANDAGE.heal); a.kit.bandages--;
      if (a === G.player) { sfx("heal"); if (G.tally) G.tally.heal++; }
    }
  }
}

function doPickup(a, it) {
  // บอทที่ปืนเต็มสองช่อง: ถือกระบอกที่แย่กว่าไว้ก่อน จะได้ทิ้งกระบอกนั้น
  if (a.bot && it.kind === "weapon" && a.kit.other && RANK[a.kit.weapon] > RANK[a.kit.other.weapon]) doSwap(a);
  const hadOther = !!a.kit.other, wasFist = a.kit.weapon === "fist";
  const res = pickUp(a.kit, it);
  if (res.useless) { if (a === G.player) hud.toast("เสื้อเกราะตัวนี้ไม่ดีกว่าที่ใส่อยู่"); return false; }
  a.kit = res.kit;
  if (it.kind === "weapon") {
    a.reloadT = 0;
    if (!wasFist && !hadOther) a.slot = 1 - a.slot; // ปืนเดิมย้ายไปอีกช่อง ปืนใหม่อยู่ช่องที่ว่าง
  }
  removeLoot(it);
  if (res.drop) dropAround(a.x, a.z, [res.drop]);
  if (a === G.player) { hud.toast(`เก็บ ${lootLabel(it)}`); sfx("pickup"); if (it.kind === "weapon" && G.tally) G.tally.guns++; }
  return true;
}

function nearestLoot(a, maxD, filter = () => true) {
  let best = null, bd = maxD;
  for (const it of G.loot.values()) {
    const d = Math.hypot(it.x - a.x, it.z - a.z);
    if (d < bd && Math.abs(it.y - a.y) < 2 && filter(it)) { bd = d; best = it; }
  }
  return best;
}

// ---------- ผู้เล่น ----------
const cam = { yaw: 0, pitch: -0.15, aim: v3(0, 0, 1) };

function updatePlayer(dt) {
  const p = G.player;
  const look = input.takeLook();
  cam.yaw += look.dx; cam.pitch = Math.max(-1.25, Math.min(0.95, cam.pitch + look.dy));
  if (!p.alive) return;
  const fx = Math.sin(cam.yaw), fz = Math.cos(cam.yaw), rx = -Math.cos(cam.yaw), rz = Math.sin(cam.yaw);
  let mx = input.mx, mz = input.mz;
  const ml = Math.hypot(mx, mz);
  if (ml > 1) { mx /= ml; mz /= ml; }
  const hx = fx * mz + rx * mx, hz = fz * mz + rz * mx;

  if (p.phase === "plane") {
    p.x = planePos(G.t).x; p.z = planePos(G.t).z;
    if (input.take("jump") || G.t / G.planeDur > 0.97) { exitPlane(p); sfx("jump"); planeHum(false); }
    return;
  }
  if (p.phase === "fall" || p.phase === "chute") {
    if (input.take("jump") && p.phase === "fall") p.phase = "chute";
    const was = p.phase;
    airMove(p, hx, hz, dt);
    if (was === "fall" && p.phase === "chute") sfx("chute");
    if (p.phase === "ground") { sfx("land"); vib(30); }
    p.yaw = cam.yaw;
    return;
  }
  if (p.car) {
    const c = p.car;
    if (look.dx || look.dy) G.lookAt = G.t;
    // เลี้ยวนุ่มขึ้นตอนดันจอยนิดเดียว (เลี้ยวเต็มเมื่อดันสุด)
    driveCar(c, { throttle: input.mz, steer: Math.sign(input.mx) * Math.abs(input.mx) ** 1.6 }, dt);
    // กล้องหมุนตามรถเอง ถ้าไม่ได้ลากหมุนกล้องสักพัก
    if (G.t - G.lookAt > 1.2 && Math.abs(c.speed) > 1.5) {
      cam.yaw += angDiff(c.yaw, cam.yaw) * Math.min(1, dt * 2.5);
      cam.pitch += (-0.22 - cam.pitch) * Math.min(1, dt * 2);
    }
    if (G.carHint > 0) G.carHint -= dt;
    for (const k of ["jump", "reload", "heal", "crouch", "aim", "swap", "slot0", "slot1"]) input.take(k);
    G.near = null; G.nearCar = null; G.carFirst = false;
    if (input.take("pickup") && p.car) leaveCar(p);
    return;
  }
  // บนพื้น: ท่าทาง (หมอบ/วิ่ง/เล็ง)
  p.yaw = cam.yaw; p.pitch = cam.pitch;
  if (input.take("crouch")) p.crouch = !p.crouch;
  if (input.take("aim")) G.aimToggle = !G.aimToggle; // มือถือ: แตะเพื่อเปิด/ปิดเล็ง
  if (input.take("swap")) doSwap(p);
  for (const k of [0, 1]) if (input.take(`slot${k}`) && p.slot !== k && p.kit.other) doSwap(p);
  const wantAim = (input.aim || G.aimToggle) && p.kit.weapon !== "fist" && p.reloadT <= 0;
  if (wantAim && !p.aiming) sfx("zoom");
  p.aiming = wantAim;
  p.sprint = input.sprint && input.mz > 0.3 && !p.aiming && !p.healing && !input.fire && p.reloadT <= 0;
  if (p.sprint) p.crouch = false;
  p.h = p.crouch ? HEIGHT.crouch : HEIGHT.stand;
  const base = p.aiming ? SPEED.aim : p.crouch ? SPEED.crouch : p.sprint ? SPEED.sprint : SPEED.walk;
  const speed = base * (p.healing ? 0.45 : 1) * (p.reloadT > 0 ? 0.85 : 1);
  groundMove(p, hx * speed * dt, hz * speed * dt, dt);
  if (input.take("jump")) {
    if (p.crouch) p.crouch = false; // กระโดดตอนหมอบ = ลุกขึ้น
    else if (p.onGround) p.vy = JUMP;
  }
  if (input.take("reload")) startReload(p);
  if (input.take("heal")) startHeal(p);

  // เก็บของอัตโนมัติ (กระสุน ผ้าพันแผล เสื้อเกราะที่ดีกว่า) — ปืนต้องกดเก็บเอง
  const auto = nearestLoot(p, 1.3, (it) => it.kind !== "weapon" && lootValue(p.kit, it) > 0 || it.kind === "ammo");
  if (auto) doPickup(p, auto);
  const near = nearestLoot(p, 2.4, (it) => it.kind === "weapon" || it.kind === "vest");
  G.near = near;
  const car = nearestCar(p);
  G.nearCar = car;
  // ขึ้นรถเมื่อรถใกล้กว่าของ (ปุ่มเดียวกัน)
  G.carFirst = !!car && (!near || Math.hypot(car.x - p.x, car.z - p.z) - 1.2 < Math.hypot(near.x - p.x, near.z - p.z));
  if (input.take("pickup")) {
    if (G.carFirst) enterCar(p, car);
    else {
      const it = near ?? nearestLoot(p, 2.4);
      if (it) doPickup(p, it);
    }
  }
  // ยิง
  if (input.fire) {
    if (mobile || input.touch) aimAssist(dt, true);
    const muzzle = v3(p.x + rx * 0.35 + fx * 0.5, p.y + p.h - 0.45, p.z + rz * 0.35 + fz * 0.5);
    tryFire(p, camera.position.clone(), cam.aim, muzzle);
  } else if (input.touch) aimAssist(dt, false);
}

/** ช่วยเล็ง (มือถือ): ดึงเป้าเข้าหาศัตรูที่อยู่ใกล้กลางจอเล็กน้อย */
function aimAssist(dt, firing) {
  const p = G.player, max = WEAPONS[p.kit.weapon].max;
  const o = camera.position;
  let best = null;
  for (const b of G.actors) {
    if (b === p || !canFight(b)) continue;
    const c = chest(b);
    const d = v3(c.x - o.x, c.y - o.y, c.z - o.z), len = Math.hypot(d.x, d.y, d.z);
    if (len > max) continue;
    const dot = (d.x * cam.aim.x + d.y * cam.aim.y + d.z * cam.aim.z) / len;
    const ang = Math.acos(Math.min(1, dot));
    if (ang < 0.08 && (!best || ang < best.ang) && visible(eye(p), c)) best = { b, d, ang, len };
  }
  if (!best) return;
  const wantYaw = Math.atan2(best.d.x, best.d.z), wantPitch = Math.asin(best.d.y / best.len);
  const k = Math.min(1, dt * (firing ? 4 : 1.2));
  cam.yaw += angDiff(wantYaw, cam.yaw) * k;
  cam.pitch += (wantPitch - cam.pitch) * k;
}

// ---------- บอท ----------
function updateBot(a, dt) {
  if (!a.alive) return;
  if (a.phase === "plane") {
    const p = planePos(G.t);
    a.x = p.x; a.z = p.z;
    if (G.t / G.planeDur >= a.drop.exit + (a.id % 4) * 0.01) exitPlane(a);
    return;
  }
  if (a.phase === "fall" || a.phase === "chute") {
    const dx = a.drop.x - a.x, dz = a.drop.z - a.z, d = Math.hypot(dx, dz);
    airMove(a, d > 2 ? dx / d : 0, d > 2 ? dz / d : 0, dt);
    return;
  }
  if (a.car) { botDrive(a, dt); return; }
  // คิดทุก ~0.25 วินาที
  a.thinkAt -= dt;
  if (a.thinkAt <= 0 || !a.plan) {
    a.thinkAt = 0.22 + rand() * 0.1;
    const enemy = senseEnemy(a);
    const loot = [];
    for (const it of G.loot.values()) {
      const d = Math.hypot(it.x - a.x, it.z - a.z);
      if (d < 45) loot.push({ item: it, dist: d });
    }
    a.plan = decide(a, a.brain, { now: G.t, zone: G.zone, enemy, loot, heightAt: G.world.heightAt }, rand);
    botWantCar(a, enemy);
    checkStuck(a, a.brain, G.t, a.plan.goto && !a.plan.look, rand);
    if (a.plan.swap) doSwap(a);
    a.crouch = a.plan.crouch;
    a.h = a.crouch ? HEIGHT.crouch : HEIGHT.stand;
    if (a.plan.heal) startHeal(a);
    if (a.plan.pickup) {
      const it = G.loot.get(a.plan.pickup);
      if (it && Math.hypot(it.x - a.x, it.z - a.z) < 2) doPickup(a, it);
    }
    const w = WEAPONS[a.kit.weapon];
    if (a.kit.weapon !== "fist" && (a.kit.mag === 0 || (a.plan.mode !== "fight" && a.kit.mag < w.mag / 2))) startReload(a);
  }
  const plan = a.plan;
  // เดิน
  let dx = 0, dz = 0;
  if (plan.goto && !(plan.heal && a.healing)) {
    const gx = plan.goto.x - a.x, gz = plan.goto.z - a.z, d = Math.hypot(gx, gz);
    if (d > 0.6) {
      const sp = BOT_WALK * (a.healing ? 0.45 : 1) * (a.crouch ? 0.55 : plan.run ? 1.15 : 1);
      dx = (gx / d) * sp * dt; dz = (gz / d) * sp * dt;
    }
  }
  groundMove(a, dx, dz, dt);
  // หันหน้า: เป้าหมาย > ผู้ที่เพิ่งยิงใส่ > ทิศที่เดิน
  let face = null;
  if (plan.look && plan.look.alive) face = plan.look;
  else if (a.hitBy && a.hitBy.alive && G.t - a.hitAt < 1.5) face = a.hitBy;
  const want = face ? Math.atan2(face.x - a.x, face.z - a.z) : (dx || dz) ? Math.atan2(dx, dz) : a.yaw;
  a.yaw += angDiff(want, a.yaw) * Math.min(1, dt * (face ? 9 : 6));
  // ยิง
  if (plan.fire && face === plan.look && face) {
    const o = eye(a), c = chest(face);
    c.y += (rand() - 0.3) * 0.6;
    const dist = Math.hypot(c.x - o.x, c.z - o.z);
    const dir = spreadDir(norm(v3(c.x - o.x, c.y - o.y, c.z - o.z)), aimError(a.brain, dist, face.moving));
    if (Math.abs(angDiff(want, a.yaw)) < 0.25 && dist < engageRange(a.kit.weapon) + 5) tryFire(a, o, dir, o);
  }
}

/** บอทที่อยู่ไกลวงและมีปืนแล้ว จะเดินไปขึ้นรถที่จอดใกล้ๆ */
function botWantCar(a, enemy) {
  const plan = a.plan;
  if (plan.mode === "fight" || (enemy && Math.hypot(enemy.x - a.x, enemy.z - a.z) < 40)) { a.carGoal = null; return; }
  const z = G.zone, dest = z.next && z.next.r > 0 ? z.next : z;
  const far = Math.hypot(dest.x - a.x, dest.z - a.z) - dest.r * 0.5;
  if (!a.carGoal) {
    if (a.kit.weapon === "fist" || far < 70 || G.t < (a.carCool ?? 0)) return;
    const c = nearestCar(a, 35, "car");
    if (!c) return;
    a.carGoal = c; a.carGoalAt = G.t;
  }
  const c = a.carGoal;
  if (c.driver || G.t - a.carGoalAt > 15) { a.carGoal = null; a.carCool = G.t + 10; return; }
  if (Math.hypot(c.x - a.x, c.z - a.z) < CAR_REACH + 1) { a.carGoal = null; enterCar(a, c); return; }
  plan.goto = { x: c.x, z: c.z }; plan.run = true; plan.crouch = false; a.crouch = false; a.h = HEIGHT.stand;
}

function senseEnemy(a) {
  const range = Math.max(40, engageRange(a.kit.weapon) + 10);
  const cand = [];
  for (const b of G.actors) {
    if (b === a || !canFight(b)) continue;
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    if (d < range) cand.push({ a: b, dist: d });
  }
  cand.sort((p, q) => p.dist - q.dist);
  const o = eye(a);
  for (const c of cand.slice(0, 3)) {
    // มองเห็นเฉพาะด้านหน้า (ยกเว้นใกล้มากหรือเพิ่งโดนยิง)
    const ang = Math.abs(angDiff(Math.atan2(c.a.x - a.x, c.a.z - a.z), a.yaw));
    const recent = a.hitBy === c.a && G.t - a.hitAt < 4;
    if (ang > 1.4 && c.dist > 8 && !recent) continue;
    if (visible(o, chest(c.a))) return c;
  }
  return null;
}

// ---------- วงปลอดภัย ----------
function updateZone(dt) {
  const zt = G.t - ZONE_DELAY;
  G.zone = zoneAt(G.circles, Math.max(0, zt));
  G.zone.started = zt >= 0;
  G.zoneWall.scale.set(Math.max(0.1, G.zone.r), 1, Math.max(0.1, G.zone.r));
  G.zoneWall.position.x = G.zone.x; G.zoneWall.position.z = G.zone.z;
  G.zoneWall.visible = G.zone.started && G.zone.r > 0.5;
  if (zt < 0) return;
  for (const a of G.actors) {
    if (!a.alive || a.phase !== "ground") continue;
    if (Math.hypot(a.x - G.zone.x, a.z - G.zone.z) > G.zone.r) {
      a.hp -= G.zone.dps * dt;
      if (a === G.player) {
        hud.zoneHurt();
        if ((G.zoneBeep -= dt) <= 0) { G.zoneBeep = 2; sfx("zone"); }
      }
      if (a.hp <= 0) { a.hp = 0; kill(a, null, "วง"); }
    }
  }
}

// ---------- กล้อง ----------
function updateCamera(dt) {
  const p = G.player;
  let pivot, dist;
  if (!running && !G.over) {
    cam.yaw += dt * 0.06; cam.pitch = -0.4;
    pivot = v3(0, 10, 0); dist = 190;
  } else if (p.phase === "plane") {
    pivot = planePos(G.t); dist = 34;
  } else {
    pivot = v3(p.x, p.y + p.h - 0.2, p.z);
    G.aimK += ((p.aiming && p.alive ? 1 : 0) - G.aimK) * Math.min(1, dt * 12);
    dist = p.phase === "ground" ? 3.6 - 1.3 * G.aimK : p.phase === "chute" ? 7 : 9;
    if (p.car) { pivot.y = p.car.y + 2.4; dist = 7.5; } else if (p.phase === "ground") {
      // เล็ง: กล้องเข้าใกล้และเลื่อนไปทางไหล่ขวา ไม่ให้ตัวบังเป้า
      const s = 0.6 + 0.4 * G.aimK; pivot.x += -Math.cos(cam.yaw) * s; pivot.z += Math.sin(cam.yaw) * s;
      pivot.y += 0.15 * G.aimK;
    }
  }
  // ซูม: ลดมุมกล้อง และลดความไวเมาส์/นิ้วตาม
  const zoom = 1 + (zoomOf(p.kit.weapon) - 1) * (running ? G.aimK : 0);
  if (Math.abs(camera.fov - baseFov / zoom) > 0.01) { camera.fov = baseFov / zoom; camera.updateProjectionMatrix(); }
  input.lookScale = 1 / zoom;
  const scoped = p.kit.weapon === "rifle" && G.aimK > 0.7;
  document.body.classList.toggle("scoped", scoped);
  p.mesh.root.visible = !scoped && p.phase !== "plane";
  const cp = Math.cos(cam.pitch);
  const f = v3(Math.sin(cam.yaw) * cp, Math.sin(cam.pitch), Math.cos(cam.yaw) * cp);
  const back = v3(-f.x, -f.y, -f.z);
  if (p.phase === "ground") {
    const hit = rayWorld(G.world, G.cols, pivot, back, dist);
    if (hit < dist) dist = Math.max(0.6, hit - 0.25);
  }
  const pos = v3(pivot.x + back.x * dist, pivot.y + back.y * dist, pivot.z + back.z * dist);
  pos.y = Math.max(pos.y, G.world.heightAt(pos.x, pos.z) + 0.3, 0.6);
  camera.position.set(pos.x, pos.y, pos.z);
  const target = v3(pivot.x + f.x * 30, pivot.y + f.y * 30, pivot.z + f.z * 30);
  camera.lookAt(target.x, target.y, target.z);
  cam.aim = norm(v3(target.x - pos.x, target.y - pos.y, target.z - pos.z));
  // แสงแดดตามผู้เล่น
  const sp = G.world.time.sunPos;
  G.sun.position.set(pivot.x + sp[0], sp[1], pivot.z + sp[2]);
  G.sky.position.copy(camera.position); // ฟ้า ดาว ดวงอาทิตย์ อยู่ไกลเสมอ
}

// ---------- เฟรม ----------
function step(dt) {
  G.t += dt;
  const pp = planePos(G.t);
  G.plane.position.set(pp.x, pp.y, pp.z);
  G.plane.visible = G.t < G.planeDur + 3;
  updateZone(dt);
  for (const a of G.actors) if (a.alive) timers(a, dt);
  updatePlayer(dt);
  for (const a of G.actors) if (a.bot) updateBot(a, dt);
  for (const c of G.cars) if (!c.driver && Math.abs(c.speed) > 0.05) driveCar(c, { throttle: 0, steer: 0 }, dt);
  if (G.tally && G.player.alive) {
    G.tally.alive = G.t;
    if ((G.missionT -= dt) <= 0) { G.missionT = 0.5; missionTick(); }
  }
  // ศพหายไปหลัง 4 วินาที
  for (const a of G.actors) {
    if (!a.alive && a.mesh.root.visible && G.t - a.deadAt > 4 && a !== G.player) a.mesh.root.visible = false;
  }
}

function render(dt, now) {
  for (const a of G.actors) {
    if (a.mesh.root.visible) poseActor(a.mesh, a, now / 1000);
  }
  for (const c of G.cars) {
    c.mesh.root.visible = Math.hypot(c.x - camera.position.x, c.z - camera.position.z) < QUALITY[qLevel].fog + 20;
    if (c.mesh.root.visible) { if (c.kind === "boat") poseBoat(c.mesh, c, now / 1000); else poseCar(c.mesh, c, dt); }
  }
  // ของ: หมุน และซ่อนเมื่ออยู่ไกล
  G.lootTick -= dt;
  const showAll = G.lootTick <= 0;
  if (showAll) G.lootTick = 0.4;
  for (const it of G.loot.values()) {
    if (showAll) it.mesh.visible = Math.hypot(it.x - camera.position.x, it.z - camera.position.z) < QUALITY[qLevel].loot;
    if (it.mesh.visible) it.mesh.userData.box.rotation.y += dt * 1.5;
  }
  // เส้นกระสุน
  const pos = G.tracerMesh.geometry.attributes.position;
  let n = 0;
  for (const tr of G.tracers) {
    tr.life -= dt;
    if (tr.life <= 0) continue;
    pos.setXYZ(n * 2, tr.a.x, tr.a.y, tr.a.z);
    pos.setXYZ(n * 2 + 1, tr.b.x, tr.b.y, tr.b.z);
    n++;
  }
  G.tracers = G.tracers.filter((t) => t.life > 0);
  pos.needsUpdate = true;
  G.tracerMesh.geometry.setDrawRange(0, n * 2);
  renderer.render(G.scene, camera);
}

let last = performance.now(), prevNow = performance.now(), running = false, paused = false, menuOpen = false;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!G) return;
  const portrait = mobile && innerHeight > innerWidth;
  if (running && input.take("menu")) openMenu();
  const wantMenu = menuOpen || (!input.touch && input.everLocked && !input.locked);
  paused = running && !G.over && (wantMenu || portrait);
  const showPause = paused && !portrait;
  if (showPause !== !$("#pause").hidden) { $("#pause").hidden = !showPause; if (showPause) { input.reset(); showPauseView("main"); } }
  if (running && !paused) { step(dt); coach(dt); }
  if (running && !paused && settings.quality === "auto") autoQ.push((now - prevNow) / 1000);
  prevNow = now;
  applyQuality(wantQuality());
  planeHum(running && !G.over && G.player.phase === "plane");
  const pc = G.player.car;
  carEngine(running && !paused && !G.over && pc ? Math.min(1, Math.abs(pc.speed) / (pc.kind === "boat" ? BOAT.max : CAR.max)) * (pc.kind === "boat" ? 0.8 : 1) : null);
  updateCamera(dt);
  render(dt, now);
  if (running) hud.update(dt);
}

function endMatch(win) {
  if (G.over) return;
  G.over = true;
  input.fire = false;
  setTimeout(() => {
    running = false;
    input.enabled = false;
    document.exitPointerLock?.();
    const p = G.player;
    sfx(win ? "win" : "lose");
    if (win) vib([80, 50, 80, 50, 150]);
    const result = { rank: G.deathRank, kills: p.kills, time: G.t, win, daily: G.mode.daily };
    // ภารกิจ: บวกผลรอบนี้ (รวมอันดับตอนจบ)
    G.tally.rank = G.deathRank;
    const mr = commitTally(mState(), G.tally);
    const unlocked = newUnlocks(G.starsAtStart, mr.state.stars);
    settings.missions = mr.state;
    for (const m of mr.fresh) G.freshMissions.push(m.id);
    renderMissions($("#endMissions"), null, G.freshMissions);
    const rec = recordMatch(settings.stats, result);
    settings.stats = rec.stats; saveSettings();
    G.result = { ...result, of: N_BOTS + 1, seed: G.seed, diff: DIFFICULTY[settings.diff].name };
    const NEWS = { rank: "อันดับดีที่สุดใหม่!", kills: "ล้มคู่แข่งมากที่สุดใหม่!", daily: "ทำได้ดีขึ้นในเกาะประจำวัน!" };
    $("#endNews").textContent = [...rec.news.map((n) => NEWS[n]), ...(unlocked.length ? [`👕 ปลดล็อกใหม่: ${unlocked.map((u) => `${u.name} (${KIND_NAME[u.kind]})`).join(", ")} (ใส่ได้ที่เมนู "ตัวละคร")`] : [])].join(" · ");
    $("#endWhere").textContent = `${G.mode.daily ? `เกาะประจำวัน ${G.mode.daily} (#${G.seed})` : `เกาะ #${G.seed}`} · ${G.world.kind.name}`;
    $("#endTitle").textContent = win ? "ผู้รอดชีวิตคนสุดท้าย!" : "จบเกมแล้ว";
    $("#endRank").textContent = `#${G.deathRank}`;
    $("#endOf").textContent = `จาก ${N_BOTS + 1} คน`;
    $("#endKills").textContent = p.kills;
    $("#endTime").textContent = fmtTime(G.t);
    $("#end").classList.toggle("win", win);
    $("#end").hidden = false;
    $("#hud").hidden = true;
    $("#coach").classList.remove("on");
    $("#shareMsg").textContent = "";
    document.body.classList.remove("playing");
    renderSettings();
  }, win ? 1200 : 1600);
}

/** เริ่มรอบ: mode = { seed, daily } (daily = วันที่ ถ้าเป็นเกาะประจำวัน) */
function start(mode) {
  const fixed = Number(new URLSearchParams(location.search).get("seed"));
  const seed = mode?.seed ?? (fixed > 0 ? Math.floor(fixed) : 1 + Math.floor(Math.random() * 99999));
  newMatch(seed);
  G.mode = { seed, daily: mode?.daily ?? null };
  G.tally = emptyTally(); G.tally.daily = !!G.mode.daily; G.missionT = 0; G.freshMissions = []; G.starsAtStart = mState().stars;
  menuOpen = false; $("#pause").hidden = true;
  autoQ = createAutoQuality(autoStart);
  cam.yaw = G.player.yaw; cam.pitch = -0.25;
  $("#title").hidden = true; $("#end").hidden = true; $("#hud").hidden = false;
  document.body.classList.add("playing");
  const isl = $("#islandNo"), kindEl = document.createElement("small");
  isl.textContent = G.mode.daily ? `เกาะประจำวัน #${seed}` : `เกาะ #${seed}`;
  kindEl.textContent = G.world.kind.name; isl.append(kindEl);
  hud.toast(`🏝 ${G.world.kind.name}`, 4);
  running = true;
  input.enabled = true;
  initSound();
  $("#endDiff").textContent = `ระดับ${DIFFICULTY[settings.diff].name}`;
  if (mobile || input.touch) {
    document.documentElement.requestFullscreen?.().then(() => screen.orientation?.lock?.("landscape")).catch(() => {});
  } else canvas.requestPointerLock?.();
}

// ---------- สอนเล่น: เคล็ดลับทีละข้อ เมื่อเจอสถานการณ์นั้นครั้งแรก (จำไว้ ไม่ขึ้นซ้ำ) ----------
const T = (touchText, keyText) => () => (mobile || input.touch ? touchText : keyText);
const COACH = [
  { id: "plane", when: (p) => p.phase === "plane" && G.t > 4.5, text: T("แตะ \"กระโดด\" ตอนเครื่องบินผ่านจุดที่อยากลง (ดูเส้นประบนแผนที่)", "กด Space ตอนเครื่องบินผ่านจุดที่อยากลง (ดูเส้นประบนแผนที่)") },
  { id: "steer", when: (p) => p.phase === "fall", text: T("ใช้จอยซ้ายบังคับทิศ เล็งลงใกล้บ้านเพราะมีของเยอะ", "ใช้ WASD บังคับทิศ เล็งลงใกล้บ้านเพราะมีของเยอะ") },
  { id: "loot", when: (p) => p.phase === "ground" && p.kit.weapon === "fist", text: T("หาของที่มีวงสีเหลือง = ปืน เดินไปใกล้แล้วแตะ \"เก็บ\"", "หาของที่มีวงสีเหลือง = ปืน เดินไปใกล้แล้วกด E") },
  { id: "fire", when: (p) => p.phase === "ground" && p.kit.weapon !== "fist", text: T("ได้ปืนแล้ว! กดปุ่ม \"ยิง\" ค้างแล้วลากเพื่อเล็ง · \"เล็ง\" = ซูม", "คลิกเพื่อยิง · คลิกขวาค้าง = ซูม · R = รีโหลด") },
  { id: "shots", when: () => G.heardShot, text: T("ลูกศรรอบเป้าบอกทิศเสียงปืน — \"หมอบ\" หลังลังหรือกำแพงหินเพื่อหลบ", "ลูกศรรอบเป้าบอกทิศเสียงปืน — กด C หมอบหลังลังหรือกำแพงหินเพื่อหลบ") },
  { id: "boat", when: (p) => p.phase === "ground" && G.nearCar?.kind === "boat" && !p.car, text: T("เรือ! แตะ \"ขึ้นเรือ\" แล้วขับเลียบฝั่งไปอีกด้านของเกาะได้เร็ว — ลงเรือได้เมื่ออยู่ใกล้ฝั่ง", "เรือ! กด E ขึ้นเรือ ขับเลียบฝั่งไปอีกด้านของเกาะได้เร็ว — ลงเรือได้เมื่ออยู่ใกล้ฝั่ง") },
  { id: "car", when: (p) => p.phase === "ground" && G.nearCar?.kind === "car" && !p.car, text: T("รถบักกี้! แตะ \"ขึ้นรถ\" แล้วใช้จอยซ้ายขับ — ขับเร็วชนศัตรูได้ แต่เสียงดังและยิงไม่ได้ระหว่างขับ", "รถบักกี้! กด E ขึ้นรถ ใช้ WASD ขับ — ขับเร็วชนศัตรูได้ แต่เสียงดังและยิงไม่ได้ระหว่างขับ") },
  { id: "zone", when: () => G.zone.started, text: T("วงสีขาวบนแผนที่คือวงถัดไป ไปให้ทันก่อนวงสีฟ้าหด อยู่นอกวงจะเสียเลือด", "วงสีขาวบนแผนที่คือวงถัดไป ไปให้ทันก่อนวงสีฟ้าหด อยู่นอกวงจะเสียเลือด") },
  { id: "heal", when: (p) => p.phase === "ground" && p.hp < 70, text: T("เลือดลด: หลบแล้วแตะ \"พันแผล\" (ต้องมีผ้าพันแผล)", "เลือดลด: หลบแล้วกด H พันแผล (ต้องมีผ้าพันแผล)") },
  { id: "swap", when: (p) => !!p.kit.other, text: T("มีปืน 2 กระบอกแล้ว แตะ \"สลับปืน\" — ลูกซองดีระยะใกล้ ไรเฟิลดีระยะไกล", "มีปืน 2 กระบอกแล้ว กด Q หรือ 1/2 สลับ — ลูกซองดีระยะใกล้ ไรเฟิลดีระยะไกล") },
];
function coach(dt) {
  const p = G.player, el = $("#coach");
  if (G.coachNow) {
    G.coachT -= dt;
    if (G.coachT > 0) return;
    G.coachNow = null; el.classList.remove("on");
  }
  if (!p.alive || G.t < 4.5) return; // ช่วงแรกจอแสดงชื่อเกาะอยู่
  const c = COACH.find((k) => !settings.coach.includes(k.id) && k.when(p));
  if (!c) return;
  settings.coach.push(c.id); saveSettings();
  G.coachNow = c.id; G.coachT = 6.5;
  el.querySelector("span").textContent = c.text();
  el.classList.add("on");
}

// ---------- HUD ----------
const hud = (() => {
  const el = {
    alive: $("#alive"), kills: $("#kills"), zone: $("#zoneText"), hp: $("#hpBar"), hpText: $("#hpText"), armor: $("#armorBar"),
    wName: $("#wName"), wAmmo: $("#wAmmo"), band: $("#bandages"), prompt: $("#prompt"), warn: $("#warn"), cross: $("#cross"),
    feed: $("#feed"), toast: $("#toast"), flash: $("#flash"), heal: $("#healBar"), map: $("#minimap"),
    jump: $("[data-act=jump]"), pickup: $("[data-act=pickup]"), healBtn: $("[data-act=heal]"), reloadBtn: $("[data-act=reload]"), fire: $("[data-act=fire]"),
    aimBtn: $("[data-act=aim]"), crouchBtn: $("[data-act=crouch]"), swapBtn: $("[data-act=swap]"),
    slots: [$("#slot0"), $("#slot1")], stance: $("#stance"), dmg: $("#dmg"), dirs: $("#dirs"),
  };
  const ctx = el.map.getContext("2d");
  let base = null, cache = {}, toastT = 0, hitT = 0, mapT = 0, flashT = 0;
  let nums = [], dirs = [];
  const vec = new THREE.Vector3();

  // ตัวเลขดาเมจ: ลอยขึ้นจากจุดที่โดน แล้วจางหาย
  function updateNums(dt) {
    nums = nums.filter((n) => {
      n.life -= dt;
      if (n.life <= 0) { n.el.remove(); return false; }
      vec.set(n.x, n.y + (0.8 - n.life) * 1.2, n.z).project(camera);
      const vis = vec.z < 1;
      n.el.style.transform = `translate(${(vec.x * 0.5 + 0.5) * innerWidth}px, ${(-vec.y * 0.5 + 0.5) * innerHeight}px) translate(-50%, -50%)`;
      n.el.style.opacity = vis ? String(Math.min(1, n.life * 2.5)) : "0";
      return true;
    });
  }
  // ลูกศรรอบเป้า: แดง = โดนยิงจากทางนั้น ขาว = ได้ยินเสียงปืนจากทางนั้น
  function updateDirs(dt) {
    const p = G.player;
    dirs = dirs.filter((d) => {
      d.life -= dt;
      if (d.life <= 0) { d.el.remove(); return false; }
      const rel = angDiff(Math.atan2(d.src.x - p.x, d.src.z - p.z), cam.yaw);
      d.el.style.transform = `rotate(${(-rel * 180) / Math.PI}deg)`;
      d.el.style.opacity = String(Math.min(1, d.life * 1.5) * (d.hurt ? 1 : 0.7));
      return true;
    });
  }
  function addDir(src, hurt) {
    const old = dirs.find((d) => d.src === src && d.hurt === hurt);
    if (old) { old.life = hurt ? 1.6 : 1.1; return; }
    if (dirs.length > 6) { dirs[0].el.remove(); dirs.shift(); }
    const el2 = document.createElement("div");
    el2.className = hurt ? "dir hurt" : "dir";
    el2.innerHTML = "<i></i>";
    el.dirs.append(el2);
    dirs.push({ el: el2, src: { x: src.x, z: src.z }, actor: src, life: hurt ? 1.6 : 1.1, hurt });
  }
  const set = (k, node, val, prop = "textContent") => { if (cache[k] !== val) { cache[k] = val; node[prop] = val; } };

  function drawBase() {
    const S = 200, W = 420;
    base = document.createElement("canvas"); base.width = base.height = S;
    const c = base.getContext("2d"), img = c.createImageData(S, S);
    const rgb = (n) => [n >> 16, (n >> 8) & 255, n & 255], grass = rgb(G.world.theme.grass), sand = rgb(G.world.theme.sand);
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const x = (i / S - 0.5) * W, z = (j / S - 0.5) * W, h = G.world.heightAt(x, z);
      const col = h < 0 ? [63, 150, 200] : h < 1.6 ? sand : h > 14 ? [150, 146, 136] : [Math.round(grass[0] - h * 3), Math.round(grass[1] - h * 3), Math.round(grass[2] - h * 2)];
      img.data.set([...col, 255], (j * S + i) * 4);
    }
    c.putImageData(img, 0, 0);
    c.fillStyle = "#5b4636";
    for (const h of G.world.houses) c.fillRect((h.x / W + 0.5) * S - h.w / 4, (h.z / W + 0.5) * S - h.d / 4, h.w / 2, h.d / 2);
  }

  function drawMap() {
    const S = el.map.width, W = 420, k = S / W;
    const toM = (x, z) => [(x / W + 0.5) * S, (z / W + 0.5) * S];
    ctx.clearRect(0, 0, S, S);
    ctx.drawImage(base, 0, 0, S, S);
    const z = G.zone;
    if (z.started) {
      // นอกวง: ทาสีฟ้าทับ
      ctx.save();
      ctx.fillStyle = "rgba(40,90,220,.28)";
      ctx.beginPath(); ctx.rect(0, 0, S, S);
      ctx.arc(...toM(z.x, z.z), Math.max(0, z.r * k), 0, Math.PI * 2, true); ctx.fill();
      ctx.restore();
      ctx.lineWidth = 2; ctx.strokeStyle = "#2f6bff";
      ctx.beginPath(); ctx.arc(...toM(z.x, z.z), Math.max(0, z.r * k), 0, Math.PI * 2); ctx.stroke();
      if (z.next && z.next.r > 0) {
        ctx.strokeStyle = "#fff"; ctx.setLineDash([5, 4]);
        ctx.beginPath(); ctx.arc(...toM(z.next.x, z.next.z), z.next.r * k, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
    } else {
      // แสดงเส้นทางเครื่องบิน
      const { from, to } = G.world.plane;
      ctx.strokeStyle = "rgba(255,255,255,.8)"; ctx.setLineDash([6, 5]); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(...toM(from.x, from.z)); ctx.lineTo(...toM(to.x, to.z)); ctx.stroke();
      ctx.setLineDash([]);
    }
    // รถที่ว่าง
    ctx.strokeStyle = "#222"; ctx.lineWidth = 1;
    for (const c of G.cars) {
      if (c.driver === G.player) continue;
      const [cx, cz] = toM(c.x, c.z);
      ctx.fillStyle = c.driver ? "#e8553d" : c.kind === "boat" ? "#8fe3ff" : "#fff";
      ctx.fillRect(cx - 2.5, cz - 2.5, 5, 5); ctx.strokeRect(cx - 2.5, cz - 2.5, 5, 5);
    }
    // ผู้เล่น (ลูกศร)
    const p = G.player, [px, pz] = toM(p.x, p.z);
    ctx.save(); ctx.translate(px, pz); ctx.rotate(-cam.yaw + Math.PI);
    ctx.fillStyle = "#ffd23f"; ctx.strokeStyle = "#222"; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(5.5, 6); ctx.lineTo(0, 3); ctx.lineTo(-5.5, 6); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  return {
    reset() {
      cache = {}; el.feed.replaceChildren(); drawBase(); toastT = 0; el.toast.classList.remove("on");
      nums.forEach((n) => n.el.remove()); dirs.forEach((d) => d.el.remove()); nums = []; dirs = [];
    },
    update(dt) {
      const p = G.player, z = G.zone;
      set("alive", el.alive, String(G.actors.filter((a) => a.alive).length));
      set("kills", el.kills, String(p.kills));
      let zt;
      if (!z.started) zt = p.phase === "plane" ? "กำลังบินเหนือเกาะ" : `วงแรกเริ่มใน ${fmtTime(ZONE_DELAY - G.t)}`;
      else if (z.state === "wait") zt = `วงจะหดใน ${fmtTime(z.left)}`;
      else if (z.state === "shrink") zt = `วงกำลังหด ${fmtTime(z.left)}`;
      else zt = "วงสุดท้าย";
      set("zone", el.zone, zt);
      el.zone.classList.toggle("shrink", z.started && z.state === "shrink");
      set("hp", el.hp.style, `${Math.max(0, p.hp)}%`, "width");
      el.hp.classList.toggle("low", p.hp < 30);
      set("hpText", el.hpText, String(Math.ceil(Math.max(0, p.hp))));
      set("armor", el.armor.style, `${p.kit.armor}%`, "width");
      const w = WEAPONS[p.kit.weapon];
      set("wName", el.wName, p.kit.weapon === "fist" ? "มือเปล่า" : `${w.short} · ${w.name}`);
      set("wAmmo", el.wAmmo, p.kit.weapon === "fist" ? "" : p.reloadT > 0 ? "กำลังรีโหลด…" : `${p.kit.mag} / ${p.kit.ammo[w.ammo]}`);
      // ช่องปืน 1 และ 2
      const inSlot = [null, null];
      if (p.kit.weapon !== "fist") inSlot[p.slot] = { weapon: p.kit.weapon, mag: p.kit.mag, on: true };
      if (p.kit.other) inSlot[1 - p.slot] = { ...p.kit.other, on: false };
      inSlot.forEach((g, i) => {
        set(`slot${i}`, el.slots[i], g ? `${i + 1} ${WEAPONS[g.weapon].short} ${g.on ? "" : `(${g.mag})`}` : `${i + 1} ว่าง`);
        el.slots[i].classList.toggle("on", !!g && g.on);
      });
      set("stance", el.stance, p.car ? `${p.car.kind === "boat" ? "🚤" : "🚗"} ${Math.round(Math.abs(p.car.speed) * 3.6)} กม./ชม.` : p.crouch ? "หมอบ" : p.sprint ? "วิ่งเร็ว" : p.aiming ? "เล็ง" : "");
      el.aimBtn.classList.toggle("on", p.aiming);
      el.crouchBtn.classList.toggle("on", p.crouch);
      el.swapBtn.hidden = !p.kit.other;
      set("band", el.band, `ผ้าพันแผล ${p.kit.bandages}`);
      set("healBtn", el.healBtn, `พันแผล ${p.kit.bandages}`);
      el.heal.hidden = !p.healing;
      if (p.healing) el.heal.firstElementChild.style.width = `${(1 - p.healT / BANDAGE.time) * 100}%`;
      // ข้อความแนะนำ
      const touch = input.touch || mobile;
      let pr = "";
      if (p.alive) {
        if (p.phase === "plane") pr = touch ? "แตะปุ่ม \"กระโดด\" เพื่อกระโดดร่ม" : "กด Space เพื่อกระโดดร่ม (คลิกจอเพื่อหมุนกล้อง)";
        else if (p.phase === "fall") pr = touch ? "จอยซ้ายบังคับทิศ · แตะ \"กางร่ม\"" : "WASD บังคับทิศ · Space กางร่ม";
        else if (p.phase === "chute") pr = "เลือกจุดลงจอดใกล้บ้าน มีของให้เก็บ";
        else if (p.car) pr = G.carHint > 0 ? (touch ? "จอยซ้าย: ดันขึ้น = เร่ง · ลง = ถอย · ซ้าย/ขวา = เลี้ยว" : `W เร่ง · S เบรก/ถอย · A/D เลี้ยว · [E] ลง${vName(p.car)}`) : "";
        else if (G.carFirst) pr = `${touch ? "" : "[E] "}ขึ้น${vName(G.nearCar)}`;
        else if (G.near) {
          const into = G.near.kind === "weapon" && p.kit.weapon !== "fist" && p.kit.other ? ` (แทน${WEAPONS[p.kit.weapon].short}ในมือ)` : "";
          pr = `${touch ? "" : "[E] "}เก็บ ${lootLabel(G.near)}${into}`;
        }
      }
      set("prompt", el.prompt, pr);
      el.prompt.classList.toggle("on", !!pr && !(touch && (G.near || G.nearCar) && p.phase === "ground" && !p.car));
      set("jump", el.jump, p.phase === "plane" ? "กระโดด" : p.phase === "fall" ? "กางร่ม" : "กระโดด");
      el.pickup.hidden = !((G.near || G.carFirst || p.car) && p.phase === "ground" && p.alive);
      if (p.car) set("pickupBtn", el.pickup, `ลง${vName(p.car)}`);
      else if (G.carFirst) set("pickupBtn", el.pickup, `ขึ้น${vName(G.nearCar)}`);
      else if (G.near) set("pickupBtn", el.pickup, `เก็บ\n${G.near.kind === "weapon" ? WEAPONS[G.near.weapon].short : "เกราะ"}`);
      document.body.classList.toggle("driving", !!p.car);
      set("fireBtn", el.fire, p.kit.weapon === "fist" ? "ต่อย" : "ยิง");
      document.body.classList.toggle("air", p.phase !== "ground");
      const out = z.started && p.alive && p.phase === "ground" && Math.hypot(p.x - z.x, p.z - z.z) > z.r;
      el.warn.hidden = !out;
      // เวลาเอฟเฟกต์
      if (toastT > 0 && (toastT -= dt) <= 0) el.toast.classList.remove("on");
      if (hitT > 0 && (hitT -= dt) <= 0) el.cross.className = "";
      if (flashT > 0) { flashT -= dt; el.flash.style.opacity = String(Math.max(0, flashT * 2)); }
      if ((mapT -= dt) <= 0) { mapT = 0.1; drawMap(); }
      updateNums(dt); updateDirs(dt);
    },
    dmgNum(at, dmg, head) {
      const n = document.createElement("span");
      n.className = head ? "num head" : "num";
      n.textContent = String(Math.round(dmg));
      el.dmg.append(n);
      nums.push({ el: n, x: at.x + (Math.random() - 0.5) * 0.4, y: at.y + 0.2, z: at.z, life: 0.8 });
      if (nums.length > 14) { nums[0].el.remove(); nums.shift(); }
    },
    shotFrom(a) { addDir(a, false); },
    hitMark(head, killed) {
      el.cross.className = killed ? "kill" : head ? "head" : "hit";
      hitT = killed ? 0.4 : 0.15;
      sfx(killed ? "kill" : head ? "head" : "hit");
      if (killed) vib([40, 30, 60]);
    },
    hurt(by) { flashT = 0.45; el.flash.className = "red"; if (by) addDir(by, true); },
    zoneHurt() { if (flashT <= 0.05) { flashT = 0.3; el.flash.className = "blue"; } },
    toast(msg, sec = 1.8) {
      if (!msg) return;
      el.toast.textContent = msg; el.toast.classList.add("on"); toastT = sec;
    },
    feed(msg, mine) {
      const li = document.createElement("li");
      li.textContent = msg;
      if (mine) li.className = "mine";
      el.feed.prepend(li);
      while (el.feed.children.length > 4) el.feed.lastElementChild.remove();
      setTimeout(() => li.remove(), 7000);
    },
  };
})();

// ---------- ปุ่มหน้าจอ ----------
// โหมด: เกาะสุ่ม / เกาะประจำวัน / เกาะจากลิงก์ที่แชร์
const linked = parseIsland(location.search);
const today = () => bangkokDate();
$("#startBtn").addEventListener("click", () => start(linked ? { seed: linked } : null));
$("#homeBtn").addEventListener("click", () => goTitle());
$("#dailyBtn").addEventListener("click", () => start({ seed: dailySeed(today()), daily: today() }));
$("#againBtn").addEventListener("click", () => start(null));
$("#sameBtn").addEventListener("click", () => start({ ...G.mode }));
$("#shareBtn").addEventListener("click", async () => {
  const url = `${location.origin}${location.pathname}?island=${G.seed}`;
  const text = shareText(G.result, url);
  try {
    if (navigator.share && mobile) await navigator.share({ title: "SKYDROP", text });
    else { await navigator.clipboard.writeText(text); $("#shareMsg").textContent = "คัดลอกข้อความแล้ว ส่งให้เพื่อนได้เลย"; }
  } catch { $("#shareMsg").textContent = text; }
});
if (linked) {
  $("#startLabel").textContent = `เล่นเกาะ #${linked}`;
  $("#startNote").textContent = "เกาะจากลิงก์ที่เพื่อนแชร์";
  $("#linkNote").textContent = `เกาะ #${linked} จากลิงก์ที่เพื่อนแชร์ — ภูมิประเทศเหมือนกันทุกเครื่อง`;
}
// ---------- เมนูหลัก (หน้าแรก) และเมนูระหว่างเล่น ----------
function showTitleView(name) {
  for (const v of document.querySelectorAll("#title [data-view]")) v.hidden = v.dataset.view !== name;
  if (name === "settings") $("#title [data-view=settings] h2").after($("#settingsBox"));
  renderSettings();
  $(".menu-card").classList.toggle("look-open", name === "look");
  if (name === "look") { renderLook(); startPreview(); }
}
function showPauseView(name) {
  for (const v of document.querySelectorAll("#pause [data-pview]")) v.hidden = v.dataset.pview !== name;
  if (name === "settings") $("#pauseSettings").append($("#settingsBox"));
  quitArmed = false; $("#quitBtn").classList.remove("sure"); $("#quitBtn").textContent = "ออกไปเมนูหลัก";
  $("#pauseInfo").textContent = G ? `เกาะ #${G.seed} · ${G.world.kind.name} · เหลือ ${G.actors.filter((a) => a.alive).length} คน · บอทระดับ${DIFFICULTY[settings.diff].name}` : "";
  renderSettings();
}
let quitArmed = false;
function openMenu() { if (!running || G.over) return; menuOpen = true; input.reset(); }
function resume() {
  menuOpen = false; $("#pause").hidden = true;
  if (!input.touch) canvas.requestPointerLock?.();
}
/** กลับเมนูหลัก (ไม่บันทึกผลรอบที่ออกกลางคัน) */
function goTitle() {
  running = false; menuOpen = false; input.enabled = false; input.reset();
  document.exitPointerLock?.();
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  $("#pause").hidden = true; $("#end").hidden = true; $("#hud").hidden = true; $("#title").hidden = false;
  $("#coach").classList.remove("on");
  document.body.classList.remove("playing", "scoped", "air", "driving");
  $("#missionPop").classList.remove("on");
  G.zoneWall.visible = false;
  showTitleView("main");
}
for (const b of document.querySelectorAll("[data-go]")) b.addEventListener("click", () => showTitleView(b.dataset.go));
for (const b of document.querySelectorAll("[data-pgo]")) b.addEventListener("click", () => showPauseView(b.dataset.pgo));
$("#resumeBtn").addEventListener("click", resume);
$("#pause").addEventListener("click", (e) => { if (e.target === $("#pause")) resume(); });
$("#quitBtn").addEventListener("click", () => {
  if (!quitArmed) { quitArmed = true; $("#quitBtn").classList.add("sure"); $("#quitBtn").textContent = "แตะอีกครั้งเพื่อออก (ไม่บันทึกผล)"; return; }
  goTitle();
});
$("#ctrlText").textContent = $("#pauseCtrl").textContent = mobile
  ? "จอยซ้าย = เดิน (ดันสุด = วิ่งเร็ว) · ลากจอขวา = หมุนกล้อง · ปุ่มยิงลากเล็งได้ · ปุ่มเล็ง = ซูม · หมอบหลังลัง/กำแพงเพื่อหลบกระสุน · ใกล้รถ/เรือแตะ \"ขึ้นรถ\" หรือ \"ขึ้นเรือ\" แล้วใช้จอยซ้ายขับ"
  : "WASD = เดิน · Shift = วิ่งเร็ว · C = หมอบ · เมาส์ = เล็ง · คลิก = ยิง · คลิกขวาค้าง = ซูม · Q/1/2 = สลับปืน · Space = กระโดด/กางร่ม · E = เก็บ/ขึ้น-ลงรถหรือเรือ · R = รีโหลด · H = พันแผล · ขับ: W/S = เร่ง/ถอย, A/D = เลี้ยว";

// ระดับความยากและเสียง (จำไว้ในเครื่อง)
const dailyKind = { date: null, name: "" };
// ---------- ภารกิจรายวัน ----------
/** สถานะภารกิจของวันนี้ (เปลี่ยนวันแล้วเริ่มใหม่ ดาวสะสมยังอยู่) */
function mState() {
  const d = today();
  if (!settings.missions || settings.missions.date !== d) settings.missions = freshState(settings.missions, d);
  return settings.missions;
}
/** ระหว่างเล่น: ภารกิจสำเร็จเมื่อไรก็แจ้งทันที */
function missionTick() {
  const starsBefore = mState().stars;
  const r = checkMissions(mState(), G.tally);
  if (!r.fresh.length) return;
  settings.missions = r.state; saveSettings();
  const un = newUnlocks(starsBefore, r.state.stars);
  for (const m of r.fresh) G.freshMissions.push(m.id);
  const m = r.fresh[0];
  const pop = $("#missionPop");
  pop.textContent = `🎯 ภารกิจสำเร็จ! ${m.text} +${STARS[m.tier]}⭐${un.length ? ` · ปลดล็อก${un.map((u) => u.name).join(", ")}` : ""}`;
  pop.classList.add("on");
  clearTimeout(missionTick.t);
  missionTick.t = setTimeout(() => pop.classList.remove("on"), 3500);
  sfx("kill"); vib([30, 40, 30]);
}
/** วาดรายการภารกิจ (tally = ผลรอบที่กำลังเล่น ถ้ามี) */
function renderMissions(list, tally, fresh = []) {
  const st = mState();
  list.replaceChildren(...missionsFor(st.date).map((m) => {
    const v = st.done.includes(m.id) ? m.goal : progressOf(m, st, tally);
    const li = document.createElement("li");
    li.className = `t${m.tier}${st.done.includes(m.id) ? " done" : ""}${fresh.includes(m.id) ? " fresh" : ""}`;
    li.innerHTML = '<span class="tier"></span><span class="txt"></span><span class="val"></span><span class="bar"><i></i></span>';
    li.children[0].textContent = `${TIER_NAME[m.tier]} ${STARS[m.tier]}⭐`;
    li.children[1].textContent = m.text;
    li.children[2].textContent = st.done.includes(m.id) ? "✓ สำเร็จ" : progressText(m, v);
    li.children[3].firstChild.style.width = `${(v / m.goal) * 100}%`;
    return li;
  }));
}
function missionSummary() {
  const st = mState();
  return `${st.done.length}/3 สำเร็จ · ⭐ ${st.stars}`;
}

// ---------- ตกแต่งตัวละคร ----------
function myLook() { return sanitizeLook(settings.look, mState().stars); }
const preview = { r: null, scene: null, cam: null, mesh: null, raf: 0 };
function buildPreview() {
  const look = myLook();
  if (preview.mesh) { preview.scene.remove(preview.mesh.root); disposeScene(preview.mesh.root); }
  const m = makeActorMesh(findLook("shirt", look.shirt).color, true, look);
  m.gun.visible = false;
  m.chute.visible = true; m.chute.scale.setScalar(0.34); m.chute.position.y = 2.75;
  m.armL.rotation.z = -0.5; m.armR.rotation.z = 0.5; // จับสายร่ม
  preview.scene.add(m.root);
  preview.mesh = m;
}
function startPreview() {
  const cv = $("#lookCanvas");
  if (!preview.r) {
    try {
      preview.r = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true });
    } catch { cv.hidden = true; return; } // เครื่องที่เปิด 3D เพิ่มไม่ได้: ยังเลือกของได้ตามปกติ
    preview.r.outputColorSpace = THREE.SRGBColorSpace;
    preview.r.setPixelRatio(Math.min(2, devicePixelRatio || 1));
    preview.scene = new THREE.Scene();
    preview.scene.add(new THREE.HemisphereLight(0xffffff, 0x5a6a55, 1.7));
    const sun = new THREE.DirectionalLight(0xffffff, 1.3); sun.position.set(3, 5, 4); preview.scene.add(sun);
    preview.cam = new THREE.PerspectiveCamera(35, 1, 0.1, 50);
    preview.cam.position.set(0, 2.0, 6.6); preview.cam.lookAt(0, 1.85, 0);
  }
  const w = cv.clientWidth || 180, h = cv.clientHeight || 220;
  preview.r.setSize(w, h, false);
  preview.cam.aspect = w / h; preview.cam.updateProjectionMatrix();
  buildPreview();
  cancelAnimationFrame(preview.raf);
  const loop = (t) => {
    if ($("#title [data-view=look]").hidden || $("#title").hidden) return;
    preview.mesh.root.rotation.y = t / 1800; // หมุนช้าๆ ให้เห็นรอบตัว
    preview.r.render(preview.scene, preview.cam);
    preview.raf = requestAnimationFrame(loop);
  };
  preview.raf = requestAnimationFrame(loop);
}
function renderLook() {
  const stars = mState().stars, look = myLook();
  for (const row of document.querySelectorAll(".look-row")) {
    const kind = row.dataset.kind;
    row.querySelector(".chips").replaceChildren(...LOOKS[kind].map((it) => {
      const b = document.createElement("button");
      const open = isUnlocked(it, stars);
      b.className = `chip${look[kind] === it.id ? " on" : ""}${open ? "" : " locked"}`;
      b.title = open ? it.name : `${it.name} — ปลดล็อกเมื่อมีดาว ${it.stars}`;
      b.setAttribute("aria-label", b.title);
      if (kind === "shirt") { b.classList.add("swatch"); b.style.setProperty("--c", `#${it.color.toString(16).padStart(6, "0")}`); }
      b.textContent = open ? (kind === "shirt" ? "" : it.name) : kind === "shirt" ? `🔒${it.stars}⭐` : `🔒 ${it.name} ${it.stars}⭐`;
      b.disabled = !open;
      b.addEventListener("click", () => {
        settings.look = { ...look, [kind]: it.id }; saveSettings();
        renderLook(); if (preview.scene) buildPreview();
      });
      return b;
    }));
  }
  $("#lookName").textContent = LOOK_KINDS.map((k) => `${KIND_NAME[k]}: ${findLook(k, look[k]).name}`).join(" · ");
  const nx = nextUnlock(stars);
  $("#lookInfo").textContent = `ดาวสะสม ⭐ ${stars} (ได้จากภารกิจรายวัน) · ${nx ? `ชิ้นต่อไป: ${nx.name} (${KIND_NAME[nx.kind]}) ที่ ⭐ ${nx.stars}` : "ปลดล็อกครบทุกชิ้นแล้ว!"}`;
}

function renderSettings() {
  for (const b of document.querySelectorAll("[data-diff]")) b.classList.toggle("on", b.dataset.diff === settings.diff);
  for (const b of document.querySelectorAll("[data-q]")) b.classList.toggle("on", b.dataset.q === settings.quality);
  $("#soundBtn").textContent = settings.sound ? "🔊 เสียงเปิด" : "🔇 เสียงปิด";
  $("#vibBtn").hidden = !canVibrate;
  $("#vibBtn").textContent = settings.vibrate ? "📳 สั่นเปิด" : "📴 สั่นปิด";
  const st = settings.stats;
  $("#statsLine").textContent = st.games ? "สถิติเก็บไว้ในเครื่องนี้เท่านั้น" : "ยังไม่มีสถิติ — เล่นรอบแรกเลย!";
  const d = today(), best = st.daily[d];
  $("#dailyLabel").textContent = `เกาะประจำวัน #${dailySeed(d)}`;
  $("#menuInfo").textContent = `บอทระดับ${DIFFICULTY[settings.diff].name} · ${settings.sound ? "เสียงเปิด" : "เสียงปิด"} · ปรับได้ที่ "ตั้งค่า"`;
  const cells = [[st.games, "รอบที่เล่น"], [st.wins, "ชนะ"], [st.kills, "ล้มรวม"], [st.bestRank ? `#${st.bestRank}` : "-", "อันดับดีสุด"], [st.bestKills, "ล้มมากสุด/รอบ"], [fmtTime(st.time), "เวลาเล่นรวม"]];
  $("#statGrid").replaceChildren(...cells.map(([v, k]) => { const el = document.createElement("div"); el.innerHTML = "<b></b><span></span>"; el.firstChild.textContent = v; el.lastChild.textContent = k; return el; }));
  if (dailyKind.date !== d) { dailyKind.date = d; dailyKind.name = makeTerrain(dailySeed(d)).name; }
  $("#dailyNote").textContent = best ? `${dailyKind.name} · วันนี้ทำได้ดีสุด #${best.rank}` : dailyKind.name;
  $("#pMissionCount").textContent = missionSummary();
  $("#missionCount").textContent = `${mState().done.length}/3`;
  $("#lookCount").textContent = `⭐ ${mState().stars}`;
  renderMissions($("#missionList"), null);
  if (G && running) renderMissions($("#pauseMissions"), G.over ? null : G.tally);
  const left = msToReset(), h = Math.floor(left / 3600e3), mi = Math.floor((left % 3600e3) / 60e3);
  $("#missionInfo").textContent = `ดาวสะสม ⭐ ${mState().stars} · ภารกิจใหม่ในอีก ${h} ชม. ${mi} นาที (เที่ยงคืนเวลาไทย) · ทุกคนได้ภารกิจเดียวกัน`;
}
for (const b of document.querySelectorAll("[data-q]")) {
  b.addEventListener("click", () => { settings.quality = b.dataset.q; saveSettings(); renderSettings(); });
}
$("#vibBtn").addEventListener("click", () => { settings.vibrate = !settings.vibrate; saveSettings(); renderSettings(); vib(30); });
$("#coachReset").addEventListener("click", () => { settings.coach = []; saveSettings(); $("#coachReset").textContent = "จะสอนใหม่ในรอบหน้า ✓"; });
$("#fsBtn").addEventListener("click", () => {
  document.documentElement.requestFullscreen?.().then(() => screen.orientation?.lock?.("landscape")).catch(() => {});
});
for (const b of document.querySelectorAll("[data-diff]")) {
  b.addEventListener("click", () => { settings.diff = b.dataset.diff; saveSettings(); renderSettings(); });
}
$("#soundBtn").addEventListener("click", () => {
  settings.sound = !settings.sound; setSound(settings.sound); saveSettings(); renderSettings();
  if (settings.sound) { initSound(); sfx("pickup"); }
});
renderSettings();

// ฉากหลังหน้าแรก: เกาะหมุนช้าๆ
newMatch(1 + Math.floor(Math.random() * 99999));
G.zoneWall.visible = false;

// ใช้เฉพาะการทดสอบอัตโนมัติ (?test=1): เร่งเวลาเกม
if (new URLSearchParams(location.search).has("test")) {
  window.__skyCam = cam; window.__skyCamera = camera;
  window.__skyFast = (sec) => { for (let i = 0; i < sec * 20 && running && !G.over; i++) step(0.05); return G.t; };
}
requestAnimationFrame(frame);
