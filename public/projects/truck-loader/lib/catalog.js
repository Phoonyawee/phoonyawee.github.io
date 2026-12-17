// สินค้าของร้านขายส่งสมมติ "นพเก้า ฟู้ดซัพพลาย" (ร้านเดียวกับ Route Planner) ที่ใช้เป็นกล่องในเกม
// หน่วยของตาราง 1 ช่อง = 10 ซม. (ปริมาตร 1 ช่อง = 1 ลิตร) น้ำหนัก = ปริมาตร x ความหนาแน่นโดยประมาณ (กก./ลิตร)
// color = ลำดับสีของชุดสี (ใช้คู่กับชื่อและตัวอักษรย่อบนกล่องเสมอ ไม่ใช้สีอย่างเดียว)

export const CELL_CM = 10;

// kind: dry = ของแห้ง วางได้ทุกท่า · liquid = ของเหลว ต้องตั้งขึ้น ห้ามพลิก · fragile = แตกง่าย ห้ามวางของทับ
export const PRODUCTS = {
  coffee: { name: "เมล็ดกาแฟคั่ว", short: "กาแฟ", mark: "C", color: 6, density: 0.35, kind: "dry" },
  canned: { name: "ของกระป๋อง", short: "กระป๋อง", mark: "K", color: 9, density: 0.9, kind: "dry" },
  sugar: { name: "น้ำตาลทราย", short: "น้ำตาล", mark: "S", color: 8, density: 0.8, kind: "dry" },
  rice: { name: "ข้าวหอมมะลิ", short: "ข้าว", mark: "R", color: 3, density: 0.8, kind: "dry" },
  noodle: { name: "เส้นก๋วยเตี๋ยว", short: "เส้น", mark: "N", color: 5, density: 0.4, kind: "dry" },
  flour: { name: "แป้งสาลี", short: "แป้ง", mark: "F", color: 7, density: 0.6, kind: "dry" },
  snack: { name: "ขนมปี๊บ", short: "ขนม", mark: "B", color: 5, density: 0.15, kind: "dry" },
  veg: { name: "ผักรวม", short: "ผัก", mark: "V", color: 3, density: 0.25, kind: "dry" },
  milk: { name: "นมสด", short: "นม", mark: "M", color: 1, density: 0.9, kind: "liquid" },
  water: { name: "น้ำดื่ม", short: "น้ำ", mark: "W", color: 1, density: 0.7, kind: "liquid" },
  fishsauce: { name: "น้ำปลา", short: "น้ำปลา", mark: "P", color: 2, density: 0.75, kind: "liquid" },
  oil: { name: "น้ำมันพืช", short: "น้ำมัน", mark: "O", color: 4, density: 0.85, kind: "liquid" },
  egg: { name: "ไข่ไก่", short: "ไข่", mark: "E", color: 4, density: 0.3, kind: "fragile" },
  dish: { name: "จานชามเซรามิก", short: "จาน", mark: "D", color: 2, density: 0.5, kind: "fragile" },
};

/** เลือกสินค้าตามรูปทรงของกล่องและชนิด (ไม่ขึ้นกับการวาง): กล่องแบน ยาว ทรงลูกบาศก์ หรือทั่วไป */
export function productFor([a, b, c], kind = "dry") {
  const [s1, s2, s3] = [a, b, c].sort((x, y) => x - y);
  const vol = a * b * c;
  const long = s3 >= 2 * s2;
  if (kind === "fragile") return vol <= 27 ? "egg" : "dish";
  if (kind === "liquid") return long ? "oil" : vol <= 27 ? "milk" : vol >= 45 ? "water" : "fishsauce";
  if (vol <= 8) return "coffee";
  if (s3 <= s1 + 1) return vol <= 27 ? "canned" : "snack";
  if (s1 <= 2 && s2 >= 3 && !long) return vol <= 24 ? "sugar" : "rice";
  if (long) return vol <= 40 ? "noodle" : "flour";
  return "veg";
}

export const weightOf = (box) => Math.round(box.size[0] * box.size[1] * box.size[2] * PRODUCTS[box.product].density);
export const sizeText = (size) => size.map((n) => n * CELL_CM).join("×");
