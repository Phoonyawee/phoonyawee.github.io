// SLA: นับเวลาเป็น "นาทีทำการ" (เวลาไทย จ.-ศ. 8:30-17:30 ไม่นับวันหยุด)
// - ตอบครั้งแรก: นับจากเวลาแจ้ง ถึงทีมตอบผู้แจ้งครั้งแรก
// - แก้ไข: นับจากเวลาแจ้ง ถึงสถานะ "แก้ไขแล้ว" ไม่นับช่วง "รอข้อมูลจากผู้แจ้ง"
import { PRIORITIES, PAUSED, DONE, DEFAULT_CALENDAR } from "./catalog.js";

const MIN = 60_000, DAYMS = 86_400_000;
const ms = (t) => (typeof t === "number" ? t : Date.parse(t));
const isoDay = (day) => new Date(day * DAYMS).toISOString().slice(0, 10);

/** วันนี้ (ตามเวลาท้องถิ่น) เป็นวันทำการไหม */
export function isWorkday(day, cal = DEFAULT_CALENDAR) {
  return cal.workdays.includes(new Date(day * DAYMS).getUTCDay()) && !cal.holidays.includes(isoDay(day));
}

/** จำนวนนาทีทำการระหว่าง a ถึง b */
export function businessMinutes(a, b, cal = DEFAULT_CALENDAR) {
  const off = cal.offsetMinutes * MIN;
  const la = ms(a) + off, lb = ms(b) + off;
  if (!(lb > la)) return 0;
  let total = 0;
  for (let day = Math.floor(la / DAYMS); day <= Math.floor(lb / DAYMS); day++) {
    if (!isWorkday(day, cal)) continue;
    const s = Math.max(day * DAYMS + cal.start * MIN, la), e = Math.min(day * DAYMS + cal.end * MIN, lb);
    if (e > s) total += (e - s) / MIN;
  }
  return Math.round(total * 10) / 10;
}

/** เวลาหลังจาก a ไปอีก n นาทีทำการ (คืน ISO) */
export function addBusinessMinutes(a, n, cal = DEFAULT_CALENDAR) {
  const off = cal.offsetMinutes * MIN;
  let t = ms(a) + off, left = n;
  for (let guard = 0; guard < 3700; guard++) {
    const day = Math.floor(t / DAYMS);
    const open = day * DAYMS + cal.start * MIN, close = day * DAYMS + cal.end * MIN;
    if (isWorkday(day, cal) && t < close) {
      const from = Math.max(t, open);
      if (from + left * MIN <= close) return new Date(from + left * MIN - off).toISOString();
      left -= (close - from) / MIN;
    }
    t = (day + 1) * DAYMS;
  }
  throw new Error("คำนวณกำหนดเวลาไม่ได้ (ไม่มีวันทำการ)");
}

/** ช่วงเวลาของแต่ละสถานะ จาก events (ไม่ต้องเรียงมาก่อน) */
export function statusTimeline(ticket) {
  const changes = ticket.events.filter((e) => e.type === "status").sort((x, y) => ms(x.at) - ms(y.at));
  const out = [];
  let status = "new", from = ticket.createdAt;
  for (const c of changes) {
    out.push({ status, from, to: c.at });
    status = c.to; from = c.at;
  }
  out.push({ status, from, to: null });
  return out;
}

/** เวลาที่ทีมตอบผู้แจ้งครั้งแรก (null = ยังไม่ตอบ) */
export const firstResponseAt = (ticket) =>
  ticket.events.filter((e) => e.type === "reply" && e.agent).map((e) => e.at).sort((a, b) => ms(a) - ms(b))[0] ?? null;

const AT_RISK = 0.75;
function clock(used, target, finished) {
  const state = finished ? (used <= target ? "met" : "breached") : used > target ? "breached" : used >= target * AT_RISK ? "at_risk" : "running";
  return { target, used, left: Math.round((target - used) * 10) / 10, pct: Math.round((used / target) * 100), state };
}

/**
 * สถานะ SLA ของ ticket ณ เวลา now
 * state: running | at_risk (ใช้ไปแล้ว >= 75%) | breached | met | paused
 */
export function slaOf(ticket, now, cal = DEFAULT_CALENDAR) {
  const p = PRIORITIES[ticket.priority] || PRIORITIES.P3;
  const nowMs = ms(now);

  const fr = firstResponseAt(ticket);
  const rUsed = businessMinutes(ticket.createdAt, fr ?? nowMs, cal);
  const response = { ...clock(rUsed, p.response, !!fr), at: fr, dueAt: addBusinessMinutes(ticket.createdAt, p.response, cal) };

  const tl = statusTimeline(ticket);
  const cur = tl[tl.length - 1];
  const done = DONE.has(cur.status);
  // ถ้าปิดงานแล้ว เวลาที่แก้เสร็จคือครั้งล่าสุดที่เข้าสู่ "แก้ไขแล้ว/ปิดงาน" ต่อเนื่องจนถึงตอนนี้
  let resolvedAt = null;
  if (done) {
    let i = tl.length - 1;
    while (i > 0 && DONE.has(tl[i - 1].status)) i--;
    resolvedAt = tl[i].from;
  }
  const end = resolvedAt ? ms(resolvedAt) : nowMs;
  let sUsed = 0;
  for (const seg of tl) {
    if (PAUSED.has(seg.status) || DONE.has(seg.status)) continue;
    const s = ms(seg.from), e = Math.min(seg.to ? ms(seg.to) : nowMs, end);
    if (e > s) sUsed += businessMinutes(s, e, cal);
  }
  sUsed = Math.round(sUsed * 10) / 10;
  const resolve = { ...clock(sUsed, p.resolve, done), at: resolvedAt };
  const paused = !done && PAUSED.has(cur.status);
  if (paused && resolve.state !== "breached") resolve.state = "paused";
  resolve.dueAt = !done && !paused && resolve.left > 0 ? addBusinessMinutes(nowMs, resolve.left, cal) : null;
  return { priority: ticket.priority, status: cur.status, response, resolve };
}

/** ข้อความเวลาสั้นๆ เช่น "2 ชม. 15 นาที", "1 วันทำการ 3 ชม." */
export function durationText(minutes, day = 540) {
  const m = Math.round(Math.abs(minutes));
  const d = Math.floor(m / day), h = Math.floor((m % day) / 60), mm = m % 60;
  const parts = [];
  if (d) parts.push(`${d} วันทำการ`);
  if (h) parts.push(`${h} ชม.`);
  if (mm && !d) parts.push(`${mm} นาที`);
  return parts.join(" ") || "0 นาที";
}
