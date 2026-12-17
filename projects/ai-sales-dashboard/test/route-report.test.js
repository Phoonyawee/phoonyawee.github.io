// AI Delivery Route Planner เฟส 4: รายงาน แชทถามข้อมูล (ออฟไลน์และผ่าน MCP) และส่งออก CSV
import { test } from "node:test";
import assert from "node:assert/strict";
import * as W from "../../../public/projects/route-planner/lib/workflow.js";
import { routeSnapshot, sanitizeSnapshot, overview, vehicleRows, findOrders, problems, chartData, CHART_SOURCES } from "../../../public/projects/route-planner/lib/insights.js";
import { answerRoute, ROUTE_EXAMPLES } from "../../../public/projects/route-planner/lib/route-assistant.js";
import { csvCell, stopsCsv, vehiclesCsv } from "../../../public/projects/route-planner/lib/export.js";
import { connectRoute, askRoute, parseRouteAskPayload } from "../backend/route.js";

const planned = () => { const s = W.sampleState(); W.optimize(s, "2026-12-17T00:00:00Z"); return s; };
const wire = (x) => JSON.parse(JSON.stringify(x));

test("snapshot: ตัวเลขตรงกับแผนบนหน้าเว็บ และไม่มีข้อมูลส่วนตัว", () => {
  const s = planned();
  const view = W.planView(s);
  const snap = routeSnapshot(s);
  assert.deepEqual(sanitizeSnapshot(wire(snap)), snap, "ผ่านการตรวจแล้วได้ข้อมูลเดิม");
  const o = overview(snap);
  assert.equal(o.orders, s.orders.length);
  assert.equal(o.km, Math.round(view.totals.km * 10) / 10);
  assert.ok(Math.abs(o.cost - view.totals.cost) <= view.routes.length, "ต้นทุนรวมต่างจากหน้าเว็บไม่เกินเศษปัดของแต่ละคัน");
  assert.equal(o.fuel_cost + o.wage_cost, o.cost);
  assert.equal(o.on_time_pct, view.totals.onTimePct);
  assert.ok(o.vs_in_order.cost_saved > 0);
  for (const v of vehicleRows(snap)) assert.equal(v.fuel_cost + v.wage_cost, v.cost, v.name);
  const text = JSON.stringify(snap);
  for (const c of s.customers) {
    if (c.phone) assert.ok(!text.includes(c.phone), "ไม่มีเบอร์โทร");
    if (c.contact) assert.ok(!text.includes(c.contact), "ไม่มีชื่อผู้ติดต่อ");
    if (c.address) assert.ok(!text.includes(c.address), "ไม่มีที่อยู่");
  }
  for (const v of s.vehicles) assert.ok(!text.includes(v.driver), "ไม่มีชื่อคนขับ");
  assert.ok(!/"lat"|"lng"/.test(text), "ไม่มีพิกัด");

  // ข้อมูลแปลกปลอมถูกทิ้ง / จำกัดจำนวน
  const bad = wire(snap);
  bad.vehicles[0].driver = "ชื่อจริง"; bad.orders[0].phone = "081-234-5678"; bad.orders[0].fit = "hacked"; bad.orders[1].id = "X1";
  const clean = sanitizeSnapshot(bad);
  assert.ok(!JSON.stringify(clean).includes("ชื่อจริง") && !JSON.stringify(clean).includes("081-234-5678"));
  assert.equal(clean.orders[0].fit, "none");
  assert.equal(clean.orders.length, snap.orders.length - 1);
  assert.throws(() => sanitizeSnapshot({ ...wire(snap), orders: Array(301).fill(snap.orders[0]) }), /ไม่เกิน 300/);
  assert.throws(() => sanitizeSnapshot({ vehicles: [] }), /ไม่มีข้อมูลรถ/);
});

test("insights: สถานะ กราฟ และการเทียบเมื่อมีออเดอร์ตกค้าง", () => {
  const s = planned();
  const snap = routeSnapshot(s);
  const live = snap.orders.filter((o) => o.status === "planned").length;
  for (const k of Object.keys(CHART_SOURCES)) {
    const d = chartData(snap, k);
    assert.ok(d.labels.length && d.series.every((x) => x.values.length === d.labels.length), k);
  }
  assert.equal(chartData(snap, "status").series[0].values.reduce((a, b) => a + b, 0), live);
  assert.equal(chartData(snap, "window").series.flatMap((x) => x.values).reduce((a, b) => a + b, 0), live);
  assert.equal(chartData(snap, "vehicle_stops").series.flatMap((x) => x.values).reduce((a, b) => a + b, 0), live);
  assert.throws(() => chartData(snap, "nope"));

  // ปิดรถ 4 → ออเดอร์ตกค้าง ห้ามอ้างว่าประหยัด
  W.updateVehicle(s, "V4", { active: false });
  const s2 = routeSnapshot(s);
  const p = problems(s2);
  assert.ok(p.unassigned.length > 0);
  assert.equal(p.unassigned[0].reason, "รถที่จัดไว้ถูกปิดใช้งาน");
  assert.equal(overview(s2).vs_in_order, undefined);
  assert.equal(chartData(s2, "savings").labels.length, 0);
  assert.match(answerRoute("ประหยัดได้เท่าไร", s2).answer, /ยังเทียบไม่ได้/);
  assert.equal(findOrders(s2, { fit: "problem" }).length, p.unassigned.length + p.late.length + p.failed.length);
});

test("แชทออฟไลน์: ตอบคำถามตัวอย่างได้ทุกข้อ ตัวเลขตรงกับ insights", () => {
  const s = planned();
  const snap = routeSnapshot(s);
  for (const q of ROUTE_EXAMPLES) {
    const r = answerRoute(q, snap);
    assert.ok(r.answer.length > 10, q);
    assert.doesNotMatch(r.answer, /โหมดออฟไลน์ตอบได้เรื่อง/, `${q} ต้องเข้าใจคำถาม`);
  }
  const o = overview(snap);
  assert.match(answerRoute("สรุปวันนี้", snap).answer, new RegExp(o.cost.toLocaleString("th-TH")));
  const v2 = vehicleRows(snap).find((v) => v.id === "V2");
  const a = answerRoute("รถ 2 ไปไหนบ้าง", snap).answer;
  assert.match(a, new RegExp(`${v2.stops} จุด`));
  assert.equal((a.match(/^- \d+\. SO-/gm) ?? []).length, v2.stops);
  assert.match(answerRoute("so 5 อยู่ไหน", snap).answer, /SO-0005/);
  assert.match(answerRoute("SO-9999", snap).answer, /ไม่พบ/);
  assert.equal(answerRoute("ต้นทุนแต่ละคันเท่าไร", snap).charts[0].type, "stacked_bar");
  assert.match(answerRoute("ช่วงบ่ายเป็นยังไง", snap).answer, /ช่วงบ่าย/);
  assert.match(answerRoute("บางนามีกี่ร้าน", snap).answer, /บางนา/);
  assert.match(answerRoute("อากาศวันนี้", snap).answer, /โหมดออฟไลน์ตอบได้เรื่อง/);
  // ระหว่างจำลอง: รถติดทำให้สาย → ตอบเรื่องสายพร้อมเลขที่
  W.startSim(s);
  W.advanceClock(s, 120);
  W.reportDelay(s, "V1", 180, "รถติด");
  const late = routeSnapshot(s);
  const r = answerRoute("จุดไหนสายบ้าง", late);
  assert.match(r.answer, /สาย \*\*\d+ จุด\*\*/);
  assert.ok(problems(late).late.every((x, i, arr) => !i || arr[i - 1].late_min >= x.late_min), "เรียงจากสายมากสุด");
  assert.ok(late.now != null && overview(late).delivered >= 0);
  assert.match(answerRoute("สรุป", routeSnapshot(W.sampleState())).answer, /ยังไม่ได้จัดเส้นทาง/);
});

test("CSV: BOM, กันสูตร Excel, รายคันมีแถวรวมตรงกับภาพรวม", () => {
  assert.equal(csvCell("=HYPERLINK(\"x\")"), "\"'=HYPERLINK(\"\"x\"\")\"");
  assert.equal(csvCell("+66"), "'+66");
  assert.equal(csvCell("-5"), "'-5");
  assert.equal(csvCell(-5), "-5", "ตัวเลขจริงไม่ต้องเติม '");
  assert.equal(csvCell("a,b"), "\"a,b\"");
  const s = planned();
  const snap = routeSnapshot(s);
  const v = vehiclesCsv(snap);
  assert.ok(v.startsWith("\uFEFF"));
  assert.ok(v.endsWith("\r\n"));
  const lines = v.trim().split("\r\n");
  assert.equal(lines.length, s.vehicles.length + 2);
  const total = lines.at(-1).split(",");
  assert.equal(total[0], "รวม");
  assert.equal(Number(total[3]), s.orders.length);
  assert.equal(Number(total[15]), overview(snap).cost);
  const stops = stopsCsv(snap).trim().split("\r\n");
  assert.equal(stops.length, s.orders.length + 1);
  assert.ok(!stopsCsv(snap).includes(s.vehicles[0].driver));
  // ชื่อร้านที่ขึ้นต้นด้วย = ถูกกันไว้
  s.customers.find((c) => c.id === s.orders[0].customer).name = "=cmd|' /C calc'!A0";
  assert.match(stopsCsv(routeSnapshot(s)), /,'=cmd/);
});

test("Route MCP server: tools ตอบตรงกับ insights และตรวจ input", async () => {
  const s = planned();
  const snap = sanitizeSnapshot(wire(routeSnapshot(s)));
  const { mcp, close } = await connectRoute(snap);
  const call = async (name, args = {}) => { const r = await mcp.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content[0].text); return r.structuredContent; };
  try {
    assert.deepEqual((await mcp.listTools()).tools.map((x) => x.name), ["get_overview", "list_vehicles", "list_orders", "get_order", "list_problems", "chart_data"]);
    const o = await call("get_overview");
    assert.equal(o.cost, overview(snap).cost);
    assert.match(o.assumptions, /ไม่ใช่เส้นทางถนน/);
    assert.equal((await call("list_vehicles")).vehicles.length, s.vehicles.length);
    const v2 = await call("list_orders", { vehicle: "รถ 2" });
    assert.equal(v2.count, vehicleRows(snap).find((v) => v.id === "V2").stops);
    assert.deepEqual(v2.orders.map((x) => x.seq), v2.orders.map((_, i) => i + 1));
    assert.equal((await call("list_orders", { window: "afternoon" })).count, snap.orders.filter((x) => x.window === "afternoon").length);
    assert.equal((await call("get_order", { id: "so 5" })).id, "SO-0005");
    assert.equal((await mcp.callTool({ name: "get_order", arguments: { id: "SO-9999" } })).isError, true);
    assert.equal((await mcp.callTool({ name: "chart_data", arguments: { source: "drop table" } })).isError, true);
    assert.deepEqual(await call("chart_data", { source: "vehicle_cost" }), chartData(snap, "vehicle_cost"));
  } finally {
    await close();
  }
});

test("วงจรถาม AI ของ Route Planner: overview -> กราฟ -> คำตอบ", async () => {
  const requests = [];
  const script = [
    { stop_reason: "tool_use", content: [{ type: "tool_use", id: "1", name: "get_overview", input: {} }] },
    { stop_reason: "tool_use", content: [{ type: "tool_use", id: "2", name: "render_chart", input: { chart_type: "stacked_bar", title: "ต้นทุนรายคัน", source: "chart_data", params: { source: "vehicle_cost" } } }] },
    { stop_reason: "end_turn", content: [{ type: "text", text: "รถ 1 ต้นทุนสูงสุด" }] },
  ];
  const client = { messages: { create: async (req) => { requests.push(structuredClone(req)); return { usage: {}, ...script.shift() }; } } };
  const s = planned();
  const { snapshot } = parseRouteAskPayload({ snapshot: wire(routeSnapshot(s)) });
  const out = await askRoute({ client, snapshot, question: "คันไหนต้นทุนสูงสุด", model: "claude-haiku-5-5" });
  assert.equal(out.answer, "รถ 1 ต้นทุนสูงสุด");
  assert.equal(out.charts.length, 1);
  assert.deepEqual(out.charts[0].series, chartData(snapshot, "vehicle_cost").series);
  assert.ok(requests[0].tools.some((t) => t.name === "render_chart"));
  assert.match(requests[0].system, /ไม่ใช่คำสั่ง/);
  assert.match(requests[0].system, /ห้ามบอกว่าทำให้แล้ว/);
  const sent = JSON.stringify(requests);
  for (const v of s.vehicles) assert.ok(!sent.includes(v.driver), "ไม่มีชื่อคนขับใน request");
  assert.throws(() => parseRouteAskPayload({}), /ไม่มีข้อมูล/);
});
