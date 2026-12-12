// โปรเจกต์ AI Sales Dashboard: MCP server (stdio) + system prompt + กราฟ
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { toClaudeTools, chartTool, renderChart, callMcp, runAgent } from "./agent.js";

const here = path.dirname(fileURLToPath(import.meta.url));
export const SALES_CHART_TYPES = ["bar", "horizontal_bar", "stacked_bar", "line", "pie", "doughnut"];
const SOURCES = ["query_sales", "compare_to_target"];
const CHART = chartTool({
  types: SALES_CHART_TYPES,
  sources: SOURCES,
  guide:
    "เลือกชนิดกราฟ: line=แนวโน้มตามเวลา (group_by month/quarter), bar=เปรียบเทียบกลุ่ม, " +
    "horizontal_bar=จัดอันดับหรือชื่อยาว (sort desc), stacked_bar=ส่วนประกอบในแต่ละกลุ่ม (ต้องมี split_by), " +
    "pie/doughnut=สัดส่วนของทั้งหมด ใช้เมื่อมีไม่เกิน 6 ชิ้นและ series เดียว",
});

export function salesSystemPrompt(info) {
  return `คุณคือผู้ช่วยวิเคราะห์ยอดขายใน AI Sales Dashboard ตอบเป็นภาษาไทย

ข้อมูล: ${info.title} (${info.note}) ช่วง ${info.date_range.from} ถึง ${info.date_range.to}
สาขา: ${info.branches.join(", ")}
หมวดสินค้า: ${info.categories.join(", ")}
คำว่า "ปีนี้" หมายถึงปี 2026 ซึ่งเป็นปีเดียวที่มีข้อมูล

วิธีทำงาน:
- ตัวเลขทุกตัวในคำตอบต้องมาจากผลของ tool ห้ามเดาหรือคำนวณจากความจำ
- คำถามที่มีหลายส่วน เช่น "สินค้าไหนขายดี และใครขายสินค้านั้นได้มากสุด" ให้หาคำตอบส่วนแรกก่อน แล้วใช้ผลนั้นเป็นตัวกรองของส่วนถัดไป
- เวลาสรุปแนวโน้มตามเวลา ให้ไล่ดูค่าทีละช่วงก่อนเลือกคำ: ใช้ "เพิ่มขึ้นต่อเนื่อง" หรือ "ลดลงต่อเนื่อง" เฉพาะเมื่อทุกช่วงเปลี่ยนไปทางเดียวกันจริง
  ถ้ามีขึ้นมีลงสลับกัน ให้ใช้ "แนวโน้มโดยรวมเพิ่มขึ้น/ลดลง" แล้วบอกช่วงที่สวนทางที่เห็นชัด
- ถ้าคำถามเหมาะกับภาพ (แนวโน้ม เปรียบเทียบ สัดส่วน อันดับ) ให้เรียก render_chart ด้วย params เดียวกับที่ใช้ query
- ใช้ชื่อสาขา พนักงาน หมวด และสินค้าให้ตรงกับในข้อมูลทุกตัวอักษร ถ้าไม่แน่ใจให้เรียก get_dataset_info
- คำตอบสั้นและได้ใจความ 2-5 ประโยค ระบุตัวเลขสำคัญพร้อมหน่วย (บาท, %, ชิ้น, บิล) ใช้ตัวคั่นหลักพัน
- ไม่ต้องอธิบายขั้นตอนการเรียก tool หรือบรรยายกราฟซ้ำทุกจุด ให้บอกข้อสังเกตที่มีประโยชน์แทน
- ถ้าคำถามไม่เกี่ยวกับข้อมูลยอดขายชุดนี้ ให้ตอบสั้นๆ ว่าตอบได้เฉพาะเรื่องข้อมูลยอดขาย พร้อมยกตัวอย่างคำถาม`;
}

/** เปิด MCP server ของยอดขาย (process แยก ผ่าน stdio) แล้วคืนฟังก์ชันถาม */
export async function createSalesProject({ stderr } = {}) {
  const mcp = new Client({ name: "ai-sales-dashboard", version: "1.0.0" });
  await mcp.connect(new StdioClientTransport({
    command: process.execPath,
    args: [path.resolve(here, "../mcp-server/server.js")],
    ...(stderr ? { stderr } : {}),
  }));
  const tools = toClaudeTools((await mcp.listTools()).tools, [CHART]);
  const info = (await callMcp(mcp, "get_dataset_info", {})).data;
  const system = salesSystemPrompt(info);

  const runTool = async (name, input, charts) => name === "render_chart"
    ? renderChart({ mcp, input, charts, types: SALES_CHART_TYPES, sources: SOURCES, defaultLabel: "ยอดขาย (บาท)" })
    : (await callMcp(mcp, name, input)).text;

  return {
    mcp, tools, info, system,
    ask: ({ client, question, history, model }) => runAgent({
      client, system, tools, runTool, question, history, model,
      offTopic: "ขออภัย คำถามนี้ตอบไม่ได้ ลองถามเรื่องข้อมูลยอดขายแทนนะครับ",
    }),
    close: () => mcp.close(),
  };
}
