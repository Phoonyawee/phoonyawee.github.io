// AI Delivery Route Planner (โหมด AI): แปลคำสั่งภาษาไทยของผู้จัดรถเป็นคำสั่งที่มีโครงสร้าง และอ่านออเดอร์จากแชทลูกค้า
// ทั้งสองงานใช้ structured outputs แล้วทำความสะอาดอีกชั้น AI ไม่ได้แก้ข้อมูลหรือคำนวณเส้นทางเอง
// หน้าเว็บนำคำสั่งไปลองกับสำเนาข้อมูล จัดเส้นทางใหม่ด้วยตัวจัดเส้นทางของระบบ แสดงผลต่าง แล้วผู้ใช้กดยืนยัน
import { MODEL, createMessage } from "./agent.js";
import { UserFacingError } from "./invoice.js";
import {
  COMMAND_SCHEMA, COMMAND_SYSTEM, CHAT_SCHEMA, CHAT_SYSTEM,
  checkCommandPayload, checkChatPayload, commandPrompt, chatPrompt, normalizeCommand, normalizeChat,
} from "../../../public/projects/route-planner/lib/ai-prompts.js";

export const parseRouteCommandPayload = (body) => checkCommandPayload(body);
export const parseRouteChatPayload = (body) => checkChatPayload(body);

function readJson(response) {
  if (response.stop_reason === "refusal") throw new UserFacingError("AI ไม่ตอบเรื่องนี้ ใช้ผลจากระบบออฟไลน์ไปก่อน");
  if (response.stop_reason === "max_tokens") throw new UserFacingError("ข้อความยาวเกินกว่าที่โหมดสาธิตรับได้");
  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  try { return JSON.parse(text); } catch { throw new UserFacingError("AI ตอบกลับในรูปแบบที่อ่านไม่ได้ ลองใหม่อีกครั้ง", 502); }
}
const json = (schema) => ({ effort: "low", format: { type: "json_schema", schema } });

/** ข้อความ -> คำสั่ง (รายการออเดอร์/รถส่งไปเป็นข้อมูลอ้างอิง ไม่มีเบอร์โทร ผู้ติดต่อ ที่อยู่) */
export async function aiRouteCommand({ client, text, context, model = MODEL }) {
  const response = await createMessage(client, model, {
    max_tokens: 2000, system: COMMAND_SYSTEM, output_config: json(COMMAND_SCHEMA),
    messages: [{ role: "user", content: commandPrompt({ text, context }) }],
  });
  const command = normalizeCommand(readJson(response), context);
  return { command, model: response.model || model, usage: response.usage };
}

/** ข้อความแชท (ปิดเบอร์โทร/อีเมลแล้ว) -> ร่างออเดอร์ */
export async function aiRouteChat({ client, text, customers, model = MODEL }) {
  const response = await createMessage(client, model, {
    max_tokens: 4000, system: CHAT_SYSTEM, output_config: json(CHAT_SCHEMA),
    messages: [{ role: "user", content: chatPrompt({ text, customers }) }],
  });
  const chat = normalizeChat(readJson(response), customers);
  return { chat, model: response.model || model, usage: response.usage };
}
