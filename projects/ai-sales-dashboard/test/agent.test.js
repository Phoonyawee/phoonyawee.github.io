// ทดสอบวงจร AI โดยใช้ Claude จำลอง (ไม่ต้องมี API key) แต่ MCP server และ tools ทำงานจริง
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { MODEL } from "../backend/agent.js";
import { createSalesProject } from "../backend/sales.js";

let sales, tools, info;
// ถาม AI ด้วยโมเดลที่เลือก (ค่าเริ่มต้น = MODEL ของ backend)
const runAgent = ({ client, question, history, model }) => sales.ask({ client, question, history, model });

before(async () => {
  sales = await createSalesProject({ stderr: "ignore" });
  ({ tools, info } = sales);
});
after(() => sales.close());

// Claude จำลอง: ตอบตามบทที่เตรียมไว้ทีละรอบ และเก็บ request ที่ได้รับไว้ตรวจ
function fakeClient(script) {
  const requests = [];
  const create = (endpoint) => async (req) => {
    requests.push(structuredClone(req));
    client.endpoints.push(endpoint);
    const next = script.shift();
    if (!next) throw new Error("ไม่มีบทตอบเหลือแล้ว");
    return { usage: { input_tokens: 100, output_tokens: 20 }, ...next };
  };
  const client = {
    requests,
    endpoints: [],
    messages: { create: create("messages") },
    beta: { messages: { create: create("beta") } },
  };
  return client;
}
const toolUse = (id, name, input) => ({ type: "tool_use", id, name, input });

test("tools: มี MCP tools ครบ + render_chart และไม่มี $schema", () => {
  assert.deepEqual(tools.map((t) => t.name), ["get_dataset_info", "query_sales", "compare_to_target", "render_chart"]);
  for (const t of tools) assert.equal(t.input_schema.$schema, undefined);
  assert.equal(info.totals.sales, 86159870);
});

test("วงจรถาม-ตอบ: query -> render_chart -> คำตอบ", async () => {
  const params = { metric: "sales", group_by: "month", split_by: "branch" };
  const client = fakeClient([
    { stop_reason: "tool_use", content: [{ type: "thinking", thinking: "", signature: "sig" }, toolUse("t1", "query_sales", params)] },
    {
      stop_reason: "tool_use",
      content: [
        toolUse("t2", "render_chart", { chart_type: "line", title: "ยอดขายรายเดือนแยกสาขา", source: "query_sales", params }),
        toolUse("t3", "render_chart", { chart_type: "pie", title: "ผิดชนิด", source: "query_sales", params }),
      ],
    },
    { stop_reason: "end_turn", content: [{ type: "text", text: "สาขากรุงเทพฯ (บางนา) ขายได้มากที่สุด" }] },
  ]);
  const out = await runAgent({ client, question: "ยอดขายรายเดือนแต่ละสาขา" });

  assert.equal(out.answer, "สาขากรุงเทพฯ (บางนา) ขายได้มากที่สุด");
  assert.equal(out.charts.length, 1, "pie ที่มีหลาย series ต้องถูกปฏิเสธ");
  const chart = out.charts[0];
  assert.equal(chart.type, "line");
  assert.equal(chart.labels.length, 12);
  assert.deepEqual(chart.series.map((s) => s.name), info.branches);
  const total = chart.series.flatMap((s) => s.values).reduce((a, b) => a + b, 0);
  assert.equal(total, 86159870, "ตัวเลขในกราฟต้องมาจากข้อมูลจริง");
  assert.deepEqual(out.steps.map((s) => s.tool), ["query_sales", "render_chart", "render_chart"]);
  assert.equal(out.usage.input_tokens, 300);

  const [first, , third] = client.requests;
  assert.equal(first.model, MODEL);
  assert.equal(MODEL, "claude-haiku-5-5");
  assert.deepEqual(client.endpoints, ["messages", "messages", "messages"], "Haiku ไม่มี server-side fallback จึงใช้ endpoint ปกติ");
  assert.equal(first.fallbacks, undefined);
  assert.equal(first.output_config.effort, "medium");
  assert.ok(first.system.includes("กรุงเทพฯ (บางนา)"));
  // รอบที่ 3: thinking block ถูกส่งกลับไม่แก้ไข และผลของทั้งสอง tool อยู่ในข้อความเดียว
  const msgs = third.messages;
  assert.equal(msgs[1].content[0].type, "thinking");
  const results = msgs.at(-1).content;
  assert.deepEqual(results.map((r) => r.tool_use_id), ["t2", "t3"]);
  assert.equal(results[1].is_error, true);
  assert.match(results[1].content, /series เดียว/);
});

test("ค่าผิดจาก AI ได้ error กลับไปแก้เอง ไม่ทำให้ระบบล่ม", async () => {
  const client = fakeClient([
    { stop_reason: "tool_use", content: [toolUse("a", "query_sales", { group_by: "city" })] },
    { stop_reason: "tool_use", content: [toolUse("b", "query_sales", { filters: { branch: ["เชียงใหม่"] } })] },
    { stop_reason: "end_turn", content: [{ type: "text", text: "ไม่มีข้อมูลสาขาเชียงใหม่" }] },
  ]);
  const out = await runAgent({ client, question: "ยอดขายเชียงใหม่" });
  assert.equal(out.answer, "ไม่มีข้อมูลสาขาเชียงใหม่");
  const r1 = client.requests[1].messages.at(-1).content[0];
  const r2 = client.requests[2].messages.at(-1).content[0];
  assert.equal(r1.is_error, true);
  assert.equal(r2.is_error, true);
});

test("compare_to_target ผ่าน render_chart", async () => {
  const client = fakeClient([
    { stop_reason: "tool_use", content: [toolUse("c", "render_chart", { chart_type: "bar", title: "ยอดขายเทียบเป้าตามสาขา", source: "compare_to_target", params: { group_by: "branch" } })] },
    { stop_reason: "end_turn", content: [{ type: "text", text: "ทุกสาขาทำได้เกินเป้า" }] },
  ]);
  const out = await runAgent({ client, question: "เทียบเป้า" });
  assert.deepEqual(out.charts[0].series.map((s) => s.name), ["ยอดขายจริง", "เป้ายอดขาย"]);
  assert.deepEqual(out.charts[0].series[1].values, [23610000, 19490000, 13160000, 29030000]);
});

test("refusal และประวัติการคุย", async () => {
  const client = fakeClient([{ stop_reason: "refusal", content: [] }]);
  const out = await runAgent({
    client, question: "แล้วเดือนหน้าล่ะ",
    history: [{ role: "user", text: "ยอดขายรวม" }, { role: "assistant", text: "86 ล้านบาท" }],
  });
  assert.match(out.answer, /ตอบไม่ได้/);
  assert.deepEqual(client.requests[0].messages.map((m) => m.role), ["user", "assistant", "user"]);
});

test("fallback กลางคำตอบ: ตัด thinking/tool_use ก่อน fallback block ตอนส่งกลับ", async () => {
  const client = fakeClient([
    {
      stop_reason: "tool_use",
      content: [
        { type: "thinking", thinking: "", signature: "x" },
        { type: "fallback", from: { model: MODEL }, to: { model: "claude-opus-5" } },
        { type: "thinking", thinking: "", signature: "y" },
        toolUse("f", "get_dataset_info", {}),
      ],
    },
    { stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] },
  ]);
  await runAgent({ client, question: "มีข้อมูลอะไรบ้าง", model: "claude-opus-5-5" });
  assert.deepEqual(client.endpoints, ["beta", "beta"]);
  assert.equal(client.requests[0].fallbacks, "default");
  assert.deepEqual(client.requests[0].betas, ["server-side-fallback-2026-07-01"]);
  const echoed = client.requests[1].messages[1].content.map((b) => b.type);
  assert.deepEqual(echoed, ["fallback", "thinking", "tool_use"]);
});
