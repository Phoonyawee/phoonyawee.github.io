// เครื่องมือข้อความภาษาไทย (ไม่ใช้ AI): ภาษาไทยไม่เว้นวรรคระหว่างคำ จึงเทียบด้วยกลุ่มตัวอักษรติดกัน (n-gram)
// แทนการตัดคำ ทำงานได้ทั้งไทยและอังกฤษปนกัน เช่น "post ใบแจ้งหนี้ไม่ได้"

const THAI_DIGITS = "๐๑๒๓๔๕๖๗๘๙";
/** ทำให้ข้อความอยู่ในรูปเดียวกัน: ตัวเล็ก, เลขไทยเป็นอารบิก, ตัดวรรณยุกต์/ไม้ไต่คู้ (พิมพ์ผิดบ่อย), ช่องว่างเหลือหนึ่ง */
export function normalize(s) {
  return String(s ?? "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[๐-๙]/g, (d) => String(THAI_DIGITS.indexOf(d)))
    .replace(/[็-์]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** ตัวอักษรติดกัน 3 ตัว (ไม่ข้ามช่องว่าง) + คำภาษาอังกฤษ/ตัวเลขทั้งคำ */
export function grams(s) {
  const out = [];
  for (const w of normalize(s).split(" ")) {
    if (!w) continue;
    if (/^[a-z0-9]+$/.test(w)) { out.push(`w:${w}`); continue; }
    if (w.length < 3) { out.push(w); continue; }
    for (let i = 0; i <= w.length - 3; i++) out.push(w.slice(i, i + 3));
  }
  return out;
}

const counts = (arr) => { const m = new Map(); for (const g of arr) m.set(g, (m.get(g) || 0) + 1); return m; };

/**
 * ดัชนีค้นหาแบบ TF-IDF: กลุ่มตัวอักษรที่เจอในเอกสารน้อย (เช่น "งวดบัญชี") มีน้ำหนักมากกว่าที่เจอทั่วไป (เช่น "ไม่ได้")
 * @param {{id: string, text: string}[]} docs
 */
export function buildIndex(docs) {
  const df = new Map();
  const raw = docs.map((d) => { const c = counts(grams(d.text)); for (const g of c.keys()) df.set(g, (df.get(g) || 0) + 1); return { id: d.id, c }; });
  const idf = (g) => Math.log(1 + docs.length / (df.get(g) || 0.5));
  const vec = (c) => { const v = new Map(); let n = 0; for (const [g, k] of c) { const w = (1 + Math.log(k)) * idf(g); v.set(g, w); n += w * w; } return { v, n: Math.sqrt(n) || 1 }; };
  const items = raw.map((r) => ({ id: r.id, ...vec(r.c) }));
  return {
    /** คืน [{id, score 0-1}] เรียงจากคล้ายมากไปน้อย */
    search(text, { limit = 3, min = 0.08 } = {}) {
      const q = vec(counts(grams(text)));
      return items
        .map((d) => { let dot = 0; for (const [g, w] of q.v) dot += w * (d.v.get(g) || 0); return { id: d.id, score: Math.round((dot / (q.n * d.n)) * 1000) / 1000 }; })
        .filter((r) => r.score >= min)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);
    },
  };
}
