// แปลงไฟล์ Excel (sales_data_2026.xlsx) เป็น JSON ที่ทั้ง MCP server และหน้าเว็บใช้ร่วมกัน
// ใช้: npm run import-data -- /path/to/sales_data_2026.xlsx
import ExcelJS from "exceljs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, "../../../public/projects/ai-sales-dashboard/data/sales.json");

const file = process.argv[2];
if (!file) {
  console.error("ใช้: npm run import-data -- <ไฟล์ .xlsx>");
  process.exit(1);
}

const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile(file);

// อ่านชีตเป็น array ของ object โดยใช้แถวแรกเป็นหัวคอลัมน์
function readSheet(name) {
  const ws = wb.getWorksheet(name);
  if (!ws) throw new Error(`ไม่พบชีต "${name}"`);
  const header = ws.getRow(1).values.slice(1).map((v) => String(v).trim());
  const rows = [];
  ws.eachRow((row, i) => {
    if (i === 1) return;
    const values = row.values.slice(1).map((v) => (v && typeof v === "object" && "result" in v ? v.result : v));
    if (values.every((v) => v == null || v === "")) return;
    rows.push(Object.fromEntries(header.map((h, j) => [h, values[j]])));
  });
  return rows;
}
const ymd = (d) => d.toISOString().slice(0, 10);
const num = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`ค่าไม่ใช่ตัวเลข: ${v}`);
  return n;
};

const products = readSheet("สินค้า").map((p) => ({
  name: p["สินค้า"], category: p["หมวดสินค้า"], price: num(p["ราคาต่อหน่วย"]), cost: num(p["ต้นทุนต่อหน่วย"]),
}));
const sales = readSheet("Data");
const targets = readSheet("เป้าหมาย");

// เก็บค่าที่ซ้ำบ่อย (สาขา พนักงาน สินค้า) เป็น index เพื่อให้ไฟล์เล็กลง
const dims = { branch: [], salesperson: [], product: products.map((p) => p.name) };
const idx = (dim, v) => {
  let i = dims[dim].indexOf(v);
  if (i < 0) { dims[dim].push(v); i = dims[dim].length - 1; }
  return i;
};

// ยอดขาย/ต้นทุน ในชีต Data เป็นสูตร บางเซลล์ไม่มีค่าที่คำนวณเก็บไว้
// จึงคำนวณใหม่ด้วยสูตรเดียวกับใน Excel: ยอดขาย = จำนวน×ราคา, ต้นทุน = จำนวน×ต้นทุนต่อหน่วย
// เก็บเลขบิล (INV000123 -> 123) ไว้นับจำนวนบิลแบบไม่ซ้ำ ถูกต้องแม้กรองตามหมวดหรือสินค้า
const costOf = Object.fromEntries(products.map((p) => [p.name, p.cost]));
const rows = sales.map((r) => {
  if (!(r["วันที่"] instanceof Date)) throw new Error(`วันที่ไม่ถูกต้อง: ${r["วันที่"]}`);
  if (!(r["สินค้า"] in costOf)) throw new Error(`ไม่พบสินค้าในชีตสินค้า: ${r["สินค้า"]}`);
  const qty = num(r["จำนวน"]);
  const bill = Number(String(r["เลขบิล"]).replace(/\D/g, ""));
  if (!bill) throw new Error(`เลขบิลไม่ถูกต้อง: ${r["เลขบิล"]}`);
  return [
    ymd(r["วันที่"]), idx("branch", r["สาขา"]), idx("salesperson", r["พนักงานขาย"]), idx("product", r["สินค้า"]),
    qty, qty * num(r["ราคาต่อหน่วย"]), qty * costOf[r["สินค้า"]], bill,
  ];
});

const out = {
  meta: {
    title: "ข้อมูลยอดขายจำลอง ปี 2026",
    source: path.basename(file).replace(/^[0-9a-f]{8}-/, ""),
    note: "ข้อมูลสมมติสำหรับสาธิต",
    generatedAt: new Date().toISOString(),
  },
  columns: ["date", "branch", "salesperson", "product", "quantity", "sales", "cost", "bill"],
  dims,
  products,
  rows,
  targets: targets.map((t) => [ymd(t["เดือน"]).slice(0, 7), idx("branch", t["สาขา"]), num(t["เป้ายอดขาย"])]),
};

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out));
const sum = (i) => rows.reduce((s, r) => s + r[i], 0).toLocaleString();
console.log(`บันทึก ${rows.length.toLocaleString()} แถว -> ${path.relative(process.cwd(), OUT)}`);
console.log(`ยอดขายรวม ${sum(5)} บาท | ต้นทุนรวม ${sum(6)} บาท | จำนวนบิล ${new Set(rows.map((r) => r[7])).size.toLocaleString()}`);
