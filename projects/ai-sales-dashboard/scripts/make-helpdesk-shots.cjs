// สร้างรูปหน้าจอ error ตัวอย่างของ ERP Helpdesk (PNG) ที่ผู้แจ้งแนบมากับ ticket
// เป็นหน้าจอของระบบสมมติ "NK-ERP" ทุกรูปมีลายน้ำ "ตัวอย่าง" ไม่ได้เลียนแบบ ERP ยี่ห้อใด
// รัน: node projects/ai-sales-dashboard/scripts/make-helpdesk-shots.cjs
const path = require("node:path");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");

const ROOT = path.resolve(__dirname, "../../..");
const OUT = path.join(ROOT, "public/projects/erp-helpdesk/samples");
const FONT = (f) => pathToFileURL(path.join(ROOT, "public/projects/opd-dashboard/fonts", f)).href;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

const BASE = `
  @font-face { font-family: "Noto Sans Thai"; src: url(${FONT("noto-sans-thai-thai.woff2")}) format("woff2"); unicode-range: U+0E01-0E5B, U+200C-200D, U+25CC; }
  @font-face { font-family: "Noto Sans Thai"; src: url(${FONT("noto-sans-thai-latin.woff2")}) format("woff2"); unicode-range: U+0000-00FF, U+2000-206F; }
  * { box-sizing: border-box; }
  body { margin: 0; width: 960px; height: 600px; font: 14px/1.5 "Noto Sans Thai", sans-serif; color: #1d2530; background: #e9edf2; position: relative; overflow: hidden; }
  .bar { height: 44px; background: #23395b; color: #fff; display: flex; align-items: center; gap: 18px; padding: 0 18px; }
  .bar b { font-size: 16px; letter-spacing: .5px; }
  .bar span { opacity: .8; font-size: 13px; }
  .bar .user { margin-left: auto; }
  .side { position: absolute; top: 44px; bottom: 0; left: 0; width: 190px; background: #f7f9fb; border-right: 1px solid #d5dce4; padding: 14px 0; }
  .side div { padding: 7px 18px; color: #4a5868; font-size: 13px; }
  .side .on { background: #dfe8f3; color: #23395b; font-weight: 600; border-left: 3px solid #23395b; }
  .main { position: absolute; top: 44px; left: 190px; right: 0; bottom: 0; padding: 18px 22px; }
  h1 { font-size: 18px; margin: 0 0 12px; }
  .form { background: #fff; border: 1px solid #d5dce4; border-radius: 6px; padding: 14px 16px; display: grid; grid-template-columns: 140px 1fr 140px 1fr; gap: 9px 12px; font-size: 13px; }
  .form label { color: #66737f; }
  .form .v { border: 1px solid #ccd5df; border-radius: 4px; padding: 3px 8px; background: #fbfcfd; }
  table { width: 100%; border-collapse: collapse; background: #fff; margin-top: 12px; font-size: 13px; border: 1px solid #d5dce4; }
  th, td { padding: 6px 10px; border-bottom: 1px solid #e3e8ee; text-align: left; }
  th { background: #f1f4f8; color: #4a5868; font-weight: 600; }
  .num { text-align: right; }
  .shade { position: absolute; inset: 0; background: rgba(20, 30, 45, .35); }
  .dlg { position: absolute; left: 50%; top: 46%; transform: translate(-50%, -50%); width: 470px; background: #fff; border-radius: 8px; box-shadow: 0 12px 40px rgba(0,0,0,.3); overflow: hidden; }
  .dlg .t { background: #b3261e; color: #fff; padding: 10px 16px; font-weight: 600; display: flex; gap: 8px; align-items: center; }
  .dlg .t.warn { background: #b26a00; }
  .dlg .b { padding: 16px 18px; }
  .dlg .code { font-family: ui-monospace, Consolas, monospace; font-size: 12px; color: #66737f; margin-top: 8px; }
  .dlg .f { padding: 10px 16px; background: #f5f7fa; text-align: right; }
  .dlg button { font: inherit; padding: 5px 18px; border-radius: 4px; border: 1px solid #23395b; background: #23395b; color: #fff; }
  .wm { position: absolute; right: -40px; bottom: 60px; transform: rotate(-24deg); font-size: 64px; font-weight: 700; color: rgba(179, 38, 30, .16); letter-spacing: 6px; pointer-events: none; white-space: nowrap; }
  .foot { position: absolute; left: 0; right: 0; bottom: 0; padding: 4px 12px; font-size: 11px; color: #7b8794; background: #f7f9fb; border-top: 1px solid #d5dce4; text-align: right; }
`;
const frame = (menu, active, main, dialog = "") => `<!doctype html><html lang="th"><head><meta charset="utf-8"><style>${BASE}</style></head><body>
  <div class="bar"><b>NK-ERP</b><span>ระบบสมมติสำหรับสาธิต</span><span class="user">staff · สำนักงานใหญ่</span></div>
  <div class="side">${menu.map((m) => `<div class="${m === active ? "on" : ""}">${esc(m)}</div>`).join("")}</div>
  <div class="main">${main}</div>
  ${dialog ? `<div class="shade"></div>${dialog}` : ""}
  <div class="wm">ตัวอย่าง · SAMPLE</div>
  <div class="foot">ภาพหน้าจอจำลอง ข้อมูลสมมติ ไม่ใช่ระบบจริง</div>
</body></html>`;
const dialog = (title, msg, code, warn = false) => `<div class="dlg"><div class="t${warn ? " warn" : ""}">⚠ ${esc(title)}</div><div class="b">${msg}<div class="code">${esc(code)}</div></div><div class="f"><button>ตกลง</button></div></div>`;
const MENU = ["หน้าหลัก", "บัญชีแยกประเภท", "เจ้าหนี้", "ลูกหนี้", "จัดซื้อ", "คลังสินค้า", "ขาย", "บุคคล/เงินเดือน", "รายงาน"];

const SHOTS = {
  "err-period-closed.png": frame(MENU, "เจ้าหนี้", `
    <h1>บันทึกใบแจ้งหนี้ผู้ขาย</h1>
    <div class="form">
      <label>ผู้ขาย</label><div class="v">V009 ขนส่งตัวอย่าง จำกัด</div><label>เลขที่ใบแจ้งหนี้</label><div class="v">TR-6911-088</div>
      <label>วันที่เอกสาร</label><div class="v">28/11/2569</div><label>วันที่ลงบัญชี</label><div class="v">28/11/2569</div>
    </div>
    <table><tr><th>บัญชี</th><th>คำอธิบาย</th><th class="num">จำนวนเงิน</th></tr>
      <tr><td>5310-01</td><td>ค่าขนส่งสินค้า</td><td class="num">8,400.00</td></tr><tr><td>1154-00</td><td>ภาษีซื้อ</td><td class="num">588.00</td></tr></table>`,
    dialog("ไม่สามารถ Post เอกสารได้", "งวดบัญชี <b>11/2569</b> ปิดแล้ว (Period is closed)<br>กรุณาตรวจวันที่ลงบัญชี หรือติดต่อผู้ดูแลงวดบัญชี", "Error GL-1042 · Posting period 2569/11 status = CLOSED")),

  "err-insufficient-stock.png": frame(MENU, "คลังสินค้า", `
    <h1>ใบเบิกสินค้า IS-6912-0217</h1>
    <div class="form">
      <label>คลัง</label><div class="v">WH01 คลังสำนักงานใหญ่</div><label>ผู้เบิก</label><div class="v">ฝ่ายซ่อมบำรุง</div>
      <label>วันที่</label><div class="v">03/12/2569</div><label>อ้างอิง</label><div class="v">งานติดตั้งอาคาร B</div>
    </div>
    <table><tr><th>รหัสสินค้า</th><th>รายการ</th><th class="num">จำนวน</th><th>หน่วย</th></tr>
      <tr><td>EL-201</td><td>สายไฟ VAF 2x2.5 ตร.มม. ม้วน 100 ม.</td><td class="num">4</td><td>ม้วน</td></tr></table>`,
    dialog("สินค้าคงเหลือไม่พอ", "EL-201 คงเหลือที่ <b>WH01</b> = 0 ม้วน ต้องการ 4 ม้วน<br>(Insufficient stock)", "Error IN-2210 · Available qty 0 < requested 4")),

  "err-credit-limit.png": frame(MENU, "ขาย", `
    <h1>ใบสั่งขาย (ร่าง)</h1>
    <div class="form">
      <label>ลูกค้า</label><div class="v">C0142 ร้านวัสดุตัวอย่าง</div><label>เงื่อนไขชำระ</label><div class="v">เครดิต 30 วัน</div>
      <label>วงเงินเครดิต</label><div class="v">500,000.00</div><label>ยอดค้างชำระ</label><div class="v">468,250.00</div>
    </div>
    <table><tr><th>รหัสสินค้า</th><th>รายการ</th><th class="num">จำนวน</th><th class="num">จำนวนเงิน</th></tr>
      <tr><td>CL-101</td><td>น้ำยาถูพื้น 3.8 ลิตร</td><td class="num">200</td><td class="num">39,000.00</td></tr></table>`,
    dialog("ไม่สามารถบันทึกใบสั่งขาย", "ลูกค้าเกินวงเงินเครดิต (Credit limit exceeded)<br>ยอดรวมหลังบันทึก 507,250.00 เกินวงเงิน 500,000.00", "Error SD-3105 · credit check failed", true)),

  "err-access-denied.png": frame(MENU, "จัดซื้อ", `
    <h1>ใบขอซื้อ</h1>
    <div class="form"><label>เมนู</label><div class="v">จัดซื้อ › ใบขอซื้อ › สร้างใหม่</div><label>ผู้ใช้</label><div class="v">staff05</div></div>`,
    dialog("Access denied", "คุณไม่มีสิทธิ์ใช้งานเมนูนี้<br>บทบาทปัจจุบัน: <b>SALES_USER</b>", "Error SY-0403 · role SALES_USER lacks PUR_REQ_CREATE")),
};

// ใบกำกับภาษีที่พิมพ์ออกมาแล้วฟอนต์ไทยหาย (กล่องสี่เหลี่ยม) ทำเป็นภาพกระดาษ
const tofu = (s) => s.replace(/[฀-๿]/g, "□");
SHOTS["err-thai-font.png"] = `<!doctype html><html><head><meta charset="utf-8"><style>${BASE}
  body { background: #c9c3b8; }
  .paper { position: absolute; left: 140px; top: 28px; width: 680px; height: 540px; background: #fdfcf8; box-shadow: 0 6px 24px rgba(0,0,0,.25); padding: 32px 40px; font-family: "Courier New", monospace; font-size: 14px; transform: rotate(-1.2deg); }
  .paper h2 { margin: 0 0 4px; font-size: 20px; letter-spacing: 2px; }
  .paper table { border: 1px solid #999; margin-top: 18px; }
  .paper td, .paper th { border-bottom: 1px solid #ccc; background: transparent; color: #222; font-family: inherit; }
</style></head><body><div class="paper">
  <h2>${tofu("ใบกำกับภาษี")} / TAX INVOICE</h2>
  <div>${tofu("บริษัท นพเก้า อินดัสทรี จำกัด")} (SAMPLE)</div>
  <div>${tofu("เลขประจำตัวผู้เสียภาษี")} 0-9955-00090-90-1</div>
  <div style="margin-top:12px">${tofu("ลูกค้า")}: ${tofu("ร้านวัสดุตัวอย่าง")} &nbsp; ${tofu("เลขที่")}: TX6912-0451</div>
  <table><tr><th>${tofu("รายการ")}</th><th class="num">${tofu("จำนวน")}</th><th class="num">${tofu("จำนวนเงิน")}</th></tr>
    <tr><td>${tofu("น้ำยาถูพื้น")} 3.8 ${tofu("ลิตร")}</td><td class="num">20</td><td class="num">3,900.00</td></tr>
    <tr><td>${tofu("ถุงขยะดำ")} 30x40</td><td class="num">10</td><td class="num">890.00</td></tr>
    <tr><td>${tofu("รวมเงิน")}</td><td></td><td class="num">4,790.00</td></tr></table>
</div><div class="wm">ตัวอย่าง · SAMPLE</div><div class="foot">ภาพจำลองเอกสารที่พิมพ์ผิดฟอนต์ ข้อมูลสมมติ ไม่ใช่ใบกำกับภาษีจริง</div></body></html>`;

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 960, height: 600 }, deviceScaleFactor: 1 });
  for (const [name, html] of Object.entries(SHOTS)) {
    const tmp = path.join(OUT, `.tmp-${name}.html`);
    fs.writeFileSync(tmp, html);
    await page.goto(pathToFileURL(tmp).href);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(OUT, name) });
    fs.unlinkSync(tmp);
    console.log("สร้าง", name);
  }
  await browser.close();
})();
