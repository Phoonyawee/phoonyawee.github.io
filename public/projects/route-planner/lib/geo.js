// ระยะทางและเวลาเดินทาง (ประมาณ): ระยะเส้นตรงบนผิวโลก × ค่าปรับถนน แล้วหารด้วยความเร็วเฉลี่ยตามช่วงเวลา
// ไม่ใช่เส้นทางถนนจริง ไม่รู้สภาพจราจรจริง ใช้ได้ทั้งเบราว์เซอร์และ Node

export const DEFAULT_MODEL = {
  roadFactor: 1.4, // ถนนในเมืองอ้อมกว่าเส้นตรงราว 40%
  speedKmh: 26, // ความเร็วเฉลี่ยในเมือง ช่วงปกติ
  rushKmh: 17, // ช่วงรถติด
  rush: [[7 * 60, 9 * 60 + 30], [16 * 60, 19 * 60]], // นาทีนับจากเที่ยงคืน
};

const R = 6371; // รัศมีโลก (กม.)
const rad = (d) => (d * Math.PI) / 180;

/** ระยะเส้นตรงระหว่างสองพิกัด (กม.) */
export function haversineKm(a, b) {
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** ระยะทางถนนโดยประมาณ (กม.) */
export const roadKm = (a, b, model = DEFAULT_MODEL) => haversineKm(a, b) * model.roadFactor;

/** ความเร็วเฉลี่ยเมื่อออกเดินทางเวลา t (นาทีนับจากเที่ยงคืน) */
export const speedAt = (t, model = DEFAULT_MODEL) => (model.rush.some(([a, b]) => t >= a && t < b) ? model.rushKmh : model.speedKmh);

/** เวลาขับ (นาที) ระยะ km เมื่อออกเวลา t */
export const driveMinutes = (km, t, model = DEFAULT_MODEL) => (km / speedAt(t, model)) * 60;

/** ตารางระยะทาง: แถว/คอลัมน์ 0 = คลัง, i+1 = จุดที่ i */
export function distanceMatrix(depot, points, model = DEFAULT_MODEL) {
  const all = [depot, ...points];
  return all.map((a) => all.map((b) => (a === b ? 0 : roadKm(a, b, model))));
}

/** เวลาแบบ "8:05" จากนาทีนับจากเที่ยงคืน */
export function hhmm(min) {
  if (min == null || !Number.isFinite(min)) return "–";
  const m = Math.round(min);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}
/** "8:05" หรือ "08:05" เป็นนาที (ผิดรูปแบบคืน null) */
export function parseHhmm(s) {
  const m = /^\s*(\d{1,2})[:.](\d{2})\s*$/.exec(String(s ?? ""));
  if (!m) return null;
  const h = Number(m[1]), mm = Number(m[2]);
  return h < 24 && mm < 60 ? h * 60 + mm : null;
}
