// MCP Server ของ AI Invoice Matching: tools สำหรับถามเรื่องคิวใบแจ้งหนี้ ผลตรวจ 3-way matching และสถานะ PO
// ข้อมูลมาจากเบราว์เซอร์ทีละคำถาม: backend สร้าง server นี้ในหน่วยความจำ ตอบเสร็จแล้วทิ้ง ไม่เก็บลงที่ไหน
// ตรวจจับคู่ด้วย match.js และสรุปด้วย insights.js ไฟล์เดียวกับหน้าเว็บ ตัวเลขที่ AI ตอบจึงตรงกับบนจอเสมอ
// รันเดี่ยวด้วยข้อมูลตัวอย่างได้ (stdio): claude mcp add invoice -- node projects/ai-sales-dashboard/mcp-server/invoice-server.js
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { DEFAULT_RULES, STATUS } from "../../../public/projects/invoice-matching/lib/match.js";
import { STATES, evaluate } from "../../../public/projects/invoice-matching/lib/workflow.js";
import {
  overview, problemSummary, vendorSummary, findInvoices, invoiceRow, invoiceDetail, poSummary, VENDOR_METRICS,
} from "../../../public/projects/invoice-matching/lib/insights.js";

export const LIMITS = { invoices: 200, lines: 50, vendors: 100, pos: 300, receipts: 500, history: 500 };

// ---------- ตรวจข้อมูลที่ส่งมาจากเบราว์เซอร์ (รับเฉพาะช่องที่รู้จัก ตัดความยาว จำกัดจำนวน) ----------
const str = (x, max = 120) => (x == null ? "" : String(x).slice(0, max));
const strOrNull = (x, max = 120) => (x == null || x === "" ? null : String(x).slice(0, max));
const num = (x) => (typeof x === "number" && Number.isFinite(x) && Math.abs(x) < 1e10 ? x : null);
const pos = (x) => (num(x) != null && x >= 0 ? x : 0);
const list = (raw, max, name) => {
  if (raw == null) return [];
  if (!Array.isArray(raw)) throw new Error(`${name} ต้องเป็น array`);
  if (raw.length > max) throw new Error(`${name} ส่งได้ไม่เกิน ${max} รายการ`);
  return raw.filter((r) => r && typeof r === "object");
};
const clamp = (x, lo, hi, fallback) => (num(x) != null && x >= lo && x <= hi ? x : fallback);

const cleanApproved = (a) => ({
  vendor: strOrNull(a.vendor, 20), invoiceNo: str(a.invoiceNo), po: strOrNull(a.po, 40), date: str(a.date, 10), total: num(a.total),
  lines: list(a.lines, LIMITS.lines, "lines").map((l) => ({ code: str(l.code, 40), qty: pos(l.qty) })),
});

function cleanExtracted(e = {}) {
  return {
    vendorName: str(e.vendorName, 200), vendorTaxId: str(e.vendorTaxId, 20), invoiceNo: str(e.invoiceNo, 60),
    date: str(e.date, 10), poNo: str(e.poNo, 40),
    lines: list(e.lines, LIMITS.lines, "lines").map((l) => ({
      description: str(l.description, 200), unit: str(l.unit, 20), qty: num(l.qty), unitPrice: num(l.unitPrice), amount: num(l.amount),
    })),
    subtotal: num(e.subtotal), vat: num(e.vat), total: num(e.total),
  };
}

export function sanitizeInvoiceState(raw) {
  if (!raw || typeof raw !== "object") throw new Error("state ต้องเป็น object");
  const m = raw.master && typeof raw.master === "object" ? raw.master : {};
  const r = raw.rules && typeof raw.rules === "object" ? raw.rules : {};
  const seen = new Set();
  const invoices = [];
  for (const it of list(raw.invoices, LIMITS.invoices, "invoices")) {
    const id = str(it.id, 20);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const state = Object.hasOwn(STATES, it.state) ? it.state : "pending";
    invoices.push({
      id, state, note: str(it.note, 300), extracted: cleanExtracted(it.extracted || {}),
      approvedRecord: state === "approved" && it.approvedRecord && typeof it.approvedRecord === "object" ? { ...cleanApproved(it.approvedRecord), id } : null,
    });
  }
  return {
    rules: {
      priceTolPct: clamp(r.priceTolPct, 0, 50, DEFAULT_RULES.priceTolPct),
      priceTolAbs: clamp(r.priceTolAbs, 0, 100000, DEFAULT_RULES.priceTolAbs),
      amountTol: clamp(r.amountTol, 0, 1000, DEFAULT_RULES.amountTol),
      vatRate: clamp(r.vatRate, 0, 30, DEFAULT_RULES.vatRate),
    },
    master: {
      vendors: list(m.vendors, LIMITS.vendors, "vendors").map((v) => ({ id: str(v.id, 20), name: str(v.name, 200), taxId: str(v.taxId, 20), email: str(v.email, 120) })),
      pos: list(m.pos, LIMITS.pos, "pos").map((p) => ({
        no: str(p.no, 40), vendor: str(p.vendor, 20), date: str(p.date, 10),
        lines: list(p.lines, LIMITS.lines, "lines").map((l) => ({ code: str(l.code, 40), name: str(l.name, 200), unit: str(l.unit, 20), qty: pos(l.qty), price: pos(l.price) })),
      })),
      receipts: list(m.receipts, LIMITS.receipts, "receipts").map((g) => ({
        no: str(g.no, 40), po: str(g.po, 40), date: str(g.date, 10),
        lines: list(g.lines, LIMITS.lines, "lines").map((l) => ({ code: str(l.code, 40), qty: pos(l.qty) })),
      })),
      history: list(m.history, LIMITS.history, "history").map(cleanApproved),
    },
    invoices,
  };
}

// ---------- tools ----------
const reply = (data) => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });
const fail = (e) => ({ content: [{ type: "text", text: `Error: ${e.message}` }], isError: true });
const tool = (fn) => async (args) => { try { return reply(fn(args)); } catch (e) { return fail(e); } };

const STATUS_KEYS = Object.keys(STATUS);
const STATE_KEYS = Object.keys(STATES);
const LEGEND = {
  status: Object.fromEntries(Object.entries(STATUS).map(([k, v]) => [k, v.label])),
  state: STATES,
};

/**
 * สร้าง MCP server สำหรับข้อมูลชุดหนึ่ง
 * @param {object} state ผ่าน sanitizeInvoiceState แล้ว
 */
export function createInvoiceServer(state) {
  const items = evaluate(state);
  const find = ({ id, invoice_no }) => {
    const key = String(id || invoice_no || "").trim().toUpperCase();
    if (!key) throw new Error("ต้องระบุ id หรือ invoice_no");
    const it = items.find((x) => x.id.toUpperCase() === key || (x.extracted.invoiceNo || "").toUpperCase() === key);
    if (!it) throw new Error(`ไม่พบใบแจ้งหนี้ ${key}`);
    return it;
  };
  const server = new McpServer({ name: "invoice-mcp-server", version: "1.0.0" });

  server.registerTool(
    "get_overview",
    {
      title: "Invoice queue overview",
      description:
        "ภาพรวมคิวใบแจ้งหนี้: จำนวนใบ ยอดรวม ผลตรวจ 3-way matching (ตรง/ต่างเล็กน้อย/ไม่ตรง) % ที่ตรงอัตโนมัติ " +
        "ยอดพักจ่าย (ใบที่ไม่ตรง) สถานะงาน (รอตรวจ/อนุมัติแล้ว/พักไว้/ส่งกลับผู้ขาย) ใบที่อนุมัติได้เลย ประเด็นที่เจอบ่อย และเกณฑ์ที่ใช้ตรวจ " +
        "ควรเรียกก่อนเป็นอย่างแรกเกือบทุกคำถาม",
      inputSchema: {},
    },
    tool(() => ({
      ...overview(items),
      rules: { price_tolerance: `±${state.rules.priceTolPct}% หรือ ±${state.rules.priceTolAbs} บาท (ใช้ค่าที่มากกว่า)`, amount_rounding_baht: state.rules.amountTol, vat_rate_pct: state.rules.vatRate },
      note: "held_amount = ยอดของใบที่ผลตรวจไม่ตรง ต้องแก้ก่อนจ่าย",
    }))
  );

  server.registerTool(
    "list_invoices",
    {
      title: "List invoices",
      description:
        "รายการใบแจ้งหนี้ตามเงื่อนไข: ผลตรวจ (status), สถานะงาน (state), ผู้ขาย (ชื่อบางส่วนหรือรหัส V001), ประเด็น (เช่น ราคา, VAT, ซ้ำ, วางบิลเกินที่รับ) " +
        "คืนแต่ละใบพร้อมประเด็นหลัก ไม่ใส่เงื่อนไข = ทุกใบ",
      inputSchema: {
        status: z.enum(STATUS_KEYS).optional().describe("match=ตรง, minor=ต่างเล็กน้อย, mismatch=ไม่ตรง"),
        state: z.enum(STATE_KEYS).optional().describe("pending=รอตรวจ, approved=อนุมัติแล้ว, held=พักไว้, returned=ส่งกลับผู้ขาย"),
        vendor: z.string().max(100).optional(),
        problem: z.string().max(60).optional().describe("คำในชื่อประเด็น เช่น ราคา, VAT, ซ้ำ, วางบิลเกินที่รับ, ไม่พบ PO"),
      },
    },
    tool((args) => {
      const rows = findInvoices(items, args).map(invoiceRow);
      return { count: rows.length, total: Math.round(rows.reduce((s, r) => s + r.total, 0) * 100) / 100, invoices: rows.slice(0, 50), legend: LEGEND };
    })
  );

  server.registerTool(
    "get_invoice",
    {
      title: "Invoice detail",
      description:
        "รายละเอียดใบแจ้งหนี้หนึ่งใบ: ทุกประเด็นที่ระบบตรวจเจอ (level error/warn/info) " +
        "ตารางเทียบทีละรายการกับ PO (ราคา PO, จำนวนที่รับเข้าคลัง, จำนวนที่วางบิลไปแล้ว) และยอดรวม ใช้เมื่อถามถึงใบใดใบหนึ่ง",
      inputSchema: {
        id: z.string().max(20).optional().describe("รหัสในระบบ เช่น INV-03"),
        invoice_no: z.string().max(60).optional().describe("เลขที่ใบแจ้งหนี้ของผู้ขาย เช่น CT69-0412"),
      },
    },
    tool((args) => invoiceDetail(find(args)))
  );

  server.registerTool(
    "vendor_summary",
    {
      title: "Summary by vendor",
      description:
        "สรุปรายผู้ขาย: จำนวนใบ ยอดวางบิล ใบที่ไม่ตรง/ต่างเล็กน้อย ยอดพักจ่าย และประเด็นที่เจอ เรียงตาม metric มากไปน้อย " +
        "คืน labels/series ใช้เป็น source ของกราฟได้ (horizontal_bar)",
      inputSchema: {
        metric: z.enum(Object.keys(VENDOR_METRICS)).optional().describe("held=ยอดพักจ่าย (ค่าเริ่มต้น), total=ยอดวางบิล, invoices=จำนวนใบ, problems=จำนวนใบที่ไม่ตรง"),
      },
    },
    tool(({ metric = "held" }) => vendorSummary(items, metric))
  );

  server.registerTool(
    "problem_summary",
    {
      title: "Problems found",
      description:
        "ประเด็นที่ระบบตรวจเจอแต่ละแบบ เจอกี่ใบ ยอดเงินรวมเท่าไร และใบไหนบ้าง (นับหนึ่งครั้งต่อใบ) " +
        "คืน labels/series ใช้เป็น source ของกราฟได้ (horizontal_bar หรือ doughnut)",
      inputSchema: {},
    },
    tool(() => problemSummary(items))
  );

  server.registerTool(
    "po_status",
    {
      title: "Purchase order status",
      description:
        "สถานะใบสั่งซื้อ (PO): แต่ละรายการสั่งเท่าไร รับเข้าคลังแล้วเท่าไร วางบิลที่อนุมัติแล้วเท่าไร ค้างรับเท่าไร " +
        "และใบแจ้งหนี้ที่อ้าง PO นั้น ไม่ใส่ po = ทุก PO",
      inputSchema: { po: z.string().max(40).optional().describe("เลขที่ PO เช่น PO-2569-0105") },
    },
    tool(({ po }) => {
      const rows = poSummary(state, items, po || null);
      return { count: rows.length, pos: rows.slice(0, 40) };
    })
  );

  return server;
}

// รันเป็น process เดี่ยว (stdio) ด้วยข้อมูลตัวอย่าง
if (import.meta.url === `file://${process.argv[1]}`) {
  const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js");
  const { sampleState } = await import("../../../public/projects/invoice-matching/lib/workflow.js");
  const server = createInvoiceServer(sanitizeInvoiceState(sampleState()));
  await server.connect(new StdioServerTransport());
}
