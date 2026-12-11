// Backend: Express = MCP Client + ตัวเรียก Claude API + เสิร์ฟหน้า dashboard
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { runAgent, toClaudeTools, MODEL } from "./agent.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(here, "../../../public/projects/ai-sales-dashboard");
const PORT = Number(process.env.PORT) || 3000;
// เว็บที่อนุญาตให้เรียก API ข้ามโดเมน (หน้า GitHub Pages) คั่นด้วย ,
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || "https://phoonyawee.github.io").split(",").map((s) => s.trim());
const RATE_LIMIT_PER_HOUR = Number(process.env.RATE_LIMIT_PER_HOUR) || 20; // ต่อ IP
const DAILY_LIMIT = Number(process.env.DAILY_LIMIT) || 300; // ทั้งระบบ กันค่าใช้จ่ายบานปลาย

// 1) เชื่อม MCP server
const mcp = new Client({ name: "ai-sales-dashboard", version: "1.0.0" });
await mcp.connect(new StdioClientTransport({
  command: process.execPath,
  args: [path.resolve(here, "../mcp-server/server.js")],
}));
const tools = toClaudeTools((await mcp.listTools()).tools);
const info = (await mcp.callTool({ name: "get_dataset_info", arguments: {} })).structuredContent;
console.log(`MCP: ${tools.length - 1} tools + render_chart`);

// 2) Claude client (อ่าน key จาก ANTHROPIC_API_KEY)
const aiEnabled = Boolean(process.env.ANTHROPIC_API_KEY);
const client = aiEnabled ? new Anthropic() : null;
if (!aiEnabled) console.warn("ไม่พบ ANTHROPIC_API_KEY: ปิดการถาม AI (หน้า dashboard ยังใช้ได้)");

// 3) จำกัดการใช้งาน (เก็บในหน่วยความจำ รีเซ็ตเมื่อ restart)
const hits = new Map();
let day = new Date().toISOString().slice(0, 10);
let dailyCount = 0;
function rateLimit(ip) {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) { day = today; dailyCount = 0; }
  if (dailyCount >= DAILY_LIMIT) return "วันนี้มีคนถามครบโควตาแล้ว ลองใหม่พรุ่งนี้นะครับ";
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < 3600_000);
  if (recent.length >= RATE_LIMIT_PER_HOUR) return `ถามได้ ${RATE_LIMIT_PER_HOUR} ครั้งต่อชั่วโมง ลองใหม่อีกสักพักนะครับ`;
  recent.push(now);
  hits.set(ip, recent);
  dailyCount++;
  return null;
}

const app = express();
app.set("trust proxy", 1); // อยู่หลัง proxy ของ Render จึงอ่าน IP จริงจาก X-Forwarded-For
app.use(express.json({ limit: "32kb" }));
app.use("/api", (req, res, next) => {
  const origin = req.headers.origin;
  if (origin && (ALLOWED_ORIGINS.includes(origin) || /^http:\/\/localhost(:\d+)?$/.test(origin))) {
    res.set({ "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "Content-Type", Vary: "Origin" });
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

app.get("/api/health", (req, res) => res.json({ ok: true, ai: aiEnabled, model: aiEnabled ? MODEL : null }));

app.post("/api/ask", async (req, res) => {
  if (!aiEnabled) return res.status(503).json({ error: "backend นี้ยังไม่ได้ตั้งค่า ANTHROPIC_API_KEY" });
  const question = typeof req.body?.question === "string" ? req.body.question.trim() : "";
  if (!question || question.length > 500) return res.status(400).json({ error: "คำถามต้องยาว 1-500 ตัวอักษร" });
  const history = (Array.isArray(req.body.history) ? req.body.history : [])
    .filter((h) => ["user", "assistant"].includes(h?.role) && typeof h.text === "string" && h.text.trim())
    .slice(-6)
    .map((h) => ({ role: h.role, text: h.text.slice(0, 4000) }));
  if (history.length && history[0].role !== "user") history.shift(); // ข้อความแรกต้องเป็นของผู้ใช้

  const limited = rateLimit(req.ip);
  if (limited) return res.status(429).json({ error: limited });

  try {
    const started = Date.now();
    const result = await runAgent({ client, mcp, tools, info, question, history });
    console.log(`ask ok ${Date.now() - started}ms steps=${result.steps.length} charts=${result.charts.length}`, result.usage);
    res.json(result);
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return res.status(429).json({ error: "AI ไม่ว่างชั่วคราว ลองใหม่อีกครั้ง" });
    if (e instanceof Anthropic.AuthenticationError) {
      console.error("API key ไม่ถูกต้อง");
      return res.status(500).json({ error: "การตั้งค่า AI ของ backend ไม่ถูกต้อง" });
    }
    if (e instanceof Anthropic.APIError) {
      console.error(`Claude API ${e.status}:`, e.message);
      return res.status(502).json({ error: "เรียก AI ไม่สำเร็จ ลองใหม่อีกครั้ง" });
    }
    console.error(e);
    res.status(500).json({ error: "เกิดข้อผิดพลาดใน backend" });
  }
});

// 4) เสิร์ฟหน้า dashboard (ไฟล์เดียวกับที่อยู่บน GitHub Pages)
app.use(express.static(PUBLIC_DIR));

app.listen(PORT, () => console.log(`AI Sales Dashboard: http://localhost:${PORT}`));
