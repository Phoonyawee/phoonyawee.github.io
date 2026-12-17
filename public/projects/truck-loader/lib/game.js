// กติกาของเกม Truck Loader (ไม่มี DOM ใช้ได้ทั้งเบราว์เซอร์และ Node)
// ท้ายรถเป็นตาราง 3 มิติ: x = ความยาว (0 = ฝั่งหัวรถ, L = ประตูท้าย), y = ความสูง, z = ความกว้าง
// กล่องวางแบบ "หย่อนจากด้านบน": เลือกตำแหน่ง x,z แล้วกล่องจะลงไปอยู่บนของที่สูงที่สุดใต้กล่อง
// ไม่มีระบบฟิสิกส์จริง ใช้กติกาบนตารางแทน ผลจึงแน่นอนและตรวจได้

/** ต้องมีของหรือพื้นรถรองรับใต้กล่องอย่างน้อยเท่านี้ (สัดส่วนของพื้นที่ฐาน) */
export const MIN_SUPPORT = 0.7;
/** ดาว: สัดส่วนปริมาตรของกล่องที่ขึ้นรถได้ */
export const STARS = [0.75, 0.9, 1];

/** หมุนรอบแกนตั้ง (สลับยาว-กว้าง) */
export const rotate = ([dx, dy, dz]) => [dz, dy, dx];
/** พลิกตะแคง (สลับยาว-สูง) */
export const tip = ([dx, dy, dz]) => [dy, dx, dz];
const same = (a, b) => [...a].sort().join() === [...b].sort().join();

/** สร้างเกมใหม่จากด่าน (ยังไม่มีกล่องบนรถ) */
export function createGame(level) {
  const { L, W, H } = level.bay;
  return { level, placed: new Map(), grid: new Int16Array(L * W * H), history: [] };
}
const idx = (g, x, y, z) => (y * g.level.bay.W + z) * g.level.bay.L + x;
const boxOf = (g, id) => {
  const b = g.level.boxes.find((x) => x.id === id);
  if (!b) throw new Error(`ไม่พบกล่อง ${id}`);
  return b;
};
const cellAt = (g, x, y, z) => g.grid[idx(g, x, y, z)];

/** ความสูงที่กล่องจะหย่อนลงไปอยู่ (บนของที่สูงที่สุดใต้ฐานกล่อง) */
export function restHeight(g, x, z, dx, dz) {
  const { H } = g.level.bay;
  let top = 0;
  for (let i = x; i < x + dx; i++) {
    for (let k = z; k < z + dz; k++) {
      for (let y = H - 1; y >= top; y--) if (cellAt(g, i, y, k)) { top = y + 1; break; }
    }
  }
  return top;
}

/** เลื่อนตำแหน่งให้อยู่ในรถ (ใช้ตอนลากเงากล่อง) */
export function clampPos(g, x, z, [dx, , dz]) {
  const { L, W } = g.level.bay;
  return { x: Math.max(0, Math.min(L - dx, x)), z: Math.max(0, Math.min(W - dz, z)) };
}

/**
 * ตรวจว่าวางกล่อง id ขนาดตามการหมุน dims ที่มุม x,z ได้ไหม
 * คืน { ok, y, support (0-1), reason }
 */
export function check(g, id, { x, z, dims }) {
  const box = boxOf(g, id);
  const { L, W, H } = g.level.bay;
  const [dx, dy, dz] = dims;
  if (g.placed.has(id)) return { ok: false, y: 0, support: 0, reason: "กล่องนี้อยู่บนรถแล้ว" };
  if (!same(dims, box.size)) return { ok: false, y: 0, support: 0, reason: "ขนาดกล่องไม่ตรง" };
  if (![x, z].every(Number.isInteger) || x < 0 || z < 0 || x + dx > L || z + dz > W) return { ok: false, y: 0, support: 0, reason: "ล้นออกนอกรถ" };
  const y = restHeight(g, x, z, dx, dz);
  let held = 0;
  for (let i = x; i < x + dx; i++) for (let k = z; k < z + dz; k++) if (y === 0 || cellAt(g, i, y - 1, k)) held++;
  const support = held / (dx * dz);
  if (y + dy > H) return { ok: false, y, support, reason: `สูงเกินหลังคารถ (เกิน ${(y + dy - H) * 10} ซม.)` };
  if (support < MIN_SUPPORT - 1e-9) return { ok: false, y, support, reason: `ใต้กล่องมีของรองรับแค่ ${Math.round(support * 100)}% (ต้องอย่างน้อย ${MIN_SUPPORT * 100}%)` };
  return { ok: true, y, support, reason: "" };
}

function fill(g, id, p, value) {
  for (let i = p.x; i < p.x + p.dims[0]; i++)
    for (let j = p.y; j < p.y + p.dims[1]; j++)
      for (let k = p.z; k < p.z + p.dims[2]; k++) g.grid[idx(g, i, j, k)] = value;
}
const numOf = (g, id) => g.level.boxes.findIndex((b) => b.id === id) + 1;

/** วางกล่อง (ตรวจกติกาก่อน) คืนตำแหน่งที่วาง { x, y, z, dims } */
export function place(g, id, pos, { record = true } = {}) {
  const r = check(g, id, pos);
  if (!r.ok) throw new Error(r.reason);
  const p = { x: pos.x, y: r.y, z: pos.z, dims: [...pos.dims] };
  fill(g, id, p, numOf(g, id));
  g.placed.set(id, p);
  if (record) g.history.push({ type: "place", id });
  return p;
}

/** กล่องที่วางทับกล่องนี้อยู่ */
export function boxesOnTop(g, id) {
  const p = g.placed.get(id);
  if (!p) return [];
  const y = p.y + p.dims[1];
  if (y >= g.level.bay.H) return [];
  const on = new Set();
  for (let i = p.x; i < p.x + p.dims[0]; i++) for (let k = p.z; k < p.z + p.dims[2]; k++) {
    const v = cellAt(g, i, y, k);
    if (v) on.add(g.level.boxes[v - 1].id);
  }
  return [...on];
}

/** ยกกล่องลงจากรถ (ต้องไม่มีกล่องอื่นทับอยู่) คืนตำแหน่งเดิม */
export function remove(g, id, { record = true } = {}) {
  const p = g.placed.get(id);
  if (!p) throw new Error("กล่องนี้ยังไม่ได้อยู่บนรถ");
  const on = boxesOnTop(g, id);
  if (on.length) throw new Error(`มีกล่องวางทับอยู่ (${on.join(", ")}) ยกกล่องด้านบนออกก่อน`);
  fill(g, id, p, 0);
  g.placed.delete(id);
  if (record) g.history.push({ type: "remove", id, from: p });
  return p;
}

/** ย้อนการกระทำล่าสุด คืนสิ่งที่ย้อน หรือ null ถ้าไม่มี */
export function undo(g) {
  const h = g.history.pop();
  if (!h) return null;
  if (h.type === "place") remove(g, h.id, { record: false });
  else place(g, h.id, h.from, { record: false });
  return h;
}

/** คะแนน: กล่องที่ขึ้นรถ ปริมาตรที่ใช้ และดาว */
export function score(g) {
  const { L, W, H } = g.level.bay;
  const vol = (b) => b.size[0] * b.size[1] * b.size[2];
  const total = g.level.boxes.reduce((s, b) => s + vol(b), 0);
  const loadedVol = g.level.boxes.filter((b) => g.placed.has(b.id)).reduce((s, b) => s + vol(b), 0);
  const share = total ? loadedVol / total : 0;
  return {
    loaded: g.placed.size, total: g.level.boxes.length,
    boxPct: Math.round(share * 1000) / 10, // % ของปริมาตรกล่องทั้งหมดที่ขึ้นรถ
    fillPct: Math.round((loadedVol / (L * W * H)) * 1000) / 10, // % ของพื้นที่ท้ายรถ
    stars: STARS.filter((t) => share >= t - 1e-9).length,
    done: g.placed.size === g.level.boxes.length,
  };
}

/** บันทึก/โหลด (เก็บแค่ตำแหน่งตามลำดับที่วาง จึงวางซ้ำได้ถูกต้องเสมอ) */
export const serialize = (g) => ({ level: g.level.id, placed: [...g.placed].map(([id, p]) => ({ id, ...p })) });
export function restore(level, saved) {
  const g = createGame(level);
  for (const p of saved?.placed ?? []) {
    try { place(g, p.id, p, { record: false }); } catch { /* ข้อมูลเก่าไม่ตรงกับด่านแล้ว ข้ามไป */ }
  }
  return g;
}
