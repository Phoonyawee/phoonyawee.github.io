// ข้อมูลรอบนอกเกมของ SKYDROP: เกาะประจำวัน ลิงก์เกาะ สถิติ ข้อความแชร์ ปรับคุณภาพภาพ (ไม่มี DOM ทดสอบใน Node ได้)
export const MAX_SEED = 99999;

/** วันที่ตามเวลาไทย (YYYY-MM-DD) ทุกคนได้เกาะประจำวันเดียวกัน */
export function bangkokDate(now = new Date()) {
  return new Date(now.getTime() + 7 * 3600e3).toISOString().slice(0, 10);
}

/** เลขเกาะประจำวันจากวันที่ (FNV-1a) อยู่ในช่วง 1..MAX_SEED */
export function dailySeed(date) {
  let h = 0x811c9dc5;
  for (const ch of `skydrop:${date}`) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return (h % MAX_SEED) + 1;
}

/** อ่านเลขเกาะจากลิงก์ (?island=1234) คืน null ถ้าไม่มีหรือไม่ถูกต้อง */
export function parseIsland(search) {
  const v = new URLSearchParams(search).get("island");
  if (!v || !/^\d{1,5}$/.test(v)) return null;
  const n = Number(v);
  return n >= 1 && n <= MAX_SEED ? n : null;
}

export const emptyStats = () => ({ games: 0, wins: 0, kills: 0, time: 0, bestRank: null, bestKills: 0, daily: {} });

/**
 * บันทึกผลหนึ่งรอบ: คืน { stats, news } news = รายการสถิติใหม่ที่ทำลายสถิติเดิม
 * result = { rank, kills, time, win, daily: "YYYY-MM-DD" | null }
 */
export function recordMatch(old, result) {
  const s = { ...emptyStats(), ...old, daily: { ...(old?.daily ?? {}) } };
  const news = [];
  s.games += 1;
  s.kills += result.kills;
  s.time += Math.round(result.time);
  if (result.win) s.wins += 1;
  if (s.bestRank === null || result.rank < s.bestRank) { if (s.bestRank !== null) news.push("rank"); s.bestRank = result.rank; }
  if (result.kills > s.bestKills) { if (s.bestKills > 0 || s.games > 1) news.push("kills"); s.bestKills = result.kills; }
  if (result.daily) {
    const d = s.daily[result.daily];
    if (!d || result.rank < d.rank || (result.rank === d.rank && result.kills > d.kills)) {
      s.daily[result.daily] = { rank: result.rank, kills: result.kills };
      if (d) news.push("daily");
    }
    // เก็บแค่ 30 วันล่าสุด
    const keys = Object.keys(s.daily).sort();
    for (const k of keys.slice(0, Math.max(0, keys.length - 30))) delete s.daily[k];
  }
  return { stats: s, news };
}

const fmt = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

/** ข้อความแชร์ผล (ไม่มีข้อมูลส่วนตัว) */
export function shareText({ rank, of, kills, time, win, seed, daily, diff }, url) {
  const where = daily ? `เกาะประจำวัน ${daily} (#${seed})` : `เกาะ #${seed}`;
  const head = win ? `🏆 ฉันเป็นผู้รอดคนสุดท้ายใน SKYDROP!` : `🪂 SKYDROP: ได้อันดับ #${rank} จาก ${of}`;
  return `${head}\n${where} · ระดับ${diff} · ล้ม ${kills} คน · รอด ${fmt(time)}\nลองเล่นเกาะเดียวกัน: ${url}`;
}

// ---------- ปรับคุณภาพภาพอัตโนมัติ ----------
/** ระดับคุณภาพ: ความละเอียด (pixel ratio สูงสุด) ระยะหมอก ระยะเห็นของ */
export const QUALITY = [
  { name: "ต่ำ", ratio: 0.7, fog: 190, loot: 60, far: 320 },
  { name: "กลาง", ratio: 1, fog: 260, loot: 85, far: 520 },
  { name: "สูง", ratio: 1.5, fog: 340, loot: 110, far: 900 },
];

/**
 * ตัวปรับคุณภาพ: ป้อนเวลาเฟรม (วินาที) ทุกเฟรม คืนระดับที่ควรใช้
 * ลดทันทีเมื่อเฉลี่ย 2 วินาทีต่ำกว่า 30 fps เพิ่มเมื่อเกิน 55 fps ต่อเนื่อง 6 วินาที
 */
export function createAutoQuality(start = 2, { low = 30, high = 55 } = {}) {
  let level = start, acc = 0, n = 0, goodFor = 0, cool = 0;
  return {
    get level() { return level; },
    push(dt) {
      acc += dt; n++;
      cool = Math.max(0, cool - dt);
      if (acc < 2) return level;
      const fps = n / acc;
      acc = 0; n = 0;
      if (fps < low && level > 0 && cool <= 0) { level--; goodFor = 0; cool = 3; }
      else if (fps > high) { goodFor += 2; if (goodFor >= 6 && level < start) { level++; goodFor = 0; cool = 3; } }
      else goodFor = 0;
      return level;
    },
  };
}
