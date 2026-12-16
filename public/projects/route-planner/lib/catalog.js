// ค่าพื้นฐานของร้านขายส่งสมมติ "นพเก้า ฟู้ดซัพพลาย": คลัง รถ สินค้า และช่วงเวลารับของ (สมมติทั้งหมด)

/** คลังสินค้า (พิกัดย่านบางนา ไม่ได้ชี้ที่อาคารจริง) */
export const DEPOT = { id: "DEPOT", name: "คลังสินค้า นพเก้า ฟู้ดซัพพลาย (บางนา)", lat: 13.6625, lng: 100.656 };

/** รถส่งของ: น้ำหนักที่รับได้ เวลางาน ค่าน้ำมัน+สึกหรอต่อกม. และค่าแรงคนขับต่อชั่วโมง */
export const VEHICLES = [
  { id: "V1", name: "รถ 1", type: "กระบะตู้ทึบ", driver: "สมศักดิ์ ร.", capacityKg: 1100, start: 7 * 60, end: 17 * 60, costPerKm: 5.5, wagePerHour: 95, active: true },
  { id: "V2", name: "รถ 2", type: "กระบะตู้ทึบ", driver: "ประเสริฐ ก.", capacityKg: 1100, start: 7 * 60, end: 17 * 60, costPerKm: 5.5, wagePerHour: 95, active: true },
  { id: "V3", name: "รถ 3", type: "กระบะตู้เย็น", driver: "วีระ จ.", capacityKg: 1000, start: 7 * 60, end: 17 * 60, costPerKm: 6.5, wagePerHour: 95, active: true },
  { id: "V4", name: "รถ 4", type: "รถ 6 ล้อ", driver: "บุญมี ส.", capacityKg: 3000, start: 7 * 60, end: 17 * 60, costPerKm: 9.5, wagePerHour: 110, active: true },
];

/** สินค้า: หน่วยขาย และน้ำหนักต่อหน่วย (กก.) */
export const PRODUCTS = {
  egg: { name: "ไข่ไก่", unit: "แผง", kg: 1.9 },
  oil: { name: "น้ำมันพืช", unit: "ปี๊บ", kg: 17 },
  rice: { name: "ข้าวหอมมะลิ", unit: "ถุง 5 กก.", kg: 5 },
  sugar: { name: "น้ำตาลทราย", unit: "แพ็ค 10 กก.", kg: 10 },
  pork: { name: "หมูสามชั้น", unit: "กก.", kg: 1 },
  chicken: { name: "อกไก่", unit: "กก.", kg: 1 },
  veg: { name: "ผักรวม", unit: "ลัง", kg: 10 },
  milk: { name: "นมสด", unit: "ลัง", kg: 12 },
  coffee: { name: "เมล็ดกาแฟคั่ว", unit: "ถุง 1 กก.", kg: 1 },
  flour: { name: "แป้งสาลี", unit: "ถุง 1 กก.", kg: 1 },
  butter: { name: "เนยจืด", unit: "ลัง", kg: 10 },
  fishsauce: { name: "น้ำปลา", unit: "ลัง", kg: 9 },
  noodle: { name: "เส้นก๋วยเตี๋ยว", unit: "กก.", kg: 1 },
  water: { name: "น้ำดื่ม", unit: "แพ็ค", kg: 7 },
};

/** ช่วงเวลาที่ลูกค้าสะดวกรับของ (ต้องไปถึงภายในช่วงนี้) */
export const WINDOWS = {
  early: { name: "ก่อนร้านเปิด", open: 7 * 60 + 30, close: 10 * 60 },
  morning: { name: "ช่วงเช้า", open: 9 * 60, close: 12 * 60 },
  afternoon: { name: "ช่วงบ่าย", open: 13 * 60, close: 16 * 60 },
  allday: { name: "ทั้งวัน", open: 8 * 60 + 30, close: 16 * 60 + 30 },
};

/** เวลาลงของที่จุดส่ง (นาที): จอด เซ็นรับ ขนของ ตามน้ำหนัก */
export const serviceMinutes = (kg) => Math.round(8 + kg / 25);
