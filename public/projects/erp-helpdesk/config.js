// ตั้งค่าการเชื่อม backend (Render) สำหรับโหมด AI จริง
// - บน GitHub Pages: เรียก backend บน Render  - เปิดผ่าน `npm start` ในเครื่อง: เรียก backend ตัวเดียวกับที่เสิร์ฟหน้านี้
// - ปกติทำงานแบบออฟไลน์ (ไม่เสียค่า AI) กดป้ายโหมดที่หัวเว็บแล้วพิมพ์คีย์เวิร์ด เพื่อให้ AI คัดแยกเรื่อง (อ่านภาพหน้าจอด้วย) ร่างคำตอบ และร่างบทความคลังความรู้
// - keywordHash = SHA-256 ของคีย์เวิร์ด (ตัวจริงอยู่ใน DEMO_KEYWORD ของ backend) สร้างด้วย:
//   node projects/ai-sales-dashboard/scripts/keyword-hash.js "คีย์เวิร์ด"
window.AI_DASHBOARD_CONFIG = {
  apiBase: location.hostname.endsWith("github.io") ? "https://ai-sales-dashboard-wx1o.onrender.com" : "",
  keywordHash: "2b0574f8280ad0745c346dff6ded8596c585292b02b3051c72ae00d9f7e35260",
};
