// ส่งออก CSV: รายงานเรื่องทั้งหมดพร้อม SLA (ส่งหัวหน้า/ทำรายงานประจำเดือน) และคลังความรู้
// - เปิดด้วย Excel ภาษาไทยได้ (UTF-8 + BOM) และกันสูตรอันตราย (CSV injection) ในช่องข้อความ
//   เพราะหัวเรื่องและรายละเอียดมาจากผู้แจ้ง ใครพิมพ์ =HYPERLINK(...) มา Excel จะไม่รันเป็นสูตร
import { MODULES, CATEGORIES, STATUSES, AGENTS, DEFAULT_CALENDAR } from "./catalog.js";

/** ช่องข้อความ: ใส่เครื่องหมายคำพูดเมื่อจำเป็น และกันค่าที่ขึ้นต้นด้วย = + - @ tab CR (Excel จะตีเป็นสูตร) */
export function csvCell(v) {
  if (v == null) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  if (typeof v === "boolean") return v ? "yes" : "no";
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const toCsv = (header, rows) => `﻿${[header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;

/** เวลาไทยแบบที่ Excel อ่านเป็นวันที่ได้: 2026-12-15 10:00 */
export function localTime(t, cal = DEFAULT_CALENDAR) {
  if (!t) return "";
  return new Date(Date.parse(t) + cal.offsetMinutes * 60_000).toISOString().slice(0, 16).replace("T", " ");
}
const agent = (id) => AGENTS.find((a) => a.id === id)?.name ?? id ?? "";
const mins = (x) => (x == null ? null : Math.round(x));

export const TICKET_HEADER = [
  "ticket_id", "created_at", "requester", "dept", "subject", "module", "category", "priority", "status", "assignee",
  "response_target_min", "response_used_min", "response_sla", "first_response_at",
  "resolve_target_min", "resolve_used_min", "resolve_sla", "resolved_at", "kb_article", "triage_by", "triage_confirmed", "attachments",
];

/** หนึ่งแถวต่อหนึ่งเรื่อง (items = evaluate(state, now)) เวลาเป็นนาทีทำการ ไม่ใส่อีเมลผู้แจ้ง */
export const ticketRows = (items) => items.map((it) => [
  it.id, localTime(it.createdAt), it.requester?.name ?? "", it.requester?.dept ?? "", it.subject,
  MODULES[it.module]?.name ?? it.module, CATEGORIES[it.category] ?? it.category, it.priority, STATUSES[it.status] ?? it.status, agent(it.assignee),
  it.sla.response.target, mins(it.sla.response.used), it.sla.response.state, localTime(it.sla.response.at),
  it.sla.resolve.target, mins(it.sla.resolve.used), it.sla.resolve.state, localTime(it.sla.resolve.at),
  it.kb ?? "", it.triage?.source === "ai" ? "ai" : "rules", !!it.triage?.confirmed, (it.attachments || []).length,
]);
export const ticketsCsv = (items) => toCsv(TICKET_HEADER, ticketRows(items));

export const KB_HEADER = ["kb_id", "module", "title", "symptoms", "cause", "steps", "keywords", "linked_tickets", "from_ticket", "created_at"];
/** คลังความรู้: ขั้นตอนอยู่ในช่องเดียว คั่นด้วยขึ้นบรรทัดใหม่ (Excel แสดงหลายบรรทัดในช่องเดียว) */
export const kbCsv = (kb, items) => toCsv(KB_HEADER, kb.map((a) => [
  a.id, MODULES[a.module]?.name ?? a.module, a.title, a.symptoms, a.cause,
  (a.steps || []).map((s, i) => `${i + 1}. ${s}`).join("\n"), (a.keywords || []).join(", "),
  items.filter((it) => it.kb === a.id).length, a.fromTicket ?? "", localTime(a.createdAt),
]));
