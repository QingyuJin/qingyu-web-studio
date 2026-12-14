import assert from "node:assert/strict"
import { writeFile } from "node:fs/promises"
import { chromium } from "playwright"

const origin = "http://127.0.0.1:5173"
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "chrome" })
const results = []
const screenOnly = ["flowdesk", "docops", "servicedesk", "fieldops", "watchtower"]
const allowedPost = /^\/api\/floworder\/(?:floworder\/demo\/sandboxes|organizations\/[0-9a-f-]+\/floworder\/messages(?:\/[0-9a-f-]+\/(?:parse|confirm))?)$/

async function fit(page) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, page.url())
}

async function screenshot(page, slug, lang) {
  const path = "/works/" + slug + "?lang=" + lang
  const expected = "/studio/work/" + slug + ".webp"
  await page.goto(origin + path)
  const primary = page.locator("[data-placement=case_hero]")
  await primary.waitFor()
  assert.equal(await primary.getAttribute("href"), expected)
  assert.equal(await primary.getAttribute("data-track"), "screenshot")
  await page.getByText(/本機僅提供既有截圖|Screenshot only in this local preview/).first().waitFor()
  await fit(page)
  await page.locator(".qy-screenshot-button").click()
  const open = page.locator("dialog[open] img")
  await open.waitFor()
  assert.equal(await open.getAttribute("src"), expected)
  await open.evaluate(image => image.decode())
  await page.keyboard.press("Escape")
  const loaded = page.waitForResponse(response => response.url() === origin + expected)
  await primary.click()
  const response = await loaded
  assert.equal(response.status(), 200)
  assert.match(response.headers()["content-type"], /^image\/webp/)
  const dimensions = await page.locator("img").first().evaluate(async image => {
    await image.decode()
    return [image.naturalWidth, image.naturalHeight]
  })
  assert.ok(dimensions.every(n => n >= 400))
  return { slug, image: expected, dimensions, status: response.status() }
}

async function order(page, lang) {
  const message = "國產去骨雞腿排 3 箱"
  const role = name => page.getByRole("link", { name, exact: true }).click()
  const button = name => page.getByRole("button", { name, exact: true })
  async function stock() {
    await button("庫存").click()
    const cell = page.locator("tbody tr").filter({ hasText: "CHKN-001" }).locator("td").nth(3)
    const quantity = Number.parseFloat(await cell.innerText())
    assert.ok(Number.isFinite(quantity))
    await fit(page)
    return quantity
  }
  await page.goto(origin + "/works/floworder?lang=" + lang)
  await page.locator("[data-placement=case_hero]").click()
  await page.locator("#order-message").waitFor()
  assert.equal(new URL(page.url()).pathname, "/works/floworder/app/customer")
  await page.getByText(/隔離工作區/).first().waitFor()
  await fit(page)
  const previous = await page.locator("details summary").count()
  await page.locator("#order-message").fill(message)
  await button("送出訂單訊息").click()
  await page.getByText(/訊息已送出並建立紀錄/).waitFor()
  assert.equal(await page.locator("details summary").count(), previous)
  await role("業務")
  const before = await stock()
  await button("待處理").click()
  await page.getByRole("button").filter({ hasText: message }).click()
  await page.getByRole("button", { name: /使用規則解析/ }).click()
  await page.getByText("規則整理完成，請人工核對").waitFor()
  await fit(page)
  const parsed = await page.locator("article form select").evaluate(el => el.selectedOptions[0].text)
  const units = Number(await page.locator("article form input[type=number]").inputValue())
  assert.match(parsed, /CHKN-001/)
  assert.equal(units, 3)
  const confirm = button("確認並建立正式訂單")
  assert.equal(await confirm.isDisabled(), true)
  await page.getByRole("checkbox").check()
  await confirm.click()
  const notice = await page.getByText(/正式訂單 .* 已建立，庫存交易已寫入/).innerText()
  const orderNo = notice.match(/FO-[0-9-]+/)?.[0]
  assert.ok(orderNo)
  const after = await stock()
  assert.equal(before - after, units)
  await role("老闆")
  await button("系統紀錄").click()
  await page.locator("ol li").filter({ hasText: "確認正式訂單並扣庫" }).first().waitFor()
  await role("客戶")
  await page.locator("#order-message").waitFor()
  await page.reload()
  const order = page.locator("details").filter({ hasText: orderNo })
  await order.locator("summary").click()
  assert.match(await order.innerText(), /國產去骨雞腿排/)
  const current = await page.locator("details summary").count()
  assert.equal(current, previous + 1)
  await fit(page)
  return { parsed, units, before, after, ordersBefore: previous, ordersAfter: current, humanReviewRequired: true, auditEntry: true }
}

try {
  for (const [width, lang] of [[1366, "en"], [390, "zh-Hant"]]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, serviceWorkers: "block" })
    const errors = []
    page.on("pageerror", e => errors.push(e.message))
    page.setDefaultTimeout(12000)
    await page.route("**/*", route => {
      const request = route.request()
      const { origin: destination, pathname } = new URL(request.url())
      const permitted = request.method() === "GET" || (request.method() === "POST" && allowedPost.test(pathname))
      return destination === origin && permitted ? route.continue() : route.abort()
    })
    try {
      const screens = []
      for (const slug of screenOnly) {
        screens.push(await screenshot(page, slug, lang))
        console.log("PASS screenshot", width, slug)
      }
      const floworder = await order(page, lang)
      console.log("PASS FlowOrder", width, floworder)
      assert.deepEqual(errors, [])
      results.push({ width, lang, screens, floworder, errors })
    } finally { await page.close() }
  }
  await writeFile("docs/secondary-browser.json", JSON.stringify({ origin, results }, null, 2) + "\n")
} finally { await browser.close() }
