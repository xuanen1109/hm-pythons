# 棲所 HABITAT｜前台與後台（掛在 HM 網站底下）

- 後台：`/habitat/admin/`，從 HM 後台「工具 › 🦎 棲所 HABITAT 管理」進入
- 前台：`/habitat/`（和後台一起上線，見最後一節）
- 部署：跟 HM 同一個 Netlify 站、同一次部署，不用另開 Netlify 方案
- 任務卡：company-hq `tasks/T-0061.md`

## 用到的 HM 資源（資料和 HM 分開）
| 資源 | 棲所用法 |
|---|---|
| Firebase `hm-pythons-5ecff` | 只用 `habitat_*` 資料表，不碰 `snakes`、`im_*`、`wholesale_quotes_v1` |
| Google 登入 | 和 HM 後台同一個 Firebase App（`admin-app`），HM 後台登入過就不用再登入 |
| 誰能進後台 | 由資料庫規則決定：沿用 HM 批發後台的 `isHmWholesaleAdmin()`（Email 驗證過、在 HM 管理員名單裡）。這個資料夾裡不放名單 |
| Cloudinary `dzfnc1h7k` | 用 `hm_pythons` preset，照片放 `habitat` 資料夾 |

批發報價這一版不接（老闆 2026-12-20 指示，還在調整）。

## 資料表
| 資料表 | 內容 |
|---|---|
| `habitat_animals` | 編號（也是文件編號，大寫）、品種、基因、公母、孵化、規格、來源國、到貨日、父母、食物、狀態、前台開關、批發預覽表開關、零售價、4 格照片、飼養紀錄（最多 500 筆） |
| `habitat_animals_private` | 備註、店家價、廠商、進貨報價、匯率、落地成本 |
| `habitat_supplies` | 貨號、名稱、說明、分類、規格、售價、庫存（充足／少量／缺貨）、前台開關、照片 |
| `habitat_settings/site` | 公告列、LINE 帳號、公司資料、封面、首頁顯示隻數、語言開關、寄送付款 |
| `habitat_shops` | 店家申請資料、審核狀態（待審核／已通過／已退回）、退回原因 |
| `habitat_orders` | 訂單（文件編號 = 訂單編號 HB-年月-流水號）、品項、運費、合計、付款、寄送、狀態 |
| `habitat_counters/orders` | 每個月的訂單流水號 |

管理員能讀寫全部。沒登入的人（前台）只能讀兩種：前台開關打開的個體、網站設定 `habitat_settings/site`。欄位清單寫在 `admin/model.mjs` 的 `DOC_KEYS`，規則裡的清單要一樣（`tests/habitat-rules.test.mjs` 會比對）。

## 程式在哪
| 檔案 | 做什麼 |
|---|---|
| `habitat-data.mjs` | 品種、國家、狀態等清單和小工具（前後台共用，不連 Firebase） |
| `habitat-core.mjs` | 連 Firebase、讀寫、上傳照片；預覽網址自動換成離線測試資料 |
| `preview-data.mjs` | 離線測試用的虛構資料，正式網站不會載入 |
| `admin/model.mjs` | 後台的檢查規則：欄位、匯入比對、訂單流程、總覽數字（`tests/habitat-model.test.mjs`） |
| `admin/store.mjs` | 要一次寫好幾筆的動作：新增個體（編號重複會擋）、建立訂單（取流水號）、匯入 |
| `admin/admin.mjs` | 後台畫面 |
| `firestore.rules.snippet` | 要貼進 Firestore 規則的那一段 |

## 匯入到貨清單（個體管理 › 匯入到貨清單）
- Excel 另存 CSV（UTF-8 或 Big5 都可以），第一列是欄位名稱，一定要有「編號」。可以先下載範例檔。
- 編號不分大小寫：網站上已經有的就更新，沒有的就新增；新增的一律「檢疫中」、不上前台。
- 空白格子不會蓋掉網站上的資料；網站上有、檔案裡沒有的個體不會被刪掉。
- 同一個編號在檔案裡出現兩次，或任何一列看不懂，整個檔案都不匯入。一次 1～1000 筆。

## 上線順序（一定要照順序）
1. **先發布 Firestore 規則**（要老闆同意）：先備份現行規則，再把 `firestore.rules.snippet` 整段貼在「HM 批發進口價後台」那段後面（不要覆蓋整份），模擬器測過再發布，發布後讀回來比對。
2. **再合併這個分支**（GitHub → Netlify 自動部署）。
3. 用管理員帳號開 `/habitat/admin/`，用虛構資料把新增、匯入、訂單、店家各走一次，確認後刪掉。
4. 用沒登入的瀏覽器開 `/habitat/`：前台開關打開的測試個體看得到，關掉就看不到。

規則還沒發布就部署的話：後台會停在登入畫面，說明「沒有權限，或規則還沒發布」；前台顯示「現貨資料暫時讀不到」。都不會動到 HM 的任何資料。

## 本機預覽
`npm run preview:admin` 後開 `http://127.0.0.1:8767/habitat/admin/`。

本機和 Netlify 預覽網址一律是離線測試模式：用瀏覽器裡的虛構資料，不連正式 Firebase、照片不上傳。要重來就清掉瀏覽器的網站資料。

## 前台（`/habitat/index.html`）
對話那邊先做好的單頁前台，和後台一起上線（老闆 2026-12-20 決定）。它只讀兩種資料：前台開關打開的個體，和網站設定。規則也只開放這兩種公開讀取，`tests/habitat-rules.test.mjs` 會檢查沒有多開。
- 店家登入還沒做：前台寫「用 LINE 申請、LINE 詢價」，不寫登入看價格。「可批發的個體」表列出批發預覽表開關打開的個體，價格欄是「LINE 詢價」。
- 公告列顯示後台「網站設定」的公告，三種語言都顯示同一段（後台用中文寫），沒填就不顯示。
- 首頁封面可以在後台「網站設定 › 換封面照片」換；`assets/about.jpg` 還是 AI 示意圖，要換得改檔案。
- 「飼養知識」三篇文章還沒寫，先藏起來（`index.html` 裡的 `hidden`，頁尾連結也是）。
- 用品頁還沒做。規則裡用品的公開讀取那行（【用品頁上線才打開】）等用品頁上線再打開，同時更新規則測試。
