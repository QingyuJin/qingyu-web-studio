# BookCRM — 預約・會員・營運

正式入口：[BookCRM](https://www.qingyuweb.com/works/bookcrm)。

這是持久化的 BookCRM 核心版本。公開體驗透過同網域 Next BFF → Nest API → PostgreSQL 操作各自的隔離店家，沒有用 localStorage 代替資料庫。線上金流尚未實作完成，不能把這版描述成「只填金流金鑰即可啟用全部功能」；其他限制詳見文末。

## 已完成

- 顧客三步預約、員工能力、跨分店班表、休息／請假／特殊班／加班、營業時間、前後緩衝與設備占用。
- 後端可用時段計算、交易與資料庫排他約束；相同請求可安全重試，並發搶位只允許一筆。
- 人工／電話／現場預約；報到、開始、完成、取消、改期與未到，保留歷史與稽核。
- CRM、備註與編輯歷程、標籤、回訪建議與後端「該聯絡的客戶」篩選。
- 會員折扣與點數倍率；套票購入、使用、調整帳本，完成服務扣一次、加點數。會員尚未生效／停用時不套用優惠。
- 實際現場收付款紀錄與獨立退款帳本；操作記錄不等同第三方轉帳。
- 套票與現金互斥：已扣套票的服務不再列待收款，後端拒絕重複收款；先收取部分或全部款項的服務，完成時不再自動扣套票。
- DB 營運彙總、日期篩選、服務偏好及僅 owner 可見的員工完成數／服務產值／套票銷售／回訪率。套票成交價固定保存，不隨目錄改價回溯變更。
- Qingyu Core 登入與 tenant/RBAC；顧客只看自己、員工只看自己的行程與必要客戶資料，API 再次驗證，RLS 保護直接資料存取。
- 真實通知佇列、重試、供應商回執與定時工作。沒有憑證不宣稱送達；sandbox 一律不外送。
- Works、首頁產品入口、canonical／OG／結構化資料／sitemap。介紹頁可索引，App 與登入頁 noindex。

## Production URLs / Accounts

- 顧客：`https://www.qingyuweb.com/works/bookcrm/app/customer`
- 員工：`https://www.qingyuweb.com/works/bookcrm/app/staff`
- 店長：`https://www.qingyuweb.com/works/bookcrm/app/manager`
- 店家登入：`https://www.qingyuweb.com/works/bookcrm/login`

體驗不需要共用帳密。按「開始體驗」建立獨立 MORI 工作區，三個視角共用該瀏覽器的 HttpOnly Cookie。每個工作區有 2 分店、8 員工、20 服務、150 顧客、360 筆歷史預約及會員／套票／付款／點數歷史。預設 24 小時到期，逾期拒絕存取並由排程清理。

真實店家沿用 Qingyu Core：由有權管理者建立 organization 和第一位 admin membership；其他成員透過既有 Core 邀請流程加入。Owner 在「設定」建立品牌／分店，在「團隊」建立人員、連接既有帳號、設定能力與班表；在服務與會員設定中建立實際品項。顧客帳號先以 customer 角色加入店家，再由 owner 在 CRM「連接顧客帳號」。連接操作不建立身分、不授予角色，也不能連接其他 tenant 的帳號。

正式資料請勿使用 MORI seed。`private.seed_bookcrm_tenant` 只供測試／sandbox。初始 organization/admin 開通目前需營運人員操作 Core，沒有自助開店精靈。登入後可用 `/works/bookcrm/app/manager?mode=live&organization=<organization_uuid>` 指定店家；伺服器仍驗證成員資格。

Auth allow-list 已保存兩筆精確 callback，未更改既有 Site URL：

- `https://www.qingyuweb.com/works/bookcrm/auth/callback`
- `https://www.qingyuweb.com/works/quoteflow/app/auth/callback`

實際收件者的 Magic Link 收信／登入仍需使用者驗收；本次未假造登入，也未寄送未經請求的邀請。

## Database

沿用 Supabase/PostgreSQL、Core `organizations`、Auth `users`／`profiles`、`roles`／`organization_memberships`、`audit_logs`。新增 30 張 `public.bookcrm_*` 業務表與 `private.bookcrm_runtime_config`：

| 範圍 | BookCRM 表（省略共同前綴） |
| --- | --- |
| 店家／人員 | branches, staff_profiles, staff_branches |
| CRM／會員 | customers, membership_plans, memberships, customer_notes, customer_note_revisions |
| 排程 | services, staff_services, resources, service_resources, branch_hours, schedules, schedule_exceptions, booking_policies |
| 預約 | appointments, appointment_items, appointment_resource_allocations, appointment_status_history |
| 套票／點數 | packages, package_items, customer_packages, package_transactions, points_ledger |
| 收付款 | payments, refunds |
| 通知／體驗 | notification_jobs, notification_logs, demo_sandboxes |

精確套用 `202608270001–009`：core、demo_sandbox、operations、security_and_membership、management、scheduler、readiness、membership_validity、settlement_guard。沒有執行全域 `db push`，沒有套用／修改 QuoteFlow 或其他 pending migrations。

複合 tenant foreign keys、索引、RLS、交易／鎖定及 GiST overlap exclusion 是完整性邊界。UTC 時間戳保存；顯示與排程預設 Asia/Taipei。套票與點數由 ledger 計算，不直接覆寫剩餘額。

## Integrations / Environment

| 部署 | 變數 | 狀態 |
| --- | --- | --- |
| API | SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SERVICE_ROLE_KEY, WEB_ORIGIN | 沿用遠端 Core 設定；service role 只在伺服器 |
| Web | NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, NEXT_PUBLIC_API_URL | 沿用遠端設定 |
| API＋Web | BOOKCRM_PROXY_SECRET | 已設定；同一新產生的秘密簽署 sandbox 建立請求 |
| API | BOOKCRM_CRON_SECRET | 已設定；對應 Vault `bookcrm_worker_secret` |
| API | BOOKCRM_DEMO_TTL_MINUTES | 可選，預設 1440，限制 15–1440 |
| Web | BOOKCRM_API_URL | 可選；預設使用 NEXT_PUBLIC_API_URL |
| API | RESEND_API_KEY, EMAIL_FROM | 尚未提供；Email adapter 已實作 |
| API | LINE_CHANNEL_ACCESS_TOKEN | 尚未提供；LINE push adapter 已實作 |

只有前三類 Core／BookCRM 執行設定已連接；沒有連接外部 Email、LINE 或線上金流。

尚需人工提供的已實作通知功能憑證：Resend API key、已驗證寄件地址，以及 LINE Messaging API channel access token。還須正確的顧客 Email／LINE user ID 和聯絡同意，不能用 sandbox 假資料外送。

`bookcrm-delivery` 每 5 分鐘呼叫已驗證的 API worker，`bookcrm-expired-sandboxes` 每小時第 17 分鐘清理。兩者已啟用。排程命令、migrations、版本庫及報告不含秘密；透過 Vault 在執行時組合授權。測試 worker 回應 200，processed=3、sent=0、failed=0，sandbox 通知被安全取消。

`scripts/configure-bookcrm-runtime.mjs` 是一次性初始化工具，現有環境已設定，不要直接重跑或只旋轉單邊秘密。正式輪替需同時更新 API/Web 的 proxy secret，以及 API/Vault 的 worker secret。

## Tests / Release

詳細部署 ID、正式 HTTP 與瀏覽器證據見 `docs/bookcrm-release-20260827.md`。

- 171 項唯一的 unit／route 測試通過（排除 generated outputs 的重複測試）。
- 105 項 PostgreSQL rollback 驗收通過，含 RLS、跨 tenant、衝突、請假／設備、改期、取消、未到、會員有效期、收退款與套票互斥、點數、通知與稽核。
- 正式 BFF 30 項驗收通過，包括兩個獨立工作區、Cookie/CSRF、完整流程、fresh read、同時搶位只有一筆成功。
- 合併 API/Web/Legacy lint、typecheck、build 及遠端 build 通過。沒有停用型別、lint 或測試。
- `node scripts/prepare-bookcrm-db-check.mjs --tests-only` 只產生針對現有 schema 的 rollback 測試 SQL；已套用環境不要重新執行完整 schema 建立。

API/Web 從隔離 release monorepo root 部署；Legacy 遠端 Root Directory 為 `.`，須從安全匯出的 Legacy app 目錄部署。`scripts/prepare-bookcrm-legacy-upload.mjs` 只匯出指定 HEAD 追蹤檔案，排除原始素材、其他獨立 app、環境檔與快取。不要重新使用先前只含 BookCRM 的舊組裝工具覆蓋合併版本。

## Known limitations

- 線上訂金目前只有 PaymentAdapter 介面，尚未完成 Stripe／綠界／藍新 provider 與驗證 callback。需訂金的線上服務明確停用；店家仍能人工預約及記錄實際現場收退款。不是補一個 API key 就能開啟線上金流。
- 會員生日／指定服務優惠的 JSON 擴充欄位尚未執行；目前有效規則為會員折扣及點數倍率。
- 點數兌換／到期目前由店家以有原因的 ledger 調整處理，未提供自動到期工作與顧客自助兌換。
- 首次開店／owner 開通需 Core 營運設定，尚無自助開店精靈。真實信箱登入與外部通知需店家提供有效設定後驗收。
- 顧客個人歷史 UI 目前最多顯示 100 筆；管理預約有 100 筆分頁，CRM 每頁 30 筆。CRM 詳情中的預約明細取自目前載入的預約頁，可能少於完整統計筆數，需到「預約」後端搜尋查看其餘紀錄；員工顧客搜尋已涵蓋全部歷史，不受行程分頁限制。
- 套票 sales 是銷售紀錄金額，不等於已收現金；無可判定分店／銷售人員時不臆測歸屬。整體實收營收只計已記錄付款扣實際退款。
- 現有官網主 bundle 超過 500KB 的建置警告仍存在；沒有藉提高警告門檻掩蓋它。尚未進行長時間高併發壓力測試、完整輔具審計或正式金流認證。

本版本已交付可操作、持久化的預約／會員／營運核心，但以上差距意味尚不能宣稱完全達成「任何店家只填全部憑證即可啟用所有需求」的最終 SaaS 標準。
