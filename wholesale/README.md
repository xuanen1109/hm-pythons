# HM.PYTHONS｜批發進口價後台（Firestore 接入候選版）

網址路徑 `/wholesale/`，**官網與既有管理後台都不新增導覽入口**。使用 HM 原本 Google Firebase 專案 `hm-pythons-5ecff`，並核對與 `admin-modules/catalog.mjs` 相同的管理員 Email 名單。

## 資料儲存
- 獨立 Firestore collection：`wholesale_quotes_v1`，與 `snakes`、`im_sales`、交配繁殖等正式資料分離。
- 管理員登入後才啟動集合訂閱。可跨裝置即時讀取與同步新增、編輯、刪除報價。
- CSV / JSON 匯出與 JSON 匯入保留；匯入資料一律標記「待核對」，最高 1000 筆，分批寫入，失敗會顯示部分匯入數。
- 原本使用者瀏覽器 `localStorage` 的資料 **不會自動上傳、覆寫或刪除**。BOT 頁有「手動匯入舊版本機資料」按鈕，含明確確認。原有示範資料不會自動進雲端。
- 暫時 **不開放 BOT 自動網路寫入**。它需要另外的後端身分與待審核流程。

## 必做的 Firebase 安全配置

⚠️ 本 GitHub 專案未提供正式 Firestore rules 原始檔，而本工作環境也沒有讀取或部署目前 Firestore 規則的權限。**不能直接假設新集合受保護**；因此 GitHub 功能分支不應當成已經可以安全使用的線上環境。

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
