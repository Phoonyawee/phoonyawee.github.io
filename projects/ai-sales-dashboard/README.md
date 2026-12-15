# AI Sales Dashboard (+ backend ของ OPD Flow Dashboard, AI Invoice Matching และ AI ERP Helpdesk)

Dashboard ยอดขายที่ **พิมพ์ถาม AI เป็นภาษาไทยแล้วได้คำตอบพร้อมกราฟ** โดย AI ดึงข้อมูลผ่าน MCP (Model Context Protocol) server

**Demo:** https://phoonyawee.github.io/projects/ai-sales-dashboard/ · OPD: https://phoonyawee.github.io/projects/opd-dashboard/ · Invoice: https://phoonyawee.github.io/projects/invoice-matching/ · Helpdesk: https://phoonyawee.github.io/projects/erp-helpdesk/

backend ตัวนี้ให้บริการสามโปรเจกต์ (deploy บน Render ตัวเดียว):
- `/api/ask` AI Sales Dashboard: MCP server แยก process (stdio) อ่านข้อมูลยอดขาย
- `/api/opd/ask` OPD Flow Dashboard: ทุกคำถามสร้าง OPD MCP server ในหน่วยความจำจากตารางที่เบราว์เซอร์ส่งมา ตอบเสร็จแล้วทิ้ง
- `/api/invoice/extract` AI Invoice Matching: Claude อ่านใบแจ้งหนี้จาก PDF/รูป (structured outputs ตาม JSON schema) แล้วหน้าเว็บตรวจกับ PO ต่อเอง
- `/api/invoice/email` AI Invoice Matching: Claude ร่างอีเมลถึงผู้ขายจากประเด็นที่ระบบตรวจพบ
- `/api/invoice/ask` AI Invoice Matching: แชทถามเรื่องคิวใบแจ้งหนี้ ผ่าน Invoice MCP server (หน้าเว็บส่งคิวมาด้วย ไม่ส่งไฟล์และประวัติ)
- `/api/helpdesk/triage` AI ERP Helpdesk: Claude คัดแยกเรื่อง (โมดูล หมวด ความเร่งด่วน) โดยอ่านภาพหน้าจอที่แนบด้วย (structured outputs) ผู้รับผิดชอบคำนวณจากโมดูล ไม่ให้ AI เลือกคน
- `/api/helpdesk/reply` AI ERP Helpdesk: ร่างคำตอบถึงผู้แจ้งจากบทสนทนาและบทความคลังความรู้ (ใส่ในช่องตอบให้แก้ก่อนส่ง)
- `/api/helpdesk/kb` AI ERP Helpdesk: ร่างบทความคลังความรู้จากเรื่องที่แก้แล้ว (ตัดชื่อคน เลขเอกสาร)
- `/api/helpdesk/ask` AI ERP Helpdesk: แชทถามเรื่องคิวงาน SLA ภาระงานของทีม และวิธีแก้ปัญหา ผ่าน Helpdesk MCP server (กราฟด้วย render_chart)

ข้อมูล: ยอดขายจำลองปี 2026 จากไฟล์ `sales_data_2026.xlsx` (10,678 รายการ, 4 สาขา, 4 หมวด, 13 สินค้า, 10 พนักงาน)

## โหมดออฟไลน์ กับ โหมด AI จริง

ทุกหน้า **ทำงานแบบออฟไลน์เป็นค่าเริ่มต้น** (ไม่มีค่าใช้จ่าย)
พิมพ์คีย์เวิร์ด **"ขอลอง demo api หน่อย"** ในช่องแชท (หน้า Invoice และ Helpdesk: กดป้าย "โหมดออฟไลน์" ที่หัวเว็บ) เพื่อสลับเป็น AI จริง (Claude Haiku 5.5)

- หน้าเว็บเก็บแค่ SHA-256 ของคีย์เวิร์ด (`keywordHash` ใน `config.js`) ตัวจริงอยู่ใน `DEMO_KEYWORD` ของ backend
  ไม่สนช่องว่าง ตัวพิมพ์ และคำลงท้าย เช่น ครับ/หน่อย เปลี่ยนคีย์เวิร์ดด้วย `node scripts/keyword-hash.js "คำใหม่"` แล้วแก้ทั้ง config.js และ env
- โควตา **วันละ 10 / เดือนละ 50 คำถามต่อโปรเจกต์** (เวลาไทย) ครบแล้ว backend ตอบ 429 หน้าเว็บสลับกลับเป็นออฟไลน์เอง
  และตอบคำถามนั้นด้วยสคริปต์แทน พร้อมป้ายเล็กมุมจอบอกว่าเต็ม หน้าเว็บเช็คโควตาผ่าน `/api/status` ตอนเปิดหน้า (ไม่เรียก Claude)
- ตัวนับเก็บในหน่วยความจำ ถ้า Render หลับหรือ restart จะเริ่มนับใหม่ ถ้าต้องการให้นับต่อเนื่องจริง
  ตั้ง `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` (Upstash Redis แผนฟรี) และควรตั้ง **Spend limit** ใน Claude Console เป็นเพดานสุดท้ายเสมอ

### โหมดออฟไลน์ของหน้ายอดขาย

`lib/demo-assistant.js` อ่านคำถามภาษาไทย จับคำสำคัญ
(ตัวชี้วัด สาขา หมวด สินค้า พนักงาน เดือน/ไตรมาส และสิ่งที่ถาม เช่น สูงสุด สัดส่วน แนวโน้ม เป้า)
แล้วเรียก query เดียวกับที่ AI ใช้ คำนวณคำตอบและกราฟจากข้อมูลจริงใน browser
จึงไม่เรียก Claude API และไม่ต้องมี backend ไม่มีค่าใช้จ่าย

หน้า OPD ใช้ `public/projects/opd-dashboard/lib/opd-assistant.js` ตอบคำถามแบบตัวอย่าง (คอขวด คลินิกที่ช้า walk-in กับนัด ช่วงเวลา คนที่รอนานสุด แพทย์พอไหม/ถ้าเริ่มตรงเวลา คนไข้ไม่มาตามนัด) จากสถิติจริงบนหน้า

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
| `mcp-server/server.js` | MCP server ยอดขาย: tools `get_dataset_info`, `query_sales`, `compare_to_target` |
| `mcp-server/opd-server.js` | MCP server OPD: tools `get_overview`, `compare_groups`, `list_patients`, `doctor_capacity`, `appointments` (คำนวณด้วย `opd-stats.js`, `opd-capacity.js`, `opd-appointments.js` ตัวเดียวกับหน้าเว็บ) |
| `public/projects/opd-dashboard/lib/opd-appointments.js` | คนไข้นัด: ไม่มาตามนัด มาก่อน/หลังเวลานัด และได้พบแพทย์ภายใน 30 นาทีหลังนัดกี่ % |
| `public/projects/opd-dashboard/lib/opd-capacity.js` | กำลังแพทย์เทียบจำนวนคนไข้รายชั่วโมง + what-if: แบบจำลองคิวพบแพทย์ (จำนวนแพทย์ เวลาเริ่ม เวลาตรวจต่อคน อ่านจากข้อมูลจริง) |
| `backend/agent.js` | วงจรถาม Claude ที่ใช้ร่วมกัน: ส่ง tools, รัน tool ผ่าน MCP, `render_chart`, วนจนได้คำตอบ |
| `backend/sales.js` / `backend/opd.js` | system prompt, tools และกราฟของแต่ละโปรเจกต์ |
| `backend/invoice.js` | อ่านใบแจ้งหนี้ (PDF เป็น document, รูปเป็น image) และร่างอีเมล ด้วย structured outputs ตรวจชนิด/ขนาด/หัวไฟล์ก่อนส่ง |
| `mcp-server/invoice-server.js` | MCP server Invoice: tools `get_overview`, `list_invoices`, `get_invoice`, `vendor_summary`, `problem_summary`, `po_status` (ตรวจด้วย `match.js` และสรุปด้วย `insights.js` ตัวเดียวกับหน้าเว็บ) |
| `public/projects/invoice-matching/lib/insights.js` | สรุปคิวสำหรับแชท: ภาพรวม ประเด็น รายผู้ขาย สถานะ PO ใช้ทั้งโหมดออฟไลน์และ MCP |
| `public/projects/invoice-matching/lib/invoice-assistant.js` | แชทโหมดออฟไลน์ (สคริปต์ ไม่เรียก AI) |
| `public/projects/invoice-matching/lib/erp-export.js` | ส่งออก CSV ตั้งหนี้เข้า ERP (เฉพาะใบที่อนุมัติ กระจาย VAT ลงแต่ละรายการ) และสถานะทั้งคิว: UTF-8 + BOM, กัน CSV injection |
| `public/projects/invoice-matching/lib/extract.js` | JSON schema, prompt และการทำความสะอาดผลที่ AI อ่าน (วันที่ พ.ศ. → ค.ศ., ตัวเลขมีจุลภาค ฯลฯ) |
| `public/projects/invoice-matching/lib/match.js` | 3-way matching (ราคา จำนวน VAT เลขผู้เสียภาษี ใบซ้ำ) ใช้ทั้งเบราว์เซอร์และ test |
| `scripts/make-invoices.cjs` | สร้างใบแจ้งหนี้ตัวอย่าง (PDF + รูปถ่าย + ภาพตัวอย่าง) จากข้อมูลสมมติด้วย Playwright |
| `backend/quota.js` | โควตาวันละ/เดือนละ ต่อโปรเจกต์ (หน่วยความจำ หรือ Upstash Redis) |
| `backend/helpdesk.js` | Helpdesk: คัดแยก (รูปหน้าจอไม่เกิน 3 รูป รวม 5 MB), ร่างคำตอบ, ร่างบทความ ด้วย structured outputs และแชทผ่าน MCP (`askHelpdesk`) |
| `mcp-server/helpdesk-server.js` | MCP server Helpdesk: tools `get_overview`, `list_tickets`, `get_ticket`, `module_summary`, `agent_summary`, `sla_summary`, `recurring_problems`, `daily_trend`, `search_kb` (คำนวณ SLA ด้วย `sla.js` และสรุปด้วย `insights.js` ตัวเดียวกับหน้าเว็บ ไม่รับชื่อ/อีเมลผู้แจ้ง) |
| `public/projects/erp-helpdesk/lib/insights.js` | Helpdesk: สรุปคิวสำหรับแชท (ภาพรวม ค้นหาเรื่อง รายโมดูล รายคน SLA ปัญหาซ้ำ แนวโน้ม) และ `helpdeskPayload` ข้อมูลที่ส่งให้ backend (ตัดชื่อ/อีเมลผู้แจ้ง ไม่ส่งรูป) |
| `public/projects/erp-helpdesk/lib/helpdesk-assistant.js` | Helpdesk: แชทโหมดออฟไลน์ (สคริปต์ ไม่เรียก AI) |
| `public/projects/erp-helpdesk/lib/export.js` | Helpdesk: ส่งออก CSV เรื่องทั้งหมดพร้อม SLA (นาทีทำการ) และคลังความรู้: UTF-8 + BOM, กัน CSV injection, ไม่มีอีเมลผู้แจ้ง |
| `public/projects/erp-helpdesk/lib/ai-prompts.js` | Helpdesk: schema, prompt, ตรวจข้อมูลจากเบราว์เซอร์ (ไม่รับชื่อ/อีเมลผู้แจ้ง) และทำความสะอาดผลของ AI |
| `backend/server.js` | Express: `/api/status`, `/api/unlock`, `/api/ask`, `/api/opd/ask`, `/api/invoice/*`, `/api/helpdesk/*`, CORS, เสิร์ฟหน้าเว็บ |
| `scripts/keyword-hash.js` | สร้าง `keywordHash` ของคีย์เวิร์ดเปิดโหมด AI |
| `scripts/import-xlsx.js` | แปลง Excel เป็น `data/sales.json` |
| `test/*.test.js` | ทดสอบวงจร AI ด้วย Claude จำลอง (ไม่ต้องมี API key), โควตา, OPD MCP server, โหมดออฟไลน์ |
| [`/public/projects/ai-sales-dashboard/`](../../public/projects/ai-sales-dashboard/) | หน้าเว็บ (ไฟล์ static ที่ GitHub Pages deploy) |

## รันบนเครื่อง

ต้องใช้ Node.js 22.9 ขึ้นไป

```bash
cd projects/ai-sales-dashboard
npm install
cp .env.example .env    # แล้วใส่ ANTHROPIC_API_KEY
npm start               # http://localhost:3000, /opd/, /invoice/ และ /helpdesk/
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
3. **Environment:** ใส่ `ANTHROPIC_API_KEY` และ `DEMO_KEYWORD` (ค่าอื่นดู `.env.example`)
4. พอ deploy เสร็จ จะได้ URL เช่น `https://ai-sales-dashboard-wx1o.onrender.com` ให้ใส่ใน
   `config.js` → `apiBase` ของทุกหน้าแล้ว push ขึ้น main

แผนฟรีของ Render จะหลับเมื่อไม่มีคนใช้ ครั้งแรกที่เปิดหน้าเว็บอาจรอ backend ตื่นประมาณ 1 นาที

## ค่าใช้จ่ายและความปลอดภัย

- API key อยู่ที่ backend เท่านั้น ไม่เคยถูกส่งไปที่หน้าเว็บ
- ต้องมีคีย์เวิร์ด และจำกัดวันละ 10 / เดือนละ 50 คำถามต่อโปรเจกต์ ข้อที่ error ไม่นับ
- คำถามยาวได้ไม่เกิน 500 ตัวอักษร ส่งประวัติแชทได้ 6 ข้อความล่าสุด วนเรียก Claude ได้ไม่เกิน 6 รอบ และกราฟไม่เกิน 3 อันต่อคำถาม
- ใช้ `claude-haiku-5-5` (effort medium) ราว $0.0015 ต่อคำถาม ตัวเลขทั้งหมดมาจาก tool โมเดลเล็กจึงพอ
  เปลี่ยนเป็นโมเดลอื่นได้ด้วย `CLAUDE_MODEL` (โมเดลที่ไม่ใช่ Haiku จะเปิด server-side fallback ให้เอง)
- OPD: รับเฉพาะช่องเลขคิว คลินิก ประเภท สิทธิ์ เวลา และผลลัพธ์ แถวที่ผิดถูกตัดทิ้ง ไม่บันทึกและไม่ log ข้อมูลคนไข้
- Invoice: ไฟล์ไม่เกิน 5 MB ชนิด PDF/JPG/PNG/WEBP และหัวไฟล์ต้องตรงกับชนิด ส่งให้ Claude อ่านแล้วทิ้ง ไม่บันทึกไฟล์
- Helpdesk: ไม่ส่งชื่อหรืออีเมลผู้แจ้งให้ AI (บทสนทนาระบุแค่บทบาท), ข้อความใน ticket อยู่ในแท็กข้อมูลและแปลง `<` `>` กันปิดแท็กเอง, AI ตั้งธงเมื่อข้อความพยายามสั่ง AI; ผลทุกอย่างเป็นข้อเสนอ คนต้องยืนยัน; แชทส่งคิวงานไปพร้อมคำถาม (ไม่มีชื่อ อีเมล และรูป) MCP server ตรวจซ้ำและทิ้งหลังตอบ
  1 เอกสาร = 1 โควตา, 1 อีเมล = 1 โควตา (effort low) ข้อความบนเอกสารถือเป็นข้อมูล ไม่ใช่คำสั่ง และผลถูกบังคับให้ตรง schema
  ตัวเลขที่ AI อ่านได้ไม่ถูกเชื่อทันที หน้าเว็บตรวจยอด VAT และเลขผู้เสียภาษีซ้ำเสมอ ช่องที่ AI ไม่แน่ใจจะขึ้นเตือนให้ตรวจกับเอกสาร
- prompt ระบบและรายการ tools เหมือนเดิมทุกครั้ง จึงใช้ prompt caching ลดค่าใช้จ่ายได้
