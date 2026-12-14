import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { writeFile } from "node:fs/promises"
import { setTimeout as delay } from "node:timers/promises"
import { chromium, request } from "playwright"

const origin = "http://127.0.0.1:5173"
const browser = await chromium.launch({ channel:process.env.BROWSER_CHANNEL || "chrome" })
const results = []
// A transient Windows sharing error on a report must not replay a reservation or debit.
async function saveEvidence(path, data) {
  for (let attempt = 0; ; attempt++) {
    try {
      await writeFile(path, data)
      return
    } catch (error) {
      if (process.platform !== "win32" || attempt >= 4 || error.syscall !== "open" ||
          !["EBUSY", "EPERM", "UNKNOWN"].includes(error.code)) throw error
      await delay(200 * 2 ** attempt)
    }
  }
}
const click = (root, name) => root.getByRole("button", {name,exact:true}).click()
const role = (page,name) => page.getByRole("link", {name,exact:true}).click()
const field = (page,label) => page.getByLabel(label)
const friday = new Date(Date.now() + 15 * 86400000)
while (friday.getUTCDay() !== 5) friday.setUTCDate(friday.getUTCDate()+1)
const date = friday.toISOString().slice(0,10)

async function run(width, height, suffix) {
  const context = await browser.newContext({
    viewport:{width,height},hasTouch:width<500,isMobile:width<500,
    locale:"zh-TW",timezoneId:"Asia/Taipei",serviceWorkers:"block",
  })
  await context.route("**/*", route => route.request().url().startsWith(origin + "/") ? route.continue() : route.abort())
  const page = await context.newPage()
  page.setDefaultTimeout(16000)
  const errors = []
  page.on("pageerror", error => errors.push(error.message.slice(0,140)))
  const report = {width,height,overflow:{},states:[],errors}
  async function verify(name) {
    const delta = await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)
    assert.ok(delta<=0, name+" overflows at "+width+"px")
    report.overflow[name]=delta
  }
  try {
    await page.goto(origin+"/works/bookcrm?lang=zh-Hant")
    await page.locator('a[href^="/works/bookcrm/app/customer"]').first().waitFor()
    await verify("case")
    await page.locator('a[href^="/works/bookcrm/app/customer"]').first().click()
    // Hold the real request until the disabled progress state is observable.
    const gate = Promise.withResolvers()
    await page.route("**/api/bookcrm/bookcrm/demo/sandboxes", async route => {
      await gate.promise
      await route.continue()
    }, { times:1 })
    try {
      await click(page,"開始體驗")
      const progress = page.getByRole("button",{name:"正在準備工作室…"})
      await progress.waitFor()
      assert.ok(await progress.isDisabled())
      report.states.push("pending, duplicate click disabled")
    } finally { gate.resolve() }
    await page.getByRole("heading",{name:"今天想預約什麼？"}).waitFor()
    await page.getByText("這裡還沒有預約").waitFor()
    report.states.push("empty")
    await click(page,"開始預約")
    await page.getByRole("button",{name:/深層淨膚管理/}).first().click()
    const available = page.waitForResponse(r=>r.url().includes("/availability?") && r.url().includes(date))
    await field(page,"日期").fill(date)
    const result = await available
    const slot = (await result.json())[0]
    assert.equal(slot.staff_name,"Amy")
    assert.ok((await field(page,"分店").locator("option:checked").textContent()).includes("台南"))
    const params = new URL(result.url())
    const api = origin + params.pathname.split("/availability")[0]
    const chosenDate = await field(page,"日期").inputValue()
    await page.locator(".bc-slot").first().click()
    await verify("choose")
    await click(page,"下一步")

    // A second test browser takes the slot after it has been selected. Both
    // requests pass through the real BFF and database. No response is mocked.
    const second = await request.newContext({ storageState:await context.storageState(),extraHTTPHeaders:{origin} })
    try {
      const issue = await second.post(origin+"/api/bookcrm/bookcrm/demo/perspective",{data:{role:"customer",seat:"B"}})
      assert.equal(issue.status(),201)
      const rival = await second.post(api+"/appointments",{data:{
        serviceId:params.searchParams.get("serviceId"),branchId:params.searchParams.get("branchId"),
        staffId:slot.staff_id,startsAt:slot.starts_at,idempotencyKey:randomUUID(),
      }})
      assert.equal(rival.status(),201)
      await click(page,"確認預約")
      await page.getByRole("alert").filter({hasText:"剛被預約"}).waitFor()
      await page.getByText("已更新可預約時段，請重新選擇。").waitFor()
      assert.equal(await field(page,"日期").inputValue(),chosenDate)
      assert.equal(await field(page,"人員").inputValue(),slot.staff_id)
      await page.getByText(/深層淨膚管理 · 90 分鐘/).waitFor()
      report.states.push("409 with retained service, date and staff")
      await verify("conflict")
      if (width < 500) {
        await page.getByRole("alert").filter({hasText:"剛被預約"}).scrollIntoViewIfNeeded()
        await saveEvidence("docs/bookcrm-conflict.png", await page.screenshot())
      }
    } finally { await second.dispose() }

    await page.locator(".bc-slot").first().click()
    await click(page,"下一步")
    const booked = page.waitForResponse(r=>r.url().endsWith("/appointments") && r.status()===201)
    await click(page,"確認預約")
    const {appointmentId} = await (await booked).json()
    const card = page.locator('[data-appointment-id="'+appointmentId+'"]').first()
    await card.getByText("已預約").waitFor()
    await verify("customer")
    await role(page,"員工")
    await page.getByRole("tab",{name:"今天",exact:true}).waitFor()
    await card.locator("summary").getByText("查看",{exact:true}).click()
    await click(card,"改期")
    await card.locator(".bc-slot").last().click()
    await click(card,"下一步")
    await field(page,"改期原因").fill("顧客希望調整時間")
    await click(card,"確認改期")
    await page.getByText("已改期，原時間與操作紀錄已保留。").waitFor()
    await verify("staff")
    for (const action of ["報到","開始","完成"]) await click(card,action)
    await page.getByText(/服務已完成。套票已扣 1 次/).waitFor()
    await role(page,"店長")
    await page.getByRole("tab",{name:"營運",exact:true}).waitFor()
    await page.getByRole("tab",{name:"預約",exact:true}).click()
    await card.locator("summary").getByText("查看",{exact:true}).click()
    await card.locator("summary").getByText("變更紀錄",{exact:true}).click()
    const history = card.locator("details details").filter({hasText:"變更紀錄"})
    const transitions = await history.locator("strong").allTextContents()
    assert.deepEqual(transitions,["建立預約","改期","已報到","服務中","已完成"])
    await card.getByText("套票已核銷 1 次").waitFor()
    await verify("manager")
    report.history=transitions
    await card.evaluate(el=>el.scrollIntoView({block:"start",behavior:"instant"}))
    await saveEvidence("docs/bookcrm-"+suffix+".png", await page.screenshot())
    await role(page,"顧客")
    await page.getByRole("tab",{name:"套票"}).click()
    await page.reload()
    await page.getByRole("tab",{name:"套票"}).click()
    const remaining = await page.getByTestId("package-remaining").first().textContent()
    assert.equal(remaining,"剩餘 4 次")
    report.remaining=remaining
    await verify("afterReload")
    assert.deepEqual(errors,[])
    results.push(report)
    console.log("PASS",JSON.stringify(report))
  } catch(error) {
    console.error("BookCRM at",width,page.url(),(await page.locator("body").innerText()).slice(0,380))
    throw error
  } finally { await context.close() }
}
try {
  await run(1366,930,"desktop")
  await run(390,844,"mobile")
  await saveEvidence("docs/bookcrm-browser.json",JSON.stringify({origin,capturedAt:new Date().toISOString(),results},null,2)+"\n")
} finally { await browser.close() }
