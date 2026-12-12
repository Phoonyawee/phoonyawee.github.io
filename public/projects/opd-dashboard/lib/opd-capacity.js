// กำลังแพทย์เทียบจำนวนคนไข้รายชั่วโมง + ลองปรับดูผล (what-if)
// ใช้ได้ทั้งในเบราว์เซอร์และ Node (MCP server ใช้ไฟล์นี้ ตัวเลขที่ AI ตอบจึงตรงกับบนจอ)
//
// แนวคิด: แต่ละคลินิกเป็นคิวเดียว มีแพทย์ k คน เริ่มตรวจเวลา start ตรวจคนละ svc นาที
// คนไข้ "พร้อมพบแพทย์" เมื่อคัดกรองเสร็จ แบบจำลองเรียกตามลำดับที่พร้อม (มาก่อนได้ก่อน)
// ค่าเดิมทุกตัวอ่านจากข้อมูลจริง: จำนวนแพทย์ = จำนวนห้องที่ตรวจพร้อมกันมากที่สุด, เริ่มตรวจ = คนแรกเข้าห้องตรวจ,
// เวลาตรวจ = ค่ากลางของ (ตรวจเสร็จ - เข้าห้องตรวจ) แล้วเปลี่ยนค่าใดค่าหนึ่งเพื่อดูว่าเวลารอเปลี่ยนเท่าไร
import { median, p90, toHHMM, attended } from "./opd-stats.js";

export const MAX_DOCTORS = 12;
const FALLBACK = { doctors: 2, svc: 10 };
const round1 = (x) => Math.round(x * 10) / 10;

/** ข้อมูลตั้งต้นของคลินิกหนึ่ง: คนไข้ที่ต้องพบแพทย์ และค่าที่อ่านได้จากข้อมูลจริง */
export function clinicBaseline(allVisits, settings, clinic) {
  const visits = attended(allVisits);
  const asOf = settings.asOf;
  const screenWait = median(visits.map((v) => (v.screen != null ? v.screen - v.arrive : null))) ?? 5;
  const vs = visits.filter((v) => v.clinic === clinic);
  const svcs = vs.map((v) => (v.docIn != null && v.docOut != null ? v.docOut - v.docIn : null)).filter((x) => x != null && x > 0);
  const svc = median(svcs) ?? FALLBACK.svc;

  // จำนวนห้องที่ตรวจพร้อมกันมากที่สุด (คนที่ยังอยู่ในห้องตรวจ นับถึงเวลา asOf)
  const events = [];
  for (const v of vs) {
    if (v.docIn == null) continue;
    const end = v.docOut ?? Math.max(v.docIn + 1, asOf);
    events.push([v.docIn, 1], [end, -1]);
  }
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let now = 0, peak = 0;
  for (const [, d] of events) { now += d; peak = Math.max(peak, now); }

  const seen = vs.map((v) => v.docIn).filter((x) => x != null);
  const start = seen.length ? Math.min(...seen) : null;
  const patients = vs.map((v) => ({
    queue: v.queue,
    ready: v.screen ?? v.arrive + screenWait, // ยังไม่คัดกรอง ใช้ค่ากลางของเวลารอคัดกรอง
    svc: v.docIn != null && v.docOut != null && v.docOut > v.docIn ? v.docOut - v.docIn : null, // null = ใช้ค่ากลาง
  })).sort((a, b) => a.ready - b.ready);

  return {
    clinic,
    patients,
    doctors: peak || FALLBACK.doctors,
    start: start ?? settings.docStart,
    svc,
    guessed: { doctors: !peak, start: start == null, svc: !svcs.length },
  };
}

/** จำลองคิวพบแพทย์: คืนเวลารอของแต่ละคน */
export function simulate(patients, { doctors, start, svc, svcOverride = null }) {
  const free = Array(Math.max(1, doctors)).fill(start);
  return patients.map((p) => {
    let i = 0;
    for (let j = 1; j < free.length; j++) if (free[j] < free[i]) i = j;
    const begin = Math.max(free[i], p.ready);
    const time = svcOverride ?? p.svc ?? svc;
    free[i] = begin + time;
    return { ...p, begin, end: begin + time, wait: begin - p.ready };
  });
}

function summary(result, limit) {
  const waits = result.map((r) => r.wait);
  const over = waits.filter((w) => w > limit).length;
  return {
    median: median(waits),
    p90: p90(waits),
    over,
    overPct: waits.length ? round1((over / waits.length) * 100) : null,
    lastEnd: result.length ? Math.max(...result.map((r) => r.end)) : null,
  };
}

/** คนไข้รับได้ต่อชั่วโมง = แพทย์ × นาทีที่ตรวจได้ในชั่วโมงนั้น ÷ เวลาตรวจต่อคน */
function capacityAt(hour, { doctors, start, svc }) {
  const minutes = Math.max(0, (hour + 1) * 60 - Math.max(hour * 60, start));
  return round1((doctors * minutes) / svc);
}

/**
 * ผลของสถานการณ์หนึ่งเทียบกับค่าเดิม
 * @param {object} base จาก clinicBaseline
 * @param {{doctors?:number, start?:number, svc?:number}} change ค่าที่อยากลอง (ไม่ใส่ = ค่าเดิม)
 */
export function whatIf(base, change = {}, limit = 60) {
  const before = { doctors: base.doctors, start: base.start, svc: base.svc };
  const after = {
    doctors: clamp(change.doctors ?? before.doctors, 1, MAX_DOCTORS),
    start: change.start ?? before.start,
    svc: clamp(change.svc ?? before.svc, 1, 120),
  };
  const svcChanged = after.svc !== before.svc;
  const simBefore = simulate(base.patients, before);
  const simAfter = simulate(base.patients, { ...after, svcOverride: svcChanged ? after.svc : null });

  const hours = [];
  if (base.patients.length) {
    const first = Math.floor(base.patients[0].ready / 60), last = Math.floor(base.patients.at(-1).ready / 60);
    for (let h = first; h <= last; h++) hours.push(h);
  }
  const inHour = (sim, h) => sim.filter((r) => Math.floor(r.ready / 60) === h);
  return {
    clinic: base.clinic,
    patients: base.patients.length,
    before: { ...before, ...summary(simBefore, limit) },
    after: { ...after, ...summary(simAfter, limit) },
    hourly: {
      hours,
      labels: hours.map((h) => toHHMM(h * 60)),
      demand: hours.map((h) => inHour(simBefore, h).length),
      capacityBefore: hours.map((h) => capacityAt(h, before)),
      capacityAfter: hours.map((h) => capacityAt(h, after)),
      waitBefore: hours.map((h) => median(inHour(simBefore, h).map((r) => r.wait))),
      waitAfter: hours.map((h) => median(inHour(simAfter, h).map((r) => r.wait))),
    },
  };
}
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, Math.round(x)));

/** จำนวนแพทย์น้อยที่สุดที่ทำให้ 90% ของคนไข้รอพบแพทย์ไม่เกิน limit (null = เกิน MAX_DOCTORS ก็ยังไม่พอ) */
export function doctorsNeeded(base, { start = base.start, limit = 60 } = {}) {
  for (let d = 1; d <= MAX_DOCTORS; d++) {
    const p = p90(simulate(base.patients, { doctors: d, start, svc: base.svc }).map((r) => r.wait));
    if (p == null || p <= limit) return d;
  }
  return null;
}

/** ชั่วโมงที่คนไข้มากกว่าที่แพทย์รับได้มากที่สุด (นับเฉพาะชั่วโมงที่แพทย์ตรวจแล้ว ก่อนนั้นดูที่ readyBeforeStart) */
export function peakHour(w) {
  let best = -1;
  const gap = (i) => w.hourly.demand[i] - w.hourly.capacityBefore[i];
  w.hourly.hours.forEach((h, i) => {
    if (w.hourly.capacityBefore[i] > 0 && (best < 0 || gap(i) > gap(best))) best = i;
  });
  if (best < 0) return null;
  return { label: w.hourly.labels[best], demand: w.hourly.demand[best], capacity: w.hourly.capacityBefore[best] };
}

/** ภาพรวมทุกคลินิก: ค่าเดิม, ถ้าเริ่มตรงเวลา, และแพทย์ที่ต้องมี */
export function capacityOverview(visits, settings, clinics) {
  const limit = settings.limits.doctor;
  return clinics.filter((c) => attended(visits).some((v) => v.clinic === c)).map((clinic) => {
    const base = clinicBaseline(visits, settings, clinic);
    const now = whatIf(base, {}, limit);
    const late = base.start - settings.docStart;
    const onTime = late > 0 ? whatIf(base, { start: settings.docStart }, limit).after : null;
    return {
      clinic,
      patients: base.patients.length,
      doctors: base.doctors, start: base.start, lateMinutes: late, svc: base.svc, guessed: base.guessed,
      peak: peakHour(now),
      readyBeforeStart: base.patients.filter((p) => p.ready < base.start).length,
      p90: now.before.p90, median: now.before.median, over: now.before.over,
      onTimeP90: onTime?.p90 ?? null,
      needed: doctorsNeeded(base, { limit }),
      neededOnTime: late > 0 ? doctorsNeeded(base, { start: settings.docStart, limit }) : null,
    };
  });
}

/** สรุปเป็นประโยคสั้นๆ สำหรับแสดงใต้ผล what-if */
export function describeWhatIf(w, limit = 60) {
  const b = w.before, a = w.after;
  const changes = [];
  if (a.doctors !== b.doctors) changes.push(`แพทย์ ${b.doctors} → ${a.doctors} คน`);
  if (a.start !== b.start) changes.push(`เริ่มตรวจ ${toHHMM(b.start)} → ${toHHMM(a.start)}`);
  if (a.svc !== b.svc) changes.push(`ตรวจคนละ ${b.svc} → ${a.svc} นาที`);
  if (!changes.length) return `ค่าเดิม: แพทย์ ${b.doctors} คน เริ่ม ${toHHMM(b.start)} ตรวจคนละ ${b.svc} นาที · 90% ได้พบแพทย์ภายใน ${b.p90} นาที`;
  const diff = b.p90 - a.p90;
  const verb = diff > 0 ? `เร็วขึ้น ${diff} นาที` : diff < 0 ? `ช้าลง ${-diff} นาที` : "เท่าเดิม";
  return `${changes.join(", ")}: 90% ได้พบแพทย์ภายใน ${b.p90} → ${a.p90} นาที (${verb}) · รอเกิน ${limit} นาที ${b.over} → ${a.over} คน`;
}
