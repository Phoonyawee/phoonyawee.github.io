// ตัวช่วยจัดของอัตโนมัติ: อัลกอริทึมแบบละโมบ (greedy) ที่ลองหลายลำดับแล้วเลือกผลดีที่สุด
// ใช้กติกาเดียวกับผู้เล่น (game.check) ทุกขั้น จึงได้ผลที่วางตามได้จริง แต่ไม่รับประกันว่าจะใส่ได้ครบ 100%
// แนวคิด: ของที่ส่งทีหลังขึ้นก่อน (ไปอยู่ชิดหัวรถ) กล่องใหญ่ก่อน ของแตกง่ายไว้ท้ายสุด
// แต่ละกล่องเลือกตำแหน่งที่ "ต่ำสุด → ชิดหัวรถสุด → ชิดข้างสุด" (bottom-left-back)
import * as G from "./game.js";
import { rng } from "./levels.js";

const vol = (b) => b.size[0] * b.size[1] * b.size[2];

/** หาตำแหน่งที่ดีที่สุดของกล่องหนึ่งใบในสภาพรถปัจจุบัน หรือ null ถ้าไม่มีที่วาง */
// วิธีให้คะแนนตำแหน่ง: ต่ำก่อน (ชั้นต่อชั้น) หรือชิดหัวรถก่อน (ก่อเป็นกำแพงจากหัวรถ แบบที่คนขนของจริงทำ)
const KEYS = {
  layer: (x, y, z) => y * 1e6 + x * 1e3 + z * 10,
  wall: (x, y, z) => x * 1e6 + y * 1e3 + z * 10,
  side: (x, y, z) => x * 1e6 + z * 1e3 + y * 10,
};
export const MODES = Object.keys(KEYS);

export function bestSpot(g, box, mode = "layer") {
  const { L, W } = g.level.bay;
  let best = null;
  for (const dims of G.orientations(box)) {
    for (let x = 0; x + dims[0] <= L; x++) {
      for (let z = 0; z + dims[2] <= W; z++) {
        const r = G.check(g, box.id, { x, z, dims });
        if (!r.ok) continue;
        // ต่ำก่อน แล้วชิดหัวรถ แล้วชิดผนัง แล้วฐานเต็ม
        const key = KEYS[mode](x, r.y, z) + (1 - r.support);
        if (!best || key < best.key) best = { key, x, y: r.y, z, dims };
      }
    }
  }
  return best;
}

/** ลำดับกล่องพื้นฐาน + สุ่มรบกวนเล็กน้อยตามรอบ */
function orderFor(boxes, r, noise) {
  return boxes
    .map((b) => ({ b, k: (b.stop ?? 0) * 1e6 - (b.fragile ? 1e5 : 0) + vol(b) * (1 + noise * (r() - 0.5)) }))
    .sort((p, q) => q.k - p.k)
    .map((x) => x.b);
}

/**
 * แบบ "หาช่องก่อน": ทุกขั้นดูกล่องที่เหลือในกลุ่มจุดส่งปัจจุบัน แล้วเลือกคู่ (กล่อง, ตำแหน่ง) ที่ต่ำสุด/ชิดหัวรถสุด
 * ถ้าตำแหน่งเท่ากันเลือกกล่องใหญ่กว่า ของแตกง่ายรอจนกล่องอื่นในกลุ่มวางหมด
 */
function spotFirst(level, r, noise, mode) {
  const g = G.createGame(level);
  const steps = [], skipped = [];
  const left = new Set(level.boxes.map((b) => b.id));
  const stops = [...new Set(level.boxes.map((b) => b.stop ?? 0))].sort((a, b) => b - a);
  for (const stop of stops) {
    for (const fragilePass of [false, true]) {
      for (;;) {
        let best = null;
        for (const b of level.boxes) {
          if (!left.has(b.id) || (b.stop ?? 0) !== stop || !!b.fragile !== fragilePass) continue;
          const s = bestSpot(g, b, mode);
          if (!s) continue;
          const key = s.key - vol(b) * (1 + noise * (r() - 0.5));
          if (!best || key < best.key) best = { ...s, key, id: b.id };
        }
        if (!best) break;
        G.place(g, best.id, best, { record: false });
        steps.push({ id: best.id, x: best.x, y: best.y, z: best.z, dims: best.dims });
        left.delete(best.id);
      }
    }
  }
  skipped.push(...left);
  return { g, steps, skipped };
}

/**
 * ค้นหาแบบย้อนรอย (backtracking) หาวิธีจัดเต็มคันพอดี: หาช่องว่างแรก (ต่ำสุด → ชิดหัวรถ → ชิดข้าง)
 * แล้วลองทุกกล่องทุกท่าที่มุมกล่องอยู่ตรงช่องนั้น ถ้าไม่มีกล่องไหนลงได้ ย้อนกลับไปเปลี่ยนกล่องก่อนหน้า
 * ช่องว่างแรกต้องเป็นมุมของกล่องที่ครอบมันเสมอ วิธีนี้จึงเจอทางที่เต็มพอดีถ้ามีและค้นทัน (จำกัดจำนวนครั้งที่ลอง)
 */
export function exact(level, { budget = 60000 } = {}) {
  const g = G.createGame(level);
  const { L, W, H } = level.bay;
  const at = (x, y, z) => g.grid[(y * W + z) * L + x];
  const boxes = [...level.boxes].sort((a, b) => vol(b) - vol(a));
  const left = new Set(boxes.map((b) => b.id));
  const steps = [];
  let tries = 0;
  const firstEmpty = () => {
    for (let y = 0; y < H; y++) for (let x = 0; x < L; x++) for (let z = 0; z < W; z++) if (!at(x, y, z)) return { x, y, z };
    return null;
  };
  const dfs = () => {
    const c = firstEmpty();
    if (!c || !left.size) return true;
    const seen = new Set();
    for (const b of boxes) {
      if (!left.has(b.id)) continue;
      const shape = `${b.size}|${b.up ?? ""}|${b.fragile ?? ""}|${b.stop ?? ""}`;
      if (seen.has(shape)) continue; // กล่องเหมือนกันทุกอย่าง ลองใบเดียวพอ
      seen.add(shape);
      for (const dims of G.orientations(b)) {
        if (++tries > budget) return false;
        const r = G.check(g, b.id, { x: c.x, z: c.z, dims });
        if (!r.ok || r.y !== c.y) continue;
        G.place(g, b.id, { x: c.x, z: c.z, dims }, { record: false });
        left.delete(b.id);
        steps.push({ id: b.id, x: c.x, y: c.y, z: c.z, dims });
        if (dfs()) return true;
        steps.pop();
        left.add(b.id);
        G.remove(g, b.id, { record: false });
      }
    }
    return false;
  };
  return dfs() && !left.size ? { steps, tries } : null;
}

/**
 * ลองจัดทั้งคันหลายรอบ คืนผลดีที่สุด { steps:[{id,x,y,z,dims}], skipped:[id], score, tries }
 * tries รอบแรกไม่สุ่ม รอบต่อไปสุ่มลำดับมากขึ้นเรื่อยๆ
 */
export function solve(level, { tries = 12, seed = 1, budget = 60000 } = {}) {
  // ลองหาทางที่เต็มพอดีก่อน (ถ้าเจอ = ใส่ครบ) ไม่เจอค่อยใช้แบบละโมบ
  const full = exact(level, { budget });
  if (full) {
    const g = G.createGame(level);
    for (const s of full.steps) G.place(g, s.id, s, { record: false });
    return { steps: full.steps, skipped: [], score: G.score(g), tries: 1, method: "exact" };
  }
  const r = rng(seed);
  let best = null;
  const consider = (g, steps, skipped) => {
    const score = G.score(g);
    const rank = score.boxPct * 10 + (score.balanced ? 1 : 0);
    if (!best || rank > best.rank) best = { rank, steps, skipped, score };
  };
  for (let t = 0; t < tries; t++) {
    const noise = t === 0 ? 0 : Math.min(1.5, 0.2 + t * 0.1);
    const mode = MODES[t % MODES.length];
    if (t % 2 === 0) {
      const a = spotFirst(level, r, noise, mode);
      consider(a.g, a.steps, a.skipped);
      continue;
    }
    const g = G.createGame(level);
    const steps = [], skipped = [];
    for (const box of orderFor(level.boxes, r, noise)) {
      const s = bestSpot(g, box, mode);
      if (!s) { skipped.push(box.id); continue; }
      G.place(g, box.id, s, { record: false });
      steps.push({ id: box.id, x: s.x, y: s.y, z: s.z, dims: s.dims });
    }
    consider(g, steps, skipped);
  }
  return { steps: best.steps, skipped: best.skipped, score: best.score, tries, method: "greedy" };
}

