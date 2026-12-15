// สรุปข้อมูลคิว Helpdesk สำหรับแชท (ออฟไลน์และ MCP server ใช้ไฟล์เดียวกัน ตัวเลขที่ตอบจึงตรงกับบนจอเสมอ)
// รับ items = evaluate(state, now) ไม่มี DOM ใช้ได้ทั้งเบราว์เซอร์และ Node
// ไม่คืนชื่อหรืออีเมลผู้แจ้ง (บอกเฉพาะแผนก) เพราะผลของ tool ถูกส่งให้ AI
import { MODULES, CATEGORIES, PRIORITIES, STATUSES, AGENTS, DEFAULT_CALENDAR } from "./catalog.js";
import { durationText } from "./sla.js";
import { isOpen, queueClock, reportData, statusOf } from "./workflow.js";

const ms = (t) => (typeof t === "number" ? t : Date.parse(t));
const TH_MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
/** เวลาไทยแบบสั้น เช่น "15 ธ.ค. 10:00" (คำนวณเอง ไม่พึ่ง locale ของเครื่อง) */
export function thaiTime(t, cal = DEFAULT_CALENDAR) {
  if (!t) return null;
  const d = new Date(ms(t) + cal.offsetMinutes * 60_000);
  const hh = String(d.getUTCHours()).padStart(2, "0"), mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${d.getUTCDate()} ${TH_MONTHS[d.getUTCMonth()]} ${hh}:${mm}`;
}

export const SLA_STATES = { breached: "เกิน SLA", at_risk: "ใกล้เกิน", running: "ปกติ", paused: "หยุดนับ (รอผู้แจ้ง)", met: "ทันเวลา" };
export const agentName = (id) => AGENTS.find((a) => a.id === id)?.name ?? id;

/** นาฬิกา SLA ที่สำคัญตอนนี้ (ยังไม่ตอบ = เวลาตอบ, ตอบแล้ว = เวลาแก้) พร้อมข้อความ */
export function slaClock(it) {
  const c = queueClock(it);
  const kind = c.kind === "response" ? "ตอบครั้งแรก" : "แก้ไข";
  const left = c.state === "breached" ? `เกินมา ${durationText(-c.left)}` : c.state === "met" ? "ทันเวลา" : c.state === "paused" ? `เหลือ ${durationText(c.left)} (หยุดนับ)` : `เหลือ ${durationText(c.left)}`;
  return { clock: kind, state: c.state, state_label: SLA_STATES[c.state], used_pct: c.pct, text: `${kind}: ${left}` };
}

export const ticketRow = (it) => ({
  id: it.id,
  subject: it.subject,
  dept: it.requester?.dept || "",
  module: MODULES[it.module]?.name ?? it.module,
  category: CATEGORIES[it.category] ?? it.category,
  priority: it.priority,
  status: STATUSES[it.status],
  assignee: agentName(it.assignee),
  created: thaiTime(it.createdAt),
  sla: slaClock(it),
  kb: it.kb,
});

/**
 * ค้นหาเรื่องตามเงื่อนไข
 * status: open (ยังไม่เสร็จ) | all | รหัสสถานะ, sla: breached/at_risk/paused/running/met (ดูนาฬิกาที่สำคัญตอนนี้)
 */
export function findTickets(items, { status = "open", module, priority, assignee, sla, text, kb } = {}) {
  const q = String(text || "").trim().toLowerCase();
  const who = assignee ? AGENTS.find((a) => a.id === assignee || a.name.startsWith(String(assignee).trim()))?.id ?? "?" : null;
  return items.filter((it) =>
    (status === "all" || (status === "open" ? isOpen(it) : it.status === status)) &&
    (!module || it.module === module) &&
    (!priority || it.priority === priority) &&
    (!who || it.assignee === who) &&
    (!sla || queueClock(it).state === sla) &&
    (!kb || it.kb === kb) &&
    (!q || `${it.id} ${it.subject} ${it.body}`.toLowerCase().includes(q)));
}

const SEVERITY = { breached: 0, at_risk: 1, running: 2, paused: 3, met: 4 };
/** เรียงงานเปิดตามความเสี่ยง SLA แล้วความเร่งด่วน */
export const byUrgency = (items) => [...items].sort((a, b) => {
  const ca = queueClock(a), cb = queueClock(b);
  return SEVERITY[ca.state] - SEVERITY[cb.state] || a.priority.localeCompare(b.priority) || ca.left - cb.left;
});

const ROLE = (e) => (e.type === "note" ? "บันทึกภายใน" : e.type === "created" || (e.type === "reply" && !e.agent) ? "ผู้แจ้ง" : `ทีม support (${agentName(e.by)})`);
/** รายละเอียดเรื่องเดียว: SLA ทั้งสองนาฬิกา ผลคัดแยก และบทสนทนาล่าสุด (ไม่มีชื่อผู้แจ้ง) */
export function ticketDetail(it, state) {
  const p = PRIORITIES[it.priority];
  const kb = it.kb ? state.kb.find((a) => a.id === it.kb) : null;
  const clockText = (c, target, label) => ({
    target: durationText(target), used: durationText(c.used), state: SLA_STATES[c.state] ?? c.state, label,
    ...(c.at ? { done_at: thaiTime(c.at) } : {}), ...(c.dueAt ? { due_at: thaiTime(c.dueAt) } : {}),
  });
  const talk = it.events.filter((e) => ["created", "reply", "note"].includes(e.type)).slice(-6)
    .map((e) => ({ at: thaiTime(e.at), from: ROLE(e), text: String(e.text || "").slice(0, 400) }));
  return {
    ...ticketRow(it),
    body: String(it.body || "").slice(0, 800),
    attachments: (it.attachments || []).length,
    sla_response: clockText(it.sla.response, p.response, "ตอบครั้งแรก"),
    sla_resolve: clockText(it.sla.resolve, p.resolve, "แก้ไข (ไม่นับช่วงรอผู้แจ้ง)"),
    triage: { by: it.triage?.source === "ai" ? "AI" : "กฎคำสำคัญ", confirmed: !!it.triage?.confirmed, summary: it.triage?.summary || null },
    kb_article: kb ? { id: kb.id, title: kb.title, steps: kb.steps } : null,
    conversation: talk,
  };
}

/** ภาพรวมคิว ณ เวลา now */
export function overview(items, state, now) {
  const r = reportData(items, now, state);
  const open = items.filter(isOpen);
  const count = (xs, k) => Object.fromEntries(Object.entries(k).map(([key, label]) => [label, xs.filter((it) => (it.status ?? "") === key).length]));
  const urgent = byUrgency(open).filter((it) => ["breached", "at_risk"].includes(queueClock(it).state));
  return {
    now: thaiTime(now),
    tickets: items.length,
    open: open.length,
    by_status: count(items, STATUSES),
    breached_open: r.breachedOpen,
    at_risk_open: r.atRiskOpen,
    waiting_requester: r.waiting,
    unconfirmed_triage: open.filter((it) => !it.triage?.confirmed).length,
    open_by_priority: Object.fromEntries(Object.keys(PRIORITIES).map((p) => [p, open.filter((it) => it.priority === p).length])),
    response_sla_pct: r.responsePct,
    resolve_sla_pct: r.resolvePct,
    median_resolve_p3: r.medianResolveP3 == null ? null : durationText(r.medianResolveP3),
    urgent: urgent.slice(0, 8).map((it) => ({ id: it.id, subject: it.subject, priority: it.priority, assignee: agentName(it.assignee), sla: slaClock(it).text })),
  };
}

const series = (name, values) => [{ name, values }];

export const MODULE_METRICS = { open: "เรื่องที่เปิดอยู่", total: "เรื่องทั้งหมด", breached: "เรื่องที่เกิน SLA" };
/** จำนวนเรื่องตามโมดูล เรียงมากไปน้อย (labels/series ใช้ทำกราฟได้) */
export function moduleSummary(items, metric = "open") {
  if (!MODULE_METRICS[metric]) throw new Error(`metric ต้องเป็นหนึ่งใน ${Object.keys(MODULE_METRICS).join(", ")}`);
  const rows = Object.keys(MODULES).map((k) => {
    const mine = items.filter((it) => it.module === k);
    const open = mine.filter(isOpen);
    return { module: MODULES[k].name, short: MODULES[k].short, total: mine.length, open: open.length, breached: open.filter((it) => queueClock(it).state === "breached").length };
  }).sort((a, b) => b[metric] - a[metric] || b.total - a.total);
  return { metric, rows, labels: rows.map((r) => r.short), series: series(MODULE_METRICS[metric], rows.map((r) => r[metric])), metric_label: "จำนวน (เรื่อง)" };
}

/** งานค้างของแต่ละคนในทีม support */
export function agentSummary(items) {
  const open = items.filter(isOpen);
  const rows = AGENTS.map((a) => {
    const mine = open.filter((it) => it.assignee === a.id);
    const st = (s) => mine.filter((it) => queueClock(it).state === s).length;
    return { id: a.id, name: a.name, modules: a.modules.map((m) => MODULES[m].short).join(", "), open: mine.length, breached: st("breached"), at_risk: st("at_risk"), waiting: mine.filter((it) => it.status === "waiting").length };
  }).sort((a, b) => b.open - a.open || b.breached - a.breached);
  return {
    rows, labels: rows.map((r) => r.name),
    series: [{ name: "เกิน SLA", values: rows.map((r) => r.breached) }, { name: "ใกล้เกิน", values: rows.map((r) => r.at_risk) }, { name: "อื่นๆ", values: rows.map((r) => r.open - r.breached - r.at_risk) }],
    metric_label: "งานที่เปิดอยู่ (เรื่อง)",
  };
}

/** % ทันเวลาแยกตามความเร่งด่วน (คิดจากเรื่องที่ครบกำหนดแล้วเท่านั้น) */
export function slaSummary(items, state, now) {
  const r = reportData(items, now, state);
  const rows = r.byPriority.map((x) => ({
    priority: x.p, name: PRIORITIES[x.p].name, tickets: x.n,
    response_target: durationText(PRIORITIES[x.p].response), resolve_target: durationText(PRIORITIES[x.p].resolve),
    response_met_pct: x.responsePct, resolve_met_pct: x.resolvePct, median_resolve: x.medianResolve == null ? null : durationText(x.medianResolve),
  }));
  return {
    overall: { response_met_pct: r.responsePct, resolve_met_pct: r.resolvePct },
    rows, labels: rows.map((x) => `${x.priority} ${x.name}`),
    series: [{ name: "ตอบทัน", values: rows.map((x) => x.response_met_pct ?? 0) }, { name: "แก้ทัน", values: rows.map((x) => x.resolve_met_pct ?? 0) }],
    metric_label: "ทันเวลา (%)",
  };
}

/** ปัญหาที่เกิดซ้ำ (เรื่องที่ผูกกับบทความเดียวกันตั้งแต่ 2 เรื่อง) */
export function recurringProblems(items, state, now) {
  const rows = reportData(items, now, state).recurring.map((x) => ({ kb: x.id, title: x.title, module: MODULES[x.module]?.short ?? x.module, tickets: x.n, open: x.open }));
  return { rows, labels: rows.map((x) => x.title.length > 28 ? `${x.title.slice(0, 27)}…` : x.title), series: series("จำนวนเรื่อง", rows.map((x) => x.tickets)), metric_label: "จำนวน (เรื่อง)" };
}

/** เรื่องแจ้งเข้าและแก้เสร็จรายวัน (เฉพาะวันทำการ) */
export function dailyTrend(items, state, now, days = 10) {
  const d = Math.max(5, Math.min(20, Math.round(Number(days) || 10)));
  const r = reportData(items, now, state, { days: d });
  const label = (x) => { const [, m, dd] = x.split("-"); return `${Number(dd)} ${TH_MONTHS[Number(m) - 1]}`; };
  return {
    days: d, labels: r.days.map(label),
    series: [{ name: "แจ้งเข้า", values: r.created }, { name: "แก้เสร็จ", values: r.resolved }],
    total_created: r.created.reduce((s, x) => s + x, 0), total_resolved: r.resolved.reduce((s, x) => s + x, 0),
    metric_label: "จำนวน (เรื่อง)",
  };
}

/**
 * ข้อมูลที่ส่งให้ backend ตอนถาม AI: ตัดชื่อและอีเมลผู้แจ้งออก (เหลือแผนก) ข้อความของผู้แจ้งระบุแค่ว่า "requester"
 * ไม่ส่งรูปที่แนบ (บอกแค่จำนวน) ไม่ส่งรายละเอียดผลคัดแยกเดิม
 */
const PAYLOAD_EVENTS = 200, PAYLOAD_TICKETS = 300;
/** ถ้าเรื่องเยอะเกิน ส่งเรื่องที่ยังเปิดทั้งหมดก่อน แล้วตามด้วยเรื่องที่เสร็จแล้วล่าสุด */
const limitTickets = (tickets) => (tickets.length <= PAYLOAD_TICKETS ? tickets
  : [...tickets].sort((a, b) => Number(["resolved", "closed"].includes(statusOf(a))) - Number(["resolved", "closed"].includes(statusOf(b))) || ms(b.createdAt) - ms(a.createdAt)).slice(0, PAYLOAD_TICKETS));
/** event ที่ใช้คิด SLA และบทสนทนา ถ้ายาวเกินให้เก็บที่ใช้คิด SLA (แจ้งเรื่อง สถานะ ตอบครั้งแรก) กับข้อความล่าสุด */
function slaEvents(events) {
  const keep = events.filter((e) => ["created", "reply", "note", "status", "kb"].includes(e.type));
  if (keep.length <= PAYLOAD_EVENTS) return keep;
  const first = keep.find((e) => e.type === "reply" && e.agent);
  const must = keep.filter((e) => e.type === "created" || e.type === "status" || e === first);
  const rest = keep.filter((e) => !must.includes(e)).slice(-(PAYLOAD_EVENTS - must.length));
  return keep.filter((e) => must.includes(e) || rest.includes(e)).slice(-PAYLOAD_EVENTS);
}
export function helpdeskPayload(state, now) {
  const agentIds = new Set(AGENTS.map((a) => a.id));
  const by = (x) => (agentIds.has(x) ? x : x === "system" ? "system" : "requester");
  return {
    now,
    tickets: limitTickets(state.tickets).map((t) => ({
      id: t.id, createdAt: t.createdAt, dept: t.requester?.dept || "", subject: t.subject, body: t.body,
      attachments: (t.attachments || []).length, module: t.module, category: t.category, priority: t.priority, assignee: t.assignee, kb: t.kb,
      triage: { source: t.triage?.source, confirmed: !!t.triage?.confirmed, summary: t.triage?.summary || null },
      events: slaEvents(t.events).map((e) => ({
        at: e.at, type: e.type, by: by(e.by),
        ...(e.type === "reply" ? { agent: !!e.agent } : {}), ...(e.type === "status" ? { to: e.to } : {}), ...(e.type === "kb" ? { kb: e.kb } : {}),
        ...(["created", "reply", "note"].includes(e.type) ? { text: e.text } : {}),
      })),
    })),
    kb: state.kb.map(({ id, module, title, symptoms, cause, steps, keywords }) => ({ id, module, title, symptoms, cause, steps, keywords })),
  };
}
