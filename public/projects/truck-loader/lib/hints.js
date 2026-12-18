// คำใบ้: ระบบวิเคราะห์สภาพรถเอง (ไม่มี DOM ใช้ได้ทั้งเบราว์เซอร์และ backend) แล้วเสนอ "ท่าถัดไป" ที่วางได้จริงตามกติกา
// - โหมดออฟไลน์: แปลงผลวิเคราะห์เป็นข้อความด้วยแม่แบบ
// - โหมด AI: ส่ง snapshot (ข้อมูลเกมล้วน ไม่มีข้อมูลส่วนตัว) ให้ AI เรียบเรียงคำใบ้และเลือกหนึ่งท่าจากรายการ AI คิดตำแหน่งเองไม่ได้
// ผู้เล่นเป็นคนวางกล่องเองทุกครั้ง
import * as G from "./game.js";
import { PRODUCTS, CELL_CM, sizeText, weightOf } from "./catalog.js";
import { bestSpot } from "./solver.js";

const vol = (d) => d[0] * d[1] * d[2];
export const MAX_MOVES = 3;

/** ช่องว่างที่ติดอยู่ใต้กล่อง (มีของอยู่ด้านบนในแนวเดียวกัน) ใส่กล่องลงไปไม่ได้อีกแล้วเพราะวางแบบหย่อนจากด้านบน */
export function trappedCells(g) {
  const { L, W, H } = g.level.bay;
  let n = 0;
  for (let x = 0; x < L; x++) for (let z = 0; z < W; z++) {
    let roof = false;
    for (let y = H - 1; y >= 0; y--) {
      const v = g.grid[(y * W + z) * L + x];
      if (v) roof = true;
      else if (roof) n++;
    }
  }
  return n;
}

/** ท่าถัดไปจากเฉลย: กล่องในเฉลยที่ยังไม่ได้วาง และวางตรงตำแหน่งเฉลยได้ตอนนี้ (ใช้ได้เมื่อของบนรถยังตรงกับเฉลย) */
function solutionMove(g) {
  const same = [...g.placed].every(([id, p]) => {
    const s = g.level.solution.find((x) => x.id === id);
    return s && s.x === p.x && s.y === p.y && s.z === p.z && s.dims.join() === p.dims.join();
  });
  if (!same) return null;
  for (const s of g.level.solution) {
    if (g.placed.has(s.id)) continue;
    if (G.check(g, s.id, s).ok) return { id: s.id, x: s.x, y: s.y, z: s.z, dims: [...s.dims], source: "solution" };
  }
  return null;
}

/** ลำดับแนะนำ (เดียวกับรายการกล่องบนหน้าเว็บ): ของส่งทีหลังขึ้นก่อน ของแตกง่ายไว้ท้าย */
export function suggestedOrder(g) {
  return g.level.boxes.filter((b) => !g.placed.has(b.id))
    .sort((a, b) => (b.stop ?? 0) - (a.stop ?? 0) || !!a.fragile - !!b.fragile || vol(b.size) - vol(a.size) || a.id.localeCompare(b.id));
}

/** ท่าที่เป็นไปได้: จากเฉลยก่อน (ถ้ายังตามเฉลยอยู่) แล้วเติมด้วยตำแหน่งที่ดีที่สุดของกล่องตามลำดับแนะนำ */
export function candidateMoves(g, limit = MAX_MOVES) {
  const out = [];
  const sol = solutionMove(g);
  if (sol) out.push(sol);
  for (const b of suggestedOrder(g)) {
    if (out.length >= limit) break;
    if (out.some((m) => m.id === b.id)) continue;
    const s = bestSpot(g, b, "layer") ?? bestSpot(g, b, "wall");
    if (s) out.push({ id: b.id, x: s.x, y: s.y, z: s.z, dims: s.dims, source: "greedy" });
  }
  return out;
}

/**
 * ติดทาง: กล่องบนรถใบไหน (ที่ไม่มีอะไรทับ) ถ้ายกออกแล้วกล่องที่ยังวางไม่ได้จะมีที่วาง
 * คืน [{ id, frees: [id...] }] เรียงจากกล่องเล็กก่อน (ยกง่าย เสียน้อย)
 */
export function unblockMoves(g, limit = 2) {
  const left = g.level.boxes.filter((b) => !g.placed.has(b.id));
  const stuck = left.filter((b) => !bestSpot(g, b));
  if (!stuck.length) return [];
  const out = [];
  const removable = [...g.placed.keys()].filter((id) => !G.boxesOnTop(g, id).length)
    .sort((a, b) => vol(g.placed.get(a).dims) - vol(g.placed.get(b).dims));
  for (const id of removable) {
    const p = G.remove(g, id, { record: false });
    const frees = stuck.filter((b) => bestSpot(g, b)).map((b) => b.id);
    G.place(g, id, p, { record: false });
    if (frees.length) out.push({ id, frees });
    if (out.length >= limit) break;
  }
  return out;
}

const cm = (n) => n * CELL_CM;
/** อธิบายตำแหน่งเป็นคำ: ความสูง ระยะจากหัวรถ ระยะจากผนังขวา */
export function placeText(m, bay) {
  const level = m.y ? `บนชั้นสูง ${cm(m.y)} ซม.` : "บนพื้นรถ";
  const front = m.x === 0 ? "ชิดหัวรถ" : m.x + m.dims[0] === bay.L ? "ชิดประตูท้าย" : `ห่างหัวรถ ${cm(m.x)} ซม.`;
  const side = m.z === 0 ? "ชิดผนังขวา" : m.z + m.dims[2] === bay.W ? "ชิดผนังซ้าย" : `ห่างผนังขวา ${cm(m.z)} ซม.`;
  return `${level} ${front} ${side} ท่า ${sizeText(m.dims)} ซม. (ยาว×สูง×กว้าง)`;
}
const rulesOf = (b) => [b.stop && `จุดส่งที่ ${b.stop}`, b.up && "ของเหลว ต้องตั้งขึ้น", b.fragile && "แตกง่าย ห้ามวางทับ"].filter(Boolean);

/** ข้อมูลสำหรับคำใบ้ (และส่งให้ AI): ตัวเลขทั้งหมดคำนวณจากเกม */
export function hintSnapshot(g) {
  const { level } = g;
  const s = G.score(g);
  const boxOf = (id) => level.boxes.find((b) => b.id === id);
  const left = suggestedOrder(g);
  const bayVol = level.bay.L * level.bay.W * level.bay.H;
  const loadedVol = [...g.placed.values()].reduce((a, p) => a + vol(p.dims), 0);
  const trapped = trappedCells(g);
  const leftVol = left.reduce((a, b) => a + vol(b.size), 0);
  const issues = [];
  if (left.length && leftVol > bayVol - loadedVol - trapped) issues.push("not_enough_space");
  if (trapped >= 4) issues.push("trapped_space");
  if (s.kg && !s.balanced) issues.push(s.side < 0 ? "heavy_right" : "heavy_left");
  const moves = candidateMoves(g);
  if (left.length && !moves.length) issues.push("no_valid_move");
  const unblock = left.length && (!moves.length || issues.includes("not_enough_space")) ? unblockMoves(g) : [];
  return {
    level: { name: level.kind ? level.name : `ด่าน ${level.id}: ${level.name}`, bay_cm: sizeText([level.bay.L, level.bay.W, level.bay.H]), rules: level.rules },
    progress: { loaded: s.loaded, total: s.total, box_pct: s.boxPct, stars: s.stars, kg: s.kg, total_kg: s.totalKg, side_tilt_pct: Math.round(s.side * 100), balanced: s.balanced },
    space: { free_liters: bayVol - loadedVol, trapped_liters: trapped, remaining_box_liters: leftVol },
    remaining: left.slice(0, 30).map((b) => ({ id: b.id, product: PRODUCTS[b.product].name, size_cm: sizeText(b.size), kg: weightOf(b), rules: rulesOf(b) })),
    moves: moves.map((m, i) => {
      const b = boxOf(m.id);
      return { index: i, id: m.id, product: PRODUCTS[b.product].name, where: placeText(m, level.bay), from_full_solution: m.source === "solution", rules: rulesOf(b) };
    }),
    issues,
    unblock: unblock.map((u) => ({ remove: u.id, product: PRODUCTS[boxOf(u.id).product].name, then_fits: u.frees })),
    _moves: moves, // ตำแหน่งจริงไว้ใช้บนหน้าเว็บ (ไม่ส่งให้ AI)
  };
}

/** คำใบ้แบบออฟไลน์จากผลวิเคราะห์: { text, move } */
export function offlineHint(snap) {
  const p = snap.progress;
  if (p.loaded === p.total) {
    return { text: p.balanced ? "ขึ้นรถครบและสมดุลแล้ว ไม่ต้องใช้คำใบ้" : `ขึ้นรถครบแล้ว แต่น้ำหนักเอียง ${Math.abs(p.side_tilt_pct)}% ลองยกกล่องหนักที่ไม่มีอะไรทับไปไว้อีกฝั่ง`, move: null };
  }
  const lines = [];
  if (snap.issues.includes("not_enough_space")) {
    lines.push(`พื้นที่ว่างที่ยังใช้ได้เหลือน้อยกว่ากล่องที่เหลือ (มีช่องว่างติดใต้กล่อง ${snap.space.trapped_liters} ลิตร) ถ้าอยากได้ครบ ต้องยกกล่องที่วางคร่อมช่องว่างออกแล้วจัดใหม่`);
  } else if (snap.issues.includes("trapped_space")) {
    lines.push(`มีช่องว่างติดอยู่ใต้กล่อง ${snap.space.trapped_liters} ลิตร ระวังวางกล่องคร่อมที่ว่าง เพราะใส่อะไรลงไปข้างใต้ไม่ได้อีก`);
  }
  if (snap.issues.includes("heavy_right") || snap.issues.includes("heavy_left")) {
    lines.push(`ตอนนี้รถหนักไปทาง${snap.issues.includes("heavy_right") ? "ขวา" : "ซ้าย"} ${Math.abs(p.side_tilt_pct)}% กล่องหนักใบถัดไปลองวางอีกฝั่ง`);
  }
  const m = snap.moves[0];
  if (m) {
    lines.unshift(`ลองวาง ${m.product} ${m.id} ${m.where}${m.from_full_solution ? " ตำแหน่งนี้ยังไปต่อจนครบได้" : ""}`);
    if (m.rules.length) lines.push(`กล่องนี้: ${m.rules.join(", ")}`);
  } else {
    lines.unshift("ตอนนี้ไม่มีกล่องที่เหลือใบไหนวางลงได้ตามกติกา");
  }
  const u = snap.unblock?.[0];
  if (u) lines.push(`ลองยก ${u.product} ${u.remove} ออก (คลิกกล่องบนรถ) แล้วจะมีที่ให้ ${u.then_fits.join(", ")}`);
  else if (!m) lines.push("ลองยกกล่องด้านบนออกแล้วจัดใหม่ หรือกดย้อนกลับ");
  return { text: lines.join("\n"), move: m ? snap._moves[0] : null };
}

/** ตัดข้อมูลภายใน (_moves) ออกก่อนส่งให้ backend */
export const publicSnapshot = ({ _moves, ...rest }) => rest;
