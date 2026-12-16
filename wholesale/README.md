# HM.PYTHONS｜批發進口價後台（Firestore 版）

> 目前狀態（2026-12-15，T-0050）：`wholesale_quotes_v1` 的 Firestore 規則已在 `hm-pythons-5ecff` 發布，只允許 Email 已驗證的 HM 管理員讀寫。發布前已備份原規則、用 Firestore 模擬器比對改前改後（原有集合權限不變），發布後在正式站用虛構資料測過新增、重新整理、編輯、刪除。下方「必做的 Firebase 安全配置」保留為之後修改規則時的流程。

網址路徑 `/wholesale/`，**官網與既有管理後台都不新增導覽入口**。使用 HM 原本 Google Firebase 專案 `hm-pythons-5ecff`，並核對與 `admin-modules/catalog.mjs` 相同的管理員 Email 名單。

## 資料儲存
- 獨立 Firestore collection：`wholesale_quotes_v1`，與 `snakes`、`im_sales`、交配繁殖等正式資料分離。
- 管理員登入後才啟動集合訂閱。可跨裝置即時讀取與同步新增、編輯、刪除報價。
- CSV / JSON 匯出與 JSON 匯入保留；匯入資料一律標記「待核對」，最高 1000 筆，分批寫入，失敗會顯示部分匯入數。
- 原本使用者瀏覽器 `localStorage` 的資料 **不會自動上傳、覆寫或刪除**。BOT 頁有「手動匯入舊版本機資料」按鈕，含明確確認。原有示範資料不會自動進雲端。
- 暫時 **不開放 BOT 自動網路寫入**。它需要另外的後端身分與待審核流程。

## 報價欄位（2026-12 起）
- 分類：`country` 國家、`species` 品種、`morph` 基因／品系（必填）、`spec` 規格（例如 4–6cm、寶寶、成體）、`sex` 公母（`M` 公、`F` 母、`unknown` 不分公母）。清單可依國家、品種、基因、規格、公母篩選。
- 價格：`currency` 幣別（ISO 三碼，例如 `JPY`）、`wholesaleAmount` 該幣別的報價、`fx` 1 單位該幣別換多少新台幣、`fxDate` 匯率日期（手動填時留空）。
- 舊格式 `wholesaleUsd`（一律視為美元）仍可讀取與匯入；在頁面上編輯舊紀錄並儲存時，會改存成新格式。
- BOT 匯入：沒填 `currency` 時依國家自動帶入幣別（例如 日本 → JPY，也接受 Japan 等英文國名）；沒填 `fx` 時套用當天匯率；非美元又抓不到匯率時會拒絕匯入，不會用 32.5 硬算。`sex` 也接受 公／母／不分公母、male／female、1.0／0.1。
- 匯入比對（2026-12-16 起）：`code` 是固定編號（例如 BP-0001、CMP-0001），比對時去掉前後空白、不分大小寫（bp-0001 也會對到 BP-0001）。
  1. `code` 已在網站上（剛好一筆）→ 更新那一筆，保留原本的文件 ID，不管匯入檔的 `id` 是什麼。編號照網站上原本的寫法，不會只因為大小寫不同就改寫。
  2. `code` 沒對到或沒填 → 用該筆自己的 `id`：網站上有同 id 就覆蓋（例如把雜湊編號換成 BP 編號），沒有就新增。沒填 `code` 而覆蓋到既有資料時，保留那一筆原本的編號。
  3. 網站上同一個 `code`（不分大小寫）已有兩筆以上 → 不論匯入檔有沒有這個編號，整批停止，列出重複的編號和文件 ID，不自動合併。完整清單顯示在匯入區下方。
  4. 匯入檔裡 `code` 重複（不分大小寫），或兩筆會寫到同一筆資料 → 整批停止，不寫入任何資料。
  5. 網站上有、但匯入檔沒有的資料**不會刪除**。要刪舊資料請另外處理。
  - 比對邏輯在 `quote-model.mjs` 的 `planImport`，測試在 `tests/wholesale-import-plan.test.mjs`。
- 程式：欄位檢查與成本計算在 `quote-model.mjs`，幣別清單與匯率在 `fx-rates.mjs`，測試在 `tests/wholesale-quote-model.test.mjs`。

## 匯率
- 來源：ExchangeRate-API 免費版（`open.er-api.com`，不需金鑰、不收費，HM 後台原本就在用），每天更新一次的市場中間價。實際匯款或刷卡匯率通常略高，每筆可手動改。
- 瀏覽器會暫存 6 小時，抓不到時先用上次抓到的，並標示「連線失敗」。
- 幣別清單以爬蟲進出口主要國家為主：USD、EUR、JPY、KRW、GBP、CAD、AUD、HKD、CNY、SGD、MYR、THB、IDR、PHP、VND、XOF（多哥、貝南等西非）、GHS（迦納）、TWD。要加幣別，在 `fx-rates.mjs` 的 `CURRENCIES` 加一行。
- 預覽網站（離線測試模式）不連外部服務，改用固定的假匯率。

## 上線順序（新欄位）
現行正式規則只接受舊欄位，新格式的報價會被拒絕。上線時必須照這個順序：
1. 照下方流程發布新版 `firestore.rules.snippet` 的規則（新舊格式都接受，舊網頁照常可用）。
2. 再合併並部署網頁。順序反過來的話，新網頁在規則更新前會存不進去。

## 必做的 Firebase 安全配置

本 GitHub 專案不放正式 Firestore rules 原始檔。之後若要修改規則（例如管理員名單變更），照下列步驟做，**不可直接假設新集合受保護**。

1. 在 Firebase 專案 `hm-pythons-5ecff` 的 Firestore Rules 讀取**完整現行規則**並備份。
2. 把 `wholesale/firestore.rules.snippet` 中的 helper + `match /wholesale_quotes_v1/{quoteId}` 合入現有 `match /databases/{database}/documents`，保留所有既有 HM 規則。**不可覆蓋整份原規則。**
3. 檢查其他 wildcard `allow` 是否可能讓非管理員讀寫 `wholesale_quotes_v1`。Firestore 多條 match 規則的 allow 是 OR，不可依賴較嚴的規則覆蓋較寬的規則。
4. 用 Firebase Emulator Rules Unit Test 實測：未登入與非管理員的 get/list/create/update/delete 全拒絕；管理員以上動作全部符合預期；既有 HM 資料讀寫未受影響。部署規則後用真實管理員開正式頁測試新增、重載、另一裝置讀取、更新與刪除同一筆測試資料。
5. 完成後才將這個分支的網頁程式合併並部署。若規則尚未配置，登入後將看到 Firestore 無法讀取的提示，**不會退回本機假裝同步成功**。

## 安全限制
- 前端管理員名單與 Google 登入只負責顯示 UI。最終讀寫權限由 Firestore Rules 決定。
- 靜態 HTML 仍是公開檔案；隱藏連結、noindex、瀏覽器 localStorage 都不是機密資料的保護措施。
- 若管理員 Email 名單未來變更，必須同步修改前端和 Firestore Rules。
- 不修改任何正式 HM 商品／銷售／繁殖／ScaleSwap 內容與排程。
