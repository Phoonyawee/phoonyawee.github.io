// นิยาม tools ใช้ร่วมกันทั้ง Node (mcp-server/server.js) และ Browser (web/browser-mcp.js)
// แต่ละที่ส่ง getStats + storage ของตัวเองเข้ามา
import { z } from "zod";

// ตอบกลับเป็นทั้งข้อความ (ให้ AI อ่าน) และ structuredContent (ให้โค้ดใช้ต่อ)
const reply = (data) => ({
  content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
  structuredContent: data,
});

/**
 * @param {import("@modelcontextprotocol/sdk/server/mcp.js").McpServer} server
 * @param {{ getStats: () => object, storage: { load: () => any[], save: (t: any[]) => void } }} env
 */
export function registerTools(server, { getStats, storage }) {
  server.registerTool(
    "get_system_stats",
    { title: "System stats", description: "ดูสถานะเครื่อง: CPU, หน่วยความจำ, uptime", inputSchema: {} },
    async () => reply(getStats())
  );

  server.registerTool(
    "list_tasks",
    {
      title: "List tasks",
      description: "แสดงรายการงานทั้งหมด",
      inputSchema: { status: z.enum(["all", "open", "done"]).default("all").describe("กรองตามสถานะ") },
    },
    async ({ status }) => {
      const tasks = storage.load().filter((t) => status === "all" || (status === "done") === t.done);
      return reply({ tasks });
    }
  );

  server.registerTool(
    "add_task",
    {
      title: "Add task",
      description: "เพิ่มงานใหม่",
      inputSchema: {
        title: z.string().min(1).describe("ชื่องาน"),
        priority: z.enum(["low", "medium", "high"]).default("medium").describe("ความสำคัญ"),
      },
    },
    async ({ title, priority }) => {
      const tasks = storage.load();
      const task = { id: Date.now(), title, priority, done: false, createdAt: new Date().toISOString() };
      tasks.push(task);
      storage.save(tasks);
      return reply({ task });
    }
  );

  server.registerTool(
    "complete_task",
    {
      title: "Complete task",
      description: "ทำเครื่องหมายว่างานเสร็จแล้ว",
      inputSchema: { id: z.number().describe("id ของงาน") },
    },
    async ({ id }) => {
      const tasks = storage.load();
      const task = tasks.find((t) => t.id === id);
      if (!task) return { content: [{ type: "text", text: `ไม่พบงาน id ${id}` }], isError: true };
      task.done = true;
      storage.save(tasks);
      return reply({ task });
    }
  );
}
