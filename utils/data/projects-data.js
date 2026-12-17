export const projectsData = [
  {
    id: 10,
    name: "AI Delivery Route Planner",
    description:
      "A daily route planner for a fictional food wholesaler delivering to 46 cafes, bakeries and restaurants around Bangkok with 4 vehicles. Each vehicle has a weight capacity, a shift and its own cost per km and per hour; each order has a delivery time window and an unloading time. The solver (regret insertion, then relocate, swap and 2-opt improvement) never overloads a vehicle and avoids late arrivals with penalties, and the vehicle leaves the depot as late as possible to avoid waiting. Routes are drawn on an OpenStreetMap map with one colour per vehicle, with a per-vehicle timeline (driving, waiting, unloading, late), KPIs for distance, cost, on-time rate and load, and a comparison against loading orders in sequence (36.8% shorter, 21 late stops down to 0 on the sample). Edit vehicles or switch one off and re-plan to see what changes. Add, edit or cancel orders, import them from CSV (validated with a preview, matched to known customers), drag stops between vehicles or reorder them (edited vehicles are locked when re-planning), and print a driver sheet per vehicle. A simulated clock runs the day: trucks move on the map, stops are marked delivered, you can report traffic delays or failed deliveries and every ETA is recalculated, at-risk stops are flagged, and a mid-day re-plan reorders only the stops not yet visited. An assistant takes plain Thai instructions such as \"รถ 3 เสีย ย้ายงานไปคันอื่น\" (truck 3 broke down, move its jobs), delays, cancellations, time-window changes or pinning an order to the refrigerated truck, turns them into structured actions, tries them on a copy, re-plans and shows a before/after diff (distance, cost, late stops and every order that moves) for a human to confirm. It can also read customer orders pasted from a chat, matching shops only against the known customer list (no internet geocoding) and flagging duplicates and messages that try to give the system instructions. Both work offline with rule-based Thai parsing; enter \"ขอลอง demo api หน่อย\" to let Claude interpret free-form text instead (structured outputs, prompt-injection flag, phone numbers masked and no contacts, addresses or driver names sent, 10 uses/day). A report tab sums up each vehicle (stops, distance, load, cost split into fuel and driver wages, cost per stop), charts cost, status, time windows and districts, lists late, failed and unassigned stops, and exports per-stop and per-vehicle CSV files (Excel-safe, no contact details). An \"Ask\" tab answers questions such as which stops are late or which truck costs most, offline with scripted answers, or with Claude through an MCP server that reads the same summarised plan the page shows, so the numbers always match. Distances are straight-line estimates times a road factor with slower rush hours, not real road routing; planning runs in the browser.",
    tools: ["Claude API", "MCP", "JavaScript", "Node.js", "Leaflet", "Chart.js", "Algorithms", "Logistics"],
    role: "Full Stack Developer",
    code: "https://github.com/Phoonyawee/phoonyawee.github.io/tree/main/public/projects/route-planner",
    demo: "/projects/route-planner/",
    image: "/image/route-planner.png",
  },
  {
    id: 9,
    name: "AI ERP Helpdesk",
    description:
      "An internal helpdesk for ERP problems. Staff report an issue in Thai (with screenshots) and it is triaged instantly: ERP module, category, priority P1-P4 and the responsible agent, with the reasons shown and a human confirming. SLA timers count only business hours (Mon-Fri 8:30-17:30, holidays excluded) and pause while waiting for the requester. The queue puts breached and at-risk tickets first; each ticket has a conversation timeline, internal notes, status changes with full history, and suggested knowledge-base articles that can be inserted as a reply. Resolved tickets can be turned into new KB articles, and an SLA report shows on-time rates by priority, recurring problems and agent workload. A chat page answers questions about the queue (what is breaching SLA, who has the most open work, recurring problems, how to fix an error) with charts, and the queue and KB export to Excel-ready CSV (UTF-8 BOM, formula-injection safe). Comes with 61 fictional sample tickets and a simulated clock you can move forward; everything stays in the browser. Enter \"ขอลอง demo api หน่อย\" to let Claude triage tickets by reading the attached screenshots (structured outputs, with a prompt-injection flag), draft replies from the KB, draft KB articles from resolved tickets, and answer chat questions through a Helpdesk MCP server (10 uses/day).",
    tools: ["Claude API", "MCP", "JavaScript", "Node.js", "Chart.js", "ERP"],
    role: "Full Stack Developer",
    code: "https://github.com/Phoonyawee/phoonyawee.github.io/tree/main/public/projects/erp-helpdesk",
    demo: "/projects/erp-helpdesk/",
    image: "/image/erp-helpdesk.png",
  },
  {
    id: 8,
    name: "AI Invoice Matching",
    description:
      "An accounts-payable tool that checks supplier invoices against purchase orders and goods receipts (3-way matching): price within tolerance, billed vs received quantity, VAT 7%, Thai 13-digit tax ID checksum, vendor vs PO, and duplicate invoices. Review a queue of 10 fictional sample invoices (PDFs and a blurry photo), compare each line side by side, approve, hold, or return to the vendor with a drafted email, record goods receipts, tune the rules, and see a report. Upload your own PDF or photo and key in the data; everything stays in the browser. Ask questions about the queue in a chat, and export approved invoices as an ERP-ready CSV (one row per line with item codes and VAT split). Enter \"ขอลอง demo api หน่อย\" to let Claude read uploaded invoices (structured outputs), draft the vendor email, and answer through an MCP server (10 uses/day).",
    tools: ["Claude API", "JavaScript", "Node.js", "Chart.js", "ERP"],
    role: "Full Stack Developer",
    code: "https://github.com/Phoonyawee/phoonyawee.github.io/tree/main/public/projects/invoice-matching",
    demo: "/projects/invoice-matching/",
    image: "/image/invoice-matching.png",
  },
  {
    id: 7,
    name: "OPD Flow Dashboard",
    description:
      "A hospital outpatient dashboard: enter patient visits or load a simulated morning, then see waiting time per step, the bottleneck, peak hours, patients waiting past the standard, and auto-generated insights; compare doctor capacity with hourly demand and try what-if scenarios (start on time, add a doctor); track appointment no-shows and how early patients arrive, plus a chat that analyzes the queue through an MCP server. Data stays in the browser and resets on refresh. Type \"ขอลอง demo api หน่อย\" in the chat to switch to the live Claude API (10 questions/day).",
    tools: ["Claude API", "MCP", "JavaScript", "Chart.js", "Healthcare"],
    role: "Full Stack Developer",
    code: "https://github.com/Phoonyawee/phoonyawee.github.io/tree/main/public/projects/opd-dashboard",
    demo: "/projects/opd-dashboard/",
    image: "/image/opd-dashboard.png",
  },
  {
    id: 6,
    name: "AI Sales Dashboard",
    description:
      "A sales dashboard you can question in Thai: Claude picks MCP tools to query 10,000+ sales records, then renders bar, line and pie charts from the real numbers, alongside filters and KPIs that run in the browser. The chat answers offline by default; type \"ขอลอง demo api หน่อย\" in the chat to switch to the live Claude API (10 questions/day).",
    tools: ["Claude API", "MCP", "Node.js", "Chart.js"],
    role: "Full Stack Developer",
    code: "https://github.com/Phoonyawee/phoonyawee.github.io/tree/main/projects/ai-sales-dashboard",
    demo: "/projects/ai-sales-dashboard/",
    image: "/image/ai-sales-dashboard.png",
  },
  {
    id: 5,
    name: "MCP Ops Dashboard",
    description:
      "A web dashboard powered by the Model Context Protocol (MCP): an MCP server exposes system-stats and task tools, and the dashboard calls them through an MCP client, with an auto-generated tool explorer.",
    tools: ["MCP", "Node.js", "Express", "JavaScript"],
    role: "Full Stack Developer",
    code: "https://github.com/Phoonyawee/phoonyawee.github.io/tree/main/projects/mcp-dashboard",
    demo: "/projects/mcp-dashboard/",
    image: "/image/mcp-dashboard.png",
  },
  {
    id: 1,
    name: "SupportFlow",
    description:
      "A role-based IT Service Desk and ERP Access Management portal for support tickets, company assets, access approvals, and audit history.",
    tools: ["ASP.NET Core", "C#", "EF Core", "SQLite"],
    role: "Full Stack Developer",
    code: "https://github.com/Phoonyawee/it-service-desk-erp-portal",
    demo: "https://it-service-desk-erp-portal.onrender.com/",
    image:
      "https://raw.githubusercontent.com/Phoonyawee/it-service-desk-erp-portal/main/docs/screenshots/dashboard.png",
  },
  {
    id: 2,
    name: "StockPilot",
    description:
      "A role-based inventory and purchase requisition system with stock movements, approval workflow, automatic receiving, and an audit trail.",
    tools: ["ASP.NET Core", "C#", "EF Core", "SQLite"],
    role: "Full Stack Developer",
    code: "https://github.com/Phoonyawee/inventory-purchase-requisition-system",
    demo: "https://stockpilot-inventory-wm71.onrender.com/",
    image:
      "https://raw.githubusercontent.com/Phoonyawee/inventory-purchase-requisition-system/main/docs/screenshots/stockpilot-home.png",
  },
  {
    id: 3,
    name: "CareerPilot",
    description:
      "A Thai-language job matching and application tracking system that ranks opportunities by technical skills and organizes follow-ups, interviews, and offers.",
    tools: ["ASP.NET Core", "C#", "EF Core", "SQLite"],
    role: "Full Stack Developer",
    code: "https://github.com/Phoonyawee/job-search-application-tracker",
    demo: "https://job-search-application-tracker.onrender.com/",
    image:
      "https://raw.githubusercontent.com/Phoonyawee/job-search-application-tracker/main/docs/screenshots/careerpilot-home.png",
  },
  {
    id: 4,
    name: "Computer Repair Notification System",
    description:
      "A university capstone project — a web-based system for tracking and managing computer repair requests, with automated notifications to keep users informed on repair status.",
    tools: ["Java", "MySQL"],
    role: "Full Stack Developer",
    code: "",
    demo: "",
    image: "",
  },
];
