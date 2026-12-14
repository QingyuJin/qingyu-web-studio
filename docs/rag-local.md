# 文件問答與來源查核

這個分支以紙港工作室的虛構出差規定測試中英文文件檢索。**本機提供原文抽取與逐段引用，公開路徑保留固定問答示範。** 沒有接生成模型、收費服務、公司內部文件或正式帳號。

## 如何重跑

使用 Python 3.10 以上版本，在 repo 根目錄執行。不需要安裝原引擎完整的 requirements.txt。

```sh
python -B apps/legacy/rag-engine/qingyu-rag/test_portfolio.py -v
python -B apps/legacy/rag-engine/qingyu-rag/portfolio_eval.py --original --strict
python -B apps/legacy/rag-engine/qingyu-rag/portfolio_eval.py --strict
```

第一個指令跑九個測試，包括 HTTP 介面、無效輸入、版本、引用、口語改寫及歧義拒答。測試用暫存的 v3 把住宿上限改成 3,125 元，核對未指定版本時答案跟著新文件更新，明指 v1 與 v2 仍可回查。另用兩個同時符合報銷證明需求的段落，核對歧義時沒有回答或引用。第二個指令只重跑[原 26 題](rag-evaluation-original.json)。第三個指令重跑[擴充後的 46 題](rag-evaluation.json)。兩者都會重新匯入文件，分開覆寫對應報告，保留[修正前的逐題結果](rag-evaluation-before.json)。

要測瀏覽器，先按 [作品集啟動說明](portfolio-upgrade.md) 開啟本機整合環境。它會一併啟動 Python 服務。若本機 Python 執行檔名稱不同，啟動前用 `PORTFOLIO_PYTHON` 指定執行檔。從 [中文案例](http://127.0.0.1:5173/works/rag-consultant?lang=zh-Hant) 或 [English case](http://127.0.0.1:5173/works/rag-consultant?lang=en) 開啟示範。問「住宿上限和報銷期限是什麼？」後點兩條引用，分別核對 v2 的住宿上限 3,000 元及報銷指南的 10 個日曆日。再問「v1 的住宿上限是多少？」應回到 2,400 元的舊版。詢問育嬰補助會拒答，沒有引用。

`node scripts/portfolio/rag-browser.mjs` 從案例入口檢查上述流程、等待、模擬 503 後重試及引用定位。參考 [瀏覽器結果](rag-browser.json)、[英文桌面](rag-1360.png) 與 [中文手機](rag-390.png)。[固定導覽](http://127.0.0.1:5173/demo/rag-consultant?sample=1&lang=zh-Hant) 可獨立查看，不提供動態檢索。

若只需 API，可在整合環境未啟動時單獨執行 `python -B apps/legacy/rag-engine/qingyu-rag/portfolio.py serve`，以 Ctrl+C 停止。服務只監聽 127.0.0.1 的 54123 連接埠。兩種啟動方式擇一使用。

| 介面 | 行為 |
| --- | --- |
| GET `/api/portfolio-rag/documents` | 版本、是否現行、逐段 ID、完整原文及中英文範例 |
| POST `/api/portfolio-rag/ask` | 以 JSON 送出 `{"lang":"en","question":"What was the v1 lodging cap?"}`，取得 `answer`、`refused`、`citations` 及 `latencyMs` |

## 可重用部分與取捨

本工作樹有 [Qingyu RAG Engine](../apps/legacy/rag-engine/qingyu-rag/README.md)。[apps/knowledge](../apps/knowledge/src/index.ts) 仍是空入口。未找到同名 Qingyu LLM Platform 的獨立實作，沒有檢查庫外私有專案。

- [離線查詢程式](../apps/legacy/rag-engine/qingyu-rag/portfolio.py) 匯入[自製來源](../apps/legacy/rag-engine/qingyu-rag/portfolio_sources.json)，每語系各有出差辦法 v1、v2 和報銷指南 v1。六份版本文本共十二個段落。重新啟動時重新匯入，沒有使用者上傳或永久查詢紀錄。
- 沿用原有 `documents.DocumentVersionStore` 建立臨時 SQLite 版本表，讀回每版原文與狀態。以既有 `chunking.chunk_text` 在段落邊界切分，不跨段重疊。介面的段落 ID 由語系、文件鍵、版號和段次組成。匯入完成後移除臨時資料庫。
- 預設查各文件的現行版，支援指定版號及前一版。按連接詞拆開問題，以中英文詞彙表正規化領域詞組。每一部分須在所選版本找到唯一涵蓋查詢詞的段落。部分缺證據或有歧義就整題拒答。非拒答結果逐段複製原文，引用 ID 可以直接定位。
- 「住一宿」「過夜」對應住宿與每晚，「拿回多少錢」對應金額上限。英文的 proof、supporting documents 與 paperwork 代表所需文件，get expenses back 代表報銷。只有仍存在文件要求或期限等詞時才省略提交動詞，避免拿住宿上限回答「What must I submit for overnight stays?」。海外、醫療等額外限制仍須有來源支持。
- 原引擎的向量路徑依賴 scikit-learn、NumPy 等套件，生成路徑會呼叫 Anthropic。這次保留原模組，另以小型本機索引驗證版本與引用。沒有驗證生成式回答、向量語意搜尋、大規模文件、多租戶或真實使用者資料。

## 實測與失敗例

[評測程式](../apps/legacy/rag-engine/qingyu-rag/portfolio_eval.py) 為每題獨立指定來源 ID 與必要事實。答題時要比對引用順序、版本、全文與關鍵事實。無答案時須明示拒答並回傳空引用。每題測量一次程序內查詢和原文抽取，匯入時間另列。這些數字不包含網路往返或瀏覽器繪製。

2026-12-14 修正前重跑嚴格評測為 **24/26**，結束碼 1。15 題引用正確、9 題正確拒答，以下 2 題誤拒。保留原題目、來源文件、指定段落與必要事實。單元測試會逐題比對前後標籤，並比對文件 SHA-256。

| 原誤拒問題 | 期望段落 | 修正前 | 修正後引用 |
| --- | --- | --- | --- |
| 出差到外地過夜，住一宿可以拿回多少錢？ | `zh-Hant-travel-v2-p1` | 拒答，無引用 | `zh-Hant-travel-v2-p1`，每人每晚上限 3,000 元 |
| What proof must I submit to get my travel spending back? | `en-expenses-v1-p2` | 拒答，無引用 | `en-expenses-v1-p2`，收據照片和出差日期 |

修正後，原題嚴格評測 **26/26**。另加 10 題中英改寫或多段查詢、10 題容易混淆的無依據問題。擴充嚴格評測 **46/46**，共 27 題正確引用、19 題正確拒答，結束碼 0。逐題引用、回答、拒答狀態及延遲見 [JSON](rag-evaluation.json)。預設指令把新增 20 題納入回歸門檻，原兩題探索案例仍計入總分。`--strict` 和單元測試均要求所有題目通過。這是人工整理、已知領域的小型回歸集，未評估未知文件或任意口語查詢的泛化能力。

## English handoff

This self-directed demo uses a small synthetic corpus and offline extractive search. Codex assisted with implementation and test execution. The [baseline](rag-evaluation-before.json) preserves two false refusals. After phrase normalization, the [unchanged benchmark](rag-evaluation-original.json) passed 26/26 and the [expanded suite](rag-evaluation.json) passed 46/46. Each row includes expected evidence, actual citations, an answer or refusal and local latency. These are known-domain regression results. The public sample remains a preset walkthrough. Dynamic search and browser evidence apply to the local test environment only.
