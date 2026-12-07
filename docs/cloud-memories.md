# 公開共用記憶

每個共用命名 ID 對應一份 Cloudflare D1 紀錄，不需登入帳號，但每個 ID 都有自己的密碼。這是共用學習紀錄，命名 ID 不代表經過認證的帳號身分。

## 密碼

- 搜尋清單公開名稱、題次與交卷次數；讀取完整紀錄（GET /memories/:id、/versions）與寫入（PUT）都要 X-Memory-Key 標頭。
- 瀏覽器以 PBKDF2-SHA256（150,000 次，鹽為 `preflight-memory:` 加正規化 ID）把密碼轉成 256 位元金鑰；資料庫只存該金鑰的 SHA-256（key_hash），不存密碼。
- 金鑰記在 localStorage 的 `preflight-cloud-keys-v1`，與記憶卡分開，所以匯出的備份不含金鑰。密碼錯誤時會忘記舊金鑰並要求重新輸入。
- 同一 ID 15 分鐘內錯 20 次會暫停 15 分鐘（429）。建立新 ID 必須設定密碼；沒有 key_hash 的紀錄一律拒絕讀寫。
- 沒輸入密碼的裝置仍可作答，紀錄留在本機，狀態顯示「需要密碼」；輸入正確密碼後自動同步。
- 密碼雜湊不提交到程式庫；HSUN 的 key_hash 由管理者用 wrangler 直接寫入。

## 使用

1. 原電腦首次開啟新版網站時，既有本機 HSUN 自動連結到預留的共用 HSUN，並保留原始儲存鍵與備份。雲端尚未收到原電腦資料前，卡片顯示「等待原電腦同步」，不能選取空白卡開始練習。
2. 平板開啟右上角設定，在共用記憶卡片下方搜尋 HSUN；勾選後輸入密碼，即可讀取完整紀錄並接續練習。
3. 加號可建立新的唯一命名 ID，同時設定該 ID 的密碼；建立後再勾選使用。大小寫與全形差異視為相同 ID，資料庫以唯一鍵拒絕重名。命名 ID 建立後不可更改。
4. 其他既有本機卡片可用「將目前記憶公開共用」上傳。匯入備份永遠新增獨立本機卡片，不會自動連結或覆寫雲端。
5. 共用卡片會在作答後、恢復連線及約每 15 秒同步。本機卡片名稱可另外修改；雲端 ID 保持相同。離線時先保留本機，回復連線後補傳。

如果共用 HSUN 已有紀錄，而另一台瀏覽器還保留未連結的同名舊備份，不直接加總以免重複計分；原卡保留，可選雲端 HSUN 或用新 ID 公開舊備份。網站無法從遠端直接讀取原電腦的 localStorage；必須由原電腦首次開啟新版完成上傳。

## 同步及保留

- 本機快取增加 cloud.id、version、baseData、pending、inFlight，先寫本機再傳送，未收到回應的請求保留固定 mutationId；重試不重複計分。
- 三方合併以已同步基準計算作答增量。不同裝置同時新增的作答合併；同一份測驗同題重複提交，以事件 ID 去重。不同未完成測驗保留到 sessionArchive，介面使用較新開始的測驗。
- 既有成績、作答事件與封存測驗不可修改或移除；累計答對／答錯次數不可降低。沒有刪除、清空或改共用 ID 的 API。
- D1 的 memories 儲存目前資料，memory_versions 儲存初始快照與後續變動；每次版本更新以條件版本及原子 batch 寫入。資料表觸發器阻止刪除記憶及修改／刪除版本紀錄。
- 共用 API 不上傳瀏覽器裝置碼、原始 legacy 備份或任意本機附加欄位。學習紀錄包括 stats、history、session、attemptEvents、sessionArchive、onboarded。
- 單份雲端學習資料上限約 1.5 MiB；超過時保留本機作答並提示匯出備份，不清除舊紀錄。仍可匯出／匯入 JSON。

## 部署

前台仍使用 GitHub Pages，cloud-config.js 設定公開 API URL，不包含私密金鑰。

後端設定：backend/wrangler.jsonc。D1 資料庫：drone-license-memories；Worker：drone-license-memory-api。

```sh
# 全新資料庫只需執行完整 schema 一次
npx wrangler@4 d1 execute drone-license-memories --remote --file backend/schema.sql --config backend/wrangler.jsonc --yes
npx wrangler@4 deploy --config backend/wrangler.jsonc
```

add-summary-columns.sql 與 add-password-columns.sql 都是既有資料表的單次遷移，已套用；新資料庫使用 schema.sql，不要重跑此 ALTER 遷移。

GET /health；GET /memories?q=名字&offset=0（每頁 20）；POST /memories（建立）；GET /memories/:id（完整內容）；PUT /memories/:id（版本條件寫入）；GET /memories/:id/versions（最近 50 次版本資訊）。

## 驗證

tests/cloud.test.js 以獨立 SQLite 資料庫及兩組獨立 Storage 執行實際 Worker 路由，涵蓋重名、分頁搜尋、版本衝突、不可刪除、雙裝置合併、同題去重、遺失回應、離線補傳及 HSUN 遷移。不操作使用者瀏覽器或正式記憶資料。正式 API 僅進行 health 及目錄唯讀檢查。
