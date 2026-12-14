import { defineConfig } from "vite"
import { existsSync } from "node:fs"
import { cp } from "node:fs/promises"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"
import process from "node:process"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"

const staticDemoRoutes = {
  "/demo/morie": "/demo/morie/index.html",
  "/demo/commercial-visual": "/demo/commercial-visual/index.html",
}
const moriePage = /^\/demo\/morie\/(account|checkout|journal|products|stores|story)(?:\/[^/?]+)?$/

// Match the release's .vercelignore even when building directly from a checkout.
const root = fileURLToPath(new URL(".", import.meta.url))
const privateAssets = resolve(root, "public/beauty-preview/client-originals")
function copyPublicAssets() {
  return {
    name: "copy-public-assets",
    apply: "build",
    async writeBundle({ dir }) {
      await cp(resolve(root, "public"), dir, {
        recursive: true,
        filter: source => source !== privateAssets,
      })
    },
  }
}

function serveStaticDemos() {
  const configure = (server, preview = false) => {
    server.middlewares.use((request, response, next) => {
      const [path, query = ""] = (request.url ?? "").split("?")
      let decoded
      try {
        decoded = decodeURIComponent(path)
      } catch {
        response.writeHead(400).end()
        return
      }
      if (/(^|[/\\\\])client-originals([/\\\\]|$)/i.test(decoded)) {
        response.writeHead(404).end()
        return
      }
      const clean = path.replace(/\/$/, "")
      // Serve prerendered clean URLs as the static host does, before Vite's SPA fallback.
      const prerendered = preview && /^\/[a-z0-9-]+(?:\/[a-z0-9-]+)*$/.test(clean)
        && existsSync(resolve(server.config.root, server.config.build.outDir, "." + clean, "index.html"))
      const file = prerendered ? clean + "/index.html" : staticDemoRoutes[clean] ?? (moriePage.test(clean) ? `${clean}.html` : path)
      request.url = `${file}${query ? `?${query}` : ""}`
      next()
    })
  }
  return {
    name: "serve-static-demos",
    configureServer: configure,
    configurePreviewServer: server => configure(server, true),
  }
}

const proxy = process.env.VITE_PORTFOLIO_LOCAL === "1" ? {
  "^/api/portfolio-rag/(?:documents|ask)$": "http://127.0.0.1:54123",
  "^/(?:works/(?:quoteflow|bookcrm|floworder)/app|api/(?:quoteflow|bookcrm|floworder)|_next|q)(?:/|$)": {
    target: "http://127.0.0.1:3510",
    ws: false,
    configure(server) {
      // WebKit upgrades loopback asset URLs to HTTPS, but this disposable proxy
      // serves HTTP. Keep the HTTPS policy intact on Next and every other host.
      server.on("proxyRes", (upstream, req) => {
        if (req.headers.host !== "127.0.0.1:5173" || req.socket.encrypted) return
        const policy = upstream.headers["content-security-policy"]
        if (typeof policy === "string") {
          upstream.headers["content-security-policy"] = policy.split(";")
            .filter(directive => directive.trim() !== "upgrade-insecure-requests").join(";")
        }
      })
      server.on("proxyReq", (upstream, req) => {
        if (req.headers.origin === "http://127.0.0.1:5173")
          upstream.setHeader("origin", "http://localhost:3510")
      })
    },
  },
} : undefined

export default defineConfig({
  build: { copyPublicDir: false },
  server: { proxy },
  preview: { proxy },
  plugins: [copyPublicAssets(), serveStaticDemos(), react(), tailwindcss()],
})
