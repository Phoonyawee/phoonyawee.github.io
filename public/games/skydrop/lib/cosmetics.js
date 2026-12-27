// ของตกแต่งตัวละคร SKYDROP: ปลดล็อกตามดาวสะสมจากภารกิจรายวัน (ดาวไม่ถูกใช้หมด แค่ถึงเกณฑ์ก็ได้)
// ไม่มี DOM ทดสอบด้วย Node ได้

export const LOOKS = {
  shirt: [
    { id: "sun", name: "เหลืองตะวัน", color: 0xffd23f, stars: 0 },
    { id: "sky", name: "ฟ้าใส", color: 0x4fb3ff, stars: 0 },
    { id: "leaf", name: "เขียวใบไม้", color: 0x5cc45a, stars: 0 },
    { id: "coral", name: "ส้มปะการัง", color: 0xff7a59, stars: 3 },
    { id: "grape", name: "ม่วงองุ่น", color: 0x9b5de5, stars: 6 },
    { id: "pink", name: "ชมพูพาสเทล", color: 0xf7a1c4, stars: 10 },
    { id: "navy", name: "กรมท่า", color: 0x2c3e75, stars: 15 },
    { id: "white", name: "ขาวสะอาด", color: 0xf4f4f4, stars: 20 },
    { id: "black", name: "ดำเท่", color: 0x2a2a2e, stars: 30 },
  ],
  hat: [
    { id: "none", name: "ไม่ใส่", stars: 0 },
    { id: "cap", name: "หมวกแก๊ป", stars: 2 },
    { id: "beanie", name: "หมวกไหมพรม", stars: 5 },
    { id: "straw", name: "หมวกสาน", stars: 8 },
    { id: "bandana", name: "ผ้าโพกหัว", stars: 12 },
    { id: "pilot", name: "หมวกนักบิน", stars: 18 },
    { id: "party", name: "หมวกปาร์ตี้", stars: 25 },
    { id: "crown", name: "มงกุฎกระดาษ", stars: 40 },
  ],
  chute: [
    { id: "match", name: "สีเดียวกับเสื้อ", stars: 0 },
    { id: "stripe", name: "ลายทางแดงขาว", stars: 4 },
    { id: "check", name: "ลายตาราง", stars: 9 },
    { id: "rainbow", name: "สายรุ้ง", stars: 14 },
    { id: "stars", name: "ลายดาว", stars: 22 },
    { id: "gold", name: "ทองคำ", stars: 50 },
  ],
};
export const LOOK_KINDS = ["shirt", "hat", "chute"];
export const KIND_NAME = { shirt: "เสื้อ", hat: "หมวก", chute: "ร่ม" };
export const DEFAULT_LOOK = { shirt: "sun", hat: "none", chute: "match" };

export const findLook = (kind, id) => LOOKS[kind].find((o) => o.id === id);
export const isUnlocked = (item, stars) => (stars ?? 0) >= item.stars;

/** ชุดที่เลือกไว้ แต่ถ้ายังไม่ปลดล็อก (หรือข้อมูลเสีย) กลับไปใช้ค่าเริ่มต้น */
export function sanitizeLook(look, stars) {
  const out = {};
  for (const k of LOOK_KINDS) {
    const it = findLook(k, look?.[k]);
    out[k] = it && isUnlocked(it, stars) ? it.id : DEFAULT_LOOK[k];
  }
  return out;
}

/** ของที่เพิ่งปลดล็อกเมื่อดาวเพิ่มจาก before เป็น after */
export function newUnlocks(before, after) {
  const out = [];
  for (const k of LOOK_KINDS) for (const it of LOOKS[k]) if (it.stars > before && it.stars <= after) out.push({ kind: k, ...it });
  return out.sort((a, b) => a.stars - b.stars);
}

/** ชิ้นถัดไปที่จะปลดล็อก (null = ครบแล้ว) */
export function nextUnlock(stars) {
  let best = null;
  for (const k of LOOK_KINDS) for (const it of LOOKS[k]) if (it.stars > stars && (!best || it.stars < best.stars)) best = { kind: k, ...it };
  return best;
}

/** ชุดของบอท: เสื้อสีตามรายการเดิม บางตัวใส่หมวก (ไม่ใส่มงกุฎ ให้เป็นของผู้เล่น) */
export function botLook(rand) {
  const hats = LOOKS.hat.filter((h) => h.id !== "crown" && h.id !== "none");
  return { hat: rand() < 0.4 ? hats[Math.floor(rand() * hats.length)].id : "none", chute: "match" };
}
