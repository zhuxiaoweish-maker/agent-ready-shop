# 頁頭動作區狀態稿（header-actions）

由 Open Design（`frontend-design`，本機 daemon v0.11.0）產出，對應 2026-11-27 18:50 使用者在購物車頁的回饋：**共用頁頭右側補購物車 icon（含件數角標）與會員中心 icon（佔位、無功能）**。

這一輪**只交付設計稿，沒有改生產代碼**。依 AGENTS 硬規則 2，agent 沒有用無頭瀏覽器、截圖、注入腳本或 DOM 斷言驗證原型；下方所有核對都只讀檔案文本。原型待使用者手動驗收。

- 交付檔案：[`header-actions.html`](header-actions.html)（單檔、無 JS、無外部 JS/CSS/字體/圖片；653 行 / 54,827 bytes）
- HTML 指紋：`sha256:6cf3b972bbacf5cc7867c2f42be552137b417f813673ce36a6d56aecd9dd4ec7`
- Open Design 專案：`header-actions-20261127`
- 專案目錄：`~/Library/Application Support/Open Design/namespaces/release-stable/data/projects/header-actions-20261127/`
- 專案內另有 `design-notes.md`（132 行，Open Design 的決策全文，**未複製進 repo**）

## 狀態覆蓋表（需求 → 稿面位置）

| 需求 | 稿面位置 | 實際狀態 |
|---|---|---|
| default 變體（商品列表 / 商品詳情） | §03 | 字標 + 既有「搜尋」pill + 會員 icon + 購物車 icon；A1 無角標 / A2 `1` / A3 `3` / A4 `12`，四條 1280px 帶狀 |
| document 變體（購物車 / 下單 / 收據） | §04 | 字標 + 會員 icon + 購物車 icon；**刻意沒有搜尋**；B1 無角標 / B2 `1` / B3 `3` / B4 `12` |
| 移動端 390 | §05 | C1 default 390（搜尋 + 會員 + 購物車，角標 3）、C2 document 390（會員 + 購物車，角標 12）；另附 360 寬「≤379 搜尋收合」附錄 |
| 互動態 | §06 | 搜尋 pill 的 default / hover / focus-visible；會員 icon 的 default / hover / focus-visible；購物車（3 件）default / hover / focus-visible；空車 default / hover / focus-visible |
| 角標等寬數字 | §06 底部 | `1` / `3` / `12` 並排，`font-variant-numeric: tabular-nums` |
| 元件規格與量測 | §02 | 44×44、22 icon、gap 4、角標 17×17 / 4px 圓角 / top 6 / right 4、搜尋 pill 34、header 60/64 |
| 實作約束與驗收 | §07 | aria-label、Tab 順序、空車規則、document 無搜尋、不得新增 primary-nav / 死連結 / 會員功能 |

## 設計決策

### 1. 兩變體共用同一套 icon cluster

- 圖示按鈕：44×44、`border-radius: 4px`、icon 22×22、顏色 `--brown-ink`；hover 底色 `--pill`、顏色不變；focus-visible 為 2px `--brown-ink` outline、offset 2。
- cluster 間距：統一 4px（搜尋 pill 與第一顆 icon、兩顆 icon 之間同值）。原本 storefront-v3 是 `gap:2px` + pill `margin-right:2px` 疊成 4px，本稿收斂成單一 gap，視覺總距不變。
- 搜尋 pill 維持既有規格：高 34、圓角 4、字 12.5、內距 0 12；≤379 收成純 icon、padding 0 10。
- 這是把 storefront-v3（22 icon、brown-ink、hover 只換色）與 checkout-v2（18 icon、cocoa、hover 加 pill 底）**統一成一套**，沒有另創第三套視覺。

### 2. document 變體不放搜尋（本輪明確決策）

document 是「完成任務的單張單據」（購物車 → 下單 → 收據），搜尋是離開單據流程的出口；實作現況 `store-shell.tsx` 也刻意沒有搜尋。因此 document 只保留會員與購物車，稿面 §04 以 NOTE 明寫，不偷偷加回。若日後要加搜尋，屬新決策，需另案討論。

配套的 Tab 順序：default 為 搜尋 → 會員 → 購物車；document 為 會員 → 購物車。

### 3. 角標採用 storefront-v3 的 4px 方形（不是 checkout-v2 的膠囊）

- 規格：`min-width:17px`、`height:17px`、`padding:0 4px`、`border-radius:4px`、top 6 / right 4、深棕底白字、10px / 700、`font-variant-numeric: tabular-nums`、`box-shadow:0 0 0 2px var(--card)`。
- 理由：全站圓角合約是 4px；17×17 讓 10px 粗體數字不擁擠；2px 白色描邊把角標與提袋線條分開；top 6 / right 4 讓角標貼齊 44 框右上肩線。
- 兩位數：只允許 `min-width` 自動加寬 + 左右 4px padding，height 固定 17、line-height 17、`white-space:nowrap`；不改字級、不動 top/right。稿面 A4 / B4 / C2 的 `12` 用來驗證不撐破、不換行、不位移。
- 角標本身 `aria-hidden="true"`；件數放在購物車按鈕的 `aria-label`（例如「購物車，共 3 件商品」）。件數變更的 live region 屬實作範圍，稿面不模擬假動態。

### 4. 空車與會員佔位

- 空車：**不顯示角標**；購物車按鈕 `aria-disabled="true"`、`aria-label="購物車，尚無商品"`、icon 用既有 `--mut`、無 hover 底色、`cursor:default`；仍保留 44×44 可聚焦區與 focus-visible 外框（用 button 而非 `disabled` 屬性，才能保留焦點與朗讀）。這是照使用者「無車時購物車不可點」的要求設計。
- 會員：`<button type="button" aria-label="會員中心">`，佔位、不導航；視覺與購物車同尺寸、同顏色、同 hover / focus，**不做禁用灰**，也不加「即將推出」之類文案。
- 若之後產品希望空車仍可進入購物車頁（顯示空車狀態），改為可點、僅不顯示角標即可；這是產品決策，不在本稿。

### 5. 沒有動的東西

- header 高度 60px（<768）/ 64px（≥768）、左右內距 16 / 24px、內容最大寬 1200px：不變。
- 字標：13×13 橙方塊 + `SHEPHERD` 17px / 700 / 0.12em 深棕，依 `store-shell.tsx`，兩個變體一致。**不採** checkout-v2 本地的純文字字標（17/600/0.22em）；那是該檔的區域差異，落地以 store-shell 為準。
- default header 保留 `box-shadow: 0 1px 10px rgba(0,0,0,.15)`；document header 只有 `border-bottom: 1px solid var(--line)`、無陰影。
- 不新增 primary-nav（實作沒有分類路由）；不新增色值；不改 icon 語義；不使用 emoji；全稿沒有「AI」「助理」字樣。
- document 的「購物車頁當前頁」底線（§04 inline）是**可選**提案：`aria-current="page"` + 既有 `--brown-ink` 2px 底線；若產品判斷 utility icon 不適合做 current 指示，可整條不加，三頁 cluster 完全一致。
- 稿面本身（章節、表格、量測線、文件標題）是**設計文件版面**，不是產品頁；所有 header 範例都以 1:1 使用既有 header 規格，沒有把文件版面的字級 / 間距當成新產品 token。

## 與既有原型 / 實作的差異

0. **§01 的「現況」怎麼讀**：表格前兩列描述的是 `store-shell.tsx` 目前的右側內容（default 只有「搜尋」pill、document 空白），不是 checkout-v2 原型的 header；checkout-v2 的舊三 icon 見下一條。「共用元件」那一列才是兩個原型的角標 / icon 對照。
1. **checkout-v2.html 尚未同步**：該檔 document header 仍是舊三 icon（搜尋 / 會員 / 購物車）、18px icon、16px 膠囊角標（top 7 / right 7）、手機 64px header。本輪沒有改它，避免在已驗收的 57KB 原型上做非 header 的連帶改動；下一輪若要同步，需另跑 Open Design run。**在同步前，頁頭請以本狀態稿為準，不要以 checkout-v2 的 header 為準。**
2. **storefront-v3.html 的 header 不同**：該原型有 primary-nav、icon hover 只換色、gap 2 + margin 2；本稿依 `store-shell.tsx` 的實作約束不加 nav，並把 hover / 間距收斂成上方規格。落地時 default header 需按本稿調整。
3. **`store-shell.tsx` 仍未實作**：default 目前右側只有「搜尋」pill；document 右側空白。本輪只出設計稿，生產代碼留待下一輪照稿落地。
4. Open Design 專案內的 `design-notes.md` §5 對照表把 checkout-v2 寫成有「頭像」，實際 ref 檔只有搜尋 / 會員 / 購物車三顆；以本 README 與 HTML 為準。

## 手動驗收步驟

> 直接用瀏覽器開 `header-actions.html`（`file://`）即可，不需要 dev server；全檔沒有外部請求。稿面最大 1360px，1280px 帶狀在較窄視窗會在區塊內橫向滾動，這是刻意的 1:1 呈現，不是 overflow bug。

1. **§01 現況 vs 本稿**：default 由「只有搜尋」變成「搜尋 → 會員 → 購物車」；document 由空白變成「會員 → 購物車」；兩者都應該看得出沒有 primary-nav。
2. **§03 default 四態**：A1 空車沒有角標、購物車 icon 是低調的 `--mut` 且不可點；A2 `1`、A3 `3`、A4 `12`。`12` 不應撐破 17px 高、不換行、不位移；角標的白色 2px 描邊要能把它和提袋線條分開。
3. **§04 document 四態**：B1～B4 都**不應該出現搜尋 pill**；header 只有 1px 底線、沒有陰影；`12` 同樣不撐破。閱讀 NOTE 的「單據頁不打斷」理由。
4. **§05 390**：C1 default 390 應同時看到字標、有文字的「搜尋」pill、會員、購物車；C2 document 390 只有會員與購物車，角標 `12`。兩格都應是 60px 高、左右 16px；下方虛線量測條標示 44 / 4 / 44，角標不應溢出 header 或蓋到會員 icon。附錄的 360 格只是示範 ≤379 搜尋收合，不是第五個必要狀態。
5. **§06 互動**：滑過會員與購物車應出現 `--pill` 底色；用 Tab 應看到 2px 深棕焦點框；空車滑過**不應**有底色、icon 應是 `--mut`、沒有角標；會員**不應**是灰色或 disabled 外觀。三組 `1 / 3 / 12` 角標應同高、同基線，只有寬度變。
6. **全域檢查**：在檔案內搜「AI」「助理」應為 0；所有色值應只出現在 `:root` 的既有 token 表；頁面不應發出任何網路請求；header 高度應是 60 / 64。
7. 對照 `src/app/_components/store-shell.tsx`：字標 markup、header 高度 / 內距 / 最大寬不應被改動；本稿只新增右側動作區。
8. 最後確認兩個待決項：document 是否維持無搜尋（本稿建議維持）、以及「當前頁」底線是否採用（可選）。

## Open Design 執行記錄

| 項目 | 值 |
|---|---|
| daemon | `http://127.0.0.1:49546`（v0.11.0；開跑前 `GET /api/health` → `{"ok":true,"version":"0.11.0"}`） |
| 專案 id | `header-actions-20261127` |
| conversation id | `4e20db4d-7a33-4ad8-b49a-db6c1b357577` |
| run id | `9081e81f-0876-4b1a-bc98-85b9373e37fe` |
| run 狀態 | **succeeded**（`status:"succeeded"`、`childExited:true`、`exitCode:0`、`error:null`） |
| run 時間 | 2026-11-27 18:55:59 → 19:01:10（+08:00） |
| 產出目錄 | `~/Library/Application Support/Open Design/namespaces/release-stable/data/projects/header-actions-20261127/` |
| 產出檔 | `header-actions.html`（54,827 bytes / 653 行）、`design-notes.md`（10,231 bytes / 132 行） |
| 請求 | `POST /api/runs` 同時帶 `message` 與完整 `currentPrompt`（避免上一輪「run succeeded 但模型收到空指令、檔案沒變」的問題）；本輪一次成功，沒有重跑 |

## 待決事項（交產品 / 工程）

1. **會員點擊行為**：本稿只放 icon、不做功能。落地時保留 button、不掛路由、不加 disabled 樣式；未來有會員頁再補連結。
2. **購物車元素型別**：button 或既有購物車連結，取決於是否已有 `/cart` 路由；有路由用 `<a>`，沒有則用 button。
3. **空車是否真的不可點**：本稿依需求採 `aria-disabled` 視覺；若產品希望空車仍能進入購物車頁，改成可點、僅不顯示角標。
4. **件數上限**：超過 99 是否顯示「99+」？本稿未納入，避免替未來需求定規格。
5. **document 當前頁底線**：§04 的可選提案；不做則三頁 cluster 完全一致。
6. **checkout-v2 原型同步**：該檔 header 仍是舊三 icon，待下一輪另案處理；本輪不動。

## 這輪沒有做的事

- 沒有改 `src/`、`docs/specs/`、`DECISIONS.md` 或其他 docs；沒有跑 dev server；沒有開瀏覽器看原型；沒有截圖或 DOM 斷言；沒有 push。
- 沒有改 `checkout-v2.html`（原因見上）。
