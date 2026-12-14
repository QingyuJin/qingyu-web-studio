import assert from "node:assert/strict"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { resolve, sep } from "node:path"
import { chromium } from "playwright"
import { studioWorks } from "../../apps/legacy/src/site/studioContent.js"

// Simulate the preview hostname offline, serving only the built studio files.
const config = JSON.parse(readFileSync("vercel.json", "utf8"))
assert.equal(config.outputDirectory, "apps/legacy/dist")
const root = resolve(config.outputDirectory)
const routes = [...config.redirects, ...config.rewrites]
for (const { destination } of routes) assert.match(destination, /^\/(?!\/)/)
for (const work of studioWorks) {
  assert.ok(existsSync(resolve(root, "." + work.caseUrl, "index.html")), work.caseUrl)
  if (work.entryPath.startsWith("/demo/")) {
    const target = routes.find(r => r.source === work.entryPath)?.destination ?? work.entryPath
    assert.ok(existsSync(resolve(root, "." + target, target.endsWith(".html") ? "" : "index.html")), work.entryPath)
  }
}
const origin = "https://qingyu-web-studio-offline.vercel.app"
const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || "chrome"})
const results = []
const forms = []
try {
  for (const [lang,width] of [["en",1360],["zh-Hant",390]]) {
    const page = await browser.newPage({viewport:{width,height:844},offline:true,serviceWorkers:"block"})
    const unexpected = []
    await page.route("**/*", route => {
      const req = route.request()
      const url = new URL(req.url())
      if (/^\/api\/|^\/works\/[^/]+\/app/.test(url.pathname) || req.method() !== "GET") {
        unexpected.push(url.pathname)
        return route.abort()
      }
      if (url.origin !== origin) return route.abort()
      const dir = resolve(root, "." + decodeURIComponent(url.pathname))
      if (!dir.startsWith(root + sep)) return route.abort()
      const path = url.pathname.startsWith("/works/") || url.pathname === "/contact" ? resolve(dir,"index.html") : dir
      return existsSync(path) ? route.fulfill({path}) : route.abort()
    })
    for (const work of studioWorks.filter(w=>w.nature==="product")) {
      await page.goto(origin + work.caseUrl + "?lang=" + lang)
      const link = page.locator("[data-placement=case_hero]")
      await link.waitFor({timeout:6000})
      const href = await link.getAttribute("href")
      assert.equal(href,work.slug==="linebot" ? "/studio/work/line-replay.png" : work.screenshot)
      assert.match(await page.locator(".qy-case-aside").innerText(), /本機|locally/)
      const img = page.locator(".qy-screenshot-button img")
      await img.scrollIntoViewIfNeeded()
      assert.equal(await img.getAttribute("src"),href)
      await img.evaluate(image=>image.decode())
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
      results.push({lang,width,path:work.caseUrl,href})
    }
    await page.goto(origin + "/contact?lang=" + lang)
    const form = page.locator(".qy-contact-form")
    await form.getByRole("note").waitFor({timeout:6000})
    assert.ok(await form.locator("fieldset").evaluate(field => field.disabled))
    assert.ok(await form.locator("textarea").isDisabled())
    assert.ok(await form.locator("button[type=submit]").isDisabled())
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
    assert.deepEqual(unexpected,[])
    forms.push({lang,width,path:"/contact",fieldsDisabled:true,submitDisabled:true})
    await page.close()
  }
  writeFileSync("docs/preview-links.json",JSON.stringify({source:"Built files, offline preview hostname simulation",results,forms},null,2)+"\n")
  console.log("PASS", studioWorks.length, "static cases,", results.length, "workspace links with decoded images,", forms.length, "disabled forms and no API requests")
} finally { await browser.close() }
