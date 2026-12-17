// ด่านของเกม: สร้างจากการ "หั่น" ท้ายรถเป็นกล่องแบบสุ่มที่กำหนดค่าตั้งต้นไว้ (ด่านเดิมได้กล่องเดิมทุกครั้ง)
// เพราะหั่นจากพื้นที่จริง จึงมีวิธีจัดที่ใส่ได้ครบ 100% อย่างน้อยหนึ่งแบบเสมอ (เก็บไว้ใน solution ใช้ทดสอบ ไม่แสดงให้ผู้เล่น)
// การหั่นแบบนี้ทำให้ทุกกล่องในเฉลยมีของรองรับเต็มฐาน จึงผ่านกติกาการวางของเกมด้วย
import { productFor } from "./catalog.js";
import { blocks } from "./game.js";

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

/**
 * แบ่งจุดส่งจากเฉลย: เรียงลำดับ "หยิบลงได้" (ไม่มีกล่องอื่นขวาง) แล้วแบ่งเป็น stops กลุ่มเท่าๆ กัน
 * จุดส่งที่ 1 = หยิบลงก่อน ดังนั้นกล่องที่ขวางกล่องจุด n จะอยู่จุด ≤ n เสมอ (เฉลยจึงผ่านกติกาจุดส่ง)
 */
export function assignStops(solution, stops) {
  const left = new Set(solution.map((s) => s.id));
  const byId = new Map(solution.map((s) => [s.id, s]));
  const order = [];
  while (left.size) {
    const free = [...left].map((id) => byId.get(id)).filter((a) => ![...left].some((id) => id !== a.id && blocks(byId.get(id), a)));
    if (!free.length) throw new Error("แบ่งจุดส่งไม่ได้: กล่องขวางกันเป็นวง");
    // หยิบกล่องที่ใกล้ประตูที่สุดก่อน แล้วกล่องที่อยู่สูงกว่า
    free.sort((a, b) => b.x + b.dims[0] - (a.x + a.dims[0]) || b.y - a.y || a.z - b.z);
    order.push(free[0].id);
    left.delete(free[0].id);
  }
  const stopOf = {};
  order.forEach((id, i) => { stopOf[id] = Math.floor((i * stops) / order.length) + 1; });
  return stopOf;
}

/**
 * สร้างด่านจากค่าตั้ง: กล่องเรียงลำดับใหม่แบบสุ่ม (ไม่ให้ลำดับในรายการบอกเฉลย)
 * rules: upright = จำนวนกล่องของเหลว (ต้องตั้งตามท่าในเฉลย), fragile = จำนวนกล่องแตกง่าย (เลือกจากกล่องที่ชิดหลังคาในเฉลย ไม่มีอะไรทับ),
 *        stops = จำนวนจุดส่ง
 */
export function buildLevel(def) {
  const parts = partition(def.bay, def);
  const r = rng(def.seed * 7 + 1);
  const order = parts.map((p) => ({ p, k: r() })).sort((a, b) => a.k - b.k).map((x) => x.p);
  const rules = def.rules ?? {};
  const ids = order.map((_, i) => `B${String(i + 1).padStart(2, "0")}`);
  const solution = order.map((p, i) => ({ id: ids[i], x: p.x, y: p.y, z: p.z, dims: p.size }));
  // แตกง่าย: ชิดหลังคา (ไม่มีอะไรทับ) สุ่มเลือก
  const pick = (list, n) => list.map((s) => ({ s, k: r() })).sort((a, b) => a.k - b.k).slice(0, n).map((x) => x.s.id);
  const fragile = new Set(pick(solution.filter((s) => s.y + s.dims[1] === def.bay.H), rules.fragile ?? 0));
  // ของเหลว: เลือกกล่องที่ตั้งสูงในเฉลยก่อน (ด้านสูงไม่ใช่ด้านสั้นสุด) ให้ดูเป็นขวด/แกลลอน
  const tall = solution.filter((s) => !fragile.has(s.id)).map((s) => ({ s, k: r() + (s.dims[1] > Math.min(...s.dims) ? 1 : 0) }));
  const upright = new Set(tall.sort((a, b) => b.k - a.k).slice(0, rules.upright ?? 0).map((x) => x.s.id));
  const stopOf = rules.stops ? assignStops(solution, rules.stops) : {};
  const boxes = order.map((p, i) => {
    const id = ids[i];
    // ขนาดกล่องเก็บแบบ "ยาว ≥ กว้าง ≥ สูง" (ผู้เล่นหมุน/พลิกเอง)
    const size = [...p.size].sort((a, b) => b - a);
    const kind = fragile.has(id) ? "fragile" : upright.has(id) ? "liquid" : "dry";
    const box = { id, size, product: productFor(size, kind) };
    if (upright.has(id)) box.up = p.size[1];
    if (fragile.has(id)) box.fragile = true;
    if (stopOf[id]) box.stop = stopOf[id];
    return box;
  });
  solution.sort((a, b) => a.y - b.y);
  return { id: def.id, name: def.name, intro: def.intro, rules: { upright: 0, fragile: 0, stops: 0, ...rules }, bay: { ...def.bay }, boxes, solution };
}

/** ด่าน 1-5 (ยิ่งด่านหลัง รถใหญ่ขึ้น กล่องมากขึ้น และกติกาเพิ่มขึ้นทีละอย่าง) */
export const LEVEL_DEFS = [
  { id: 1, name: "ซ้อมมือ: กระบะเล็ก", intro: "กล่องน้อย ขนาดคล้ายกัน ลองวาง หมุน และซ้อนให้ครบ", bay: { L: 8, W: 6, H: 4 }, seed: 8, minSide: 2, maxSide: 4, keep: 0.75 },
  { id: 2, name: "รอบเช้า: ร้านกาแฟ", intro: "มีของเหลว (ป้าย ↑) ต้องตั้งขึ้น หมุนได้แต่ห้ามพลิกตะแคง", bay: { L: 10, W: 6, H: 5 }, seed: 38, minSide: 2, maxSide: 5, keep: 0.7, rules: { upright: 3 } },
  { id: 3, name: "ของแห้งล็อตใหญ่", intro: "มีของแตกง่าย (ป้าย !) ห้ามวางอะไรทับ เก็บไว้วางชั้นบนสุด", bay: { L: 12, W: 8, H: 6 }, seed: 5, minSide: 2, maxSide: 6, keep: 0.65, rules: { upright: 3, fragile: 2 } },
  { id: 4, name: "รถตู้เย็น 2 จุดส่ง", intro: "ส่ง 2 ร้าน: ของจุดส่งที่ 1 ลงก่อน ต้องไม่มีของจุดที่ 2 ขวางทางประตูท้ายหรือทับอยู่", bay: { L: 14, W: 8, H: 7 }, seed: 106, minSide: 2, maxSide: 6, keep: 0.6, rules: { upright: 3, fragile: 2, stops: 2 } },
  { id: 5, name: "รถ 6 ล้อ 3 จุดส่ง", intro: "ด่านใหญ่สุด ครบทุกกติกา: ของเหลว ของแตกง่าย 3 จุดส่ง และต้องสมดุล", bay: { L: 18, W: 10, H: 8 }, seed: 32, minSide: 2, maxSide: 7, keep: 0.6, rules: { upright: 4, fragile: 3, stops: 3 } },
];
export const LEVELS = LEVEL_DEFS.map(buildLevel);
export const levelById = (id) => LEVELS.find((l) => l.id === Number(id)) ?? null;
