// Run from a clean checkout after the dependencies and PostgREST are installed.
// No public link checks. Every application request goes to the loopback stack.
import { fork, spawn } from "node:child_process"
import { once } from "node:events"
import { existsSync } from "node:fs"
import { writeFile } from "node:fs/promises"
import { createServer } from "node:net"
import { fileURLToPath } from "node:url"
import { setTimeout as delay } from "node:timers/promises"

process.chdir(fileURLToPath(new URL("../..", import.meta.url)))
const flags = process.argv.slice(2)
const known = ["--running", "--edge", "--history"]
if (flags.some(f => !known.includes(f))) throw Error("Options: " + known.join(" "))
const running = flags.includes("--running")
const node = process.execPath
const python = process.env.PORTFOLIO_PYTHON || (process.platform === "win32" ? "python3.12.exe" : "python3")
const origin = "http://127.0.0.1:5173"
const env = {
  ...process.env, NEXT_TELEMETRY_DISABLED: "1", TURBO_TELEMETRY_DISABLED: "1",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "local-only-fixture-placeholder",
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54121", NEXT_PUBLIC_API_URL: "http://127.0.0.1:4012",
  PYTHONUTF8: "1", BROWSER_CHANNEL: process.env.BROWSER_CHANNEL || "chrome",
}
const report = { started: new Date().toISOString(), flags, origin, node: process.version, checks: [] }
const errors = []
async function test(name, executable, ...args) {
  console.log("\n▶", name)
  const start = performance.now()
  const child = spawn(executable, args, { env, windowsHide: true, stdio: "inherit" })
  const [code] = await once(child, "close")
  report.checks.push({ name, exitCode: code, ms: Math.round(performance.now() - start) })
  if (code !== 0) errors.push(name)
  return code === 0
}
const run = (name, ...args) => test(name, node, "scripts/portfolio/" + name + ".mjs", ...args)
const rag = (file, ...args) => test(file, python, "-B", "apps/legacy/rag-engine/qingyu-rag/" + file + ".py", ...args)

async function checkPorts() {
  for (const port of [5173, 3510, 4012, 54121, 54122, 54123, 55481]) {
    const socket = createServer()
    socket.listen(port, "127.0.0.1")
    try {
      await once(socket, "listening")
    } catch {
      throw Error("Port " + port + " is busy. Use --running only with your existing portfolio demo.")
    } finally {
      socket.close()
    }
  }
}
let stack
async function ready() {
  for (let i = 0; i < 60; i++) {
    if (stack && !stack.connected) break
    try {
      const get = path => fetch(origin + path, { redirect: "error", signal: AbortSignal.timeout(1800) })
      const docs = await (await get("/api/portfolio-rag/documents")).json()
      const html = await (await get("/works?lang=en")).text()
      const line = await (await get("/works/quoteflow/app/line?lang=en")).text()
      if (docs.documents?.some(d => d.id === "en-travel-v2") && html.includes("Qingyu") && line.includes("QuoteFlow")) return
    } catch { /* The listeners start in succession. */ }
    await delay(500)
  }
  throw Error("Portfolio is not ready. Check the startup log, Python, and local ports.")
}
try {
  if (!running) {
    await checkPorts()
    if (!existsSync(process.env.POSTGREST_BIN || "node_modules/.portfolio/postgrest.exe"))
      throw Error("Install PostgREST first. See docs/portfolio-upgrade.md")
    for (const task of ["lint", "typecheck", "test", "build"]) {
      const ok = await test(task, node, "node_modules/turbo/bin/turbo", "run", task,
        "--continue", "--concurrency=3", "--output-logs=errors-only")
      if (!ok && task === "build") throw Error("Build failed. Stale output will not be tested.")
    }
  }
  await run("database", "--report")
  if (flags.includes("--history")) await run("secondary-sql")
  await rag("test_portfolio", "-v")
  await rag("portfolio_eval", "--strict")
  if (!running) {
    stack = fork("scripts/portfolio/local.mjs", [], { env, windowsHide: true, stdio: ["ignore","ignore","inherit","ipc"] })
  }
  await ready()
  await test("quoteflow-http", node, "scripts/quoteflow-http-check.mjs")
  for (const name of ["bookcrm-http", "line-http", "quoteflow-browser", "bookcrm-browser", "line-browser",
    "cases-browser", "rag-browser", "xinjiang-browser", "morie-browser", "showcase-browser",
    "secondary-browser", "metadata"]) await run(name)
  if (flags.includes("--edge")) await run("viewports")
  await run("inventory")
  await test("inventory-en", node, "scripts/portfolio/inventory.mjs", "--en")
} catch (error) {
  errors.push(error.message)
  console.error(error.message)
} finally {
  if (stack?.connected) {
    const exit = once(stack, "exit")
    stack.disconnect()
    const [status] = await exit
    if (status !== 0) errors.push("Local stack shutdown")
  }
  report.finished = new Date().toISOString()
  report.passed = !errors.length
  report.failed = errors
  const output = running ? "docs/portfolio-running.json" : "docs/portfolio-verification.json"
  await writeFile(output, JSON.stringify(report, null, 2) + "\n")
  console.log(report.passed ? "PASS" : "FAIL", report.checks.length, "steps", output, errors)
  if (!report.passed) process.exitCode = 1
}
