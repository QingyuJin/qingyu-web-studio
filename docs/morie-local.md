# MORIÉ SELECT 購物流程驗收

[本機繁中案例](http://127.0.0.1:5173/works/morie?lang=zh-Hant) · [Local English case](http://127.0.0.1:5173/works/morie?lang=en)

概念品牌、模擬交易。既有 Next 靜態商店與 Zustand 購物袋保留。Codex 協助補容量與庫存規則、購物袋鍵盤操作、失敗重試及下列驗收。所有庫存與運費只用來示範介面狀態。範例聯絡人與地址固定，結帳表單只有配送選項、示範門市及一次失敗開關。沒有實際訂單、扣款、出貨或庫存保留。

## 操作步驟

1. 使用新的瀏覽器設定檔，從案例開啟展示商店。先開空購物袋，確認沒有結帳按鈕。按 Esc 或「關閉購物袋」返回，從首頁精選商品開啟「植萃潔顏露」。
2. 未選容量就按「加入購物袋」，檢查提示及焦點。選 200 mL 後加入，單價 NT$1,780。加至 2 件共 NT$3,560，符合模擬免運。再加一次出現庫存不足提示，數量及小計維持不變。
3. 重新整理後打開購物袋，仍有 2 件。減至 1 件，按「前往模擬結帳」。宅配應為 NT$1,880，改選門市取貨應為 NT$1,780。桌面可用 Tab 與 Shift+Tab 在購物袋中循環，Esc 關閉回到原本的按鈕。
4. 勾選「模擬一次付款失敗」，按完成模擬訂單。處理時送出按鈕停用。失敗後可由「返回購物袋」檢查商品或修改數量。關閉購物袋後重試，看到 DEMO 開頭的示範編號，購物袋清空。重新整理應回到空結帳頁。
5. 從空結帳頁回到全系列，開「平衡調理液」。200 mL 為示範售完規格，不能選取。

## 重跑

在 repo 根目錄依[整體說明](portfolio-upgrade.md)準備相依套件。MORIÉ 單測不需要資料庫。要從作品入口驗收，請以建置版的本機預覽啟動。Legacy 建置會將新版靜態輸出同步至 `apps/legacy/dist/demo/morie`，單獨以 Vite dev 讀取舊版 public 檔案無法驗證此批變更。

```powershell
pnpm.cmd --filter @qingyu/morie-store lint
pnpm.cmd --filter @qingyu/morie-store typecheck
pnpm.cmd --filter @qingyu/morie-store test
pnpm.cmd --filter @qingyu/morie-store build
pnpm.cmd build
node scripts/portfolio/local.mjs
```

保留預覽終端機，另開終端機執行 `node scripts/portfolio/morie-browser.mjs`。預設使用 Chrome，每次以兩個乾淨的瀏覽器工作階段重跑並覆寫本頁報告及截圖。腳本阻擋外部網域與非讀取請求，會檢查商店是否發出寫入請求。

- [4 項單測](../apps/morie-store/tests/cart.test.mjs)涵蓋不同容量的價格與庫存、無效選項、舊購物袋合併與重新計價、免運臨界值及取貨方式。
- [Playwright 結果](morie-browser.json)包括英文桌面 1366 × 930 純鍵盤操作、繁中 390 × 844 模擬觸控。兩條流程逐頁檢查水平溢出、未捕捉的頁面錯誤及寫入請求。
- [庫存提示桌面](morie-stock-desktop.png) · [庫存提示手機](morie-stock-mobile.png) · [付款失敗桌面](morie-desktop.png) · [付款失敗手機](morie-mobile.png)

## 設計限制

`localStorage` 只將商品 slug、容量及數量存入 `morie-cart`。重新載入用目前型錄計價，移除不存在的規格並限制數量。瀏覽器禁止儲存時，購物袋僅保留在目前頁面的記憶體。多分頁沒有同步庫存。配送方式、失敗狀態和示範編號不持久化。只驗收本機 Chrome 及手機寬度模擬，未驗證實機、讀屏器、正式站或金流。
