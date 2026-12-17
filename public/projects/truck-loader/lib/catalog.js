// สินค้าของร้านขายส่งสมมติ "นพเก้า ฟู้ดซัพพลาย" (ร้านเดียวกับ Route Planner) ที่ใช้เป็นกล่องในเกม
// หน่วยของตาราง 1 ช่อง = 10 ซม. (ปริมาตร 1 ช่อง = 1 ลิตร) น้ำหนัก = ปริมาตร x ความหนาแน่นโดยประมาณ (กก./ลิตร)
// color = ลำดับสีของชุดสี (ใช้คู่กับชื่อและตัวอักษรย่อบนกล่องเสมอ ไม่ใช้สีอย่างเดียว)

export const CELL_CM = 10;

export const PRODUCTS = {
  coffee: { name: "เมล็ดกาแฟคั่ว", short: "กาแฟ", mark: "C", color: 6, density: 0.35 },
  milk: { name: "นมสด", short: "นม", mark: "M", color: 1, density: 0.9 },
  egg: { name: "ไข่ไก่", short: "ไข่", mark: "E", color: 4, density: 0.3 },
  sugar: { name: "น้ำตาลทราย", short: "น้ำตาล", mark: "S", color: 8, density: 0.8 },
  rice: { name: "ข้าวหอมมะลิ", short: "ข้าว", mark: "R", color: 3, density: 0.8 },
  noodle: { name: "เส้นก๋วยเตี๋ยว", short: "เส้น", mark: "N", color: 5, density: 0.4 },
  flour: { name: "แป้งสาลี", short: "แป้ง", mark: "F", color: 7, density: 0.6 },
  veg: { name: "ผักรวม", short: "ผัก", mark: "V", color: 3, density: 0.25 },
  fishsauce: { name: "น้ำปลา", short: "น้ำปลา", mark: "P", color: 2, density: 0.75 },
  water: { name: "น้ำดื่ม", short: "น้ำ", mark: "W", color: 1, density: 0.7 },
  oil: { name: "น้ำมันพืช", short: "น้ำมัน", mark: "O", color: 4, density: 0.85 },
};

/** เลือกสินค้าตามรูปทรงของกล่อง (ไม่ขึ้นกับการวาง): กล่องแบน ยาว ทรงลูกบาศก์ หรือทั่วไป */
export function productFor([a, b, c]) {
  const [s1, s2, s3] = [a, b, c].sort((x, y) => x - y);
  const vol = a * b * c;
  if (vol <= 8) return "coffee";
  if (s3 <= s1 + 1) return vol <= 27 ? "milk" : "egg";
  if (s1 <= 2 && s2 >= 3 && s3 < 2 * s2) return vol <= 24 ? "sugar" : "rice";
  if (s3 >= 2 * s2) return s1 * s2 <= 4 ? "oil" : vol <= 40 ? "noodle" : "flour";
  return vol >= 45 ? "veg" : vol >= 30 ? "fishsauce" : "water";
}

export const weightOf = (box) => Math.round(box.size[0] * box.size[1] * box.size[2] * PRODUCTS[box.product].density);
export const sizeText = (size) => size.map((n) => n * CELL_CM).join("×");
