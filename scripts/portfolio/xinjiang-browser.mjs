import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFile, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"

const standalone = process.argv.includes("--standalone")
const checkLinks = process.argv.includes("--check-public-links")
const origin = standalone ? "http://127.0.0.1:5189" : "http://127.0.0.1:5173"
const site = "https://xinjiang-website.vercel.app/"
const root = new URL("../../apps/legacy/", import.meta.url)
const screenshot = "/studio/work/xinjiang-v2.webp"
const screenshotFile = await readFile(new URL("public" + screenshot, root))
const report = {
  origin,
  screenshot,
  sha256: createHash("sha256").update(screenshotFile).digest("hex"),
  publicLinks: [],
  browser: [],
}
const profiles = new Set()

async function temporaryServer() {
  const { createServer } = createRequire(new URL("package.json", root))("vite")
  process.env.VITE_PORTFOLIO_LOCAL = "1"
  const app = await createServer({
    root: fileURLToPath(root),
    envDir: false,
    mode: "test",
    server: { host: "127.0.0.1", port: 5189, strictPort: true },
  })
  return app.listen()
}

async function checkPublicLink(url) {
  // No browser context, cookies, analytics, form requests or redirects.
  const client = url === site
  const result = { host: new URL(url).hostname, status: null, verified: false }
  try {
    const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(12000) })
    result.status = response.status
    const html = await response.text()
    const title = html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] ?? ""
    result.verified = response.ok && (client ? /鑫匠/.test(title) : /PRO360/i.test(title))
  } catch (error) {
    result.error = error.cause?.code || error.name
  }
  return result
}

async function walkthrough(browser, width, locale) {
  const page = await browser.newPage({ viewport: { width, height: 860 }, reducedMotion: "reduce" })
  const errors = []
  const writes = []
  page.on("pageerror", (error) => errors.push(error.message))
  await page.route("**/*", (route) => {
    const req = route.request()
    if (req.method() !== "GET") writes.push(req.method())
    return req.method() === "GET" && req.url().startsWith(origin + "/") ? route.continue() : route.abort()
  })
  const visible = (selector) => page.locator(selector).first().waitFor({ state: "visible" })
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  await page.goto(origin + "/works?lang=" + locale)
  await page.locator('a.qy-work-image[data-work="xinjiang"]').click()
  await visible(".qy-case")
  assert.equal(new URL(page.url()).pathname, "/works/xinjiang")
  assert.equal(await overflow(), 0)
  assert.equal(await page.locator(".qy-case-features li").count(), 3)
  assert.equal(await page.locator(".qy-screenshot-button img").getAttribute("src"), screenshot)
  assert.equal(await page.locator('.qy-case-aside a[rel="noreferrer"]').getAttribute("href"), site)
  await page.locator(".qy-case-aside .qy-button").click()
  await visible("#services h3")
  assert.equal(new URL(page.url()).pathname, "/demo/xinjiang")
  assert.equal(await page.locator('link[rel="canonical"]').getAttribute("href"), site)
  const services = await page.locator("#services h3").allTextContents()
  assert.equal(services.length, 7)
  assert.ok(services.includes("磁磚修補"))
  assert.equal(await page.locator('#services a[href="#inquiry"]').count(), services.length)
  await page.locator('#top a[href="#projects"]').click()
  await page.waitForURL("**#projects")
  const photographs = []
  for (const image of await page.locator("#projects img").all()) {
    await image.scrollIntoViewIfNeeded()
    const details = await image.evaluate(async (img) => {
      await img.decode()
      return { width: img.naturalWidth, height: img.naturalHeight, rendered: img.clientWidth,
        project: !!img.closest("article"), alt: !!img.alt.trim() }
    })
    assert.ok(details.rendered > 0 && details.width > 0 && details.height > 0 && details.alt)
    if (width === 390 || details.project) assert.ok(details.width >= details.rendered)
    photographs.push(details)
  }
  const projects = await page.locator("#projects article").count()
  assert.equal(projects, 8)
  assert.equal(photographs.length, 12)
  await page.getByRole("heading", { name: "浴室磁磚整間翻新" }).waitFor()
  await page.locator('#projects a[href="#inquiry"]').click()
  await page.waitForURL("**#inquiry")
  const form = page.locator("#inquiry form")
  await form.getByLabel("工程項目").waitFor()
  await form.getByLabel("電話 / LINE").waitFor()
  assert.ok(await form.locator("select option").allTextContents().then((options) => options.includes("磁磚修補")))
  assert.equal(await page.locator('#top a[href="#inquiry"]').count(), 1)
  // Compare the phone destinations in memory. Do not call, copy or record them.
  const phone = (section) => page.locator(section + ' a[href^="tel:"]').getAttribute("href")
  const destination = await phone("#contact")
  assert.match(destination, /^tel:[+\d -]{8,}$/)
  assert.equal(await phone("#top"), destination)
  assert.equal(await phone("#inquiry"), destination)
  const links = await page.locator('#contact a[href^="https://"]').evaluateAll((items) => items.map((item) => item.href))
  for (const link of links) {
    assert.ok(/^https:\/\/www\.pro360\.com\.tw\/service\/[\w-]+\/?$/.test(link))
    profiles.add(link)
  }
  const excess = await overflow()
  assert.equal(excess, 0)
  assert.deepEqual(writes, [])
  assert.deepEqual(errors, [])
  const minRatio = Math.min(...photographs.map(({ width, rendered }) => width / rendered))
  const upscaled = photographs.filter((image) => image.width < image.rendered)
  report.browser.push({ locale, width, services: services.length, projects, decodedPhotos: photographs.length,
    minimumImageToDisplayWidth: Number(minRatio.toFixed(2)), upscaled, inquiry: "#inquiry", phoneTargetsAgree: true,
    overflow: excess, nonGetRequests: writes.length, pageErrors: errors.length })
  await page.close()
}

const app = standalone && await temporaryServer()
try {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "chrome" })
  try {
    for (const width of [390, 1280]) {
      for (const locale of ["zh-Hant", "en"]) await walkthrough(browser, width, locale)
    }
  } finally {
    await browser.close()
  }
  if (checkLinks) report.publicLinks = await Promise.all([site, ...profiles].map(checkPublicLink))
  const output = checkLinks ? "xinjiang-verification.json" : "xinjiang-local.json"
  await writeFile(new URL("../../docs/" + output, import.meta.url), JSON.stringify(report, null, 2) + "\n")
  console.table(report.browser)
  console.table(report.publicLinks)
  if (report.publicLinks.some((link) => !link.verified)) process.exitCode = 1
} finally {
  if (app) await app.close()
}
