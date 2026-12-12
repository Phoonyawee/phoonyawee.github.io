// คำนวณ hash ของคีย์เวิร์ดเปิดโหมด AI สำหรับใส่ใน config.js ของทั้งสองหน้า
// ใช้: node scripts/keyword-hash.js "ลอง AI จริง"   (แล้วตั้ง DEMO_KEYWORD ใน Render เป็นคำเดียวกัน)
import { normalizeKeyword, keywordHash } from "../../../public/projects/ai-sales-dashboard/lib/ai-mode.js";

const word = process.argv.slice(2).join(" ");
if (!word) {
  console.error('ใช้: node scripts/keyword-hash.js "คีย์เวิร์ด"');
  process.exit(1);
}
console.log(`เทียบแบบ: ${normalizeKeyword(word)}`);
console.log(`keywordHash: "${await keywordHash(word)}"`);
