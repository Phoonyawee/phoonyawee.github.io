// เลขประจำตัวผู้เสียภาษี 13 หลัก: หลักสุดท้ายเป็นเลขตรวจสอบ
// สูตร: ผลรวมของหลักที่ 1-12 คูณด้วย 13, 12, ..., 2 แล้ว (11 - ผลรวม mod 11) mod 10 = หลักที่ 13
// ใช้จับกรณีที่ AI อ่านตัวเลขผิดไปหนึ่งหลัก

export const digitsOnly = (s) => String(s ?? "").replace(/\D/g, "");

export function taxIdCheckDigit(first12) {
  const d = digitsOnly(first12);
  if (d.length !== 12) throw new Error("ต้องมี 12 หลัก");
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(d[i]) * (13 - i);
  return (11 - (sum % 11)) % 10;
}

/** true ถ้าเป็นเลข 13 หลักและเลขตรวจสอบถูก */
export function isValidTaxId(id) {
  const d = digitsOnly(id);
  return d.length === 13 && taxIdCheckDigit(d.slice(0, 12)) === Number(d[12]);
}

/** 0105556012345 -> 0-1055-56012-34-5 (รูปแบบที่พิมพ์บนเอกสาร) */
export function formatTaxId(id) {
  const d = digitsOnly(id);
  return d.length === 13 ? `${d[0]}-${d.slice(1, 5)}-${d.slice(5, 10)}-${d.slice(10, 12)}-${d[12]}` : String(id ?? "");
}
