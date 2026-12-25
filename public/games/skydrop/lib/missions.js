// ภารกิจรายวันของ SKYDROP: วันละ 3 ภารกิจ (ง่าย/กลาง/ยาก) สุ่มจากวันที่ เหมือนกันทุกเครื่อง
// ไม่มี DOM ทดสอบด้วย Node ได้
//
// ตัวนับของหนึ่งรอบ (tally): { kills, by: {pistol, smg, rifle, shotgun, fist, car}, head, heal, guns,
//   drive (เมตร), alive (วินาทีที่รอด), rank (อันดับตอนจบ ระหว่างเล่น = null), daily (เล่นเกาะประจำวัน) }

/** ภารกิจทั้งหมด: sum = นับสะสมหลายรอบ · best = ต้องทำได้ในรอบเดียว */
export const MISSIONS = [
  // ง่าย
  { id: "kills3", tier: 0, text: "ล้มคู่แข่งรวม 3 คน", goal: 3, sum: (m) => m.kills },
  { id: "guns4", tier: 0, text: "เก็บปืน 4 ครั้ง", goal: 4, sum: (m) => m.guns },
  { id: "heal2", tier: 0, text: "พันแผล 2 ครั้ง", goal: 2, sum: (m) => m.heal },
  { id: "drive300", tier: 0, text: "ขับรถบักกี้รวม 300 ม.", goal: 300, unit: "ม.", sum: (m) => m.drive },
  { id: "top10", tier: 0, text: "ติด 10 อันดับแรก", goal: 1, sum: (m) => (m.rank && m.rank <= 10 ? 1 : 0) },
  { id: "daily1", tier: 0, text: "เล่นเกาะประจำวัน 1 รอบ", goal: 1, sum: (m) => (m.daily && m.rank ? 1 : 0) },
  // กลาง
  { id: "shotgun2", tier: 1, text: "ล้มคู่แข่งด้วยลูกซอง 2 คน", goal: 2, sum: (m) => m.by.shotgun || 0 },
  { id: "rifle2", tier: 1, text: "ล้มคู่แข่งด้วยไรเฟิล 2 คน", goal: 2, sum: (m) => m.by.rifle || 0 },
  { id: "smg3", tier: 1, text: "ล้มคู่แข่งด้วยปืนกลเล็ก 3 คน", goal: 3, sum: (m) => m.by.smg || 0 },
  { id: "pistol2", tier: 1, text: "ล้มคู่แข่งด้วยปืนพก 2 คน", goal: 2, sum: (m) => m.by.pistol || 0 },
  { id: "head8", tier: 1, text: "ยิงโดนหัว 8 ครั้ง", goal: 8, sum: (m) => m.head },
  { id: "top5x2", tier: 1, text: "ติด 5 อันดับแรก 2 ครั้ง", goal: 2, sum: (m) => (m.rank && m.rank <= 5 ? 1 : 0) },
  { id: "alive240", tier: 1, text: "รอดให้ถึง 4 นาทีในรอบเดียว", goal: 240, unit: "วิ", best: (m) => m.alive },
  // ยาก
  { id: "win1", tier: 2, text: "ชนะ 1 ครั้ง", goal: 1, sum: (m) => (m.rank === 1 ? 1 : 0) },
  { id: "car1", tier: 2, text: "ขับรถชนคู่แข่งจนล้ม 1 คน", goal: 1, sum: (m) => m.by.car || 0 },
  { id: "fist1", tier: 2, text: "ล้มคู่แข่งด้วยหมัด 1 คน", goal: 1, sum: (m) => m.by.fist || 0 },
  { id: "kills4one", tier: 2, text: "ล้มคู่แข่ง 4 คนในรอบเดียว", goal: 4, best: (m) => m.kills },
  { id: "top3", tier: 2, text: "ติด 3 อันดับแรก", goal: 1, sum: (m) => (m.rank && m.rank <= 3 ? 1 : 0) },
];
export const STARS = [1, 2, 3]; // ดาวที่ได้ตามความยาก
export const TIER_NAME = ["ง่าย", "กลาง", "ยาก"];

export const emptyTally = () => ({ kills: 0, by: {}, head: 0, heal: 0, guns: 0, drive: 0, alive: 0, rank: null, daily: false });

function hash(str) {
  let h = 0x811c9dc5;
  for (const ch of str) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h;
}

/** ภารกิจของวันนั้น: ระดับละ 1 อัน (เลือกจากวันที่ วันติดกันมักไม่ซ้ำกัน) */
export function missionsFor(date) {
  return [0, 1, 2].map((tier) => {
    const pool = MISSIONS.filter((m) => m.tier === tier);
    return pool[hash(`mission:${date}:${tier}`) % pool.length];
  });
}

/** สถานะที่เก็บในเครื่อง: เปลี่ยนวันแล้วเริ่มนับใหม่ (ดาวสะสมไม่หาย) */
export function freshState(state, date) {
  const stars = state?.stars ?? 0;
  if (state && state.date === date) return { date, prog: { ...state.prog }, done: [...state.done], stars };
  return { date, prog: {}, done: [], stars };
}

/** ความคืบหน้าของภารกิจ = ที่บันทึกไว้ + รอบนี้ */
export function progressOf(mission, state, tally) {
  const saved = state.prog[mission.id] ?? 0;
  const now = tally ? (mission.sum ? mission.sum(tally) : mission.best(tally)) : 0;
  const v = mission.sum ? saved + now : Math.max(saved, now);
  return Math.min(mission.goal, v);
}

/** ตรวจภารกิจที่เพิ่งสำเร็จ (คืน state ใหม่ และรายการที่เพิ่งสำเร็จ) */
export function checkMissions(state, tally) {
  const next = { ...state, done: [...state.done] };
  const fresh = [];
  for (const m of missionsFor(state.date)) {
    if (next.done.includes(m.id)) continue;
    if (progressOf(m, state, tally) >= m.goal) {
      next.done.push(m.id);
      next.stars += STARS[m.tier];
      fresh.push(m);
    }
  }
  return { state: next, fresh };
}

/** จบรอบ: บวกตัวนับรอบนี้เข้าไปในความคืบหน้าที่เก็บไว้ */
export function commitTally(state, tally) {
  const checked = checkMissions(state, tally);
  const prog = { ...state.prog };
  for (const m of missionsFor(state.date)) prog[m.id] = progressOf(m, state, tally);
  return { state: { ...checked.state, prog }, fresh: checked.fresh };
}

/** ข้อความความคืบหน้า เช่น "2/3" หรือ "180/300 ม." */
export function progressText(mission, value) {
  const v = Math.floor(value);
  return mission.unit ? `${v}/${mission.goal} ${mission.unit}` : `${v}/${mission.goal}`;
}

/** เวลาจนถึงเที่ยงคืนเวลาไทย (มิลลิวินาที) */
export function msToReset(now = new Date()) {
  const bkk = now.getTime() + 7 * 3600e3;
  return 86400e3 - (bkk % 86400e3);
}
