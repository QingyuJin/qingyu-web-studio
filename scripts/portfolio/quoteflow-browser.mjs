import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { record } from './record.mjs'
import { writeFileSync } from 'node:fs'

const origin = 'http://127.0.0.1:5173'
const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome'})
const reports=[]
const video=process.argv.includes('--record')
try {
  for(const width of [1360,390]) {
    const context = await browser.newContext({viewport:{width,height:width===390?844:850},locale:'zh-TW'})
    await context.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
    const page=await context.newPage()
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(13000)
    const btn=name=>page.getByRole('button',{name,exact:typeof name==='string'})
    const expectText=async (selector,regex)=>{
      const el=page.locator(selector)
      await el.filter({hasText:regex}).first().waitFor()
      assert.match(await el.first().innerText(),regex)
    }
    const check=async state=>{
      const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)
      assert.ok(overflow<=1,state+' overflow '+overflow)
      console.log(width,state)
    }
    try {
      await page.goto(origin+'/works/quoteflow?lang=en')
      const entry=page.locator('[data-placement=case_hero]')
      await entry.waitFor()
      const capture=video && width===1360 ? await record(page) : null
      const chapter=async (seconds,text)=>{ if(capture) await capture.mark(seconds,text) }
      await chapter(4,'QuoteFlow  /  What happens when a buyer opens an old quote?')
      await entry.click()
      await btn(/我是業務，開始體驗/).click()
      await btn(/建立報價/).waitFor()
      await check('workspace')
      await chapter(6,'Sales creates a bathroom renovation quote in an isolated workspace.')
      await btn(/建立報價/).click()
      if(width===390) {
        await btn(/下一步/).click()
        await page.getByRole('alert').filter({hasText:'先選擇'}).waitFor()
      }
      await page.getByLabel('搜尋客戶').fill('明盛')
      await btn(/明盛室內設計/).click()
      await btn(/下一步/).click()
      await btn('浴室翻修').click()
      await btn(/下一步/).click()
      await expectText('.qf-grand',/135,135/)
      await chapter(6,'The server prices the items and tax. Sales shares v1 for NT$135,135.')
      await btn('建立報價').click()
      await btn(/傳送.*建立安全連結/).click()
      await page.locator('.qf-share-box a').waitFor()
      await check('V1')
      await chapter(7,'The buyer drops one item. Sales saves the change as a new version.')
      await btn('建立新版').click()
      await btn(/下一步/).click()
      await btn(/移除.*馬桶/).click()
      await btn(/下一步/).click()
      await expectText('.qf-grand',/122,010/)
      await btn('儲存新版').click()
      await chapter(6,'Sales publishes v2 for NT$122,010. The original link still opens v1.')
      await btn(/傳送.*建立安全連結/).click()
      await page.locator('.qf-share-box a').waitFor()
      await page.getByRole('link',{name:/回查 V1/}).click()
      await expectText('.qf-public-total',/135,135/)
      assert.equal(await btn(/接受報價/).count(),0)
      await check('V1 read-only')
      await chapter(7,'The old snapshot is read-only. Opening the latest version is a separate choice.')
      await btn(/查看最新版 V2/).click()
      await expectText('.qf-public-total',/122,010/)
      assert.equal(await page.locator('.qf-public-result.accepted').count(),0)
      await check('V2 review')
      await chapter(6,'The buyer reviews v2. No internal costs appear in the customer view.')
      await btn(/接受報價/).click()
      await page.getByLabel('您的姓名').fill('Alex Chen')
      await chapter(6,'Alex confirms v2 explicitly. A row lock protects the version check and write.')
      await btn('確認接受').click()
      await expectText('.qf-public-result',/已接受 · V2/)
      await page.reload()
      await expectText('.qf-public-result',/已接受 · V2/)
      await check('accepted after refresh')
      await chapter(5,'The confirmation survives a reload. Sales can now check the receipt.')
      await page.getByRole('link',{name:/回到業務/}).click()
      await expectText('.qf-response',/Alex Chen/)
      await page.reload()
      await expectText('.qf-response',/已接受報價 · V2/)
      assert.equal(await page.locator('.qf-response').count(),1)
      assert.ok(Date.parse(await page.locator('.qf-response time').getAttribute('datetime')))
      await page.locator('.qf-response').scrollIntoViewIfNeeded()
      await check('single audit receipt')
      await chapter(7,'One receipt records the entered name, version and time. No email was sent.')
      if(capture) await capture.finish()
      await page.screenshot({path:'docs/quoteflow-'+width+'.png'})
      await page.getByLabel('報價版本').selectOption({index:1})
      await expectText('.qf-grand',/135,135/)
      if(width===390) {
        page.once('dialog',d=>d.accept())
        await btn('重置工作區').click()
        await btn(/建立報價/).first().waitFor()
        await page.locator('.qf-today-summary').waitFor()
        assert.equal(await page.locator('.qf-response').count(),0)
        await check('fresh workspace')
      }
      assert.deepEqual(errors,[])
      reports.push({width,v1:135135,readOnly:true,v2:122010,explicitConfirmation:true,reloadedReceiptCount:1,errors,resetChecked:width===390})
    } catch(e) {
      console.error((await page.locator('body').innerText()).slice(0,700))
      throw e
    } finally { await context.close() }
  }
  writeFileSync('docs/quoteflow-browser.json',JSON.stringify(reports,null,2)+'\n')
} finally {await browser.close()}
