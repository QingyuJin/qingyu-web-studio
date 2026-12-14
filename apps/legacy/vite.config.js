import { defineConfig } from "vite"
import process from "node:process"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"

const staticDemoRoutes = {
  "/demo/morie": "/demo/morie/index.html",
  "/demo/commercial-visual": "/demo/commercial-visual/index.html",
}
const moriePage = /^\/demo\/morie\/(account|checkout|journal|products|stores|story)(?:\/[^/?]+)?$/

function serveStaticDemos() {
  const configure = (server) => {
    server.middlewares.use((request, _response, next) => {
      const [path, query = ""] = (request.url ?? "").split("?")
      const clean = path.replace(/\/$/, "")
      const file = staticDemoRoutes[clean] ?? (moriePage.test(clean) ? `${clean}.html` : path)
      request.url = `${file}${query ? `?${query}` : ""}`
      next()
    })
  }
  return {
    name: "serve-static-demos",
    configureServer: configure,
    configurePreviewServer: configure,
  }
}

const proxy = process.env.VITE_PORTFOLIO_LOCAL === "1" ? {
  "^/api/portfolio-rag/(?:documents|ask)$": "http://127.0.0.1:54123",
  "^/(?:works/(?:quoteflow|bookcrm|floworder)/app|api/(?:quoteflow|bookcrm|floworder)|_next|q)(?:/|$)": {
    target: "http://127.0.0.1:3510",
    ws: false,
    configure(server) {
      server.on("proxyReq", (upstream, req) => {
        if (req.headers.origin === "http://127.0.0.1:5173")
          upstream.setHeader("origin", "http://localhost:3510")
      })
    },
  },
} : undefined

export default defineConfig({
  server: { proxy },
  preview: { proxy },
  plugins: [serveStaticDemos(), react(), tailwindcss()],
})
