import assert from "node:assert/strict"
import { writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { onepageContact, onepageTemplates } from "../../apps/legacy/src/onepage/onepageData.js"
import { getIndustryUi, localizeOnepageTemplate } from "../../apps/legacy/src/onepage/onepageI18n.js"

const standalone = process.argv.includes("--standalone")
const origin = standalone ? "http://127.0.0.1:5189" : "http://127.0.0.1:5173"
const expected = {
  beauty: ["/works/bookcrm", "查看預約案例", "View booking case"],
  clinic: ["/contact", "洽詢診所網站", "Discuss a clinic site"],
  restaurant: ["/contact", "洽詢餐飲網站", "Discuss a dining site"],
  construction: ["/works/quoteflow", "查看估價案例", "View quote case"],
  manufacturing: ["/contact", "洽詢製造網站", "Discuss a manufacturing site"],
  saas: ["/contact", "洽詢軟體網站", "Discuss a software site"],
}
const checks = []
const writes = []
const errors = []
const decoded = new Set()
const root = new URL("../../apps/legacy/", import.meta.url)

async function temporaryServer() {
  const { createServer } = createRequire(new URL("package.json", root))("vite")
  process.env.VITE_PORTFOLIO_LOCAL = "1"
  return (await createServer({
    root: fileURLToPath(root), envDir: false, mode: "test",
    server: { host: "127.0.0.1", port: 5189, strictPort: true },
  })).listen()
}

async function tabTo(page, locator) {
  for (let count = 0; count < 45; count++) {
    await page.keyboard.press("Tab")
    if (await locator.evaluate((node) => node === document.activeElement)) {
      assert.ok(await locator.evaluate((node) => {
        const style = getComputedStyle(node)
        return node.matches(":focus-visible") && style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0
      }), "Missing keyboard focus indicator")
      return
    }
  }
  throw new Error("Cannot reach " + locator + " from " + page.url())
}

async function measure(page, selector) {
  const excess = await page.locator(selector).evaluate((root) => Math.max(
    document.documentElement.scrollWidth - innerWidth, root.scrollWidth - root.clientWidth,
    ...Array.from(root.querySelectorAll("h1,h2,h3,.opx-header,.opx-hero"), (el) => el.scrollWidth - el.clientWidth),
  ))
  assert.equal(excess, 0, page.url())
  return excess
}

async function verifyContact(page, slug, locale) {
  await page.locator(".qy-contact-form .qy-form-reference").waitFor()
  const url = new URL(page.url())
  assert.equal(url.pathname, "/contact")
  assert.equal(url.searchParams.get("case"), slug)
  assert.equal(url.searchParams.get("type"), "landing")
  assert.equal(url.searchParams.get("lang"), locale)
  for (const name of ["message", "contact"]) {
    const field = page.locator(`.qy-contact-form [name="${name}"][required]`)
    assert.equal(await field.inputValue(), "")
  }
}

async function run(browser, width, locale) {
  const page = await browser.newPage({
    viewport: { width, height: 850 }, reducedMotion: "reduce", hasTouch: width < 600,
  })
  page.setDefaultTimeout(8000)
  page.on("pageerror", (error) => errors.push(error.message))
  await page.route("**/*", (route) => {
    const request = route.request()
    if (request.method() !== "GET") writes.push(request.method())
    return request.method() === "GET" && request.url().startsWith(origin + "/") ? route.continue() : route.abort()
  })
  const hub = "/showcase?lang=" + locale
  const cards = page.locator(".op-catalog-card")
  await page.goto(origin + hub)
  await cards.first().waitFor()
  assert.equal(await cards.count(), 6)
  assert.equal(await page.locator(".op-hub-mosaic a").count(), 6)
  assert.equal(await page.locator(".op-hub-contact a").first().getAttribute("href"), onepageContact.lineUrl)
  assert.equal(await page.locator(".op-hub-contact a").last().getAttribute("href"), "mailto:" + onepageContact.email)
  assert.equal(await page.locator(".op-hub-actions a").last().getAttribute("href"), "/contact?type=landing&lang=" + locale)
  await measure(page, ".onepage-hub")
  const toggle = page.locator(".op-preview-switch button").last()
  await tabTo(page, toggle)
  await page.keyboard.press("Space")
  await page.locator(".op-catalog-grid.preview-mobile").waitFor()
  assert.equal(await toggle.getAttribute("aria-pressed"), "true")
  await measure(page, ".onepage-hub")

  for (const [index, entry] of onepageTemplates.entries()) {
    const { slug, brand, title, images, hero } = localizeOnepageTemplate(entry, locale)
    const [path, zh, en] = expected[slug]
    const label = locale === "en" ? en : zh
    const route = "/onepage/" + slug + "?lang=" + locale
    const contact = "/contact?case=" + slug + "&type=landing&lang=" + locale
    const target = path === "/contact" ? contact : path + "?lang=" + locale
    const card = cards.nth(index)
    const preview = card.locator(".op-catalog-preview")
    const action = card.locator(".op-catalog-content a")
    assert.equal(await card.locator("h3").textContent(), brand)
    assert.ok((await action.getAttribute("aria-label")).includes(brand))
    for (const link of [page.locator(".op-hub-mosaic a").nth(index), preview, action]) {
      assert.equal(await link.getAttribute("href"), route)
    }
    assert.equal(await preview.locator("img").getAttribute("src"), hero)
    await preview.scrollIntoViewIfNeeded()
    await preview.locator("img").evaluate((image) => image.decode())
    if (width < 600) await preview.tap()
    else {
      await tabTo(page, action)
      await page.keyboard.press("Enter")
    }
    await page.locator(".opx-" + slug).waitFor()
    assert.equal(page.url(), origin + route)
    assert.equal(await page.locator(".opx-hero h1").textContent(), title)
    assert.equal(await page.locator(".opx-notice").textContent(), getIndustryUi(locale).concept)
    assert.equal(await page.locator(".opx-page form").count(), 0)
    for (const id of await page.locator(".opx-header nav a").evaluateAll((links) => links.map((a) => a.hash))) {
      assert.equal(await page.locator(id).count(), 1)
    }
    const paths = await page.locator(".opx-page img").evaluateAll((all) => Promise.all(all.map(async (image) => {
      if (!image.alt.trim()) throw new Error("Missing image description")
      // Mobile layouts hide some desktop gallery items. Decode their files too.
      if (!image.getClientRects().length) {
        const probe = new Image()
        probe.src = image.src
        await probe.decode()
      } else {
        image.scrollIntoView({ block: "center", behavior: "instant" })
        await image.decode()
      }
      return new URL(image.src).pathname
    })))
    assert.deepEqual(paths.toSorted(), images.toSorted())
    paths.forEach((path) => decoded.add(path))
    const overflow = await measure(page, ".opx-page")
    for (const selector of [".opx-header-cta", ".opx-hero-copy > a"]) {
      assert.equal(await page.locator(selector).textContent(), label)
      assert.equal(await page.locator(selector).getAttribute("href"), target)
    }
    assert.equal(await page.locator(".opx-cta a").first().getAttribute("href"), contact)
    assert.equal(await page.locator(".opx-cta a").last().getAttribute("href"), hub)
    if (slug === "saas") {
      const controls = page.locator(".opx-dashboard-tabs button")
      const status = page.locator(".opx-dashboard [role=status]")
      for (const index of [0, 1, 2]) {
        await tabTo(page, controls.nth(index))
        await page.keyboard.press("Space")
        assert.equal(await controls.nth(index).getAttribute("aria-pressed"), "true")
        assert.equal(await status.locator("p").textContent(), getIndustryUi(locale).tabs[index][2])
      }
    }
    await tabTo(page, page.locator(".opx-header-cta"))
    await page.keyboard.press("Enter")
    if (path === "/contact") await verifyContact(page, slug, locale)
    else {
      await page.locator(".qy-case").waitFor()
      assert.equal(page.url(), origin + target)
    }
    await page.goBack()
    await page.locator(".opx-" + slug).waitFor()
    if (path !== "/contact") {
      await page.locator(".opx-cta a").first().click()
      await verifyContact(page, slug, locale)
      await page.goBack()
      await page.locator(".opx-" + slug).waitFor()
    }
    await page.locator(".opx-cta a").last().click()
    await cards.first().waitFor()
    assert.equal(page.url(), origin + hub)
    checks.push({ locale, width, route, card: width < 600 ? "tap" : "Tab + Enter", images: paths.length,
      overflow, label, keyboardDestination: target, contact })
  }
  console.log(width, locale, "six template routes, images, keyboard and CTAs passed")
  await page.close()
}

const server = standalone && await temporaryServer()
try {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "chrome" })
  try {
    for (const width of [390, 1280]) for (const locale of ["zh-Hant", "en"]) await run(browser, width, locale)
  } finally {
    await browser.close()
  }
  assert.equal(decoded.size, 35)
  assert.deepEqual(errors, [])
  assert.deepEqual(writes, [])
  const result = { origin, uniqueImages: decoded.size, nonGetRequests: writes.length, pageErrors: errors.length, checks }
  await writeFile(new URL("../../docs/showcase-verification.json", import.meta.url), JSON.stringify(result, null, 2) + "\n")
} finally {
  if (server) await server.close()
}
