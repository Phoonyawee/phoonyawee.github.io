// MCP Server ของ AI ERP Helpdesk: tools สำหรับถามเรื่องคิวงาน SLA ภาระงานของทีม และคลังความรู้
// ข้อมูลมาจากเบราว์เซอร์ทีละคำถาม: backend สร้าง server นี้ในหน่วยความจำ ตอบเสร็จแล้วทิ้ง ไม่เก็บลงที่ไหน
// คำนวณ SLA ด้วย sla.js/workflow.js และสรุปด้วย insights.js ไฟล์เดียวกับหน้าเว็บ ตัวเลขที่ AI ตอบจึงตรงกับบนจอเสมอ
// ไม่รับชื่อหรืออีเมลผู้แจ้ง (เบราว์เซอร์ไม่ส่งมา และถ้าส่งมาก็ถูกทิ้งตอนตรวจข้อมูล)
// รันเดี่ยวด้วยข้อมูลตัวอย่างได้ (stdio): claude mcp add helpdesk -- node projects/ai-sales-dashboard/mcp-server/helpdesk-server.js
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { MODULES, CATEGORIES, PRIORITIES, STATUSES, AGENTS } from "../../../public/projects/erp-helpdesk/lib/catalog.js";
import { evaluate, kbIndex } from "../../../public/projects/erp-helpdesk/lib/workflow.js";
import {
  overview, findTickets, byUrgency, ticketRow, ticketDetail, moduleSummary, agentSummary, slaSummary,
  recurringProblems, dailyTrend, SLA_STATES, MODULE_METRICS,
} from "../../../public/projects/erp-helpdesk/lib/insights.js";

export const LIMITS = { tickets: 300, events: 200, kb: 200, steps: 20, keywords: 20 };
const EVENT_TYPES = new Set(["created", "reply", "note", "status", "triage", "change", "kb"]);
const AGENT_IDS = new Set(AGENTS.map((a) => a.id));

// ---------- ตรวจข้อมูลที่ส่งมาจากเบราว์เซอร์ (รับเฉพาะช่องที่รู้จัก ตัดความยาว จำกัดจำนวน) ----------
const str = (x, max = 200) => (x == null ? "" : String(x).slice(0, max));
const time = (x) => (typeof x === "string" && x.length <= 40 && Number.isFinite(Date.parse(x)) ? new Date(x).toISOString() : null);
const oneOf = (obj, x, fallback) => (typeof x === "string" && Object.hasOwn(obj, x) ? x : fallback);
const list = (raw, max, name) => {
  if (raw == null) return [];
  if (!Array.isArray(raw)) throw new Error(`${name} ต้องเป็น array`);
  if (raw.length > max) throw new Error(`${name} ส่งได้ไม่เกิน ${max} รายการ`);
  return raw.filter((r) => r && typeof r === "object");
};

function cleanEvent(e) {
  const at = time(e.at);
  if (!at || !EVENT_TYPES.has(e.type)) return null;
  // by: รหัสเจ้าหน้าที่ หรือ requester/system เท่านั้น (ไม่รับชื่อคน)
  const by = AGENT_IDS.has(e.by) ? e.by : e.by === "system" ? "system" : "requester";
  const out = { at, type: e.type, by };
  if (e.type === "reply") out.agent = e.agent === true && by !== "requester";
  if (e.type === "status") {
    if (!Object.hasOwn(STATUSES, e.to)) return null;
    out.to = e.to;
  }
  if (e.type === "kb") out.kb = e.kb == null ? null : str(e.kb, 20);
  if (["created", "reply", "note", "triage"].includes(e.type)) out.text = str(e.text, 1500);
  return out;
}

export function sanitizeHelpdeskState(raw) {
  if (!raw || typeof raw !== "object") throw new Error("state ต้องเป็น object");
  const now = time(raw.now);
  if (!now) throw new Error("now ต้องเป็นเวลา ISO");
  const seen = new Set();
  const tickets = [];
  for (const t of list(raw.tickets, LIMITS.tickets, "tickets")) {
    const id = str(t.id, 20);
    const createdAt = time(t.createdAt);
    if (!id || !createdAt || seen.has(id)) continue;
    seen.add(id);
    const tri = t.triage && typeof t.triage === "object" ? t.triage : {};
    tickets.push({
      id, createdAt,
      requester: { name: "ผู้แจ้ง", dept: str(t.dept, 40) },
      subject: str(t.subject, 150), body: str(t.body, 3000),
      attachments: Array.from({ length: Math.max(0, Math.min(10, Number.isInteger(t.attachments) ? t.attachments : 0)) }, () => ({})),
      module: oneOf(MODULES, t.module, "sy"), category: oneOf(CATEGORIES, t.category, "howto"), priority: oneOf(PRIORITIES, t.priority, "P3"),
      assignee: AGENT_IDS.has(t.assignee) ? t.assignee : AGENTS[AGENTS.length - 1].id,
      kb: t.kb == null ? null : str(t.kb, 20),
      triage: { source: tri.source === "ai" ? "ai" : "rules", confirmed: tri.confirmed === true, summary: tri.summary ? str(tri.summary, 300) : null },
      events: list(t.events, LIMITS.events, "events").map(cleanEvent).filter(Boolean),
    });
  }
  const kb = list(raw.kb, LIMITS.kb, "kb").map((a) => ({
    id: str(a.id, 20), module: oneOf(MODULES, a.module, "sy"), title: str(a.title, 150), symptoms: str(a.symptoms, 1000), cause: str(a.cause, 1000),
    steps: (Array.isArray(a.steps) ? a.steps.slice(0, LIMITS.steps) : []).map((x) => str(x, 400)),
    keywords: (Array.isArray(a.keywords) ? a.keywords.slice(0, LIMITS.keywords) : []).map((k) => str(k, 40)),
  })).filter((a) => a.id && a.title);
  return { now, tickets, kb };
}

// ---------- tools ----------
const reply = (data) => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });
const fail = (e) => ({ content: [{ type: "text", text: `Error: ${e.message}` }], isError: true });
const tool = (fn) => async (args) => { try { return reply(fn(args)); } catch (e) { return fail(e); } };

const LEGEND = {
  status: STATUSES,
  module: Object.fromEntries(Object.entries(MODULES).map(([k, v]) => [k, v.name])),
  priority: Object.fromEntries(Object.entries(PRIORITIES).map(([k, v]) => [k, v.name])),
  sla: SLA_STATES,
  agents: Object.fromEntries(AGENTS.map((a) => [a.id, a.name])),
};
const enumOf = (obj) => z.enum(Object.keys(obj));

/**
 * สร้าง MCP server สำหรับข้อมูลชุดหนึ่ง
 * @param {object} state ผ่าน sanitizeHelpdeskState แล้ว
 */
export function createHelpdeskServer(state) {
  const { now } = state;
  const items = evaluate(state, now);
  const server = new McpServer({ name: "helpdesk-mcp-server", version: "1.0.0" });

  server.registerTool(
    "get_overview",
    {
      title: "Helpdesk queue overview",
      description:
        "ภาพรวมคิวแจ้งปัญหา ERP ณ เวลาปัจจุบันของระบบ (now): จำนวนเรื่องทั้งหมด/ที่เปิดอยู่ แยกตามสถานะ เกิน SLA ใกล้เกิน รอผู้แจ้ง " +
        "เรื่องที่ยังไม่ยืนยันผลคัดแยก งานเปิดตามความเร่งด่วน % ตอบทัน/แก้ทันโดยรวม และรายการเรื่องที่ควรดูก่อน (urgent) " +
        "ควรเรียกก่อนเป็นอย่างแรกเกือบทุกคำถาม",
      inputSchema: {},
    },
    tool(() => ({
      ...overview(items, state, now),
      sla_rules: "นับเฉพาะเวลาทำการ จ.-ศ. 8:30-17:30 · ใกล้เกิน = ใช้เวลาไปแล้ว 75% ขึ้นไป · หยุดนับเวลาแก้ไขระหว่างรอข้อมูลจากผู้แจ้ง",
      targets: Object.fromEntries(Object.entries(PRIORITIES).map(([k, v]) => [k, `${v.name}: ตอบ ${v.response} นาที แก้ ${v.resolve} นาทีทำการ`])),
    }))
  );

  server.registerTool(
    "list_tickets",
    {
      title: "List tickets",
      description:
        "รายการเรื่องตามเงื่อนไข เรียงจากเสี่ยง SLA มากสุด แต่ละเรื่องมีโมดูล ความเร่งด่วน สถานะ ผู้รับผิดชอบ และนาฬิกา SLA ที่สำคัญตอนนี้ " +
        "(ยังไม่ตอบ = เวลาตอบครั้งแรก, ตอบแล้ว = เวลาแก้ไข) ค่าเริ่มต้นคือเฉพาะเรื่องที่ยังเปิดอยู่",
      inputSchema: {
        status: z.enum(["open", "all", ...Object.keys(STATUSES)]).optional().describe("open=ยังไม่เสร็จ (ค่าเริ่มต้น), all=ทั้งหมด, หรือรหัสสถานะ new/in_progress/waiting/resolved/closed"),
        module: enumOf(MODULES).optional().describe("ac=บัญชี, pu=จัดซื้อ, in=คลัง, sd=ขาย, hr=บุคคล/เงินเดือน, sy=ระบบ/ผู้ใช้งาน"),
        priority: enumOf(PRIORITIES).optional(),
        assignee: z.string().max(40).optional().describe("รหัส A1-A4 หรือชื่อต้นของเจ้าหน้าที่"),
        sla: enumOf(SLA_STATES).optional().describe("breached=เกิน, at_risk=ใกล้เกิน, running=ปกติ, paused=หยุดนับ, met=ทันเวลา"),
        text: z.string().max(100).optional().describe("คำในหัวเรื่องหรือรายละเอียด"),
        kb: z.string().max(20).optional().describe("เรื่องที่ผูกกับบทความนี้ เช่น KB-01"),
      },
    },
    tool((args) => {
      const rows = byUrgency(findTickets(items, args)).map(ticketRow);
      return { count: rows.length, tickets: rows.slice(0, 40), legend: LEGEND };
    })
  );

  server.registerTool(
    "get_ticket",
    {
      title: "Ticket detail",
      description:
        "รายละเอียดเรื่องเดียว: รายละเอียดที่แจ้ง จำนวนไฟล์แนบ SLA ทั้งเวลาตอบครั้งแรกและเวลาแก้ไข (เป้า ใช้ไป กำหนด) ผลคัดแยกและยืนยันแล้วหรือยัง " +
        "บทความคลังความรู้ที่ผูกไว้ และบทสนทนาล่าสุด 6 ข้อความ ใช้เมื่อถามถึงเรื่องใดเรื่องหนึ่ง",
      inputSchema: { id: z.string().max(20).describe("เลขที่เรื่อง เช่น TK-0055") },
    },
    tool(({ id }) => {
      const m = /TK[\s-]?(\d{1,4})/i.exec(String(id));
      const key = m ? `TK-${m[1].padStart(4, "0")}` : String(id).trim().toUpperCase();
      const it = items.find((x) => x.id === key);
      if (!it) throw new Error(`ไม่พบ ${key}`);
      return ticketDetail(it, state);
    })
  );

  server.registerTool(
    "module_summary",
    {
      title: "Tickets by ERP module",
      description: "จำนวนเรื่องแยกตามโมดูล ERP เรียงมากไปน้อยตาม metric คืน labels/series ใช้เป็น source ของกราฟได้ (horizontal_bar หรือ doughnut)",
      inputSchema: { metric: enumOf(MODULE_METRICS).optional().describe("open=เปิดอยู่ (ค่าเริ่มต้น), total=ทั้งหมด, breached=เปิดอยู่และเกิน SLA") },
    },
    tool(({ metric = "open" }) => moduleSummary(items, metric))
  );

  server.registerTool(
    "agent_summary",
    {
      title: "Workload by support agent",
      description: "งานที่เปิดอยู่ของแต่ละคนในทีม support แยกเป็นเกิน SLA / ใกล้เกิน / อื่นๆ และจำนวนที่รอผู้แจ้ง คืน labels/series (3 series) ใช้เป็น source ของกราฟ stacked_hbar",
      inputSchema: {},
    },
    tool(() => agentSummary(items))
  );

  server.registerTool(
    "sla_summary",
    {
      title: "SLA by priority",
      description: "% ตอบครั้งแรกทันและแก้ไขทันเวลา แยกตามความเร่งด่วน P1-P4 พร้อมเป้าและเวลาแก้ไขกลาง (มัธยฐาน) คิดจากเรื่องที่ครบกำหนดแล้วเท่านั้น คืน labels/series ใช้เป็น source ของกราฟ bar",
      inputSchema: {},
    },
    tool(() => slaSummary(items, state, now))
  );

  server.registerTool(
    "recurring_problems",
    {
      title: "Recurring problems",
      description: "ปัญหาที่เกิดซ้ำ: บทความคลังความรู้ที่มีเรื่องผูกอยู่ตั้งแต่ 2 เรื่อง พร้อมจำนวนที่ยังเปิด คืน labels/series ใช้เป็น source ของกราฟ horizontal_bar",
      inputSchema: {},
    },
    tool(() => recurringProblems(items, state, now))
  );

  server.registerTool(
    "daily_trend",
    {
      title: "Daily created vs resolved",
      description: "เรื่องแจ้งเข้าและแก้เสร็จรายวัน (เฉพาะวันทำการ) ย้อนหลัง days วัน คืน labels/series (2 series) ใช้เป็น source ของกราฟ bar หรือ line",
      inputSchema: { days: z.number().int().min(5).max(20).optional().describe("จำนวนวันทำการ ค่าเริ่มต้น 10") },
    },
    tool(({ days = 10 }) => dailyTrend(items, state, now, days))
  );

  server.registerTool(
    "search_kb",
    {
      title: "Search knowledge base",
      description: "ค้นบทความในคลังความรู้ด้วยอาการหรือข้อความ error คืนบทความที่ใกล้เคียงสุด 3 บทความ พร้อมสาเหตุและขั้นตอนแก้ ใช้เมื่อถามว่าแก้ปัญหายังไง",
      inputSchema: { query: z.string().min(2).max(200) },
    },
    tool(({ query }) => {
      const hits = kbIndex(state).search(query, { limit: 3 }).filter((h) => h.score >= 0.12);
      return {
        count: hits.length,
        articles: hits.map((h) => {
          const a = state.kb.find((x) => x.id === h.id);
          return { id: a.id, module: MODULES[a.module].name, title: a.title, cause: a.cause, steps: a.steps, match: h.score >= 0.3 ? "ตรงมาก" : h.score >= 0.18 ? "น่าจะเกี่ยว" : "อาจเกี่ยว", tickets: items.filter((it) => it.kb === a.id).length };
        }),
      };
    })
  );

  return server;
}

// รันเป็น process เดี่ยว (stdio) ด้วยข้อมูลตัวอย่าง
if (import.meta.url === `file://${process.argv[1]}`) {
  const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js");
  const { sampleState } = await import("../../../public/projects/erp-helpdesk/lib/workflow.js");
  const { SAMPLE_NOW } = await import("../../../public/projects/erp-helpdesk/lib/sample-data.js");
  const { helpdeskPayload } = await import("../../../public/projects/erp-helpdesk/lib/insights.js");
  const server = createHelpdeskServer(sanitizeHelpdeskState(helpdeskPayload(sampleState(Date.parse(SAMPLE_NOW)), SAMPLE_NOW)));
  await server.connect(new StdioServerTransport());
}
