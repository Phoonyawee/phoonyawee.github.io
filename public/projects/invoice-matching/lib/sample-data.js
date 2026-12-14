// ข้อมูลตัวอย่าง (สมมติทั้งหมด): ผู้ขาย, ใบสั่งซื้อ (PO), ใบรับสินค้า (GR), ใบแจ้งหนี้ 10 ใบ
// เลขผู้เสียภาษีขึ้นต้น 099 ซึ่งไม่ใช่รหัสจังหวัดจริง จึงไม่ซ้ำกับบริษัทจริง
// ใบแจ้งหนี้แต่ละใบตั้งใจให้เป็นกรณีที่ฝ่ายบัญชีเจอจริง (ดู case)
// ไฟล์ PDF/รูปใน samples/ สร้างจากข้อมูลชุดนี้ด้วย scripts/make-invoices.cjs ตัวเลขบนเอกสารจึงตรงกับที่นี่เสมอ

export const BUYER = {
  name: "บริษัท นพเก้า อินดัสทรี จำกัด",
  taxId: "0995500090901",
  address: "99/9 ถนนตัวอย่าง แขวงสมมติ เขตทดสอบ กรุงเทพฯ 10999",
};

export const VENDORS = [
  { id: "V001", name: "บริษัท ไพรม์ออฟฟิศ ซัพพลาย จำกัด", taxId: "0995500012349", address: "12 ซอยสมมติ 3 ถนนตัวอย่าง กรุงเทพฯ 10999", email: "billing@primeoffice.example" },
  { id: "V002", name: "บริษัท ดิจิทัลเกียร์ เทรดดิ้ง จำกัด", taxId: "0995500043210", address: "45 อาคารทดสอบ ชั้น 7 กรุงเทพฯ 10999", email: "ar@digitalgear.example" },
  { id: "V003", name: "ห้างหุ้นส่วนจำกัด ช่างทองการไฟฟ้า", taxId: "0995500077882", address: "8/1 หมู่ 2 ตำบลสมมติ จังหวัดตัวอย่าง 99999", email: "account@changthong.example" },
  { id: "V004", name: "บริษัท คลีนพลัส เคมีคอล จำกัด", taxId: "0995500024681", address: "300 นิคมอุตสาหกรรมทดสอบ จังหวัดตัวอย่าง 99999", email: "finance@cleanplus.example" },
];

// ใบสั่งซื้อ: รหัสสินค้าเป็นของเรา ชื่อสินค้าบนใบแจ้งหนี้ของผู้ขายจะเขียนต่างไปเล็กน้อย
export const POS = [
  { no: "PO-2569-0090", vendor: "V001", date: "2026-10-20", lines: [
    { code: "OF-101", name: "กระดาษถ่ายเอกสาร A4 80 แกรม", unit: "รีม", qty: 40, price: 115 },
  ] },
  { no: "PO-2569-0101", vendor: "V001", date: "2026-11-02", lines: [
    { code: "OF-101", name: "กระดาษถ่ายเอกสาร A4 80 แกรม", unit: "รีม", qty: 50, price: 115 },
    { code: "OF-214", name: "ปากกาลูกลื่น สีน้ำเงิน (กล่อง 50 ด้าม)", unit: "กล่อง", qty: 20, price: 180 },
    { code: "OF-330", name: "เครื่องเย็บกระดาษ เบอร์ 10", unit: "อัน", qty: 10, price: 250 },
  ] },
  { no: "PO-2569-0102", vendor: "V002", date: "2026-11-03", lines: [
    { code: "IT-501", name: "โน้ตบุ๊ก 14 นิ้ว RAM 16GB SSD 512GB", unit: "เครื่อง", qty: 3, price: 12450 },
    { code: "IT-520", name: "เมาส์ไร้สาย", unit: "อัน", qty: 3, price: 390 },
  ] },
  { no: "PO-2569-0103", vendor: "V003", date: "2026-11-04", lines: [
    { code: "EL-201", name: "สายไฟ VAF 2x2.5 ตร.มม. ม้วน 100 ม.", unit: "ม้วน", qty: 5, price: 1850 },
    { code: "EL-310", name: "เบรกเกอร์ลูกย่อย 1P 20A", unit: "ตัว", qty: 10, price: 420 },
  ] },
  { no: "PO-2569-0104", vendor: "V004", date: "2026-11-05", lines: [
    { code: "CL-101", name: "น้ำยาถูพื้น 3.8 ลิตร", unit: "แกลลอน", qty: 50, price: 165 },
    { code: "CL-150", name: "ถุงขยะดำ 30x40 นิ้ว", unit: "แพ็ค", qty: 30, price: 89 },
  ] },
  { no: "PO-2569-0105", vendor: "V002", date: "2026-11-06", lines: [
    { code: "IT-610", name: "จอมอนิเตอร์ 24 นิ้ว IPS", unit: "เครื่อง", qty: 10, price: 3290 },
  ] },
  { no: "PO-2569-0106", vendor: "V001", date: "2026-11-09", lines: [
    { code: "OF-410", name: "ตลับหมึกเลเซอร์ ดำ รุ่นมาตรฐาน", unit: "ตลับ", qty: 8, price: 2150 },
  ] },
  { no: "PO-2569-0107", vendor: "V004", date: "2026-11-10", lines: [
    { code: "CL-210", name: "สบู่เหลวล้างมือ 3.8 ลิตร", unit: "แกลลอน", qty: 20, price: 210 },
    { code: "CL-230", name: "แอลกอฮอล์เจล 500 มล.", unit: "ขวด", qty: 40, price: 75 },
  ] },
  { no: "PO-2569-0108", vendor: "V003", date: "2026-11-11", lines: [
    { code: "EL-420", name: "หลอดไฟ LED T8 18W", unit: "หลอด", qty: 60, price: 95 },
    { code: "EL-430", name: "รางหลอดไฟ T8 เดี่ยว", unit: "ชุด", qty: 30, price: 180 },
  ] },
];

// ใบรับสินค้า: จำนวนที่รับเข้าคลังจริง
export const RECEIPTS = [
  { no: "GR-2569-0412", po: "PO-2569-0090", date: "2026-10-24", lines: [{ code: "OF-101", qty: 40 }] },
  { no: "GR-2569-0451", po: "PO-2569-0101", date: "2026-11-06", lines: [{ code: "OF-101", qty: 50 }, { code: "OF-214", qty: 20 }, { code: "OF-330", qty: 10 }] },
  { no: "GR-2569-0453", po: "PO-2569-0102", date: "2026-11-07", lines: [{ code: "IT-501", qty: 3 }, { code: "IT-520", qty: 3 }] },
  { no: "GR-2569-0457", po: "PO-2569-0103", date: "2026-11-10", lines: [{ code: "EL-201", qty: 5 }, { code: "EL-310", qty: 10 }] },
  { no: "GR-2569-0460", po: "PO-2569-0104", date: "2026-11-11", lines: [{ code: "CL-101", qty: 40 }, { code: "CL-150", qty: 30 }] }, // น้ำยาถูพื้นมาไม่ครบ
  { no: "GR-2569-0462", po: "PO-2569-0105", date: "2026-11-12", lines: [{ code: "IT-610", qty: 6 }] }, // ส่งของบางส่วน
  { no: "GR-2569-0466", po: "PO-2569-0106", date: "2026-11-13", lines: [{ code: "OF-410", qty: 8 }] },
  { no: "GR-2569-0470", po: "PO-2569-0107", date: "2026-11-14", lines: [{ code: "CL-210", qty: 20 }, { code: "CL-230", qty: 40 }] },
  { no: "GR-2569-0473", po: "PO-2569-0108", date: "2026-11-16", lines: [{ code: "EL-420", qty: 60 }, { code: "EL-430", qty: 30 }] },
];

// ใบแจ้งหนี้ที่อนุมัติไปแล้วก่อนหน้า (ใช้ตรวจใบซ้ำ และจำนวนที่วางบิลไปแล้ว)
export const HISTORY = [
  { vendor: "V001", invoiceNo: "IV-6611-0042", po: "PO-2569-0090", date: "2026-10-28", total: 4922, lines: [{ code: "OF-101", qty: 40 }] },
];

const VAT_RATE = 0.07;
const r2 = (x) => Math.round(x * 100) / 100;
/** สร้างใบแจ้งหนี้จากรายการ คำนวณยอดให้ (ใส่ vat เองได้ถ้าจะทำให้ผิด) */
function inv({ vendor, taxId, vat, ...rest }) {
  const v = VENDORS.find((x) => x.id === vendor);
  const lines = rest.lines.map((l) => ({ ...l, amount: r2(l.qty * l.unitPrice) }));
  const subtotal = r2(lines.reduce((s, l) => s + l.amount, 0));
  const vatAmt = vat ?? r2(subtotal * VAT_RATE);
  return {
    vendorName: v.name, vendorTaxId: taxId ?? v.taxId, vendorAddress: v.address,
    buyerName: BUYER.name, buyerTaxId: BUYER.taxId,
    ...rest, lines, subtotal, vat: vatAmt, total: r2(subtotal + vatAmt),
  };
}

/**
 * ใบแจ้งหนี้ตัวอย่าง: doc = สิ่งที่พิมพ์อยู่บนเอกสาร, extracted = ผลที่บันทึกไว้จากการอ่านเอกสาร (โหมดออฟไลน์)
 * ปกติ extracted = doc ยกเว้นใบที่เป็นรูปถ่าย ซึ่งจำลองว่าอ่านเลขผู้เสียภาษีผิดไปหนึ่งหลัก
 */
const DOCS = [
  { id: "INV-01", file: "inv-01.pdf", case: "ตรงทุกอย่าง", doc: inv({
    vendor: "V001", invoiceNo: "IV-6612-0057", date: "2026-11-08", poNo: "PO-2569-0101", lines: [
      { description: "กระดาษ A4 80g (500 แผ่น/รีม)", unit: "รีม", qty: 50, unitPrice: 115 },
      { description: "ปากกาลูกลื่นน้ำเงิน 0.5 มม. กล่อง 50 ด้าม", unit: "กล่อง", qty: 20, unitPrice: 180 },
      { description: "เครื่องเย็บกระดาษ No.10", unit: "อัน", qty: 10, unitPrice: 250 },
    ] }) },
  { id: "INV-02", file: "inv-02.pdf", case: "ราคาต่างเล็กน้อย อยู่ในเกณฑ์", doc: inv({
    vendor: "V002", invoiceNo: "DG2612-118", date: "2026-11-09", poNo: "PO-2569-0102", lines: [
      { description: "Notebook 14\" 16GB/512GB SSD", unit: "เครื่อง", qty: 3, unitPrice: 12490 },
      { description: "Wireless Mouse เมาส์ไร้สาย", unit: "อัน", qty: 3, unitPrice: 390 },
    ] }) },
  { id: "INV-03", file: "inv-03.pdf", case: "ราคาสูงกว่า PO", doc: inv({
    vendor: "V003", invoiceNo: "CT69-0412", date: "2026-11-12", poNo: "PO-2569-0103", lines: [
      { description: "สายไฟ VAF 2x2.5 sq.mm. (100 เมตร)", unit: "ม้วน", qty: 5, unitPrice: 1950 },
      { description: "เบรกเกอร์ 1P 20A", unit: "ตัว", qty: 10, unitPrice: 420 },
    ] }) },
  { id: "INV-04", file: "inv-04.pdf", case: "วางบิลมากกว่าที่รับจริง", doc: inv({
    vendor: "V004", invoiceNo: "CP-INV-24117", date: "2026-11-12", poNo: "PO-2569-0104", lines: [
      { description: "น้ำยาถูพื้น กลิ่นลาเวนเดอร์ 3.8L", unit: "แกลลอน", qty: 50, unitPrice: 165 },
      { description: "ถุงขยะสีดำ 30x40\"", unit: "แพ็ค", qty: 30, unitPrice: 89 },
    ] }) },
  { id: "INV-05", file: "inv-05.pdf", case: "ส่งของบางส่วน วางบิลถูกต้อง", doc: inv({
    vendor: "V002", invoiceNo: "DG2612-131", date: "2026-11-13", poNo: "PO-2569-0105", lines: [
      { description: "จอมอนิเตอร์ 24\" IPS Full HD", unit: "เครื่อง", qty: 6, unitPrice: 3290 },
    ] }) },
  { id: "INV-06", file: "inv-06.pdf", case: "VAT คำนวณผิด", doc: inv({
    vendor: "V001", invoiceNo: "IV-6612-0063", date: "2026-11-14", poNo: "PO-2569-0106", vat: 1250, lines: [
      { description: "ตลับหมึกเลเซอร์ สีดำ (Standard)", unit: "ตลับ", qty: 8, unitPrice: 2150 },
    ] }) },
  { id: "INV-07", file: "inv-07.pdf", case: "ใบแจ้งหนี้ซ้ำ", doc: inv({
    vendor: "V001", invoiceNo: "IV-6611-0042", date: "2026-10-28", poNo: "PO-2569-0090", lines: [
      { description: "กระดาษ A4 80g (500 แผ่น/รีม)", unit: "รีม", qty: 40, unitPrice: 115 },
    ] }) },
  { id: "INV-08", file: "inv-08.pdf", case: "อ้างเลข PO ที่ไม่มีในระบบ", doc: inv({
    vendor: "V003", invoiceNo: "CT69-0425", date: "2026-11-15", poNo: "PO-2569-0199", lines: [
      { description: "ปลั๊กพ่วง 4 ช่อง 3 เมตร", unit: "อัน", qty: 12, unitPrice: 350 },
    ] }) },
  { id: "INV-09", file: "inv-09.pdf", case: "เลขผู้เสียภาษีไม่ตรงกับผู้ขาย", doc: inv({
    vendor: "V004", taxId: "0995500043210", invoiceNo: "CP-INV-24130", date: "2026-11-16", poNo: "PO-2569-0107", lines: [
      { description: "สบู่เหลวล้างมือ 3.8L", unit: "แกลลอน", qty: 20, unitPrice: 210 },
      { description: "เจลแอลกอฮอล์ 70% 500ml", unit: "ขวด", qty: 40, unitPrice: 75 },
    ] }) },
  { id: "INV-10", file: "inv-10.jpg", case: "รูปถ่ายไม่ชัด", photo: true, doc: inv({
    vendor: "V003", invoiceNo: "CT69-0431", date: "2026-11-18", poNo: "PO-2569-0108", lines: [
      { description: "หลอด LED T8 18W แสงขาว", unit: "หลอด", qty: 60, unitPrice: 95 },
      { description: "รางหลอดเดี่ยว T8", unit: "ชุด", qty: 30, unitPrice: 180 },
    ] }), misread: { vendorTaxId: "0995500077832" } }, // อ่าน 8 เป็น 3 จากรูปที่ไม่ชัด
];

export const SAMPLE_INVOICES = DOCS.map(({ misread, ...d }) => ({ ...d, extracted: { ...structuredClone(d.doc), ...misread } }));

export const sampleMaster = () => structuredClone({ buyer: BUYER, vendors: VENDORS, pos: POS, receipts: RECEIPTS, history: HISTORY });
