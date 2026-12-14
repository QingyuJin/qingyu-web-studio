import assert from "node:assert/strict"
import { writeFile } from "node:fs/promises"

const paths = ["/works/quoteflow/app/sales", "/works/quoteflow/app/line", "/works/bookcrm/app/customer"]
const report = []
async function inspect(port, path) {
  const res = await fetch("http://127.0.0.1:" + port + path, { redirect:"error", signal:AbortSignal.timeout(10000) })
  assert.equal(res.status, 200)
  const html = await res.text()
  assert.ok(html.includes("/_next/static/"))
  const directives = res.headers.get("content-security-policy").split(";").map(s=>s.trim())
  assert.ok(directives.includes("default-src 'self'"))
  return directives
}
for (const path of paths) {
  const direct = await inspect(3510, path)
  const preview = await inspect(5173, path)
  const upgrade = "upgrade-insecure-requests"
  assert.ok(direct.includes(upgrade))
  assert.deepEqual(preview, direct.filter(value=>value !== upgrade))
  report.push({path, status:200, upstreamHttpsUpgrade:true, localHttpUpgrade:false, otherDirectivesUnchanged:true})
}
await writeFile("docs/preview-http.json", JSON.stringify(report,null,2) + "\n")
console.log("PASS local HTTP assets and original upstream policy", paths.length)
