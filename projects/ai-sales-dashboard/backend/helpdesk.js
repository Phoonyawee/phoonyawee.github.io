// AI ERP Helpdesk (โหมด AI): คัดแยกเรื่อง (อ่านภาพหน้าจอด้วย), ร่างคำตอบ, ร่างบทความคลังความรู้
// ทุกงานใช้ structured outputs ได้ JSON ตาม schema แล้วทำความสะอาดอีกชั้น ผลทั้งหมดเป็น "ข้อเสนอ" คนในทีมยืนยันบนหน้าเว็บ
import { MODEL, createMessage } from "./agent.js";
import { UserFacingError, checkFilePayload } from "./invoice.js";
import {
  MAX_IMAGES, MAX_IMAGE_BYTES, IMAGE_TYPES, TRIAGE_SCHEMA, TRIAGE_SYSTEM, REPLY_SCHEMA, REPLY_SYSTEM, KB_SCHEMA, KB_SYSTEM,
  checkTicket, checkReplyPayload, checkKbPayload, triagePrompt, replyPrompt, kbPrompt, normalizeTriage, normalizeReply, normalizeKbDraft,
} from "../../../public/projects/erp-helpdesk/lib/ai-prompts.js";

export function parseTriagePayload(body) {
  const ticket = checkTicket(body?.ticket);
  const list = Array.isArray(body?.images) ? body.images : [];
  if (list.length > MAX_IMAGES) throw new Error(`แนบรูปได้ไม่เกิน ${MAX_IMAGES} รูป`);
  const images = list.map((f) => {
    if (!IMAGE_TYPES.includes(f?.mediaType)) throw new Error("ส่งให้ AI ได้เฉพาะรูป PNG, JPG, WEBP");
    return checkFilePayload(f);
  });
  if (images.reduce((a, f) => a + f.bytes, 0) > MAX_IMAGE_BYTES) throw new Error("รูปรวมกันใหญ่เกิน 5 MB");
  return { ticket, images };
}
export const parseReplyPayload = (body) => checkReplyPayload(body);
export const parseKbPayload = (body) => checkKbPayload(body);

function readJson(response) {
  if (response.stop_reason === "refusal") throw new UserFacingError("AI ไม่ตอบเรื่องนี้ ใช้ผลจากระบบออฟไลน์ไปก่อน");
  if (response.stop_reason === "max_tokens") throw new UserFacingError("ข้อความยาวเกินกว่าที่โหมดสาธิตรับได้");
  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  try { return JSON.parse(text); } catch { throw new UserFacingError("AI ตอบกลับในรูปแบบที่อ่านไม่ได้ ลองใหม่อีกครั้ง", 502); }
}
const json = (schema) => ({ effort: "low", format: { type: "json_schema", schema } });

/** คัดแยก 1 เรื่อง: ส่งรูปก่อนข้อความ (Claude อ่านภาพได้ดีกว่าเมื่อภาพมาก่อน) */
export async function aiTriage({ client, ticket, images = [], model = MODEL }) {
  const content = [
    ...images.map((f) => ({ type: "image", source: { type: "base64", media_type: f.mediaType, data: f.data } })),
    { type: "text", text: triagePrompt(ticket, images.length) },
  ];
  const response = await createMessage(client, model, {
    max_tokens: 1500, system: TRIAGE_SYSTEM, output_config: json(TRIAGE_SCHEMA), messages: [{ role: "user", content }],
  });
  const triage = normalizeTriage(readJson(response));
  if (!triage.reasons.length) throw new UserFacingError("AI คัดแยกไม่สำเร็จ ลองใหม่อีกครั้ง", 502);
  return { triage, model: response.model || model, usage: response.usage };
}

export async function aiReply({ client, ticket, conversation, kb, model = MODEL }) {
  const response = await createMessage(client, model, {
    max_tokens: 1500, system: REPLY_SYSTEM, output_config: json(REPLY_SCHEMA),
    messages: [{ role: "user", content: replyPrompt({ ticket, conversation, kb }) }],
  });
  const out = normalizeReply(readJson(response), kb);
  if (!out.reply) throw new UserFacingError("AI ร่างคำตอบไม่สำเร็จ ลองใหม่อีกครั้ง", 502);
  return { ...out, model: response.model || model, usage: response.usage };
}

export async function aiKbDraft({ client, ticket, conversation, model = MODEL }) {
  const response = await createMessage(client, model, {
    max_tokens: 2000, system: KB_SYSTEM, output_config: json(KB_SCHEMA),
    messages: [{ role: "user", content: kbPrompt({ ticket, conversation }) }],
  });
  const draft = normalizeKbDraft(readJson(response), ticket.module || "sy");
  if (!draft.title || !draft.steps.length) throw new UserFacingError("AI ร่างบทความไม่สำเร็จ ลองใหม่อีกครั้ง", 502);
  return { draft, model: response.model || model, usage: response.usage };
}
