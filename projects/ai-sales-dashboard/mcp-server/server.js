// MCP Server: เปิด tools สำหรับถามข้อมูลยอดขาย ให้ AI (หรือ client ใดก็ได้) เรียกผ่านโปรโตคอล MCP ทาง stdio
// ใช้กับ Claude Code ได้ด้วย: claude mcp add sales -- node projects/ai-sales-dashboard/mcp-server/server.js
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSalesDB, METRICS, GROUP_BY } from "../../../public/projects/ai-sales-dashboard/lib/sales-query.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.resolve(here, "../../../public/projects/ai-sales-dashboard/data/sales.json");
const db = createSalesDB(JSON.parse(fs.readFileSync(DATA, "utf8")));
const info = db.info();

const reply = (data) => ({
  content: [{ type: "text", text: JSON.stringify(data) }],
  structuredContent: data,
});
const fail = (e) => ({ content: [{ type: "text", text: `Error: ${e.message}` }], isError: true });
const tool = (fn) => async (args) => { try { return reply(fn(args)); } catch (e) { return fail(e); } };

const month = z.string().regex(/^\d{4}-\d{2}$/);
const filters = z.object({
  branch: z.array(z.enum(info.branches)).optional().describe("สาขา"),
  salesperson: z.array(z.enum(info.salespeople)).optional().describe("พนักงานขาย"),
  category: z.array(z.enum(info.categories)).optional().describe("หมวดสินค้า"),
  product: z.array(z.enum(info.products.map((p) => p.name))).optional().describe("สินค้า"),
  month_from: month.optional().describe("เดือนเริ่มต้น YYYY-MM (รวมเดือนนี้)"),
  month_to: month.optional().describe("เดือนสุดท้าย YYYY-MM (รวมเดือนนี้)"),
}).describe("ตัวกรอง ทุกช่องไม่บังคับ ไม่ใส่ = ทั้งหมด");

const server = new McpServer({ name: "sales-mcp-server", version: "1.0.0" });

server.registerTool(
  "get_dataset_info",
  {
    title: "Dataset info",
    description: "ข้อมูลภาพรวมของชุดข้อมูลยอดขาย: ช่วงวันที่ รายชื่อสาขา พนักงาน หมวด สินค้า ตัวชี้วัด และยอดรวมทั้งปี",
    inputSchema: {},
  },
  tool(() => info)
);

server.registerTool(
  "query_sales",
  {
    title: "Query sales",
    description:
      "สรุปตัวชี้วัดยอดขายตามมิติที่เลือก คืนค่า labels และ series (ใช้ split_by เพื่อแยกเป็นหลายชุด เช่น ยอดขายรายเดือนแยกตามสาขา)",
    inputSchema: {
      metric: z.enum(Object.keys(METRICS)).default("sales").describe(Object.entries(METRICS).map(([k, v]) => `${k}=${v}`).join(", ")),
      group_by: z.enum(Object.keys(GROUP_BY)).default("none").describe("มิติหลัก (แกน X หรือชิ้นของกราฟวงกลม)"),
      split_by: z.enum(Object.keys(GROUP_BY).filter((g) => g !== "none")).optional().describe("มิติที่สอง แยกเป็นหลาย series (ไม่บังคับ)"),
      filters: filters.optional(),
      sort: z.enum(["natural", "desc", "asc"]).default("natural").describe("natural=ลำดับตามธรรมชาติ (เช่น เดือน), desc=มากไปน้อย"),
      limit: z.number().int().positive().optional().describe("เอาแค่ N กลุ่มแรก (เช่น top 5)"),
    },
  },
  tool((args) => db.query(args))
);

server.registerTool(
  "compare_to_target",
  {
    title: "Compare to target",
    description: "เทียบยอดขายจริงกับเป้ายอดขาย แยกตามเดือนหรือตามสาขา พร้อม % การทำได้ตามเป้า",
    inputSchema: {
      group_by: z.enum(["month", "branch"]).default("month"),
      branch: z.array(z.enum(info.branches)).optional().describe("กรองสาขา (ไม่ใส่ = ทุกสาขา)"),
      month_from: month.optional(),
      month_to: month.optional(),
    },
  },
  tool((args) => db.compareToTarget(args))
);

await server.connect(new StdioServerTransport());
console.error(`sales-mcp-server พร้อมทำงาน (${info.row_count.toLocaleString()} แถว)`);
