---
id: 0003
slug: checkout-order-items-and-addresses
title: 结账页的「看得见」与「存得住」：订单商品常显带图、收获地址卡与本地地址簿
status: ready
labels:
  - ready-for-agent
created: 2026-11-27
depends_on:
  - docs/specs/0001-storefront-ui.md
  - docs/specs/0002-write-path-guardrails.md
  - docs/adr/0002-human-confirmation-before-order.md
  - docs/adr/0003-permanent-handoff-link.md
  - DECISIONS.md#D-10
  - DECISIONS.md#D-13
  - DECISIONS.md#D-16
  - DECISIONS.md#D-20
---

> 本 spec 由使用者对结账页的截图反馈驱动，不是新需求，是把「确认页该有的电商常识」补到位。
> 原型见 `docs/prototypes/checkout-v2/checkout-v2.html`（Open Design 产出，使用者手动验收；agent 不得自行浏览器验证原型）。

## 實現後記（2026-11-27）

> 本節記錄實現之後追加的口徑與驗收修正，**不改寫上面的 story 與 Implementation Decisions 歷史正文**。每條都指向落地的代碼事實；原型相關的人工驗收由使用者完成，這裡不做瀏覽器驗證。

### 1. 落地範圍（T1–T3）

**T1 訂單行圖片快照（D-21）**

- `order_items` 新增可空列 `image_snapshot TEXT`。全新庫由 `drizzle/0000_init.sql` 建表時直接帶列；既有庫由 `drizzle/0002_order_item_image.sql` 補列；`src/db/client.ts` 的編號遷移執行器容忍 `duplicate column name`，兩條路徑都冪等。
- 成交在 `src/domain/cart-service.ts` 的同一個事務裡把 `products.image_url` 寫成快照（無圖寫 `NULL`）；歷史訂單與無圖商品保持 `NULL`，收據退回佔位塊，不回填、不回查目錄。
- `OrderItemDto` 新增 `image_url: string | null`（`src/contracts/order.ts`），`toOrderDto` 映射 `item.imageSnapshot`（`src/server/dto.ts`）。只增不改，REST / MCP 既有 consumer 不受影響。

**T2 地址簿核心（D-23）**

- `src/lib/address-book.ts`：純函數、不碰 DOM；`AddressBookEntry`、`addAddress` / `updateAddress` / `removeAddress` / `setDefault` / `selectAddress` / `clearAddressBook`、`parseAddressBook`；`ADDRESS_BOOK_MAX = 10`、`version: 1`。失敗返回原引用（調用方可用 `next === prev` 判斷沒變），`parseAddressBook` 永不拋；`now` / `makeId` 可注入，測試不依賴時鐘與隨機源。
- `src/lib/address-book-storage.ts`：全倉庫唯一碰 `localStorage` 的模組，key `shepherd.address-book.v1`；`isStorageAvailable()` 用一次 set + remove 探測；`loadAddressBook` / `saveAddressBook` 吞掉 SecurityError / QuotaExceededError；SSR 回空簿；三個函數都接受注入的 storage（顯式 `null` = 沒有存儲）。

**T3 結帳頁拆組件與視圖模型**

- 組件：`checkout/address-book-section.tsx`（地址卡 + 列表 / 表單 sheet + 確認框 + toast / aria-live）、`address-book-state.ts`（`useCheckoutAddressBook()`，`useEffect` 後才讀存儲，SSR 與首幀先渲染 loading）、`checkout-items.tsx`（明細常顯）、`product-thumb.tsx`（結帳明細 / 購物車行 / 收據行三處共用縮圖與破圖佔位）、`recipient-fields.tsx`（手動填寫與地址表單共用的四字段輸入區）。（第三輪已移除「手動填寫」整條路徑，見 §7 / D-24）
- `checkout.ts` 新增地址簿相關類型與純函數：`CheckoutAddressMode`、地址卡 / 表單錯誤 / 提交視圖模型、`CHECKOUT_COPY.address`、`buildAddressCardView`、`validateCheckoutAddressForm`、`buildCheckoutSubmission`、`initialCheckoutAddressMode`、`checkoutAddressToast`。`CheckoutItemViewModel` 加 `imageUrl`；明細保留 `countLabel`，不再有 `expandLabel` / `collapseLabel` / `itemsOpen`。（第三輪已刪除 `CheckoutAddressMode`／`initialCheckoutAddressMode` 等手動填寫相關欄位，見 §7 / D-24）
- 圖片：收據的 `HandoffReceiptItem.imageUrl` 取自 `order.items[].image_url`（快照；`null` 用佔位）；購物車 review 的 `HandoffCartItem.imageUrl` 取自商品目錄實時圖；兩處與結帳明細共用 `ProductThumb`。購物車行不再只顯示品類色塊。

### 2. 驗收後的修正輪

- **清除地址按鈕**：依原型改成通欄下劃線按鈕（`block w-full min-h-11`，即 44px 最小高度），不再是行內 flex 居中。
- **清除確認文案**：確認框補上「這些地址僅儲存在此裝置，清除後不影響其他裝置。」（`CHECKOUT_COPY.address.confirm.clearNote`）。（第三輪已移除 `clearNote` 與所有裝置措辭，見 §7 / D-24）
- **四字段 `maxLength`**：姓名 100 / 手機 40 / 地址 300 / Email 254，數值與 `RECIPIENT_MAX_LENGTHS` 同源，經 `CHECKOUT_FIELD_LIMITS` 進 `CheckoutFieldViewModel.maxLength`；不新增格式校驗。
- **收據掩碼地址卡**：收件資訊由散行改成地址卡容器（複用結帳頁地址卡的 `rounded-ds border border-line bg-card p-panel`），內容仍是既有 `maskedRecipient` 的掩碼行，沒有放開個資。
- **成功 toast + `aria-live`**：新增 / 編輯 / 清除整本分別提示「已新增收貨地址」/「已儲存變更」/「已清除此裝置的地址」；toast 2400ms 後只收可見性、保留文案，讀屏用 `aria-live="polite"` 播報同一句（先清空再下一拍寫入，支持連續同句）。單條刪除不給 toast（與原型一致）。（第三輪已將整本清除 toast 改為「已清除所有收貨地址」，見 §7 / D-24）
- **地址載入中 CTA 提示**：`hydrated === false` 時按鈕禁用，提示位顯示「地址載入中…」（桌面摘要與手機固定條共用同一句），不另造計時邏輯。

### 3. 與 spec / 原型的偏差與理由

- **`drizzle/0000_init.sql` 也帶了 `image_snapshot`**：spec 原文寫「0000 不重寫歷史」，實現選擇讓全新庫建表即帶列，另用 0002 給存量庫補列。理由是 `src/db/client.ts` 已容忍 duplicate column，兩條路徑都冪等，且新庫不必先建舊表再 ALTER；`0002` 的註解也把這條路徑寫明了。
- **收據態沒有原型可抄**：驗收原型只覆蓋結帳頁。實現沒有新增色值或新組件風格，收據地址卡 = 既有地址卡容器 + 既有掩碼行；商品行複用既有 `ProductThumb`。因此視覺與結帳頁同源，契約（掩碼、金額快照）不變。
- **單條刪除無 toast**：原型刪除單條地址不彈 toast，實現保持一致（視覺上沒有回饋）。原型另有一句 aria-live「已刪除地址」，實現沒有為單條刪除播報；驗收要求的成功回饋只涵蓋新增 / 編輯 / 清除整本。
- **清除整本的讀屏文案收斂**：原型可見 toast 是「已清除此裝置的地址」，另有一句 `announce`「已清除所有收貨地址」；實現讓可見 toast 與 `aria-live` 共用同一句，避免視覺與讀屏漂移。（第三輪已統一為「已清除所有收貨地址」，見 §7 / D-24）

### 4. 測試與門禁

- `pnpm test`：**24 files / 395 tests** 全部通過（Vitest）。
- `pnpm typecheck`：`tsc --noEmit` 通過。
- `pnpm build`：Next.js 生產構建通過，路由含 `/c/[token]` 與 `/c/[token]/checkout`。
- `bash scripts/check-pricing-guard.sh`：通過，定價常量仍只出現在 `src/domain/pricing.ts`。
- 依 AGENTS 硬規則 2，沒有跑瀏覽器 / 截圖 / DOM 斷言；原型與端到端由使用者手動驗收。

### 5. 已知限制

- **無 JS 無法成交**（D-13 既有設計）：成交由客戶端島 `fetch` confirm 端點，地址簿也在客戶端島裡；沒有 JS 時頁面只能看，不能下單。這不是本 spec 引入的退化。
- **規格字串是全集**：`specLabelOf()` 把 `product.specs` 的全部 value 用「・」串起來，代表選項全集而不是已選規格；UI 只做 2 行截斷。正解是在 Cart 行記錄已選規格，屬目錄 / 交易模型變更，留待 v2。
- **地址管理連結 36px**：列表裡的管理連結低於 44px 觸控通則，是 Open Design 允許的例外（主要選取區仍 ≥44px），使用者驗收已確認。
- **localStorage 明文個資**：共用電腦 / 裝置丟失是已知風險；只有「僅儲存在此裝置」說明與「清除此裝置的地址」按鈕緩解，不做加密（沒有帳號就沒有金鑰管理）。（第三輪已移除上述 UI 揭露與「改為手動填寫」，見 §7 / D-24；風險本身仍在，只是改由決策文件記錄、頁面不再提示。）
- **CDN 熱鏈**（D-20）：商品圖仍直接引用 `cdn-v2.dogcatstar.com`；訂單快照只保存 URL，若 CDN 之後加防盜鏈，新舊訂單都會受影響，fallback 是本地圖（不在本 spec 範圍）。
- **歷史訂單無圖**：`image_snapshot` 為 `NULL` 的舊訂單顯示佔位塊，不回填、不回查目錄。
- **地址簿上限 10 條、不跨裝置**：換瀏覽器 / 清緩存即丟失；這是 D-23 的刻意取捨。（D-24 維持儲存位置與上限不變，只移除 UI 揭露，見 §7）

### 6. 文檔同步

- `DECISIONS.md` 的 D-21 / D-22 與 `GLOSSARY.md` 的 Recipient / Address Book 經核對與實現一致，本次未改。D-23 的邊界（只存本機、上限 10、只送選中一條、存儲不可用退回手動）與實現一致；但「本地資料損壞」的實際行為是回到空簿並保留「改為手動填寫」入口，不是自動切到手動表單。決策措辭待 PM 確認，本次不擅自改決策。（第三輪已由 D-24 收斂：手動填寫整條移除、頁面不再揭露儲存位置，見 §7；D-23 的 UI 措辭已註記失效，儲存位置與上限不變。）
- 同步更新：`docs/architecture.md`（`order_items.image_snapshot`、頁面現狀、測試計數 395）、`docs/api.md`（OrderItem DTO 的 `image_url`、收據頁描述、測試計數）、`docs/deployment.md`（本地 `127.0.0.1` 的 `allowedDevOrigins`）。
- `README.md` 目前不存在（`docs/architecture.md` §14 仍把 README / AI_WORKFLOW / SHARE 列為未完成），本次沒有新增。

### 7. 第三輪反饋（spec 0004 / D-24，2026-11-27）

> 本節只追加口徑，不改寫 §1–§6 的歷史記錄；被本輪推翻的句子在原文後以「（第三輪已移除，見 §7 / D-24）」就地標注。決策全文見 `DECISIONS.md` D-24，驗收條件與測試口徑見 spec 0004。§1–§3 的代碼事實屬第一、二輪落地；第三輪的組件／視圖模型變更以 spec 0004 的 Testing Decisions 為準。

- **「改為手動填寫」整條路徑移除**：結帳頁不再有「改為手動填寫」入口與內嵌手動收件人表單（`ManualRecipientSection`）。收件人四欄位的輸入只出現在地址管理 sheet 的「新增收貨地址／編輯收貨地址」表單裡；地址相關邏輯全部收斂到地址管理。
- **所有儲存位置揭露移除**：地址卡 footer「僅儲存在此裝置」、清除確認的 `clearNote`（「這些地址僅儲存在此裝置，清除後不影響其他裝置。」），以及刪除確認／清除按鈕／清除確認標題／成功 toast 中的「這台裝置」措辭全部刪除。現行文案：清除按鈕「清除所有收貨地址」、清除成功 toast「已清除所有收貨地址」、單條刪除確認「刪除後無法復原。」；頁面任何可見文案不含「此裝置／這台裝置／僅儲存」。
- **儲存位置與上限不變**：地址簿仍只寫 `localStorage`（key `shepherd.address-book.v1`，上限 10 條），服務端不新增地址接口、不感知地址簿；D-23 的「頁面明示『地址僅儲存在此裝置』」一句自 D-24 起失效，其餘結論（本機儲存、上限、不引入帳號與服務端地址存儲）不變。遠端化／跨裝置同步／帳號登入仍屬 Out of Scope：D-24 暫緩，等有身份方案另開 spec。
- **儲存不可用時不再退回手動填寫**：`localStorage` 不可用時，地址簿留在記憶體中（寫入失敗被吞掉），仍可在地址管理新增／編輯／選取地址並完成付款；成交路徑不受影響。代價是重新載入頁面後記憶體地址消失；沒有 JS 時仍不能成交——這本來就依賴客戶端 JS（D-13），不是本輪新增的退化。
- **「← 回到購物車」上移（第三輪歷史口徑）**：從「結帳」標題同一行右側，移到「結帳」標題上方、靠左；href 仍是 `/c/<token>`。（第四輪已改為整條移除，見 spec 0006 / D-26。）
- **原型與驗收**：原型 `docs/prototypes/checkout-v2/` 由 Open Design 同步更新，使用者手動驗收；本輪仍不做瀏覽器／截圖／DOM 斷言（AGENTS 硬規則 2）。
- **測試計數**：合併後實測 **24 files / 388 tests**（impl 分支為 393；Lead 清理手動表單遺留的 `canSubmitCheckout`／`checkoutFieldLengthError` 與 5 條死代碼斷言後為 388）。§4 的「24 files / 395 tests」保留為第二輪記錄，不在本輪改寫。（頁頭 icon 輪次後實測 25 files / 408 tests，見 spec 0005 後記。）

## Problem Statement

结账页现在能成交，但「确认」这件事没做好，三处都卡在同一个习惯上：**顾客在点下「確認付款」之前，看不到自己要买的东西长什么样，也看不到货要送到哪。**

**第一处：商品明细默认折叠。** 下单页右侧金额摘要旁边只剩一句「共 3 件 + 展開明細」。明细要再点一次才展开，展开后也只有「名称 + 单价 + × 数量」一行文字，没有图。结账页是成交前最后一屏，顾客在这里核对的是「我买的是不是我想要的那几件」；把它折叠起来，等于把最重要的核对材料藏在一个次级交互后面。截图反馈原话：「在订单里面需要看到用户具体买了哪些东西，长什么样」。

**第二处：收件信息是三个裸输入框。** 「收件人姓名 / 手機 / 地址 / Email」四个字段每次下单都要手打一遍，页面不记得上一单填过什么。电商的惯常做法是：结账页显示一张收货地址卡（姓名、联系方式、地址），点「切換」打开已保存的地址列表；列表里能选、能改、能删、能新建。截图反馈原话：「这块直接就是参考其他电商的这种展示方式，就是展示用户的收货地址信息，包括他的联系方式，然后点进去的话可以切换收货地址」。

**第三处：没有地址管理。** 上面那张卡背后得有一个能新建、编辑、删除、设默认地址的地址簿，否则「切换」没有可切的东西。截图反馈原话：「多做一个地址管理的这么一个功能吧，就能新建、编辑，然后…就新建、新建地址、编辑地址，然后管理地址的这么一个地址管理的这么一个。」

还有一个隐藏的不一致：商品目录自 D-20 起有真实商品图了，商品列表页和商品详情页都显示图，唯独购物车行、下单页明细、收据三处还只有占位色块或干脆没图。**同一件商品在同一个流程里有时有图有时没图**，比一直没图更像 bug。

## Solution

三件事都只动「呈现层 + 本地存储」，不动价格、库存、渠道、成交契约：

1. **商品明细常显并带图。** 下单页的商品明细区不再折叠，逐行显示商品图、名称、规格、单价、数量（仍不显示行小计，D-16 不变）。图片来自商品目录；**收据行的图片来自下单时的快照**——加一列 `order_items.image_snapshot TEXT`（可空），成交时从商品当前图片写入，收据渲染快照，保证「订单内容不可变」的承诺不被目录改图打破。历史订单快照为空时退回占位块，不 404、不崩。
2. **收货地址卡 + 切换。** 下单页首屏显示一张地址卡：不填表，先看卡；卡上是姓名、手机、地址，右上角「切換」。点开后是地址列表（单选），可以进「管理地址」新建 / 编辑 / 删除 / 设默认。表单字段与限制沿用现有 `recipient` 契约与 `CHECKOUT_FIELD_LIMITS`，不新增格式校验。
3. **地址簿只存在本装置。** 没有账号体系，地址簿落在 `localStorage`（`shepherd.address-book.v1`），最多 10 条，含默认地址标记。**只有被选中的那一条recipient 会在点「確認付款」时发给服务端**——报个资边界不变：地址簿不新增任何服务端存储或接口，agent 不接触个资的约束原样保留。页面上明确写「地址僅儲存在此裝置」。（第三輪已移除頁面上的儲存位置說明與手動填寫，見 §7 / D-24；儲存位置仍是 localStorage）
4. **收据也带图。** 收据的商品行显示下单时快照图片，另有地址卡（掩码信息，沿用现有 `maskedRecipient` 规则）。收据的金额快照、取消窗口、幂等规则一概不动。（2026-11-28 D-28 / spec 0008 修訂：成交後改跳 `/c/<token>/receipt` 獨立收據頁，`/c/<token>` 成交後 3xx（GET 下 307）到該頁。）

显式不做：行小计（D-16）、自由运费差额、手机号格式校验、地址自动补全、跨设备同步、账号登录。

## User Stories

### 明细常显与带图

1. 作為一位顧客，我想在結帳頁直接看到購物車裡的每一件商品，以便我在付款前核對。
2. 作為一位顧客，我想看到商品的圖片，以便我確認買的是不是想要的東西。
3. 作為一位顧客，我想看到每行的單價與數量，以便我核對數量沒有錯。
4. 作為一位顧客，我想不必展開任何東西就看到明細，以便我不會漏看。
5. 作為一位顧客，我想商品圖異常時看到佔位塊，以便頁面不會破圖。
6. 作為一位顧客，我想收據上的商品圖是下單那一刻的，以便店裡之後換圖不影響我的憑證。
7. 作為一位開發者，我想明細行只讀 Quote/Order 的既有欄位，以便頁面維持零金額運算。
8. 作為一位開發者，我想收據圖片是快照而不是即時查目錄，以便 Order 的不可變承諾完整。
9. 作為一位評審者，我想用既有測試錨點（2,810 / −100 / 0 / −136 / 2,574）驗證明細改版沒碰金額，以便確認這是呈現層改動。

### 地址卡與切換

10. 作為一位顧客，我想結帳頁先用一張卡顯示收貨地址，以便我一眼確認送到哪。
11. 作為一位顧客，我想點「切換」看到已存地址列表，以便換一個地址。
12. 作為一位顧客，我想在列表裡選中一條並回到結帳頁看到它，以便切換有結果。
13. 作為一位顧客，我想地址卡上看到姓名、手機與完整地址，以便核對聯絡方式。
14. 作為一位顧客，我想地址列表標出預設地址，以便我常用的一條排在最前。
15. 作為一位顧客，我想刪掉選中地址後退回其他地址或空白狀態，以便頁面不卡死。

### 地址管理

16. 作為一位顧客，我想新建地址並在之後重複使用，以便不用每次重打。
17. 作為一位顧客，我想編輯已有地址，以便搬家或換電話後不用重建。
18. 作為一位顧客，我想刪除地址，以便清掉不用的條目。
19. 作為一位顧客，我想清楚看到「地址只存在這台裝置」的說明，以便我知道換裝置不會同步。（第三輪已推翻此故事：自 D-24 起不再在 UI 揭露儲存位置，見 §7）
20. 作為一位顧客，我想在瀏覽器禁止本機儲存時仍能手動填寫並成交，以便地址簿不是成交的前提。（第三輪已推翻此故事：儲存不可用時地址簿留在記憶體，不再提供手動填寫，成交不受影響；見 §7 / D-24）
21. 作為一位顧客，我想清除本機所有已存地址，以便把共用電腦上的個資清掉。
22. 作為一位開發者，我想地址簿讀寫集中在一個模組，以便 localStorage 的邊界只出現一次。
23. 作為一位開發者，我想壞掉的儲存資料（亂碼、超量、缺欄位）被當成空地址簿，以便結帳頁永遠不因本地資料崩掉。
24. 作為一位開發者，我想只有選中的 recipient 進入 confirm 請求體，以便個資邊界與 D-10 一致。
25. 作為一位評審者，我想地址簿的增刪改、上限、預設、損壞資料都有單元測試，以便這些行為不是靠手點。

## Implementation Decisions

### DTO 與快照

- `order_items` 加可空列 `image_snapshot TEXT`；新遷移 `drizzle/0002_order_item_image.sql`，沿用 `src/db/client.ts` 的編號遷移執行器（重複列容忍）。`drizzle/0000_init.sql` 不重寫歷史。
- `OrderItemDto` 加 `image_url: string | null`（snapshot）。`toOrderDto` 映射 `item.imageSnapshot`。REST/MCP 既有 consumer 不受影響（只增不改）。
- 成交寫 `order_items` 時從 `productsById` 取 `imageUrl` 寫入快照；商品無圖或歷史資料為 `null`。
- **前置資料不變**：Cart / HandoffPreview 的物品行不加圖欄位——下單頁與購物車頁的圖來自 `getProductsByIds` 的商品目錄（成交前，商品即時改圖可接受），只有 Order 需要快照。

### 明細常顯

- 刪除 `CheckoutItemsViewModel` 的 `expandLabel` / `collapseLabel` 與 `CheckoutForm` 的 `itemsOpen` state；`countLabel` 保留（「共 N 件」）。
- `CheckoutItemViewModel` 加 `imageUrl: string | null`（來自 product.image_url）。
- 明細行顯示：1:1 縮圖（無圖時沿用現有佔位風格）、名稱、規格、單價、數量。**不加行小計**（D-16 的「單價 × 數量屬金額運算」結論不變）。
- 收據 `HandoffReceiptItem` 加 `imageUrl: string | null`，取自 `order.items[].image_url`；收據頁渲染快照圖。
- 購物車 review 頁的 `HandoffCartItem.thumbLabel` 佔位塊改為 `imageUrl`（來自 product），保留 `${product.category}` 作 fallback 文字。這一條可與明細改版同票完成，兩處共用「商品圖 + 佔位」的呈現規則。

### 地址簿

- 新模組 `src/lib/address-book.ts`（純函數，無 DOM）：
  - `AddressBookEntry = { id, name, phone, address, email: string | null, isDefault: boolean, createdAt: string, updatedAt: string }`
  - 操作：`addAddress`, `updateAddress`, `removeAddress`, `setDefault`, `selectAddress`, `clearAddressBook`；上限 `ADDRESS_BOOK_MAX = 10`；重複判斷只做「完全相同的三欄」去重，不做地址正規化。
  - `parseAddressBook(raw: string | null): AddressBook`：JSON.parse + 逐欄位驗證（zod 或手寫 narrow），任一條壞掉只丟該條；整體壞掉回空簿。版本欄位 `version: 1`，未來遷移點。
- 新模組 `src/lib/address-book-storage.ts`（唯一碰 `localStorage` 的檔案）：`isStorageAvailable()`, `loadAddressBook()`, `saveAddressBook(book)`；`try/catch` 吞 quota / SecurityError；SSR 時回空簿（`typeof window === 'undefined'`）。
- React 邊界：`useAddressBook()` hook 只在 `'use client'` 島裡用；本地狀態初始化用 `useState(() => ...)` 會與 SSR 不一致，需 `useEffect` 後載入或 `useSyncExternalStore`，首屏先渲染「載入中/空白」再補卡。
- 地址簿不變量（T2 已實現，UI 直接依賴）：非空簿恰好一條 `isDefault` 且排第一；`selectedId` 永遠指向現存條目；新增即選中；刪除預設地址 → 自動把剩餘第一條設為預設（確認框需點名將被提升的那條）；刪光回到空簿。
- Email 歸屬：Email 是地址條目的一部分（切換地址即切換 Email），不是訂單層級欄位；選中地址後隨其他三欄一起進入 `recipient`。
- 地址欄位沿用 `RecipientDto` 三必填 + email 選填，長度上限取 `RECIPIENT_MAX_LENGTHS`；不新增手機格式校驗。
- 選中地址 → confirm 請求體只送 `toConfirmRecipient(selected)`；未選地址時顯示「新增收貨地址」入口，CTA 不可用（與現有 `canSubmitCheckout` 同一謂詞）。
- 文案（全部集中在 checkout view model 的 `CHECKOUT_COPY` 或新 `address-copy.ts`）：含「地址僅儲存在此裝置」與「清除此裝置上的地址」。不得出現 AI/助理字樣（D-12 守衛例外只有結帳金額的 95 折列）。（第三輪已移除這些裝置措辭，改為「清除所有收貨地址」等，見 §7 / D-24）
- 無 JS 或儲存不可用：表單退回「手動填寫」模式（保留現有四個欄位作為 fallback），不擋成交。（第三輪已推翻：不再退回手動填寫，地址簿留在記憶體，見 §7 / D-24）

### 與原型的刻意差異（產品規則覆蓋原型）

已驗收原型裡有幾處與本倉庫已鎖定的決策衝突，實現時以決策為準、不以原型為準：

- 原型金額摘要下的「已折抵 NT$236」不實現——D-16：頁面金額只有五段，折扣合計是前端加法，契約裡沒有這個數。
- 原型地址表單的手機 / Email 格式校驗不實現——story 47：只做必填 + 長度上限，不猜格式。
- 明細行不放 benefit 短賣點行——結帳視圖模型沒有穩定的短賣點欄位（商品 `description` 是長文），行內只放圖、名稱、規格（2 行截斷）、單價、數量。
- 原型若仍用品類色塊示意縮圖，實現一律用真實 `image_url`，破圖或 null 才退回色塊；以使用者驗收版的布局為準。

### 原型與視覺

- 佈局、地址卡樣式、列表/管理面板、明細行的圖文比例全部以 `docs/prototypes/checkout-v2/checkout-v2.html` 為準；實現時只用既有 design token（`@theme` 的顏色/圓角/間距），不新增色值，不臨時發明組件風格。
- 原型由使用者手動驗收；agent 不得用瀏覽器/截圖/DOM 斷言自行驗證原型（AGENTS.md 硬規則 2）。實現後端到端手動驗收也由使用者做，agent 只跑單元/整合測試與 build。

### 兼容與風險

- 圖片仍是 `cdn-v2.dogcatstar.com` 熱鏈（D-20 已知風險）；新增的收據快照也只是把 URL 存下來，若 CDN 之後加防盜鏈，fallback 是 `public/products/<id>.jpg`（不在本 spec 範圍，登記風險即可）。
- localStorage 明文保存個資：設備丟失/共用電腦是已知風險；頁面提供「清除本裝置地址」按鈕緩解，且不與任何帳號綁定。（第三輪按鈕文案改為「清除所有收貨地址」，且頁面不再說明儲存位置；見 §7 / D-24）
- 既有訂單（image_snapshot 為 NULL）收據顯示佔位，不回流改寫歷史資料。
- **規格字串過長（已知限制）**：`specLabelOf()` 把 `product.specs` 的所有 value 用「・」串起來，而 `specs` 存的是選項全集而不是已選規格；真實商品會出現很長的規格字串。本期只在 UI 做 2 行 clamp + 省略號，正解是資料層在 Cart 行上記「已選規格」（屬於目錄/交易模型變更，不在本 spec 範圍，留待 v2）。
- 地址列表的管理連結高度 36px，低於 44px 觸控通則；這是 Open Design 允許的例外（主要選取區仍 ≥44px），使用者驗收時確認可接受。

## Testing Decisions

- 契約：`orderItemSchema` 對 `image_url: null` 與字串都通過；`toOrderDto` 快照映射。
- 領域：`confirmOrder` 寫入的 `order_items.image_snapshot` 等於成交時 `products.image_url`（含 NULL 商品）。既有金額錨點不動。
- 收據視圖模型：`buildReceiptItems` 帶 `imageUrl`；舊訂單 null → null（頁面用佔位）。
- 下單頁視圖模型：明細恆在（無 expand/collapse 欄位）；`imageUrl` 來自 product；金額行仍只五段。
- 購物車 review：`imageUrl` 映射，商品缺失時 null + 佔位文字。
- 地址簿純函數：新增/編輯/刪除/設預設/上限 10/重複/選中項被刪/清空/損壞 JSON/部分壞條目/超長字串。
- 儲存層：`localStorage` 用 mock 注入；`setItem` 拋錯不影響讀取；SSR 空簿。
- 複製守衛：`copy-guard.testing.ts` 掃到的所有新文案不含 AI/助理（95 折列除外）。
- 遷移：`db:reset` 後 `order_items` 有 `image_snapshot` 列；`db:migrate`/client 執行器容忍重複列。
- 原型：不做自動化驗證（硬規則 2）。

## Out of Scope

- 多筆地址的伺服器端保存、跨裝置同步、帳號/登入。（D-24：遠端化與跨裝置同步暫緩，仍屬 Out of Scope，另開 spec）
- 行小計與「已折抵」欄位（D-16）。
- 地址自動補全、郵遞區號、手機格式校驗。
- 「記住上一單地址」以外的行銷/推薦邏輯。
- 收據 pdf/郵件副本。
- 圖片下載與本地托管（仍熱鏈）。
- 原型與視覺規範本身的修改（設計問題一律 Open Design）。

## Ticket 拆票（GitHub Issues，順序即依賴）

- **T1（可並行，issue #9，已完成）訂單快照加圖：** `drizzle/0002_order_item_image.sql`、`schema.ts`、`cart-service.ts` 成交寫入、`contracts/order.ts`、`server/dto.ts`、遷移測試。寫作用域：`src/db/`、`src/contracts/order.ts`、`src/domain/cart-service.ts`、`src/server/dto.ts`、`drizzle/0002_*.sql`、相關測試。
- **T2（可與 T1 並行，issue #10）地址簿核心：** `src/lib/address-book.ts` + `address-book-storage.ts` + 單元測試。寫作用域：新增檔案，不動既有 UI。
- **T3（依賴 T1、T2 與驗收過的原型，issue #11）下單頁改版：** 明細常顯帶圖、地址卡/切換/管理 UI、`checkout.ts` 視圖模型、`checkout-form.tsx` 拆分組件、購物車行圖片、收據圖片。寫作用域：`src/app/c/[token]/checkout/**`、`src/app/_view-models/checkout.ts`、`src/app/_view-models/handoff*.ts`（僅收據行）、`src/app/c/[token]/page.tsx`（收據區）。
- **T4（依賴 T1–T3，issue #12）文檔與收尾：** `DECISIONS.md`（D-21 訂單快照圖、D-22 明細常顯、D-23 地址簿只存本機）、`GLOSSARY.md`（Address Book）、`docs/specs/0003-*.md` 收尾、測試計數同步。

每票一個 fresh implementer 子 agent、各自 worktree，寫作用域互不重疊；T3 開始前必須有使用者驗收過的原型。
