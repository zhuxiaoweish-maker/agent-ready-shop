---
id: 0007
slug: catalog-search-placeholder
title: 商品列表頁第四輪回饋：搜尋框 placeholder 移除『按 Enter 送出』
status: ready
labels:
  - ready-for-agent
created: 2026-11-28
depends_on:
  - docs/specs/0001-storefront-ui.md
  - DECISIONS.md#D-27
  - AGENTS.md
---

> 本 spec 由使用者對商品列表頁的第四輪截圖＋錄音回饋驅動（2026-11-28 10:23，標記 1、00:03.6–00:04.2 的語音）。這不是新功能，也不是搜尋改造：只移除 placeholder 裡的「，按 Enter 送出」提示，搜尋表單與 Enter 提交行為完全不變。
> **設計一律由 Open Design 產出**（`AGENTS.md` 硬規則 1/9），原型由使用者手動驗收；agent 不得自行實現或自創視覺，也不得用瀏覽器／截圖／注入腳本／DOM 斷言驗證原型（硬規則 2）。

## 背景與回饋原文

- **截圖**：Google Chrome，頁面標題「商品｜SHEPHERD」，URL `localhost:3000`（商品列表頁 `/`）。搜尋框位於「商品」`h1` 與件數列之下、商品格之上，框內左側有放大鏡圖示，placeholder 全文是「搜尋商品名稱，按 Enter 送出」。
- **標記 1**：紅框只框住 placeholder 的尾段「按 Enter 送出」（不是整個搜尋框，也不含左側放大鏡圖示）。
- **轉寫**：標記 1 時段 00:03.6–00:04.2，語音「把这里的按enter送出去掉」。
- **結論**：**placeholder 只保留「搜尋商品名稱」**，去掉「，按 Enter 送出」；輸入框、放大鏡圖示、GET 表單（Enter 仍可提交）都不變，不新增「搜尋」按鈕或其他提示。

## 現狀

- **文案唯一來源**：`CATALOG_COPY.searchPlaceholder = '搜尋商品名稱，按 Enter 送出'`（`src/app/_view-models/catalog.ts:118`）；`buildCatalogView()` 的 `search.placeholder` 由此填入（同檔 `:234`）。
- **頁面**：`src/app/page.tsx` 的 `role="search"` GET 表單（`:67–89`），`<input placeholder={view.search.placeholder}>`（`:84`）；`sr-only` label 是「搜尋商品」（`view.search.label`，`:74–76`），左側為 `SearchIcon`（`:78`）。
- **表單行為**：`action="/"`、`paramName="q"`（`catalog.ts:230–231`），頁面以 `method="get"`、`name={view.search.paramName}` 渲染（`page.tsx:71–82`）；關鍵詞進 URL（`?q=`），Enter 提交、重新整理、回退、分享都保持；無結果時「清除搜尋」連回 `/`（`catalog.ts:246–249`）。
- **原型**：`docs/prototypes/storefront/storefront-v3.html:687` 同文；`docs/prototypes/storefront.html:652` 是已作廢 v2 的舊版同文（README 只留作視覺參考）；`docs/prototypes/storefront/README.md` 記載當前版本是 `storefront-v3.html`（Open Design 專案 `storefront-v3-20261127`，run `6b66f4c0`）。
- **測試**：`catalog.test.ts` 只斷言表單的 action／paramName／value／anchorId（`:229–239`），**沒有**斷言 placeholder 全文；`CATALOG_COPY` 雖由 D-12 文案守衛以 `collectStrings` 掃過，但只檢查 AI／助理字樣。
- **grep**：`按 Enter` 只出現在上述兩處原型與 `catalog.ts`，沒有其他文案、測試或文檔引用。

## 決定（D-27，先於代碼）

- **D-27**：placeholder 只保留「搜尋商品名稱」，去掉「，按 Enter 送出」；不改表單行為、不加「搜尋」按鈕或其他提示。
- 決策全文、取捨與對 PM 的說法見 `DECISIONS.md` D-27；本 spec 只記錄落地口徑與驗收。

## 設計（T0，可選／記錄性同步）

> 2026-11-28 規則更新：本輪屬「只改文案」，依 AGENTS.md 規則 1 例外可直接實作，不需要 Open Design 先產出或驗收；下述 T0 原型同步為記錄性工作，非實作 gate。

- Open Design 在 `docs/prototypes/storefront/` 既有原型上更新列表頁搜尋框：只把 `placeholder` 改成「搜尋商品名稱」，其餘視覺、狀態、面板一律不動。
  - 不改輸入框尺寸／圓角／邊框／內距、不改左側放大鏡圖示、不加「搜尋」按鈕或任何新提示、不改 header、空狀態、商品卡與詳情頁。
  - 交付更新後的 `storefront-v3.html` 與 `README.md`（本輪段落、手動驗收步驟、Open Design run 記錄）。
  - 舊檔 `storefront.html` 已作廢，不刪、不改；它是 v2 視覺參考，不作為本輪驗收對象。
- **視覺唯一來源是驗收過的原型**：T1 只照更新後的 v3 原型改字串，不自創樣式、間距、圖示或文案；原型缺的狀態先回報，不得自己補設計。
- 原型由**使用者手動驗收**；agent 只讀檔文本核對，不得用瀏覽器／截圖／注入腳本／DOM 斷言（硬規則 2）。
- T0 的 Open Design 專案與 run 編號以 `docs/prototypes/storefront/README.md` 本輪段落為準（本 spec 不編造 run id）。

## 行為與驗收條件

1. 商品列表頁搜尋框的 placeholder **恰為**「搜尋商品名稱」，不含「按 Enter」也不含「Enter」；`CATALOG_COPY.searchPlaceholder` 與 SSR HTML 的 `placeholder` 屬性都一致。
2. 可及性不退化：`<label htmlFor="catalog-search">` 仍是 `sr-only` 的「搜尋商品」；輸入框仍有 `name="q"`、`type="text"`、`autoComplete="off"`。
3. 搜尋行為不變：`role="search"` 的 GET 表單仍 `action="/"`、`method="get"`，按 Enter 仍提交；網址參數 `?q=` 回填、重新整理／回退／分享、無結果「清除搜尋」連回 `/` 全部照舊。
4. `CATALOG_COPY` 其餘文案（`title`、`announce`、`searchLabel`、`clearSearch`、`catalogEmpty`、`snapshotLabel`、`snapshotZone`、`status`）一字不動。
5. 頁面可見文案與 aria-label 不含 AI／助理；D-12 白名單（「AI 助理 95 折」）照舊，本輪不新增任何例外。
6. 原型已同步（記錄性）；未同步不阻塞，實作口徑以本 spec 與 D-27 為準。
7. `pnpm test`、`pnpm typecheck`、`pnpm build`、`bash scripts/check-pricing-guard.sh` 全綠。
8. 測試計數同步到既有記錄處（以 T2 實跑 gate 輸出為準；spec 0005／0006 記錄的 26 files / 413 tests 是上一輪基準）。

> 第 1 條只約束 placeholder 這句提示。搜尋框仍保留左側放大鏡圖示與 GET 表單；「按 Enter 仍可提交」是瀏覽器行為，不是要再寫回文案。

## Testing Decisions

- `catalog.ts` 只改 `CATALOG_COPY.searchPlaceholder` 一個字串（`'搜尋商品名稱'`）；型別、`buildCatalogView()` 的結構與其他文案不動。
- `catalog.test.ts` 目前沒有 placeholder 斷言，補一條 `expect(view.search.placeholder).toBe('搜尋商品名稱')`（或等價），並斷言不含 Enter（如 `expect(view.search.placeholder).not.toMatch(/Enter/i)`）。既有的 GET／`q`／回填／空狀態測試原樣保留，不得為了改字串放寬。
- 文案守衛：掃 `CATALOG_COPY` 的全部字串（沿用 `collectStrings`），`/按\s*Enter/i` 必須 0 筆；D-12 的 AI／助理守衛照舊。
- 頁面元件：`page.tsx` 只引用 `view.search.placeholder`，預期不動；**不要在 JSX 另寫「搜尋商品名稱」字串**——`searchPlaceholder` 是全站唯一來源。
- 原型：不做自動化驗證（硬規則 2）；實作頁面可做 SSR HTML 抽查（非原型驗證）——列表頁 HTML 的 `placeholder` 屬性是「搜尋商品名稱」，且不含「按 Enter」。placeholder 是 `placeholder` 屬性、不是可見文字，文字搜尋工具要掃屬性值。

## Out of Scope

- 搜尋排序／加權（D-06）、搜尋索引、搜尋結果頁、URL 參數語義（`q`）與 provider。
- 「搜尋」按鈕、搜尋圖示互動、搜尋建議／自動完成、header 搜尋 pill 或任何搜尋新互動（要做的話另開 Open Design＋決策）。
- 商品列表頁其他視覺（header、公告條、商品卡、空狀態、快照時間、RWD）與詳情頁。
- `storefront.html`（v2 舊檔）的清理或改寫；README 說它只作視覺參考，保留原樣。
- 原型視覺規範之外的自創樣式、間距、圖示或文案。
- README／AI_WORKFLOW／SHARE 的整份交付文檔改寫（測試計數同步除外）。

## Ticket

- **T0（可選／記錄性）原型更新（Open Design）**：更新 `docs/prototypes/storefront/storefront-v3.html` 與 `README.md`，只改列表頁搜尋框 placeholder 為「搜尋商品名稱」，其餘視覺／狀態／面板不動；使用者手動驗收（記錄性同步，未完成不阻塞 T1）。寫作用域：`docs/prototypes/storefront/**`。
- **T1（不依賴 T0）前端修正**：`src/app/_view-models/catalog.ts`（改 `searchPlaceholder`）、`src/app/_view-models/catalog.test.ts`（補 placeholder 斷言與「按 Enter」守衛，保留既有表單測試）；`src/app/page.tsx` 預期不動。自行跑 `pnpm test`／`typecheck`／`build`／pricing guard，不 push。寫作用域：上述三檔。
- **T2（依賴 T1）文檔與收尾**：`docs/architecture.md`（目前只描述列表頁的 URL 搜索與無排序控件，未寫 placeholder 文案；若 T1 後需要補一句才改）、測試計數所在的既有文檔（`docs/architecture.md` §12、`docs/api.md` 命令段、根 `README.md` 命令段）、`docs/prototypes/storefront/README.md`（由 T0 更新，T2 只核對，不重複改）。`DECISIONS.md` D-27 與本 spec 已寫。寫作用域：`docs/architecture.md`、`docs/api.md`、`README.md`、`docs/prototypes/storefront/README.md`。

每票一個 fresh implementer 子 agent、各自 worktree，寫作用域互不重疊。

## 實現後記（2026-11-28）

- **落地檔案**：`src/app/_view-models/catalog.ts`（`CATALOG_COPY.searchPlaceholder` 改為「搜尋商品名稱」，其餘文案與 `buildCatalogView()` 結構不動）、`src/app/_view-models/catalog.test.ts`（新增 placeholder 恰為「搜尋商品名稱」的斷言，以及「不含 Enter／按 Enter」守衛；既有 GET／`q`／回填／空狀態測試原樣保留）。`src/app/page.tsx` 未動。
- **Gates**：`pnpm test` **26 files / 415 tests** 全綠；`pnpm typecheck` 與 `bash scripts/check-pricing-guard.sh` 綠；`pnpm build` 由 Lead 並行執行，結果以 Lead 為準。
- **SSR 抽查**（實作頁面，非原型驗證）：`GET /` 的 `placeholder` 屬性為「搜尋商品名稱」，「按 Enter」在 HTML 中 0 筆；GET 表單、`name="q"`、`sr-only` label 與放大鏡圖示不變。
- **原型**：`docs/prototypes/storefront/` 第四輪 Open Design run `d3df1267-e0e5-4c88-9e51-982a9ed9d154`，產物 sha256 `e074ef23…`（取自 `docs/prototypes/storefront/README.md`）；依 AGENTS.md 規則 1 例外，原型同步為記錄性工作、非實作 gate。
