# AI Sales Dashboard

Dashboard ยอดขายที่ **พิมพ์ถาม AI เป็นภาษาไทยแล้วได้คำตอบพร้อมกราฟ** โดย AI ดึงข้อมูลผ่าน MCP (Model Context Protocol) server

**Demo:** https://phoonyawee.github.io/projects/ai-sales-dashboard/
(กราฟ ตัวกรอง และ KPI ใช้ได้เลยบน GitHub Pages ส่วน "ถาม AI" ต้องมี backend ที่ deploy ไว้ ดูหัวข้อ Deploy)

ข้อมูล: ยอดขายจำลองปี 2026 จากไฟล์ `sales_data_2026.xlsx` (10,678 รายการ, 4 สาขา, 4 หมวด, 13 สินค้า, 10 พนักงาน)

## โหมดเดโม (ฟรี 100%)

หน้าบน GitHub Pages ใช้ **โหมดเดโม**: `lib/demo-assistant.js` อ่านคำถามภาษาไทย จับคำสำคัญ
(ตัวชี้วัด สาขา หมวด สินค้า พนักงาน เดือน/ไตรมาส และสิ่งที่ถาม เช่น สูงสุด สัดส่วน แนวโน้ม เป้า)
แล้วเรียก query เดียวกับที่ AI ใช้ คำนวณคำตอบและกราฟจากข้อมูลจริงใน browser
จึงไม่เรียก Claude API และไม่ต้องมี backend ไม่มีค่าใช้จ่าย

AI จริงจะถูกใช้ก็ต่อเมื่อ backend ตอบ `/api/health` ว่า `ai: true` (เช่นรัน `npm start` พร้อม key ในเครื่อง
หรือใส่ URL backend ใน `config.js`)

## ทำงานอย่างไร

```
ผู้ใช้: "สาขาไหนขายมือถือได้มากที่สุดในไตรมาส 3"
  │
  ▼
[หน้าเว็บ] ──POST /api/ask──► [Backend (Express)]
                                 │  ส่งคำถาม + รายการ tools ให้ Claude
                                 ▼
                             [Claude API] ── เลือกเรียก tool ──┐
                                 ▲                              ▼
                                 │                      [MCP Server] query_sales / compare_to_target
                                 └──── ผลลัพธ์ ◄────────────────┘
                                 │  Claude เรียก render_chart(chart_type, source, params)
                                 ▼
                         backend รัน query ตาม params แล้วส่ง "chart spec" กลับ
  ◄──── { answer, charts[], steps[] } ────
[หน้าเว็บ] แสดงคำตอบ + วาดกราฟด้วย Chart.js
```

จุดสำคัญของการออกแบบ:
- **ตัวเลขในกราฟมาจากข้อมูลจริงเสมอ:** `render_chart` ไม่ได้รับตัวเลขจาก AI แต่รับ "วิธีดึงข้อมูล" (source + params) แล้ว backend ไปดึงเอง AI จึงแต่งตัวเลขในกราฟไม่ได้
- **โค้ดคำนวณชุดเดียว:** `public/projects/ai-sales-dashboard/lib/sales-query.js` ใช้ทั้งใน MCP server (Node) และในหน้าเว็บ (browser)
- **ค่าผิดไม่ทำให้ระบบล่ม:** ถ้า AI ส่งชื่อสาขาหรือพารามิเตอร์ผิด tool จะตอบ error กลับไป ให้ AI แก้แล้วเรียกใหม่เอง

## ไฟล์

| ไฟล์ | หน้าที่ |
|---|---|
| `mcp-server/server.js` | MCP server: tools `get_dataset_info`, `query_sales`, `compare_to_target` |
| `backend/agent.js` | วงจรถาม Claude: ส่ง tools, รัน tool ผ่าน MCP, `render_chart`, วนจนได้คำตอบ |
| `backend/server.js` | Express: `/api/ask`, `/api/health`, CORS, rate limit, เสิร์ฟหน้าเว็บ |
| `scripts/import-xlsx.js` | แปลง Excel เป็น `data/sales.json` |
| `test/agent.test.js` | ทดสอบวงจร AI ด้วย Claude จำลอง (ไม่ต้องมี API key) |
| [`/public/projects/ai-sales-dashboard/`](../../public/projects/ai-sales-dashboard/) | หน้าเว็บ (ไฟล์ static ที่ GitHub Pages deploy) |

## รันบนเครื่อง

ต้องใช้ Node.js 22.9 ขึ้นไป

```bash
cd projects/ai-sales-dashboard
npm install
cp .env.example .env    # แล้วใส่ ANTHROPIC_API_KEY
npm start               # http://localhost:3000
npm test
```

API key สร้างได้ที่ Claude Console (https://platform.claude.com) ซึ่งเป็นบัญชีแยกจาก claude.ai ควรตั้ง spend limit ไว้ด้วย

อัปเดตข้อมูลจาก Excel ใหม่ (ชีต `Data`, `สินค้า`, `เป้าหมาย` หัวคอลัมน์เหมือนเดิม):

```bash
npm run import-data -- /path/to/sales_data_2026.xlsx
```

ใช้ MCP server นี้กับ Claude Code โดยตรงก็ได้:

```bash
claude mcp add sales -- node /path/to/phoonyawee.github.io/projects/ai-sales-dashboard/mcp-server/server.js
```

## Deploy backend ไป Render

1. Render → **New → Web Service** → เลือก repo `phoonyawee.github.io`
2. ตั้งค่า:
   - **Root Directory:** `projects/ai-sales-dashboard`
   - **Build Command:** `npm ci`
   - **Start Command:** `npm start`
3. **Environment:** ใส่ `ANTHROPIC_API_KEY` (และค่าอื่นใน `.env.example` ถ้าต้องการเปลี่ยน)
4. พอ deploy เสร็จ จะได้ URL เช่น `https://ai-sales-dashboard-wx1o.onrender.com` ให้ใส่ใน
   `public/projects/ai-sales-dashboard/config.js` → `apiBase` แล้ว push ขึ้น main

แผนฟรีของ Render จะหลับเมื่อไม่มีคนใช้ ครั้งแรกที่เปิดหน้าเว็บอาจรอ backend ตื่นประมาณ 1 นาที

## ค่าใช้จ่ายและความปลอดภัย

- API key อยู่ที่ backend เท่านั้น ไม่เคยถูกส่งไปที่หน้าเว็บ
- จำกัด `RATE_LIMIT_PER_HOUR` ครั้งต่อ IP และ `DAILY_LIMIT` ครั้งต่อวันทั้งระบบ (ค่าเริ่มต้น 20 และ 300)
- คำถามยาวได้ไม่เกิน 500 ตัวอักษร ส่งประวัติแชทได้ 6 ข้อความล่าสุด และวนเรียก Claude ได้ไม่เกิน 8 รอบต่อคำถาม
- ใช้โมเดล `claude-opus-5-5` เปิด server-side fallback ไว้ ถ้าโมเดลหลักปฏิเสธคำขอ API จะส่งต่อให้โมเดลสำรองให้เอง
- prompt ระบบและรายการ tools เหมือนเดิมทุกครั้ง จึงใช้ prompt caching ลดค่าใช้จ่ายได้
