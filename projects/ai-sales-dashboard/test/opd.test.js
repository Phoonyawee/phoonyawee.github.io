// OPD: MCP server ในหน่วยความจำ + วงจร AI (Claude จำลอง) + ตรวจข้อมูลจากเบราว์เซอร์
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { connectOpd, askOpd, parseOpdPayload } from "../backend/opd.js";
import { generateSample, SAMPLE_AS_OF } from "../../../public/projects/opd-dashboard/lib/sample-data.js";
import { computeStats, DEFAULT_SETTINGS } from "../../../public/projects/opd-dashboard/lib/opd-stats.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const visits = generateSample();
const settings = { ...structuredClone(DEFAULT_SETTINGS), asOf: SAMPLE_AS_OF };
const data = parseOpdPayload(JSON.parse(JSON.stringify({ visits, settings })));
const call = async (mcp, name, args) => (await mcp.callTool({ name, arguments: args })).structuredContent;

test("ai-mode.js ทั้งหกชุดต้องเหมือนกัน", () => {
  const read = (p) => fs.readFileSync(path.join(here, `../../../public/projects/${p}/lib/ai-mode.js`), "utf8");
  const a = read("ai-sales-dashboard");
  assert.equal(read("opd-dashboard"), a);
  assert.equal(read("invoice-matching"), a);
  assert.equal(read("erp-helpdesk"), a);
  assert.equal(read("route-planner"), a);
  assert.equal(read("truck-loader"), a);
});

test("ข้อมูลจากเบราว์เซอร์: รับเฉพาะช่องที่รู้จัก ทิ้งแถวที่ผิด", () => {
  assert.equal(data.visits.length, visits.length);
  assert.deepEqual(Object.keys(data.visits[0]).sort(), ["appt", "arrive", "clinic", "docIn", "docOut", "drug", "lab", "labDone", "outcome", "pay", "queue", "right", "screen", "type"]);
  const bad = parseOpdPayload({
    visits: [
      { queue: "A1", clinic: "อายุรกรรม", arrive: 500, name: "ชื่อจริง", hn: "123" },
      { queue: "A2", clinic: "ไม่มีคลินิกนี้", arrive: 500 },
      { queue: "A3", clinic: "จักษุ", arrive: 600, screen: 550 },
      { queue: "A1", clinic: "จักษุ", arrive: 500 },
    ],
    settings: { asOf: 99999, total: 90 },
  });
  assert.deepEqual(bad.visits.map((v) => v.queue), ["A1"]);
  assert.equal(bad.visits[0].name, undefined);
  assert.equal(bad.settings.total, 90);
  assert.equal(bad.settings.asOf, 660);
  assert.throws(() => parseOpdPayload({ visits: [] }), /ยังไม่มีข้อมูล/);
});

test("tools: ตัวเลขตรงกับหน้า dashboard", async () => {
  const { mcp, close } = await connectOpd(data);
  try {
    const names = (await mcp.listTools()).tools.map((t) => t.name);
    assert.deepEqual(names, ["get_overview", "compare_groups", "list_patients", "doctor_capacity", "appointments"]);

    const st = computeStats(visits, settings);
    const o = await call(mcp, "get_overview", {});
    assert.equal(o.patients, st.n);
    assert.equal(o.total_minutes.median, st.total.median);
    assert.equal(o.doctor_wait.median, st.doctor.median);
    assert.equal(o.as_of, "11:00");
    assert.ok(o.bottleneck.stage);
    assert.ok(o.insights.length > 0);

    const byClinic = await call(mcp, "compare_groups", { group_by: "clinic", metrics: ["patients"] });
    assert.equal(byClinic.series[0].values.reduce((a, b) => a + b, 0), st.n);
    const stages = await call(mcp, "compare_groups", { group_by: "clinic", metrics: ["screen", "doctor", "exam"], stat: "mean" });
    assert.equal(stages.series.length, 3);
    assert.equal(stages.metric_label, "เวลา (นาที)");
    const split = await call(mcp, "compare_groups", { group_by: "arrival_hour", metrics: ["patients"], split_by: "type" });
    assert.deepEqual(split.series.map((s) => s.name), ["นัด", "walk-in"]);
    const mixed = await mcp.callTool({ name: "compare_groups", arguments: { group_by: "clinic", metrics: ["doctor", "patients"] } });
    assert.equal(mixed.isError, true);

    const waiting = await call(mcp, "list_patients", { status: "waiting", limit: 5 });
    assert.equal(waiting.patients[0].queue, st.waitingNow[0].queue, "คนที่รอนานสุดตรงกับบนจอ");
    assert.equal(waiting.patients[0].waited_minutes, st.waitingNow[0].waited);
    const longDoc = await call(mcp, "list_patients", { status: "all", stage: "doctor", min_wait: 90, limit: 30 });
    assert.ok(longDoc.patients.every((p) => p.stage_minutes["รอพบแพทย์"] >= 90));
  } finally {
    await close();
  }
});

test("วงจรถาม AI ของ OPD: overview -> กราฟ -> คำตอบ", async () => {
  const requests = [];
  const script = [
    { stop_reason: "tool_use", content: [{ type: "tool_use", id: "1", name: "get_overview", input: {} }] },
    { stop_reason: "tool_use", content: [{ type: "tool_use", id: "2", name: "render_chart", input: { chart_type: "stacked_hbar", title: "เวลาแต่ละจุดแยกคลินิก", source: "compare_groups", params: { group_by: "clinic", metrics: ["screen", "doctor", "pay"], stat: "mean" } } }] },
    { stop_reason: "end_turn", content: [{ type: "text", text: "ศัลยกรรมรอพบแพทย์นานที่สุด" }] },
  ];
  const client = { messages: { create: async (req) => { requests.push(structuredClone(req)); return { usage: {}, ...script.shift() }; } } };
  const out = await askOpd({ client, data, question: "คลินิกไหนรอนานสุด" });
  assert.equal(out.answer, "ศัลยกรรมรอพบแพทย์นานที่สุด");
  assert.equal(out.charts[0].type, "stacked_hbar");
  assert.equal(out.charts[0].series.length, 3);
  assert.deepEqual(requests[0].tools.map((t) => t.name), ["get_overview", "compare_groups", "list_patients", "doctor_capacity", "appointments", "render_chart"]);
  assert.ok(!JSON.stringify(requests[0]).includes(`"${visits[0].queue}"`), "Claude ไม่ได้เห็นตารางคนไข้ตรงๆ ตั้งแต่แรก");
});

test("โหมดออฟไลน์ของ OPD: ตัวอย่างคำถามตอบได้และตรงกับข้อมูล", async () => {
  const { answerOpd, OPD_EXAMPLES } = await import("../../../public/projects/opd-dashboard/lib/opd-assistant.js");
  for (const q of OPD_EXAMPLES) {
    const out = answerOpd(q, visits, settings);
    assert.ok(out.answer.length > 20, q);
    assert.doesNotMatch(out.answer, /ตอบได้เฉพาะ/, q);
  }
  assert.match(answerOpd("คลินิกไหนเสร็จช้าที่สุด", visits, settings).answer, /ศัลยกรรม.*ช้ากว่าตาราง 50 นาที/);
  assert.match(answerOpd("ราคาทองวันนี้", visits, settings).answer, /ตอบได้เฉพาะคำถามแบบตัวอย่าง/);
  assert.match(answerOpd("สรุป", [], settings).answer, /ยังไม่มีข้อมูล/);
});
