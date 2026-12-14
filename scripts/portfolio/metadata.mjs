import { chromium } from 'playwright'
import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { studioWorks } from '../../apps/legacy/src/site/studioContent.js'

const remote=process.argv.includes('--public')
const site='https://www.qingyuweb.com'
const origin=remote?site:'http://127.0.0.1:5173'
const paths=['/','/works','/showcase?lang=zh-Hant', ...(remote ? [] : studioWorks.map(w=>w.caseUrl))]
const meta=['link[rel=canonical]','meta[property="og:image"]','meta[name="twitter:image"]',
  'meta[property="og:image:width"]','meta[property="og:image:height"]']
const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'chrome'})
const context=await browser.newContext({locale:'zh-TW'})
await context.route('**/*',r=>!remote && r.request().method()==='GET' && r.request().url().startsWith(origin+'/')?r.continue():r.abort())
const parser=await context.newPage()
const report={origin,measured:new Date().toISOString(),threadsPreviewTested:false,results:[]}
const imageCache=new Map()
async function get(path) {
  const response=await fetch(origin+path,{method:'GET',redirect:'manual',signal:AbortSignal.timeout(20000)})
  if(response.status!==200) throw Error(path+' HTTP '+response.status)
  return response
}
async function picture(url) {
  const asset=new URL(url)
  if(asset.origin!==site) throw Error('Unexpected asset host')
  if(imageCache.has(url)) return imageCache.get(url)
  const r=await get(asset.pathname+asset.search)
  const type=r.headers.get('content-type')
  if(!type.startsWith('image/')) throw Error('Wrong MIME '+type)
  const bytes=Buffer.from(await r.arrayBuffer())
  const size=await parser.evaluate(async data=>{
    const image=new Image()
    image.src=data
    await image.decode()
    return [image.naturalWidth,image.naturalHeight]
  },'data:'+type+';base64,'+bytes.toString('base64'))
  const result={type,size,sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length}
  imageCache.set(url,result)
  return result
}
try {
  for(const path of paths) {
    const row={path}
    report.results.push(row)
    try {
      const html=await (await get(path)).text()
      const tags=await parser.evaluate(({html,meta})=>{
        const doc=new DOMParser().parseFromString(html,'text/html')
        return meta.map((sel,i)=>{
          const nodes=doc.querySelectorAll(sel)
          if(nodes.length!==1) throw Error(sel+' count '+nodes.length)
          return nodes[0].getAttribute(i?'content':'href')
        })
      },{html,meta})
      const [canonical,og,twitter,w,h]=tags
      Object.assign(row,{canonical,og,twitter,declared:[Number(w),Number(h)],actual:await picture(og)})
      if(twitter!==og) row.twitterAsset=await picture(twitter)
      const base=path.split('?')[0]
      row.matches=canonical===site+base && og===twitter && Number(w)===row.actual.size[0] && Number(h)===row.actual.size[1]
      if(!remote) {
        const page=await context.newPage()
        try {
          await page.goto(origin+path,{waitUntil:'domcontentloaded'})
          await page.locator('#root h1').first().waitFor({timeout:6000})
          await page.waitForFunction(()=>!document.querySelector('[data-prerendered]'),null,{timeout:5000})
          await page.waitForTimeout(150)
          const rendered=await page.evaluate(meta=>meta.map((sel,i)=>document.querySelector(sel)?.getAttribute(i?'content':'href')),meta)
          row.reactMatchesHtml=JSON.stringify(tags)===JSON.stringify(rendered)
          if(!row.reactMatchesHtml) row.rendered=rendered
          const expected=base==='/showcase'?'/og/showcase-six.png':base.startsWith('/works/')?'/og/cases/'+studioWorks.find(w=>w.caseUrl===base).slug+'.png':'/og/qingyuweb-20261210-6bec0f85.png'
          row.matches=row.matches && row.reactMatchesHtml && new URL(og).pathname===expected
        } finally {await page.close()}
      }
    } catch(e){row.error=e.message.slice(0,200);row.matches=false}
    if(!row.matches || paths.indexOf(path)<3) console.log(row)
  }
  const passed=report.results.filter(r=>r.matches).length
  console.log(passed,'/',paths.length,'match')
  await writeFile('docs/metadata-'+(remote?'public':'local')+'.json',JSON.stringify(report,null,2)+'\n')
  if(!remote && passed!==paths.length) process.exitCode=1
} finally {await browser.close()}
