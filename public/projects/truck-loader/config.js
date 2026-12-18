// ตั้งค่าการเชื่อม backend (Render) สำหรับคำใบ้โหมด AI
// - บน GitHub Pages: เรียก backend บน Render  - เปิดผ่าน `npm start` ในเครื่อง: เรียก backend ตัวเดียวกับที่เสิร์ฟหน้านี้
// - ปกติคำใบ้คำนวณในเบราว์เซอร์ (ออฟไลน์ ไม่เสียค่า AI) พิมพ์คีย์เวิร์ดในหน้าต่างคำใบ้เพื่อให้ AI เรียบเรียงคำใบ้และตอบคำถาม
// - keywordHash = SHA-256 ของคีย์เวิร์ด (ตัวจริงอยู่ใน DEMO_KEYWORD ของ backend) สร้างด้วย:
//   node projects/ai-sales-dashboard/scripts/keyword-hash.js "คีย์เวิร์ด"
window.AI_DASHBOARD_CONFIG = {
  apiBase: location.hostname.endsWith("github.io") ? "https://ai-sales-dashboard-wx1o.onrender.com" : "",
  keywordHash: "2b0574f8280ad0745c346dff6ded8596c585292b02b3051c72ae00d9f7e35260",
};
