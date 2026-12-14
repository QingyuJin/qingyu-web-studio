import assert from "node:assert/strict"
import { writeFile } from "node:fs/promises"
import { chromium, webkit } from "playwright"

const origin = "http://127.0.0.1:5173"
const cases = [
  ["quoteflow", "/works/quoteflow", "/works/quoteflow/app/sales", "Working system", "可操作系統"],
  ["bookcrm", "/works/bookcrm", "/works/bookcrm/app/customer", "Working system", "可操作系統"],
  ["linebot", "/works/line-bot", "/works/quoteflow/app/line", "Event replay only. No live LINE connection.", "事件回放，尚未實機串接"],
  ["rag-consultant", "/works/rag-consultant", "/demo/rag-consultant", "Local retrieval · Sample files", "本機檢索 · 自製文件"],
  ["xinjiang", "/works/xinjiang", "/demo/xinjiang", "Complete website", "完整網站"],
  ["morie", "/works/morie", "/demo/morie", "Simulation", "模擬展示"],
]
const templates = ["beauty", "clinic", "restaurant", "construction", "manufacturing", "saas"]
const useWebKit = process.argv.includes("--webkit")
const browser = useWebKit ? await webkit.launch() : await chromium.launch({ channel: "msedge" })

async function run(width, height, lang) {
  const touch = width === 390
  const choose = (en, zh) => lang === "en" ? en : zh
  const context = await browser.newContext({
    viewport: { width, height }, isMobile: touch, hasTouch: touch, serviceWorkers: "block",
    locale: choose("en-US", "zh-TW"), reducedMotion: "reduce",
  })
  const page = await context.newPage()
  const result = { width, height, lang, input: touch ? "touch" : useWebKit ? "keyboard with explicit link focus" : "keyboard",
    focusedLinks: 0, cases: [], templates: [],
    shopping: [], overflow: {}, errors: [], nonGet: [], blockedExternal: 0 }
  page.on("pageerror", error => result.errors.push(error.message.slice(0, 150)))
  page.setDefaultTimeout(useWebKit ? 18000 : 8000)
  await context.route("**/*", route => {
    const req = route.request()
    if (req.method() !== "GET") result.nonGet.push(req.method())
    if (new URL(req.url()).origin !== origin) result.blockedExternal++
    return req.method() === "GET" && new URL(req.url()).origin === origin ? route.continue() : route.abort()
  })
  const loc = selector => page.locator(selector)
  const goto = path => page.goto(origin + path + "?lang=" + lang, { waitUntil: "domcontentloaded" })
  async function activate(target, key = "Enter") {
    await target.waitFor()
    if (touch) return target.tap()
    // Win WebKit skips anchors for both Tab and Alt+Tab. Keep real traversal for
    // form controls. Count link activations that require explicit focus.
    if (useWebKit && await target.evaluate(el => el.matches("a[href]"))) {
      assert.ok(await target.evaluate(el => el.tabIndex >= 0))
      await target.focus()
      assert.ok(await target.evaluate(el => el === document.activeElement))
      result.focusedLinks++
      return page.keyboard.press(key)
    }
    for (let n = 0; n < 90; n++) {
      if (await target.evaluate(el => document.activeElement === el)) return page.keyboard.press(key)
      await page.keyboard.press("Tab")
    }
    throw new Error("Tab traversal failed for " + target)
  }
  async function fits(stage) {
    const measure = await page.evaluate(async () => {
      await document.fonts.ready
      return [innerWidth, document.documentElement.scrollWidth - innerWidth]
    })
    result.overflow[stage] = measure[1]
    assert.deepEqual(measure, [width, 0], stage)
  }
  async function shop() {
    await loc(".announcement").filter({ hasText: /Demo offer|模擬優惠/i }).waitFor()
    await activate(loc('.product-row .product-image-wrap[href*="botanical-cleansing-gel"]'))
    const add = loc(touch ? ".mobile-buy-bar button" : ".buy-row .button-solid")
    await activate(add)
    await loc(".product-info [role=alert]").filter({ hasText: /Please choose a size|請先選擇容量/i }).waitFor()
    await fits("missing size")
    await activate(loc(".size-selector button").filter({ hasText: "200 mL" }))
    await activate(add)
    const plus = loc(".cart-row .quantity-stepper button").last()
    await activate(plus)
    await activate(plus)
    await loc(".cart-drawer [role=alert]").filter({ hasText: /Stock limit|庫存不足/i }).waitFor()
    const subtotal = loc(".cart-footer [aria-live]")
    assert.equal(await subtotal.textContent(), "NT$3,560")
    await fits("stock limit")
    result.shopping.push("size required, 200 mL × 2 = NT$3,560, third blocked")
    await page.reload()
    await loc(".bag-button span").filter({ hasText: /^2$/ }).waitFor()
    await activate(loc(".bag-button"))
    assert.equal(await subtotal.textContent(), "NT$3,560")
    await activate(loc(".cart-row .quantity-stepper button").first())
    await activate(loc(".cart-footer a"))
    await loc(".checkout-form .eyebrow").filter({ hasText: /Demo checkout|模擬結帳/i }).waitFor()
    assert.equal(await loc(".summary-total dd").textContent(), "NT$1,880")
    assert.equal(await loc(".checkout-layout input:not([type=checkbox]),.checkout-layout textarea").count(), 0)
    await fits("checkout")
    result.shopping.push("reload retains two, one with home delivery NT$1,880")
    await activate(loc(".checkout-outcome input"), "Space")
    const submit = loc(".checkout-submit")
    await activate(submit)
    await loc(".checkout-error button:focus").waitFor()
    await fits("simulated decline")
    await activate(submit)
    await loc(".checkout-complete h1:focus").waitFor()
    await fits("receipt")
    await page.reload()
    await loc(".checkout-empty h1").waitFor()
    await fits("empty bag")
    result.shopping.push("simulated failure, retry, receipt, empty on reload")
  }
  try {
    await goto("/")
    await loc("#selected-work a.qy-work-image").first().waitFor()
    await fits("home")
    await activate(loc("#selected-work a.qy-text-link").first())
    const index = loc(".qy-works-results a.qy-work-image")
    await index.first().waitFor()
    assert.deepEqual(await index.evaluateAll(nodes => nodes.map(node => node.dataset.work)), cases.map(item => item[0]))
    await fits("works")
    for (const [slug, path, destination, en, zh] of cases) {
      if (slug !== "quoteflow") await goto("/works")
      await activate(loc('a.qy-work-image[data-work="' + slug + '"]'))
      const cta = loc(".qy-case-aside a.qy-button")
      await cta.waitFor()
      assert.equal(new URL(page.url()).pathname, path)
      const kind = (await loc(".qy-case-title-meta").textContent()).split("·").at(-1).trim()
      const status = (await loc(".qy-case-aside .qy-meta").textContent()).trim()
      const title = (await cta.textContent()).replace("↗", "").trim()
      assert.equal(status, choose(en, zh))
      const concept = ["morie", "rag-consultant"].includes(slug)
      assert.equal(kind, slug === "xinjiang" ? choose("Client project", "客戶專案")
        : concept ? choose("Concept study", "概念作品") : choose("Independent build", "自主開發"))
      assert.equal(title, slug === "linebot" ? choose("Replay signed events", "回放簽章事件") : choose("Open demonstration", "開啟展示"))
      assert.equal(await cta.getAttribute("href"), destination + "?lang=" + lang)
      await fits(path)
      await activate(cta)
      await page.waitForURL(url => url.pathname.replace(/\/$/, "") === destination)
      if (slug === "xinjiang") await loc("#services h3").first().waitFor()
      else if (slug === "rag-consultant") await loc("#policy-question").waitFor()
      else if (slug === "morie") await loc(".hero-copy").waitFor()
      else await page.getByRole("button", { name: /開始體驗|Start demo/ }).first().waitFor()
      await fits(destination)
      result.cases.push({ path, kind, status, title, destination })
      console.log(width, slug, "passed")
      if (slug === "morie") await shop()
    }
    for (const [i, slug] of templates.entries()) {
      await goto("/showcase")
      const card = loc(".op-catalog-card").nth(i)
      const link = card.locator(touch ? ".op-catalog-preview" : ".op-catalog-content a")
      assert.equal(await link.getAttribute("href"), "/onepage/" + slug + "?lang=" + lang)
      if (!i) await fits("showcase")
      await activate(link)
      await loc(".opx-" + slug).waitFor()
      const notice = await loc(".opx-notice").textContent()
      assert.equal(notice, choose("Industry concept using sample content", "產業概念展示 非實際品牌"))
      const action = loc(".opx-header-cta")
      const target = await action.getAttribute("href")
      const referral = slug === "beauty" ? "/works/bookcrm" : slug === "construction" ? "/works/quoteflow" : null
      assert.equal(target, referral ? referral + "?lang=" + lang : "/contact?case=" + slug + "&type=landing&lang=" + lang)
      await fits(slug)
      await activate(action)
      await loc(referral ? ".qy-case" : ".qy-contact-form .qy-form-reference").waitFor()
      assert.equal(page.url(), origin + target)
      result.templates.push({ slug, notice, target })
    }
    assert.deepEqual(result.nonGet, [])
    assert.deepEqual(result.errors, [])
    console.log("PASS", width, lang, result.cases.length, "cases,", result.templates.length, "templates,", result.shopping.length, "shopping checks")
    return result
  } catch (error) {
    console.error(width, page.url(), (await loc("body").innerText()).slice(0, 180), result.errors, result.nonGet)
    throw error
  } finally { await context.close() }
}

try {
  const checks = await Promise.allSettled([run(1366, 930, "en"), run(390, 844, "zh-Hant")])
  const failures = checks.filter(entry => entry.status === "rejected")
  if (failures.length) throw new AggregateError(failures.map(check => check.reason), "Viewport checks failed")
  const report = {
    origin, browser: useWebKit ? "Playwright WebKit" : "Microsoft Edge",
    engine: useWebKit ? "WebKit" : "Chromium", version: browser.version(), capturedAt: new Date().toISOString(),
    results: checks.map(check => check.value),
  }
  const filename = useWebKit ? "viewports-webkit.json" : "viewports.json"
  await writeFile(new URL("../../docs/" + filename, import.meta.url), JSON.stringify(report, null, 2) + "\n")
} finally { await browser.close() }
