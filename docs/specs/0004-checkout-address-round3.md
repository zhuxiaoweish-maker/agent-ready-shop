---
id: 0004
slug: checkout-address-round3
title: 結帳頁第三輪回饋：移除手動填寫、不再提示本機儲存、返回連結上移
status: ready
labels:
  - ready-for-agent
created: 2026-11-27
depends_on:
  - docs/specs/0003-checkout-order-items-and-addresses.md
  - DECISIONS.md#D-23
  - DECISIONS.md#D-24
---

> 本 spec 由使用者對結帳頁的第三輪截圖＋錄屏回饋驅動（2026-11-27 18:25，標記 1/2 與 01:19–01:27 的語音）。這是對 spec 0003 的修正，不是新功能。
> 原型見 `docs/prototypes/checkout-v2/checkout-v2.html`（Open Design 產出，使用者手動驗收；agent 不得自行瀏覽器驗證原型）。
> **第四輪（spec 0006 / D-26）推翻第 6 條**：返回連結不是上移，而是整條移除；以 spec 0006 為準。

## 背景與回饋原文

1. **手動填寫不要了**（標記 1，00:07–00:23）：「這裡不要有這個改為手動填寫的這個邏輯，就點進去之後，再那個用戶再去那個地址管理去處理地址相關邏輯就可以了。」
   - 現狀：地址卡下方有一條「改為手動填寫」連結，切換後頁面內嵌一組收件人輸入框（`ManualRecipientSection`）。使用者要的是「地址相關邏輯全部收斂到地址管理」。
2. **不要提示本機儲存**（標記 2，00:34–01:00）：「這個僅存儲在此裝置，這個東西不需要。就地址要存在遠端……所以地址要存在遠端。」使用者追加指示：「先讓地址存在本端本地，但是不要提醒用戶先。」
   - 現狀：地址卡 footer 顯示「僅儲存在此裝置」、清除確認框有「這些地址僅儲存在此裝置，清除後不影響其他裝置。」、清除按鈕與 toast 也有「這台裝置」字樣。
   - 決定：**本輪不把地址搬到服務端**（沒有帳號體系，遠端化是半成品；見 D-24），只移除所有 UI 揭露。
3. **返回連結上移**（01:19–01:27）：「這個回到購物車。」「放到上面這個。」
   - 現狀：`← 回到購物車` 與「結帳」標題同一行、靠右。
   - 決定（assumption）：移到「結帳」標題**上方、靠左**；若使用者指的不是頁面最上方，一輪內可再移。

## 決定（先於代碼）

- **D-24**：地址簿維持 `localStorage`（key `shepherd.address-book.v1`，上限 10 條，服務端不新增地址接口、不感知地址簿）；移除 UI 揭露；刪掉手動填寫整條路徑；返回連結上移。遠端化/跨裝置/帳號登入暫緩，另開 spec。
- D-23 的「頁面明示『地址僅儲存在此裝置』」一句自 D-24 起失效；其餘結論（本機儲存、上限、不引入帳號）不變。

## 驗收條件

1. 結帳頁**不存在**「改為手動填寫」入口；也不存在內嵌的手動收件人表單區塊。收件人四欄位的輸入只出現在地址管理 sheet 的「新增收貨地址／編輯收貨地址」表單裡。
2. 地址卡 footer「僅儲存在此裝置」消失；地址卡空態與選中態都不再顯示任何儲存位置說明。
3. 頁面**任何可見文案**不含「此裝置／這台裝置／僅儲存」字樣；清除按鈕與清除確認按鈕文案為「清除所有收貨地址」，清除確認標題「清除所有收貨地址？」、正文「N 筆地址會全部刪除，無法復原。」（以 Open Design 原型定稿為準）、`clearNote` 移除，清除成功 toast 為「已清除所有收貨地址」，單條刪除確認「刪除後無法復原，且只會影響這台裝置」改成「刪除後無法復原」。
4. 空地址簿時點地址卡直接開「新增收貨地址」表單（既有行為），CTA 仍禁用並提示「請先新增收貨地址」。
5. `localStorage` 不可用時：頁面不出現手動填寫；地址簿可在記憶體中新增／編輯／選取，確認付款仍可完成（寫入失敗被吞掉，不改成交路徑）。
6. 「← 回到購物車」位於「結帳」標題上方、靠左；href 仍是 `/c/<token>`。
7. 地址簿不變量不變：上限 10 條、非空簿恰一條預設且排第一、新增即選中、刪除預設自動提升下一條（確認框點名）、刪光回空簿、損壞資料視作空簿。
8. 金額、庫存、報價、確認端點、收據、MCP 全部不動；金額錨點（2,810 / −100 / 0 / −136 / 2,574 與 1,750 / −100 / 0 / −83 / 1,567）不變。
9. 可見文案不可出現 AI／助理字樣（D-12 守衛；唯一例外是結帳金額的「AI 助理 95 折」列）。
10. `pnpm test`、`pnpm typecheck`、`pnpm build`、`bash scripts/check-pricing-guard.sh` 全綠；新／改文案由 copy guard 測試掃到。

## Testing Decisions

- 視圖模型：`buildAddressCardView` 不再有 `foot`；`initialCheckoutAddressMode`／`CheckoutAddressMode`／`address.manual` 文案刪除；`buildCheckoutSubmission` 的輸入不再有 `mode`／`storageAvailable`／`manualValues`，`recipient` 只來自選中地址。
- `checkout.test.ts`：刪掉 manual / storageUnavailable / foot / clearNote 的斷言；補「無地址 → cannot submit」「選中 → recipient 等於該條」「清除文案不含裝置字樣」。
- 元件：`checkout-form.tsx` 不再有 `values`／`manualErrors`／`updateField`／`handleFormSubmit`；地址簿 hook 不再有 `mode`／`storageAvailable`／`setMode`。
- 文案守衛：`copy-guard` 掃到的所有文案不含「此裝置／這台裝置」。
- 原型：不做自動化驗證（硬規則 2）。

## Out of Scope

- 地址遠端化、跨裝置同步、帳號/登入（D-24：暫緩，另開 spec）。
- 地址簿上限／默認轉移／去重規則的調整。
- 金額、庫存、報價、確認端點、收據、MCP 的任何改動。
- 原型與視覺規範本身之外的設計探索（視覺問題一律 Open Design）。
- README／AI_WORKFLOW／SHARE 交付文檔（仍待另開 spec）。

## Ticket

- **T0（可並行）原型更新（Open Design）**：移除手動填寫區塊與裝置字樣、返回連結上移；輸出更新後的 `docs/prototypes/checkout-v2/checkout-v2.html`，使用者手動驗收。寫作用域：`docs/prototypes/checkout-v2/**`。
- **T1（依賴 D-24，可與 T0 並行）前端修正**：`checkout-form.tsx`、`address-book-state.ts`、`address-book-section.tsx`、`checkout.ts`、`page.tsx`、相關測試。寫作用域：`src/app/c/[token]/checkout/**`、`src/app/_view-models/checkout.ts`、`src/app/c/[token]/page.tsx`、相關測試。
- **T2（依賴 T0/T1）文檔與收尾**：本 spec、`DECISIONS.md`（D-24／D-23 註記）、`docs/specs/0003-*.md` 追加第三輪後記、`docs/prototypes/checkout-v2/README.md` 更新、測試計數同步。寫作用域：`docs/specs/**`、`DECISIONS.md`、`docs/prototypes/**`、`GLOSSARY.md`。

每票一個 fresh implementer 子 agent、各自 worktree，寫作用域互不重疊。

---

## 實現後記（2026-11-27）

> 本節記錄落地事實與口徑，不改寫上面的驗收條件；截圖／錄屏回饋的視覺驗收由使用者手動完成（AGENTS 硬規則 2）。

### 1. 落地範圍

- **前端（T1）**：`fix/checkout-round3` 三個 commit（`ca40485` 移除手動填寫旁路、`1c496f3` 移除本機儲存揭露與裝置措辭、`31e4ddc` 返回連結上移），merge `8cb2c95` 進 `feat/storefront-ui`。
- **收尾**：`c8f0f97` 清掉手動表單删除後的死代碼（`canSubmitCheckout` / `checkoutFieldLengthError` 與 5 條斷言，測試 393 → 388）；`6af089b` 返回連結與標題間距對齊原型（`flex-col gap-0.5` / 2px）；`025f77e` 清除確認正文與確認按鈕文案對齊原型。
- **原型（T0）**：`fix/checkout-round3-proto` commit `a2d2b44`（merge `c33aae5`），Open Design run `2e79b5c1-f4cf-4a2c-8417-575e50113319`（`succeeded`），產物 `docs/prototypes/checkout-v2/checkout-v2.html`（57,567 bytes / 1,413 行，sha256 `c483f158…`）；`README.md` 追加「第三輪修正」與更新驗收步驟。**原型待使用者手動驗收**。
- **文檔（T2）**：`docs/checkout-round3` commit `5b11b9b`（merge `dc20c1c`）：spec 0003 §7、D-23 註記、GLOSSARY、architecture、api 同步；另有 README `a03d551`、計數同步 `16b460b`、DECISIONS D-24 `5408302`、本 spec `ae2fa3f`、issue #13。

### 2. 口徑落地

- 「改為手動填寫」入口與內嵌表單整條刪除（`ManualRecipientSection`、`values`/`manualErrors`/`updateField`/`handleFormSubmit`、`CheckoutAddressMode`/`initialCheckoutAddressMode`、hook 的 `mode`/`storageAvailable`/`setMode`）；收件人輸入只剩地址管理 sheet 的新增／編輯表單。空地址卡點擊直接開「新增收貨地址」。
- 地址卡 footer、`clearNote`、以及刪除／清除／toast 中的裝置措辭全部移除；現行文案：清除列表按鈕與確認按鈕「清除所有收貨地址」、確認標題「清除所有收貨地址？」、正文「N 筆地址會全部刪除，無法復原。」、單條刪除「刪除後無法復原。」、toast「已清除所有收貨地址」。
- 地址簿存儲位置不變：仍只寫 `localStorage`（key `shepherd.address-book.v1`，上限 10 條）；服務端無地址接口；`localStorage` 不可用時留在記憶體、寫入失敗被吞掉，成交路徑不受影響。
- 「← 回到購物車」移到「結帳」`h1` 之前、同一左對齊容器（原型 `.page-head` 的縱向結構），href 仍為 `/c/<token>`。
- 頁面可見文案不含「此裝置／這台裝置／僅儲存」；D-12 的 AI 痕跡守衛不受影響。

### 3. 測試與 gates

- `pnpm test`：**24 files / 388 tests** 全綠（impl 分支 393，收尾清死代碼後 388）；`pnpm typecheck`、`pnpm build`、`bash scripts/check-pricing-guard.sh` 均通過（在乾淨 worktree 對合併後 HEAD 跑）。
- 文案守衛測試：D-24 全量字串掃描（不含裝置字樣）、D-12 AI 字樣掃描、清除／刪除文案逐字斷言、無地址 → 不可提交、選中地址 → recipient 只含該條。
- 實現頁面 SSR 抽查（非原型自動化驗證）：「僅儲存在此裝置」「這台裝置」「改為手動填寫」在 checkout HTML 中 0 次；返回連結在 `h1` 之前。UI 視覺仍由使用者手動驗收。

### 4. 偏差與取捨

- **死代碼清理**：手動表單刪除後 `canSubmitCheckout` / `checkoutFieldLengthError` 只剩測試在用，一併刪除（測試 393 → 388），不留「有測試的孤兒 API」。
- **`isStorageAvailable` 保留**：`address-book-storage` 的存儲探測函數仍有自身測試，但結帳 hook 已不再調用；保留為存儲模組的邊界 API，未從 storage 模組刪除。
- **`recipient-fields.tsx`**：只更新兩處過時註解，組件仍供地址 sheet 表單使用。
- **清除確認按鈕**：原型把確認按鈕也改成「清除所有收貨地址」，實現跟隨原型（原計劃只改列表按鈕）；正文與按鈕均以原型為準。
- **遠端地址簿**：本輪不做（D-24：無帳號體系，遠端化是半成品；遠端／跨裝置／登入另開 spec）。

### 5. 已知限制

- 地址仍以明文存在 `localStorage`，且頁面不再揭露；共用電腦／裝置丟失的風險由使用者明確接受（D-24）。
- 換裝置／換瀏覽器／清快取拿不到地址；地址簿上限 10 條不變。
- `localStorage` 不可用時地址只活到本次頁面卸載；重新載入後消失。
- 無 JS 仍無法成交（D-13 既有設計，非本輪引入）。
- 原型与實現的視覺驗收由使用者手動完成；agent 未開瀏覽器驗證原型。
