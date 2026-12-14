# Edge 與 WebKit 鍵盤及手機寬度驗收

2026-12-14 在 Windows 本機以 Playwright 驗收 [Microsoft Edge 159.0.4402.55](viewports.json) 及 [WebKit 27.2](viewports-webkit.json)。每個尺寸都使用獨立、乾淨的瀏覽器工作階段。報告列出實際標示、目的路徑、水平溢出像素及阻擋請求數。

| 介面 | 輸入 | 案例及 Demo 入口 | 模板與主按鈕 | MORIÉ | 水平溢出 |
| --- | --- | --- | --- | --- | --- |
| Edge 英文 1366 × 930 | Tab、Enter、空白鍵 | 6/6 | 6/6 | 成功 | 27 處皆為 0 px |
| Edge 繁中 390 × 844 | 觸控模擬 | 6/6 | 6/6 | 成功 | 27 處皆為 0 px |
| WebKit 英文 1366 × 930 | 按鈕用 Tab，27 次連結先聚焦再按 Enter | 6/6 | 6/6 | 成功 | 27 處皆為 0 px |
| WebKit 繁中 390 × 844 | 觸控模擬 | 6/6 | 6/6 | 成功 | 27 處皆為 0 px |

- 從首頁進入作品索引，檢查順序、案例性質、展示狀態及按鈕文字。逐一開啟本機展示入口，核對預期控制項或內容。LINE 明示事件回放，AI 明示本機檢索。
- 商品詳情先不選容量，核對錯誤。改選 200 mL 後加至兩件，確認 NT$3,560，第三件受限。重新整理仍有兩件，減至一件含宅配 NT$1,880。勾選模擬失敗後重試，確認出現完成畫面，重新整理購物袋為空。
- 從展示空間分別進入六套一頁式，核對概念標示。美容及工程頁的主按鈕開啟對應案例，其餘四頁開啟帶範例類型的聯絡表單。全程沒有填入聯絡資料或送出表單。

## 重跑

依[本機重跑說明](portfolio-upgrade.md)安裝相依、建置並啟動整合服務。在另一個 PowerShell 終端機由 repo 根目錄執行以下指令。第一行使用已安裝的 Edge。首次準備 Playwright WebKit 時需要網路，已有對應版本時可略過安裝指令。兩種瀏覽器的報告分開保存。

```powershell
node scripts/portfolio/viewports.mjs
$env:PLAYWRIGHT_BROWSERS_PATH="$PWD/node_modules/.portfolio/browsers"
node scripts/portfolio/node_modules/playwright/cli.js install webkit
node scripts/portfolio/viewports.mjs --webkit
```

## 驗收邊界

首次測試 WebKit 時，QuoteFlow 停在工作區開啟畫面。Next 的 `upgrade-insecure-requests` 讓 WebKit 向純 HTTP 的本機預覽要求 HTTPS 腳本及樣式，無法載入。修正範圍僅限 `VITE_PORTFOLIO_LOCAL` 啟用且 Host 為 `127.0.0.1:5173` 的本機 HTTP 代理，其餘環境維持原安全政策。兩個引擎均已在代理修正後重新驗收。

腳本只允許瀏覽器載入 `http://127.0.0.1:5173` 的 GET，攔截外部請求。四次驗收都沒有未捕捉的頁面例外或非 GET 請求。這批測試未建立後端工作區、不操作真實帳號或正式服務。

Edge 與 Chrome 同用 Chromium。Windows 上的 Playwright WebKit 預設 Tab 與 Alt+Tab 都會跳過連結。桌面 WebKit 逐一核對連結可見、tabIndex 非負、程式聚焦成功，再用 Enter 開啟。按鈕及核取方塊仍靠 Tab 巡覽，使用 Enter 或空白鍵操作。純鍵盤循序巡覽連結由 Edge 驗收。未驗證 Safari、手機實機或讀屏器。
