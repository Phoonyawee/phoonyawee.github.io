// กติกาของ SKYDROP: อาวุธ ดาเมจ ไอเท็ม วงปลอดภัย และอันดับ (ไม่มี DOM ทดสอบได้ใน Node)
import { rng } from "./world.js";

/** อาวุธ (ออกแบบเอง ไม่อิงยี่ห้อจริง) rpm = นัดต่อนาที, spread = องศาความกระจาย, range = ระยะที่ดาเมจเริ่มลด */
export const WEAPONS = {
  fist: { name: "หมัด", dmg: 12, rpm: 120, auto: false, mag: Infinity, ammo: null, spread: 0, range: 1.8, reload: 0, pellets: 1, max: 1.8 },
  pistol: { name: "Sparrow P1", short: "ปืนพก", dmg: 19, rpm: 320, auto: false, mag: 12, ammo: "light", spread: 1.6, range: 35, reload: 1.3, pellets: 1, max: 90 },
  smg: { name: "Hornet S9", short: "ปืนกลเบา", dmg: 13, rpm: 780, auto: true, mag: 30, ammo: "light", spread: 3.2, range: 28, reload: 1.9, pellets: 1, max: 80 },
  rifle: { name: "Falcon R5", short: "ไรเฟิล", dmg: 23, rpm: 540, auto: true, mag: 30, ammo: "heavy", spread: 1.5, range: 70, reload: 2.3, pellets: 1, max: 160 },
  shotgun: { name: "Badger 12", short: "ลูกซอง", dmg: 11, rpm: 75, auto: false, mag: 5, ammo: "shell", spread: 7, range: 12, reload: 2.6, pellets: 8, max: 40 },
};
export const AMMO_NAMES = { light: "กระสุนเบา", heavy: "กระสุนหนัก", shell: "กระสุนลูกซอง" };
export const HEADSHOT = 1.7;
export const MAX_HP = 100;
export const MAX_ARMOR = 100;
export const ARMOR_SHARE = 0.6; // เกราะรับดาเมจ 60% จนกว่าเกราะจะหมด
export const BANDAGE = { heal: 25, max: 100, time: 2.5 };

/** ดาเมจตามระยะ: เต็มจนถึง range แล้วลดลงเหลือ 50% ที่ระยะ max (เกิน max ไม่โดน) */
export function damageAt(weapon, dist, head = false) {
  const w = WEAPONS[weapon];
  if (dist > w.max) return 0;
  const k = dist <= w.range ? 1 : 1 - 0.5 * Math.min(1, (dist - w.range) / Math.max(1, w.max - w.range));
  return Math.round(w.dmg * k * (head ? HEADSHOT : 1) * 10) / 10;
}

/** ใส่ดาเมจให้ตัวละคร (เกราะรับส่วนหนึ่ง) คืน { hp, armor, dead } ใหม่ */
export function applyDamage({ hp, armor }, dmg) {
  const toArmor = Math.min(armor, dmg * ARMOR_SHARE);
  const nhp = Math.max(0, hp - (dmg - toArmor));
  return { hp: Math.round(nhp * 10) / 10, armor: Math.round((armor - toArmor) * 10) / 10, dead: nhp <= 0 };
}

/** ทิศยิงแบบกระจาย: สุ่มมุมภายในกรวย spread องศา รอบทิศ d (ต้องยาว 1) */
export function spreadDir(d, spreadDeg, r = Math.random) {
  if (!spreadDeg) return { ...d };
  const ang = (spreadDeg * Math.PI) / 180 * Math.sqrt(r()), rot = r() * Math.PI * 2;
  // แกนตั้งฉากสองแกนของ d
  const up = Math.abs(d.y) < 0.95 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  let ax = d.y * up.z - d.z * up.y, ay = d.z * up.x - d.x * up.z, az = d.x * up.y - d.y * up.x;
  const al = Math.hypot(ax, ay, az); ax /= al; ay /= al; az /= al;
  const bx = d.y * az - d.z * ay, by = d.z * ax - d.x * az, bz = d.x * ay - d.y * ax;
  const s = Math.sin(ang), c = Math.cos(ang);
  const ox = Math.cos(rot) * s, oy = Math.sin(rot) * s;
  const x = d.x * c + ax * ox + bx * oy, y = d.y * c + ay * ox + by * oy, z = d.z * c + az * ox + bz * oy;
  const l = Math.hypot(x, y, z);
  return { x: x / l, y: y / l, z: z / l };
}

// ---------- วงปลอดภัย ----------
/** ตารางเวลาวง (วินาที): รอ -> หด เรื่อยๆ ดาเมจต่อวินาทีนอกวงเพิ่มขึ้นทุกรอบ */
export const ZONE_PHASES = [
  { wait: 70, shrink: 40, ratio: 0.6, dps: 1 },
  { wait: 50, shrink: 35, ratio: 0.55, dps: 2 },
  { wait: 40, shrink: 30, ratio: 0.5, dps: 4 },
  { wait: 30, shrink: 25, ratio: 0.45, dps: 7 },
  { wait: 20, shrink: 25, ratio: 0, dps: 11 },
];

/**
 * สร้างลำดับวงทั้งหมดล่วงหน้าจากเลขสุ่ม: วงถัดไปอยู่ภายในวงก่อนเสมอ และศูนย์กลางอยู่บนบก
 * คืน [{ x, z, r }] ตัวแรก = วงเริ่ม (ครอบทั้งเกาะ)
 */
export function makeCircles(seed, heightAt, startR = 175) {
  const r = rng(seed * 31 + 5);
  const out = [{ x: 0, z: 0, r: startR }];
  for (const ph of ZONE_PHASES) {
    const prev = out.at(-1);
    const nr = prev.r * ph.ratio;
    let c = null;
    for (let i = 0; i < 60 && !c; i++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * (prev.r - nr);
      const p = { x: prev.x + Math.cos(a) * d, z: prev.z + Math.sin(a) * d, r: nr };
      if (nr === 0 || heightAt(p.x, p.z) > 1) c = p;
    }
    out.push(c ?? { x: prev.x, z: prev.z, r: nr });
  }
  return out;
}

/** สถานะวงที่เวลา t (วินาทีนับจากเริ่มวงแรก) คืน { x, z, r, next, phase, state, left, dps } */
export function zoneAt(circles, t) {
  let start = 0;
  for (let i = 0; i < ZONE_PHASES.length; i++) {
    const ph = ZONE_PHASES[i], a = circles[i], b = circles[i + 1];
    if (t < start + ph.wait) return { ...a, next: b, phase: i, state: "wait", left: start + ph.wait - t, dps: ph.dps };
    if (t < start + ph.wait + ph.shrink) {
      const k = (t - start - ph.wait) / ph.shrink;
      return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, r: a.r + (b.r - a.r) * k, next: b, phase: i, state: "shrink", left: start + ph.wait + ph.shrink - t, dps: ph.dps };
    }
    start += ph.wait + ph.shrink;
  }
  const last = circles.at(-1);
  return { ...last, next: last, phase: ZONE_PHASES.length, state: "closed", left: 0, dps: ZONE_PHASES.at(-1).dps };
}
export const ZONE_TOTAL = ZONE_PHASES.reduce((s, p) => s + p.wait + p.shrink, 0);
export const outside = (z, x, zz) => Math.hypot(x - z.x, zz - z.z) > z.r;

// ---------- กระเป๋าและการเก็บของ ----------
export const newKit = () => ({ weapon: "fist", mag: 0, ammo: { light: 0, heavy: 0, shell: 0 }, bandages: 0, armor: 0, hp: MAX_HP });

/**
 * เก็บของ: คืน { kit, drop } drop = ของที่ทิ้งลงพื้นแทน (เช่น อาวุธเดิมเมื่อเก็บอาวุธใหม่) หรือ null
 * อาวุธใหม่มาพร้อมกระสุนในแม็ก + กระสุนสำรองตาม amount
 */
export function pickUp(kit, item) {
  const k = { ...kit, ammo: { ...kit.ammo } };
  let drop = null;
  if (item.kind === "weapon") {
    if (k.weapon !== "fist") {
      const old = WEAPONS[k.weapon];
      drop = { kind: "weapon", weapon: k.weapon, ammo: old.ammo, amount: k.mag };
    }
    const w = WEAPONS[item.weapon];
    k.weapon = item.weapon;
    k.ammo[w.ammo] += item.amount ?? 0;
    const load = Math.min(w.mag, k.ammo[w.ammo]);
    k.mag = load; k.ammo[w.ammo] -= load;
  } else if (item.kind === "ammo") {
    k.ammo[item.ammo] += item.amount;
  } else if (item.kind === "bandage") {
    k.bandages += item.amount;
  } else if (item.kind === "vest") {
    if (k.armor >= item.amount) return { kit, drop: null, useless: true };
    k.armor = Math.min(MAX_ARMOR, Math.max(k.armor, item.amount));
  }
  return { kit: k, drop, useless: false };
}

/** เติมกระสุน: คืน kit ใหม่ หรือ null ถ้าเติมไม่ได้ */
export function reload(kit) {
  const w = WEAPONS[kit.weapon];
  if (!w.ammo || kit.mag >= w.mag || !kit.ammo[w.ammo]) return null;
  const n = Math.min(w.mag - kit.mag, kit.ammo[w.ammo]);
  return { ...kit, mag: kit.mag + n, ammo: { ...kit.ammo, [w.ammo]: kit.ammo[w.ammo] - n } };
}

/** ของที่หล่นเมื่อแพ้: อาวุธ กระสุน ผ้าพันแผล เกราะ (ถ้ามี) */
export function dropsOf(kit) {
  const out = [];
  if (kit.weapon !== "fist") out.push({ kind: "weapon", weapon: kit.weapon, ammo: WEAPONS[kit.weapon].ammo, amount: kit.mag });
  for (const [ammo, n] of Object.entries(kit.ammo)) if (n > 0) out.push({ kind: "ammo", ammo, amount: n });
  if (kit.bandages) out.push({ kind: "bandage", amount: kit.bandages });
  if (kit.armor >= 20) out.push({ kind: "vest", amount: Math.round(kit.armor) });
  return out;
}

export function lootLabel(item) {
  if (item.kind === "weapon") return `${WEAPONS[item.weapon].short} ${WEAPONS[item.weapon].name}`;
  if (item.kind === "ammo") return `${AMMO_NAMES[item.ammo]} ×${item.amount}`;
  if (item.kind === "bandage") return `ผ้าพันแผล ×${item.amount}`;
  return `เสื้อเกราะ ${item.amount}`;
}

/** ปืนที่ไม่เหลือกระสุนเลย (ทั้งในแม็กและสำรอง) ใช้ได้แค่ตีระยะประชิด */
export const isDry = (kit) => kit.weapon !== "fist" && kit.mag <= 0 && !kit.ammo[WEAPONS[kit.weapon].ammo];

/** ค่าความน่าสนใจของของ (บอทใช้เลือกของ) */
export function lootValue(kit, item) {
  const dry = isDry(kit);
  if (item.kind === "weapon") {
    const rank = { fist: 0, pistol: 1, shotgun: 2, smg: 3, rifle: 4 };
    if (dry && item.amount > 0 && item.weapon !== kit.weapon) return 9 + rank[item.weapon];
    return rank[item.weapon] > rank[kit.weapon] ? 10 + rank[item.weapon] : 0;
  }
  if (item.kind === "ammo") {
    if (WEAPONS[kit.weapon].ammo !== item.ammo) return 0;
    return dry ? 14 : kit.ammo[item.ammo] < 60 ? 6 : 0;
  }
  if (item.kind === "bandage") return kit.bandages < 4 ? 4 : 0;
  return kit.armor < item.amount ? 7 : 0;
}

// ---------- ชื่อผู้เล่นสมมติและผลจบ ----------
const NAMES = ["ตะวัน", "พายุ", "ฟ้าใส", "ข้าวหอม", "นกฮูก", "ลมหนาว", "มะนาว", "จิ้งจอก", "เมฆขาว", "ทะเลสาบ", "หินผา", "ใบเตย",
  "สายฟ้า", "กระต่าย", "ดาวเหนือ", "ทานตะวัน", "หมีขั้วโลก", "เหยี่ยว", "ปลาวาฬ", "ต้นกล้า", "แมวป่า", "เกาะกลาง"];
export function botNames(seed, n) {
  const r = rng(seed * 7 + 3);
  const pool = [...NAMES];
  return Array.from({ length: n }, (_, i) => {
    const name = pool.splice(Math.floor(r() * pool.length), 1)[0] ?? `ผู้เล่น${i}`;
    return `${name}${String(Math.floor(r() * 90) + 10)}`;
  });
}

export const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
