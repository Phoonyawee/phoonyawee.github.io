// ขั้นที่ 1: MCP Server (Node) เปิด tools ให้ client เรียกผ่านโปรโตคอล MCP ทาง stdio
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { registerTools } from "./tools.js";

const DATA_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "tasks.json");

const server = new McpServer({ name: "ops-mcp-server", version: "1.0.0" });

registerTools(server, {
  getStats: () => {
    const total = os.totalmem(), free = os.freemem();
    return {
      source: "node",
      hostname: os.hostname(),
      cpus: os.cpus().length,
      load1: Number(os.loadavg()[0].toFixed(2)),
      memUsedPct: Number((((total - free) / total) * 100).toFixed(1)),
      memTotalMB: Math.round(total / 1024 / 1024),
      uptimeSec: Math.round(os.uptime()),
      time: new Date().toISOString(),
    };
  },
  storage: {
    load: () => { try { return JSON.parse(fs.readFileSync(DATA_FILE, "utf8")); } catch { return []; } },
    save: (tasks) => fs.writeFileSync(DATA_FILE, JSON.stringify(tasks, null, 2)),
  },
});

await server.connect(new StdioServerTransport());
// ห้าม console.log ใน stdio server (stdout ใช้คุยโปรโตคอล) ให้ใช้ console.error แทน
console.error("ops-mcp-server พร้อมทำงาน");
