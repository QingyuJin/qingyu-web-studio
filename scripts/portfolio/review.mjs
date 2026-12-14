// Offline work sample. Embed only reviewed demo captures and aggregate or synthetic results.
import assert from "node:assert/strict"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { chromium } from "playwright"

const json = name => JSON.parse(readFileSync("docs/" + name + ".json", "utf8"))
const embed = (path, type) => "data:" + type + ";base64," + readFileSync(path).toString("base64")
const picture = name => embed("docs/" + name + ".png", "image/png")
const escape = s => String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;")
const checks = name => {
  const results = json(name + "-http").checks
  return `<details><summary>Inspect ${results.length} HTTP checks</summary><ol>${results.map(row=>"<li>"+escape(row)+"</li>").join("")}</ol></details>`
}
const sql = json("sql-current").suites
const rag = json("rag-evaluation")
const prior = json("rag-evaluation-before")
const original = json("rag-evaluation-original")
const crm = json("bookcrm-http")
const quote = json("quoteflow-browser")[0]
assert.equal(quote.reloadedReceiptCount, 1)
assert.deepEqual(crm.race.slice().sort(),[201,409])
assert.equal(crm.packageBefore-crm.packageAfter,1)
assert.ok(json("line-browser").results.every(r=>r.resetWithIndependentDraft && r.rowsAfterRedelivery===1))
assert.ok(sql.every(row=>row.plan===row.passed))
assert.ok(rag.results.every(row=>row.passed))
assert.equal(prior.sourceSHA256,rag.sourceSHA256)
assert.equal(original.sourceSHA256,rag.sourceSHA256)
const samples = rag.results.filter(r=>r.lang==="en").map(row=>`<li><b>${escape(row.question)}</b>
  <p>${escape(row.answer)}</p><small>${row.actualCitations.map(escape).join(" · ") || "No source · refused"} · ${row.latencyMs} ms</small></li>`).join("")
const video = embed("docs/quoteflow.mp4", "video/mp4")
const vtt = embed("apps/legacy/public/studio/work/quoteflow.en.vtt","text/vtt")
const table = [
  ["BookCRM", "Two customers, one appointment", "A salon needs to keep a single slot from being sold twice. Customers, staff and the manager work on the same appointment, each with a different set of permissions.",
   "I kept the booking constraint in PostgreSQL and checked the actor and workspace on the server. A conflict preserves the customer’s choices. Rescheduling releases the old slot.",
   "Two simultaneous requests returned 201 and 409. Retrying completion left one debit. The package balance went from " + crm.packageBefore + " to " + crm.packageAfter + ". The demo simulates roles at one store in Taipei time.",
   "bookcrm-desktop","Manager’s audit trail after rescheduling and completing an appointment.",checks("bookcrm")],
  ["LINE × QuoteFlow", "When the same inquiry arrives twice", "An event can arrive twice, and two real customers can send identical text. Matching on the message alone would lose work.",
   "I verified the signature against the original bytes before saving an inquiry. The queue uses the event ID in its workspace. A reviewer fills in missing details before approving a draft.",
   "Two concurrent approvals produced one draft. A failed attempt preserved the review for retry. A different event with the same text stayed separate. Signed local replay only. No live LINE connection or outbound messages.",
   "line-mobile","Two event IDs with identical text, each linked to its own reviewed draft.",checks("line")],
  ["Document search", "Which version supports this answer?", "An archived travel policy allows NT$2,400 a night. The current cap is NT$3,000. Answers need to point to the exact version and passage.",
   "I used versioned SQLite documents and extractive search. A missing or ambiguous source leads to a refusal. Two missed paraphrases led to a change in phrase normalization.",
   `The original benchmark improved from ${prior.passed}/${prior.total} to ${original.passed}/${original.total}. The expanded set passed ${rag.passed}/${rag.total}, including ${rag.results.filter(r=>r.refused).length} refusals. Results cover six synthetic texts. No generative model was used.`,
   "rag-1360","The answer cites two passages. The selected passage opens beside the result.",
   `<details><summary>Read the English evaluation cases</summary><p>Latency measures retrieval and extraction only.</p><ol>${samples}</ol></details>`],
  ["MORIÉ SELECT", "Keeping the cart through a failed checkout", "A shopper needs to choose a size, stay within stock limits and recover from a declined checkout without rebuilding the cart.",
   "I preserved the storefront design and kept product, size and quantity in browser storage. Reloading rechecks the catalog. The shopper can review the cart after a simulated failure.",
   "Keyboard and touch emulation covered the entire flow. Two items totaled NT$3,560. A third was blocked. Checkout collected no card details and created no real order.",
   "morie-desktop","The simulated failure keeps the cart available for correction and retry.",""],
]
const body = `<!doctype html>
<html lang="en">
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src data:">
<title>Qingyu Web — Selected engineering work</title>
<style>
*{box-sizing:border-box}html{color:#153a34;background:#f7f7f1;font:17px/1.55 Arial,sans-serif}
body{margin:auto;width:min(1320px,91%)}a{color:inherit;text-underline-offset:5px}
header,footer,nav{display:flex;align-items:center;gap:22px;justify-content:space-between;flex-wrap:wrap}
header{padding:25px 0 20px;border-bottom:1px solid #a9b9ae}header strong{font:30px Georgia;letter-spacing:-1.4px}
nav{font-size:14px}nav a{text-decoration:none}nav a:hover{text-decoration:underline}
section{display:grid;grid-template-columns:0.8fr 1.2fr;gap:5%;padding:65px 0;border-bottom:1px solid #a9b9ae;align-items:start}
section>div,figure{min-width:0;margin:0}figure{position:sticky;top:5vh}
h1,h2{font:normal clamp(40px,4vw,62px)/1.02 Georgia;letter-spacing:-.044em;margin:.32em 0 .46em;text-wrap:balance}
h2{font-size:clamp(36px,3.6vw,52px)}p{margin:0 0 1.1em;color:#35524b}
small,summary{font:bold 13px/1.4 Arial;letter-spacing:.02em;color:#30674d}small{letter-spacing:.08em}
video,img{display:block;width:100%;border:1px solid #d4ddd9;border-radius:10px;background:#e9ede5}
img{max-height:75vh;object-fit:contain}figcaption,footer{color:#50675f;font-size:14px}
figcaption{padding-top:12px}details{border-top:1px solid #a9b9ae;margin-top:1em;padding-top:14px}
summary{cursor:pointer;min-height:38px;font-size:16px}li{margin:0 0 12px;font-size:15px;overflow-wrap:anywhere}
li p{margin:.3em 0}ol{padding-left:1.3em}footer{padding:30px 0 52px}footer p{max-width:75ch;margin:0}
:focus-visible{outline:3px solid #337153;outline-offset:3px}
@media(max-width:860px){section{display:flex;flex-direction:column;padding:34px 0;gap:20px}figure{position:static;width:100%}nav{justify-content:start;gap:10px 17px}header{gap:12px}p{font-size:16px}img{max-height:65vh}}
@media(max-width:600px){
  nav{gap:8px 12px;font-size:13px}
  #quotes{gap:0}#quotes>div{display:contents}#quotes small{order:-3}#quotes h1{order:-2}
  #quotes figure{order:-1;margin-bottom:22px}#quotes figcaption{font-size:13px}
}
</style>
<header id="top"><strong>Qingyu Web</strong><nav aria-label="Work samples"><a href="#quotes">QuoteFlow</a><a href="#case2">BookCRM</a><a href="#case3">LINE</a><a href="#case4">Search</a><a href="#case5">MORIÉ</a></nav></header>
<main>
<section id="quotes"><div>
<small>01 &nbsp; / &nbsp; QUOTEFLOW</small>
<h1>Which price did the buyer accept?</h1>
<p>Sales removed an item from a quote. When the buyer reopened the old link, it still showed NT$135,135. The revised price was NT$122,010.</p>
<p>I kept each issued version readable and made the old version read-only. The buyer must open the revision and explicitly accept it. The API checks the version and records the decision in one database transaction.</p>
<p><b>Result.</b> Concurrent submissions left one receipt with the buyer’s entered name, version and time. The name is self-reported. A second workspace could not access the quote.</p>
${checks("quoteflow")}</div>
<figure><video controls muted playsinline preload="metadata" poster="${picture("quoteflow-1360")}" src="${video}" aria-label="QuoteFlow revision walkthrough"><track label="English" srclang="en" kind="captions" src="${vtt}" default></video>
<figcaption>60 seconds · English captions · Local recording, retimed for review<br>Next.js &nbsp; / &nbsp; NestJS &nbsp; / &nbsp; PostgreSQL</figcaption></figure></section>
${table.map(([project,title,problem,decision,result,img,caption,evidence],i)=>`<section id="case${i+2}"><div><small>0${i+2} &nbsp; / &nbsp; ${project.toUpperCase()}</small>
<h2>${title}</h2><p>${problem}</p><p>${decision}</p><p><b>Result.</b> ${result}</p>${evidence}</div>
<figure><img src="${picture(img)}" alt="${caption}"><figcaption>${caption}</figcaption></figure></section>`).join("")}
</main>
<footer><p>Self-directed projects and a simulated storefront. Codex assisted with implementation and ran the local tests using fictional data. These figures describe test results. All media is embedded for offline review.</p><a href="#top">Back to top ↑</a></footer>
</html>`
const path = resolve("dist/Qingyu-Web-Portfolio.html")
mkdirSync(resolve("dist"), { recursive: true })
writeFileSync(path,body)
const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || "chrome"})
try {
  for(const width of [1360,390]) {
    const page = await browser.newPage({viewport:{width,height:860},offline:true})
    const external=[]
    page.on("request",r=>{if(r.url().startsWith("http")) external.push(r.url())})
    await page.goto(pathToFileURL(path).href)
    await page.evaluate(()=>Promise.all(Array.from(document.images, i=>i.decode())))
    assert.equal(await page.locator("main section").count(),5)
    await page.screenshot({path:"dist/portfolio-"+width+".png"})
    const duration = await page.locator("video").evaluate(async video=>{
      await video.play()
      return video.duration
    })
    assert.equal(duration,60)
    await page.waitForFunction(()=>document.querySelector("video").textTracks[0]?.activeCues?.length > 0,null,{timeout:6000})
    await page.locator("video").evaluate(video=>video.pause())
    for (const d of await page.locator("summary").all()) await d.click()
    for (const nav of await page.locator("nav a").all()) {
      await nav.click()
      assert.equal(new URL(page.url()).hash,await nav.getAttribute("href"))
    }
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
    assert.deepEqual(external,[])
    console.log("PASS offline",width,"5 samples, images, navigation, video, captions and evidence")
    await page.close()
  }
} finally { await browser.close() }
