import assert from "node:assert/strict"
import { writeFile } from "node:fs/promises"
import { chromium } from "playwright"

const origin = "http://127.0.0.1:5173"
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "chrome" })
const results = []

async function run(width, height, english) {
  const context = await browser.newContext({ viewport: { width, height } })
  await context.route("**/*", route => route.request().url().startsWith(origin + "/") ? route.continue() : route.abort())
  const page = await context.newPage()
  const lang = english ? "en" : "zh-Hant"
  const label = (zh, en) => english ? en : zh
  const errors = []
  page.on("pageerror", e => errors.push(e.message))
  const button = (zh, en) => page.getByRole("button", { name: label(zh, en), exact: true })
  const rows = page.locator("article")
  const [a, b] = [rows.nth(0), rows.nth(1)]
  const report = { width, lang, overflow: {} }
  async function fit(stage) {
    report.overflow[stage] = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert.equal(report.overflow[stage], 0, stage)
  }
  try {
    await page.goto(origin + "/works/line-bot?lang=" + lang)
    const entry = page.locator('a[href^="/works/quoteflow/app/line"]').first()
    await entry.waitFor()
    await fit("case")
    await entry.click()
    await button("開始體驗", "Start demo").click()
    await page.getByText(/尚無案件|No inquiries yet/).waitFor()
    await fit("empty")
    await button("測試錯誤簽章", "Test an invalid signature").click()
    await page.getByRole("alert").filter({ hasText: /簽章無效|Signature mismatch/ }).waitFor()
    assert.equal(await rows.count(), 0)
    await button("回放事件 A", "Replay event A").click()
    await a.waitFor()
    await button("重送 A", "Redeliver A").click()
    await page.getByText(/相同事件 ID|Duplicate event ID/).waitFor()
    report.rowsAfterRedelivery = await rows.count()
    assert.equal(report.rowsAfterRedelivery, 1)
    await button("回放同文事件 B", "Replay B with the same text").click()
    await b.waitFor()
    assert.equal(await rows.count(), 2)
    assert.equal(await rows.locator("a").count(), 0)
    await fit("inbox")
    await a.locator('[name="customer"]').fill("Maple Demo")
    await a.locator('[name="quantity"]').fill("5")
    await a.getByRole("checkbox").check()
    await a.getByRole("button").press("Enter")
    await a.getByRole("alert").waitFor()
    await page.reload()
    await a.getByRole("alert").filter({ hasText: /模擬失敗|Simulated failure/ }).waitFor()
    report.failedReviewRetained = (await a.innerText()).includes("Maple Demo")
    assert.equal(report.failedReviewRetained, true)
    await fit("failure")
    await button("重試建立草稿", "Retry draft").click()
    await a.locator("a").waitFor()
    await b.locator('[name="customer"]').fill("Pine Demo")
    await b.getByRole("button").click()
    await b.locator("a").waitFor()
    await page.reload()
    await b.locator("a").waitFor()
    report.distinctDrafts = await rows.locator("a").evaluateAll(links => new Set(links.map(link => link.href)).size)
    assert.equal(report.distinctDrafts, 2)
    await fit("drafts")
    await page.screenshot({ path: "docs/line-" + (english ? "mobile" : "desktop") + ".png", fullPage: true })
    const inbox = page.url()
    const original = await a.locator("a").getAttribute("href")
    await a.locator("a").click()
    await page.locator(".qf-heading").filter({ hasText: "Maple Demo" }).waitFor()
    await page.locator(".qf-line").filter({ hasText: "5 坪" }).waitFor()
    await page.locator(".qf-grand").filter({ hasText: "9,450" }).waitFor()
    report.total = Number((await page.locator(".qf-grand strong").innerText()).replace(/\D/g, ""))
    assert.equal(report.total, 9450)
    await fit("quote")
    await page.goto(inbox)
    await b.locator("a").waitFor()
    await page.locator("aside summary").filter({ hasText: /重設體驗|Reset demo/ }).click()
    await button("建立新工作區", "Create new workspace").click()
    await page.getByText(/尚無案件|No inquiries yet/).waitFor()
    assert.equal(await rows.count(), 0)
    await fit("reset")
    await button("回放事件 A", "Replay event A").click()
    await a.locator('[name="customer"]').fill("Cedar Demo")
    await a.getByRole("button").click()
    await a.locator("a").waitFor()
    assert.notEqual(await a.locator("a").getAttribute("href"), original)
    assert.equal(await rows.count(), 1)
    report.resetWithIndependentDraft = true
    assert.deepEqual(errors, [])
    results.push(report)
    console.log("PASS", JSON.stringify(report))
  } catch (error) {
    console.error(page.url(), (await page.locator("body").innerText()).slice(0, 800), errors)
    throw error
  } finally { await context.close() }
}

try {
  if (!process.argv.includes("--mobile")) await run(1366, 930, false)
  if (!process.argv.includes("--desktop")) await run(390, 844, true)
  if (results.length === 2) await writeFile("docs/line-browser.json", JSON.stringify({origin, results}, null, 2) + "\n")
} finally { await browser.close() }
