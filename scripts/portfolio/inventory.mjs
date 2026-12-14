import { chromium } from 'playwright'
import { studioWorks } from '../../apps/legacy/src/site/studioContent.js'
import { writeFile } from 'node:fs/promises'

const baseline = process.argv.includes('--baseline')
const origin = 'http://127.0.0.1:' + (baseline ? 5195 : 5173)
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined })
const results = []
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  await context.route('**/*', route => {
    const r = route.request()
    return r.url().startsWith(origin + '/') && r.method() === 'GET' ? route.continue() : route.abort()
  })
  const routes = ['/', '/works', '/showcase?lang=zh-Hant',
    ...['beauty','clinic','restaurant','construction','manufacturing','saas'].map(key => '/onepage/' + key),
    ...studioWorks.flatMap(w => [w.caseUrl, w.entryPath])]
  for (let i=0; i<routes.length; i+=3) {
    const batch = await Promise.all(routes.slice(i,i+3).map(async path => {
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', e => errors.push(e.message.slice(0,120)))
      try {
        const res = await page.goto(origin + path, { waitUntil:'domcontentloaded',timeout:20000 })
        await page.waitForSelector('h1,main h2,main button', {timeout:6000}).catch(()=>{})
        await page.waitForTimeout(350)
        return { path, http:res.status(), ...await page.evaluate(()=>({
          title: (document.querySelector('h1')?.innerText || document.body.innerText).trim().slice(0,60),
          overflow:document.documentElement.scrollWidth-innerWidth
        })), errors }
      } catch(e) { return { path, error:e.message.slice(0,120) } }
      finally { await page.close() }
    }))
    results.push(...batch)
    console.table(batch.map(({path,title,http,overflow})=>({path,title,http,overflow})))
  }
  await writeFile('docs/portfolio-' + (baseline ? 'baseline':'inventory') + '.json', JSON.stringify(results,null,2)+'\n')
} finally { await browser.close() }
