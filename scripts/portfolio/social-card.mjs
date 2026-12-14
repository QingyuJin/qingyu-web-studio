import { chromium } from 'playwright'
import { onepageTemplates } from '../../apps/legacy/src/onepage/onepageData.js'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

// Render the existing six template covers as a social card at the declared size.
const root = resolve('apps/legacy/public')
const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'chrome'})
try {
  const page=await browser.newPage({viewport:{width:1200,height:630}})
  await page.goto(pathToFileURL(root+'/robots.txt').href)
  await page.setContent(`<!doctype html><html lang="zh-Hant"><meta charset="utf-8">
    <style>
      *{box-sizing:border-box}
      body{margin:0;padding:36px 48px;background:#f5f3eb;color:#163d35;font-family:"Microsoft JhengHei",Arial,sans-serif}
      header{display:flex;align-items:baseline;justify-content:space-between;padding-bottom:24px}
      h1{margin:0;font-size:52px;letter-spacing:-2px}
      b{font:normal 36px Georgia,serif;letter-spacing:-1px}
      main{display:grid;grid-template-columns:repeat(3,1fr);gap:15px}
      article{height:220px;position:relative;border-radius:12px;overflow:hidden;background:#183931;color:white}
      img{height:100%;width:100%;object-fit:cover}
      footer{position:absolute;inset:0;display:flex;align-items:end;padding:18px 20px;background:linear-gradient(transparent 38%,rgb(5 22 21/.83))}
      span{font:italic 23px Georgia,serif;margin-right:14px;line-height:38px;color:#f4e1b2}
      strong{font-size:28px;font-weight:600;letter-spacing:1px}
    </style>
    <header><h1>六個產業，一頁說清楚</h1><b>Qingyu Web</b></header>
    <main>${onepageTemplates.map((t,i)=>`<article><img src="${pathToFileURL(root+t.hero)}"><footer><span>0${i+1}</span><strong>${t.industry}</strong></footer></article>`).join('')}</main>
  </html>`)
  await page.evaluate(()=>Promise.all([...document.images].map(img=>img.decode())))
  await page.screenshot({path:root+'/og/showcase-six.png'})
} finally {await browser.close()}
