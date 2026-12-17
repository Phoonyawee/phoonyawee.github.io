// ด่านของเกม: สร้างจากการ "หั่น" ท้ายรถเป็นกล่องแบบสุ่มที่กำหนดค่าตั้งต้นไว้ (ด่านเดิมได้กล่องเดิมทุกครั้ง)
// เพราะหั่นจากพื้นที่จริง จึงมีวิธีจัดที่ใส่ได้ครบ 100% อย่างน้อยหนึ่งแบบเสมอ (เก็บไว้ใน solution ใช้ทดสอบ ไม่แสดงให้ผู้เล่น)
// การหั่นแบบนี้ทำให้ทุกกล่องในเฉลยมีของรองรับเต็มฐาน จึงผ่านกติกาการวางของเกมด้วย
import { productFor } from "./catalog.js";

/** ตัวสุ่มที่กำหนดค่าตั้งต้นได้ (mulberry32) */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * หั่นพื้นที่ L x W x H เป็นกล่อง ด้านละ minSide-maxSide ช่อง
 * คืน [{ x, y, z, size:[dx,dy,dz] }] เรียงจากล่างขึ้นบน
 */
export function partition({ L, W, H }, { seed, minSide = 2, maxSide = 5, keep = 0.35 }) {
  const r = rng(seed);
  const out = [];
  const split = (x, y, z, d) => {
    const fits = d.every((n) => n <= maxSide);
    const can = [0, 1, 2].filter((a) => d[a] >= 2 * minSide);
    if (!can.length || (fits && r() < keep)) {
      if (!fits) throw new Error(`หั่นไม่ได้: ด้าน ${d} ยาวเกิน ${maxSide} แต่สั้นกว่า ${2 * minSide}`);
      out.push({ x, y, z, size: d });
      return;
    }
    // หั่นด้านที่ยาวเกินก่อน ไม่งั้นสุ่ม
    const over = can.filter((a) => d[a] > maxSide);
    const pool = over.length ? over : can;
    const a = pool[Math.floor(r() * pool.length)];
    const cut = minSide + Math.floor(r() * (d[a] - 2 * minSide + 1));
    const d1 = [...d], d2 = [...d];
    d1[a] = cut; d2[a] = d[a] - cut;
    const o = [x, y, z];
    o[a] += cut;
    split(x, y, z, d1);
    split(o[0], o[1], o[2], d2);
  };
  split(0, 0, 0, [L, H, W]); // ลำดับแกน x (ยาว), y (สูง), z (กว้าง) ตรงกับ dims ของเกม
  return out.sort((p, q) => p.y - q.y || p.x - q.x || p.z - q.z);
}

/** สร้างด่านจากค่าตั้ง: กล่องเรียงลำดับใหม่แบบสุ่ม (ไม่ให้ลำดับในรายการบอกเฉลย) */
export function buildLevel(def) {
  const parts = partition(def.bay, def);
  const r = rng(def.seed * 7 + 1);
  const order = parts.map((p, i) => ({ p, k: r() })).sort((a, b) => a.k - b.k).map((x) => x.p);
  const boxes = order.map((p, i) => {
    // ขนาดกล่องเก็บแบบ "ยาว ≥ กว้าง ≥ สูง" (ผู้เล่นหมุน/พลิกเอง)
    const size = [...p.size].sort((a, b) => b - a);
    return { id: `B${String(i + 1).padStart(2, "0")}`, size, product: productFor(size) };
  });
  const solution = order.map((p, i) => ({ id: boxes[i].id, x: p.x, y: p.y, z: p.z, dims: p.size })).sort((a, b) => a.y - b.y);
  return { id: def.id, name: def.name, intro: def.intro, bay: { ...def.bay }, boxes, solution };
}

/** ด่าน 1-5 (ยิ่งด่านหลัง รถใหญ่ขึ้น กล่องมากขึ้น และขนาดหลากหลายขึ้น) */
export const LEVEL_DEFS = [
  { id: 1, name: "ซ้อมมือ: กระบะเล็ก", intro: "กล่องน้อย ขนาดคล้ายกัน ลองวาง หมุน และซ้อนให้ครบ", bay: { L: 8, W: 6, H: 4 }, seed: 8, minSide: 2, maxSide: 4, keep: 0.75 },
  { id: 2, name: "รอบเช้า: ร้านกาแฟ", intro: "บางกล่องต้องหมุนก่อนถึงจะลงพอดี", bay: { L: 10, W: 6, H: 5 }, seed: 38, minSide: 2, maxSide: 5, keep: 0.7 },
  { id: 3, name: "ของแห้งล็อตใหญ่", intro: "มีกล่องยาวและกล่องแบน ลองพลิกตะแคงดู", bay: { L: 12, W: 8, H: 6 }, seed: 5, minSide: 2, maxSide: 6, keep: 0.65 },
  { id: 4, name: "รถตู้เย็นเต็มคัน", intro: "กล่องเล็กใหญ่ปนกัน วางกล่องใหญ่ก่อนมักง่ายกว่า", bay: { L: 14, W: 8, H: 7 }, seed: 106, minSide: 2, maxSide: 6, keep: 0.6 },
  { id: 5, name: "รถ 6 ล้อ รอบบ่าย", intro: "ด่านใหญ่สุด ใส่ได้ครบทุกกล่องถ้าจัดดีพอ", bay: { L: 18, W: 10, H: 8 }, seed: 32, minSide: 2, maxSide: 7, keep: 0.6 },
];
export const LEVELS = LEVEL_DEFS.map(buildLevel);
export const levelById = (id) => LEVELS.find((l) => l.id === Number(id)) ?? null;
