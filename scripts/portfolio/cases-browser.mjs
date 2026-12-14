import assert from "node:assert/strict"
import { chromium } from "playwright"
import { writeFile } from "node:fs/promises"
import { studioWorks } from "../../apps/legacy/src/site/studioContent.js"

const results = []
const origin = "http://127.0.0.1:5173"
const order = ["quoteflow", "bookcrm", "linebot", "rag-consultant", "xinjiang", "morie"]
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "chrome" })

async function verifyIndex(locale, width) {
  const page = await browser.newPage({ viewport: { width, height: 850 } })
  const errors = []
  page.on("pageerror", (error) => errors.push(error.message))
  await page.route("**/*", (route) => {
    const request = route.request()
    return request.url().startsWith(origin + "/") && request.method() === "GET" ? route.continue() : route.abort()
  })
  const fits = async () => {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, page.url())
  }
  async function checkOrder(parent, expected) {
    const cards = page.locator(parent + " a.qy-work-image")
    await cards.first().waitFor()
    assert.deepEqual(await cards.evaluateAll((links) => links.map((link) => link.dataset.work)), expected)
    await fits()
  }
  await page.goto(origin + "/?lang=" + locale, { waitUntil: "domcontentloaded" })
  await checkOrder("#selected-work", order.slice(0, 3))
  await page.locator("#selected-work a.qy-text-link").first().click()
  await checkOrder(".qy-works-results", order)
  for (const slug of order) {
    const work = studioWorks.find((entry) => entry.slug === slug)
    await page.locator(`a.qy-work-image[data-work="${slug}"]`).click()
    await page.locator(".qy-case").waitFor()
    assert.equal(new URL(page.url()).pathname, work.caseUrl)
    assert.equal(new URL(page.url()).searchParams.get("lang"), locale)
    const href = await page.locator(".qy-case-aside a.qy-button").getAttribute("href")
    assert.equal(new URL(href, origin).pathname, work.entryPath)
    if (locale === "en") assert.doesNotMatch(await page.locator(".qy-case").innerText(), /[\u3400-\u9fff]/u)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert.equal(overflow, 0, page.url())
    await page.locator(".qy-screenshot-button").click()
    await page.locator("dialog[open] img").evaluate((img) => img.decode())
    const image = await page.locator("dialog[open] img").evaluate((img) => ({
      path: new URL(img.src).pathname, width: img.naturalWidth, height: img.naturalHeight,
    }))
    assert.ok(image.width > 0 && image.height > 0)
    await page.keyboard.press("Escape")
    await page.locator("dialog[open]").waitFor({ state: "hidden" })
    let playback
    if (slug === "quoteflow") {
      await page.locator(".qy-watch").click()
      const player = page.locator("dialog[open] video")
      await page.waitForFunction(() => {
        const video = document.querySelector("dialog[open] video")
        return video?.currentTime > 0 && video.textTracks[0]?.activeCues?.length > 0
      }, null, { timeout: 8000 })
      playback = await player.evaluate(v => ({
        seconds: v.duration, language: v.textTracks[0].language, captions: v.textTracks[0].cues.length,
        overflow: v.closest("dialog").scrollWidth - v.closest("dialog").clientWidth,
      }))
      assert.deepEqual(playback, { seconds: 60, language: "en", captions: 10, overflow: 0 })
      await page.keyboard.press("Escape")
      await page.waitForFunction(() => document.querySelector("video").paused)
    }
    results.push({ locale, width, path: new URL(page.url()).pathname, href, image, overflow, playback })
    await page.locator(".qy-case-hero>a").click()
    await page.locator(".qy-works-results").waitFor()
  }
  assert.deepEqual(errors, [])
  console.log(locale, width, "home, index, six cases and zoomed images passed")
  await page.close()
}

try {
  for (const locale of ["zh-Hant", "en"]) {
    for (const width of [390, 1280]) await verifyIndex(locale, width)
  }
  const report = { origin, order, cases: results.length, results }
  await writeFile(new URL("../../docs/portfolio-cases.json", import.meta.url), JSON.stringify(report, null, 2) + "\n")
} finally {
  await browser.close()
}
