# 鑫匠工程｜案例交付與驗證

2026-12-14 只修改 Qingyu 作品集的案例、索引摘要和驗證程式。未改客戶網站、表單端點、電話號碼或施工照片。

## 可核對的內容

- 中文案例為 [作品集案例](http://127.0.0.1:5173/works/xinjiang?lang=zh-Hant)，英文為 [English case study](http://127.0.0.1:5173/works/xinjiang?lang=en)。兩者的主要按鈕都指向工作室既有的 [中文展示副本](http://127.0.0.1:5173/demo/xinjiang?lang=zh-Hant)。次要文字連結指向 [客戶官網](https://xinjiang-website.vercel.app/)。
- 交付清單包含響應式單頁、七項服務、施工流程、八組完工案例、四張施工現場照、手機導覽、電話連結和詢價表單。可以從磁磚修補對照浴室翻新實例，再找到相簿下方的詢價連結。停在表單即可，請勿撥號或送出測試詢價。
- 改版前的介紹方式來自 `45fe247` 的 `apps/legacy/src/site/studioContent.js` 與 `workCaseI18n.js`。原文已提及逐一傳送服務與施工照片、案例與詢價入口分散。沒有使用客戶對話，也沒有轉換率或營收資料。

## 素材與界線

沿用 `45fe247` 已有的 [作品集截圖](../apps/legacy/public/studio/work/xinjiang-v2.webp)。原工作區 `docs/site-revamp-v2/proof/provenance.json` 的 xinjiang 條目記錄 2026-10-18 取自 [工作室公開展示頁](https://www.qingyuweb.com/demo/xinjiang?lang=zh-Hant)，使用已刊登的客戶網站照片。此來源紀錄未隨乾淨基線提交。原工作區和分支所用 WebP 的 SHA-256 相同，見 [驗證紀錄](xinjiang-verification.json)。未新增任何照片、對話或客戶原始碼。沒有另行取得素材授權書，既有公開紀錄不能推定新增發布用途已授權。

## 重跑

安裝主專案及 `scripts/portfolio` 的既有測試依賴並準備 Chrome。在專案根目錄使用下列其中一條指令。

```sh
# 既有本機測試服務，僅允許瀏覽器 GET 到 127.0.0.1:5173
node scripts/portfolio/xinjiang-browser.mjs

# 不依賴應用後端。臨時 Vite 使用 5189，結束自動關閉
node scripts/portfolio/xinjiang-browser.mjs --standalone

# 加查既有公開官網及 PRO360 公開頁的 HTTP 狀態和標題
node --use-system-ca scripts/portfolio/xinjiang-browser.mjs --standalone --check-public-links
```

預設僅寫 `docs/xinjiang-local.json`。加上 `--check-public-links` 後另由 Node 發出無 Cookie 的唯讀 GET，不跟隨重新導向、不執行外站腳本，寫入 `docs/xinjiang-verification.json`。電話只在記憶體內比對一致性，紀錄不包含號碼或個人檔案網址。

## 實測結果

第三條指令在 390 和 1280 CSS 像素寬度各跑繁中、英文入口，共四組。每組從作品卡開案例，再進工作室副本，點完工案例及線上詢價連結。核對服務名稱、工程選項、聯絡欄位、電話連結一致性、可讀圖片尺寸及替代文字。共十二張照片均可解碼，手機圖片原始寬度至少為顯示寬度的 1.58 倍。四組都沒有水平溢位、瀏覽器 JavaScript 錯誤或非 GET 請求。客戶官網及去重後的一個 PRO360 公開頁均回應 200，標題符合預期。

限制是桌機版一張施工現場輔圖原寬 270 像素，顯示寬度 293 像素，可能略糊。八張主要完工照都沒有放大。這次沒有更換客戶素材，沒有測試電話接通、詢價收件或商業成效。圖片解碼和像素比只驗證技術條件。
