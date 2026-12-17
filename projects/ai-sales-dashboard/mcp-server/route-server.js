// MCP Server ของ AI Delivery Route Planner: tools สำหรับถามเรื่องแผนส่งของวันนี้ ต้นทุน ระยะทาง น้ำหนักบรรทุก และจุดที่มีปัญหา
// ข้อมูลมาจากเบราว์เซอร์ทีละคำถาม (snapshot ที่หน้าเว็บคำนวณแล้ว) backend สร้าง server นี้ในหน่วยความจำ ตอบเสร็จแล้วทิ้ง ไม่เก็บลงที่ไหน
// สรุปตัวเลขด้วย insights.js ไฟล์เดียวกับหน้าเว็บ ตัวเลขที่ AI ตอบจึงตรงกับหน้ารายงานเสมอ
// snapshot ไม่มีเบอร์โทร ผู้ติดต่อ ที่อยู่ พิกัด และชื่อคนขับ (ถ้าส่งมาก็ถูกทิ้งตอนตรวจข้อมูล)
// รันเดี่ยวด้วยข้อมูลตัวอย่างได้ (stdio): claude mcp add route -- node projects/ai-sales-dashboard/mcp-server/route-server.js
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  sanitizeSnapshot, overview, vehicleRows, orderRow, orderDetail, findOrders, problems, chartData,
  CHART_SOURCES, FIT_NAMES, WINDOW_NAMES,
} from "../../../public/projects/route-planner/lib/insights.js";

export { sanitizeSnapshot };

const reply = (data) => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });
const fail = (e) => ({ content: [{ type: "text", text: `Error: ${e.message}` }], isError: true });
const tool = (fn) => async (args) => { try { return reply(fn(args)); } catch (e) { return fail(e); } };
const enumOf = (obj) => z.enum(Object.keys(obj));

/**
 * สร้าง MCP server สำหรับ snapshot หนึ่งชุด
 * @param {object} s ผ่าน sanitizeSnapshot แล้ว
 */
export function createRouteServer(s) {
  const server = new McpServer({ name: "route-mcp-server", version: "1.0.0" });
  const noPlan = () => { if (!s.planned) throw new Error("ยังไม่ได้จัดเส้นทาง ให้ผู้ใช้กด \"จัดเส้นทางใหม่\" ก่อน"); };

  server.registerTool(
    "get_overview",
    {
      title: "Delivery plan overview",
      description:
        "ภาพรวมแผนส่งของวันนี้: จำนวนออเดอร์และน้ำหนัก รถที่ใช้/ปิด/แจ้งเสีย ระยะทางรวม ต้นทุนรวม (แยกค่าน้ำมัน+สึกหรอ กับค่าแรง) " +
        "% บรรทุก % ถึงตรงช่วงที่ลูกค้าสะดวก จำนวนจุดสาย/ส่งไม่สำเร็จ/ยังไม่ได้ลงรถ และผลประหยัดเทียบกับจัดตามลำดับออเดอร์ " +
        "sim_time = เวลาจำลองระหว่างวัน (null = ยังไม่เริ่มวัน) needs_reoptimize = ข้อมูลเปลี่ยนหลังจัดเส้นทาง ควรเรียกก่อนเป็นอย่างแรกเกือบทุกคำถาม",
      inputSchema: {},
    },
    tool(() => ({ ...overview(s), assumptions: "ระยะทางประมาณจากระยะเส้นตรงคูณค่าเผื่อถนน ไม่ใช่เส้นทางถนนหรือสภาพจราจรจริง ต้นทุน = กม. x ค่าน้ำมัน+สึกหรอ + ชั่วโมงทำงาน x ค่าแรง" }))
  );

  server.registerTool(
    "list_vehicles",
    {
      title: "Vehicles summary",
      description: "สรุปรายคัน: ประเภท สถานะ จำนวนจุด ระยะทาง น้ำหนักบรรทุกเทียบความจุ เวลาออก/กลับคลัง เกินเวลาเลิกงาน จุดสาย ส่งไม่สำเร็จ เวลารอร้าน ต้นทุนแยกส่วน และบาทต่อจุด",
      inputSchema: {},
    },
    tool(() => ({ vehicles: vehicleRows(s) }))
  );

  server.registerTool(
    "list_orders",
    {
      title: "List orders",
      description:
        "รายการออเดอร์ตามเงื่อนไข เรียงตามรถและลำดับที่ไป แต่ละรายการมีร้าน ย่าน น้ำหนัก ช่วงรับของ รถ ลำดับ เวลาถึงประมาณ และสถานะ " +
        "(สูงสุด 40 รายการ count = จำนวนทั้งหมดที่ตรงเงื่อนไข)",
      inputSchema: {
        status: z.enum(["problem", ...Object.keys(FIT_NAMES)]).optional().describe("problem=สาย/ส่งไม่สำเร็จ/ยังไม่ได้ลงรถ, ontime=ตรงเวลา, early=ถึงก่อนต้องรอ, late=สาย, failed=ส่งไม่สำเร็จ, unassigned=ยังไม่ได้ลงรถ, cancelled=ยกเลิก"),
        vehicle: z.string().max(10).optional().describe("รหัสรถ V1-V4 หรือชื่อ เช่น รถ 2"),
        district: z.string().max(30).optional().describe("ชื่อย่าน เช่น บางนา"),
        window: enumOf(WINDOW_NAMES).optional().describe("early=ก่อนร้านเปิด, morning=ช่วงเช้า, afternoon=ช่วงบ่าย, allday=ทั้งวัน, custom=กำหนดเอง"),
        text: z.string().max(60).optional().describe("คำในชื่อร้าน ย่าน หรือสินค้า"),
      },
    },
    tool((args) => {
      noPlan();
      const rows = findOrders(s, args).map((o) => orderRow(s, o));
      return { count: rows.length, orders: rows.slice(0, 40) };
    })
  );

  server.registerTool(
    "get_order",
    {
      title: "Order detail",
      description: "รายละเอียดออเดอร์เดียว: สินค้า น้ำหนัก ช่วงรับของ รถ ลำดับ เวลาถึง (และเวลาตามแผนเดิมถ้าเปลี่ยน) สถานะ เหตุผลที่ยังไม่ได้ลงรถ",
      inputSchema: { id: z.string().max(20).describe("เลขที่ออเดอร์ เช่น SO-0012") },
    },
    tool(({ id }) => {
      const m = /SO[\s-]?(\d{1,4})/i.exec(String(id));
      const key = m ? `SO-${m[1].padStart(4, "0")}` : String(id).trim().toUpperCase();
      const d = orderDetail(s, key);
      if (!d) throw new Error(`ไม่พบ ${key}`);
      return d;
    })
  );

  server.registerTool(
    "list_problems",
    {
      title: "Problem stops",
      description: "จุดที่ต้องดูแล: late = คาดว่าจะสาย (เรียงจากสายมากสุด), failed = ส่งไม่สำเร็จ, unassigned = ยังไม่ได้ลงรถพร้อมเหตุผล, long_wait = รถถึงก่อนร้านเปิดรับและต้องรอตั้งแต่ 30 นาที",
      inputSchema: {},
    },
    tool(() => { noPlan(); return problems(s); })
  );

  server.registerTool(
    "chart_data",
    {
      title: "Chart data",
      description: `ข้อมูลกราฟ คืน labels/series/metric_label ใช้เป็น source ของ render_chart ได้\n${Object.entries(CHART_SOURCES).map(([k, v]) => `${k}: ${v}`).join("\n")}`,
      inputSchema: { source: enumOf(CHART_SOURCES) },
    },
    tool(({ source }) => { noPlan(); return chartData(s, source); })
  );

  return server;
}

// รันเป็น process เดี่ยว (stdio) ด้วยข้อมูลตัวอย่าง
if (import.meta.url === `file://${process.argv[1]}`) {
  const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js");
  const W = await import("../../../public/projects/route-planner/lib/workflow.js");
  const { routeSnapshot } = await import("../../../public/projects/route-planner/lib/insights.js");
  const state = W.sampleState();
  W.optimize(state, "2026-12-17T00:00:00.000Z");
  const server = createRouteServer(sanitizeSnapshot(JSON.parse(JSON.stringify(routeSnapshot(state)))));
  await server.connect(new StdioServerTransport());
}
