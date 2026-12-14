import assert from "node:assert/strict"
import { writeFile } from "node:fs/promises"
import { chromium } from "playwright"

const origin = "http://127.0.0.1:5173"
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "chrome" })
const results = []

async function run(width, height, locale, suffix) {
  const touch = suffix === "mobile"
  const context = await browser.newContext({
    viewport: { width, height }, isMobile: touch, hasTouch: touch, serviceWorkers: "block",
    locale: touch ? "zh-TW" : "en-US", timezoneId: "Asia/Taipei",
  })
  const page = await context.newPage()
  page.setDefaultTimeout(12000)
  const report = { width, height, locale, interaction: touch ? "touch" : "keyboard", states: [], overflow: {}, errors: [], writes: [] }
  page.on("pageerror", error => report.errors.push(error.message.slice(0, 180)))
  await context.route("**/*", route => {
    const request = route.request()
    if (!["GET", "HEAD"].includes(request.method())) {
      if (page.url().includes("/demo/morie")) report.writes.push(request.method())
      return route.abort()
    }
    return request.url().startsWith(origin + "/") ? route.continue() : route.abort()
  })
  const locate = selector => page.locator(selector)
  async function verify(label) {
    const delta = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert.ok(delta <= 0, label + " overflows by " + delta)
    report.overflow[label] = delta
  }
  const focused = el => el.evaluate(node => node === document.activeElement)
  // Use real sequential focus navigation, including from the portfolio's case CTA.
  async function activate(el, key = "Enter") {
    await el.waitFor()
    if (touch) return el.tap()
    for (let i = 0; i < 90; i++) {
      if (await focused(el)) return page.keyboard.press(key)
      await page.keyboard.press("Tab")
    }
    throw new Error("Cannot reach " + el + " using Tab")
  }
  const bag = locate(".bag-button")
  const dialog = page.getByRole("dialog")
  const close = locate(".drawer-header button")
  const checkout = locate(".cart-footer a")
  const subtotal = locate(".cart-footer [aria-live]")
  const amount = locate(".summary-total dd")
  const submit = locate(".checkout-submit")
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem("morie-cart")).state.items)
  const bagLine = quantity => [{ slug: "botanical-cleansing-gel", size: "200 mL", quantity }]
  async function dismiss(returnTo) {
    if (touch) await activate(close)
    else await page.keyboard.press("Escape")
    await dialog.waitFor({ state: "hidden" })
    if (!touch) assert.ok(await focused(returnTo), "dialog must restore keyboard focus")
  }
  try {
    await page.goto(origin + "/works/morie?lang=" + locale)
    const cta = locate('a[data-placement="case_hero"][href^="/demo/morie"]')
    await cta.waitFor()
    await verify("case")
    await activate(cta)
    await page.waitForURL(url => ["/demo/morie", "/demo/morie/"].includes(url.pathname))
    await page.waitForFunction(lang => document.documentElement.dataset.locale === lang, locale)
    report.demoCanonical = await locate('link[rel="canonical"]').getAttribute("href")
    assert.equal(new URL(report.demoCanonical).pathname, "/works/morie")
    await locate(".announcement").filter({ hasText: /模擬優惠|Demo offer/i }).waitFor()
    await verify("shop")
    await activate(bag)
    await locate(".empty-cart").waitFor()
    assert.equal(await checkout.count(), 0)
    await dismiss(bag)
    report.states.push("empty bag, no checkout")
    await activate(locate('.product-row .product-image-wrap[href*="botanical-cleansing-gel"]'))
    const add = locate(touch ? ".mobile-buy-bar button" : ".buy-row .button-solid")
    await activate(add)
    await page.getByRole("alert").filter({ hasText: /請先選擇容量|Please choose a size/i }).waitFor()
    const sizes = locate(".size-selector button")
    assert.ok(await focused(sizes.first()))
    await verify("missingSize")
    await activate(sizes.filter({ hasText: "200 mL" }))
    await locate('.size-selector button[aria-pressed=true]').filter({ hasText: "200 mL" }).waitFor()
    await activate(add)
    await dialog.waitFor()
    assert.equal(await subtotal.textContent(), "NT$1,780")
    if (!touch) {
      assert.ok(await focused(close))
      await page.keyboard.press("Shift+Tab")
      assert.ok(await focused(checkout))
      await page.keyboard.press("Tab")
      assert.ok(await focused(close))
      report.states.push("Tab and Shift+Tab wrap inside bag, Escape returns focus")
    }
    const stepper = locate(".cart-row .quantity-stepper button")
    await activate(stepper.last())
    assert.equal(await subtotal.textContent(), "NT$3,560")
    await activate(stepper.last())
    await dialog.getByRole("alert").filter({ hasText: /庫存不足|Stock limit/i }).waitFor()
    assert.equal(await subtotal.textContent(), "NT$3,560")
    assert.deepEqual(await stored(), bagLine(2))
    await verify("stockLimit")
    await page.waitForFunction(() => {
      const panel = document.querySelector(".cart-drawer")
      const meter = document.querySelector(".shipping-meter span")
      return panel && panel.getBoundingClientRect().right <= innerWidth + 0.1
        && meter && meter.offsetWidth === meter.parentElement.offsetWidth
    })
    await page.screenshot({ path: "docs/morie-stock-" + suffix + ".png" })
    report.states.push("size required, 200 mL × 2 = NT$3,560, third unit blocked")
    await page.reload()
    await page.waitForFunction(() => document.querySelector(".bag-button span")?.textContent === "2")
    await activate(bag)
    assert.equal(await subtotal.textContent(), "NT$3,560")
    await activate(stepper.first())
    assert.equal(await subtotal.textContent(), "NT$1,780")
    await activate(checkout)
    await locate(".checkout-form .eyebrow").filter({ hasText: /模擬結帳|Demo checkout/i }).waitFor()
    assert.equal(await amount.textContent(), "NT$1,880")
    assert.deepEqual(await locate(".checkout-layout input, .checkout-layout textarea").evaluateAll(nodes => nodes.map(node => node.type)), ["checkbox"])
    await verify("checkout")
    await activate(locate(".delivery-options button").last())
    assert.equal(await amount.textContent(), "NT$1,780")
    report.states.push("reload retains bag, delivery NT$1,880, pickup NT$1,780, no personal/payment inputs")
    await activate(locate(".checkout-outcome input"), "Space")
    await activate(submit)
    await locate('.checkout-layout[aria-busy="true"] .checkout-submit:disabled').waitFor()
    const error = locate(".checkout-error")
    await error.filter({ hasText: /模擬付款失敗|Simulated payment failed/i }).waitFor()
    await verify("failure")
    assert.deepEqual(await stored(), bagLine(1))
    const back = error.locator("button")
    await page.locator(".checkout-error button:focus").waitFor()
    await error.evaluate(node => window.scrollBy({ top: node.getBoundingClientRect().bottom - window.innerHeight + 210, behavior: "instant" }))
    await page.screenshot({ path: "docs/morie-" + suffix + ".png" })
    await activate(back)
    assert.equal(await subtotal.textContent(), "NT$1,780")
    await dismiss(back)
    assert.equal(await amount.textContent(), "NT$1,780")
    await activate(submit)
    await locate(".checkout-complete strong").filter({ hasText: /DEMO-/ }).waitFor()
    await locate(".checkout-complete h1:focus").waitFor()
    assert.deepEqual(await stored(), [])
    await verify("success")
    await page.reload()
    await locate(".checkout-empty h1").waitFor()
    await verify("emptyCheckout")
    report.states.push("pending submit disabled, simulated failure, back to bag, retry, receipt, reload empty")
    await activate(locate(".checkout-empty a"))
    await activate(locate('.catalog-grid .product-image-wrap[href*="balancing-botanical-toner"]'))
    const soldOut = sizes.filter({ hasText: /已售完|Sold out/i })
    await soldOut.waitFor()
    assert.ok(await soldOut.isDisabled())
    assert.match(await soldOut.textContent(), /200 mL/)
    report.states.push("empty checkout leads to catalog, 200 mL toner disabled")
    await verify("soldOut")
    assert.deepEqual(report.errors, [])
    assert.deepEqual(report.writes, [])
    results.push(report)
    console.log("PASS", JSON.stringify(report))
  } catch (error) {
    console.error("MORIÉ at", width, page.url(), (await locate("body").innerText()).slice(0, 580), report)
    throw error
  } finally { await context.close() }
}

try {
  await run(1366, 930, "en", "desktop")
  await run(390, 844, "zh-Hant", "mobile")
  await writeFile("docs/morie-browser.json", JSON.stringify({ origin, capturedAt: new Date().toISOString(), results }, null, 2) + "\n")
} finally { await browser.close() }
