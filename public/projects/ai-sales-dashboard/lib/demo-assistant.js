// ผู้ช่วยโหมดเดโม: ตอบคำถามภาษาไทยด้วยกฎ (ไม่เรียก AI ไม่มีค่าใช้จ่าย)
// อ่านคำสำคัญในคำถาม -> เลือก tool และ params แบบเดียวกับที่ AI เลือก -> คำนวณจากข้อมูลจริง -> สร้างคำตอบ + กราฟ
// ผลลัพธ์มีรูปแบบเดียวกับ /api/ask ของ backend: { answer, charts, steps }

const YEAR_TH = 2569; // ข้อมูลเป็นปี 2026 = พ.ศ. 2569
const MONTHS = [
  ["มกราคม", "มกรา", "ม.ค."], ["กุมภาพันธ์", "กุมภา", "ก.พ."], ["มีนาคม", "มีนา", "มี.ค."],
  ["เมษายน", "เมษา", "เม.ย."], ["พฤษภาคม", "พฤษภา", "พ.ค."], ["มิถุนายน", "มิถุนา", "มิ.ย."],
  ["กรกฎาคม", "กรกฎา", "ก.ค."], ["สิงหาคม", "สิงหา", "ส.ค."], ["กันยายน", "กันยา", "ก.ย."],
  ["ตุลาคม", "ตุลา", "ต.ค."], ["พฤศจิกายน", "พฤศจิกา", "พ.ย."], ["ธันวาคม", "ธันวา", "ธ.ค."],
];
const METRIC_WORDS = [ // ตรวจตามลำดับนี้ (คำที่เจาะจงกว่ามาก่อน)
  ["margin_pct", ["อัตรากำไร", "margin", "มาร์จิ้น", "%กำไร", "เปอร์เซ็นต์กำไร", "กำไรกี่%", "กำไรกี่เปอร์เซ็นต์"]],
  ["avg_bill", ["ต่อบิล", "ขนาดบิล", "basketsize", "ticketsize"]],
  ["cost", ["ต้นทุน"]],
  ["profit", ["กำไร"]],
  ["bills", ["จำนวนบิล", "กี่บิล", "บิล", "ออเดอร์", "order", "คำสั่งซื้อ", "ลูกค้ากี่"]],
  ["quantity", ["จำนวนชิ้น", "กี่ชิ้น", "ชิ้น", "กี่เครื่อง", "กี่ตัว", "ปริมาณ", "จำนวนที่ขาย", "ขายได้กี่"]],
  ["sales", ["ยอดขาย", "รายได้", "ยอด", "ขาย", "revenue", "sales"]],
];
const METRIC_NAME = {
  sales: "ยอดขาย", cost: "ต้นทุน", profit: "กำไรขั้นต้น", margin_pct: "อัตรากำไรขั้นต้น",
  quantity: "จำนวนชิ้นที่ขาย", bills: "จำนวนบิล", avg_bill: "ยอดเฉลี่ยต่อบิล",
};
const SUMMABLE = new Set(["sales", "cost", "profit", "quantity"]); // หาสัดส่วนของทั้งหมดได้
const DIM_NAME = {
  month: "เดือน", quarter: "ไตรมาส", weekday: "วัน", branch: "สาขา",
  category: "หมวดสินค้า", product: "สินค้า", salesperson: "พนักงานขาย",
};
const BRANCH_ALIASES = { "บางนา": "กรุงเทพฯ (บางนา)", "กรุงเทพ": "กรุงเทพฯ (บางนา)", "กทม": "กรุงเทพฯ (บางนา)", "แปดริ้ว": "ฉะเชิงเทรา" };
const CATEGORY_ALIASES = {
  "คอมพิวเตอร์": "คอมพิวเตอร์", "คอมพ์": "คอมพิวเตอร์", "คอม": "คอมพิวเตอร์", "computer": "คอมพิวเตอร์",
  "มือถือ": "มือถือ", "โทรศัพท์": "มือถือ", "mobile": "มือถือ",
  "อุปกรณ์เสริม": "อุปกรณ์เสริม", "แอคเซสซอรี่": "อุปกรณ์เสริม", "accessor": "อุปกรณ์เสริม",
  "เน็ตเวิร์ก": "เน็ตเวิร์ก", "เน็ตเวิร์ค": "เน็ตเวิร์ก", "network": "เน็ตเวิร์ก", "อุปกรณ์เครือข่าย": "เน็ตเวิร์ก",
};
// คำเรียกสินค้าแบบสั้น -> ชื่อเต็ม (บางคำครอบคลุมหลายรุ่น)
const PRODUCT_ALIASES = {
  "โน้ตบุ๊กoffice": ['โน้ตบุ๊ก Office 14"'], "office": ['โน้ตบุ๊ก Office 14"'],
  "โน้ตบุ๊กgaming": ['โน้ตบุ๊ก Gaming 15"'], "gaming": ['โน้ตบุ๊ก Gaming 15"'], "เกมมิ่ง": ['โน้ตบุ๊ก Gaming 15"'],
  "โน้ตบุ๊ก": ['โน้ตบุ๊ก Office 14"', 'โน้ตบุ๊ก Gaming 15"'], "โน๊ตบุ๊ค": ['โน้ตบุ๊ก Office 14"', 'โน้ตบุ๊ก Gaming 15"'],
  "notebook": ['โน้ตบุ๊ก Office 14"', 'โน้ตบุ๊ก Gaming 15"'], "laptop": ['โน้ตบุ๊ก Office 14"', 'โน้ตบุ๊ก Gaming 15"'],
  "คอมพิวเตอร์ตั้งโต๊ะ": ["คอมพิวเตอร์ตั้งโต๊ะ"], "คอมตั้งโต๊ะ": ["คอมพิวเตอร์ตั้งโต๊ะ"], "พีซี": ["คอมพิวเตอร์ตั้งโต๊ะ"], "desktop": ["คอมพิวเตอร์ตั้งโต๊ะ"],
  "จอมอนิเตอร์": ['จอมอนิเตอร์ 24"'], "มอนิเตอร์": ['จอมอนิเตอร์ 24"'], "monitor": ['จอมอนิเตอร์ 24"'], "จอคอม": ['จอมอนิเตอร์ 24"'],
  "รุ่นท็อป": ["สมาร์ทโฟนรุ่นท็อป"], "รุ่นกลาง": ["สมาร์ทโฟนรุ่นกลาง"],
  "สมาร์ทโฟน": ["สมาร์ทโฟนรุ่นกลาง", "สมาร์ทโฟนรุ่นท็อป"], "smartphone": ["สมาร์ทโฟนรุ่นกลาง", "สมาร์ทโฟนรุ่นท็อป"],
  "แท็บเล็ต": ['แท็บเล็ต 10"'], "แทบเล็ต": ['แท็บเล็ต 10"'], "tablet": ['แท็บเล็ต 10"'], "ไอแพด": ['แท็บเล็ต 10"'],
  "เมาส์": ["เมาส์ไร้สาย"], "เม้าส์": ["เมาส์ไร้สาย"], "mouse": ["เมาส์ไร้สาย"],
  "คีย์บอร์ด": ["คีย์บอร์ดเมคานิคอล"], "keyboard": ["คีย์บอร์ดเมคานิคอล"],
  "หูฟัง": ["หูฟังบลูทูธ"], "headphone": ["หูฟังบลูทูธ"],
  "พาวเวอร์แบงก์": ["พาวเวอร์แบงก์ 20000mAh"], "พาวเวอร์แบงค์": ["พาวเวอร์แบงก์ 20000mAh"], "powerbank": ["พาวเวอร์แบงก์ 20000mAh"],
  "เราเตอร์": ["เราเตอร์ Wi-Fi 6"], "router": ["เราเตอร์ Wi-Fi 6"], "wifi": ["เราเตอร์ Wi-Fi 6"],
  "สวิตช์": ["สวิตช์ 8 พอร์ต"], "สวิทช์": ["สวิตช์ 8 พอร์ต"], "switch": ["สวิตช์ 8 พอร์ต"],
};
const OTHER_PLACES = ["เชียงใหม่", "ภูเก็ต", "ขอนแก่น", "โคราช", "นครราชสีมา", "หาดใหญ่", "สงขลา", "อยุธยา", "นนทบุรี", "ปทุมธานี", "พัทยา", "อุดรธานี", "เชียงราย", "สุราษฎร์", "พิษณุโลก"];

// คำที่ชี้กลับไปยังสิ่งที่เพิ่งตอบ
// "สินค้านั้น" ชี้ไปที่สินค้า, "สิ่งนั้น/ตัวนั้น/มัน" ชี้ไปที่สิ่งที่เพิ่งตอบล่าสุด
const REF_WORDS = /(สินค้า|ตัว|อัน|รุ่น|สาขา|คน|หมวด|พนักงาน|สิ่ง|ของ|ชิ้น|รายการ)(?:นั้น|นี้|ดังกล่าว|เดียวกัน|ที่ว่า)|ดังกล่าว|ข้างต้น|มัน/;
// ชี้กลับไปยัง "ทั้งชุด" ที่เพิ่งตอบ เช่น "สินค้าเหล่านี้", "พวกนี้", "ทั้งสามตัว"
const PLURAL_REF = /(สินค้า|ตัว|อัน|รุ่น|สาขา|คน|หมวด|พนักงาน|ของ|รายการ)?(?:เหล่านี้|เหล่านั้น|พวกนี้|พวกนั้น|ทั้งหมดนี้|ทั้งหมดนั้น|ทั้ง(?:\d|สอง|สาม|สี่|ห้า)(?:ตัว|อัน|อย่าง|รายการ|สาขา|คน)?)/;
const THAI_NUM = { "หนึ่ง": 1, "สอง": 2, "สาม": 3, "สี่": 4, "ห้า": 5, "หก": 6, "เจ็ด": 7, "แปด": 8, "เก้า": 9, "สิบ": 10 };
const NUM = "(\\d+|หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ)";
const toNum = (x) => (x == null ? null : THAI_NUM[x] ?? Number(x));
const REF_DIM = { "สินค้า": "product", "รุ่น": "product", "สาขา": "branch", "คน": "salesperson", "พนักงาน": "salesperson", "หมวด": "category" };
// คำที่บอกว่าเป็นคำถาม ใช้แยกคำถามซ้อน "A และ B"
const ASK_WORDS = /ไหน|ใคร|อะไร|เท่าไหร่|เท่าไร|กี่|อันดับ|top|ท็อป|ที่สุด|สุด|ขายดี|แนวโน้ม|สัดส่วน|เป้า|อย่างไร|ยังไง|ไหม|มั้ย/;
const norm = (s) => String(s).toLowerCase().replace(/[\s"'“”]+/g, "");
const has = (q, words) => words.some((w) => q.includes(w));
const pad = (n) => String(n).padStart(2, "0");
const shortLabel = (l) => String(l).replace(/ \d{2}$/, ""); // "ม.ค. 69" -> "ม.ค."
const nf = (v, d = 0) => Number(v).toLocaleString("th-TH", { maximumFractionDigits: d });

function fmt(metric, v) {
  if (metric === "margin_pct") return `${nf(v, 1)}%`;
  if (metric === "quantity") return `${nf(v)} ชิ้น`;
  if (metric === "bills") return `${nf(v)} บิล`;
  return `${nf(Math.round(v))} บาท`;
}
const pct = (part, whole) => (whole ? nf((part / whole) * 100, 1) : "0");

export function createDemoAssistant(db) {
  const info = db.info();
  const productByNorm = Object.fromEntries(info.products.map((p) => [norm(p.name), p.name]));
  const firstNames = Object.fromEntries(info.salespeople.map((n) => [norm(n.split(" ")[0]), n]));
  const fullNames = Object.fromEntries(info.salespeople.map((n) => [norm(n), n]));

  /** แยกความหมายของคำถาม */
  // ctx = { refs: {dim: value} สิ่งที่เคยตอบไป, last: มิติของคำตอบล่าสุด, inherit: ตัวกรองของคำถามย่อยก่อนหน้า, continued }
  function parse(question, ctx = {}) {
    let q = norm(question);
    const f = {};
    const take = (dim, value) => { (f[dim] ||= []).includes(value) || f[dim].push(value); };
    // ตัดคำที่จับได้แล้วออก กันจับซ้ำ (เช่น "คอม" ใน "คอมพิวเตอร์ตั้งโต๊ะ")
    const cut = (word) => { q = q.split(word).join(" "); };

    // สินค้า (ชื่อเต็มก่อน แล้วคำเรียกสั้น เรียงจากคำยาวไปสั้น)
    for (const [n, name] of Object.entries(productByNorm)) if (q.includes(n)) { take("product", name); cut(n); }
    for (const alias of Object.keys(PRODUCT_ALIASES).sort((a, b) => b.length - a.length)) {
      if (q.includes(alias)) { PRODUCT_ALIASES[alias].forEach((p) => take("product", p)); cut(alias); }
    }
    for (const alias of Object.keys(CATEGORY_ALIASES).sort((a, b) => b.length - a.length)) {
      if (q.includes(alias) && !(alias === "คอม" && /คอมมิช|คอมเม้น/.test(q))) { take("category", CATEGORY_ALIASES[alias]); cut(alias); }
    }
    for (const b of info.branches) if (q.includes(norm(b))) { take("branch", b); cut(norm(b)); }
    for (const [alias, b] of Object.entries(BRANCH_ALIASES)) if (q.includes(alias)) { take("branch", b); cut(alias); }
    for (const [n, full] of Object.entries(fullNames)) if (q.includes(n)) { take("salesperson", full); cut(n); }
    for (const [n, full] of Object.entries(firstNames)) if (q.includes(n)) { take("salesperson", full); cut(n); }

    // ช่วงเวลา
    const months = [];
    MONTHS.forEach((names, i) => {
      for (const w of names) if (q.includes(norm(w))) { months.push(i + 1); cut(norm(w)); break; }
    });
    const quarters = [...q.matchAll(/(?:ไตรมาส(?:ที่)?|q)([1-4])/g)].map((m) => Number(m[1]));
    let from = null, to = null;
    if (quarters.length) { from = (Math.min(...quarters) - 1) * 3 + 1; to = Math.max(...quarters) * 3; }
    if (months.length) { from = Math.min(...months, from ?? 13); to = Math.max(...months, to ?? 0); }
    if (/ครึ่ง(ปี)?แรก/.test(q)) { from = 1; to = 6; }
    if (/ครึ่ง(ปี)?หลัง/.test(q)) { from = 7; to = 12; }
    if (from) { f.month_from = `2026-${pad(from)}`; f.month_to = `2026-${pad(to)}`; }

    // อ้างถึงคำตอบก่อนหน้า เช่น "สินค้านั้น", "ตัวนั้น", "คนนี้", "สาขาดังกล่าว"
    // หรือคำถามย่อยที่ขึ้นต้นด้วยกริยาเลย เช่น "...และขายดีที่สาขาไหน" (ประธานคือสิ่งที่เพิ่งตอบ)
    const refs = ctx.refs || {};
    const sets = ctx.sets || {};
    const fromRef = new Set();
    const pm = q.match(PLURAL_REF);
    if (pm) {
      const dim = pm[1] && sets[REF_DIM[pm[1]]] ? REF_DIM[pm[1]] : ctx.lastSet;
      if (dim && sets[dim] && !f[dim]) { sets[dim].forEach((v) => take(dim, v)); fromRef.add(dim); }
      cut(pm[0]);
    }
    const m = fromRef.size ? null : q.match(REF_WORDS);
    let refDim = null;
    if (m) refDim = REF_DIM[m[1]] && refs[REF_DIM[m[1]]] ? REF_DIM[m[1]] : ctx.last; // "สินค้านั้น" = สินค้าที่เพิ่งตอบ, "ตัวนั้น" = สิ่งล่าสุด
    else if (ctx.continued && /^(?:ขาย|ทำ|มี|ได้|กำไร|อยู่|เป็น)/.test(q)) refDim = ctx.last;
    if (refDim && refs[refDim] && !f[refDim]) take(refDim, refs[refDim]);
    // ขอบเขตที่พูดไว้ในคำถามย่อยก่อนหน้า (ช่วงเวลา สาขา หมวด) ใช้ต่อถ้าคำถามนี้ไม่ได้ระบุเอง
    const inherited = new Set();
    const prev = ctx.inherit || {};
    for (const k of ["branch", "category"]) if (prev[k] && !f[k]) { f[k] = prev[k]; inherited.add(k); }
    if (prev.month_from && !f.month_from) { f.month_from = prev.month_from; f.month_to = prev.month_to; inherited.add("month"); }

    // ตัวชี้วัด
    let metric = "sales", metricFound = false;
    for (const [m, words] of METRIC_WORDS) if (has(q, words)) { metric = m; metricFound = true; break; }

    // มิติที่ใช้จัดกลุ่ม
    const group = new Set();
    if (/ไตรมาส(ไหน|ใด|อะไร)|รายไตรมาส|แต่ละไตรมาส|ทุกไตรมาส|ตามไตรมาส/.test(q) || (q.includes("ไตรมาส") && !quarters.length)) group.add("quarter");
    if (/เดือน(ไหน|ใด|อะไร)|รายเดือน|แต่ละเดือน|ทุกเดือน|ตามเดือน/.test(q) || (/เดือน/.test(q) && !months.length && !from)) group.add("month");
    if (/วัน(ไหน|ใด|อะไร)|วันในสัปดาห์|รายวัน|แต่ละวัน|วันจันทร์|วันอังคาร|วันพุธ|วันพฤหัส|วันศุกร์|วันเสาร์|วันอาทิตย์|วันหยุด|เสาร์อาทิตย์/.test(q)) group.add("weekday");
    if (/สาขา(ไหน|ใด|อะไร)|แต่ละสาขา|ทุกสาขา|รายสาขา|ตามสาขา|สาขาที่/.test(q) || (q.includes("สาขา") && !f.branch)) group.add("branch");
    if (/หมวด|ประเภท|กลุ่มสินค้า|category/.test(q) && !(f.category?.length === 1)) group.add("category");
    if (/พนักงาน|เซลล์|คนขาย|ใคร|คนไหน|sales?person/.test(q) && !(f.salesperson?.length === 1)) group.add("salesperson");
    if ((/สินค้า(?!.*หมวด)|ตัวไหน|รุ่นไหน|ชิ้นไหน|อะไรขายดี|ขายดีอะไร|ไอเทม|product/.test(q) && !q.includes("หมวดสินค้า")) && !(f.product?.length === 1)) group.add("product");
    // เปรียบเทียบสิ่งเดียวกันหลายตัว เช่น "มือถือกับคอมพิวเตอร์" -> จัดกลุ่มตามมิตินั้น
    for (const d of ["category", "branch", "product", "salesperson"]) if (f[d]?.length >= 2) group.add(d);
    for (const d of fromRef) group.delete(d); // "ใครขายสินค้าเหล่านี้ได้มากสุด" = กรองตามชุดนั้น ไม่ได้ถามแยกตามสินค้า
    for (const d of group) if (inherited.has(d)) delete f[d]; // ถามแยกตามมิตินั้นเอง ไม่ต้องกรองตามของเดิม
    if (inherited.has("month") && (group.has("month") || group.has("quarter"))) { delete f.month_from; delete f.month_to; }

    const intent = {
      target: /เป้า|target/.test(q),
      share: /สัดส่วน|กี่เปอร์เซ็นต์|กี่%|ส่วนแบ่ง|share|แบ่งเป็น/.test(q),
      bottom: /น้อยที่สุด|ต่ำที่สุด|ต่ำสุด|น้อยสุด|แย่ที่สุด|แย่สุด|ขายไม่ดี|ขายไม่ออก|ขายยาก|ท้ายสุด|ต่ำกว่า/.test(q),
      top: /มากที่สุด|สูงที่สุด|สูงสุด|มากสุด|ดีที่สุด|ดีสุด|ขายดี|เยอะที่สุด|เยอะสุด|เก่ง|อันดับ|top|ท็อป|เยอะ|ยอดนิยม|นิยม|ฮิต/.test(q),
      howMuch: /เท่าไหร่|เท่าไร|แค่ไหน|กี่(?:บาท|เครื่อง|ชิ้น|ตัว|บิล)|ได้เท่า|รวมกี่|ทั้งหมดกี่/.test(q),
      trend: /แนวโน้ม|เทรนด์|trend|เติบโต|โต|เปลี่ยนแปลง|ตลอดปี|เป็นอย่างไร|ยังไง/.test(q),
    };
    const limitMatch = q.match(new RegExp(`(?:top|ท็อป)${NUM}|${NUM}อันดับ|อันดับ(?:แรก)?${NUM}`));
    const limit = limitMatch ? toNum(limitMatch[1] || limitMatch[2] || limitMatch[3]) : null;

    return {
      q, filters: f, metric, metricFound, group: [...group], intent, limit, fromRef: [...fromRef],
      greeting: /^(สวัสดี|หวัดดี|hello|hi)/.test(q),
      thanks: /^(ขอบคุณ|ขอบใจ|thank)/.test(q),
      otherYear: /2025|2568|2027|2570|ปีที่แล้ว|ปีก่อน|ปีหน้า|เดือนหน้า|พยากรณ์|คาดการณ์|forecast|อนาคต/.test(q),
      otherPlace: OTHER_PLACES.find((p) => q.includes(p)),
    };
  }

  // ---------- ข้อความประกอบ ----------
  function scopeText(f) {
    const parts = [];
    if (f.branch) parts.push(f.branch.map((b) => `สาขา${b}`).join(" และ "));
    if (f.category) parts.push(f.category.map((c) => `หมวด${c}`).join(" และ "));
    if (f.product) parts.push(f.product.length > 2 ? `${f.product.length} สินค้า (${f.product.join(", ")})` : f.product.join(" และ "));
    if (f.salesperson) parts.push(`ของ${f.salesperson.join(" และ ")}`);
    return parts.join(" ");
  }
  function periodText(f) {
    if (!f.month_from) return `ทั้งปี ${YEAR_TH}`;
    const a = Number(f.month_from.slice(5)), b = Number(f.month_to.slice(5));
    if (a === b) return `เดือน${MONTHS[a - 1][0]} ${YEAR_TH}`;
    if ((a - 1) % 3 === 0 && b === a + 2) return `ไตรมาส ${(a + 2) / 3}/${YEAR_TH}`;
    if (a === 1 && b === 6) return `ครึ่งปีแรก ${YEAR_TH}`;
    if (a === 7 && b === 12) return `ครึ่งปีหลัง ${YEAR_TH}`;
    return `${MONTHS[a - 1][2]}–${MONTHS[b - 1][2]} ${YEAR_TH}`;
  }
  const scopeAll = (f) => [scopeText(f), periodText(f)].filter(Boolean).join(" ");
  const itemName = (dim, label) => (dim === "weekday" ? `วัน${label}` : dim === "month" ? MONTHS.findIndex((m) => m[2] === shortLabel(label)) >= 0 ? MONTHS[MONTHS.findIndex((m) => m[2] === shortLabel(label))][0] : label : label);

  // สรุปแนวโน้มตามกฎ: ใช้ "ต่อเนื่อง" เฉพาะเมื่อทุกช่วงไปทางเดียวกัน
  function trendSentence(dim, labels, values, metric) {
    if (values.length < 3) return "";
    const unit = DIM_NAME[dim];
    const downs = [], ups = [];
    for (let i = 1; i < values.length; i++) (values[i] < values[i - 1] ? downs : ups).push(shortLabel(labels[i]));
    const first = values[0], last = values.at(-1);
    const change = first ? ((last - first) / first) * 100 : 0;
    const span = `จาก ${fmt(metric, first)} (${shortLabel(labels[0])}) เป็น ${fmt(metric, last)} (${shortLabel(labels.at(-1))})`;
    if (!downs.length) return `${METRIC_NAME[metric]}เพิ่มขึ้นต่อเนื่องทุก${unit} ${span}`;
    if (!ups.length) return `${METRIC_NAME[metric]}ลดลงต่อเนื่องทุก${unit} ${span}`;
    const dir = last >= first ? "เพิ่มขึ้น" : "ลดลง";
    const against = last >= first ? downs : ups;
    const againstWord = last >= first ? "ลดลง" : "เพิ่มขึ้น";
    const pctText = metric === "margin_pct" ? "" : ` (${change >= 0 ? "+" : ""}${nf(change, 1)}%)`;
    return `แนวโน้มโดยรวม${dir} ${span}${pctText} แม้ ${against.join(", ")} จะ${againstWord}จาก${unit}ก่อนหน้า`;
  }

  // ---------- สร้างคำตอบ ----------
  function respondOne(p) {
    const steps = [];
    const charts = [];
    const run = (tool, params) => {
      steps.push({ tool, input: params });
      return tool === "compare_to_target" ? db.compareToTarget(params) : db.query(params);
    };
    const chart = (type, title, source, params, data) => {
      steps.push({ tool: "render_chart", input: { chart_type: type, title, source, params } });
      charts.push({ type, title, labels: data.labels, series: data.series, metric_label: data.metric_label || "ยอดขาย (บาท)" });
    };
    const f = p.filters;
    const filters = Object.keys(f).length ? f : undefined;

    if (p.thanks) return { answer: "ยินดีครับ ถามเพิ่มได้เรื่อยๆ เลย", charts, steps, matched: true };
    if (p.greeting) {
      return { answer: "สวัสดีครับ ลองถามเรื่องยอดขาย กำไร สาขา สินค้า พนักงาน หรือเป้ายอดขายปี 2569 ได้เลย เช่น \"สาขาไหนขายดีที่สุด\" หรือ \"แนวโน้มยอดขายรายเดือนของหมวดมือถือ\"", charts, steps, matched: true };
    }
    if (p.otherPlace) {
      return { answer: `ไม่มีข้อมูลสาขา${p.otherPlace}ครับ ข้อมูลชุดนี้มี 4 สาขา: ${info.branches.join(", ")}`, charts, steps, matched: true };
    }
    if (p.otherYear) {
      return { answer: `ข้อมูลชุดนี้มีเฉพาะปี ${YEAR_TH} (ม.ค.–ธ.ค.) จึงตอบเรื่องปีอื่นหรือคาดการณ์อนาคตไม่ได้ครับ ลองถามแนวโน้มภายในปี ${YEAR_TH} แทนได้`, charts, steps, matched: true };
    }

    // 1) เทียบเป้า (เป้ามีเฉพาะระดับสาขา x เดือน)
    if (p.intent.target) {
      const byBranch = p.group.includes("branch") || !p.group.includes("month");
      const params = { group_by: byBranch ? "branch" : "month", ...(f.branch && { branch: f.branch }), ...(f.month_from && { month_from: f.month_from, month_to: f.month_to }) };
      const d = run("compare_to_target", params);
      const [actual, target] = d.series.map((s) => s.values);
      const ach = d.achievement_pct;
      const order = ach.map((a, i) => i).sort((a, b) => ach[b] - ach[a]);
      const hit = order.filter((i) => ach[i] >= 100);
      const totalA = actual.reduce((s, x) => s + x, 0), totalT = target.reduce((s, x) => s + x, 0);
      const name = (i) => (byBranch ? d.labels[i] : itemName("month", d.labels[i]));
      let text = `${[f.branch && f.branch.map((b) => `สาขา${b}`).join(", "), periodText(f)].filter(Boolean).join(" ")} ยอดขายรวม ${fmt("sales", totalA)} เทียบเป้า ${fmt("sales", totalT)} ทำได้ **${nf((totalA / totalT) * 100, 1)}%** ของเป้า`;
      if (d.labels.length > 1) {
        text += `\n\n${byBranch ? "สาขา" : "เดือน"}ที่ทำได้ตามเป้ามากที่สุดคือ **${name(order[0])}** (${nf(ach[order[0]], 1)}%) ส่วนน้อยที่สุดคือ ${name(order.at(-1))} (${nf(ach[order.at(-1)], 1)}%)`;
        text += hit.length === d.labels.length ? ` ทุก${byBranch ? "สาขา" : "เดือน"}ทำได้ถึงเป้า`
          : ` มี ${hit.length} จาก ${d.labels.length} ${byBranch ? "สาขา" : "เดือน"}ที่ถึงเป้า ที่ยังไม่ถึงคือ ${order.filter((i) => ach[i] < 100).map(name).join(", ")}`;
      }
      if (f.category || f.product || f.salesperson) text += "\n\n(เป้ายอดขายกำหนดไว้ระดับสาขาเท่านั้น จึงไม่ได้กรองตามหมวด สินค้า หรือพนักงาน)";
      chart(byBranch ? "bar" : "line", `ยอดขายจริงเทียบเป้า ${byBranch ? "ตามสาขา" : "รายเดือน"} ${periodText(f)}`, "compare_to_target", params, d);
      return { answer: text, charts, steps, matched: true };
    }

    const time = p.group.find((g) => ["month", "quarter", "weekday"].includes(g));
    const entity = p.group.find((g) => ["branch", "category", "product", "salesperson"].includes(g));
    const metric = p.metric;
    const mName = METRIC_NAME[metric];

    // 2) ตามเวลา (อาจแยกหลายชุดตามสาขา/หมวด)
    if (time && !(p.intent.share && entity)) {
      const splitOk = entity && (entity === "branch" || entity === "category" || (f[entity]?.length >= 2 && f[entity].length <= 6));
      const params = { metric, group_by: time, ...(splitOk && { split_by: entity }), ...(filters && { filters }) };
      const d = run("query_sales", params);
      const type = time === "month" ? "line" : "bar";
      const title = `${mName}ราย${DIM_NAME[time]}${splitOk ? `แยกตาม${DIM_NAME[entity]}` : ""} ${scopeAll(f)}`.trim();
      let text;
      if (!splitOk) {
        const v = d.series[0].values;
        const iMax = v.indexOf(Math.max(...v)), iMin = v.indexOf(Math.min(...v));
        const lead = `${scopeAll(f)} ${DIM_NAME[time]}ที่มี${mName}สูงสุดคือ **${itemName(time, d.labels[iMax])}** ที่ ${fmt(metric, v[iMax])} ส่วนต่ำสุดคือ ${itemName(time, d.labels[iMin])} ${fmt(metric, v[iMin])}`;
        const leadBottom = `${scopeAll(f)} ${DIM_NAME[time]}ที่มี${mName}ต่ำสุดคือ **${itemName(time, d.labels[iMin])}** ที่ ${fmt(metric, v[iMin])} ส่วนสูงสุดคือ ${itemName(time, d.labels[iMax])} ${fmt(metric, v[iMax])}`;
        text = (p.intent.bottom && !p.intent.top ? leadBottom : lead).trim();
        if (time !== "weekday") {
          const t = trendSentence(time, d.labels, v, metric);
          if (t) text += `\n\n${t}`;
        }
      } else {
        const totals = d.series.map((s) => ({ name: s.name, total: SUMMABLE.has(metric) ? s.values.reduce((a, b) => a + b, 0) : null, values: s.values }));
        const lines = d.series.map((s) => {
          const vmax = Math.max(...s.values);
          return `- ${s.name}: สูงสุด ${itemName(time, d.labels[s.values.indexOf(vmax)])} ${fmt(metric, vmax)}`;
        });
        text = `${mName}ราย${DIM_NAME[time]}${scopeAll(f) ? ` ${scopeAll(f)}` : ""} แยกตาม${DIM_NAME[entity]}`;
        if (totals[0].total != null) {
          totals.sort((a, b) => b.total - a.total);
          text += `\n\nรวมทั้งช่วง **${totals[0].name}** สูงสุดที่ ${fmt(metric, totals[0].total)} รองลงมาคือ ${totals[1].name} ${fmt(metric, totals[1].total)}`;
        }
        // นับว่าแต่ละชุดนำในกี่ช่วง
        const leadCount = Object.fromEntries(d.series.map((s) => [s.name, 0]));
        d.labels.forEach((_, i) => { const best = d.series.reduce((a, b) => (b.values[i] > a.values[i] ? b : a)); leadCount[best.name]++; });
        const leader = Object.entries(leadCount).sort((a, b) => b[1] - a[1])[0];
        text += `\n${leader[0]} มี${mName}สูงสุดใน ${leader[1]} จาก ${d.labels.length} ${DIM_NAME[time]}\n${lines.join("\n")}`;
      }
      chart(type, title, "query_sales", params, d);
      return { answer: text, charts, steps, matched: true };
    }

    // 3) สัดส่วน
    if (p.intent.share && SUMMABLE.has(metric)) {
      const dim = entity || "category";
      const params = { metric, group_by: dim, sort: "desc", ...(filters && { filters }) };
      const d = run("query_sales", params);
      const v = d.series[0].values, total = v.reduce((a, b) => a + b, 0);
      const list = d.labels.map((l, i) => `${l} ${pct(v[i], total)}%`).join(", ");
      const text = `สัดส่วน${mName}ตาม${DIM_NAME[dim]} ${scopeAll(f)}: **${d.labels[0]}** มากที่สุด ${pct(v[0], total)}% (${fmt(metric, v[0])}) จากทั้งหมด ${fmt(metric, total)}\n\n${list}`;
      chart(d.labels.length <= 6 ? "doughnut" : "horizontal_bar", `สัดส่วน${mName}ตาม${DIM_NAME[dim]} ${scopeAll(f)}`.trim(), "query_sales", params, d);
      return { answer: text, charts, steps, matched: true, ref: { dim, value: d.labels[0] } };
    }

    // 4) จัดอันดับตามสาขา/หมวด/สินค้า/พนักงาน
    const rankDim = entity || ((p.intent.top || p.intent.bottom) ? (f.product?.length === 1 ? "branch" : "product") : null);
    if (rankDim) {
      const bottom = p.intent.bottom && !/มากที่สุด|สูงสุด|ดีที่สุด/.test(p.q);
      const params = { metric, group_by: rankDim, sort: bottom ? "asc" : "desc", ...(p.limit && { limit: p.limit }), ...(filters && { filters }) };
      const d = run("query_sales", params);
      const v = d.series[0].values;
      if (!v.length) return { answer: `ไม่พบข้อมูลตามเงื่อนไข ${scopeAll(f)} ครับ`, charts: [], steps, matched: true };
      const all = SUMMABLE.has(metric) ? db.kpis(f)[metric] : null;
      const word = bottom ? "ต่ำสุด" : "สูงสุด";
      let text = `${scopeAll(f)} ${DIM_NAME[rankDim]}ที่มี${mName}${word}คือ **${d.labels[0]}** ที่ ${fmt(metric, v[0])}`;
      if (all) text += ` คิดเป็น ${pct(v[0], all)}% ของ${f.product?.length >= 2 || f.category?.length >= 2 ? "ยอดรวมกลุ่มนี้" : "ทั้งหมด"}`;
      // ถาม "ได้เท่าไหร่" ไม่ได้ถามอันดับ: ตอบยอดรวมก่อน แล้วแจกแจง
      if (p.intent.howMuch && !p.intent.top && !p.intent.bottom && all != null && v.length <= 8) {
        text = `${scopeAll(f)}: ${mName}รวม **${fmt(metric, all)}**\n\nแบ่งเป็น ${d.labels.map((l, i) => `${l} ${fmt(metric, v[i])}`).join(", ")}`;
      } else if (p.limit && p.limit > 1) {
        text += `\n\n${p.limit} อันดับ${bottom ? "ท้าย" : "แรก"}: ${d.labels.map((l, i) => `${i + 1}. ${l} (${fmt(metric, v[i])})`).join(", ")}`;
      } else if (v.length >= 2) {
        text += ` รองลงมาคือ ${d.labels[1]} (${fmt(metric, v[1])})`;
        if (v.length >= 3) text += ` ส่วน${bottom ? "สูงสุด" : "ต่ำสุด"}คือ ${d.labels.at(-1)} (${fmt(metric, v.at(-1))})`;
      }
      if (metric === "margin_pct" && rankDim === "product") text += "\n\nอัตรากำไรต่อสินค้าคงที่ทั้งปี เพราะราคาขายและต้นทุนต่อหน่วยไม่เปลี่ยน";
      // กรองหลายสินค้า/หมวด แล้วถามว่าใคร/สาขาไหน: บอกผู้นำของแต่ละตัวด้วย
      const many = ["product", "category"].find((x) => x !== rankDim && f[x]?.length >= 2 && f[x].length <= 6);
      let splitChart = null;
      if (many && (rankDim === "salesperson" || rankDim === "branch")) {
        const sp = { metric, group_by: rankDim, split_by: many, ...(filters && { filters }) };
        const sd = run("query_sales", sp);
        const lines = sd.series.map((s) => {
          const order = s.values.map((x, i) => i).sort((a, b) => (bottom ? s.values[a] - s.values[b] : s.values[b] - s.values[a]));
          return `- ${s.name}: **${sd.labels[order[0]]}** ${fmt(metric, s.values[order[0]])}`;
        });
        text += `\n\nแยกราย${DIM_NAME[many]} (${DIM_NAME[rankDim]}ที่ขายได้${word}ของแต่ละตัว):\n${lines.join("\n")}`;
        if (SUMMABLE.has(metric) && rankDim === "branch") splitChart = { sp, sd };
      }
      const type = rankDim === "branch" || rankDim === "category" ? "bar" : "horizontal_bar";
      if (splitChart) chart("stacked_bar", `${mName}ตาม${DIM_NAME[rankDim]} แยกตาม${DIM_NAME[many]} ${periodText(f)}`, "query_sales", splitChart.sp, splitChart.sd);
      else chart(type, `${mName}ตาม${DIM_NAME[rankDim]} ${scopeAll(f)}`.trim(), "query_sales", params, d);
      const listed = p.limit && p.limit > 1 ? d.labels : null;
      return { answer: text, charts, steps, matched: true, ref: { dim: rankDim, value: d.labels[0], ...(listed && { values: listed }) } };
    }

    // 5) ตัวเลขรวม (มีตัวชี้วัดหรือมีตัวกรองแต่ไม่ได้ถามแยกกลุ่ม)
    if (p.metricFound || Object.keys(f).length || p.intent.trend) {
      steps.push({ tool: "query_sales", input: { metric, group_by: "none", ...(filters && { filters }) } });
      const k = db.kpis(f);
      if (!k.bills) return { answer: `ไม่พบข้อมูลตามเงื่อนไข ${scopeAll(f)} ครับ`, charts, steps, matched: true };
      let text = `${scopeAll(f)}: ${mName} **${fmt(metric, k[metric])}**`;
      const extra = [["sales", "ยอดขาย"], ["profit", "กำไรขั้นต้น"], ["margin_pct", "อัตรากำไร"], ["bills", "จำนวนบิล"], ["quantity", "จำนวนชิ้น"], ["avg_bill", "เฉลี่ยต่อบิล"]]
        .filter(([m]) => m !== metric).map(([m, n]) => `${n} ${fmt(m, k[m])}`);
      text += `\n\n${extra.join(" · ")}`;
      const single = f.month_from && f.month_from === f.month_to;
      const params = single
        ? { metric, group_by: "category", ...(filters && { filters }) }
        : { metric, group_by: "month", ...(filters && { filters }) };
      const d = run("query_sales", params);
      if (!single) { const t = trendSentence("month", d.labels, d.series[0].values, metric); if (t) text += `\n\n${t}`; }
      chart(single ? "doughnut" : "line", `${mName}${single ? "ตามหมวดสินค้า" : "รายเดือน"} ${scopeAll(f)}`.trim(), "query_sales", params, d);
      return { answer: text, charts, steps, matched: true };
    }

    return {
      answer: "ขออภัยครับ โหมดเดโมยังไม่เข้าใจคำถามนี้ ลองถามโดยระบุสิ่งที่อยากรู้ เช่น\n- สาขาไหนขายดีที่สุด\n- ยอดขายรายเดือนของหมวดมือถือ\n- สัดส่วนกำไรตามหมวดสินค้า\n- พนักงานคนไหนทำยอดได้ดีที่สุด 5 อันดับ\n- ไตรมาส 3 สาขาชลบุรีทำได้ตามเป้าไหม",
      charts: [], steps, matched: false,
    };
  }

  // แยกคำถามซ้อน: แยกที่ "และ/แล้ว/," เฉพาะเมื่อทั้งสองฝั่งเป็นคำถามในตัวเอง
  // ("มือถือและคอมพิวเตอร์" หรือ "ยอดขายและกำไร" จะไม่ถูกแยก)
  function splitQuestion(question) {
    const parts = [];
    for (const piece of question.split(/\s*(?:และ|แล้วก็|แล้ว|,|\?)\s*/).map((x) => x.trim()).filter(Boolean)) {
      if (parts.length && ASK_WORDS.test(norm(piece)) && ASK_WORDS.test(norm(parts.at(-1)))) parts.push(piece);
      else if (parts.length) parts[parts.length - 1] += ` และ ${piece}`;
      else parts.push(piece);
    }
    return parts.length ? parts.slice(0, 3) : [question];
  }

  // จำคำตอบล่าสุดไว้ให้คำถามถัดไปอ้างถึงได้ ("แล้วสาขาไหนขายตัวนั้นได้มากสุด", "แล้วระยองล่ะ")
  const memory = { refs: {}, last: null, question: null, overrides: {}, sets: {}, lastSet: null };

  function respond(question) {
    const q = norm(question);
    // คำถามต่อเนื่องแบบสั้น "แล้วระยองล่ะ": ใช้คำถามเดิม เปลี่ยนแค่ตัวกรองที่พูดถึง
    if (memory.question && /(?:ล่ะ|ละ|หล่ะ)$/.test(q) && !ASK_WORDS.test(q)) {
      const change = parse(question).filters;
      if (Object.keys(change).length) {
        const overrides = { ...memory.overrides, ...change };
        const p = parse(memory.question, { refs: memory.refs, last: memory.last });
        Object.assign(p.filters, overrides);
        return finish(memory.question, [respondOne(p)], overrides);
      }
    }
    const results = [];
    const refs = { ...memory.refs };
    const sets = { ...memory.sets };
    let last = memory.last, lastSet = memory.lastSet, inherit = {};
    for (const [i, part] of splitQuestion(question).entries()) {
      const p = parse(part, { refs, last, inherit, continued: i > 0, sets, lastSet });
      const r = respondOne(p);
      results.push(r);
      for (const [d, vals] of Object.entries(p.filters)) if (Array.isArray(vals) && vals.length === 1) refs[d] = vals[0];
      if (r.ref) { refs[r.ref.dim] = r.ref.value; last = r.ref.dim; }
      if (r.ref?.values) { sets[r.ref.dim] = r.ref.values; lastSet = r.ref.dim; }
      // ชุดที่อ้างถึงแล้วยังใช้ต่อได้ในคำถามย่อยถัดไป ("...และสาขาไหนขายสินค้าพวกนี้ได้")
      inherit = Object.fromEntries(Object.entries(p.filters).filter(([d]) => !p.fromRef.includes(d)));
    }
    if (results.some((r) => r.matched)) Object.assign(memory, { sets, lastSet });
    return finish(question, results, {}, refs, last);
  }

  function finish(question, results, overrides = {}, refs = memory.refs, last = memory.last) {
    const ok = results.filter((r) => r.matched);
    const use = ok.length ? ok : results.slice(0, 1);
    if (ok.length) {
      const lastRef = [...use].reverse().find((r) => r.ref);
      Object.assign(memory, { question, overrides, refs: { ...refs }, last: lastRef ? lastRef.ref.dim : last });
      if (lastRef) memory.refs[lastRef.ref.dim] = lastRef.ref.value;
    }
    return {
      answer: use.map((r) => r.answer).join("\n\n"),
      charts: use.flatMap((r) => r.charts).slice(0, 4),
      steps: use.flatMap((r) => r.steps),
      matched: ok.length > 0,
    };
  }

  return { answer: respond, parse, reset: () => Object.assign(memory, { refs: {}, last: null, question: null, overrides: {}, sets: {}, lastSet: null }) };
}
