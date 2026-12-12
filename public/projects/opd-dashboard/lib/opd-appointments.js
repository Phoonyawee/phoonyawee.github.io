// คนไข้นัด: ไม่มาตามนัด, มาก่อน/หลังเวลานัด, และได้พบแพทย์ตรงเวลานัดไหม
// ใช้ได้ทั้งในเบราว์เซอร์และ Node (MCP server ใช้ไฟล์นี้ ตัวเลขที่ AI ตอบจึงตรงกับบนจอ)
import { CLINICS, NOSHOW, median, toHHMM } from "./opd-stats.js";

export const ON_TIME = 30; // ได้พบแพทย์ภายใน 30 นาทีหลังเวลานัด = ตรงนัด
export const VERY_EARLY = 60; // มาก่อนนัดเกิน 1 ชั่วโมง
// ช่วงเวลามาถึงเทียบเวลานัด (นาที, ลบ = มาก่อน)
export const ARRIVAL_BINS = [
  { label: "ก่อน >60 นาที", lo: -Infinity, hi: -60 },
  { label: "ก่อน 30–60", lo: -60, hi: -30 },
  { label: "ก่อน 15–30", lo: -30, hi: -15 },
  { label: "ตรงเวลา ±15", lo: -15, hi: 15 },
  { label: "สาย 15–30", lo: 15, hi: 30 },
  { label: "สาย >30", lo: 30, hi: Infinity },
];

const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
const hourOf = (m) => Math.floor(m / 60);

/**
 * @param {object[]} visits ข้อมูลดิบ (รวมคนที่ไม่มาตามนัด)
 * @param {{asOf:number}} settings
 * @param {{clinic?:string, right?:string}} filters
 */
export function appointmentStats(visits, settings, filters = {}) {
  const asOf = settings.asOf;
  // นับเฉพาะนัดที่ถึงเวลาแล้ว: คนที่ยังไม่ถึงเวลานัดยังบอกไม่ได้ว่าจะมาไหม
  const appts = visits.filter((v) => v.type === "นัด" && v.appt != null && v.appt <= asOf &&
    (!filters.clinic || v.clinic === filters.clinic) && (!filters.right || v.right === filters.right));
  const noShow = appts.filter((v) => v.outcome === NOSHOW);
  const came = appts.filter((v) => v.outcome !== NOSHOW && v.arrive != null);

  const early = came.map((v) => v.appt - v.arrive); // บวก = มาก่อนนัด
  const seen = came.filter((v) => v.docIn != null);
  const delay = seen.map((v) => v.docIn - v.appt); // พบแพทย์ช้ากว่าเวลานัดกี่นาที
  const onTime = delay.filter((d) => d <= ON_TIME).length;
  // ยังไม่ได้พบแพทย์ แต่เลยเวลานัดเกินเกณฑ์แล้ว = ไม่ตรงนัดแน่นอน
  const lateWaiting = came.filter((v) => v.docIn == null && v.outcome === "" && asOf - v.appt > ON_TIME).length;

  // คนที่มาก่อนนัดมาก รอพบแพทย์นานกว่าคนอื่นแค่ไหน (นับตั้งแต่คัดกรองเสร็จ)
  const docWait = (v) => (v.docIn != null ? v.docIn - (v.screen ?? v.arrive) : null);
  const veryEarly = came.filter((v) => v.appt - v.arrive > VERY_EARLY);
  const others = came.filter((v) => v.appt - v.arrive <= VERY_EARLY);

  const clinics = CLINICS.filter((c) => appts.some((v) => v.clinic === c));
  const svcOf = (c) => median(visits.filter((v) => v.clinic === c && v.docIn != null && v.docOut != null).map((v) => v.docOut - v.docIn)) ?? 10;
  const byClinic = clinics.map((c) => {
    const a = appts.filter((v) => v.clinic === c);
    const ns = a.filter((v) => v.outcome === NOSHOW).length;
    const cm = came.filter((v) => v.clinic === c);
    const sd = cm.filter((v) => v.docIn != null).map((v) => v.docIn - v.appt);
    return {
      clinic: c, booked: a.length, came: cm.length, noShow: ns, noShowPct: pct(ns, a.length),
      earlyMedian: median(cm.map((v) => v.appt - v.arrive)),
      delayMedian: median(sd),
      onTimePct: pct(sd.filter((d) => d <= ON_TIME).length, sd.length + cm.filter((v) => v.docIn == null && v.outcome === "" && asOf - v.appt > ON_TIME).length),
      freedMinutes: ns * svcOf(c), // เวลาแพทย์ที่ว่างจากคนไม่มา = รับ walk-in เพิ่มได้
    };
  });

  // รายชั่วโมงตามเวลานัด
  const hours = [];
  if (appts.length) for (let h = Math.min(...appts.map((v) => hourOf(v.appt))); h <= Math.max(...appts.map((v) => hourOf(v.appt))); h++) hours.push(h);
  const inHour = (h) => appts.filter((v) => hourOf(v.appt) === h);

  return {
    booked: appts.length, came: came.length, noShow: noShow.length, noShowPct: pct(noShow.length, appts.length),
    notDueYet: visits.filter((v) => v.type === "นัด" && v.appt != null && v.appt > asOf && v.outcome !== NOSHOW).length,
    earlyMedian: median(early),
    veryEarly: veryEarly.length, veryEarlyPct: pct(veryEarly.length, came.length),
    veryEarlyWait: median(veryEarly.map(docWait)), othersWait: median(others.map(docWait)),
    delayMedian: median(delay), onTime, judged: seen.length + lateWaiting, onTimePct: pct(onTime, seen.length + lateWaiting),
    freedMinutes: byClinic.reduce((s, c) => s + c.freedMinutes, 0),
    byClinic,
    bySlot: {
      labels: hours.map((h) => toHHMM(h * 60)),
      came: hours.map((h) => inHour(h).filter((v) => v.outcome !== NOSHOW).length),
      noShow: hours.map((h) => inHour(h).filter((v) => v.outcome === NOSHOW).length),
    },
    arrival: ARRIVAL_BINS.map((b) => ({ label: b.label, n: came.filter((v) => { const d = v.arrive - v.appt; return d >= b.lo && d < b.hi; }).length })),
  };
}

/** จุดที่ควรดูเรื่องการนัด (กฎตายตัว เขียนสั้นแบบที่หัวหน้าพยาบาลจด) */
export function appointmentInsights(a) {
  const out = [];
  if (a.booked < 5) return out;
  const MIN = 5;
  const worst = a.byClinic.filter((c) => c.booked >= MIN).sort((x, y) => y.noShowPct - x.noShowPct)[0];
  if (worst && worst.noShowPct >= 15 && worst.noShowPct >= (a.noShowPct ?? 0) + 5) {
    out.push({ level: "warning", title: `${worst.clinic}ไม่มาตามนัด ${worst.noShowPct}%`, detail: `${worst.noShow} จาก ${worst.booked} นัด สูงกว่าภาพรวม ${a.noShowPct}% ควรโทร/ส่งข้อความเตือนก่อนวันนัด` });
  }
  if (a.noShow && a.freedMinutes >= 30) {
    out.push({ level: "info", title: `คนไม่มาตามนัดทำให้แพทย์มีเวลาว่างราว ${a.freedMinutes} นาที`, detail: "ใช้รับ walk-in หรือเลื่อนคิวนัดถัดไปขึ้นมาได้" });
  }
  if (a.veryEarly >= MIN && a.veryEarlyWait != null && a.othersWait != null && a.veryEarlyWait - a.othersWait >= 15) {
    out.push({ level: "info", title: `${a.veryEarlyPct}% ของคนไข้นัดมาก่อนเวลานัดเกิน 1 ชั่วโมง`, detail: `กลุ่มนี้รอพบแพทย์ค่ากลาง ${a.veryEarlyWait} นาที เทียบกับ ${a.othersWait} นาที แจ้งให้มาตามเวลานัดช่วยลดความแออัดได้` });
  }
  if (a.onTimePct != null && a.judged >= MIN && a.onTimePct < 60) {
    out.push({ level: a.onTimePct < 40 ? "critical" : "warning", title: `คนไข้นัดได้พบแพทย์ตรงนัดแค่ ${a.onTimePct}%`, detail: `ภายใน ${ON_TIME} นาทีหลังเวลานัด · ค่ากลางช้ากว่านัด ${a.delayMedian} นาที` });
  }
  const rank = { critical: 0, warning: 1, info: 2 };
  return out.sort((x, y) => rank[x.level] - rank[y.level]);
}
