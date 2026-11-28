---
id: 0005
slug: header-cart-member-icons
title: 頁頭補購物車 icon（含件數角標）與會員中心 icon 佔位
status: ready
labels:
  - ready-for-agent
created: 2026-11-27
depends_on:
  - docs/specs/0001-storefront-ui.md
  - DECISIONS.md#D-19
  - DECISIONS.md#D-25
  - AGENTS.md
---

> 本 spec 由使用者 2026-11-27 18:50 截圖＋錄屏回饋驅動（標記 1，00:05–00:27）。
> **設計一律由 Open Design 產出**（`AGENTS.md` 硬規則 1/9），原型由使用者手動驗收；agent 不得自行實現或自創視覺。

## 背景與回饋原文

「這裡在原型裡面是有個購物車的 icon 的，然後會提示購物車裡面有多少商品。嗯，你把這個先補充一下，就是做一下。然後個人中心的 icon 也先放一下，先不要實現那個個人中心的功能，就先放一個 icon 在那裡。」

現狀：共用外殼 `src/app/_components/store-shell.tsx` 只有 SHEPHERD 字標；`default` 變體右側只有「搜尋」pill，`document` 變體右側全空。原型頁頭（`docs/prototypes/storefront/storefront-v3.html` 與 `docs/prototypes/checkout-v2/checkout-v2.html`）已經有會員中心與購物車 icon、`cart-badge` 樣式。

## 設計（T0，必須先做）

- Open Design 在既有原型基礎上產出「頁頭動作區」狀態稿，交付 `docs/prototypes/header-actions/`（HTML + README），覆蓋：
  - default 變體：既有搜尋 pill + 會員 center icon + 購物車 icon；
  - document 變體：會員 + 購物車（單據頁不打断；是否保留搜尋由設計判斷並在 README 說明）；
  - 角標狀態：無（0/未知）、1、3、兩位數；hover / focus-visible / 無車 aria-disabled；390px 移動端；
  - 全部沿用既有 token 與 icon SVG，不新增色值、不改 header 高度、不出現 AI 字樣。
- 實現只照驗收過的原型落地，原創狀態先回報、不得自己補設計。使用者手動驗收原型。

## 行為

1. **購物車 icon 角標**：數字 = 當前購物車件數，與頁面「共 N 件」同源（`cart.items.length`）；0 或未知時不顯示角標。
2. **document 頁**（購物車／下單／收據）：由伺服器傳入已知交接 token 與件數，icon 直接 `<a href="/c/<token>">`；收據頁用 Order 的品項數。
3. **default 頁**（列表／詳情）：客戶端島從 `sessionStorage['shepherd.handoff_token']` 解析 token、`GET /api/handoffs/<token>` 取件數，並監聽加購成功事件更新；SSR/首幀先渲染無角標佔位。
4. **無車／未 hydrate**：icon 仍渲染但不可導航（`aria-disabled`）、無角標，不造成死鏈或 404。
5. **會員中心 icon**：佔位 `<button type="button" aria-label="會員中心">`（Open Design 原型 §07 定稿：不加「即將開放」文案、不加 disabled 外觀），無點擊行為、不新增路由；已知死控件（D-25）。
6. **可及性**：兩個 icon 觸控區 ≥44px；購物車 aria-label 帶件數（如「購物車，共 3 件商品」）；會員 icon 明示尚未開放。
7. **其餘不動**：header 高度/字標/公告條、搜尋 pill、金額、明細、CTA、安全頭、MCP 全部不變；可見文案與 aria-label 不含 AI/助理字樣（D-12）。
8. 不新增 `/cart` 路由、不加分類導覽、不做會員功能。

## 驗收條件

1. 列表頁／詳情頁（default）：頁頭右側 = 搜尋 pill + 會員 icon + 購物車 icon（有車時角標 = 件數）。
2. 購物車頁／下單頁／收據頁（document）：頁頭右側 = 會員 icon + 購物車 icon；購物車角標等於該頁車／單的品項數。
3. 件數 0／解析失敗／未 hydrate：無角標、icon 不可點、不跳轉。
4. 有車時點購物車 icon 到 `/c/<token>`。
5. 會員 icon 點擊無反應，aria-label 明示「尚未開放」；不新增任何路由。
6. 原型經 Open Design 更新並由使用者手動驗收；agent 未對原型做瀏覽器驗證。
7. `pnpm test`、`pnpm typecheck`、`pnpm build`、`bash scripts/check-pricing-guard.sh` 全綠；新文案由 copy guard 覆蓋；測試計數同步。
8. 金額錨點、D-16 五行、D-13 成交路徑、MCP 工具面不變。

## Testing Decisions

- 純函數 / view model：角標顯示謂詞（`null`/0 隱藏）、`aria-label` 生成（件數）、`HeaderCartState`（href/count/disabled）型別與三態；各頁 view model 曝露 `headerCart`（document 頁帶 token+count；default 頁 null、由 client island 解析）。
- client island 純邏輯：sessionStorage token 解析、handoff preview → 件數、`shepherd:cart-changed` 事件 payload 校驗；不做 DOM 測試（倉庫是 node 環境）。
- copy-guard：新文案（aria-label 等）不含 AI/助理；D-12 守衛保留。
- 原型：不做自動化驗證（硬規則 2）。

## Out of Scope

- 個人中心功能、帳號/登入、會員資料頁（明確只放 icon）。
- 獨立 `/cart` 路由、分類導覽、搜尋改造、header 高度/公告條改版。
- 購物車頁 D-19 行為、金額/庫存/報價/成交/MCP、跨裝置購物車（既有已知邊界）。
- 原型與視覺規範的修改本身（設計問題一律 Open Design）。

## Ticket

- **T0（先做）原型**：Open Design 頁頭動作區狀態稿 + README；使用者手動驗收。寫作用域 `docs/prototypes/header-actions/**`（可選同步 `docs/prototypes/checkout-v2/**` 頁頭）。
- **T1（依賴 T0）實現**：`src/app/_components/store-shell.tsx` 增頁頭動作區 + client island；`src/app/_components/icons.tsx` 補會員/購物車 icon；各頁 view model 露出 `headerCart`；`add-to-cart.tsx` 加購後派發事件；測試。寫作用域 `src/app/_components/**`、`src/app/_view-models/**`、`src/app/page.tsx`、`src/app/p/[id]/page.tsx`、`src/app/c/[token]/page.tsx`、`src/app/c/[token]/checkout/page.tsx`、`src/app/p/[id]/add-to-cart.tsx`、相關測試。
- **T2（依賴 T1）文檔**：`DECISIONS.md` D-25（已寫）、本 spec 實現後記、README/architecture 頁頭描述、測試計數。寫作用域 `docs/specs/**`、`README.md`、`docs/architecture.md`。

---

## 實現後記（2026-11-27）

> 原型由 Open Design 產出（run `9081e81f`）並合入；依 AGENTS 硬規則 2，agent 未對原型做瀏覽器驗證，原型由使用者手動驗收。本節只記錄落地事實，不改寫上面的驗收條件（會員 aria-label 一處已按 Open Design 定稿同步）。

### 1. 落地範圍

- **原型（T0）**：`fix/header-proto` commit `18bcff5`（merge `0436b14`），交付 `docs/prototypes/header-actions/header-actions.html`（653 行，sha256 `6cf3b972…`）+ `README.md`；Open Design 專案 `header-actions-20261127`，run `9081e81f-0876-4b1a-bc98-85b9373e37fe`（`succeeded`）。
- **實現（T1）**：`fix/header-impl` 四個 commit——`8703323`（會員/購物車 icon + 文案）、`5d9df1c`（`store-shell` 頁頭動作區 + `header-cart` 客戶端島 + 純邏輯與 19 測試）、`3cacd65`（document 頁傳入 `headerCart`）、`81696de`（加購成功派發 `shepherd:cart-changed`）；merge `3eebbc8`。
- 實現檔案：`src/app/_components/{icons,copy,store-shell,header-cart,header-actions-style}.ts(x)`、`src/app/_view-models/header-cart.ts` + 測試、`src/app/c/[token]/page.tsx`、`src/app/c/[token]/checkout/page.tsx`、`src/app/p/[id]/add-to-cart.tsx`。未改 server / DB / REST / MCP，未新增路由。

### 2. 口徑落地

- 角標 = **總件數（Σ quantity）**（與頁面「共 N 件」同源；唯一實作 `_view-models/cart-count.ts`，2026-11-28 口徑修訂見 §6）；0 / 未知不顯示角標。
- document 頁（購物車／下單／收據）由伺服器傳 token + 總件數：review/receipt = 車／單商品行 `quantity` 之和，empty/void = 0；首屏即最終狀態。
- default 頁（列表／詳情）由客戶端島在掛載後讀 `sessionStorage['shepherd.handoff_token']` → `GET /api/handoffs/<token>` 取總件數，並監聽加購事件；SSR 與島首幀一致（無角標、不可點），不會 hydration mismatch。
- 無車：`<button aria-disabled="true" aria-label="購物車，尚無商品">`，無 href、無角標、`--mut`、無 hover，保留 44×44 與 focus 框。
- 會員：`<button aria-label="會員中心">` 刻意佔位，無功能、無路由、不做 disabled 外觀（Open Design §07）。
- 視覺照原型：44×44 按鈕、22 icon、gap 4、hover `--pill`、2px 深棕 focus；角標 17×17 / 4px 方形 / top 6 / right 4 / 2px 白描邊 / `tabular-nums`；document 無搜尋；header 高度/內距/字標/陰影不動。
- 事件更新時以 sr-only `role="status" aria-live="polite"` 播報同一句 aria-label，不新增視覺文案。

### 3. 測試與 gates

- `pnpm test`：**26 files / 413 tests** 全綠（本輪原 25 / 408；2026-11-28 口徑修訂新增 `cart-count` 3 個測試與 `header-cart` 1 個，見 §6）；`pnpm typecheck`、`pnpm build`、`bash scripts/check-pricing-guard.sh` 均通過（合併後 HEAD `3eebbc8` 的乾淨 worktree）。
- 未做 DOM 測試（倉庫 node 環境）；原型未做自動化驗證（硬規則 2）。

### 4. 偏差與假設

- 會員 aria-label 採原型 §07 的「會員中心」（不加「即將開放」文案、不加 disabled 外觀）；spec 舊句與 D-25 已同步。
- 原型數值（17px 角標、top 6 / right 4、160ms transition）用最小 arbitrary value 表達；無新色值 / 字體 / 圓角。
- spec 原建議由 view model 曝露 `headerCart`；實現改由各 page 直接傳 `StoreShell.headerCart`，view model 未動（避免大範圍 fixture 改動）。
- 「購物車頁當前頁」底線（`aria-current`）未採用；件數 >99 未定義，先顯示原始數字（不做 `99+`）。
- `checkout-v2` 原型的 header 仍是舊三 icon；已在該 README 標注「頁頭以 header-actions 為準」，未手改原型。

### 5. 已知限制

- default 頁為了角標會在掛載後讀一次 `GET /api/handoffs/<token>`，與打開購物車頁一樣會重新報價並落 Quote 快照（`docs/api.md` §6 #14）。
- 會員 icon 是刻意死控件；購物車無車時不可點（D-25）。角標口徑是總件數（Σ quantity），見 §6。
- `checkout-v2` 原型 header 未同步（設計稿仍是唯一來源）。

### 6. 修訂：角標改為總件數（2026-11-28）

使用者驗收線上站後提問「頭部購物車 icon 上的數字目前代表的是有多少種商品、還有多少個商品」，確認後要求「改為總件數」。原口徑 `cart.items.length`（品項行數）在全站統一改為 **Σ quantity**：

- 角標、購物車頁／下單頁「共 N 件」、加購事件 `count`、購物車 aria-label 全部改為總件數；唯一實作是 `src/app/_view-models/cart-count.ts` 的 `totalCartUnits()`，新增 `cart-count.test.ts` 鎖住「3 件 + 1 件 = 4」。
- `header-cart.ts` 的網路解析更名為 `readHandoffUnitCount()` / `readCartUnitCount()`：逐行要求 `quantity` 為正整數，任一壞資料整份回 `null`，客戶端島退回空車佔位而不是顯示錯誤數字。
- `CheckoutItemsViewModel` 新增 `unitCount`，下單頁頭直接取用；購物車頁／收據頁頭由 `totalCartUnits(view.items)` 計算。
- **視覺未變**：角標仍是純數字，尺寸／位置／字重／aria-label 句型都照原原型；這是計數業務規則變更，不是 UI 變更，因此沒有重跑 Open Design，也未改 `docs/prototypes/header-actions/**`。
- Gates：26 files / 413 tests、typecheck、build、pricing guard 全綠；Netlify 重新部署後同一口徑上線（例：1 行 × 3 件 → 角標 `3`、「共 3 件」；原口徑會顯示 `1`）。
