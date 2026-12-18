// สมองบอทของ SKYDROP: ตัดสินใจล้วนๆ (ไม่มี DOM/Three.js) เกมเป็นผู้เดิน เล็ง และยิงตามที่บอทสั่ง
import { WEAPONS, lootValue, isDry, otherReady } from "./rules.js";

/** ฝีมือบอท: react = วินาทีก่อนยิงนัดแรก, err = องศาเล็งพลาด, burst = วินาทีที่กดยิงต่อเนื่อง */
export const SKILLS = [
  { react: [0.7, 1.1], err: 4.2, burst: [0.4, 0.8], pause: [0.5, 0.9], dmg: 0.6 },
  { react: [0.5, 0.85], err: 3.2, burst: [0.5, 1.0], pause: [0.4, 0.7], dmg: 0.7 },
  { react: [0.4, 0.7], err: 2.4, burst: [0.6, 1.2], pause: [0.3, 0.6], dmg: 0.8 },
];

/** ระดับความยาก: สัดส่วนฝีมือบอท (ระดับ 0/1/2) และตัวคูณดาเมจ */
export const DIFFICULTY = {
  easy: { name: "ง่าย", mix: [0.7, 0.3, 0], dmg: 0.75 },
  normal: { name: "ปกติ", mix: [0.37, 0.42, 0.21], dmg: 1 },
  hard: { name: "ยาก", mix: [0.1, 0.4, 0.5], dmg: 1.25 },
};

/** ฝีมือของบอทลำดับที่ i (0..n-1) ตามระดับความยาก (กระจายตามสัดส่วนแบบคงที่) */
export function skillFor(i, n, diff = "normal") {
  const mix = (DIFFICULTY[diff] ?? DIFFICULTY.normal).mix;
  const k = (i + 0.5) / n;
  return k < mix[0] ? 0 : k < mix[0] + mix[1] ? 1 : 2;
}

const between = (r, [a, b]) => a + r() * (b - a);
const dist2 = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

export function newBrain(r, skill = 1, diff = "normal") {
  return {
    skill: SKILLS[skill],
    dmg: SKILLS[skill].dmg * (DIFFICULTY[diff] ?? DIFFICULTY.normal).dmg,
    crouchy: skill === 2 ? 0.5 : skill === 1 ? 0.25 : 0, // โอกาสหมอบยิง
    mode: "loot",
    seenId: null, reactAt: 0,
    burstUntil: 0, pauseUntil: 0,
    strafe: r() < 0.5 ? 1 : -1, strafeAt: 0,
    wander: null, wanderAt: 0,
    zonePhase: -1, zonePt: null,
    lastPos: null, stuckAt: 0, dodge: null,
  };
}

/**
 * เลือกจุดกระโดดร่ม: หมู่บ้านหรือที่โล่งใกล้เส้นทางเครื่องบิน
 * คืน { x, z, exit } exit = สัดส่วนบนเส้นทาง (0..1) ที่ควรกระโดด
 */
export function chooseDrop(world, r) {
  const { from, to } = world.plane;
  const len = Math.hypot(to.x - from.x, to.z - from.z);
  const ux = (to.x - from.x) / len, uz = (to.z - from.z) / len;
  let spot;
  if (world.places.length && r() < 0.45) {
    const p = world.places[Math.floor(r() * world.places.length)];
    spot = { x: p.x + (r() - 0.5) * 40, z: p.z + (r() - 0.5) * 40 };
  } else {
    for (let i = 0; i < 40 && !spot; i++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 130;
      const q = { x: Math.cos(a) * d, z: Math.sin(a) * d };
      if (world.heightAt(q.x, q.z) > 1.5) spot = q;
    }
    spot ??= { x: 0, z: 0 };
  }
  // จุดบนเส้นทางที่ใกล้เป้าหมายที่สุด แล้วกระโดดก่อนถึงเล็กน้อย
  const along = (spot.x - from.x) * ux + (spot.z - from.z) * uz;
  const exit = Math.min(0.95, Math.max(0.05, (along - 25) / len));
  return { ...spot, exit };
}

/** ปืนนี้เหมาะกับระยะนี้แค่ไหน (มากกว่า = ดีกว่า) */
export function fitFor(weapon, dist) {
  if (weapon === "fist") return 0;
  const near = { shotgun: 5, smg: 4, pistol: 2, rifle: 2 }, mid = { smg: 4, rifle: 4, pistol: 3, shotgun: 1 }, far = { rifle: 5, smg: 2, pistol: 2, shotgun: 0 };
  return (dist < 10 ? near : dist < 28 ? mid : far)[weapon];
}

/** ระยะที่บอทอยากยิงด้วยอาวุธนี้ */
export function engageRange(weapon) {
  if (weapon === "fist") return 22;
  return Math.min(WEAPONS[weapon].max * 0.8, 85);
}
const preferRange = { fist: 1.2, pistol: 14, smg: 12, shotgun: 6, rifle: 25 };

/** ระยะที่เริ่มสู้: ถือปืนใช้ engageRange; มือเปล่าสู้เฉพาะระยะประชิด หรือเมื่อถูกคนนั้นทำร้ายเมื่อไม่นาน
 *  และถ้ามีปืนให้เก็บใกล้ๆ จะไปเก็บปืนก่อน เว้นแต่ศัตรูอยู่ติดตัว */
export function fightRange(bot, kit, arm, dry, enemy, now, loot = []) {
  if (arm !== "fist") return engageRange(arm);
  const provoked = bot.hitBy === enemy.a && now - (bot.hitAt ?? -99) < 4;
  const gunNear = loot.some(({ item, dist }) => item.kind === "weapon" && dist < 15 && lootValue(kit, item) > 0);
  if (gunNear) return provoked ? 2.2 : 1.6;
  return provoked ? 6 : dry ? 4 : 3;
}

/** จุดเดินเล่นภายในวง (ใช้วงถัดไปถ้าใกล้หด) */
function zonePoint(zone, r, heightAt, k = 0.6) {
  const c = zone.next ?? zone;
  for (let i = 0; i < 20; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * c.r * k;
    const p = { x: c.x + Math.cos(a) * d, z: c.z + Math.sin(a) * d };
    if (heightAt(p.x, p.z) > 1) return p;
  }
  return { x: c.x, z: c.z };
}

/**
 * ตัดสินใจหนึ่งรอบ
 * bot: { x, z, hp, kit, healing }
 * sense: { now, zone, enemy: { a, dist } | null (ศัตรูที่มองเห็นใกล้สุด), loot: [{ item, dist }], heightAt }
 * คืน { mode, goto: {x,z}|null, look: actor|null, fire, heal, pickup: lootId|null, run }
 */
export function decide(bot, brain, sense, r = Math.random) {
  const { now, zone, enemy, loot, heightAt } = sense;
  const out = { mode: "roam", goto: null, look: null, fire: false, heal: false, pickup: null, run: false, swap: false, crouch: false };
  const kit = bot.kit;
  const dry = isDry(kit);
  // ปืนที่ถือหมดกระสุนแต่อีกกระบอกยังมี: สลับ
  if (dry && otherReady(kit)) out.swap = true;
  else if (enemy && otherReady(kit) && now > (brain.swapAt ?? 0) && fitFor(kit.other.weapon, enemy.dist) > fitFor(kit.weapon, enemy.dist) + 1) {
    out.swap = true; brain.swapAt = now + 3;
  }
  const arm = dry ? "fist" : kit.weapon; // ปืนหมดกระสุน = สู้ระยะประชิดเหมือนมือเปล่า

  // ติดอยู่กับที่นานเกินไป: เดินหลบไปด้านข้างสักพัก
  if (brain.dodge && now < brain.dodge.until) {
    out.mode = brain.mode; out.goto = brain.dodge.to; out.run = true;
    return out;
  }

  // ต้องเข้าวง?
  const target = zone.next ?? zone;
  const dNext = Math.hypot(bot.x - target.x, bot.z - target.z);
  const dNow = Math.hypot(bot.x - zone.x, bot.z - zone.z);
  const outsideNow = dNow > zone.r * 0.97;
  const needZone = outsideNow || ((zone.state === "shrink" || zone.left < 30) && dNext > target.r * 0.8);
  if (brain.zonePhase !== zone.phase || !brain.zonePt) {
    brain.zonePhase = zone.phase;
    brain.zonePt = zonePoint(zone, r, heightAt, 0.5);
    brain.wander = null;
  }

  // ต่อสู้ — มือเปล่าจะไม่ไล่ต่อยใคร ยกเว้นถูกต่อยก่อนหรือมาประชิดตัว (ให้รีบหาปืนก่อน)
  if (enemy && enemy.dist < fightRange(bot, kit, arm, dry, enemy, now, loot) && !(outsideNow && zone.dps >= 4)) {
    out.mode = "fight";
    out.look = enemy.a;
    if (brain.seenId !== enemy.a.id) { brain.seenId = enemy.a.id; brain.reactAt = now + between(r, brain.skill.react); }
    const canShoot = arm === "fist" ? enemy.dist < 1.9 : kit.mag > 0;
    if (now >= brain.reactAt && canShoot && !bot.healing) {
      if (now >= brain.burstUntil && now >= brain.pauseUntil) {
        brain.burstUntil = now + between(r, brain.skill.burst);
        brain.pauseUntil = brain.burstUntil + between(r, brain.skill.pause);
      }
      out.fire = now < brain.burstUntil;
      if (out.fire && now > (brain.crouchUntil ?? 0) + 1 && r() < brain.crouchy * 0.3) brain.crouchUntil = now + 1.5 + r() * 1.5;
    }
    out.crouch = now < (brain.crouchUntil ?? 0) && arm !== "fist";
    // ขยับ: เข้าหา/ถอย + เดินส่ายข้าง
    const want = preferRange[arm] ?? 12;
    const dx = enemy.a.x - bot.x, dz = enemy.a.z - bot.z, d = Math.max(0.01, enemy.dist);
    const fx = dx / d, fz = dz / d;
    if (now > brain.strafeAt) { brain.strafe = -brain.strafe; brain.strafeAt = now + 0.8 + r() * 1.4; }
    const fwd = d > want * 1.4 ? 1 : d < want * 0.6 ? -0.6 : 0;
    const side = arm === "fist" ? 0 : brain.strafe;
    out.goto = { x: bot.x + (fx * fwd - fz * side) * 4, z: bot.z + (fz * fwd + fx * side) * 4 };
    out.run = arm === "fist";
    brain.mode = out.mode;
    return out;
  }
  brain.seenId = enemy ? brain.seenId : null;

  // รักษาตัว (เมื่อไม่มีศัตรูใกล้)
  if (bot.hp < 50 && kit.bandages > 0 && !(outsideNow && zone.dps * 2.5 > 6)) {
    out.mode = "heal"; out.heal = true; out.crouch = true;
    brain.mode = out.mode;
    return out;
  }

  if (needZone) {
    out.mode = "zone"; out.goto = brain.zonePt; out.run = true;
    brain.mode = out.mode;
    return out;
  }

  // เก็บของ
  let best = null, bestScore = 0;
  for (const { item, dist } of loot) {
    const v = lootValue(kit, item);
    if (!v || dist > (dry ? 80 : 45)) continue;
    const s = v / (6 + dist);
    if (s > bestScore) { bestScore = s; best = { item, dist }; }
  }
  if (best) {
    out.mode = "loot"; out.goto = { x: best.item.x, z: best.item.z };
    if (best.dist < 1.7) out.pickup = best.item.id;
    brain.mode = out.mode;
    return out;
  }

  // เดินเล่นในวง
  if (!brain.wander || now > brain.wanderAt || dist2(bot, brain.wander) < 2) {
    brain.wander = zonePoint(zone, r, heightAt, 0.7);
    brain.wanderAt = now + 12 + r() * 10;
  }
  out.mode = "roam"; out.goto = brain.wander;
  brain.mode = out.mode;
  return out;
}

/** ตรวจว่าบอทติด (เดินแทบไม่ขยับ) ถ้าติดให้เลือกทางหลบ */
export function checkStuck(bot, brain, now, wanted, r = Math.random) {
  if (!wanted) { brain.lastPos = null; return; }
  if (!brain.lastPos) { brain.lastPos = { x: bot.x, z: bot.z, t: now }; return; }
  if (now - brain.lastPos.t < 1.2) return;
  const moved = Math.hypot(bot.x - brain.lastPos.x, bot.z - brain.lastPos.z);
  if (moved < 0.8) {
    const a = r() * Math.PI * 2;
    brain.dodge = { to: { x: bot.x + Math.cos(a) * 6, z: bot.z + Math.sin(a) * 6 }, until: now + 1.2 };
    brain.wander = null;
  }
  brain.lastPos = { x: bot.x, z: bot.z, t: now };
}

/** มุมเล็งพลาด (องศา) ตามฝีมือ ระยะ และการเคลื่อนที่ของเป้า */
export function aimError(brain, dist, targetMoving) {
  return brain.skill.err * (1 + dist / 60) * (targetMoving ? 1.35 : 1);
}
