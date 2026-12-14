# QuoteFlow

正式入口：`https://www.qingyuweb.com/works/quoteflow`。工作區 `/works/quoteflow/app/sales`，客戶連結 `/q/<token>`。

## 架構與資料

Legacy 公開作品頁 → Next.js 同源 BFF → Nest API → 既有 Supabase PostgreSQL / private Storage。沿用 Core Auth、organizations、roles、memberships、permissions、audit_logs、notification_deliveries、stored_files；沒有另一套登入或資料庫。

`202608280001–007` 為本產品 migrations。共用專案有其他產品開發，禁止未檢查清單就執行全域 db push。QuoteFlow migration 007 已透過精確 SQL 套用並登記 history。

Sandbox 每次建立獨立 organization，含禾築工程、80 客戶、120 品項、300 歷史報價、3 業務、2 主管與1管理員。全部為虛構資料，操作走同一套 API、資料庫交易與稽核。24 小時後拒絕存取；到期不會刪掉報價歷史。大量營運前需另外安排保留政策與定期儲存清理，不能直接刪除 immutable versions。

## 正式公司啟用

使用既有 Core 成員邀請/租戶管理先建立公司與 admin membership，進入 `/works/quoteflow/app/login` 以受邀 Email 登入。首次開啟由 admin 初始化 QuoteFlow 設定與權限；其他員工沿用 Core membership。管理員先設定公司資訊、品項/服務、單位、成本、售價和價格規則。正式租戶不會混入示範資料。

Supabase Auth redirect allow-list 需精確包含 `https://www.qingyuweb.com/works/quoteflow/app/auth/callback`，已增量加入。既有 Site URL 未變動。登入沿用 Supabase Magic Link；實際信箱收信仍需受邀使用者驗證，不會替使用者建立共用密碼。

業務只可讀寫自己的客戶與報價。Core `quoteflow.access` 控制產品存取；成本同時檢查 `quoteflow.cost.read` 與 account `can_view_cost`。主管/管理員可讀成本、核准報價，只有管理員可維護設定。API 及 SQL 均做 tenant/role/ownership 檢查。

## 報價與安全

DB 價格引擎支援固定單價、數量級距、前項淨額百分比、選配加價、折扣、最低費用與稅。百分比管理費應排在其計價基礎項目之後。稅額逐項四捨五入到小數2位；毛利以未稅淨額計算。

每次修改新增不可修改的 version，CAS `base_version_id` 防止覆蓋其他修訂。折扣/低毛利需要核准，核准綁定版本；新版本撤銷舊分享。接受綁定確切版本與客戶姓名，保留時間與雜湊 IP；接受與轉案件均可安全重試。

分享 token 為32位元組亂數、只儲存 SHA256。公開 JSON/PDF 在後端移除成本與毛利。應用程式日誌遮蔽公開 bearer token；平台層 access logs 請限制管理員存取。公開頁 noindex/no-referrer/no-store。

PDF 由 DB immutable snapshot 產生，嵌入 Noto Sans TC（SIL OFL，授權附於 assets），存入私有 Storage 並在 DB 建立文件紀錄。附件上限2MB，PDF/JPEG/PNG/WebP，檢查 MIME 與 magic bytes；只有該版本標示客戶可見的附件可由對應 token 下載。新版本不會自動公開舊版附件。

## 環境與通知

- API 沿用 SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY / SUPABASE_SERVICE_ROLE_KEY / WEB_ORIGIN。
- Web 沿用 NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY / NEXT_PUBLIC_API_URL。
- API 與 Web 使用同一個 QUOTEFLOW_PROXY_SECRET（伺服器端，至少32字元）。已配置正式環境，用來簽章 BFF 轉送的訪客 IP；本機未簽章不信任任意 forwarded headers。
- 選配通知：RESEND_API_KEY + EMAIL_FROM；LINE_CHANNEL_ACCESS_TOKEN。未配置不顯示可用寄送；sandbox 永遠禁用外部通知。Provider 確認成功且送出紀錄成功保存後才標示已傳送；失敗保存為 failed，可重試。通知 Provider 尚未配置/實際寄送未驗證，不宣稱已寄信或發LINE。

DB 限流：每IP每小時最多5個 sandbox、每帳號每分鐘180次、公開讀取依IP及token、回覆每IP/token每分鐘12次。Supabase direct anon/authenticated 不能讀 QuoteFlow 成本表或執行 privileged RPC。

## 驗證與發布

`supabase/tests/quoteflow.test.sql`：41項 pgTAP，begin/rollback、finish(true) 嚴格失敗。
`scripts/quoteflow-http-check.mjs`：12組真實 HTTP/DB/Storage 驗收；只使用新建的隔離 sandbox。`QUOTEFLOW_TEST_API` 可指定 API URL，預設 localhost:4012。會在 outputs/quoteflow 產生紀錄，*.local 不可提交或公開。

API / Web / Legacy 各自 lint、typecheck、tests、build。瀏覽器實際完成浴室 V1 135,135 →要求移除馬桶→V2 122,010→接受→正式案件→重新整理仍存在。PDF 已轉 PNG 檢查中文字體、分頁與合計。UI 驗證375/390/430/768/1440。

發布用隔離 release worktree，保留已上線 FlowOrder，不帶入其他未完成功能。API entry 使用 Nest 完整編譯後的 dist，PDF assets 由 Vercel includeFiles 打包，PDFKit 初始化直接使用 Noto，避免動態標準字型遺失。三個 Vercel project 均先 `--prod --skip-domain`，驗證後再按 API→Web→Legacy promote。API/Web project rootDirectory 分別為 apps/api、apps/web，CLI 從 monorepo root 執行；Legacy project rootDirectory 為「.」，CLI 必須從隔離 release 的 apps/legacy 執行。每次 promote 前與共用工作區其他任務協調，後續產品須以最新上線提交為基底。
