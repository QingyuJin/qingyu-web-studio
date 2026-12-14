# LINE 詢價轉 QuoteFlow 草稿

**事件回放，尚未實機串接**。此為自主開發的展示，Codex 協助新增伺服器驗簽、案件佇列、人工核准、測試與交接文件。示範只使用禾築工程的虛構資料。沒有設定 LINE 頻道、訪問客戶帳號、推播、寄信或呼叫外部 AI。此分支沒有部署到正式站。

## 從案例重跑

依 [本機啟動與驗收](portfolio-upgrade.md) 啟動隔離的 PostgreSQL、PostgREST、Nest、Next 和 Vite。從 [繁體中文案例](http://127.0.0.1:5173/works/line-bot?lang=zh-Hant) 或 [English case](http://127.0.0.1:5173/works/line-bot?lang=en) 進入 [事件回放後台](http://127.0.0.1:5173/works/quoteflow/app/line?lang=zh-Hant)。[原對話樣板](http://127.0.0.1:5173/demo/linebot?lang=zh-Hant) 保留在原路徑，只模擬對話。

1. 按「開始體驗」。已有 QuoteFlow 展示工作區會直接開啟，重設會一併切換 QuoteFlow 工作區。
2. 先按「測試錯誤簽章」。這會在簽章後多加一個換行，應收到 401 且沒有案件。
3. 按「回放事件 A」再按「重送 A」。仍只有一筆。按「回放同文事件 B」後有兩筆，均待審。
4. 在 A 填入 Maple Demo、5 坪，勾選「模擬建立失敗」再核准。重新整理可看到保留的資料。按「重試建立草稿」，確認顯示兩次嘗試。
5. 在 B 填入 Pine Demo、6 坪，直接核准。兩筆各有自己的報價號碼。開啟 A 的 QuoteFlow 草稿，核對 Maple Demo、5 坪、含稅 NT$9,450。價格沿用展示目錄的防水工項，每坪 NT$1,800，稅率 5%。
6. 重送 A 不會新增案件、客戶或報價。在同一頁面展開「重設體驗」，按「建立新工作區」後應看到空佇列。重放 A，再核准 Cedar Demo，核對草稿與前一個工作區不同。

## Handoff and verification

The demo keeps an inquiry pending until a sales reviewer supplies a customer name and area. A retry reuses that approved input. It cannot approve an unreviewed case. There is no delivery step.

- The browser uses the existing same-origin QuoteFlow proxy. The server signs only two synthetic message fixtures and a redelivery variant, using a test key derived from that sandbox's server-side cookie. The browser gets a signed fixture, never a LINE channel secret.
- Under `/api/quoteflow/organizations/{organizationId}/quoteflow/line`, POST `sample` creates a test envelope. POST `webhook` accepts the original bytes with `x-line-signature`. The Nest raw parser runs before JSON parsing. The signature guard compares Base64 HMAC-SHA256 values in constant time before any database access. The existing guard then checks the sandbox, workspace and role.
- GET `cases` returns this sandbox's queue. POST `approve` requires a review. POST `retry` accepts only the event ID. PostgreSQL deduplicates by workspace and `webhookEventId`. It locks the row through the state check and both QuoteFlow mutations. A unique reference ties the case to its draft.
- A nested transaction rolls back the new customer, draft and their audit entries if creation fails. The outer transaction preserves the review, actor, timestamp, attempt count and a bounded error code. The failure switch deliberately raises an error after customer creation. A total database outage still requires resending the request. A lost HTTP response after commit is safe to retry.
- The old `apps/legacy/api/line-webhook.js` is separate and is never called by the replay. It now fails closed if raw bytes are unavailable. Its pre-existing optional reply integrations were neither connected nor exercised. Do not register either demo endpoint with a real channel.

Run these commands from the repository root after installing the documented dependencies. The last two require the local stack. Together they use six fresh QuoteFlow sandboxes when testing resets. QuoteFlow normally allows five new sandboxes per IP per hour. Only the disposable database started by `scripts/portfolio/local.mjs` raises this to 60 for repeated local tests.

```sh
pnpm --filter @qingyu/api test src/quoteflow/line-replay.test.ts
pnpm --filter @qingyu/legacy test api/line-webhook.test.js
node scripts/portfolio/database.mjs
node scripts/portfolio/line-http.mjs
node scripts/portfolio/line-browser.mjs
```

Local results include 4 Nest signature tests, 1 legacy raw-body regression, 17 pgTAP assertions and [15 HTTP checks](line-http.json) including concurrent redeliveries, retries and approvals on PostgreSQL. After a reset, the old signature returns 401 without writing a row. The same event signed for the new workspace creates an independent draft on approval. [Browser results](line-browser.json) cover the Chinese desktop and English mobile case links through the linked QuoteFlow draft. The signed message and downstream QuoteFlow workspace use Traditional Chinese. See [desktop](line-desktop.png) and [mobile](line-mobile.png).

The sandbox supports text messages and one priced service. Real integration still requires an authorized test channel, a server-held channel secret, trusted channel-to-workspace routing independent of browser cookies, consent and retention rules, handling unsent messages, HTTPS webhook verification and delivery testing. The synthetic signature endpoint must remain isolated from live signing keys. No real-device test or production preview is claimed.

The implementation follows LINE's guidance on [receiving messages and redelivery](https://developers.line.biz/en/docs/messaging-api/receiving-messages/) and [verification of the unmodified request body](https://developers.line.biz/en/docs/messaging-api/verify-webhook-signature/).
