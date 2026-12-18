import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";

export default defineConfig([
  ...nextVitals,
  globalIgnores([".next/**", "out/**", "next-env.d.ts", "public/projects/mcp-dashboard/mcp-browser.bundle.js", "public/projects/ai-sales-dashboard/vendor/**",
    "public/projects/opd-dashboard/vendor/**", "public/projects/*/vendor/**", "public/games/*/vendor/**", "projects/*/node_modules/**"]),
]);
