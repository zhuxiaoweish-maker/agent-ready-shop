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
5. **會員中心 icon**：佔位 `<button type="button" aria-label="會員中心（尚未開放）" aria-disabled="true">`，無點擊行為、不新增路由；已知死控件（D-25）。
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
