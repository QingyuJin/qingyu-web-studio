# Qingyu Web 作品集驗收紀錄

2026-12-14 · 本機實測 · 未合併、未推送、未部署。工作樹以 `45fe247` 的多語官網為底，`ebffd6d` 取用 `4ebed78` 已提交的 API、Web 與資料庫流程。原本分支的 166 筆修改、37 筆刪除、367 個未追蹤項目均留在原處。未帶入環境檔、帳號、金鑰或其他專案的工作目錄。

[繁中入口](http://127.0.0.1:5173/works?lang=zh-Hant) · [English portfolio](http://127.0.0.1:5173/works?lang=en) · [展示空間](http://127.0.0.1:5173/showcase?lang=zh-Hant)

## 乾淨基線

1. `git status --short --branch` 確認工作樹乾淨。Vite + React Router 的 apps/legacy 負責網域與案例，Vercel rewrite 導向另建置的 Next apps/web 及 Nest apps/api，Supabase PostgreSQL 負責交易。MORIÉ 由 Next 靜態輸出。沒有另建網站。
2. [55 個入口](portfolio-baseline.json) 用本機 Chrome 390 px GET 盤點，封鎖其他網域與非 GET。23 個案例、首頁、索引、展示空間及六套模板皆有畫面。23 個 Demo 中，14 個可開啟，LINE 與 RAG 原本是固定前端示範。8 個系統入口回 HTTP 200 卻顯示不存在，因 Vite 不會自動執行 Vercel rewrite。另有一個電商站內轉址進了 SPA 的 404，已改整頁載入。這份基線只證明可進入頁面。
3. `node scripts/portfolio/database.mjs --baseline` 用 pgTAP 跑原 SQL，QuoteFlow 41/41、BookCRM 105/105。舊規格要求改版後舊連結完全失效，原已有不可變快照、交易鎖、排他時段、冪等扣次。新增測試集中在需求差異。初次全庫檢查遇到 API 先讀 dist、Legacy 先讀跨專案靜態產物，已在 turbo.json 宣告順序，建置只更新 dist，不回寫 tracked public/demo。
4. `3c9be2d` 加入測試工具與本機路由。資料庫、PostgREST、Nest 及 Next 同源代理真實執行，Auth、排程、Storage 以測試表與記憶體檔案代替。僅臨時 DB 把工作區建立配額調為每小時 60，原服務仍為 5。單元測試及 SQL 不依賴正式站。本機 24 小時為工作區有效期上限，停止服務即清空。

## 重跑

在新的乾淨工作樹根目錄執行。驗證平台為 Windows x64、Node 24、pnpm 11 與 Chrome。請勿複製正式 .env。工具套件只裝在 scripts/portfolio。首次安裝及下載 PostgREST 需網路，安裝腳本固定版本並驗證 SHA-256。其他平台可用 `POSTGREST_BIN` 指向相容的本機二進位檔，尚未跨平台驗證。

```powershell
pnpm.cmd install --frozen-lockfile
npm.cmd ci --prefix scripts/portfolio
./scripts/portfolio/setup-postgrest.ps1
$env:NEXT_TELEMETRY_DISABLED='1'
pnpm.cmd lint
pnpm.cmd typecheck
pnpm.cmd test
pnpm.cmd build
node scripts/portfolio/database.mjs
node scripts/portfolio/local.mjs
```

保留終端機，使用另一個終端機跑下列測試。瀏覽器用 Chrome 的獨立工作階段。第一條指令明確限制 HTTP 到本機 4012。測試會覆寫 docs 的對應證據。臨時服務另使用 5173、3510、54121、54122、55481。Ctrl+C 停止，或在程式印出的 Stop file 位置建立空檔。用新瀏覽器工作階段重跑。

```powershell
$env:BROWSER_CHANNEL='chrome'
node scripts/quoteflow-http-check.mjs
node scripts/portfolio/quoteflow-browser.mjs --record
node scripts/portfolio/bookcrm-http.mjs
node scripts/portfolio/bookcrm-browser.mjs
node scripts/portfolio/line-http.mjs
node scripts/portfolio/line-browser.mjs
node scripts/portfolio/cases-browser.mjs
```

## P0 · 可驗收流程

### 01 [QuoteFlow](http://127.0.0.1:5173/works/quoteflow?lang=en)

問題是避免業務修訂後客戶誤簽原價。進入業務體驗 → 建立報價 → 搜尋「明盛」→ 浴室翻修 → 兩次核對後建立並分享 V1 → 建立新版並移除馬桶 → 儲存、分享 V2 → 回查 V1 客戶舊連結 → 查看最新版 → 填 Alex Chen → 確認接受 → 重新整理 → 回到業務核對，再從下拉選單讀 V1。重置會換新工作區，不刪除舊版本。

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

- `supabase/migrations/202612140001_quoteflow_history.sql` 以同一報價列鎖串起版本查核及寫入。僅新建的展示版修訂保留舊連結查閱權。已手動撤銷、遷移前作廢、未發出、已失效、非展示連結不會藉此恢復。換客戶或客戶快照有變會阻止跨版跳轉。公用 JSON 不含內部成本。確認姓名是自填，未驗證身分。
- `apps/api/src/quoteflow`、`apps/web/app/{api/quoteflow,q,works/quoteflow}` 增加明確查閱新版、舊頁重讀、回執、重置與草稿直達。第一次快速手機測試發現儲存新版時短暫顯示舊分享操作，伺服器回 409。已消除畫面切換空檔。
- 47 項 SQL、[15 組 HTTP](quoteflow-http.json)，含兩工作區隔離、跨版拒絕、兩個客戶連結同時重送只留一筆、改版與接受競爭、附件與 PDF。檔案儲存為本機替身。 [瀏覽器](quoteflow-browser.json) · [60 秒實際操作錄屏](quoteflow.mp4) · [英文字幕](quoteflow.en.srt) · [履歷摘要](quoteflow-resume.png)。影片由 Chrome 實際操作擷取並調整各段播放速度，無旁白。

### 02 [BookCRM](http://127.0.0.1:5173/works/bookcrm?lang=en)

`f8bb1ab` · 變更 apps/api/src/bookcrm、apps/web 的 bookcrm 代理與操作介面、202612140002、SQL 和 scripts/portfolio/bookcrm-*。主持人切換角色與顧客權限分離。員工在同一筆預約改期、完成，店長回查。台南中西店、Amy、Asia/Taipei。116 項 SQL、[11 組 HTTP](bookcrm-http.json)、[雙尺寸操作](bookcrm-browser.json) 通過。搶位回 201/409，[保留選擇](bookcrm-conflict.png)，取消與改期釋出原時段，完成重送只從 5 扣至 4。顧客身分不能跨帳號或執行員工操作。展示主持人可切換身分，未實測正式登入、通知或收款。[重跑與限制](bookcrm-local.md)

### 03 [LINE 接待](http://127.0.0.1:5173/works/line-bot?lang=en)

**事件回放，尚未實機串接**。Nest 原始位元組驗簽、202612140003 案件佇列、Next 的 app/line 與既有對話樣板分開。不同事件同文仍各自排隊，重送去重。人員補全並核准才執行 QuoteFlow 建稿。失敗回滾部分資料並留待重試。驗簽 5 項、SQL 17 項、[HTTP 12 組](line-http.json)、[桌機與手機](line-browser.json) 通過。無頻道憑證、真人帳號、推播及自動寄件。[操作與交接](line-replay.md)

### 索引與案例

apps/legacy/src 的 StudioHome、ProjectHub、site/WorkCasePage、studioContent、workCaseI18n、caseAccess 等沿用 `?lang=en`。前三名為 QuoteFlow、BookCRM、LINE 事件回放。保留原有操作，標出客戶、產品、概念、模擬與 Codex 協助範圍。此輪的指令及瀏覽器測試由 Codex 操作，未聲稱作者親自複驗。[24 組雙語、雙尺寸瀏覽器證據](portfolio-cases.json) 含案例、截圖解碼、鍵盤關閉及返回。
