---
id: 0006
slug: checkout-remove-back-link
title: 結帳頁第四輪回饋：移除「← 回到購物車」
status: ready
labels:
  - ready-for-agent
created: 2026-11-28
depends_on:
  - docs/specs/0004-checkout-address-round3.md
  - DECISIONS.md#D-26
  - AGENTS.md
---

> 本 spec 由使用者對結帳頁的第四輪截圖＋錄音回饋驅動（2026-11-28 10:15，標記 1 與 00:03.2–00:04.1、00:05.6–00:06.9 的語音）。這是對 spec 0004 驗收第 6 條的推翻，不是新功能：返回連結不是上移，而是**整條移除**。
> **設計一律由 Open Design 產出**（`AGENTS.md` 硬規則 1/9），原型由使用者手動驗收；agent 不得自行實現或自創視覺，也不得用瀏覽器／截圖／注入腳本／DOM 斷言驗證原型（硬規則 2）。

## 背景與回饋原文

- **截圖**：Google Chrome，視窗標題「結帳｜SHEPHERD」，URL `localhost:3000/c/…/checkout`；右上角頁頭購物車 icon 帶件數角標（截圖時為 6）。
- **標記 1**：紅框框住公告條／站頭之下、「結帳」標題上方、靠左的「← 回到購物車」連結；框線完整包住箭頭與文字。
- **轉寫**：標記 1 時段 00:03.2–00:04.1，語音「这个东西不要。」；全文轉寫段落 00:05.6–00:06.9 也是「这个东西不要。」。
- **結論**：使用者要移除**整條**「← 回到購物車」；返回 `/c/<token>` 的入口由頁頭購物車 icon 承擔（有車時 aria-label「購物車，共 N 件商品」、href `/c/<token>`，D-25／spec 0005）。

## 現狀

- **文案**：`CHECKOUT_COPY.backToCart = '← 回到購物車'`（`src/app/_view-models/checkout.ts:202`）。
- **視圖模型**：`CheckoutFormState.back: HandoffCta`（同檔 `:107`）；`buildForm()` 以 `back: { label: CHECKOUT_COPY.backToCart, href: receiptHref }` 填入（同檔 `:461`）。`receiptHref` 同時供成交後跳轉使用（`checkout-form.tsx:101`），**不是**返回連結專用。
- **頁面**：`src/app/c/[token]/checkout/page.tsx` 在 `<h1>結帳</h1>` 之前渲染 `<a href={view.back.href}>`（`:89–99`），外層是 `mb-4.5 flex flex-col items-start gap-0.5` 的直向容器；這是第三輪「上移」的落地結果（spec 0004 驗收第 6 條）。
- **測試**：`checkout.test.ts:406` 斷言 `view.back` 等於「← 回到購物車」與 `/c/<token>`；`CHECKOUT_COPY` 全量字串另有 D-12 與 D-24 守衛。
- **原型**：`docs/prototypes/checkout-v2/checkout-v2.html` 第三輪版把 `.back-link` 放在 `.page-head` 的 `h1` 之前；`docs/prototypes/checkout-v2/README.md` 第 3／83／91／109 行仍是「上移」口徑，待第四輪更新。
- **頁頭**：`StoreShell` 的購物車 icon 已可用（D-25／spec 0005）——document 頁由伺服器傳入 token 與總件數，有車時 `<a href="/c/<token>">`、aria-label「購物車，共 N 件商品」、角標為 Σ quantity。

## 決定（先於代碼）

- **D-26**：整條移除「← 回到購物車」，不做替代入口、不改標題位置；返回入口收斂到頁頭購物車 icon。D-24 第 4 點與 spec 0004 驗收第 6 條自本輪起失效。
- 決策全文、取捨與對 PM 的說法見 `DECISIONS.md` D-26；本 spec 只記錄落地口徑與驗收。

## 設計（T0，可選／記錄性同步）

> 2026-11-28 規則更新：本輪屬「刪除既有元素」，依 AGENTS.md 規則 1 例外可直接實作，不需要 Open Design 先產出或驗收；下述 T0 原型同步為記錄性工作，非實作 gate。

- Open Design 在 `docs/prototypes/checkout-v2/` 既有原型上產出**第四輪**：移除 `.page-head` 裡的 `.back-link`（含箭頭、`h1` 前的縱向間距與不再使用的樣式），不改其他地方。
  - 不得新增替代入口、不得移動「結帳」標題、不得改 `.page-head` 以外的視覺；若移除後標題上方出現多餘空白，由設計在原型內處理，不由實作「順手」補。
  - 交付更新後的 `checkout-v2.html` 與 `README.md`（第四輪段落、手動驗收步驟去掉返回連結條目、run 記錄）。
- **視覺唯一來源是驗收過的原型**：實作只照第四輪原型落地，不自創樣式、間距、圖示或文案；原型缺的狀態先回報，不得自己補設計。
- 原型由**使用者手動驗收**；agent 只讀檔文本核對，不得用瀏覽器／截圖／注入腳本／DOM 斷言（硬規則 2）。
- T0 的 Open Design 專案與 run 編號以 `docs/prototypes/checkout-v2/README.md` 第四輪段落為準（本 spec 不編造 run id）。

## 行為與驗收條件

1. 結帳頁的返回入口**整條不存在**：DOM 裡沒有「← 回到購物車」可見文字、沒有指向 `/c/<token>` 的返回 `<a>`、也沒有帶「回到購物車」的 aria-label；`CHECKOUT_COPY.backToCart` 與 `CheckoutFormState.back` 一併刪除。
2. 「結帳」`h1` 上方不再有返回連結，也不留為連結預留的空行／死距；標題群回到只有標題的結構，間距照第四輪原型。
3. 頁頭購物車 icon 仍可回 `/c/<token>`；有車時 aria-label 仍為「購物車，共 N 件商品」，角標與頁面「共 N 件」口徑仍是 Σ quantity（D-25／spec 0005 不變）。
4. 五段金額與金額錨點（2,810 / −100 / 0 / −136 / 2,574 與 1,750 / −100 / 0 / −83 / 1,567）、地址卡與地址管理、商品明細、CTA、手機固定條、安全頭、MCP 全部不變。
5. 頁面可見文案（含 aria-label）不含 AI／助理；唯一例外是金額區的「AI 助理 95 折」列（含其說明，D-12 白名單）。
6. 原型已同步（記錄性）；未同步不阻塞，實作口徑以本 spec 與 D-26 為準。
7. `pnpm test`、`pnpm typecheck`、`pnpm build`、`bash scripts/check-pricing-guard.sh` 全綠。
8. 測試計數同步到既有記錄處（以 T2 實跑 gate 輸出為準；spec 0005 記錄的 26 files / 413 tests 是上一輪基準）。
9. 實作只照本 spec 與 D-26 落地：不新增替代入口（如「繼續購物」）、不改「結帳」標題位置、不動其他視覺；原型同步為記錄性，缺的狀態不阻塞實作。

> 第 1 條講的是**返回入口**本身。成交失敗時就地顯示的錯誤文案「可售量不足，商品剛剛被買走了。請回到購物車重新確認。」是錯誤提示，不是返回連結，保留不動（見 Testing Decisions）。

## Testing Decisions

- 視圖模型：`CHECKOUT_COPY` 刪 `backToCart`；`CheckoutFormState` 刪 `back`；`buildForm()` 不再產生 `back`。**保留 `receiptHref`**（`checkout-form.tsx` 成交後仍用它跳回收據態）與其測試斷言。只服務 `back` 的 `HandoffCta` 型別 import 一併移除（同檔無其他用途）。
- `checkout.test.ts`：刪掉 `expect(view.back)` 斷言（`:406`）；保留 token／quoteId／receiptHref 斷言；新增「模型不存在 `back`」斷言（如 `expect(view).not.toHaveProperty('back')`）與「`CHECKOUT_COPY` 已無 `backToCart` key」（用 `Object.keys` 掃描）。
- 文案守衛：掃 `CHECKOUT_COPY` 與 form 視圖的全部字串，`← 回到購物車`（含箭頭）必須 0 筆；`errors.INSUFFICIENT_STOCK` 的「請回到購物車重新確認」不含箭頭，是成交失敗提示，不算返回入口，保留。D-12 的 AI／助理白名單與 D-24 的裝置字樣守衛照舊。
- 頁面元件：`page.tsx` 不再引用 `view.back`；`checkout-form.tsx` 未引用 `back`，預期不動。倉庫是 node 環境，不做 DOM 測試。
- 原型：不做自動化驗證（硬規則 2）；實作頁面可做 SSR 文字抽查（非原型驗證）——checkout HTML 不含「← 回到購物車」。

## Out of Scope

- 頁頭購物車 icon 的視覺、aria-label、角標口徑與路由（D-25／spec 0005）；不新增 `/cart` 路由。
- 任何替代返回入口（「繼續購物」、頁尾連結、返回圖示等）與「結帳」標題位置／間距的重新設計（一律 Open Design）。
- 地址簿、商品明細、五段金額、CTA、手機固定條、安全頭、成交端點、報價、庫存、MCP 的任何改動。
- 成交失敗錯誤文案「請回到購物車重新確認」與 `checkoutErrorMessage` 的其他文案（不是返回連結）。
- spec 0001／0003 的歷史段落、storefront 原型與 handoff 示意圖的舊描述（第三輪歷史記錄保留；以 D-26／本 spec 為準，若需就地加註由後續文檔票處理）。
- README／AI_WORKFLOW／SHARE 交付文檔（仍待另開 spec）。

## Ticket

- **T0（可選／記錄性）原型更新（Open Design）**：移除 `.back-link` 與其在 `h1` 前的間距／樣式，其餘視覺不動；交付 `docs/prototypes/checkout-v2/checkout-v2.html` 與 `README.md` 第四輪段落，使用者手動驗收（記錄性同步，未完成不阻塞 T1）。寫作用域：`docs/prototypes/checkout-v2/**`。
- **T1（不依賴 T0）前端修正**：`src/app/_view-models/checkout.ts`（刪 `backToCart`／`back`）、`src/app/c/[token]/checkout/page.tsx`（刪 `<a>` 與其容器殘留）、`src/app/_view-models/checkout.test.ts`（刪 `view.back` 斷言、補守衛）；必要時 `src/app/c/[token]/checkout/checkout-form.tsx`（目前未引用 `back`，預期不動）。寫作用域：上述四檔。自行跑 `pnpm test`／`typecheck`／`build`／pricing guard，不 push。
- **T2（依賴 T1）文檔與收尾**：`DECISIONS.md`（D-26 已寫）、`docs/specs/0004-checkout-address-round3.md` 頂部加註（本輪已寫）、`docs/architecture.md` 的 `/c/[token]/checkout` 行改為「無返回連結，返回靠頁頭購物車 icon（D-26）」、測試計數同步。寫作用域：`DECISIONS.md`、`docs/specs/0004-checkout-address-round3.md`、`docs/architecture.md`、測試計數所在的既有文檔。

每票一個 fresh implementer 子 agent、各自 worktree，寫作用域互不重疊。

## 實現後記（2026-11-28）

- **落地檔案**：`src/app/_view-models/checkout.ts`（刪 `CHECKOUT_COPY.backToCart`、`CheckoutFormState.back`、`buildForm()` 的 `back`，以及只服務它的 `HandoffCta` import）、`src/app/c/[token]/checkout/page.tsx`（刪 `<a>`，容器精簡為 `<div className="mb-4.5">`）、`src/app/_view-models/checkout.test.ts`（刪 `view.back` 斷言，新增「不存在 `back`」與「`CHECKOUT_COPY` 無 `backToCart`／無 `← 回到購物車`」守衛）。`receiptHref` 保留——成交後跳回收據仍用它，不是返回連結專用。
- **Gates**：`pnpm test` **26 files / 415 tests** 全綠；`pnpm typecheck` 與 `bash scripts/check-pricing-guard.sh` 綠；`pnpm build` 由 Lead 並行執行，結果以 Lead 為準。
- **SSR 抽查**（實作頁面，非原型驗證）：結帳頁 HTML 無「回到購物車」字樣；指向 `/c/<token>` 的 href 只剩頁頭購物車 icon 1 處。
- **範圍**：checkout 範圍已無 `view.back`；全倉仍有 4 處屬其它頁面（`src/app/c/[token]/page.tsx` 購物車頁「返回商品列表」、`src/app/p/[id]/page.tsx` 詳情頁「返回列表」），不在本輪範圍、未改——不是「全倉無 `view.back`」。
- **原型**：`docs/prototypes/checkout-v2/` 第四輪 Open Design run `2bb5d223-9838-4445-b4a8-f12082c6a9ac`，產物 sha256 `c302366f…`（取自 `docs/prototypes/checkout-v2/README.md`）；依 AGENTS.md 規則 1 例外，原型同步為記錄性工作、非實作 gate。
