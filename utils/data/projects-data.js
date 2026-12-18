export const projectsData = [
  {
    id: 11,
    name: "Truck Loader",
    description:
      "A 3D puzzle game about loading a delivery truck. Turn and flip each box and stack it so everything fits, while following real loading rules: liquids stay upright, nothing goes on fragile boxes, the first stop's boxes must be easy to unload, and the truck must stay balanced. There's a daily level, unlimited random levels, and a helper that shows a full layout step by step. Type \"ขอลอง demo api หน่อย\" in the hint window to get hints from Claude (10 uses/day).",
    tools: ["Claude API", "JavaScript", "Three.js", "WebGL", "Node.js", "Algorithms", "Game"],
    role: "Game Developer",
    code: "https://github.com/Phoonyawee/phoonyawee.github.io/tree/main/public/projects/truck-loader",
    demo: "/projects/truck-loader/",
    image: "/image/truck-loader.png",
  },
  {
    id: 10,
    name: "AI Delivery Route Planner",
    description:
      "Plans daily delivery routes for a fictional food wholesaler (4 trucks, 46 shops around Bangkok). It respects each truck's capacity and each shop's delivery time, shows them on a map, and cuts the distance by about 37% versus loading orders one by one. You can also simulate the day, give instructions in Thai and export reports to CSV. Type \"ขอลอง demo api หน่อย\" to try the AI features (10 uses/day).",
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
      "An IT helpdesk for ERP problems. Staff report an issue in Thai, and the system suggests the ERP module, the priority and who should handle it, then tracks SLA deadlines in business hours. It includes a knowledge base, reports, CSV export and a chat for asking about the queue. Type \"ขอลอง demo api หน่อย\" to let Claude sort tickets and draft replies (10 uses/day).",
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
      "Checks supplier invoices against purchase orders and goods receipts (3-way matching) and flags wrong prices, quantities, VAT and duplicates. Review each invoice side by side, approve it or send it back with a drafted email, and export approved invoices to CSV. Type \"ขอลอง demo api หน่อย\" to let Claude read uploaded PDF or photo invoices (10 uses/day).",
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
      "A hospital outpatient dashboard that shows how long patients wait at each step, where the bottleneck is and which hours are busiest. Try what-if ideas such as adding a doctor, track missed appointments, and ask questions in a chat. Type \"ขอลอง demo api หน่อย\" in the chat to use Claude (10 questions/day).",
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
