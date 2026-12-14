# 六套一頁式網站共用驗證

2026-12-14 使用同一組瀏覽器測試，從 [繁中展示空間](http://127.0.0.1:5173/showcase?lang=zh-Hant) 和 [English showcase](http://127.0.0.1:5173/showcase?lang=en) 逐卡進入。保留接案聯絡入口，所有產業內容均為概念展示。

| 產業 | 路徑 | 主要按鈕 | 到達頁面 |
| --- | --- | --- | --- |
| 美容保養 | `/onepage/beauty` | 查看預約案例 | BookCRM 案例 |
| 牙醫診所 | `/onepage/clinic` | 洽詢診所網站 | 工作室網站需求表單 |
| 餐飲 | `/onepage/restaurant` | 洽詢餐飲網站 | 工作室網站需求表單 |
| 室內工程 | `/onepage/construction` | 查看估價案例 | QuoteFlow 案例 |
| 精密製造 | `/onepage/manufacturing` | 洽詢製造網站 | 工作室網站需求表單 |
| 軟體服務 | `/onepage/saas` | 洽詢軟體網站 | 工作室網站需求表單 |

共用元件保留語系與來源，主圖和頁首使用相同目標，頁尾指向 `/contact?case=<slug>&type=landing&lang=<locale>` 並可返回展示空間。移除舊目錄內未使用的訂位、掛號、試用等文字，測試直接比對畫面標示。各卡連結加入品牌辨識，鍵盤焦點加強對比，預覽按鈕與軟體範例切換提供可讀狀態。

## 如何重跑

安裝專案和 `scripts/portfolio` 的測試依賴並備妥 Chrome。若 5173 已有本機驗收服務，從 repo 根目錄執行 `node scripts/portfolio/showcase-browser.mjs`。單獨檢查前端則執行下列命令，自動開關 5189 的本機 Vite。

```sh
node scripts/portfolio/showcase-browser.mjs --standalone
pnpm --filter @qingyu/legacy exec vitest run src/onepage
pnpm --filter @qingyu/legacy exec eslint src/onepage
```

## 這次結果

[逐路徑紀錄](showcase-verification.json) 包含 390 與 1280 CSS 像素、繁中與英文、六套模板，共 24 組。手機模擬觸控點卡，桌面以 Tab 和 Enter 進入。兩種寬度都檢查鍵盤焦點、預覽切換、實際目的頁、導覽錨點、表單來源與空白必填欄位、返回入口。軟體範例另以鍵盤切換三個示範狀態。35 個圖片資產均成功解碼，沒有水平溢位或 JavaScript 例外。兩組 Vitest 共 11 項通過，元件 ESLint 通過。

只允許本機 GET，非 GET 請求計數為零。LINE 和電子郵件僅核對連結，不啟動應用程式。未輸入資料、未送單、未驗證真人收件。這是 Chrome 模擬視窗和觸控的結果，沒有實機、螢幕閱讀器或 Threads 預覽結果。
