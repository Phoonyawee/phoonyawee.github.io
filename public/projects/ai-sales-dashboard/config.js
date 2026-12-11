// ที่อยู่ของ backend ที่เรียก AI
// - เปิดจาก GitHub Pages: ใช้ backend บน Render
// - เปิดผ่าน npm start (หรือจาก Render เอง): ใช้โดเมนเดียวกับหน้านี้
window.AI_DASHBOARD_CONFIG = {
  apiBase: location.hostname.endsWith("github.io") ? "https://ai-sales-dashboard-wx1o.onrender.com" : "",
};
