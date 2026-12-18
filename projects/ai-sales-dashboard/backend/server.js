// Backend ตัวเดียวสำหรับหกโปรเจกต์ (AI Sales Dashboard + OPD Flow Dashboard + AI Invoice Matching + AI ERP Helpdesk + AI Delivery Route Planner + Truck Loader)
// Express = MCP Client + ตัวเรียก Claude API + โควตา + เสิร์ฟหน้า dashboard ตอนรันในเครื่อง
import express from "express";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { MODEL } from "./agent.js";
import { createSalesProject } from "./sales.js";
import { parseOpdPayload, askOpd } from "./opd.js";
import { parseExtractPayload, parseEmailPayload, parseInvoiceStatePayload, extractInvoice, draftEmail, askInvoice, UserFacingError } from "./invoice.js";
import { parseTriagePayload, parseReplyPayload, parseKbPayload, parseHelpdeskStatePayload, aiTriage, aiReply, aiKbDraft, askHelpdesk } from "./helpdesk.js";
import { parseRouteCommandPayload, parseRouteChatPayload, parseRouteAskPayload, aiRouteCommand, aiRouteChat, askRoute as askRouteAi } from "./route.js";
import { parseTruckHintPayload, aiTruckHint } from "./truck.js";
import { createQuota, storeFromEnv } from "./quota.js";
import { normalizeKeyword } from "../../../public/projects/ai-sales-dashboard/lib/ai-mode.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.resolve(here, "../../../public/projects");
const PORT = Number(process.env.PORT) || 3000;
// เว็บที่อนุญาตให้เรียก API ข้ามโดเมน (หน้า GitHub Pages) คั่นด้วย ,
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || "https://phoonyawee.github.io").split(",").map((s) => s.trim());
const PROJECTS = ["sales", "opd", "invoice", "helpdesk", "route", "truck"];
const BAD_PROJECT = "project ต้องเป็น sales, opd, invoice, helpdesk, route หรือ truck";

// 1) MCP ของยอดขาย (process แยกผ่าน stdio) ส่วน OPD สร้างใหม่ทุกคำถาม
const sales = await createSalesProject();
console.log(`sales MCP: ${sales.tools.length - 1} tools + render_chart`);

// 2) Claude + คีย์เวิร์ดเปิดโหมด AI (ต้องมีทั้งสองอย่าง)
const KEYWORD = normalizeKeyword(process.env.DEMO_KEYWORD || "");
const aiEnabled = Boolean(process.env.ANTHROPIC_API_KEY && KEYWORD);
const client = aiEnabled ? new Anthropic() : null;
if (!process.env.ANTHROPIC_API_KEY) console.warn("ไม่พบ ANTHROPIC_API_KEY: ปิดโหมด AI (หน้าเว็บใช้โหมดออฟไลน์)");
else if (!KEYWORD) console.warn("ไม่พบ DEMO_KEYWORD: ปิดโหมด AI");

const digest = (s) => crypto.createHash("sha256").update(s).digest();
const keywordOk = (text) => KEYWORD && crypto.timingSafeEqual(digest(normalizeKeyword(text)), digest(KEYWORD));

// 3) โควตาแยกโปรเจกต์: วันละ 10 เดือนละ 50 คำถาม (เวลาไทย)
const store = storeFromEnv();
const quota = createQuota({
  store,
  dayLimit: Number(process.env.DAY_LIMIT) || 10,
  monthLimit: Number(process.env.MONTH_LIMIT) || 50,
});
console.log(`quota: ${store.persistent ? "Upstash Redis" : "หน่วยความจำ (เริ่มนับใหม่เมื่อ server restart)"}`);

const FULL_TEXT = {
  day: "วันนี้ใช้ AI จริงครบโควตาแล้ว สลับกลับเป็นโหมดออฟไลน์ ใช้ได้อีกพรุ่งนี้",
  month: "เดือนนี้ใช้ AI จริงครบโควตาแล้ว สลับกลับเป็นโหมดออฟไลน์ ใช้ได้อีกเดือนหน้า",
};

const app = express();
app.set("trust proxy", 1); // อยู่หลัง proxy ของ Render
app.use("/api", (req, res, next) => {
  const origin = req.headers.origin;
  if (origin && (ALLOWED_ORIGINS.includes(origin) || /^http:\/\/localhost(:\d+)?$/.test(origin))) {
    res.set({ "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "Content-Type, X-Demo-Key", Vary: "Origin" });
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});
const small = express.json({ limit: "32kb" });
const large = express.json({ limit: "600kb" }); // OPD ส่งตารางคนไข้มาด้วย, invoice ส่งคิวใบแจ้งหนี้
const upload = express.json({ limit: "7mb" }); // ไฟล์ใบแจ้งหนี้ (base64) ไม่เกิน 5 MB
const queue = express.json({ limit: "2mb" }); // helpdesk ส่งคิวงานทั้งหมด (ไม่เกิน 300 เรื่อง) มาพร้อมคำถาม

const projectOf = (req) => (PROJECTS.includes(req.query.project || req.body?.project) ? req.query.project || req.body.project : null);

app.get("/api/health", (req, res) => res.json({ ok: true, ai: aiEnabled, model: aiEnabled ? MODEL : null }));

app.get("/api/status", async (req, res) => {
  const project = projectOf(req);
  if (!project) return res.status(400).json({ error: BAD_PROJECT });
  try {
    res.json({ ai: aiEnabled, model: aiEnabled ? MODEL : null, quota: aiEnabled ? await quota.status(project) : null });
  } catch (e) {
    console.error("quota status:", e.message);
    res.json({ ai: aiEnabled, model: aiEnabled ? MODEL : null, quota: null });
  }
});

app.post("/api/unlock", small, async (req, res) => {
  const project = projectOf(req);
  if (!project) return res.status(400).json({ error: BAD_PROJECT });
  if (!aiEnabled) return res.status(503).json({ error: "backend นี้ยังไม่ได้เปิดโหมด AI", code: "ai_off" });
  if (!keywordOk(String(req.body?.keyword || ""))) return res.status(401).json({ error: "คีย์เวิร์ดไม่ถูกต้อง", code: "bad_key" });
  const status = await quota.status(project);
  if (status.full) return res.status(429).json({ error: FULL_TEXT[status.full], code: "quota_full", quota: status });
  res.json({ ok: true, model: MODEL, quota: status });
});

function readQuestion(req) {
  const question = typeof req.body?.question === "string" ? req.body.question.trim() : "";
  if (!question || question.length > 500) throw new Error("คำถามต้องยาว 1-500 ตัวอักษร");
  const history = (Array.isArray(req.body.history) ? req.body.history : [])
    .filter((h) => ["user", "assistant"].includes(h?.role) && typeof h.text === "string" && h.text.trim())
    .slice(-6)
    .map((h) => ({ role: h.role, text: h.text.slice(0, 4000) }));
  if (history.length && history[0].role !== "user") history.shift(); // ข้อความแรกต้องเป็นของผู้ใช้
  return { question, history };
}

/** ขั้นตอนร่วมของทุกโปรเจกต์: ตรวจคีย์เวิร์ด -> ตรวจข้อมูล -> จองโควตา -> เรียก AI (error = คืนโควตา) */
function aiRoute(project, prepare, run, summary = () => "") {
  return async (req, res) => {
    if (!aiEnabled) return res.status(503).json({ error: "backend นี้ยังไม่ได้เปิดโหมด AI", code: "ai_off" });
    let key = "";
    try { key = decodeURIComponent(req.get("X-Demo-Key") || ""); } catch { /* header เสีย */ }
    if (!keywordOk(key)) return res.status(401).json({ error: "ต้องเปิดโหมด AI ด้วยคีย์เวิร์ดก่อน", code: "bad_key" });

    let input;
    try { input = prepare(req); } catch (e) { return res.status(400).json({ error: e.message }); }

    let reserved;
    try { reserved = await quota.reserve(project); } catch (e) {
      console.error("quota:", e.message);
      return res.status(503).json({ error: "ระบบนับโควตาใช้ไม่ได้ชั่วคราว ลองใหม่ภายหลัง" });
    }
    if (!reserved.ok) return res.status(429).json({ error: FULL_TEXT[reserved.full], code: "quota_full", quota: reserved.status });

    try {
      const started = Date.now();
      const out = await run({ client, ...input });
      console.log(`${project} ok ${Date.now() - started}ms ${summary(out)}`, out.usage);
      res.json({ ...out, quota: reserved.status });
    } catch (e) {
      await quota.refund(project).catch(() => {});
      const status = await quota.status(project).catch(() => null);
      if (e instanceof UserFacingError) return res.status(e.status).json({ error: e.message, quota: status });
      if (e instanceof Anthropic.RateLimitError) return res.status(429).json({ error: "AI ไม่ว่างชั่วคราว ลองใหม่อีกครั้ง", quota: status });
      if (e instanceof Anthropic.AuthenticationError) {
        console.error("API key ไม่ถูกต้อง");
        return res.status(500).json({ error: "การตั้งค่า AI ของ backend ไม่ถูกต้อง", quota: status });
      }
      if (e instanceof Anthropic.APIError) {
        console.error(`Claude API ${e.status}:`, e.message);
        const msg = /credit balance/i.test(e.message) ? "เครดิต AI ของเจ้าของเว็บหมดแล้ว ใช้โหมดออฟไลน์ไปก่อน" : "เรียก AI ไม่สำเร็จ ลองใหม่อีกครั้ง";
        return res.status(502).json({ error: msg, quota: status });
      }
      console.error(e);
      res.status(500).json({ error: "เกิดข้อผิดพลาดใน backend", quota: status });
    }
  };
}

const askRoute = (project, prepare, run) =>
  aiRoute(project, (req) => ({ ...readQuestion(req), ...prepare(req) }), run, (out) => `steps=${out.steps.length} charts=${out.charts.length}`);

app.post("/api/ask", small, askRoute("sales", () => ({}), (o) => sales.ask(o)));
app.post("/api/opd/ask", large, askRoute("opd", (req) => ({ data: parseOpdPayload(req.body) }), (o) => askOpd(o)));
app.post("/api/invoice/extract", upload, aiRoute("invoice", (req) => parseExtractPayload(req.body), (o) => extractInvoice(o), (out) => `extract lines=${out.extracted.lines.length}`));
app.post("/api/invoice/ask", large, askRoute("invoice", (req) => parseInvoiceStatePayload(req.body), (o) => askInvoice(o)));
app.post("/api/invoice/email", small, aiRoute("invoice", (req) => parseEmailPayload(req.body), (o) => draftEmail(o), () => "email"));
app.post("/api/helpdesk/triage", upload, aiRoute("helpdesk", (req) => parseTriagePayload(req.body), (o) => aiTriage(o), (out) => `triage ${out.triage.module}/${out.triage.priority}`));
app.post("/api/helpdesk/reply", large, aiRoute("helpdesk", (req) => parseReplyPayload(req.body), (o) => aiReply(o), () => "reply"));
app.post("/api/helpdesk/kb", large, aiRoute("helpdesk", (req) => parseKbPayload(req.body), (o) => aiKbDraft(o), () => "kb"));
app.post("/api/helpdesk/ask", queue, askRoute("helpdesk", (req) => parseHelpdeskStatePayload(req.body), (o) => askHelpdesk(o)));
app.post("/api/route/command", large, aiRoute("route", (req) => parseRouteCommandPayload(req.body), (o) => aiRouteCommand(o), (out) => `command actions=${out.command.actions.length}`));
app.post("/api/route/ask", large, askRoute("route", (req) => parseRouteAskPayload(req.body), (o) => askRouteAi(o)));
app.post("/api/route/chat-orders", large, aiRoute("route", (req) => parseRouteChatPayload(req.body), (o) => aiRouteChat(o), (out) => `chat orders=${out.chat.orders.length}`));
app.post("/api/truck/hint", small, aiRoute("truck", (req) => parseTruckHintPayload(req.body), (o) => aiTruckHint(o), (out) => `hint move=${out.move_index}`));
app.use("/api", (err, req, res, next) => {
  if (err?.type === "entity.too.large") return res.status(413).json({ error: "ข้อมูลที่ส่งมาใหญ่เกินไป" });
  next(err);
});

// 4) เสิร์ฟหน้า dashboard (ไฟล์เดียวกับบน GitHub Pages) สำหรับรันในเครื่อง
app.use("/opd", express.static(path.join(PUBLIC, "opd-dashboard")));
app.use("/invoice", express.static(path.join(PUBLIC, "invoice-matching")));
app.use("/helpdesk", express.static(path.join(PUBLIC, "erp-helpdesk")));
app.use("/route", express.static(path.join(PUBLIC, "route-planner")));
app.use("/truck", express.static(path.join(PUBLIC, "truck-loader")));
app.use(express.static(path.join(PUBLIC, "ai-sales-dashboard")));

app.listen(PORT, () => console.log(`AI Sales Dashboard: http://localhost:${PORT}  ·  OPD: http://localhost:${PORT}/opd/  ·  Invoice: http://localhost:${PORT}/invoice/  ·  Helpdesk: http://localhost:${PORT}/helpdesk/  ·  Route: http://localhost:${PORT}/route/  ·  Truck: http://localhost:${PORT}/truck/`));
