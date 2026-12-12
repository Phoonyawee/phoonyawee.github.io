// MCP Server ของ OPD Flow Dashboard: tools สำหรับถามสถิติคิวผู้ป่วยนอก
// ข้อมูลมาจากเบราว์เซอร์ทีละคำถาม: backend สร้าง server นี้ในหน่วยความจำ ตอบเสร็จแล้วทิ้ง ไม่เก็บลงที่ไหน
// คำนวณด้วย opd-stats.js ไฟล์เดียวกับหน้า dashboard ตัวเลขที่ AI ตอบจึงตรงกับบนจอเสมอ
// รันเดี่ยวด้วยข้อมูลตัวอย่างได้ (stdio): claude mcp add opd -- node projects/ai-sales-dashboard/mcp-server/opd-server.js
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  CLINICS, VISIT_TYPES, RIGHTS, OUTCOMES, LWBS, NOSHOW, STAGES, TIME_FIELDS, DEFAULT_SETTINGS, attended,
  analyzeVisit, computeStats, insights, bottleneck, validateVisit, median, mean, p90, toHHMM,
} from "../../../public/projects/opd-dashboard/lib/opd-stats.js";
import {
  capacityOverview, clinicBaseline, whatIf, describeWhatIf, peakHour, doctorsNeeded, MAX_DOCTORS,
} from "../../../public/projects/opd-dashboard/lib/opd-capacity.js";
import { appointmentStats, appointmentInsights, ON_TIME } from "../../../public/projects/opd-dashboard/lib/opd-appointments.js";

export const MAX_VISITS = 2000;
const TIME_KEYS = TIME_FIELDS.map(([k]) => k);
const STAGE_KEYS = STAGES.map((s) => s.key);
const stageName = (k) => STAGES.find((s) => s.key === k)?.name;

// ---------- ตรวจข้อมูลที่ส่งมาจากเบราว์เซอร์ (รับเฉพาะช่องที่รู้จัก ไม่มีชื่อหรือ HN) ----------
const minute = (x) => (Number.isInteger(x) && x >= 0 && x < 24 * 60 ? x : null);
const limitNum = (x, lo, hi, fallback) => (Number.isFinite(x) && x >= lo && x <= hi ? Math.round(x) : fallback);

export function sanitizeVisits(raw) {
  if (!Array.isArray(raw)) throw new Error("visits ต้องเป็น array");
  if (raw.length > MAX_VISITS) throw new Error(`ส่งได้ไม่เกิน ${MAX_VISITS} คน`);
  const seen = new Set();
  const out = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const v = {
      queue: String(r.queue ?? "").slice(0, 12),
      clinic: CLINICS.includes(r.clinic) ? r.clinic : null,
      type: VISIT_TYPES.includes(r.type) ? r.type : "walk-in",
      right: RIGHTS.includes(r.right) ? r.right : "",
      lab: r.lab === true,
      outcome: OUTCOMES.includes(r.outcome) ? r.outcome : "",
    };
    for (const k of TIME_KEYS) v[k] = minute(r[k]);
    v.appt = v.type === "นัด" ? minute(r.appt) : null;
    if (!v.lab) v.labDone = null;
    if (!v.clinic || seen.has(v.queue) || validateVisit(v)) continue; // แถวที่ไม่ถูกต้องข้ามไป (หน้าเว็บตรวจแล้วชั้นหนึ่ง)
    seen.add(v.queue);
    out.push(v);
  }
  return out;
}

export function sanitizeSettings(raw = {}) {
  const d = DEFAULT_SETTINGS;
  const lim = raw.limits || {};
  return {
    asOf: limitNum(raw.asOf, 0, 24 * 60 - 1, 11 * 60),
    docStart: limitNum(raw.docStart, 0, 24 * 60 - 1, d.docStart),
    total: limitNum(raw.total, 10, 600, d.total),
    limits: Object.fromEntries(Object.entries(d.limits).map(([k, v]) => [k, v == null ? null : limitNum(lim[k], 1, 300, v)])),
  };
}

// ---------- ตัวช่วยคำนวณ ----------
const METRICS = {
  total: { label: "เวลารวมตั้งแต่มาถึงจนเสร็จ (เฉพาะคนที่เสร็จแล้ว)", unit: "min" },
  ...Object.fromEntries(STAGES.map((s) => [s.key, { label: s.service ? "เวลาพบแพทย์ (เวลาตรวจ)" : `เวลา${s.name}`, unit: "min" }])),
  patients: { label: "จำนวนคนไข้", unit: "people" },
  waiting_now: { label: "จำนวนคนที่ยังอยู่ในระบบตอนนี้", unit: "people" },
  lwbs: { label: "จำนวนคนที่กลับก่อนพบแพทย์", unit: "people" },
  over_limit: { label: "จำนวนคนที่รอพบแพทย์เกินเกณฑ์", unit: "people" },
  within_pct: { label: "% คนที่เสร็จทันเกณฑ์เวลารวม", unit: "pct" },
};
const UNIT_LABEL = { min: "เวลา (นาที)", people: "จำนวน (คน)", pct: "สัดส่วน (%)" };
const STATS = { median, mean, p90 };
const STAT_TH = { median: "ค่ากลาง", mean: "ค่าเฉลี่ย", p90: "P90" };

const filterSchema = z.object({
  clinic: z.enum(CLINICS).optional(),
  type: z.enum(VISIT_TYPES).optional(),
  right: z.enum(RIGHTS).optional(),
}).describe("ตัวกรอง ไม่ใส่ = ทุกคน");

const GROUPS = {
  clinic: { label: "คลินิก", key: (v) => v.clinic, order: (vs) => CLINICS.filter((c) => vs.some((v) => v.clinic === c)) },
  type: { label: "ประเภท", key: (v) => v.type, order: () => VISIT_TYPES },
  right: { label: "สิทธิ์", key: (v) => v.right || "ไม่ระบุ", order: (vs) => [...RIGHTS, ...(vs.some((v) => !v.right) ? ["ไม่ระบุ"] : [])] },
  arrival_hour: {
    label: "ชั่วโมงที่มาถึง",
    key: (v) => `${toHHMM(Math.floor(v.arrive / 60) * 60)}`,
    order: (vs) => {
      if (!vs.length) return [];
      const hs = vs.map((v) => Math.floor(v.arrive / 60));
      const out = [];
      for (let h = Math.min(...hs); h <= Math.max(...hs); h++) out.push(toHHMM(h * 60));
      return out;
    },
  },
  outcome: { label: "ผลลัพธ์", key: (v) => v.outcome || "ยังรับบริการอยู่", order: () => ["ยังรับบริการอยู่", ...OUTCOMES.filter((o) => o && o !== NOSHOW)] },
};

const applyFilters = (vs, f = {}) => vs.filter((v) =>
  (!f.clinic || v.clinic === f.clinic) && (!f.type || v.type === f.type) && (!f.right || v.right === f.right));

function metricValue(vs, metric, stat, settings) {
  const done = vs.filter((v) => v.status === "done");
  switch (metric) {
    case "patients": return vs.length;
    case "waiting_now": return vs.filter((v) => v.status === "active").length;
    case "lwbs": return vs.filter((v) => v.status === "lwbs").length;
    case "over_limit": return vs.filter((v) => v.stages.doctor != null && v.stages.doctor > settings.limits.doctor).length;
    case "within_pct": return done.length ? Math.round((done.filter((v) => v.total <= settings.total).length / done.length) * 1000) / 10 : null;
    case "total": return STATS[stat](done.map((v) => v.total));
    default: return STATS[stat](vs.map((v) => v.stages[metric]));
  }
}

const reply = (data) => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });
const fail = (e) => ({ content: [{ type: "text", text: `Error: ${e.message}` }], isError: true });
const tool = (fn) => async (args) => { try { return reply(fn(args)); } catch (e) { return fail(e); } };

/**
 * สร้าง MCP server สำหรับข้อมูลชุดหนึ่ง
 * @param {{visits: object[], settings: object}} data ผ่าน sanitizeVisits/sanitizeSettings แล้ว
 */
export function createOpdServer({ visits, settings }) {
  const asOf = settings.asOf;
  const analyzed = attended(visits).map((v) => analyzeVisit(v, asOf)); // คนไม่มาตามนัดดูได้จาก tool appointments
  const server = new McpServer({ name: "opd-mcp-server", version: "1.0.0" });

  server.registerTool(
    "get_overview",
    {
      title: "OPD overview",
      description:
        "ภาพรวมของ OPD ณ เวลาที่ดูข้อมูล: จำนวนคนไข้ เวลารวม ทันเกณฑ์กี่ % รอพบแพทย์ กลับก่อนพบแพทย์ " +
        "ค่ากลาง/P90 ของแต่ละขั้นตอน ขั้นที่เป็นคอขวด เวลาที่แพทย์แต่ละคลินิกเริ่มตรวจ และจุดผิดปกติที่ระบบตรวจเจอ (insights) " +
        "ควรเรียกก่อนเป็นอย่างแรกเกือบทุกคำถาม",
      inputSchema: { filters: filterSchema.optional() },
    },
    tool(({ filters = {} }) => {
      const st = computeStats(visits, settings, filters);
      const hot = bottleneck(st);
      return {
        as_of: toHHMM(asOf),
        criteria: {
          total_minutes: settings.total, doctor_start: toHHMM(settings.docStart),
          wait_limits_minutes: Object.fromEntries(Object.entries(settings.limits).filter(([, v]) => v != null).map(([k, v]) => [stageName(k), v])),
        },
        patients: st.n,
        status: { done: st.counts.done, in_system_now: st.counts.active, left_before_doctor: st.counts.lwbs, admit: st.counts.admit, refer: st.counts.refer, sent_lab: st.counts.lab },
        by_type: Object.fromEntries(st.counts.type),
        total_minutes: { median: st.total.median, p90: st.total.p90, within_limit: st.total.within, within_pct: st.total.withinPct },
        doctor_wait: { median: st.doctor.median, over_limit: st.doctor.over, over_pct: st.doctor.overPct },
        lwbs_pct: st.lwbsPct,
        stages: st.stage.map((s) => ({ stage: s.name, key: s.key, n: s.n, median: s.median, p90: s.p90, limit: s.limit })),
        bottleneck: hot ? { stage: stageName(hot), why: "รวมเวลารอของทุกคน (คน × นาที) มากที่สุด" } : null,
        clinics: st.perClinic.map((c) => ({
          clinic: c.clinic, patients: c.n, done: c.done, within_pct: c.within, median_total: c.medianTotal, lwbs: c.lwbs,
          first_patient_seen: c.firstSeen != null ? toHHMM(c.firstSeen) : null,
          late_start_minutes: c.firstSeen != null ? c.firstSeen - settings.docStart : null,
        })),
        insights: insights(st).map((n) => ({ level: n.level, title: n.title, detail: n.detail })),
      };
    })
  );

  server.registerTool(
    "compare_groups",
    {
      title: "Compare groups",
      description:
        "เปรียบเทียบตัวชี้วัดระหว่างกลุ่ม คืน labels และ series (ใช้เป็น source ของกราฟได้)\n" +
        "metrics: " + Object.entries(METRICS).map(([k, v]) => `${k}=${v.label}`).join(", ") + "\n" +
        "ตัวชี้วัดเวลา (total และชื่อขั้นตอน) ใช้ stat เลือก median/mean/p90 ทุก metric ในครั้งเดียวต้องหน่วยเดียวกัน " +
        "ใส่หลาย metric = หลาย series (เช่น เวลาทุกขั้นตอนแยกตามคลินิก) หรือใช้ split_by แยก series ตามมิติที่สองแทน (metric เดียว)",
      inputSchema: {
        group_by: z.enum(Object.keys(GROUPS)).describe("มิติหลัก (แกน X)"),
        metrics: z.array(z.enum(Object.keys(METRICS))).min(1).max(6),
        stat: z.enum(Object.keys(STATS)).default("median").describe("สำหรับตัวชี้วัดเวลา"),
        split_by: z.enum(["type", "clinic", "right", "outcome"]).optional().describe("แยก series ตามมิติที่สอง (ใช้ได้เมื่อมี metric เดียว)"),
        filters: filterSchema.optional(),
      },
    },
    tool(({ group_by, metrics, stat = "median", split_by, filters = {} }) => {
      const units = new Set(metrics.map((m) => METRICS[m].unit));
      if (units.size > 1) throw new Error("metrics ที่ขอมีหลายหน่วย ให้แยกเรียกทีละหน่วย");
      if (split_by && metrics.length > 1) throw new Error("ใช้ split_by ได้เมื่อมี metric เดียว");
      if (split_by === group_by) throw new Error("split_by ต้องต่างจาก group_by");
      const vs = applyFilters(analyzed, filters);
      const g = GROUPS[group_by];
      const labels = g.order(vs);
      const unit = [...units][0];
      const statWord = unit === "min" ? `${STAT_TH[stat]} ` : "";
      let series;
      if (split_by) {
        const s = GROUPS[split_by];
        series = s.order(vs).map((name) => ({
          name,
          values: labels.map((l) => metricValue(vs.filter((v) => g.key(v) === l && s.key(v) === name), metrics[0], stat, settings)),
        })).filter((x) => x.values.some((y) => y));
      } else {
        series = metrics.map((m) => ({
          name: `${statWord}${METRICS[m].label}`.trim(),
          values: labels.map((l) => metricValue(vs.filter((v) => g.key(v) === l), m, stat, settings)),
        }));
      }
      const sizes = labels.map((l) => vs.filter((v) => g.key(v) === l).length);
      return { group_by: g.label, labels, series, patients_per_group: sizes, metric_label: UNIT_LABEL[unit], note: "null = ไม่มีข้อมูลในกลุ่มนั้น" };
    })
  );

  server.registerTool(
    "list_patients",
    {
      title: "List patients",
      description:
        "รายการคนไข้ (เลขคิว ไม่มีชื่อ) ตามเงื่อนไข เช่น คนที่ยังรออยู่เรียงจากรอนานสุด หรือคนที่รอพบแพทย์เกิน X นาที " +
        "แต่ละแถวมีเวลาแต่ละขั้น (นาที) ขั้นที่กำลังรอ และรอมาแล้วกี่นาที",
      inputSchema: {
        status: z.enum(["waiting", "done", "left_before_doctor", "all"]).default("waiting"),
        stage: z.enum(STAGE_KEYS).optional().describe("เฉพาะคนที่กำลังรอขั้นนี้อยู่ (ใช้กับ status=waiting)"),
        min_wait: z.number().int().min(0).optional().describe("กรองคนที่ใช้เวลาในขั้น stage (หรือรออยู่ตอนนี้ ถ้า status=waiting) อย่างน้อยกี่นาที"),
        filters: filterSchema.optional(),
        sort: z.enum(["longest", "arrival"]).default("longest"),
        limit: z.number().int().min(1).max(30).default(10),
      },
    },
    tool(({ status = "waiting", stage, min_wait, filters = {}, sort = "longest", limit = 10 }) => {
      const want = { waiting: "active", done: "done", left_before_doctor: "lwbs" }[status];
      let vs = applyFilters(analyzed, filters).filter((v) => !want || v.status === want);
      const waitOf = (v) => (status === "waiting" ? v.current?.waited : stage ? v.stages[stage] : v.total) ?? null;
      if (status === "waiting" && stage) vs = vs.filter((v) => v.current?.key === stage);
      if (status !== "waiting" && stage) vs = vs.filter((v) => v.stages[stage] != null);
      if (min_wait != null) vs = vs.filter((v) => (waitOf(v) ?? -1) >= min_wait);
      vs.sort(sort === "arrival" ? (a, b) => a.arrive - b.arrive : (a, b) => (waitOf(b) ?? -1) - (waitOf(a) ?? -1));
      return {
        matched: vs.length,
        shown: Math.min(limit, vs.length),
        patients: vs.slice(0, limit).map((v) => ({
          queue: v.queue, clinic: v.clinic, type: v.type, right: v.right || null, arrived: toHHMM(v.arrive),
          status: { active: "อยู่ในระบบ", done: "เสร็จแล้ว", lwbs: LWBS }[v.status],
          now_waiting_at: v.current?.name ?? null, waited_minutes: v.current?.waited ?? null,
          total_minutes: v.total,
          stage_minutes: Object.fromEntries(STAGES.filter((s) => v.stages[s.key] != null).map((s) => [s.name, v.stages[s.key]])),
          outcome: v.outcome || null,
        })),
      };
    })
  );

  server.registerTool(
    "doctor_capacity",
    {
      title: "Doctor capacity and what-if",
      description:
        "กำลังแพทย์เทียบจำนวนคนไข้รายชั่วโมง ด้วยแบบจำลองคิวพบแพทย์จากข้อมูลชุดนี้ (มาก่อนได้ก่อน ตามเวลาที่คัดกรองเสร็จ)\n" +
        "ไม่ใส่ clinic = ตารางทุกคลินิก: จำนวนแพทย์ที่เห็นในข้อมูล เวลาเริ่มตรวจ เวลาตรวจต่อคน ชั่วโมงที่คนมาเกินที่รับได้ " +
        "P90 ของเวลารอพบแพทย์ ถ้าเริ่มตรงเวลาจะเป็นเท่าไร และต้องมีแพทย์กี่คนจึงจะให้ 90% รอไม่เกินเกณฑ์\n" +
        "ใส่ clinic = ลองปรับ (what-if): doctors, start, service_minutes (ไม่ใส่ = ค่าเดิมจากข้อมูล) คืนผลก่อน/หลัง และ labels/series รายชั่วโมง " +
        "(ใช้เป็น source ของกราฟ chart_type bar ได้: แท่ง = คนไข้พร้อมพบแพทย์ เส้น = ที่แพทย์รับได้)\n" +
        "เป็นการประมาณจากแบบจำลอง ไม่ได้รวมการเรียกตามเวลานัด ควรบอกผู้ใช้ว่าเป็นค่าประมาณ",
      inputSchema: {
        clinic: z.enum(CLINICS).optional(),
        doctors: z.number().int().min(1).max(MAX_DOCTORS).optional().describe("จำนวนแพทย์ที่อยากลอง"),
        start: z.string().regex(/^\d{1,2}:\d{2}$/).optional().describe("เวลาเริ่มตรวจที่อยากลอง HH:MM"),
        service_minutes: z.number().int().min(1).max(120).optional().describe("เวลาตรวจต่อคนที่อยากลอง (นาที)"),
      },
    },
    tool(({ clinic, doctors, start, service_minutes }) => {
      const limit = settings.limits.doctor;
      const target = `90% ของคนไข้รอพบแพทย์ไม่เกิน ${limit} นาที`;
      if (!clinic) {
        return {
          target,
          scheduled_start: toHHMM(settings.docStart),
          clinics: capacityOverview(visits, settings, CLINICS).map((r) => ({
            clinic: r.clinic, patients: r.patients,
            doctors_seen: r.doctors, start: toHHMM(r.start), late_start_minutes: r.lateMinutes, service_minutes: r.svc,
            estimated: Object.keys(r.guessed).filter((k) => r.guessed[k]),
            ready_before_doctor_start: r.readyBeforeStart,
            busiest_hour: r.peak ? { hour: r.peak.label, ready_patients: r.peak.demand, doctor_capacity: r.peak.capacity } : null,
            wait_minutes: { median: r.median, p90: r.p90, over_limit: r.over },
            p90_if_start_on_time: r.onTimeP90,
            doctors_needed: r.needed ?? "เพิ่มแพทย์อย่างเดียวไม่พอ (คนมารอก่อนแพทย์เริ่มนานเกินไป)",
            doctors_needed_if_on_time: r.neededOnTime,
          })),
        };
      }
      if (!visits.some((v) => v.clinic === clinic)) throw new Error(`ไม่มีคนไข้ของ${clinic}ในข้อมูลชุดนี้`);
      const base = clinicBaseline(visits, settings, clinic);
      const startMin = start != null ? Number(start.split(":")[0]) * 60 + Number(start.split(":")[1]) : undefined;
      if (startMin != null && (startMin < 0 || startMin >= 24 * 60)) throw new Error("start ต้องเป็นเวลา HH:MM");
      const w = whatIf(base, { doctors, start: startMin, svc: service_minutes }, limit);
      const fmt = (x) => ({ doctors: x.doctors, start: toHHMM(x.start), service_minutes: x.svc, wait_median: x.median, wait_p90: x.p90, over_limit: x.over, last_patient_done: toHHMM(x.lastEnd) });
      const changed = w.after.doctors !== w.before.doctors || w.after.start !== w.before.start || w.after.svc !== w.before.svc;
      const peak = peakHour(w);
      return {
        clinic, patients: w.patients, target,
        baseline_from_data: fmt(w.before),
        scenario: changed ? fmt(w.after) : null,
        summary: describeWhatIf(w, limit),
        busiest_hour: peak ? { hour: peak.label, ready_patients: peak.demand, doctor_capacity: peak.capacity } : null,
        doctors_needed: doctorsNeeded(base, { limit }) ?? "เพิ่มแพทย์อย่างเดียวไม่พอ",
        labels: w.hourly.labels,
        series: [
          { name: "คนไข้พร้อมพบแพทย์", values: w.hourly.demand },
          { name: "ค่าเดิม", values: w.hourly.capacityBefore, as: "line", stepped: true },
          ...(changed ? [{ name: "ลองปรับ", values: w.hourly.capacityAfter, as: "line", stepped: true, dashed: true }] : []),
        ],
        wait_by_hour: { labels: w.hourly.labels, before: w.hourly.waitBefore, after: changed ? w.hourly.waitAfter : null },
        metric_label: "จำนวน (คน/ชั่วโมง)",
        note: "series ค่าเดิม/ลองปรับ = จำนวนที่แพทย์รับได้ต่อชั่วโมง ตัวเลขเป็นค่าประมาณจากแบบจำลอง",
      };
    })
  );

  server.registerTool(
    "appointments",
    {
      title: "Appointments: no-show and arrival vs appointment time",
      description:
        "คนไข้นัด (เฉพาะนัดที่ถึงเวลาแล้ว ณ as_of): ไม่มาตามนัดกี่คน/กี่ % แยกคลินิกและช่วงเวลานัด, " +
        "มาก่อนเวลานัดกี่นาที (การกระจาย), ได้พบแพทย์ภายใน " + ON_TIME + " นาทีหลังเวลานัดกี่ %, " +
        "เวลาแพทย์ที่ว่างจากคนไม่มา และจุดที่ควรดู คืน labels/series ตามชั่วโมงนัด (มา/ไม่มา) ใช้เป็น source ของกราฟ stacked_bar ได้",
      inputSchema: { filters: z.object({ clinic: z.enum(CLINICS).optional(), right: z.enum(RIGHTS).optional() }).optional() },
    },
    tool(({ filters = {} }) => {
      const a = appointmentStats(visits, settings, filters);
      if (!a.booked) throw new Error("ไม่มีคนไข้นัดที่ถึงเวลานัดแล้วในข้อมูลชุดนี้ (ต้องมีเวลานัดในข้อมูล)");
      return {
        as_of: toHHMM(asOf),
        booked_due: a.booked, came: a.came, no_show: a.noShow, no_show_pct: a.noShowPct, not_due_yet: a.notDueYet,
        arrived_before_appointment_median_minutes: a.earlyMedian,
        arrived_over_1h_early: { patients: a.veryEarly, pct: a.veryEarlyPct, doctor_wait_median: a.veryEarlyWait, others_doctor_wait_median: a.othersWait },
        seen_within_minutes_of_appointment: { minutes: ON_TIME, pct: a.onTimePct, of_patients: a.judged, delay_median: a.delayMedian },
        doctor_minutes_freed_by_no_show: a.freedMinutes,
        clinics: a.byClinic.map((c) => ({
          clinic: c.clinic, booked: c.booked, no_show: c.noShow, no_show_pct: c.noShowPct,
          early_median: c.earlyMedian, seen_delay_median: c.delayMedian, seen_on_time_pct: c.onTimePct, freed_minutes: c.freedMinutes,
        })),
        arrival_vs_appointment: a.arrival,
        insights: appointmentInsights(a),
        labels: a.bySlot.labels,
        series: [{ name: "มาตามนัด", values: a.bySlot.came }, { name: "ไม่มาตามนัด", values: a.bySlot.noShow }],
        metric_label: "จำนวน (คน)",
        note: "labels = ชั่วโมงของเวลานัด, delay ติดลบ = ได้พบแพทย์ก่อนเวลานัด",
      };
    })
  );

  return server;
}

// รันเป็น process เดี่ยว (stdio) ด้วยข้อมูลตัวอย่าง
if (import.meta.url === `file://${process.argv[1]}`) {
  const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js");
  const { generateSample, SAMPLE_AS_OF } = await import("../../../public/projects/opd-dashboard/lib/sample-data.js");
  const server = createOpdServer({ visits: sanitizeVisits(generateSample()), settings: sanitizeSettings({ ...DEFAULT_SETTINGS, asOf: SAMPLE_AS_OF }) });
  await server.connect(new StdioServerTransport());
}
