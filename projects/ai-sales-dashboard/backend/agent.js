// วงจรถาม AI: ส่งคำถาม + tools ให้ Claude, รัน tool ที่ Claude เลือกผ่าน MCP, วนจนได้คำตอบ
// render_chart เป็น tool ของ backend เอง (ไม่ได้อยู่ใน MCP server) เพราะเป็นงานของหน้าจอ ไม่ใช่ข้อมูล

export const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";
const EFFORT = process.env.CLAUDE_EFFORT || "medium";
const MAX_STEPS = 8; // จำนวนรอบเรียก Claude สูงสุดต่อคำถาม กันวนไม่จบ
const MAX_CHARTS = 4;

export const CHART_TYPES = ["bar", "horizontal_bar", "stacked_bar", "line", "pie", "doughnut"];
const CHART_SOURCES = ["query_sales", "compare_to_target"];

const CHART_TOOL = {
  name: "render_chart",
  description:
    "แสดงกราฟบน dashboard ให้ผู้ใช้เห็น ตัวเลขในกราฟจะถูกดึงจาก source ด้วย params ที่ให้มาโดยตรง " +
    "(ไม่ต้องและห้ามใส่ตัวเลขเอง) เรียกได้หลายครั้งถ้าคำถามต้องการหลายกราฟ\n" +
    "เลือกชนิดกราฟ: line=แนวโน้มตามเวลา (group_by month/quarter), bar=เปรียบเทียบกลุ่ม, " +
    "horizontal_bar=จัดอันดับหรือชื่อยาว (sort desc), stacked_bar=ส่วนประกอบในแต่ละกลุ่ม (ต้องมี split_by), " +
    "pie/doughnut=สัดส่วนของทั้งหมด ใช้เมื่อมีไม่เกิน 6 ชิ้นและ series เดียว",
  input_schema: {
    type: "object",
    properties: {
      chart_type: { type: "string", enum: CHART_TYPES },
      title: { type: "string", description: "ชื่อกราฟภาษาไทย สั้น บอกตัวชี้วัด มิติ และช่วงเวลา" },
      source: { type: "string", enum: CHART_SOURCES, description: "tool ที่ใช้ดึงข้อมูลของกราฟ" },
      params: { type: "object", description: "arguments ของ tool ที่ระบุใน source (รูปแบบเดียวกับตอนเรียก tool นั้น)" },
    },
    required: ["chart_type", "title", "source", "params"],
    additionalProperties: false,
  },
};

function systemPrompt(info) {
  return `คุณคือผู้ช่วยวิเคราะห์ยอดขายใน AI Sales Dashboard ตอบเป็นภาษาไทย

ข้อมูล: ${info.title} (${info.note}) ช่วง ${info.date_range.from} ถึง ${info.date_range.to}
สาขา: ${info.branches.join(", ")}
หมวดสินค้า: ${info.categories.join(", ")}
คำว่า "ปีนี้" หมายถึงปี 2026 ซึ่งเป็นปีเดียวที่มีข้อมูล

วิธีทำงาน:
- ตัวเลขทุกตัวในคำตอบต้องมาจากผลของ tool ห้ามเดาหรือคำนวณจากความจำ
- เวลาสรุปแนวโน้มตามเวลา ให้ไล่ดูค่าทีละช่วงก่อนเลือกคำ: ใช้ "เพิ่มขึ้นต่อเนื่อง" หรือ "ลดลงต่อเนื่อง" เฉพาะเมื่อทุกช่วงเปลี่ยนไปทางเดียวกันจริง
  ถ้ามีขึ้นมีลงสลับกัน ให้ใช้ "แนวโน้มโดยรวมเพิ่มขึ้น/ลดลง" แล้วบอกช่วงที่สวนทางที่เห็นชัด เช่น "แม้ ก.พ. และ ก.ย. จะลดลงจากเดือนก่อน"
- ถ้าคำถามเหมาะกับภาพ (แนวโน้ม เปรียบเทียบ สัดส่วน อันดับ) ให้เรียก render_chart ด้วย params เดียวกับที่ใช้ query
- ใช้ชื่อสาขา พนักงาน หมวด และสินค้าให้ตรงกับในข้อมูลทุกตัวอักษร ถ้าไม่แน่ใจให้เรียก get_dataset_info
- คำตอบสั้นและได้ใจความ 2-5 ประโยค ระบุตัวเลขสำคัญพร้อมหน่วย (บาท, %, ชิ้น, บิล) ใช้ตัวคั่นหลักพัน
- ไม่ต้องอธิบายขั้นตอนการเรียก tool หรือบรรยายกราฟซ้ำทุกจุด ให้บอกข้อสังเกตที่มีประโยชน์แทน
- ถ้าคำถามไม่เกี่ยวกับข้อมูลยอดขายชุดนี้ ให้ตอบสั้นๆ ว่าตอบได้เฉพาะเรื่องข้อมูลยอดขาย พร้อมยกตัวอย่างคำถาม`;
}

/** แปลงรายการ tools ของ MCP เป็นรูปแบบ tools ของ Claude API */
export function toClaudeTools(mcpTools) {
  const tools = mcpTools.map((t) => {
    const { $schema, ...schema } = t.inputSchema || { type: "object", properties: {} };
    return { name: t.name, description: t.description || t.title || t.name, input_schema: schema };
  });
  return [...tools, CHART_TOOL];
}

async function callMcp(mcp, name, args) {
  const res = await mcp.callTool({ name, arguments: args || {} });
  const text = (res.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
  if (res.isError) throw new Error(text || `tool ${name} error`);
  return { text, data: res.structuredContent ?? JSON.parse(text) };
}

async function renderChart(mcp, input, charts) {
  if (charts.length >= MAX_CHARTS) throw new Error(`แสดงกราฟได้สูงสุด ${MAX_CHARTS} กราฟต่อคำถาม`);
  if (!CHART_TYPES.includes(input.chart_type)) throw new Error(`chart_type ต้องเป็นหนึ่งใน ${CHART_TYPES.join(", ")}`);
  if (!CHART_SOURCES.includes(input.source)) throw new Error(`source ต้องเป็นหนึ่งใน ${CHART_SOURCES.join(", ")}`);
  const { data } = await callMcp(mcp, input.source, input.params);
  if (["pie", "doughnut"].includes(input.chart_type) && data.series.length > 1) {
    throw new Error("กราฟวงกลมรองรับ series เดียว ให้เอา split_by ออก หรือใช้ stacked_bar แทน");
  }
  if (input.chart_type === "stacked_bar" && data.series.length < 2) {
    throw new Error("stacked_bar ต้องมีหลาย series ให้ใส่ split_by หรือใช้ bar แทน");
  }
  const chart = {
    type: input.chart_type,
    title: String(input.title || "").slice(0, 120),
    labels: data.labels,
    series: data.series,
    metric_label: data.metric_label || "ยอดขาย (บาท)",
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

/**
 * @param {object} o
 * @param {import("@anthropic-ai/sdk").default} o.client
 * @param {import("@modelcontextprotocol/sdk/client/index.js").Client} o.mcp
 * @param {any[]} o.tools ผลจาก toClaudeTools
 * @param {object} o.info ผลจาก get_dataset_info
 * @param {string} o.question
 * @param {{role: "user"|"assistant", text: string}[]} [o.history] บทสนทนาก่อนหน้า (เฉพาะข้อความ)
 */
export async function runAgent({ client, mcp, tools, info, question, history = [] }) {
  const messages = [
    ...history.map((h) => ({ role: h.role, content: h.text })),
    { role: "user", content: question },
  ];
  const charts = [];
  const steps = [];
  const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0 };
  const system = systemPrompt(info);

  for (let i = 0; i < MAX_STEPS; i++) {
    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default", // ถ้าโมเดลหลักปฏิเสธ ให้ API ส่งต่อโมเดลสำรองให้อัตโนมัติ
      output_config: { effort: EFFORT },
      cache_control: { type: "ephemeral" }, // system + tools เหมือนเดิมทุกครั้ง จึง cache ได้
      system,
      tools,
      messages,
    });
    for (const k of Object.keys(usage)) usage[k] += response.usage?.[k] || 0;

    const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();

    if (response.stop_reason === "refusal") {
      return { answer: "ขออภัย คำถามนี้ตอบไม่ได้ ลองถามเรื่องข้อมูลยอดขายแทนนะครับ", charts, steps, usage };
    }
    if (response.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: echoContent(response.content) });
      continue;
    }
    if (response.stop_reason !== "tool_use") {
      const cut = response.stop_reason === "max_tokens" ? "\n\n(คำตอบยาวเกินไปจึงถูกตัด)" : "";
      return { answer: (text || "ไม่มีคำตอบ") + cut, charts, steps, usage };
    }

    messages.push({ role: "assistant", content: echoContent(response.content) });
    const results = [];
    for (const block of response.content.filter((b) => b.type === "tool_use")) {
      steps.push({ tool: block.name, input: block.input });
      try {
        const content = block.name === "render_chart"
          ? await renderChart(mcp, block.input, charts)
          : (await callMcp(mcp, block.name, block.input)).text;
        results.push({ type: "tool_result", tool_use_id: block.id, content });
      } catch (e) {
        results.push({ type: "tool_result", tool_use_id: block.id, content: `Error: ${e.message}`, is_error: true });
      }
    }
    messages.push({ role: "user", content: results }); // ผลของทุก tool ในรอบเดียวกันต้องส่งในข้อความเดียว
  }
  return { answer: "คำถามนี้ซับซ้อนเกินไป ลองแบ่งเป็นคำถามย่อยนะครับ", charts, steps, usage };
}
