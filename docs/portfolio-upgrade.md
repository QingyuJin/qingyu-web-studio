# Qingyu Web 作品集驗收紀錄

2026-12-14 · `codex/portfolio-upgrade-20261214` · 本機實測 · 已推送 GitHub 分支，未合併或部署正式站。工作樹以 `45fe247` 的多語官網為底，`ebffd6d` 取用 `4ebed78` 已提交的 API、Web 與資料庫流程。原本 `codex/site-revamp-v2-20261018` 分支的 166 筆修改、37 筆刪除、367 個未追蹤項目均留在原處。未帶入環境檔、帳號、金鑰或其他專案的工作目錄。

[繁中入口](http://127.0.0.1:5173/works?lang=zh-Hant) · [English portfolio](http://127.0.0.1:5173/works?lang=en) · [展示空間](http://127.0.0.1:5173/showcase?lang=zh-Hant)

## 快速驗收

依下方重跑步驟安裝相依套件與 PostgREST 後，在工作樹根目錄執行以下命令。完整驗收需要空的本機連接埠。它會建置、開臨時服務、跑測試並關閉自己啟動的服務，不呼叫公開網址。

```powershell
pnpm.cmd portfolio:verify
pnpm.cmd portfolio:demo
```

第一條會寫 [整合驗收結果](portfolio-verification.json)，第二條啟動可操作的本機展示。已有展示服務時，在另一個終端機使用 `pnpm.cmd portfolio:verify --running`，沿用既有本機展示，略過建置，寫到 `docs/portfolio-running.json`。驗收指令會更新報告及部分截圖。

- `00109f4` 新增一鍵驗收。這次實際執行 `pnpm.cmd portfolio:verify --edge --history`，24 個步驟全數通過，臨時服務在驗收後自動關閉。上述兩個額外選項需要 Microsoft Edge 和指定的舊 Git 物件。自動化流程見 scripts/portfolio/verify.mjs。除了明列的舊版 SQL 外，測試都針對此分支。
- `1cd59bd` 新增 `node scripts/portfolio/review.mjs`，用本機測試結果產生可離線開啟的英文單檔 `dist/Qingyu-Web-Portfolio.html`。它包含五個自主或模擬作品、可展開的 HTTP 或檢索案例、錄影與英文字幕。離線以 1360 和 390 px 檢查章節導覽、圖片、播放、字幕與版面，未請求外部資源。這是供閱覽的附件，操作及寫入測試仍使用本機服務。沒有加入客戶照片、真實聯絡資料、專案原始碼或測試帳號。產物在忽略的 dist 目錄，程式可重新產生。

## 乾淨基線

1. `git status --short --branch` 確認工作樹乾淨。Vite + React Router 的 apps/legacy 負責網域與案例，Vercel rewrite 導向另建置的 Next apps/web 及 Nest apps/api，Supabase PostgreSQL 負責交易。MORIÉ 由 Next 靜態輸出。沒有另建網站。
2. [55 個入口](portfolio-baseline.json) 用本機 Chrome 390 px GET 盤點，封鎖其他網域與非 GET。23 個案例、首頁、索引、展示空間及六套模板皆有畫面。23 個 Demo 中，14 個可開啟，LINE 與 RAG 原本是固定前端示範。8 個系統入口回 HTTP 200 卻顯示不存在，因 Vite 不會自動執行 Vercel rewrite。另有一個電商站內轉址進了 SPA 的 404，已改整頁載入。這份基線只證明可進入頁面。
3. `node scripts/portfolio/database.mjs --baseline --report` 用 pgTAP 跑[原 SQL](sql-baseline.json)，QuoteFlow 41/41、BookCRM 105/105。舊規格要求改版後舊連結完全失效，原已有不可變快照、交易鎖、排他時段、冪等扣次。新增測試集中在需求差異。初次全庫檢查遇到 API 先讀 dist、Legacy 先讀跨專案靜態產物，已在 turbo.json 宣告順序，建置只更新 dist，不回寫 tracked public/demo。
4. `3c9be2d` 加入測試工具與本機路由。資料庫、PostgREST、Nest 及 Next 同源代理真實執行，Auth、排程、Storage 以測試表與記憶體檔案代替。僅臨時 DB 把工作區建立配額調為每小時 60，原服務仍為 5。單元測試及 SQL 不依賴正式站。本機 24 小時為工作區有效期上限，停止服務即清空。

## 重跑

在新的乾淨工作樹根目錄執行。驗證平台為 Windows x64、Node 24、pnpm 11.25.0、Python 3.12 與 Chrome。請勿複製正式 .env。工具套件只裝在 scripts/portfolio。首次安裝及下載 PostgREST 需網路，安裝腳本固定版本並驗證 SHA-256。其他平台可用 `POSTGREST_BIN` 指向相容的本機二進位檔，尚未跨平台驗證。Windows 預設使用 `python3.12.exe`，可用 `PORTFOLIO_PYTHON` 指定直譯器。只看 P0 可在啟動指令末加 `--no-rag`，此時文件檢索不可用。

```powershell
pnpm.cmd install --frozen-lockfile
npm.cmd ci --prefix scripts/portfolio
./scripts/portfolio/setup-postgrest.ps1
$env:NEXT_TELEMETRY_DISABLED='1'
$env:TURBO_TELEMETRY_DISABLED='1'
$env:NEXT_PUBLIC_API_URL='http://127.0.0.1:4012'
$env:NEXT_PUBLIC_SUPABASE_URL='http://127.0.0.1:54121'
$env:NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY='local-only-fixture-placeholder'
foreach ($task in 'lint','typecheck','test','build') {
  pnpm.cmd exec turbo run $task --continue --concurrency=3 --output-logs=errors-only
  if ($LASTEXITCODE) { throw "$task failed" }
}
node scripts/portfolio/database.mjs --report
node scripts/portfolio/local.mjs
```

保留終端機，使用另一個終端機跑下列測試。瀏覽器用 Chrome 的獨立工作階段。第一條指令明確限制 HTTP 到本機 4012。測試會覆寫 docs 的對應證據。臨時服務另使用 5173、3510、54121、54122、54123、55481。Ctrl+C 停止，或在程式印出的 Stop file 位置建立空檔。用新瀏覽器工作階段重跑。

```powershell
$env:BROWSER_CHANNEL='chrome'
node scripts/quoteflow-http-check.mjs
node scripts/portfolio/quoteflow-browser.mjs
node scripts/portfolio/bookcrm-http.mjs
node scripts/portfolio/bookcrm-browser.mjs
node scripts/portfolio/line-http.mjs
node scripts/portfolio/line-browser.mjs
node scripts/portfolio/cases-browser.mjs
python3.12.exe -B apps/legacy/rag-engine/qingyu-rag/test_portfolio.py -v
python3.12.exe -B apps/legacy/rag-engine/qingyu-rag/portfolio_eval.py --original --strict
python3.12.exe -B apps/legacy/rag-engine/qingyu-rag/portfolio_eval.py --strict
node scripts/portfolio/rag-browser.mjs
node scripts/portfolio/xinjiang-browser.mjs
node scripts/portfolio/morie-browser.mjs
node scripts/portfolio/showcase-browser.mjs
node scripts/portfolio/secondary-browser.mjs
node scripts/portfolio/inventory.mjs
node scripts/portfolio/inventory.mjs --en
node scripts/portfolio/metadata.mjs
```

重新錄影用 `node scripts/portfolio/quoteflow-browser.mjs --record`。它會更新 docs 的 MP4、SRT 和案例頁用的 MP4、WebVTT。更新後需重建前端。下列兩項另外向公開網站發出唯讀 GET，不會提交資料。

```powershell
node --use-system-ca scripts/portfolio/xinjiang-browser.mjs --check-public-links
node --use-system-ca scripts/portfolio/metadata.mjs --public
```

## 每批檢查

[Turbo 結果、時間及快取數](portfolio-checks.json) 包含相依任務與本機快取，下表數字是成功任務數 / 總任務數。pgTAP 與瀏覽器另外執行。

| 批次 | lint | typecheck | test | build |
| --- | --- | --- | --- | --- |
| P0 | 22/22 | 23/23 | 21/21 | 19/19 |
| P1 | 22/22 | 23/23 | 21/21 | 19/19 |
| P2 含錄影播放器 | 22/22 | 23/23 | 22/22 | 19/19 |
| 交付前複驗 | 22/22 | 23/23 | 22/22 | 19/19 |
| WebKit 本機相容性修正 | 22/22 | 23/23 | 22/22 | 19/19 |

`1b45acd` 補上 scripts/portfolio/database.mjs 和 inventory.mjs 的明細輸出。[目前 180 項 SQL 斷言](sql-current.json) 在 PGlite 重跑。41 組業務 HTTP 情境使用本機 PostgreSQL 17.12 及 PostgREST 16.8，包含並行請求。桌機與手機寬度使用 Chrome 的獨立瀏覽器情境，未用實機。檢視各批完整檔案清單用 `git show --stat <commit>`。

### 跨瀏覽器複驗

`e1daf72` · apps/legacy/vite.config.js、scripts/portfolio/{preview-http,viewports}.mjs。WebKit 首次開啟本機 QuoteFlow 時持續等待，原因是 HTTP 預覽資源被升級為 HTTPS。本機代理只在 127.0.0.1:5173 的 HTTP 模式處理這個差異。執行 `node scripts/portfolio/preview-http.mjs` 驗證 Next 本身仍回傳原設定，QuoteFlow、BookCRM 和 LINE 相關頁面其餘指令均未變更。[三頁比較](preview-http.json)

[Edge](viewports.json) 和 [Playwright WebKit](viewports-webkit.json) 各跑英文桌機及繁中手機寬度，從索引開啟六個主要案例和 Demo，逐卡進入六個一頁式的主要連結，另走 MORIÉ 結帳失敗及重試。共 108 處無水平溢出。Edge 桌機以 Tab 巡覽，Windows WebKit 的桌機連結由測試先聚焦後按 Enter。這些結果不代表實機 Safari、讀屏器或所有業務 API 已在 WebKit 完整驗收。[操作、安裝與限制](viewports.md)

## P0 · 可驗收流程

### 01 [QuoteFlow](http://127.0.0.1:5173/works/quoteflow?lang=en)

`40c6b04` 加入歷史查閱和實測素材，`acab597` 讓首次成功及重送使用同一筆確認時間，`d4c6ccb` 在案例頁加入可關閉的影片播放器。問題是避免業務修訂後客戶誤簽原價。進入業務體驗 → 建立報價 → 搜尋「明盛」→ 浴室翻修 → 兩次核對後建立並分享 V1 → 建立新版並移除馬桶 → 儲存、分享 V2 → 回查 V1 客戶舊連結 → 查看最新版 → 填 Alex Chen → 確認接受 → 重新整理 → 回到業務核對，再從下拉選單讀 V1。重置會換新工作區，不刪除舊版本。

```mermaid
stateDiagram-v2
  [*] --> Draft1
  Draft1 --> Published1 : share NT$135135
  Published1 --> Accepted1 : accept wins lock
  Published1 --> Draft2 : revision wins lock
  Draft2 --> History1 : v1 read only
  Draft2 --> Published2 : share NT$122010
  History1 --> Published2 : choose latest after publication
  Published2 --> Reviewed2 : inspect v2
  Reviewed2 --> Accepted2 : explicit acceptance
  Accepted2 --> Accepted2 : replay returns same receipt
```

- `supabase/migrations/202612140001_quoteflow_history.sql` 以同一報價列鎖串起版本查核及寫入。僅新建的展示版修訂保留舊連結查閱權。已手動撤銷、遷移前作廢、未發出、已失效、非展示連結不會藉此恢復。換客戶或客戶快照有變會阻止跨版跳轉。公用 JSON 不含內部成本。確認姓名是自填，未驗證身分。重置後舊工作區仍受原有效期限制。
- `apps/api/src/quoteflow`、`apps/web/app/{api/quoteflow,q,works/quoteflow}` 增加明確查閱新版、舊頁重讀、回執、重置與草稿直達。第一次快速手機測試發現儲存新版時短暫顯示舊分享操作，伺服器回 409。已消除畫面切換空檔。
- 47 項 SQL、[15 組 HTTP](quoteflow-http.json)，含兩工作區隔離、跨版拒絕、兩個客戶連結同時重送只留一筆、改版與接受競爭、附件與 PDF。檔案儲存為本機替身。 [瀏覽器](quoteflow-browser.json) · [60 秒實際操作錄屏](quoteflow.mp4) · [英文字幕](quoteflow.en.srt) · [履歷摘要](quoteflow-resume.png)。影片由 Chrome 實際操作擷取並調整各段播放速度，無旁白。

### 02 [BookCRM](http://127.0.0.1:5173/works/bookcrm?lang=en)

`f8bb1ab` · 變更 apps/api/src/bookcrm、apps/web 的 bookcrm 代理與操作介面、202612140002、SQL 和 scripts/portfolio/bookcrm-*。主持人切換角色與顧客權限分離。員工在同一筆預約改期、完成，店長回查。台南中西店、Amy、Asia/Taipei。116 項 SQL、[11 組 HTTP](bookcrm-http.json)、[雙尺寸操作](bookcrm-browser.json) 通過。搶位回 201/409，[保留選擇](bookcrm-conflict.png)，取消與改期釋出原時段，完成重送只從 5 扣至 4。顧客身分不能跨帳號或執行員工操作。展示主持人可切換身分，同一瀏覽器設定檔的分頁共用目前角色，未實測正式登入、通知或收款。[重跑與限制](bookcrm-local.md)

交付前曾遇到兩次 Windows 開啟證據檔失敗，一次是 JSON，一次是衝突截圖。scripts/portfolio/bookcrm-browser.mjs 已將檔案寫入與預約操作分開。僅重試開檔錯誤，超過次數仍會讓測試失敗。修正後兩個尺寸整段重跑成功並已讀回報告。

### 03 [LINE 接待](http://127.0.0.1:5173/works/line-bot?lang=en)

`a921bde`、`06d9aca` · **事件回放，尚未實機串接**。apps/api/src/quoteflow/line-replay*、apps/web/app/works/quoteflow/app/line、apps/legacy/api/line-webhook.js、SQL 及自動化腳本。Nest 原始位元組驗簽、202612140003 案件佇列、Next 的 app/line 與既有對話樣板分開。不同事件同文仍各自排隊，重送去重。人員補全並核准才執行 QuoteFlow 建稿。失敗回滾部分資料並留待重試。驗簽 5 項、SQL 17 項、[HTTP 15 組](line-http.json)、[桌機與手機](line-browser.json) 通過。同一分頁重設後佇列清空，舊簽章回 401。相同事件 ID 在新工作區重新簽署、人工核准後有獨立草稿。無頻道憑證、真人帳號、推播及自動寄件。[操作與交接](line-replay.md)

### 索引與案例

`1ea98a1` · apps/legacy/src 的 StudioHome、ProjectHub、site/WorkCasePage、studioContent、workCaseI18n、caseAccess 等沿用 `?lang=en`。前三名為 QuoteFlow、BookCRM、LINE 事件回放。保留原有操作，標出客戶、產品、概念、模擬與 Codex 協助範圍。此輪的指令及瀏覽器測試由 Codex 操作，未聲稱作者親自複驗。[24 組雙語、雙尺寸瀏覽器證據](portfolio-cases.json) 含案例、截圖解碼、鍵盤關閉及返回。 兩個語系各在 390 和 1280 px 開啟 QuoteFlow 影片、檢查 60 秒片長、10 條英文字幕和目前播放的字幕，再以 Esc 關閉並確認暫停。案例與索引提供英文，核心業務工作區仍以繁中為主。

## P1 · 來源與交付

### 04 [文件問答](http://127.0.0.1:5173/works/rag-consultant?lang=en)

`5643b56`、`6eaa3cb`、`dcfade4` · apps/legacy/rag-engine/qingyu-rag/portfolio*、src/site/DocumentSearch*、DemoExperience、scripts/portfolio/rag-browser.mjs 及本機代理。

為了辨識同名文件版本與無依據回答，沿用庫內分段器和 SQLite 文件版本庫。未在可核對的程式找到獨立 Qingyu LLM Platform，未重建平台。啟動匯入六份自製中英文文本共十二段，查詢先選版本，再檢索及摘錄原文，引用可點回段落。只有本機動態查詢，保留[固定問答示範](http://127.0.0.1:5173/demo/rag-consultant?sample=1&lang=en)。不接付費模型，未評估生成模型、向量檢索及大量文件。

- Python 9/9。中英文兩寬共十次瀏覽器提問，包含以輸入框送出原先誤拒的兩題，查核版本、多來源、拒答、等待和 503 後重試。[重跑](rag-local.md) · [瀏覽器](rag-browser.json)
- [修正前](rag-evaluation-before.json) 24/26，兩題分別把住宿上限改問「住一宿可以拿回多少錢」及用英文詢問報銷所需證明。修正詞組正規化後，[原 26 題](rag-evaluation-original.json) 全數通過，題目、文件與標籤未放寬。瀏覽器實際輸入原先誤拒的兩個問題，答案均逐字對應指定段落。
- [擴充嚴格評測](rag-evaluation.json) 46/46。27 題正確引用、19 題正確拒答。每題含預期段落、實際引用、結果與程序內延遲。對未知文件或任意口語的準確率仍未知。

### 05 [鑫匠工程](http://127.0.0.1:5173/works/xinjiang?lang=en)

`5643b56` · apps/legacy/src/site/{WorkCasePage,workCaseI18n,studioContent,caseAccess}、scripts/portfolio/xinjiang-browser.mjs。整理既有透過訊息逐張介紹的背景，從服務與施工實例帶到手機詢價，列出網站交付清單。只調整自己的案例。雙語雙尺寸核對 7 項服務、8 組實例、12 張圖片與電話及表單目標，未撥號或送出。客戶網站與 PRO360 公開頁 GET 均為 200。原有一張輔助照桌機顯示寬 293 px，原圖寬 270 px，手機不放大。

[交付與素材來源](xinjiang-case.md) · [查核結果](xinjiang-verification.json)。只沿用原本已刊登的展示截圖，來源可追溯，沒有另取得擴大使用的書面授權。未新增客戶照片、對話、私有原始碼、業績或轉換率。未修改客戶站。

## P2 · 設計與接案入口

### 06 [MORIÉ SELECT](http://127.0.0.1:5173/works/morie?lang=en)

`e0e2153` · apps/morie-store 的商品、購物袋規則、結帳、樣式、測試及案例文案。`e6099d5` 單獨更新 apps/legacy/public/demo/morie 已追蹤的靜態副本，避免獨立版仍顯示舊卡號欄。一般建置將新輸出同步至 dist。

保留品牌視覺，加入必選容量、庫存限制與失敗後返回。4 項單測通過。英文桌機 1366 px 只用鍵盤、繁中 390 px 模擬觸控，各 9 個狀態無橫溢。空袋無結帳，200 mL 兩件合計 3,560 元，第三件受限，重整保留。減為一件後宅配 1,880 元、取貨 1,780 元。模擬失敗後可重試，成功清空。促銷、庫存及結帳皆模擬，不收卡號、不寫訂單、不跨分頁同步。[步驟與截圖](morie-local.md) · [瀏覽器](morie-browser.json)

### 07 [展示空間](http://127.0.0.1:5173/showcase?lang=zh-Hant) 與次要作品

`2129754` · apps/legacy/src/onepage 的共用模板、導覽與焦點、onepageData、scripts/portfolio/showcase-browser.mjs。美容、牙醫、餐飲、室內工程、製造、軟體共用驗證。11 項模板單測，兩語系 × 兩尺寸 × 六卡共 24 組通過。35 張圖片均可解碼，CTA 鍵盤可達，指向正確案例或保留來源的空白表單，未發出非 GET 請求。[對應表](showcase-checks.md) · [瀏覽器](showcase-verification.json)

`95ca8b4` · workCatalog、scripts/portfolio/secondary-browser.mjs。FlowOrder 保留人工核單扣庫的獨特路徑，把舊標籤修為規則解析。桌機及手機核對庫存 47 → 44 箱、稽核事件及顧客重新整理後同筆訂單。FlowDesk、DocOps、ServiceDesk、FieldOps、Watchtower 僅驗證既有截圖可載入及放大，未啟動其原服務。未上架或重疊功能保留在原處。[用途及重疊](secondary-works.md) · [結果](secondary-browser.json)

`599fe23` 以 scripts/portfolio/secondary-sql.mjs 離線讀取固定舊版的虛構沙盒。FieldOps 62/62、ServiceDesk 85/85 項 pgTAP 通過，見[額外 SQL 結果](secondary-sql.json)。這 147 項另計，沒有啟動舊網站或對外服務。

[繁中](portfolio-inventory.json) 及 [英文](portfolio-inventory-en.json) 各 55 個入口。手機寬度 390 px 逐案比對按鈕目標、截圖路徑、解碼尺寸與協作說明，兩語系共 110 次檢查。每組含 23 個案例、18 個操作或示範入口、5 個截圖入口、六套一頁式與三個索引。除本機 FlowOrder 啟動所需的建立展示工作區請求，只允許本站 GET。入口載入不等同逐項業務驗收。

### 分享資訊與部署界線

`2129754` · apps/legacy/index.html、src/site/Seo、studioContent、OnePageHub、scripts/prerender-meta.mjs、vite.config.js、public/og、scripts/portfolio/{metadata,social-card}.mjs。Vite 預覽優先讀取各路由的預渲染 HTML，建置排除兩份既有客戶原始檔，與 .vercelignore 一致。已確認來源資料夾仍在且 dist/beauty-preview/client-originals 不存在。

- [正式站 GET 紀錄](metadata-public.json) 只查 [首頁](https://www.qingyuweb.com/)、[作品](https://www.qingyuweb.com/works) 和 [指定展示網址](https://www.qingyuweb.com/showcase?lang=zh-Hant)。前兩頁共用 12 月版 1200 × 630 PNG。本分支沿用原工作區與線上 SHA-256 完全一致的公開圖。展示空間的 canonical 為不帶預設語系的 /showcase，og:image 和 twitter:image 皆指美容圖，宣告 1200 × 630，實際為 1672 × 941。
- [本機 26/26](metadata-local.json) 包含上述三頁及 23 個案例。查原始 HTML、React 渲染、canonical、OG 與 Twitter 圖片網址，實際解碼圖片核對尺寸及雜湊。展示空間改用[六套模板合圖](../apps/legacy/public/og/showcase-six.png)，1200 × 630。沒有查 Threads 快取或發文預覽。未修改正式站。推送前沒有既有預覽。推送後 GitHub 自動觸發 Vercel Preview，最新狀態須以該次提交的建置結果為準。

### GitHub 分支及預覽

[分支程式碼](https://github.com/QingyuJin/qingyu-web-studio/tree/codex/portfolio-upgrade-20261214) · [提交記錄及各版本檢查](https://github.com/QingyuJin/qingyu-web-studio/commits/codex/portfolio-upgrade-20261214)。第一次推送 `81b62fd` 後，三個預覽的安裝器均拒絕原本指定的 pnpm 11.12.0。`0507ebb` 在 package.json 和 pnpm-lock.yaml 固定本機驗收的 11.25.0，apps/web、apps/api 的 vercel.json 改為沿用 frozen lockfile。已重新執行凍結安裝、lint 22/22、typecheck 23/23、test 22/22、build 19/19。

官網原有的遠端 rewrite 指向正式工作區，沒有替這個分支配置獨立雲端資料庫。apps/legacy/src/site/{caseAccess,WorkCasePage} 在工作室 Vercel 分支預覽網址下改用截圖及操作影片，LINE 顯示本機事件回放紀錄。操作完整流程請使用本機入口。既有正式網域及本機按鈕維持原路徑。執行 `node scripts/portfolio/preview-links.mjs` 以建置檔離線模擬預覽主機名，九個系統各兩種語系共 [18 個按鈕與圖片](preview-links.json) 均通過，未發出工作區或 API 請求。這份離線報告不代表已接上雲端資料庫。

`9f95da2` 的 Web、API 分支預覽均為 Ready，未對雲端執行資料寫入。官網在 Vercel 通過 19 個建置任務後，因專案根目錄找不到 dist 而失敗。`2f13d61` 新增根目錄 vercel.json 和 .vercelignore，將輸出指向 apps/legacy/dist。保留站內轉址，沒有將遠端預覽串到正式 API。ContactLeadSection 在工作室分支預覽標明不接收詢價，並停用輸入、提交及送出處理。未改動 apps/legacy/vercel.json 的正式路由。

本機重跑 `pnpm.cmd exec turbo run build --filter=@qingyu/legacy` 及相依建置 3/3。全庫 lint 22/22、typecheck 23/23、test 22/22、build 19/19，含 Turbo 快取。preview-links.mjs 核對 23 個靜態案例與示範檔、18 組截圖連結及 2 個停用表單。cases-browser.mjs 從首頁進雙語索引與六個主案例，390 和 1280 px 通過，含英文字幕。preview-http.mjs 的三條本機操作路徑皆為 HTTP 200。遠端網址依提交而異，請從上方 GitHub 提交檢查中的 qingyu-web-studio 開啟，路徑用 `/works?lang=en`。分支預覽可能需要登入 Vercel。

`d9bd3da` 在 Vercel 使用 `pnpm exec turbo` 時無法啟動兩個相依任務，回報 OS error 2。根目錄 vercel.json 改從既有套件指令啟動。用 `pnpm.cmd run build --filter=@qingyu/legacy --force --output-logs=errors-only` 本機強制重建 3/3，未用快取。
