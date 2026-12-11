// โหมด GitHub Pages: รัน MCP Server + MCP Client ใน browser เชื่อมกันด้วย InMemoryTransport
// (ยังเป็นโปรโตคอล MCP จริง แค่ไม่ต้องมี backend) bundle ด้วย: npm run build:web
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { registerTools } from "../mcp-server/tools.js";

const KEY = "mcp-dashboard-tasks";
const startedAt = Date.now();

export async function createBrowserBridge() {
  const server = new McpServer({ name: "ops-mcp-server (browser)", version: "1.0.0" });
  registerTools(server, {
    getStats: () => {
      const m = performance.memory; // มีเฉพาะ Chrome/Edge
      return {
        source: "browser",
        hostname: location.hostname || "local",
        cpus: navigator.hardwareConcurrency || null,
        load1: null,
        memUsedPct: m ? Number(((m.usedJSHeapSize / m.jsHeapSizeLimit) * 100).toFixed(2)) : null,
        memTotalMB: m ? Math.round(m.jsHeapSizeLimit / 1024 / 1024) : null,
        uptimeSec: Math.round((Date.now() - startedAt) / 1000),
        time: new Date().toISOString(),
      };
    },
    storage: {
      load: () => JSON.parse(localStorage.getItem(KEY) || "[]"),
      save: (tasks) => localStorage.setItem(KEY, JSON.stringify(tasks)),
    },
  });

  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "dashboard-web", version: "1.0.0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);

  return {
    mode: "browser",
    listTools: async () => (await client.listTools()).tools,
    callTool: async (name, args = {}) => {
      const res = await client.callTool({ name, arguments: args });
      if (res.isError) throw new Error(res.content?.[0]?.text || "tool error");
      return res.structuredContent ?? res.content;
    },
  };
}
