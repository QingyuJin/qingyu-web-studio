import { chromium } from 'playwright'
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const origin='http://127.0.0.1:5173'
const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome'})
const results=[]
try {
  for(const [width,lang] of [[1360,'en'],[390,'zh-Hant']]){
    const page=await browser.newPage({viewport:{width,height:860}})
    const errors=[]
    page.setDefaultTimeout(7000)
    page.on('pageerror',e=>errors.push(e.message))
    await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort())
    await page.goto(origin+'/works/rag-consultant?lang='+lang)
    await page.locator('[data-placement=case_hero]').click()
    const main=page.locator('main:has(#policy-question)')
    const examples=main.locator('button[data-example]')
    await main.locator('aside article').nth(2).waitFor()
    assert.equal(await main.locator('aside article').count(),3)
    const summary={width,lang,citations:[],errors}
    const askPath=origin+'/api/portfolio-rag/ask'
    await page.route(askPath,async route=>{
      await new Promise(r=>setTimeout(r,350))
      await route.fulfill({status:503,body:'{}'})
    },{times:1})
    await examples.first().click()
    await main.getByRole('status').waitFor()
    await main.getByRole('alert').getByRole('button').click()
    const result=main.locator('[data-refused]')
    await result.getByText(/3,000/).waitFor()
    for(const [i,expected] of [[0,/3,000/],[1,/2,400/],[2,/3,000[\s\S]*10|10[\s\S]*3,000/],[3,null]]){
      if(i>0) await examples.nth(i).click()
      await result.waitFor()
      const answer=await result.locator('p').innerText()
      assert.equal(await result.getAttribute('data-refused'),String(!expected))
      if(expected) assert.match(answer,expected)
      const links=result.getByRole('link')
      assert.equal(await links.count(),[1,1,2,0][i])
      const ids=[]
      for(const link of await links.all()){
        await link.click()
        const href=await link.getAttribute('href')
        const source=main.locator('aside '+href)
        await source.locator('span').waitFor()
        assert.equal(await source.getAttribute('data-selected'),'true')
        const support=await source.evaluate(p=>p.lastChild.textContent)
        assert.ok(answer.includes(support))
        ids.push(href)
      }
      summary.citations.push(ids)
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
      if(i===2){
        await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}))
        await page.screenshot({path:'docs/rag-'+width+'.png',fullPage:true})
      }
    }
    // Enter the two previously missed questions directly, without example buttons.
    const [question,sourceId]=lang==='en'
      ? ['What proof must I submit to get my travel spending back?', 'en-expenses-v1-p2']
      : ['出差到外地過夜，住一宿可以拿回多少錢？','zh-Hant-travel-v2-p1']
    const field=main.locator('#policy-question')
    await field.fill(question)
    await field.press('Enter')
    const reference=result.getByRole('link')
    await reference.waitFor()
    assert.equal(await reference.getAttribute('href'),'#'+sourceId)
    await reference.click()
    const selected=main.locator('aside [data-selected="true"]')
    assert.equal(await selected.getAttribute('id'),sourceId)
    assert.equal(await result.locator('p').innerText(),await selected.evaluate(p=>p.lastChild.textContent))
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    summary.paraphrase={question,sourceId,exactQuote:true}
    assert.deepEqual(errors,[])
    results.push(summary)
    await main.locator('a[href*="sample=1"]').click()
    await page.getByText(lang==='en'?/Guided demo with preset/:/固定範例問答示範/).waitFor()
    await page.close()
  }
  console.log('Verified both languages, 10 queries including two free-text paraphrases, citations, refusal, network error and retry')
  writeFileSync('docs/rag-browser.json',JSON.stringify(results,null,2)+'\n')
} finally {await browser.close()}
