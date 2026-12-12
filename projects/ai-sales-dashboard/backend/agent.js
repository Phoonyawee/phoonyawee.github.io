// วงจรถาม AI ที่ใช้ร่วมกันทุกโปรเจกต์: ส่งคำถาม + tools ให้ Claude, รัน tool ที่ Claude เลือกผ่าน MCP, วนจนได้คำตอบ
// render_chart เป็น tool ของ backend เอง (ไม่ได้อยู่ใน MCP server) เพราะเป็นงานของหน้าจอ ไม่ใช่ข้อมูล

// Haiku: ถูกที่สุด ($0.10/$0.50 ต่อล้าน token) พอสำหรับงานเลือก tool + สรุปผล เพราะตัวเลขทั้งหมดมาจาก tool
export const MODEL = process.env.CLAUDE_MODEL || "claude-haiku-5-5";
export const EFFORT = process.env.CLAUDE_EFFORT || "medium";
const MAX_STEPS = 6; // จำนวนรอบเรียก Claude สูงสุดต่อคำถาม กันวนไม่จบ (และกันค่าใช้จ่าย)
export const MAX_CHARTS = 3;

/** แปลงรายการ tools ของ MCP เป็นรูปแบบ tools ของ Claude API */
export function toClaudeTools(mcpTools, extra = []) {
  const tools = mcpTools.map((t) => {
    const { $schema, ...schema } = t.inputSchema || { type: "object", properties: {} };
    return { name: t.name, description: t.description || t.title || t.name, input_schema: schema };
  });
  return [...tools, ...extra];
}

export async function callMcp(mcp, name, args) {
  const res = await mcp.callTool({ name, arguments: args || {} });
  const text = (res.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
  if (res.isError) throw new Error(text || `tool ${name} error`);
  return { text, data: res.structuredContent ?? JSON.parse(text) };
}

/** นิยาม tool render_chart: ตัวเลขในกราฟดึงจาก tool ใน sources โดยตรง AI ใส่ตัวเลขเองไม่ได้ */
export function chartTool({ types, sources, guide }) {
  return {
    name: "render_chart",
    description:
      "แสดงกราฟบน dashboard ให้ผู้ใช้เห็น ตัวเลขในกราฟจะถูกดึงจาก source ด้วย params ที่ให้มาโดยตรง " +
      `(ไม่ต้องและห้ามใส่ตัวเลขเอง) เรียกได้ไม่เกิน ${MAX_CHARTS} ครั้งต่อคำถาม\n${guide}`,
    input_schema: {
      type: "object",
      properties: {
        chart_type: { type: "string", enum: types },
        title: { type: "string", description: "ชื่อกราฟภาษาไทย สั้น บอกตัวชี้วัดและมิติ" },
        source: { type: "string", enum: sources, description: "tool ที่ใช้ดึงข้อมูลของกราฟ" },
        params: { type: "object", description: "arguments ของ tool ที่ระบุใน source (รูปแบบเดียวกับตอนเรียก tool นั้น)" },
      },
      required: ["chart_type", "title", "source", "params"],
      additionalProperties: false,
    },
  };
}

/** รัน render_chart: เรียก source ผ่าน MCP แล้วเก็บกราฟไว้ใน charts */
export async function renderChart({ mcp, input, charts, types, sources, defaultLabel }) {
  if (charts.length >= MAX_CHARTS) throw new Error(`แสดงกราฟได้สูงสุด ${MAX_CHARTS} กราฟต่อคำถาม`);
  if (!types.includes(input.chart_type)) throw new Error(`chart_type ต้องเป็นหนึ่งใน ${types.join(", ")}`);
  if (!sources.includes(input.source)) throw new Error(`source ต้องเป็นหนึ่งใน ${sources.join(", ")}`);
  const { data } = await callMcp(mcp, input.source, input.params);
  if (!Array.isArray(data.labels) || !Array.isArray(data.series)) throw new Error(`${input.source} ไม่ได้คืน labels/series`);
  if (["pie", "doughnut"].includes(input.chart_type) && data.series.length > 1) {
    throw new Error("กราฟวงกลมรองรับ series เดียว ให้เอา split_by ออก หรือใช้กราฟแท่งซ้อนแทน");
  }
  if (input.chart_type.startsWith("stacked") && data.series.length < 2) {
    throw new Error("กราฟแท่งซ้อนต้องมีหลาย series ให้ใช้ bar แทน");
  }
  const chart = {
    type: input.chart_type,
    title: String(input.title || "").slice(0, 120),
    labels: data.labels,
    series: data.series,
    metric_label: data.metric_label || defaultLabel,
  };
  charts.push(chart);
  return JSON.stringify({ rendered: true, chart_number: charts.length, labels: chart.labels, series: chart.series });
}

// หลัง server-side fallback กลางคำตอบ: ตัด thinking/tool_use ที่อยู่ก่อน fallback block สุดท้ายออกก่อนส่งกลับ
function echoContent(content) {
  const last = content.findLastIndex((b) => b.type === "fallback");
  if (last < 0) return content;
  const drop = new Set(["thinking", "redacted_thinking", "tool_use"]);
  return content.filter((b, i) => i >= last || !drop.has(b.type));
}

/** Haiku ไม่มี server-side fallback จึงใช้ endpoint ปกติ ส่วนโมเดลอื่นเปิด fallback ไว้ */
export function createMessage(client, model, params) {
  const body = { model, max_tokens: 16000, output_config: { effort: EFFORT }, cache_control: { type: "ephemeral" }, ...params };
  if (/haiku/.test(model)) return client.messages.create(body);
  return client.beta.messages.create({ ...body, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" });
}

/**
 * @param {object} o
 * @param {import("@anthropic-ai/sdk").default} o.client
 * @param {string} o.system
 * @param {any[]} o.tools
 * @param {(name: string, input: any, charts: any[]) => Promise<string>} o.runTool
 * @param {string} o.question
 * @param {{role: "user"|"assistant", text: string}[]} [o.history] บทสนทนาก่อนหน้า (เฉพาะข้อความ)
 * @param {string} [o.model]
 * @param {string} [o.offTopic] ข้อความเมื่อโมเดลปฏิเสธ
 */
export async function runAgent({ client, system, tools, runTool, question, history = [], model = MODEL, offTopic = "ขออภัย คำถามนี้ตอบไม่ได้" }) {
  const messages = [
    ...history.map((h) => ({ role: h.role, content: h.text })),
    { role: "user", content: question },
  ];
  const charts = [];
  const steps = [];
  const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0 };

  for (let i = 0; i < MAX_STEPS; i++) {
    const response = await createMessage(client, model, { system, tools, messages });
    for (const k of Object.keys(usage)) usage[k] += response.usage?.[k] || 0;

    const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();

    if (response.stop_reason === "refusal") return { answer: offTopic, charts, steps, usage, model };
    if (response.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: echoContent(response.content) });
      continue;
    }
    if (response.stop_reason !== "tool_use") {
      const cut = response.stop_reason === "max_tokens" ? "\n\n(คำตอบยาวเกินไปจึงถูกตัด)" : "";
      return { answer: (text || "ไม่มีคำตอบ") + cut, charts, steps, usage, model: response.model || model };
    }

    messages.push({ role: "assistant", content: echoContent(response.content) });
    const results = [];
    for (const block of response.content.filter((b) => b.type === "tool_use")) {
      steps.push({ tool: block.name, input: block.input });
      try {
        results.push({ type: "tool_result", tool_use_id: block.id, content: await runTool(block.name, block.input, charts) });
      } catch (e) {
        results.push({ type: "tool_result", tool_use_id: block.id, content: `Error: ${e.message}`, is_error: true });
      }
    }
    messages.push({ role: "user", content: results }); // ผลของทุก tool ในรอบเดียวกันต้องส่งในข้อความเดียว
  }
  return { answer: "คำถามนี้ซับซ้อนเกินไป ลองแบ่งเป็นคำถามย่อยนะครับ", charts, steps, usage, model };
}
