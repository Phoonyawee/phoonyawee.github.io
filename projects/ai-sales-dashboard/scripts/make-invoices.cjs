// สร้างใบแจ้งหนี้ตัวอย่าง (PDF + รูปถ่าย 1 ใบ) จาก public/projects/invoice-matching/lib/sample-data.js
// ใช้ Chromium ของ Playwright พิมพ์ HTML เป็น PDF ภาษาไทยจึงแสดงถูกต้อง
// ทุกใบมีลายน้ำ "ตัวอย่าง · ข้อมูลสมมติ" และบรรทัดท้ายว่าไม่ใช่ใบกำกับภาษีจริง
// รัน: node projects/ai-sales-dashboard/scripts/make-invoices.cjs
const path = require("node:path");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");

const ROOT = path.resolve(__dirname, "../../..");
const APP = path.join(ROOT, "public/projects/invoice-matching");
const OUT = path.join(APP, "samples");
const FONT = (f) => pathToFileURL(path.join(ROOT, "public/projects/opd-dashboard/fonts", f)).href;

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const baht = (x) => Number(x).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty = (x) => Number(x).toLocaleString("en-US");

// แต่ละผู้ขายมีหน้าตาเอกสารต่างกัน เหมือนของจริงที่มาจากหลายบริษัท
const STYLE = {
  V001: { accent: "#1f5fa8", title: "ใบแจ้งหนี้ / ใบกำกับภาษี", sub: "INVOICE / TAX INVOICE", layout: "left" },
  V002: { accent: "#222", title: "ใบกำกับภาษี / ใบแจ้งหนี้", sub: "TAX INVOICE", layout: "band" },
  V003: { accent: "#8a4b0f", title: "ใบส่งของ / ใบกำกับภาษี", sub: "DELIVERY ORDER / TAX INVOICE", layout: "center" },
  V004: { accent: "#0f7a5a", title: "ใบแจ้งหนี้", sub: "INVOICE", layout: "left" },
};

function html(inv, vendorId, taxId, { photo = false } = {}) {
  const d = inv.doc;
  const st = STYLE[vendorId];
  const thDate = (iso) => { const [y, m, dd] = iso.split("-"); return `${dd}/${m}/${Number(y) + 543}`; };
  const tax = (id) => `${id[0]}-${id.slice(1, 5)}-${id.slice(5, 10)}-${id.slice(10, 12)}-${id[12]}`;
  const head = `
    <div class="vendor">
      <div class="vname">${esc(d.vendorName)}</div>
      <div>${esc(d.vendorAddress)}</div>
      <div>เลขประจำตัวผู้เสียภาษี ${tax(taxId)} &nbsp; สำนักงานใหญ่</div>
    </div>
    <div class="doctitle"><div class="t">${st.title}</div><div class="s">${st.sub}</div><div class="s">ต้นฉบับ / ORIGINAL</div></div>`;
  return `<!doctype html><html lang="th"><head><meta charset="utf-8"><style>
    @font-face { font-family: "Noto Sans Thai"; src: url(${FONT("noto-sans-thai-thai.woff2")}) format("woff2"); unicode-range: U+0E01-0E5B, U+200C-200D, U+25CC; }
    @font-face { font-family: "Noto Sans Thai"; src: url(${FONT("noto-sans-thai-latin.woff2")}) format("woff2"); unicode-range: U+0000-00FF, U+2000-206F; }
    @page { size: A4; margin: 14mm 14mm 16mm; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: "Noto Sans Thai", sans-serif; font-size: 11.5px; color: #111; ${photo ? "width: 794px; padding: 40px 48px; background: #fffdf8;" : ""} }
    .head { display: flex; justify-content: space-between; gap: 20px; ${st.layout === "band" ? `background:${st.accent}; color:#fff; padding:12px 14px;` : `border-bottom: 2px solid ${st.accent}; padding-bottom: 10px;`} ${st.layout === "center" ? "flex-direction:column; align-items:center; text-align:center;" : ""} }
    .vname { font-size: 16px; font-weight: 700; ${st.layout === "band" ? "" : `color:${st.accent};`} }
    .doctitle { text-align: right; } .doctitle .t { font-size: 17px; font-weight: 700; } .doctitle .s { font-size: 10px; letter-spacing: .5px; }
    ${st.layout === "center" ? ".doctitle { text-align:center; }" : ""}
    .meta { display: grid; grid-template-columns: 1.4fr 1fr; gap: 14px; margin: 14px 0; }
    .box { border: 1px solid #bbb; padding: 8px 10px; border-radius: 4px; }
    .box b { display: inline-block; min-width: 92px; font-weight: 600; }
    table { width: 100%; border-collapse: collapse; }
    th { background: ${st.layout === "band" ? "#eee" : st.accent}; color: ${st.layout === "band" ? "#111" : "#fff"}; font-weight: 600; padding: 6px; border: 1px solid #999; }
    td { padding: 6px; border: 1px solid #bbb; vertical-align: top; }
    .r { text-align: right; } .c { text-align: center; }
    tbody tr.fill td { height: ${Math.max(40, 220 - d.lines.length * 30)}px; }
    .sum { width: 46%; margin-left: auto; margin-top: -1px; }
    .sum td:first-child { font-weight: 600; } .sum tr.grand td { font-size: 13px; font-weight: 700; background: #f3f3f3; }
    .sign { display: flex; justify-content: space-between; margin-top: 46px; text-align: center; }
    .sign div { width: 40%; border-top: 1px dotted #666; padding-top: 4px; }
    .wm { position: fixed; top: 38%; left: 0; right: 0; text-align: center; transform: rotate(-24deg); font-size: 64px; font-weight: 700; color: rgba(200, 30, 30, .11); pointer-events: none; }
    .note { margin-top: 18px; font-size: 9.5px; color: #a33; text-align: center; }
  </style></head><body>
    <div class="wm">ตัวอย่าง · ข้อมูลสมมติ<br>SAMPLE</div>
    <div class="head">${head}</div>
    <div class="meta">
      <div class="box"><div><b>ลูกค้า</b>${esc(d.buyerName)}</div><div><b>ที่อยู่</b>99/9 ถนนตัวอย่าง แขวงสมมติ เขตทดสอบ กรุงเทพฯ 10999</div><div><b>เลขผู้เสียภาษี</b>${tax(d.buyerTaxId)} สำนักงานใหญ่</div></div>
      <div class="box"><div><b>เลขที่</b>${esc(d.invoiceNo)}</div><div><b>วันที่</b>${thDate(d.date)}</div><div><b>อ้างอิง PO</b>${esc(d.poNo)}</div><div><b>เครดิต</b>30 วัน</div></div>
    </div>
    <table><thead><tr><th style="width:6%">ลำดับ</th><th>รายการ</th><th style="width:10%">จำนวน</th><th style="width:10%">หน่วย</th><th style="width:15%">ราคา/หน่วย</th><th style="width:16%">จำนวนเงิน</th></tr></thead>
    <tbody>${d.lines.map((l, i) => `<tr><td class="c">${i + 1}</td><td>${esc(l.description)}</td><td class="r">${qty(l.qty)}</td><td class="c">${esc(l.unit)}</td><td class="r">${baht(l.unitPrice)}</td><td class="r">${baht(l.amount)}</td></tr>`).join("")}
    <tr class="fill"><td></td><td></td><td></td><td></td><td></td><td></td></tr></tbody></table>
    <table class="sum">
      <tr><td>รวมเงิน</td><td class="r">${baht(d.subtotal)}</td></tr>
      <tr><td>ภาษีมูลค่าเพิ่ม 7%</td><td class="r">${baht(d.vat)}</td></tr>
      <tr class="grand"><td>รวมทั้งสิ้น</td><td class="r">${baht(d.total)}</td></tr>
    </table>
    <div class="sign"><div>ผู้รับสินค้า</div><div>ผู้มีอำนาจลงนาม</div></div>
    <div class="note">เอกสารตัวอย่างสำหรับทดสอบระบบ AI Invoice Matching เท่านั้น ไม่ใช่ใบกำกับภาษีจริง ชื่อบริษัทและเลขทั้งหมดเป็นข้อมูลสมมติ</div>
  </body></html>`;
}

(async () => {
  const { SAMPLE_INVOICES, VENDORS } = await import(pathToFileURL(path.join(APP, "lib/sample-data.js")).href);
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage();
  // ภาพตัวอย่างของ PDF (มือถือหลายรุ่นแสดง PDF ใน iframe ไม่ได้ หน้าเว็บจึงแสดงภาพนี้แทน)
  const shot = await browser.newPage({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: 1.4 });
  await shot.emulateMedia({ media: "print" });
  fs.mkdirSync(path.join(OUT, "preview"), { recursive: true });
  for (const inv of SAMPLE_INVOICES) {
    const vendor = VENDORS.find((v) => v.name === inv.doc.vendorName);
    const file = path.join(OUT, inv.file);
    if (!inv.photo) {
      await page.setContent(html(inv, vendor.id, inv.doc.vendorTaxId), { waitUntil: "networkidle" });
      await page.pdf({ path: file, format: "A4", printBackground: true });
      await shot.setContent(html(inv, vendor.id, inv.doc.vendorTaxId), { waitUntil: "networkidle" });
      const prev = path.join(OUT, "preview", inv.file.replace(/\.pdf$/, ".jpg"));
      await shot.screenshot({ path: prev, type: "jpeg", quality: 74 });
      console.log("wrote", path.relative(ROOT, prev), fs.statSync(prev).size, "bytes");
    } else {
      // รูปถ่ายเอกสาร: วางกระดาษเอียงบนโต๊ะ แสงไม่เท่ากัน เบลอเล็กน้อย แล้วบีบอัด JPEG
      await page.setViewportSize({ width: 794, height: 1123 });
      await page.setContent(html(inv, vendor.id, inv.doc.vendorTaxId, { photo: true }), { waitUntil: "networkidle" });
      const png = await page.screenshot({ fullPage: true });
      await page.setViewportSize({ width: 1000, height: 1300 });
      await page.setContent(`<body style="margin:0;background:radial-gradient(circle at 30% 20%,#9c8f7c,#5d5244);display:grid;place-items:center;height:1300px;overflow:hidden">
        <img src="data:image/png;base64,${png.toString("base64")}" style="width:860px;transform:rotate(-3.2deg) skewX(-1deg);box-shadow:8px 14px 30px rgba(0,0,0,.45);filter:blur(.6px) contrast(.92) brightness(.97) sepia(.12)">
        <div style="position:fixed;inset:0;background:linear-gradient(115deg,rgba(255,255,255,.18),rgba(0,0,0,.18))"></div></body>`, { waitUntil: "load" });
      await page.screenshot({ path: file, type: "jpeg", quality: 62 });
    }
    console.log("wrote", path.relative(ROOT, file), fs.statSync(file).size, "bytes");
  }
  await browser.close();
})();
