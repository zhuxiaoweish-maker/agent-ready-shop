---
id: 0008
slug: split-receipt-page
title: 成交後收據拆成獨立頁面 `/c/<token>/receipt`
status: ready
labels:
  - ready-for-agent
created: 2026-11-28
depends_on:
  - docs/specs/0001-storefront-ui.md
  - docs/specs/0002-write-path-guardrails.md
  - docs/specs/0003-checkout-order-items-and-addresses.md
  - docs/adr/0003-permanent-handoff-link.md
  - DECISIONS.md#D-28
  - AGENTS.md
---

> 本 spec 由使用者 2026-11-28 的回饋驅動：「购物车和订单结账之后已完成这个页面，不应该合到一起，要拆开来做。」
> 本輪**沒有任何視覺或文案變更**：收據畫面照搬現狀，只拆路由與導向，因此不觸發 Open Design（`AGENTS.md` 硬規則 1）。若實作時發現需要新的視覺狀態，先停下來回報，不得自創。
> 註（2026-11-28，D-07 v2）：本 spec 寫的「七個工具」是該輪的工具面；商品分頁 / 過濾與 `get_review_summary` 落地後為 8 個（見 spec 0009〈實現後記〉）。本 spec 的歷史驗證數（26 files / 418 tests）同為該輪實跑，不是現行總數。

## 背景與回饋原文

> 註：以下語境與「現狀」描述的是實作前的狀態；D-28 已落地，落地事實見〈實現後記〉。

使用者原話（2026-11-28）：

> 「购物车和订单结账之后已完成这个页面，不应该合到一起，要拆开来做。」

語境：`/c/<token>` 現在是一條「會變身」的 URL——成交前是購物車頁，成交後**同一條 URL** 原地渲染收據（ADR 0003 的刻意設計）。使用者要求把「購物車頁」與「成交後的收據／已完成頁」拆成兩個頁面。

這裡要拆的不是「購物車頁 vs 下單頁」：那兩頁已由 D-11 拆開。要拆的是**購物車頁 vs 收據頁**。ADR 0003 的核心承諾是「交接連結永久可達、URL 永不 404」，不是「必須在同一條 URL 上渲染」；本 spec 只改「成交後那條 URL 渲染什麼」，不動永久可達性。

## 現狀

以 2026-11-28 的 `daa4cce` 為準：

- **`src/app/c/[token]/page.tsx`**：單一路由四態渲染。`switch (view.kind)` 在 :103，`case 'receipt'` 直接回傳 `<ReceiptPage>`；`ReceiptPage` 在 :216–343（收據整段 JSX），`ReceiptSection` 在 :345–358；收據態的 `CancelOrder` 島在 :312–320 掛載。`CartEditor` 只在 review 態出現。頁面註解（:26–47）明寫「四態共用這一個 URL」「成交後同一條 URL 變成收據」。
- **`src/app/_view-models/handoff.ts`**：`buildHandoffView()`（:316）判定順序 `order !== null → receipt`；`buildReceipt()`（:248）產生 `HandoffReceiptState`；`HandoffReceiptState` 定義在 :122。這是純函數，不讀時鐘、不碰 DB。
- **`src/app/_view-models/checkout.ts`**：`receiptHref: string`（:105）文件寫「成交成功後回同一條連結（收據態）」；`buildForm()` 在 :453 把 `receiptHref` 設成 `` `/c/${token}` ``，並在 :461 **同時拿它當 `back.href`（← 回到購物車）**；`rejected()` 在 :484 的 `redirectTo` 也是 `` `/c/${token}` ``。
- **`src/app/c/[token]/checkout/checkout-form.tsx`**：成交成功後 `window.location.assign(view.receiptHref)`（:101），不回傳任何成功頁。
- **`src/app/c/[token]/cancel-order.tsx`**：收據態的取消島，端點是 `POST /api/handoffs/<token>/cancel`；成功後 `router.refresh()` 由伺服器重渲染同一頁成「已取消」收據。
- **`next.config.ts`**：`/c/:path*` 統一掛 `X-Robots-Tag: noindex, nofollow`、`Referrer-Policy: no-referrer`、`Cache-Control: no-store`，`/checkout` 子路由已被覆蓋。
- **原型**：`docs/prototypes/storefront/storefront-v3.html` 把購物車與收據標成「P3 購物車 + 收據（同一個網址）」（:809），但收據本身是獨立一屏：獨立 `.receipt` 樣式、`route: 'receipt'`、`document.title = 'SHEPHERD｜收據'`。視覺上沒有「合在一起」的版面，合在一起的只有 URL。
- **既有文檔中的同 URL 描述**（本輪不逐一改寫，T2 同步）：`docs/api.md` §1.4 明寫 `/c/<token>`「不做 302」、`docs/architecture.md` :76–77 的狀態機「同一 URL 變收據」與 :130 的「購物車頁四態」、`README.md` :119「同一條連結變成收據」、`docs/deployment.md` :357–360 的收據驗證表。這些在實作後都必須更新，否則會與程式相反。（T2 已完成同步，見〈實現後記〉。）

## 決定（D-28）

採用 D-28 的設計假設，完整理由與取捨見 `DECISIONS.md` D-28：

- 新增 `/c/<token>/receipt`，沿用 `/c/<token>/checkout` 的子路由模式；同一個 token，不引入 order token 或第二套 URL 體系。
- `/c/<token>` 成交後（`order !== null`）以 3xx 導向 `/c/<token>/receipt`，不再在購物車 URL 上渲染收據。
- `/c/<token>/receipt` 只渲染收據；沒有 order（open／空車／已作廢）→ 3xx 回 `/c/<token>`；token 不存在 → 與 `/c/<token>` 相同的 `notFound()` 404。
- 成交成功後客戶端導向改為 `/c/<token>/receipt`（`checkout.ts` 的 `receiptHref`）；「← 回到購物車」仍回 `/c/<token>`。
- 收據的視覺、金額快照、掩碼收件資訊、30 分鐘取消窗口、`CancelOrder` 島全部沿用現狀。
- REST／MCP／`handoff_url`／`GET /api/handoffs/<token>` 契約不變；安全響應頭繼續由 `/c/:path*` 覆蓋。

## 設計

### 路由與重定向語義

| URL | 條件 | 行為 |
|---|---|---|
| `/c/<token>` | token 不存在 | 404（`notFound()`，現狀不變） |
| `/c/<token>` | `preview.order !== null` | 3xx，`Location: /c/<token>/receipt`；**不渲染收據 HTML** |
| `/c/<token>` | `order === null` 且 `cart.state === 'void'` | 200 已作廢說明（現狀不變） |
| `/c/<token>` | `order === null` 且 `items.length === 0` | 200 空車說明（現狀不變） |
| `/c/<token>` | 其餘 | 200 可核對（review，可改數量；現狀不變） |
| `/c/<token>/receipt` | token 不存在 | 404（`notFound()`，與 `/c/<token>` 同一套判定） |
| `/c/<token>/receipt` | `preview.order === null` | 3xx，`Location: /c/<token>` |
| `/c/<token>/receipt` | `preview.order !== null` | 200 收據（內容見下） |
| `/c/<token>/checkout` | 不變 | 可成交 → 200 表單；不可成交 → 3xx 回 `/c/<token>`（已成交因此多一跳才到收據） |

- 導向一律用 Next 的 `redirect()`。GET 下是 **307**，語義等同 302；依 D-17，驗收**斷言 3xx + `Location`，不斷言字面 302**。
- `redirect()` 必須在 `getHandoffPreview()` 的 `try/catch` **之外**呼叫（不要把 `NEXT_REDIRECT` 當成 API 錯誤吞掉）；`notFound()` 仍只處理 `CART_NOT_FOUND`。
- 兩個頁面都保留 `export const dynamic = 'force-dynamic'` 與 `runtime = 'nodejs'`：worktree／CI 沒有 seed 資料，頁面讀庫，不能在建置階段被預渲染。
- token 不存在時的 404 與現狀完全相同：不新增「這個 token 有沒有 order」的查詢端點，也不在 404 頁輸出 token。收據頁對不存在的 token 直接 `notFound()`，不先導回購物車頁（避免多一次無意義請求，也避免把 404 變成 302）。

### 收據頁 `/c/<token>/receipt`

- 資料：`getHandoffPreview()` → 檢查 `preview.order`；有 order 才 `buildReceiptView(token, order, now)`。**不需要** `getProductsByIds()`、`getAvailability()`、`cartEditorBounds()`——收據只用成交快照，這是移除購物車頁收據分支後自然得到的簡化，不新增查詢路徑。
- 內容逐項照搬現有 `ReceiptPage`（`src/app/c/[token]/page.tsx` :216–343）：`StoreShell variant="document"` + 公告條、徽章（已完成／已取消）、訂單編號標題、成交明細（名稱／快照圖／單價／數量）、五段金額（`AmountRows`，資料取自 `order.pricing`）、掩碼收件資訊卡、模擬付款聲明、取消區塊、回到商品頁。`ReceiptSection` 一併搬過去。
- 收據頁**是唯一**掛 `CancelOrder` 的地方：窗口內有按鈕與剩餘時間；超窗只給解釋；已取消只給狀態說明。端點仍是 `/api/handoffs/<token>/cancel`，成功後 `router.refresh()` 重渲染同一條 receipt URL，金額快照不變。
- 頁頭購物車：沿用現狀 `{ href: '/c/<token>', count: totalCartUnits(view.items) }`（D-25：document 頁由 server 傳 token + 總件數；收據用訂單行數量合計）。
- metadata：沿用 `HANDOFF_COPY.metaTitle`（`購物車｜SHEPHERD`）與 `robots: { index: false, follow: false }`。**頁籤標題不改**，與現狀一致（原型收據頁的 `document.title` 是 `SHEPHERD｜收據`，但現有實作四態共用 `購物車｜SHEPHERD`；本輪不修這個既有偏差）；改成「訂單收據」是純文案變更，另案處理。
- 安全頭：不需要在頁面重設，`next.config.ts` 的 `/c/:path*` 已覆蓋 `/c/<token>/receipt`。

### 購物車頁 `/c/<token>`

- 移除收據渲染：`ReceiptPage`／`ReceiptSection` 整段搬到 receipt 頁；`case 'receipt'` 不再回傳 JSX。頁面層在 `preview.order !== null` 時 `redirect(receiptHref(token))`，位置在 `getProductsByIds()`／`getAvailability()` 之前，避免為已成交的車多做目錄查詢。
- 保留 review／empty／void 三態與 `CartEditor`；`headerCartFor()` 對這三態的輸出照舊。
- `buildHandoffView()` 仍是單一四態純函數（含 receipt 分支），不為了拆頁改狀態機；購物車頁的 `switch` 若因型別仍需處理 `receipt`，用 `redirect(receiptHref(token))` 收尾（防禦性、不可達），不要保留收據 JSX。
- 頁面註解改寫：不再寫「四態共用一個 URL」；改成「購物車三態 + 成交後 3xx 到收據頁；取消島在 receipt 頁」。

### 下單頁 `/c/<token>/checkout`

- `checkout.ts`：`receiptHref` 改為 `/c/<token>/receipt`；**`back.href` 必須另外設成 `/c/<token>`**（現在兩者共用同一個區域變數，這是最容易回歸的一處）。（已過時：第四輪 D-26 已刪除結帳頁返回連結，`CheckoutFormState` 沒有 `back` 欄位；見〈實現後記〉。）
- `checkout-form.tsx` 的 `window.location.assign(view.receiptHref)` 不變（模型改了就生效）；只更新「成交後回同一條連結」的註解。
- `CheckoutRejectedState.redirectTo` 保持 `/c/<token>`（mutation 不變）；已成交時依序 `/c/<token>` → 3xx → `/c/<token>/receipt`，多一跳接受。若實作想省這一跳，只能改 `redirectTo` 並同步測試，但**不是本 spec 的驗收要求**。
- `/c/<token>/checkout` 直接打開的行為、`QUOTE_EXPIRED` 就地刷新、地址簿與金額摘要全部不動。

### 為什麼不需要 Open Design

- 收據畫面在原型的 `P3` 裡已經是獨立一屏；本輪把同一段 JSX 從 `/c/<token>` 搬到 `/c/<token>/receipt`，**DOM、class、文案、圖標、間距、斷點、顏色全部不變**。
- 沒有新增視覺狀態：收據頁的頁頭購物車、公告條、取消島在原型與現有實作裡都已經存在。
- 沒有文案變更：`receiptSubtitle`「請保存此連結，永久有效」、公告條「此連結永久有效」在舊連結 302、新連結直開的情況下都仍然成立。
- 因此不觸發 `AGENTS.md` 硬規則 1。若實作時發現需要新的視覺狀態（例如把收據頁頁頭購物車 icon 改成不可點、加「已成交」說明頁），先停下來回報並開設計輪，不得用既有 token 順手猜。

### 已知代價（本輪接受）

- 成交後打開舊連結多一跳：`/c/<token>` → 3xx → `/c/<token>/receipt`。
- 收據頁頁頭購物車仍指向 `/c/<token>`；成交後點它會再被 3xx 回同一張收據（多一次 round trip）。不改 icon 可點性——那是可見行為變更，需要設計判斷。
- 對沒有 order 的車直接打開 receipt，會先經 `getHandoffPreview()` 重新報價一次再導回購物車頁（與直接打開購物車頁同一條讀取路徑，會多一筆 Quote 快照）。不為此新增第二條查詢路徑。
- `/c/<token>/checkout` 已成交時多一跳才到收據。
- 舊的 `/c/<token>` 不再「永遠是同一種畫面」；「永久可達」的承諾保留，「同 URL 同畫面」的附加語義放棄。

### 不變的部分

- REST／MCP：`handoff_url` 仍是 `${baseUrl}/c/<token>`；`GET /api/handoffs/<token>`、`POST /api/handoffs/<token>/confirm`、`POST /api/handoffs/<token>/cancel` 的請求、回應、錯誤碼不變；MCP 七個工具不變、仍然沒有成交工具（D-09）。
- 金額與快照：五段金額仍只從 `quote`／`order.pricing` 取；收據仍用成交快照；D-16（不顯示行小計）、D-21（圖片快照）不變。
- 安全：`noindex`、`no-referrer`、`no-store` 覆蓋新子路由；token 不作為可見文本輸出（只出現在連結屬性裡，與現狀一致）。
- 取消：窗口判定仍走 `domain/cancellation.ts` 與 `buildCancel()`，`cancel_deadline` 仍是唯一依據；取消後仍是同一張「已取消」收據。
- D-11 的購物車頁／下單頁拆分不變；D-12 的頁面零 AI 痕跡不變。

## 行為與驗收條件

1. **成交後舊連結導向收據**：已成交的車打開 `/c/<token>`，伺服器回 3xx 且 `Location` 是 `/c/<token>/receipt`；回應不是收據 HTML，購物車 URL 不再渲染收據。驗收斷言「3xx + Location」，不斷言字面 302（D-17；`redirect()` 在 GET 下是 307）。
2. **收據頁內容與現狀一致**：`/c/<token>/receipt` 對已成交的車回 200，渲染與改版前 `/c/<token>` 收據態相同的內容：公告條、已完成／已取消徽章、訂單編號標題、成交明細（快照名稱／圖／單價／數量）、五段金額、掩碼收件資訊卡、模擬付款聲明、回到商品頁；token 不作為可見文本輸出（只出現在連結屬性裡）。
3. **取消窗口與取消島**：窗口內顯示「取消訂單」按鈕與截止／剩餘時間；按下後打 `POST /api/handoffs/<token>/cancel`，成功後同一條 `/c/<token>/receipt` 由伺服器重渲染成「已取消」收據（金額快照不變、按鈕消失）；超窗只給解釋、已取消只給狀態說明；端點、文案、冪等規則不變。
4. **舊連結／書籤兼容**：成交後用舊 `/c/<token>`（書籤、分享、agent 的 `handoff_url`）打開 → 3xx → 收據，不出現 404，也不出現購物車／空車畫面；直接收藏 `/c/<token>/receipt` 也可用；成交前打開 receipt URL 會 3xx 回購物車頁。
5. **沒有 order 的車導回購物車**：open 且有商品／空車／已作廢的車打開 `/c/<token>/receipt` → 3xx 回 `/c/<token>`；購物車頁照常渲染 review／空車／作廢；receipt URL 不渲染任何收據內容。
6. **token 不存在**：`/c/<token>` 與 `/c/<token>/receipt` 都 404（同一套 `notFound()` 行為），404 頁不輸出 token；除「token 存在／不存在」與「有 order／沒有 order」外，不新增可觀察的資訊洩漏。
7. **成交成功導向**：下單頁確認付款成功後 `window.location.assign('/c/<token>/receipt')`；`view.receiptHref` 是收據 URL；「← 回到購物車」仍是 `/c/<token>`；`/c/<token>/checkout` 其餘行為不變（不可成交仍導回 `/c/<token>`；已成交多一跳，接受）。
8. **安全頭與 noindex**：`/c/<token>/receipt` 的回應帶 `X-Robots-Tag: noindex, nofollow`、`Referrer-Policy: no-referrer`、`Cache-Control: no-store`；頁面 metadata 仍是 `robots: { index: false, follow: false }`；`next.config.ts` 不需要新增規則。
9. **金額錨點與視覺不變**：收據五段金額與現狀相同（fixture 錨點 2,810 / −100 / 0 / −136 / 2,574）；DOM 結構、class、文案、圖標、間距、響應式斷點全部照搬現有 `ReceiptPage`，沒有新增或修改視覺；若實作發現需要新的視覺狀態，停下來開 Open Design，不得自創。
10. **契約不變**：`handoff_url` 仍是 `${baseUrl}/c/<token>`；`GET /api/handoffs/<token>`、confirm、cancel 的請求／回應／錯誤碼不變；MCP 七個工具不變、仍無成交工具；不新增 order token、`/orders/<no>`、訂單查詢頁或「我的訂單」入口。

## Testing Decisions

**純函數 / view model（Vitest，node 環境）**

- 新增 `receiptHref(token)` 純函數（建議放在 `_view-models/handoff.ts`，與 `/c/<token>/checkout` 的 URL 拼接同一處），單測：一般 token → `/c/<token>/receipt`。若同時抽 `cartHref(token)`，一併鎖住。
- `checkout.test.ts`：`view.receiptHref` 由 `/c/${TOKEN}` 改為 `/c/${TOKEN}/receipt`；**新增／保留** `view.back` 斷言為 `{ label: '← 回到購物車', href: `/c/${TOKEN}` }`。這條測試是用來防止「receiptHref 與 back.href 共用變數」回歸的，不能只改期望值而不補 back。（已過時：`back` 已由 D-26 刪除，本輪只鎖 `receiptHref`；見〈實現後記〉。）
- `handoff.test.ts`：四態狀態機不變，既有 receipt 測試（`order !== null` → receipt、取消窗、金額）照舊；若把 `buildReceipt` 公開為 `buildReceiptView(token, order, now)`，補一個直接呼叫的測試，斷言 `kind === 'receipt'`、`cancel.endpoint` 與訂單快照。
- 不為拆頁重寫金額／文案測試：收據視圖模型沒有改，只有入口 URL 改了。

**路由層（不進 node 單測）**

- `redirect()`／`notFound()` 依賴 Next 的請求上下文（丟 `NEXT_REDIRECT`／`NEXT_NOT_FOUND`），**不要在 Vitest 裡 mock 或斷言**；由實作後的 SSR／curl 驗證。
- 實作完成後用 `pnpm dev` + `curl -sI` 走一輪（不啟無頭瀏覽器、不做 DOM 斷言）：
  - 成交前：`/c/<token>` → 200；`/c/<token>/receipt` → 3xx 回 `/c/<token>`。
  - 成交後：`/c/<token>` → 3xx + `Location: /c/<token>/receipt`；`/c/<token>/receipt` → 200 且帶三個安全頭。
  - 空車／作廢：`/c/<token>/receipt` → 3xx 回 `/c/<token>`；購物車頁 200。
  - 不存在 token：兩條 URL 都 404。
  - 取消後：`/c/<token>/receipt` 仍 200，顯示已取消收據。
- 需要的話把這幾條 curl 寫進 PR 描述或實作後記，但**不要**把它們做成需要常駐伺服器的自動測試。

**Gates**

- `pnpm test`、`pnpm typecheck`、`pnpm build`、`bash scripts/check-pricing-guard.sh` 全綠；測試檔數／測試數在實作後同步到 `docs/architecture.md` 與本 spec 的實現後記（不要先猜數字）。
- 沒有新增文案，D-12 copy guard 不受影響；沒有新增金額運算，pricing guard 不受影響。

## Out of Scope

- **收據／購物車的任何視覺或文案變更**（版面、字體、間距、圖標、badge、頁籤標題、公告條文案）：屬 Open Design；本輪只搬路由。
- 新的 order token／`/orders/<order_no>`／訂單查詢頁／「我的訂單」入口；收據仍只靠 Handoff Link token 開啟。
- REST／MCP 契約變更、`handoff_url` 格式變更、`GET /api/handoffs/<token>` 回應變更。
- 把 `/c/<token>/checkout` 的 `redirectTo` 改成直接去收據（double hop 優化）；本輪接受多一跳。
- 「成交後購物車頁顯示已完成說明＋連到收據」的中間態；本輪是直接 3xx。若要做，可在一輪內把購物車頁的 receipt 分支改成說明頁。
- 收據頁頁頭購物車 icon 改成不可點／改指向 receipt 自身；這是可見行為變更，需設計判斷。
- `docs/prototypes/**` 的修改（`storefront-v3.html` 的「同一個網址」標注仍待同步；屬原型／設計文檔更新，不是視覺改版，另案處理）。
- 301 永久重定向、SEO／canonical、CDN 快取策略；本輪用 `redirect()` 的 307，語義足夠。
- 登入、跨裝置、訂單列表等既有 Out of Scope 維持不變。

## Ticket

- **T1（實作）**：拆路由與導向。
  - `src/app/c/[token]/page.tsx`：移除收據 JSX／`CancelOrder`／`ProductThumb`；`order !== null` → `redirect(receiptHref(token))`；保留 review／empty／void 與 `CartEditor`；改寫頁面註解。
  - `src/app/c/[token]/receipt/page.tsx`（新檔）：`getHandoffPreview()` → `notFound()`（`CART_NOT_FOUND`）→ `order === null` 時 `redirect(cartHref)` → `buildReceiptView()` → 渲染搬過來的 `ReceiptPage`／`ReceiptSection`／`CancelOrder`；`force-dynamic`、`runtime = 'nodejs'`、metadata 照舊。若檔案過長，可把純呈現區塊抽成 `receipt/receipt-view.tsx`，但不要為了「共用」把收據留在購物車頁。
  - `src/app/_view-models/handoff.ts`：公開 `receiptHref(token)`（可選 `cartHref`）與 `buildReceiptView()`；更新頂部「四態共用一條 URL」的註解；狀態機判定順序不動。
  - `src/app/_view-models/checkout.ts`：`receiptHref` 改 `/c/<token>/receipt`；`back.href` 分離成 `/c/<token>`；更新 `CheckoutFormState.receiptHref`、`buildCheckoutView`、`CheckoutRejectedState` 的註解。（`back` 一項已過時：D-26 已刪除，見〈實現後記〉。）
  - `src/app/c/[token]/checkout/checkout-form.tsx`：只改註解（邏輯已用 `view.receiptHref`）。
  - `src/app/c/[token]/checkout/page.tsx`、`src/app/c/[token]/cancel-order.tsx`、`next.config.ts`：註解同步（「已成交落地即收據」「收據頁 `/c/<token>`」等），無行為變更。
  - 測試：`src/app/_view-models/checkout.test.ts`（`receiptHref` + `back`）、`src/app/_view-models/handoff.test.ts`（`receiptHref`／`buildReceiptView`）；需要時新增 `receipt-href` 小測試。
  - 驗收：`pnpm test`、`pnpm typecheck`、`pnpm build`、pricing guard 全綠；`pnpm dev` + `curl -sI` 走完本 spec「Testing Decisions」列出的路徑；不改 `src/server/**`、`src/domain/**`、`src/contracts/**`。
  - 寫作用域：`src/app/c/[token]/**`、`src/app/_view-models/{handoff,checkout}*.ts`、相關測試、`next.config.ts`（僅註解）。

- **T2（依賴 T1）文檔與計數**：本輪已先寫完 D-28、ADR 0003 修訂、spec 0008、spec 0001–0003 的交叉註記；T2 只做剩餘同步：
  - `docs/architecture.md`：:3 測試計數、§4 狀態機（:76–77「同一 URL 變收據」）、§7 路由表（:130 四態、新增 `/c/[token]/receipt`）、§13 D-02 映射（「四態同一路由」）、§14 頁面數。
  - `docs/api.md`：§1.1 路由表（:30）、§1.4 整節（:63–86，尤其「不做 302」那句話）、§1.10 片段（:210–211）；新增 `/c/[token]/receipt` 與「成交後 3xx」的描述。
  - `docs/deployment.md`：:357–360 的驗證表（收據改在 `/c/<token>/receipt`；舊 `/c/<token>` 成交後回 3xx）與 §7.3 的 curl。
  - `README.md`：:119「同一條連結變成收據」的流程描述。
  - `docs/specs/0001-storefront-ui.md`：在「實現後記」補一條 2026-11-28 D-28（收據移出 `/c/<token>`）；正文歷史 story 不改寫。
  - `docs/specs/0008-split-receipt-page.md`：實作後記（實際測試檔數／測試數、curl 結果、與本 spec 的偏差）。
  - `docs/design-brief.md` :34「三態共用同一 URL」與 `docs/prototypes/storefront/storefront-v3.html` :809 的「同一個網址」標注：屬設計文檔／原型同步，非視覺改版；與 Open Design／使用者確認後另案更新，不在 T1 的寫作用域內。
  - 寫作用域：`docs/**`、`README.md`、`DECISIONS.md`（如需再補 D-28 落地狀態）。

---

## 實現後記（2026-11-28）

> 本節只記錄落地事實，不改寫上面的驗收條件；D-28 的完整理由見 `DECISIONS.md` 與 `docs/adr/0003-permanent-handoff-link.md`。

### 落地檔案

- **新增 `src/app/c/[token]/receipt/page.tsx`**：`getHandoffPreview()` → token 不存在 `notFound()`（404）→ 沒有 order `redirect(cartHref(token))` → 有 order 用 `buildReceiptView(token, order, now)` 渲染收據；`export const dynamic = 'force-dynamic'`、`runtime = 'nodejs'`、`HANDOFF_COPY.metaTitle`、`robots: { index: false, follow: false }` 照舊。
- **`src/app/c/[token]/page.tsx`**：`order !== null` 在 `getProductsByIds()`／`getAvailability()` **之前** `redirect(receiptHref(token))`；收據 JSX 整段移除；review／empty／void 三態與 `CartEditor` 不變；`switch` 的 `receipt` 分支（防禦性、不可達）同樣以 `redirect(receiptHref(token))` 收尾；頁面註解改寫成「購物車三態 + 成交後 3xx 到收據頁」。
- **`src/app/_view-models/handoff.ts`**：新增 `cartHref()`／`receiptHref()` 兩個 URL 拼接唯一處；`buildReceipt()` 改為導出 `buildReceiptView()`，不再依賴商品目錄／庫存（收據只用成交快照）。
- **`src/app/_view-models/checkout.ts`**：`receiptHref` → `/c/<token>/receipt`；`CheckoutFormState` 沒有 `back`（D-26 已刪），本輪未做 back 拆分。
- **`src/app/c/[token]/checkout/checkout-form.tsx`**：只改註解，仍是 `window.location.assign(view.receiptHref)`。
- **註解同步**：`src/app/c/[token]/checkout/page.tsx`、`src/app/c/[token]/cancel-order.tsx`（原本寫「收據頁 `/c/<token>`」的句子改指 `/c/<token>/receipt`）；`next.config.ts` 的註解未動——`/c/:path*` 已覆蓋新子路由，冒煙也確認三個安全頭都在。
- **測試**：`src/app/_view-models/checkout.test.ts` 的 `receiptHref` 斷言改為 `/c/${TOKEN}/receipt`；`src/app/_view-models/handoff.test.ts` +3（`receiptHref`、`cartHref`、`buildReceiptView`）。路由層的 `redirect()`／`notFound()` 仍不進 node 單測（依本 spec 的 Testing Decisions）。

### 收據 JSX 遷移

收據整段 JSX 共 **143 行**原樣搬到 `receipt/page.tsx`，只把組件名 `ReceiptPage` → `ReceiptView`；DOM 結構、class、文案、圖標、間距、響應式斷點與搬遷前逐字一致（文本 diff 比對確認），所以沒有觸發 Open Design。

### Gates（T1 實測）

- `pnpm test`：**26 files / 418 tests** 全綠。
- `pnpm typecheck`：綠。
- `bash scripts/check-pricing-guard.sh`：綠。
- `pnpm build`：綠；路由表含 `ƒ /c/[token]/receipt`。
- 沒有新增文案與金額運算，D-12 copy guard 與 pricing guard 都不受影響。

### SSR 冒煙（`next start`，3011 端口、本 worktree 本地庫）

| 情境 | 請求 | 結果 |
|---|---|---|
| 成交前 | `GET /c/<token>` | `200` |
| 成交前 | `GET /c/<token>/receipt` | `307` → `/c/<token>` |
| 成交後 | `GET /c/<token>` | `307` → `/c/<token>/receipt`（不渲染收據 HTML） |
| 成交後 | `GET /c/<token>/receipt` | `200`，帶 `X-Robots-Tag: noindex, nofollow`、`Referrer-Policy: no-referrer`、`Cache-Control: no-store` |
| 取消後 | `GET /c/<token>/receipt` | `200`，已取消 badge、沒有「取消訂單」按鈕 |
| token 不存在 | `/c/<token>`、`/c/<token>/receipt` | 兩條都 `404`，404 頁不輸出 token |
| 已成交 | `GET /c/<token>/checkout` | `307` → `/c/<token>`（再多一跳才到收據，符合本 spec「接受多一跳」） |

### 與本 spec 的偏差

1. **`back` 拆分已過時**：spec 寫「`receiptHref` 與 `back.href` 共用變數、必須拆開」，但第四輪 D-26 / spec 0006 已把結帳頁的返回連結整條刪掉，`CheckoutFormState` 沒有 `back` 欄位。實作只改 `receiptHref`，沒有也不需要做 back 拆分；正文相關句子已就地加註「已過時，見實現後記」。
2. **`next.config.ts` 註釋未改**：`/c/:path*` 已覆蓋 `/c/<token>/receipt`，SSR 冒煙確認三個安全頭都生效，不需要新規則，也沒有改註釋。
3. **`/c/<token>/checkout` 已成交時多一跳**：`checkout → /c/<token> → /c/<token>/receipt`。照 spec 接受，沒有改 `CheckoutRejectedState.redirectTo`。
4. **頁籤標題仍是 `購物車｜SHEPHERD`**：與現狀一致；spec 已把「改成訂單收據」列為另案文案變更。
5. **文檔同步（T2）**：`docs/api.md`、`docs/architecture.md`、`README.md`、`docs/deployment.md`、`docs/design-brief.md`、`DECISIONS.md`（D-02／D-11 修訂註記）、`docs/prototypes/storefront/README.md` 已同步「兩條 URL」口徑。**仍有殘留**：`GLOSSARY.md`（`Handoff Link`／`Receipt` 條目仍寫「成交後同一條 URL 呈現收據」）不在本輪授權的寫作用域；`docs/diagrams/sequence.html`（兩處「同一條 URL 變收據」）需連同 `.png` 重繪，本輪未動。兩者待另案處理。
