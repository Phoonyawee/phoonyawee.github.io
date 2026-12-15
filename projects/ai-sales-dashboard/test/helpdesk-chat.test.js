// AI ERP Helpdesk เฟส 4: แชท (ออฟไลน์ + MCP) และส่งออก CSV (ใช้ client ปลอม ไม่เรียก API จริง)
import { test } from "node:test";
import assert from "node:assert/strict";
import * as W from "../../../public/projects/erp-helpdesk/lib/workflow.js";
import { SAMPLE_NOW } from "../../../public/projects/erp-helpdesk/lib/sample-data.js";
import { overview, findTickets, agentSummary, helpdeskPayload, thaiTime } from "../../../public/projects/erp-helpdesk/lib/insights.js";
import { answerHelpdesk, HELPDESK_EXAMPLES } from "../../../public/projects/erp-helpdesk/lib/helpdesk-assistant.js";
import { csvCell, ticketsCsv, kbCsv, TICKET_HEADER, localTime } from "../../../public/projects/erp-helpdesk/lib/export.js";
import { sanitizeHelpdeskState, LIMITS } from "../mcp-server/helpdesk-server.js";
import { connectHelpdesk, askHelpdesk, parseHelpdeskStatePayload } from "../backend/helpdesk.js";

const T0 = Date.parse(SAMPLE_NOW);
const sample = () => W.sampleState(T0);
const itemsOf = (s) => W.evaluate(s, SAMPLE_NOW);

test("insights: ภาพรวมตรงกับรายงานบนหน้าเว็บ และเวลาเป็นเวลาไทย", () => {
  const s = sample();
  const items = itemsOf(s);
  const o = overview(items, s, SAMPLE_NOW);
  const r = W.reportData(items, SAMPLE_NOW, s);
  assert.equal(thaiTime(SAMPLE_NOW), "15 ธ.ค. 10:00");
  assert.equal(o.now, "15 ธ.ค. 10:00");
  assert.equal(o.open, r.open);
  assert.equal(o.breached_open, r.breachedOpen);
  assert.equal(o.resolve_sla_pct, r.resolvePct);
  assert.equal(Object.values(o.by_status).reduce((a, b) => a + b, 0), items.length);
  assert.equal(o.urgent[0].sla.startsWith("แก้ไข: เกินมา") || o.urgent[0].sla.startsWith("ตอบครั้งแรก: เกินมา"), true, "เรื่องที่เกิน SLA มาก่อน");
  assert.equal(findTickets(items, { sla: "breached" }).length, r.breachedOpen);
  assert.equal(findTickets(items, { assignee: "วรรณภา" }).length, findTickets(items, { assignee: "A2" }).length);
  assert.equal(findTickets(items, { assignee: "ไม่มีคนนี้" }).length, 0);
  const a = agentSummary(items);
  assert.equal(a.rows.reduce((x, y) => x + y.open, 0), r.open);
  a.rows.forEach((row, i) => assert.equal(a.series.reduce((x, s2) => x + s2.values[i], 0), row.open, "series ซ้อนกันรวมเท่ากับงานเปิด"));
});

test("แชทออฟไลน์: ตอบคำถามตัวอย่างได้ทุกข้อ ตัวเลขตรงกับ insights", () => {
  const s = sample();
  const items = itemsOf(s);
  for (const q of HELPDESK_EXAMPLES) {
    const r = answerHelpdesk(q, items, s, SAMPLE_NOW);
    assert.ok(r.answer.length > 20, q);
    assert.doesNotMatch(r.answer, /ตอบแบบออฟไลน์ได้เฉพาะ/, `เข้าใจคำถาม: ${q}`);
  }
  const breached = answerHelpdesk("เรื่องไหนเกิน SLA บ้าง", items, s, SAMPLE_NOW);
  for (const it of findTickets(items, { sla: "breached" })) assert.match(breached.answer, new RegExp(it.id));
  const tk = answerHelpdesk("tk 55 ต้องทำอะไรต่อ", items, s, SAMPLE_NOW);
  assert.match(tk.answer, /\*\*TK-0055\*\*/);
  assert.match(tk.answer, /ควรทำ: กำลังรอข้อมูลจากผู้แจ้ง/);
  assert.match(answerHelpdesk("TK-9999", items, s, SAMPLE_NOW).answer, /ไม่พบ TK-9999/);
  const who = answerHelpdesk("ใครมีงานค้างเยอะสุด", items, s, SAMPLE_NOW);
  assert.equal(who.charts[0].type, "stacked_hbar");
  assert.equal(who.charts[0].integer, true);
  const sla = answerHelpdesk("SLA เป็นยังไง", items, s, SAMPLE_NOW);
  assert.equal(sla.charts[0].integer, false, "กราฟ % ไม่ใช่จำนวนเต็ม");
  assert.match(answerHelpdesk("ปิดงวดบัญชีไม่ได้ แก้ยังไง", items, s, SAMPLE_NOW).answer, /KB-01/);
  assert.match(answerHelpdesk("งานของฉัน", items, s, SAMPLE_NOW).answer, /อรุณี/);
  assert.match(answerHelpdesk("พรุ่งนี้ฝนตกไหม", items, s, SAMPLE_NOW).answer, /ตอบแบบออฟไลน์ได้เฉพาะ/);
  assert.match(answerHelpdesk("สรุป", [], s, SAMPLE_NOW).answer, /ยังไม่มีเรื่อง/);
});

test("ข้อมูลที่ส่งให้ AI: ไม่มีชื่อ/อีเมลผู้แจ้ง ไม่มีรูป และ server ทิ้งช่องแปลก", () => {
  const s = sample();
  const payload = helpdeskPayload(s, SAMPLE_NOW);
  const json = JSON.stringify(payload);
  for (const t of s.tickets) assert.ok(!json.includes(t.requester.email), t.id);
  for (const name of new Set(s.tickets.map((t) => t.requester.name))) assert.ok(!json.includes(`"${name}"`), name);
  assert.ok(!/data:image|base64/.test(json));

  const clean = sanitizeHelpdeskState({
    now: SAMPLE_NOW,
    tickets: [
      { id: "TK-1", createdAt: SAMPLE_NOW, subject: "x".repeat(500), module: "ceo", priority: "P0", assignee: "boss", requester: { name: "สมชาย", email: "a@b.c" }, attachments: 99,
        events: [{ at: SAMPLE_NOW, type: "created", by: "สมชาย", text: "hi" }, { at: "bad", type: "reply" }, { at: SAMPLE_NOW, type: "status", to: "deleted" }, { at: SAMPLE_NOW, type: "hack" }] },
      { id: "TK-1", createdAt: SAMPLE_NOW }, { id: "TK-2", createdAt: "not a date" }, "junk",
    ],
    kb: [{ id: "KB-01", title: "t", steps: ["a", 5], module: "zz", extra: 1 }],
  });
  assert.equal(clean.tickets.length, 1, "ซ้ำ/วันที่ผิด/ไม่ใช่ object ถูกทิ้ง");
  const t = clean.tickets[0];
  assert.deepEqual([t.subject.length, t.module, t.priority, t.assignee, t.attachments.length], [150, "sy", "P3", "A4", 10]);
  assert.deepEqual(t.requester, { name: "ผู้แจ้ง", dept: "" });
  assert.deepEqual(t.events, [{ at: SAMPLE_NOW, type: "created", by: "requester", text: "hi" }]);
  assert.deepEqual(clean.kb[0], { id: "KB-01", module: "sy", title: "t", symptoms: "", cause: "", steps: ["a", "5"], keywords: [] });
  assert.throws(() => sanitizeHelpdeskState({ tickets: [] }), /now/);
  assert.throws(() => sanitizeHelpdeskState({ now: SAMPLE_NOW, tickets: Array(LIMITS.tickets + 1).fill({}) }), /ไม่เกิน/);
  assert.throws(() => parseHelpdeskStatePayload({ state: { now: SAMPLE_NOW, tickets: [] } }), /ยังไม่มีเรื่อง/);
});

test("Helpdesk MCP server: ข้อมูลผ่านเบราว์เซอร์แล้ว SLA ตรงกับหน้าเว็บ", async () => {
  const s = sample();
  W.reply(s, "TK-0061", { text: "กำลังดูให้ครับ" }, "2026-12-15T03:30:00.000Z");
  const now = "2026-12-15T04:00:00.000Z";
  const items = W.evaluate(s, now);
  const state = sanitizeHelpdeskState(JSON.parse(JSON.stringify(helpdeskPayload(s, now))));
  const { mcp, close } = await connectHelpdesk(state);
  const call = async (name, args = {}) => { const r = await mcp.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content[0].text); return r.structuredContent; };
  try {
    assert.deepEqual((await mcp.listTools()).tools.map((x) => x.name),
      ["get_overview", "list_tickets", "get_ticket", "module_summary", "agent_summary", "sla_summary", "recurring_problems", "daily_trend", "search_kb"]);
    const o = await call("get_overview");
    assert.deepEqual(o.open_by_priority, overview(items, s, now).open_by_priority);
    assert.equal(o.breached_open, overview(items, s, now).breached_open);
    assert.equal(o.resolve_sla_pct, overview(items, s, now).resolve_sla_pct);
    // ทุกเรื่อง: สถานะและ SLA ที่ server คำนวณตรงกับหน้าเว็บ
    const all = await call("list_tickets", { status: "all" });
    assert.equal(all.count, items.length);
    const web = new Map(items.map((it) => [it.id, it]));
    for (const row of (await call("list_tickets", {})).tickets) {
      const it = web.get(row.id);
      assert.equal(row.sla.state, W.queueClock(it).state, row.id);
      assert.ok(W.isOpen(it));
    }
    const d = await call("get_ticket", { id: "tk-61" });
    assert.equal(d.id, "TK-0061");
    assert.equal(d.status, "กำลังดำเนินการ");
    assert.equal(d.sla_response.state, "ทันเวลา");
    assert.equal(d.conversation.at(-1).text, "กำลังดูให้ครับ");
    assert.ok(d.conversation.every((m) => /^(ผู้แจ้ง|ทีม support|บันทึกภายใน)/.test(m.from)));
    const m = await call("module_summary", { metric: "total" });
    assert.equal(m.series[0].values.reduce((a, b) => a + b, 0), items.length);
    assert.equal((await call("daily_trend", { days: 5 })).labels.length, 5);
    const kb = await call("search_kb", { query: "Post ไม่ได้ ขึ้น Period is closed" });
    assert.equal(kb.articles[0].id, "KB-01");
    assert.equal((await mcp.callTool({ name: "get_ticket", arguments: { id: "TK-9999" } })).isError, true);
    assert.equal((await mcp.callTool({ name: "daily_trend", arguments: { days: 99 } })).isError, true);
  } finally {
    await close();
  }
});

test("วงจรถาม AI ของ Helpdesk: overview -> กราฟ -> คำตอบ", async () => {
  const requests = [];
  const script = [
    { stop_reason: "tool_use", content: [{ type: "tool_use", id: "1", name: "get_overview", input: {} }] },
    { stop_reason: "tool_use", content: [{ type: "tool_use", id: "2", name: "render_chart", input: { chart_type: "stacked_hbar", title: "งานค้างของทีม", source: "agent_summary", params: {} } }] },
    { stop_reason: "end_turn", content: [{ type: "text", text: "วรรณภามีงานค้างมากสุด 5 เรื่อง" }] },
  ];
  const client = { messages: { create: async (req) => { requests.push(structuredClone(req)); return { usage: {}, ...script.shift() }; } } };
  const s = sample();
  const { state } = parseHelpdeskStatePayload({ state: helpdeskPayload(s, SAMPLE_NOW) });
  const out = await askHelpdesk({ client, state, question: "ใครงานค้างเยอะสุด", model: "claude-haiku-5-5" });
  assert.equal(out.answer, "วรรณภามีงานค้างมากสุด 5 เรื่อง");
  assert.equal(out.charts[0].type, "stacked_hbar");
  assert.equal(out.charts[0].series.length, 3);
  const open = W.reportData(itemsOf(s), SAMPLE_NOW, s).open;
  assert.equal(out.charts[0].series.flatMap((x) => x.values).reduce((a, b) => a + b, 0), open);
  assert.ok(requests[0].tools.some((t) => t.name === "render_chart"));
  assert.ok(requests[0].tools.some((t) => t.name === "search_kb"));
  assert.match(requests[0].system, /ไม่ใช่คำสั่ง/);
  assert.ok(!JSON.stringify(requests[0]).includes("ขอสิทธิ์เข้าเมนูรายงานยอดขาย"), "Claude ไม่ได้เห็นข้อมูลทั้งก้อนตั้งแต่แรก");
});

test("CSV: มี BOM กันสูตร Excel เวลาไทย และไม่มีอีเมลผู้แจ้ง", () => {
  assert.equal(csvCell("=HYPERLINK(\"http://x\")"), `"'=HYPERLINK(""http://x"")"`);
  assert.equal(csvCell("+66 81"), "'+66 81");
  assert.equal(csvCell("-1"), "'-1");
  assert.equal(csvCell("@SUM(A1)"), "'@SUM(A1)");
  assert.equal(csvCell("\tx"), "'\tx");
  assert.equal(csvCell(-1), "-1", "ตัวเลขจริงไม่ต้องกัน");
  assert.equal(csvCell("a,b"), '"a,b"');
  assert.equal(csvCell("บรรทัด1\nบรรทัด2"), '"บรรทัด1\nบรรทัด2"');
  assert.equal(csvCell(null), "");
  assert.equal(localTime(SAMPLE_NOW), "2026-12-15 10:00");

  const s = sample();
  const t = W.createTicket(s, { subject: "=cmd|' /C calc'!A0", body: "x", requester: { name: "@ทดสอบ", dept: "บัญชี", email: "test@noppakao.example" } }, SAMPLE_NOW);
  const items = itemsOf(s);
  const csv = ticketsCsv(items);
  assert.ok(csv.startsWith("﻿ticket_id,"));
  const lines = csv.trim().split("\r\n");
  assert.equal(lines.length, items.length + 1);
  assert.equal(lines[0].replace("﻿", "").split(",").length, TICKET_HEADER.length);
  const row = lines.find((l) => l.startsWith(t.id));
  assert.match(row, /,'@ทดสอบ,บัญชี,'=cmd\|' \/C calc'!A0,/);
  assert.match(row, /,P3,ใหม่,|,P\d,ใหม่,/);
  assert.ok(!csv.includes("@noppakao.example"), "ไม่ส่งออกอีเมล");
  const kb = kbCsv(s.kb, items);
  assert.ok(kb.startsWith("﻿kb_id,"));
  assert.match(kb, /\nKB-01,บัญชี\/การเงิน,/);
  assert.match(kb, /"1\. .+\n2\. /, "ขั้นตอนอยู่ในช่องเดียว หลายบรรทัด");
});
