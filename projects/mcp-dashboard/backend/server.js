// ขั้นที่ 2: Backend (Express) = MCP Client + REST API ให้หน้าเว็บ
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = process.env.PORT || 3000;

// 1) เชื่อมต่อ MCP server (สั่งรันเป็น child process แล้วคุยผ่าน stdio)
const mcp = new Client({ name: "dashboard-backend", version: "1.0.0" });
await mcp.connect(
  new StdioClientTransport({ command: process.execPath, args: [path.join(root, "mcp-server/server.js")] })
);
console.log("เชื่อมต่อ MCP server แล้ว");

async function callTool(name, args = {}) {
  const res = await mcp.callTool({ name, arguments: args });
  if (res.isError) throw new Error(res.content?.[0]?.text || "tool error");
  return res.structuredContent ?? res.content;
}

// 2) REST API
const app = express();
app.use(express.json());
// ไฟล์หน้าเว็บอยู่ใน public/ ของเว็บหลัก (GitHub Pages deploy จากที่นั่น)
app.use(express.static(path.join(root, "../../public/projects/mcp-dashboard")));

const wrap = (fn) => async (req, res) => {
  try { res.json(await fn(req)); } catch (e) { res.status(400).json({ error: e.message }); }
};

app.get("/api/tools", wrap(async () => (await mcp.listTools()).tools));
app.post("/api/tools/:name", wrap((req) => callTool(req.params.name, req.body)));

// endpoint สั้นๆ สำหรับหน้า dashboard
app.get("/api/stats", wrap(() => callTool("get_system_stats")));
app.get("/api/tasks", wrap((req) => callTool("list_tasks", { status: req.query.status || "all" })));
app.post("/api/tasks", wrap((req) => callTool("add_task", req.body)));
app.post("/api/tasks/:id/complete", wrap((req) => callTool("complete_task", { id: Number(req.params.id) })));

app.listen(PORT, () => console.log(`Dashboard: http://localhost:${PORT}`));
