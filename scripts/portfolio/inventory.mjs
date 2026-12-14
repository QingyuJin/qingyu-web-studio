import { chromium } from 'playwright'
import { studioWorks } from '../../apps/legacy/src/site/studioContent.js'
import { getCaseAccess } from '../../apps/legacy/src/site/caseAccess.js'
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'

const baseline = process.argv.includes('--baseline')
const language = !baseline && process.argv.includes('--en') ? 'en' : 'zh-Hant'
const localize = path => language==='en' ? path+'?lang=en' : path
const origin = 'http://127.0.0.1:' + (baseline ? 5195 : 5173)
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' })
const results = []
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  await context.route('**/*', route => {
    const r = route.request()
    if (!baseline && r.method()==='POST' && r.url()===origin+'/api/floworder/floworder/demo/sandboxes') return route.continue()
    return r.url().startsWith(origin + '/') && r.method() === 'GET' ? route.continue() : route.abort()
  })
  // Keep the original route set and captured report intact when comparing an old build.
  const routes = baseline
    ? JSON.parse(await readFile('docs/portfolio-baseline.json','utf8')).map(row=>row.path)
    : [localize('/'), localize('/works'), '/showcase?lang='+language,
      ...['beauty','clinic','restaurant','construction','manufacturing','saas'].map(key => localize('/onepage/' + key)),
      ...studioWorks.flatMap(w => [localize(w.caseUrl), getCaseAccess(w, language, {}, true).href])]
  for (let i=0; i<routes.length; i+=3) {
    const batch = await Promise.all(routes.slice(i,i+3).map(async path => {
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', e => errors.push(e.message.slice(0,120)))
      try {
        const res = await page.goto(origin + path, { waitUntil:'domcontentloaded',timeout:20000 })
        if (res.headers()['content-type']?.startsWith('image/')) {
          const size=await page.locator('img').first().evaluate(async img=>{
            await img.decode()
            return [img.naturalWidth,img.naturalHeight]
          })
          return {path,http:res.status(),title:'Existing screenshot',size,errors}
        }
        if(!baseline) await page.locator('[data-prerendered]').waitFor({state:'detached',timeout:10000})
        await page.waitForSelector('h1,main h2,main button', {timeout:6000}).catch(()=>{})
        if (!baseline && path.startsWith('/works/floworder/app/')) await page.locator('#order-message').waitFor({timeout:10000})
        await page.waitForTimeout(350)
        const work = !baseline && studioWorks.find(item=>localize(item.caseUrl)===path)
        const evidence = {}
        if (work) {
          const hero = page.locator('[data-placement=case_hero]')
          await hero.waitFor({ timeout:6000 })
          evidence.href=await hero.getAttribute('href')
          assert.equal(evidence.href,getCaseAccess(work,language,{},true).href)
          const img = page.locator('.qy-screenshot-button img')
          await img.scrollIntoViewIfNeeded()
          evidence.screenshot = await img.evaluate(async img=>{
            await img.decode()
            return {path:new URL(img.src).pathname,width:img.naturalWidth,height:img.naturalHeight}
          })
          assert.equal(evidence.screenshot.path,work.screenshot)
          assert.ok(evidence.screenshot.width && evidence.screenshot.height)
          const content = await page.locator('.qy-case').textContent()
          assert.match(content,/Codex/)
          if (language==='en') assert.doesNotMatch(content,/[\u3400-\u9fff]/u)
        }
        return { path, http:res.status(), ...evidence, ...await page.evaluate(()=>({
          title: (document.querySelector('h1')?.innerText || document.body.innerText).trim().slice(0,60),
          overflow:document.documentElement.scrollWidth-innerWidth
        })), errors }
      } catch(e) { return { path, error:e.message.slice(0,120) } }
      finally { await page.close() }
    }))
    results.push(...batch)
    console.table(batch.map(({path,title,http,overflow})=>({path,title,http,overflow})))
  }
  await writeFile('docs/portfolio-' + (baseline ? 'baseline-repeat':language==='en'?'inventory-en':'inventory') + '.json', JSON.stringify(results,null,2)+'\n')
  if(!baseline && results.some(r=>r.error || r.http!==200 || r.overflow>0 || r.errors?.length || !r.title || /找不到頁面|這一頁不存在|無法建立體驗工作區|page not found/i.test(r.title))) process.exitCode=1
} finally { await browser.close() }
