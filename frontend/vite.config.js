import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const STATIC_SPA_ROUTES = [
  "login",
  "map",
  "war-room",
  "warden",
  "shelters/SH-01",
  "shelters/SH-02",
  "shelters/SH-03",
  "shelters/SH-04",
  "shelters/SH-05",
  "shelters/SH-06",
];

function spaRouteShellsPlugin() {
  return {
    name: "raatbasera-spa-route-shells",
    closeBundle() {
      const distDir = path.resolve(process.cwd(), "dist");
      const indexHtml = path.join(distDir, "index.html");
      if (!fs.existsSync(indexHtml)) return;
      const html = fs.readFileSync(indexHtml, "utf8");

      for (const route of STATIC_SPA_ROUTES) {
        const dirTarget = path.join(distDir, route, "index.html");
        fs.mkdirSync(path.dirname(dirTarget), { recursive: true });
        fs.writeFileSync(dirTarget, html, "utf8");

        const fileTarget = path.join(distDir, `${route}.html`);
        fs.mkdirSync(path.dirname(fileTarget), { recursive: true });
        fs.writeFileSync(fileTarget, html, "utf8");
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), spaRouteShellsPlugin()],
  server: {
    port: 5173,
  },
});
