// Truck Loader (โหมด AI): โค้ชให้คำใบ้ ระบบในเบราว์เซอร์วิเคราะห์สภาพรถและคำนวณท่าที่วางได้มาแล้ว
// AI แค่เรียบเรียงคำใบ้และเลือกหนึ่งท่าจากรายการ (structured outputs) ไม่ได้คิดตำแหน่งเอง ไม่ได้วางกล่องให้
import { MODEL, createMessage } from "./agent.js";
import { UserFacingError } from "./invoice.js";
import { HINT_SCHEMA, HINT_SYSTEM, checkHintPayload, hintPrompt, normalizeHint } from "../../../public/projects/truck-loader/lib/ai-hint.js";

export const parseTruckHintPayload = (body) => checkHintPayload(body);

export async function aiTruckHint({ client, snapshot, question, model = MODEL }) {
  const response = await createMessage(client, model, {
    max_tokens: 1500, system: HINT_SYSTEM,
    output_config: { effort: "low", format: { type: "json_schema", schema: HINT_SCHEMA } },
    messages: [{ role: "user", content: hintPrompt({ snapshot, question }) }],
  });
  if (response.stop_reason === "refusal") throw new UserFacingError("AI ไม่ตอบเรื่องนี้ ใช้คำใบ้แบบออฟไลน์ไปก่อน");
  if (response.stop_reason === "max_tokens") throw new UserFacingError("คำตอบยาวเกินไป ลองใหม่อีกครั้ง", 502);
  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  let raw;
  try { raw = JSON.parse(text); } catch { throw new UserFacingError("AI ตอบกลับในรูปแบบที่อ่านไม่ได้ ลองใหม่อีกครั้ง", 502); }
  return { ...normalizeHint(raw, snapshot), model: response.model || model, usage: response.usage };
}
