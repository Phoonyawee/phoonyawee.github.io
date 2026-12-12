// คำนวณสถิติ OPD จากรายการคนไข้ (ไม่มี DOM ใช้ได้ทั้งใน browser และ Node)
// เวลาเก็บเป็น "นาทีนับจากเที่ยงคืน" เช่น 08:30 = 510 ถ้ายังไม่มีเวลา = null

export const CLINICS = ["อายุรกรรม", "ศัลยกรรม", "กุมารเวชกรรม", "สูติ-นรีเวช", "ออร์โธปิดิกส์", "จักษุ"];
export const VISIT_TYPES = ["นัด", "walk-in"];
export const RIGHTS = ["บัตรทอง", "ประกันสังคม", "ข้าราชการ", "ชำระเอง/ประกัน"];
export const OUTCOMES = ["", "กลับบ้าน", "Admit", "Refer", "กลับก่อนพบแพทย์", "ไม่มาตามนัด"]; // "" = ยังรับบริการอยู่
export const LWBS = "กลับก่อนพบแพทย์";
export const NOSHOW = "ไม่มาตามนัด"; // คนไข้นัดที่ไม่มา: มีแค่เวลานัด ไม่มีเวลาอื่น และไม่นับในสถิติคิว
/** คนไข้ที่มาจริง (ไม่รวมคนที่ไม่มาตามนัด) */
export const attended = (visits) => visits.filter((v) => v.outcome !== NOSHOW);

// ช่องเวลาตามลำดับที่คนไข้ผ่าน
export const TIME_FIELDS = [
  ["arrive", "มาถึง/ลงทะเบียน"], ["screen", "คัดกรองเสร็จ"], ["docIn", "เข้าห้องตรวจ"], ["docOut", "ตรวจเสร็จ"],
  ["labDone", "ได้ผล Lab/X-ray"], ["pay", "ชำระเงินเสร็จ"], ["drug", "รับยาเสร็จ"],
];

// ขั้นตอน: เริ่มจากเวลาแรกที่มีใน from จนถึง to
export const STAGES = [
  { key: "screen", name: "รอคัดกรอง", from: ["arrive"], to: "screen" },
  { key: "doctor", name: "รอพบแพทย์", from: ["screen", "arrive"], to: "docIn" },
  { key: "exam", name: "พบแพทย์", from: ["docIn"], to: "docOut", service: true },
  { key: "lab", name: "Lab/X-ray", from: ["docOut"], to: "labDone", onlyLab: true },
  { key: "pay", name: "รอชำระเงิน", from: ["labDone", "docOut"], to: "pay" },
  { key: "drug", name: "รอรับยา", from: ["pay"], to: "drug" },
];
export const STAGE_NAMES = STAGES.map((s) => s.name);

export const DEFAULT_SETTINGS = {
  asOf: null, // เวลาอ้างอิง "ตอนนี้" (นาที) ถ้า null ใช้เวลาเครื่อง
  docStart: 8 * 60 + 30, // เวลาเริ่มตรวจตามตาราง
  total: 120, // เกณฑ์เวลารวมตั้งแต่มาถึงจนเสร็จ
  limits: { screen: 15, doctor: 60, exam: null, lab: 60, pay: 15, drug: 30 }, // เกณฑ์รอแต่ละขั้น (นาที)
};

// ---------- เวลา ----------
export function toMin(hhmm) {
  if (hhmm == null || hhmm === "") return null;
  const m = String(hhmm).trim().match(/^(\d{1,2})[:.](\d{2})$/);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return undefined; // undefined = รูปแบบผิด
  return Number(m[1]) * 60 + Number(m[2]);
}
export const toHHMM = (min) => (min == null ? "" : `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`);

// ---------- คนไข้หนึ่งคน ----------
const firstOf = (v, keys) => { for (const k of keys) if (v[k] != null) return v[k]; return null; };
const stageApplies = (v, s) => !(s.onlyLab && !v.lab);
const fromTime = (v, s) => firstOf(v, s.from.filter((k) => k !== "labDone" || v.lab));

/** ตรวจความถูกต้อง: คืนข้อความผิดพลาด หรือ null ถ้าใช้ได้ */
export function validateVisit(v) {
  if (!v.queue) return "กรุณาใส่เลขคิว";
  if (!v.clinic) return "กรุณาเลือกคลินิก";
  if (v.appt != null && v.type !== "นัด") return "ใส่เวลานัดได้เฉพาะคนไข้นัด";
  if (v.outcome === NOSHOW) {
    if (v.type !== "นัด" || v.appt == null) return "\"ไม่มาตามนัด\" ต้องเป็นคนไข้นัดและมีเวลานัด";
    if (TIME_FIELDS.some(([k]) => v[k] != null)) return "คนที่ไม่มาตามนัดต้องไม่มีเวลาอื่น (ลบเวลามาถึงและเวลาอื่นออก)";
    return null;
  }
  if (v.arrive == null) return "กรุณาใส่เวลามาถึง";
  let prev = null, prevLabel = "";
  for (const [k, label] of TIME_FIELDS) {
    if (k === "labDone" && !v.lab) continue;
    if (v[k] == null) continue;
    if (prev != null && v[k] < prev) return `เวลา "${label}" ต้องไม่ก่อน "${prevLabel}"`;
    prev = v[k]; prevLabel = label;
  }
  const after = (k) => TIME_FIELDS.slice(TIME_FIELDS.findIndex(([x]) => x === k) + 1).some(([x]) => (x !== "labDone" || v.lab) && v[x] != null);
  if (v.docIn == null && after("docIn")) return "มีเวลาหลังพบแพทย์ แต่ยังไม่มีเวลา \"เข้าห้องตรวจ\"";
  if (v.docOut == null && after("docOut")) return "มีเวลาหลังพบแพทย์ แต่ยังไม่มีเวลา \"ตรวจเสร็จ\"";
  if (v.outcome === LWBS && v.docIn != null) return "คนที่พบแพทย์แล้วเลือก \"กลับก่อนพบแพทย์\" ไม่ได้";
  if (["Admit", "Refer"].includes(v.outcome) && v.docOut == null) return "Admit/Refer ต้องมีเวลา \"ตรวจเสร็จ\"";
  if (v.outcome === "กลับบ้าน" && v.docOut == null) return "กลับบ้านต้องมีเวลา \"ตรวจเสร็จ\" (ถ้ากลับก่อนพบแพทย์ให้เลือกผลลัพธ์นั้น)";
  return null;
}

/** วิเคราะห์คนไข้หนึ่งคน ณ เวลา asOf */
export function analyzeVisit(v, asOf) {
  const stages = {};
  for (const s of STAGES) {
    const f = fromTime(v, s);
    stages[s.key] = stageApplies(v, s) && f != null && v[s.to] != null ? v[s.to] - f : null;
  }
  let status;
  if (v.outcome === LWBS) status = "lwbs";
  else if (v.outcome || v.drug != null) status = "done";
  else status = "active";

  const end = status === "done" ? firstOf(v, ["drug", "pay", "labDone", "docOut"]) : null;
  const total = end != null ? end - v.arrive : null;

  let current = null; // ขั้นที่กำลังรออยู่ตอนนี้
  if (status === "active") {
    const s = STAGES.find((x) => stageApplies(v, x) && v[x.to] == null);
    if (s) {
      const since = fromTime(v, s) ?? v.arrive;
      current = { key: s.key, name: s.name, since, waited: Math.max(0, asOf - since) };
    }
  }
  return { ...v, stages, status, total, current };
}

// ---------- สถิติ ----------
const sorted = (xs) => xs.filter((x) => x != null).sort((a, b) => a - b);
export function median(xs) {
  const s = sorted(xs);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}
export function p90(xs) { // nearest-rank
  const s = sorted(xs);
  return s.length ? s[Math.ceil(0.9 * s.length) - 1] : null;
}
export function mean(xs) {
  const s = xs.filter((x) => x != null);
  return s.length ? Math.round(s.reduce((a, b) => a + b, 0) / s.length) : null;
}
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
const countBy = (xs, key, order) => {
  const m = new Map((order || []).map((k) => [k, 0]));
  for (const x of xs) m.set(key(x), (m.get(key(x)) || 0) + 1);
  return m;
};
const hourLabel = (h) => `${String(h).padStart(2, "0")}:00`;

/** สถิติทั้งหมดที่ dashboard ใช้ */
export function computeStats(rawVisits, settings, filters = {}) {
  const asOf = settings.asOf;
  const all = attended(rawVisits).map((v) => analyzeVisit(v, asOf));
  const visits = all.filter((v) =>
    (!filters.clinic || v.clinic === filters.clinic) &&
    (!filters.type || v.type === filters.type) &&
    (!filters.right || v.right === filters.right));
  const done = visits.filter((v) => v.status === "done");
  const active = visits.filter((v) => v.status === "active");
  const lwbs = visits.filter((v) => v.status === "lwbs");
  const clinics = [...new Set([...CLINICS.filter((c) => visits.some((v) => v.clinic === c)), ...visits.map((v) => v.clinic)])];
  const limitOf = (key) => settings.limits[key];

  // ขั้นตอน: ค่ากลาง, P90, ค่าเฉลี่ย
  const stage = STAGES.map((s) => {
    const xs = visits.map((v) => v.stages[s.key]);
    return { key: s.key, name: s.name, n: xs.filter((x) => x != null).length, median: median(xs), p90: p90(xs), mean: mean(xs), limit: limitOf(s.key) };
  });

  const totals = done.map((v) => v.total);
  const withinTotal = done.filter((v) => v.total <= settings.total).length;
  const docWaits = visits.map((v) => v.stages.doctor);
  const docOver = docWaits.filter((x) => x != null && x > limitOf("doctor")).length;

  // คนที่ยังรออยู่ตอนนี้ เรียงจากรอนานสุด
  const waitingNow = active
    .filter((v) => v.current)
    .map((v) => ({ queue: v.queue, clinic: v.clinic, type: v.type, stage: v.current.name, key: v.current.key, since: v.current.since, waited: v.current.waited, limit: limitOf(v.current.key) }))
    .sort((a, b) => b.waited - a.waited);

  // รายชั่วโมงตามเวลามาถึง
  const hours = visits.length ? [Math.min(...visits.map((v) => Math.floor(v.arrive / 60))), Math.max(...visits.map((v) => Math.floor(v.arrive / 60)))] : [8, 8];
  const hourList = []; for (let h = hours[0]; h <= hours[1]; h++) hourList.push(h);
  const byHour = hourList.map((h) => visits.filter((v) => Math.floor(v.arrive / 60) === h));

  // แยกตามคลินิก
  const perClinic = clinics.map((c) => {
    const vs = visits.filter((v) => v.clinic === c);
    const d = vs.filter((v) => v.status === "done");
    const firstSeen = Math.min(...vs.map((v) => v.docIn).filter((x) => x != null));
    return {
      clinic: c, n: vs.length, done: d.length,
      within: pct(d.filter((v) => v.total <= settings.total).length, d.length),
      medianTotal: median(d.map((v) => v.total)),
      stageMeans: STAGES.map((s) => mean(vs.map((v) => v.stages[s.key])) ?? 0),
      lwbs: vs.filter((v) => v.status === "lwbs").length,
      firstSeen: Number.isFinite(firstSeen) ? firstSeen : null,
      seen: vs.filter((v) => v.docIn != null).length,
    };
  });

  // นัด vs walk-in
  const byType = VISIT_TYPES.map((t) => {
    const vs = visits.filter((v) => v.type === t);
    return { type: t, n: vs.length, doctor: median(vs.map((v) => v.stages.doctor)), total: median(vs.filter((v) => v.status === "done").map((v) => v.total)) };
  });

  // การกระจายของเวลารวม (ช่วงละ 30 นาที)
  const bins = [];
  for (let lo = 0; lo < 180; lo += 30) bins.push({ label: `${lo}–${lo + 30}`, lo, hi: lo + 30 });
  bins.push({ label: "180+", lo: 180, hi: Infinity });
  const histogram = bins.map((b) => ({ ...b, n: totals.filter((t) => t >= b.lo && t < b.hi).length }));

  return {
    asOf, settings, n: visits.length, nAll: all.length, hasSample: rawVisits.some((v) => v.sample),
    counts: {
      done: done.length, active: active.length, lwbs: lwbs.length,
      admit: done.filter((v) => v.outcome === "Admit").length, refer: done.filter((v) => v.outcome === "Refer").length,
      lab: visits.filter((v) => v.lab).length,
      type: countBy(visits, (v) => v.type, VISIT_TYPES), right: countBy(visits, (v) => v.right || "ไม่ระบุ", RIGHTS),
    },
    total: { median: median(totals), p90: p90(totals), mean: mean(totals), within: withinTotal, withinPct: pct(withinTotal, done.length) },
    doctor: { median: median(docWaits), over: docOver, overPct: pct(docOver, docWaits.filter((x) => x != null).length) },
    lwbsPct: pct(lwbs.length, visits.length),
    stage, waitingNow, perClinic, byType, histogram,
    lab: {
      withLab: median(done.filter((v) => v.lab).map((v) => v.total)), nWith: done.filter((v) => v.lab).length,
      noLab: median(done.filter((v) => !v.lab).map((v) => v.total)), nNo: done.filter((v) => !v.lab).length,
    },
    hourly: {
      labels: hourList.map(hourLabel),
      arrivalsByType: VISIT_TYPES.map((t) => ({ name: t, values: byHour.map((vs) => vs.filter((v) => v.type === t).length) })),
      doctorWait: byHour.map((vs) => median(vs.map((v) => v.stages.doctor))),
      count: byHour.map((vs) => vs.length),
    },
  };
}

// ---------- จุดที่ควรดู (กฎตายตัว) ----------
// เลือกเฉพาะเรื่องที่ตัวเลขบนการ์ดไม่ได้บอก และเขียนสั้นๆ แบบที่หัวหน้าพยาบาลจด
// คืน [{ level: "critical"|"warning"|"info", title, detail }] เรียงจากเรื่องที่ควรดูก่อน
export function insights(st) {
  const out = [];
  if (!st.n) return out;
  const MIN = 3; // กลุ่มที่เล็กกว่านี้ไม่สรุป
  const late = (c) => (c.firstSeen != null ? c.firstSeen - st.settings.docStart : null);

  // คลินิกที่ทันเกณฑ์ต่ำ (ใส่สาเหตุถ้าแพทย์เริ่มช้า)
  const clinics = st.perClinic.filter((c) => c.done >= MIN && c.within != null);
  const usedLate = new Set();
  if (clinics.length >= 2) {
    const avg = (st.total.withinPct ?? 0);
    for (const c of [...clinics].sort((a, b) => a.within - b.within)) {
      if (c.within >= 60 || c.within > avg - 15) break;
      const l = late(c);
      const cause = l > 15 ? `แพทย์เริ่มตรวจ ${toHHMM(c.firstSeen)} ช้ากว่าตาราง ${l} นาที` : `เวลารวมค่ากลาง ${c.medianTotal} นาที`;
      if (l > 15) usedLate.add(c.clinic);
      out.push({ level: c.within < 40 ? "critical" : "warning", title: `${c.clinic} เสร็จทันเกณฑ์แค่ ${Math.round(c.within)}%`, detail: cause });
      if (out.length >= 2) break;
    }
  }

  // แพทย์เริ่มตรวจช้า (ที่ยังไม่ได้พูดถึง)
  for (const c of st.perClinic) {
    const l = late(c);
    if (l > 15 && !usedLate.has(c.clinic)) out.push({ level: "warning", title: `${c.clinic} เริ่มตรวจช้า ${l} นาที`, detail: `คนไข้คนแรกเข้าห้องตรวจ ${toHHMM(c.firstSeen)}` });
  }

  // คนที่มาเช้ามากรอนานที่สุด
  const waits = st.hourly.doctorWait;
  const okHour = (i) => waits[i] != null && st.hourly.count[i] >= MIN;
  const worstHour = waits.reduce((best, w, i) => (okHour(i) && (best < 0 || w > waits[best]) ? i : best), -1);
  if (worstHour >= 0 && waits[worstHour] >= (st.doctor.median ?? 0) + 20) {
    const h = Number(st.hourly.labels[worstHour].slice(0, 2));
    out.push({ level: "info", title: `คนที่มาช่วง ${toHHMM(h * 60)}–${toHHMM((h + 1) * 60)} รอแพทย์นานที่สุด`, detail: `ค่ากลาง ${waits[worstHour]} นาที เทียบกับ ${st.doctor.median} นาทีของทั้งวัน` });
  }

  // walk-in กับคนไข้นัด
  const [appt, walk] = st.byType;
  if (appt.n >= MIN && walk.n >= MIN && appt.doctor != null && walk.doctor != null && Math.abs(walk.doctor - appt.doctor) >= 10) {
    const [more, less] = walk.doctor > appt.doctor ? [walk, appt] : [appt, walk];
    const title = more.type === "walk-in" ? "Walk-in รอแพทย์นานกว่าคนไข้นัด" : "คนไข้นัดรอแพทย์นานกว่า walk-in";
    out.push({ level: "info", title: `${title} ${more.doctor - less.doctor} นาที`, detail: `ค่ากลาง ${more.doctor} กับ ${less.doctor} นาที` });
  }

  // Lab/X-ray
  if (st.lab.nWith >= MIN && st.lab.nNo >= MIN && st.lab.withLab - st.lab.noLab >= 15) {
    out.push({ level: "info", title: `ส่ง Lab/X-ray ใช้เวลารวมเพิ่ม ${st.lab.withLab - st.lab.noLab} นาที`, detail: `ค่ากลาง ${st.lab.withLab} กับ ${st.lab.noLab} นาที` });
  }

  // กลับก่อนพบแพทย์กระจุกที่คลินิกเดียว
  if (st.counts.lwbs >= 2 && st.perClinic.length > 1) {
    const top = [...st.perClinic].sort((a, b) => b.lwbs - a.lwbs)[0];
    if (top.lwbs >= 2 && top.lwbs / st.counts.lwbs >= 0.5) out.push({ level: "warning", title: `คนไข้ที่กลับก่อนพบแพทย์ส่วนใหญ่มาจาก${top.clinic}`, detail: `${top.lwbs} จาก ${st.counts.lwbs} คน` });
  }

  const rank = { critical: 0, warning: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]).slice(0, 5);
}

/** ขั้นที่เป็นคอขวด: รวมเวลารอของทุกคน (คน×นาที) มากที่สุด */
export function bottleneck(st) {
  const waits = st.stage.filter((s) => !STAGES.find((x) => x.key === s.key).service && s.n >= 3);
  if (!waits.length) return null;
  return waits.reduce((a, b) => ((b.mean || 0) * b.n > (a.mean || 0) * a.n ? b : a)).key;
}
