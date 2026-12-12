// โปรเจกต์ OPD Flow Dashboard: ทุกคำถามสร้าง MCP server ใหม่จากข้อมูลที่เบราว์เซอร์ส่งมา (เชื่อมกันในหน่วยความจำ)
// ตอบเสร็จแล้วปิดทิ้ง ไม่เก็บข้อมูลคนไข้ไว้ที่ backend และ Claude เห็นแค่ผลที่ tool คืนมา ไม่เห็นตารางทั้งก้อน
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createOpdServer, sanitizeVisits, sanitizeSettings } from "../mcp-server/opd-server.js";
import { toClaudeTools, chartTool, renderChart, callMcp, runAgent } from "./agent.js";

export const OPD_CHART_TYPES = ["bar", "horizontal_bar", "stacked_bar", "stacked_hbar", "line", "doughnut"];
const SOURCES = ["compare_groups", "doctor_capacity", "appointments"];
const CHART = chartTool({
  types: OPD_CHART_TYPES,
  sources: SOURCES,
  guide:
    "เลือกชนิดกราฟ: bar=เปรียบเทียบกลุ่ม, horizontal_bar=เรียงคลินิกจากมากไปน้อย, line=ตามชั่วโมงที่มาถึง (group_by arrival_hour), " +
    "stacked_hbar=เวลาแต่ละขั้นตอนแยกตามคลินิก (หลาย metric ใช้ stat mean), stacked_bar=จำนวนคนแยกตามมิติที่สอง (split_by), " +
    "doughnut=สัดส่วนจำนวนคน series เดียว, " +
    "doctor_capacity (ใส่ clinic และค่าที่ลองปรับ) ใช้ bar เท่านั้น: แท่ง = คนไข้พร้อมพบแพทย์ เส้น = ที่แพทย์รับได้, " +
    "appointments ใช้ stacked_bar: มา/ไม่มาตามนัด ตามชั่วโมงนัด",
});

const SYSTEM = `คุณคือผู้ช่วยวิเคราะห์คิวผู้ป่วยนอก (OPD) ใน OPD Flow Dashboard ตอบเป็นภาษาไทย ผู้ใช้คือหัวหน้าพยาบาลหรือผู้บริหาร OPD

ข้อมูลคือคนไข้หนึ่งวันที่ผู้ใช้ใส่ไว้บนหน้า dashboard (ระบุด้วยเลขคิว ไม่มีชื่อ) เวลาเป็นนาที
ขั้นตอน: รอคัดกรอง → รอพบแพทย์ → พบแพทย์ → Lab/X-ray (บางคน) → รอชำระเงิน → รอรับยา
"ตอนนี้" หมายถึงเวลาที่ผู้ใช้เลือกดูข้อมูล (as_of ใน get_overview)

วิธีทำงาน:
- ตัวเลขทุกตัวในคำตอบต้องมาจากผลของ tool ห้ามเดา เริ่มจาก get_overview แล้วค่อยเจาะด้วย compare_groups, list_patients, doctor_capacity หรือ appointments
- เวลาอธิบายสาเหตุ ให้ชี้หลักฐานจากข้อมูล เช่น แพทย์เริ่มตรวจช้า คนมากระจุกช่วงไหน walk-in รอนานกว่านัด ขั้นไหนรวมเวลารอมากสุด
  ถ้าข้อมูลบอกได้แค่ว่าเกิดอะไร แต่ไม่บอกว่าเพราะอะไร ให้พูดตรงๆ ว่าข้อมูลนี้บอกสาเหตุไม่ได้
- ถ้าผู้ใช้ขอคำแนะนำ ให้เสนอสิ่งที่ทำได้จริงในงาน OPD 1-3 ข้อ ผูกกับตัวเลขที่เจอ
- คำถามเรื่องแพทย์พอไหม ควรเพิ่มแพทย์ไหม ถ้าเริ่มตรวจตรงเวลา/เพิ่มแพทย์/ตรวจเร็วขึ้นจะเป็นอย่างไร ให้ใช้ doctor_capacity
  (ไม่ใส่ clinic เพื่อดูทุกคลินิก แล้วใส่ clinic พร้อมค่าที่อยากลอง) บอกผลก่อน → หลัง และบอกว่าเป็นค่าประมาณจากแบบจำลอง
- คำถามเรื่องคนไข้นัด ไม่มาตามนัด มาก่อน/สายกว่าเวลานัด หรือได้พบแพทย์ตรงนัดไหม ให้ใช้ appointments
- ถ้าคำถามเหมาะกับภาพ ให้เรียก render_chart ด้วย source และ params เดียวกับที่ใช้ (compare_groups, doctor_capacity หรือ appointments) ไม่เกิน 2 กราฟ
- คำตอบสั้น 2-5 ประโยค ใช้ศัพท์ที่คนทำงาน OPD ใช้ ไม่ต้องอธิบายสิ่งที่เห็นได้จากการ์ดบนหน้าจออยู่แล้ว ไม่ต้องเล่าว่าเรียก tool อะไร
- ใช้ "ค่ากลาง" แทน median และบอกหน่วย (นาที, คน, %) เสมอ
- ห้ามให้คำแนะนำทางการแพทย์รายบุคคล ถ้าคำถามไม่เกี่ยวกับข้อมูลคิว OPD ชุดนี้ ให้ตอบสั้นๆ ว่าตอบได้เฉพาะเรื่องนี้ พร้อมยกตัวอย่างคำถาม`;

/** คืน error message ถ้าข้อมูลใช้ไม่ได้ */
export function parseOpdPayload(body) {
  const visits = sanitizeVisits(body?.visits);
  if (!visits.length) throw new Error("ยังไม่มีข้อมูลคนไข้ที่ใช้ได้ ใส่ข้อมูลหรือเปิดตัวอย่างก่อน");
  return { visits, settings: sanitizeSettings(body?.settings) };
}

/** เชื่อม client กับ OPD MCP server ของข้อมูลชุดนี้ */
export async function connectOpd(data) {
  const server = createOpdServer(data);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const mcp = new Client({ name: "opd-dashboard", version: "1.0.0" });
  await mcp.connect(clientSide);
  return { mcp, close: async () => { await mcp.close(); await server.close(); } };
}

export async function askOpd({ client, data, question, history, model }) {
  const { mcp, close } = await connectOpd(data);
  try {
    const tools = toClaudeTools((await mcp.listTools()).tools, [CHART]);
    const runTool = async (name, input, charts) => name === "render_chart"
      ? renderChart({ mcp, input, charts, types: OPD_CHART_TYPES, sources: SOURCES, defaultLabel: "เวลา (นาที)" })
      : (await callMcp(mcp, name, input)).text;
    return await runAgent({
      client, system: SYSTEM, tools, runTool, question, history, model,
      offTopic: "ขออภัย คำถามนี้ตอบไม่ได้ ลองถามเรื่องคิวและเวลารอใน OPD แทนนะครับ",
    });
  } finally {
    await close();
  }
}
