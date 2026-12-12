// ผู้ช่วยโหมดออฟไลน์ของ OPD: จับคำสำคัญในคำถาม แล้วตอบจากสถิติจริงของข้อมูลบนหน้า (ไม่เรียก AI ไม่มีค่าใช้จ่าย)
// ตอบได้เฉพาะคำถามแบบตัวอย่าง คำถามอิสระให้ใช้โหมด AI จริง
import { CLINICS, STAGES, computeStats, insights, bottleneck, toHHMM } from "./opd-stats.js";

export const OPD_EXAMPLES = [
  "ตอนนี้ติดคอขวดที่จุดไหน",
  "คลินิกไหนเสร็จช้าที่สุด เพราะอะไร",
  "walk-in รอนานกว่าคนไข้นัดแค่ไหน",
  "มาช่วงกี่โมงรอหมอนานที่สุด",
  "ใครรอนานที่สุดตอนนี้",
];

const MIN = "เวลา (นาที)", PPL = "จำนวน (คน)";
const norm = (s) => s.toLowerCase().replace(/\s+/g, "");
const nf = (v) => (v == null ? "–" : Number(v).toLocaleString("th-TH"));
const stageOf = (key) => STAGES.find((s) => s.key === key);

const INTENTS = [
  ["bottleneck", /คอขวด|ติดตรงไหน|ติดที่|จุดไหน(?:ช้า|นาน)|ขั้นไหน|จุดไหน/],
  ["waiting", /ใคร|คิวไหน|คนไหน|รอนานที่สุดตอนนี้|ค้าง/],
  ["type", /walk-?in|วอล์?คอิน|นัด/],
  ["hour", /กี่โมง|ช่วงไหน|ช่วงเวลา|ชั่วโมง|แน่น|เช้า/],
  ["lwbs", /กลับก่อน|lwbs|ไม่รอ|หนีกลับ/],
  ["lab", /lab|แล็บ|แลบ|x-?ray|เอกซเรย์|เอ็กซเรย์/],
  ["clinic", /คลินิก|แผนก/],
  ["overview", /สรุป|ภาพรวม|วันนี้เป็น|เป็นยังไง|เป็นอย่างไร|overview/],
];

export function answerOpd(question, visits, settings) {
  if (!visits.length) return { answer: "ยังไม่มีข้อมูลคนไข้ กด \"เปิดตัวอย่าง\" หรือเพิ่มคนไข้ก่อน", charts: [], steps: [] };
  const q = norm(question);
  const clinic = CLINICS.find((c) => q.includes(norm(c)) || (c === "สูติ-นรีเวช" && /สูติ|นรีเวช/.test(q)) || (c === "ออร์โธปิดิกส์" && /ออร์โธ|กระดูก/.test(q)));
  const intent = INTENTS.find(([, re]) => re.test(q))?.[0];
  const st = computeStats(visits, settings, clinic ? { clinic } : {});
  const steps = [{ tool: "get_overview", input: clinic ? { filters: { clinic } } : {} }];
  const where = clinic ? `${clinic}: ` : "";

  switch (intent) {
    case "bottleneck": {
      const hot = bottleneck(st);
      const s = st.stage.find((x) => x.key === hot);
      const waits = st.stage.filter((x) => !stageOf(x.key).service && x.median != null);
      const over = waits.filter((x) => x.limit != null && x.median > x.limit);
      const text = hot
        ? `${where}คอขวดอยู่ที่ **${s.name}** ค่ากลาง ${nf(s.median)} นาที (10% ที่ช้าสุดเกิน ${nf(s.p90)} นาที) มีคนผ่านจุดนี้ ${nf(s.n)} คน จึงรวมเวลารอมากที่สุด` +
          (over.length ? ` จุดที่ค่ากลางเกินเกณฑ์: ${over.map((x) => `${x.name} ${x.median}/${x.limit} นาที`).join(", ")}` : " ทุกจุดค่ากลางยังอยู่ในเกณฑ์")
        : "ข้อมูลยังน้อยเกินไปที่จะบอกคอขวด";
      return {
        answer: text, steps,
        charts: [{ type: "horizontal_bar", title: "ค่ากลางเวลาแต่ละจุด", labels: waits.map((x) => x.name), series: [{ name: "ค่ากลาง", values: waits.map((x) => x.median) }], metric_label: MIN }],
      };
    }
    case "waiting": {
      const top = st.waitingNow.slice(0, 5);
      if (!top.length) return { answer: `${where}ไม่มีคนไข้ค้างอยู่ ณ ${toHHMM(st.asOf)} น.`, charts: [], steps };
      const list = top.map((w) => `${w.queue} (${w.clinic}) ${w.stage} ${w.waited} นาที`).join("\n");
      const over = st.waitingNow.filter((w) => w.limit != null && w.waited > w.limit).length;
      return {
        answer: `${where}ณ ${toHHMM(st.asOf)} น. ยังอยู่ในระบบ ${nf(st.waitingNow.length)} คน รอเกินเกณฑ์ ${nf(over)} คน ที่รอนานสุด:\n${list}`,
        charts: [], steps: [...steps, { tool: "list_patients", input: { status: "waiting", limit: 5 } }],
      };
    }
    case "type": {
      const [appt, walk] = st.byType;
      const diff = walk.doctor != null && appt.doctor != null ? walk.doctor - appt.doctor : null;
      const text = diff == null ? "ข้อมูลยังไม่พอเทียบ walk-in กับคนไข้นัด"
        : `${where}walk-in รอพบแพทย์ค่ากลาง ${walk.doctor} นาที คนไข้นัด ${appt.doctor} นาที ` +
          (Math.abs(diff) < 5 ? "ใกล้เคียงกัน" : diff > 0 ? `walk-in รอนานกว่า **${diff} นาที**` : `คนไข้นัดรอนานกว่า **${-diff} นาที**`) +
          ` (walk-in ${walk.n} คน, นัด ${appt.n} คน) เวลารวมค่ากลาง ${nf(walk.total)} กับ ${nf(appt.total)} นาที`;
      return {
        answer: text, steps: [...steps, { tool: "compare_groups", input: { group_by: "type", metrics: ["doctor", "total"] } }],
        charts: [{ type: "bar", title: "คนไข้นัด กับ walk-in (ค่ากลาง)", labels: ["รอพบแพทย์", "เวลารวม"], series: st.byType.map((t) => ({ name: t.type, values: [t.doctor, t.total] })), metric_label: MIN }],
      };
    }
    case "hour": {
      const h = st.hourly;
      let worst = -1;
      h.doctorWait.forEach((w, i) => { if (w != null && h.count[i] >= 3 && (worst < 0 || w > h.doctorWait[worst])) worst = i; });
      const busiest = h.count.indexOf(Math.max(...h.count));
      const text = worst < 0 ? "ข้อมูลยังน้อยเกินไป"
        : `${where}คนที่มาช่วง **${h.labels[worst]}** รอพบแพทย์นานที่สุด ค่ากลาง ${h.doctorWait[worst]} นาที ` +
          `ช่วงที่คนมามากสุดคือ ${h.labels[busiest]} (${h.count[busiest]} คน) ` +
          (worst < busiest ? "คนที่มาก่อนแพทย์เริ่มตรวจต้องรอนานที่สุด" : "คิวสะสมจากช่วงที่คนแน่น");
      return {
        answer: text, steps: [...steps, { tool: "compare_groups", input: { group_by: "arrival_hour", metrics: ["doctor"] } }],
        charts: [{ type: "line", title: "รอพบแพทย์ ตามเวลาที่มาถึง", labels: h.labels, series: [{ name: "ค่ากลางรอพบแพทย์", values: h.doctorWait }], metric_label: MIN }],
      };
    }
    case "lwbs": {
      const by = st.perClinic.filter((c) => c.lwbs);
      return {
        answer: st.counts.lwbs
          ? `${where}กลับก่อนพบแพทย์ ${st.counts.lwbs} คน (${st.lwbsPct}%) ${by.map((c) => `${c.clinic} ${c.lwbs} คน`).join(", ")}`
          : `${where}ยังไม่มีคนไข้กลับก่อนพบแพทย์`,
        charts: [], steps: [...steps, { tool: "list_patients", input: { status: "left_before_doctor" } }],
      };
    }
    case "lab": {
      const s = st.stage.find((x) => x.key === "lab");
      return {
        answer: st.lab.nWith
          ? `${where}ส่ง Lab/X-ray ${st.counts.lab} คน รอผลค่ากลาง ${nf(s.median)} นาที คนที่ส่ง Lab ใช้เวลารวมค่ากลาง ${nf(st.lab.withLab)} นาที เทียบกับ ${nf(st.lab.noLab)} นาทีของคนที่ไม่ส่ง`
          : `${where}ยังไม่มีคนที่ส่ง Lab/X-ray แล้วเสร็จ`,
        charts: [], steps,
      };
    }
    case "clinic": {
      const cs = st.perClinic.filter((c) => c.done >= 3 && c.within != null).sort((a, b) => a.within - b.within);
      if (!cs.length) break;
      const w = cs[0];
      const late = w.firstSeen != null ? w.firstSeen - settings.docStart : 0;
      const text = `${w.clinic}เสร็จทันเกณฑ์ ${settings.total} นาทีน้อยที่สุด **${Math.round(w.within)}%** เวลารวมค่ากลาง ${w.medianTotal} นาที ` +
        (late > 15 ? `สาเหตุที่เห็นจากข้อมูล: แพทย์เริ่มตรวจคนแรก ${toHHMM(w.firstSeen)} ช้ากว่าตาราง ${late} นาที` : "แพทย์เริ่มตรวจตรงเวลา ต้องดูจำนวนแพทย์ต่อคนไข้เพิ่ม");
      const stagesNoLab = STAGES.map((s, i) => [s, i]).filter(([s]) => s.key !== "lab");
      return {
        answer: text, steps: [...steps, { tool: "compare_groups", input: { group_by: "clinic", metrics: stagesNoLab.map(([s]) => s.key), stat: "mean" } }],
        charts: [{
          type: "stacked_hbar", title: "เวลาแต่ละจุด แยกตามคลินิก (เฉลี่ย)", labels: st.perClinic.map((c) => c.clinic), metric_label: MIN,
          series: stagesNoLab.map(([s, i]) => ({ name: s.name, values: st.perClinic.map((c) => c.stageMeans[i]) })),
        }],
      };
    }
    default: break;
  }

  // ภาพรวม (หรือคำถามที่โหมดออฟไลน์ไม่เข้าใจ)
  const notes = insights(st).slice(0, 3);
  const lead = intent === "overview" || clinic ? "" : "โหมดออฟไลน์ตอบได้เฉพาะคำถามแบบตัวอย่าง ขอสรุปภาพรวมแทน\n";
  return {
    answer: `${lead}${where}คนไข้ ${nf(st.n)} คน เสร็จแล้ว ${nf(st.counts.done)} คน ทันเกณฑ์ ${st.settings.total} นาที ${nf(st.total.withinPct)}% ` +
      `รอพบแพทย์ค่ากลาง ${nf(st.doctor.median)} นาที` + (notes.length ? `\nจุดที่ควรดู: ${notes.map((n) => n.title).join(" · ")}` : ""),
    charts: [], steps,
  };
}

