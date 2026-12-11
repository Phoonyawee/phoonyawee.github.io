# MCP Ops Dashboard

Web dashboard ที่คุยกับ MCP (Model Context Protocol) server ผ่าน MCP client

**Demo:** https://phoonyawee.github.io/projects/mcp-dashboard/

## สถาปัตยกรรม (รันได้ 2 โหมด)

```
โหมด Node (npm start):
[Browser] --REST--> [Express backend = MCP Client] --MCP/stdio--> [MCP Server]

โหมด GitHub Pages (ไม่มี backend):
[Browser: MCP Client <--InMemoryTransport--> MCP Server]   เก็บงานใน localStorage
```

หน้าเว็บจะลองเรียก `api/tools` ก่อน ถ้าไม่มี backend จะสลับไปรัน MCP ใน browser เอง
ทั้งสองโหมดใช้นิยาม tools ชุดเดียวกันจาก `mcp-server/tools.js`

| ไฟล์ | หน้าที่ |
|---|---|
| `mcp-server/tools.js` | นิยาม tools 4 ตัว (ใช้ร่วมกัน) |
| `mcp-server/server.js` | MCP server แบบ stdio (Node) |
| `backend/server.js` | Express: MCP client + REST API |
| `web/browser-mcp.js` | MCP server+client ใน browser (bundle ไปที่ `public/projects/mcp-dashboard/mcp-browser.bundle.js`) |
| [`/public/projects/mcp-dashboard/`](../../public/projects/mcp-dashboard/) | หน้า dashboard (ไฟล์ static ที่ GitHub Pages deploy) |

## รันบนเครื่อง
```bash
cd projects/mcp-dashboard
npm install
npm start          # http://localhost:3000
npm run build:web  # build bundle ใหม่ หลังแก้ tools.js หรือ web/browser-mcp.js
```

## REST API (โหมด Node)
| Method | Path | ทำอะไร |
|---|---|---|
| GET | /api/tools | รายชื่อ tools จาก MCP server |
| POST | /api/tools/:name | เรียก tool ใดก็ได้ (body = arguments) |
| GET | /api/stats | สถานะเครื่อง |
| GET/POST | /api/tasks | ดู/เพิ่มงาน |
| POST | /api/tasks/:id/complete | ปิดงาน |

## ใช้ MCP server นี้กับ Claude Code
```bash
claude mcp add ops -- node /path/to/phoonyawee.github.io/projects/mcp-dashboard/mcp-server/server.js
```
