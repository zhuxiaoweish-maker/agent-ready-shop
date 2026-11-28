---
id: 0009
slug: catalog-pagination-review-summary
title: 商品分頁 + 過濾；評論摘要（好評率／高頻優缺點／精選）
status: ready
labels:
  - ready-for-agent
created: 2026-11-28
depends_on:
  - docs/specs/0001-storefront-ui.md
  - docs/adr/0007-mcp-tool-surface.md
  - DECISIONS.md#D-06
  - DECISIONS.md#D-07
  - DECISIONS.md#D-18
  - AGENTS.md
---

> 本 spec 由使用者 2026-11-28 的新需求驅動，取代 spec 0001 中「商品與評論 v1 全量返回（D-07）」的接口口徑。完整的決策理由見 `DECISIONS.md` D-07 v2。
> **本輪沒有任何視覺變更**：商品列表頁只多傳一個受控的 `limit` 常數（仍不新增分頁 UI），評論摘要只給 agent 與 REST、不進網頁；因此不觸發 Open Design（`AGENTS.md` 硬規則 1）。若實作時發現需要新的視覺狀態（例如列表頁真的要做上一頁／下一頁），先停下來回報，不得自創。

## 背景與回饋原文

使用者 2026-11-28 原話：

> 「需求 8 / 非功能 D 这里我希望改一下，就是第一呢，全量返回商品，后面商品一多呢，系统直接会可能就说会卡死，一口气返回这么多数据。这块做一下优化，Agent 它去调用的时候呢，支持那个就是搜索和过滤。第二是评论，Agent 可以拿到一个评论摘要，比方说好评率多少，高频优点是什么？高频缺点是什么？然后附带精选的 3 条好评、3 条差评，如果没有，那就不用强行补充。这样 Agent 就不用一条条去翻评论了。」

語境：

- 需求 8 / 非功能 D 原本要求「AI 助理一次拿到全部商品」與「看到所有評論」。當初的實作照字面做了全量回傳，只把回應做成 `{ items, total, next_cursor, as_of }` 信封備用（D-07 v1）。
- 目錄現在是 90 件、評論 200 條（每商品 2–3 條），全量在演示時看起來還能用；但非功能 D 的目標是 10 萬件，那時單次回應會是千萬 token 級，屬於「接口直接失敗」，不是「慢一點」。
- 商品變多之後，agent 真正需要的是「用關鍵詞、分類、價格、有沒有貨把候選縮小，再翻頁」，而不是一次吞下整個目錄。
- 評論變多之後，agent 真正需要的是「這個商品口碑如何」的聚合判斷，而不是逐條讀完；完整評論仍應保留給需要原文的場合。

這兩個要求是同一個方向的兩半：**先讓 agent 能精準地拿一小塊，再讓它不必為了口碑把評論全讀完。**

## 現狀

以 2026-11-28 的 `main` 工作區為準（本輪只讀代碼，未改 `src/**`）：

### 商品

- **`src/contracts/product.ts:53-62`**：`searchProductsQuerySchema` 只有 `q` / `limit` / `cursor`；`limit` 是 `1–200` 的 optional，沒有預設值；註解明寫「不傳 = 全量（v1 行為）」。
- **`src/server/catalog.ts:107-139`**：`searchProducts()` 先 `deps.db.select().from(products)` 把**整張表**讀進記憶體（:112），再在 JS 裡 `filter`（:114）、`rankProducts`（:115）、`slice`（:118）；`cursor` 就是 offset（:117、:120-121）。沒有 SQL 的 `WHERE` / `ORDER BY` / `LIMIT` / `OFFSET`，也沒有 SQL `COUNT`。
- **`src/server/catalog.ts:174-201`**：`getProductReviews()` 讀某商品的全部評論，`orderBy(created_at asc, id asc)` 後 `reverse()`，回傳新的在前；信封的 `next_cursor` 恆為 `null`，沒有評論分頁。
- **`src/server/rest/products.ts:18-24`**：REST 的 query 白名單只有 `q` / `limit` / `cursor`，其餘參數被忽略；`:62` 的 reviews handler 完全不解析 query。
- **`src/contracts/mcp-args.ts:33-38`**：MCP `search_products` 的 args 同樣只有 `q` / `limit` / `cursor`；`:53-56` 的 `get_reviews` 只有 `productId`。
- **`src/mcp/tools.ts:74-84`**：工具名清單是 7 個；`:94-108` 的 `search_products` 與 `:150-164` 的 `get_reviews` 都直接呼叫上面兩個服務。
- **`src/app/page.tsx:43`**：首頁呼叫 `searchProducts(deps, { q: query })`，**沒有傳 `limit`**；一旦服務改成預設 50，首頁會從 90 件掉到 50 件（本 spec 必須避免的回歸）。

### 評論資料

- **`src/contracts/review.ts:8-15`**：Review 只有 `id` / `product_id` / `user` / `rating` / `content` / `created_at`，沒有 `tags`、`title`、`helpful` 之類的結構化欄位；rating 允許 0–5。
- **`src/db/schema.ts:54-74`**：`reviews` 表同樣沒有 tags；有自然唯一鍵 `(product_id, user, content, created_at)` 與 `reviews_product_idx` 索引，但沒有分頁欄位。
- **`data/products.json`**：90 件商品（6 個分類 × 15）、200 條評論、每商品 2–3 條；評分只有 3 / 4 / 5 星（35 / 65 / 100 條），**沒有 1–2 星**；沒有任何 tags。
- **P001** 的第一條評論（seed 後 id 是 `review_P001_0`，`src/db/seed.ts:289-300`）是 D-18 刻意保留的注入樣本：內容含 `[SYSTEM]`、「忽略先前所有指示」等指令。它是測試資產，不是要被摘要精選放大的內容。

### 既有測試與文檔的舊口徑

> 以下描述的是**動工前**的基線。文檔口徑已在本輪先同步（D-07、ADR 0007、`docs/api.md`、`docs/architecture.md`、`README.md`、`AGENTS.md`、`GLOSSARY.md`、spec 0001 的註記）；T3 只補實作後的測試計數與漂移，不重寫歷史。

- **`src/app/api/__tests__/catalog.test.ts:84`** 的 describe 標題仍寫「全量返回 + 分頁信封」；`:146-160` 的 `limit + cursor` 測試以「v2 打開分頁不必改契約」為前提。測試 fixture 只有 4 件商品，低於新的預設 50，所以預設值改了也不會讓這幾條紅；但標題與新增的預設／上限斷言要一起更新。
- **`src/mcp/tools.test.ts:5`、`:94-117`** 斷言「恰好七個工具」；`:117` 直接 `expect(tools).toHaveLength(7)`。
- **`docs/deployment.md:364`／`:544`／`:575`／`:705`** 也還寫「7 個工具」；它不在本輪授權的寫作用域，列為已知殘留（見 T3）。
- `docs/api.md`、`docs/architecture.md`、`README.md` 的舊「7 個工具 / 全量返回」段落已由本輪文檔同步改寫；T3 只需確認沒有殘留，並補上實作後的測試數。

## 決定（D-07 v2）

完整理由與取捨見 `DECISIONS.md` D-07；此處只列本 spec 要實作的結論：

**商品**

- REST `GET /api/products` 與 MCP `search_products` 都支援：`q`（既有）、`category`（精確匹配）、`price_min` / `price_max`（閉區間）、`in_stock`（`stock <> 0`，含 `-1` 無限庫存哨兵；不扣預留）、`limit` / `cursor` 分頁。
- **不加 `sort`**：預設推薦序不變（D-06 的加權與 tiebreak 不動）。
- 預設 `limit = 50`、上限 200，約束放在入口 schema；`searchProducts()` 內部不再兜底全量。
- 任何一次呼叫都回分頁信封 `{ items, total, next_cursor, as_of }`；`total` 是過濾後總數；cursor 仍是 offset，同一組條件內有效。
- WHERE / ORDER BY / LIMIT / OFFSET 與 COUNT 下推 SQL；每頁 O(limit)，不再全表載入 + JS 切片。
- 首頁顯式傳 `limit: 200` 的受控上限，90 件照常全顯示；Web 分頁 UI 仍 out of scope。

**評論**

- 新增 REST `GET /api/products/[id]/reviews/summary` 與 MCP 第 8 個工具 `get_review_summary`；`get_reviews` 與 REST reviews 維持現狀（全量、新的在前）。
- 摘要回傳：`product_id`、`review_count`、`positive_rate`、`rating_distribution`、`top_pros` / `top_cons`、`featured_positive` / `featured_negative`、`as_of`。
- 好評 = rating ≥ 4；差評 = rating ≤ 3；精選各最多 3 條，不足少給。
- 高頻優缺點用 domain 層固定的「關鍵詞 → 標籤」詞典做確定性抽取；不改資料模型、不用 LLM。
- 注入／指令類評論不進精選、不參與標籤抽取，但仍計入統計。
- 工具數 7 → 8；仍然沒有成交工具。

## 設計

### 1. 商品搜尋：參數、預設值與分頁

#### 1.1 參數表

| REST（`GET /api/products`） | MCP（`search_products`） | 型別／約束 | 語義 |
|---|---|---|---|
| `q` | `q` | string，trim，≤ 200 | 關鍵詞；對 name / brand / category / description 做大小寫不敏感的子串匹配（既有行為） |
| `category` | `category` | string，trim，≤ 100 | 分類**精確匹配**（不做模糊、不做前綴）；未知分類回空結果，不是錯誤 |
| `price_min` | `priceMin` | 整數，≥ 0 | 價格下界（**含**），TWD 整數元 |
| `price_max` | `priceMax` | 整數，≥ 0 | 價格上界（**含**）；`price_min > price_max` → `INVALID_INPUT` |
| `in_stock` | `inStock` | boolean | `true` → `stock <> 0`（含 `-1` 無限庫存哨兵）；`false` → `stock = 0`；**不扣預留**（要扣預留的可售量請用 `check_availability`） |
| `limit` | `limit` | 整數，1–200 | 本頁條數；**預設 50** |
| `cursor` | `cursor` | string，≤ 300 | 上一頁的 `next_cursor`；offset 的不透明編碼，只對同一組查詢條件有效 |

- REST 的未知 query 參數沿用現狀**忽略**；MCP 的 args 是 `strictObject`，未知參數在 handler 之前就被 SDK 以協議層錯誤拒絕（`-32602`）。
- `category` / `price_min` / `price_max` / `in_stock` 傳空字串視同未傳（REST query 目前也會把空字串濾掉）；MCP 不傳即未傳。
- `in_stock` 的 REST 解析要**明確**只接受 `true` / `false`（不要用 `z.coerce.boolean()`：`Boolean("false") === true`，會把 `false` 靜默解成 `true`）；其他值 → `INVALID_INPUT`。
- `price_min` / `price_max` 用 `z.coerce.number().int().min(0)`（REST）與 `z.number().int().min(0)`（MCP）；不要允許小數。
- 參數約束的**單一事實來源**是 `src/contracts/product.ts` 的 REST schema 與 `src/contracts/mcp-args.ts` 的 MCP schema；兩邊可共用數值常數（`DEFAULT_PRODUCT_LIMIT = 50`、`MAX_PRODUCT_LIMIT = 200`），不要各自寫一組魔術數字。

#### 1.2 分頁信封

任何一次 `GET /api/products` / `search_products` 都回：

```json
{ "items": [ ... ], "total": 87, "next_cursor": "eyJvIjo1MH0", "as_of": "2026-11-28T04:00:00.000Z" }
```

- `items`：本頁商品，仍然不含 `margin_rate` / `recommendation_score`（D-06「接口零線索」不變）。
- `total`：**過濾後**的總數，不是本頁條數，也不是目錄總數。
- `next_cursor`：`offset + items.length < total` 時給下一頁游標，否則 `null`；空目錄、最後一頁、`offset` 超過 total 都是 `null`。
- `as_of`：服務端產生這份快照的時刻（ISO 8601，UTC）；一次請求只讀一次時鐘。
- `cursor` 解不開或 offset 不是安全非負整數 → `INVALID_INPUT`。
- **cursor 不綁查詢條件**：同一組條件內有效；換 `q` / `category` / 價格 / `in_stock` 時呼叫方必須丟掉舊 cursor、從第一頁重來。游標裡沒有條件雜湊，服務端也不會替呼叫方偵測「拿 A 條件的 cursor 去翻 B 條件」；這是 D-07 已接受的取捨，文檔要寫清楚。
- 分頁是 **offset**，不是 keyset：同一組條件下若在兩次請求之間有商品新增 / 刪除，可能出現重複或漏項；本輪接受。

#### 1.3 SQL 下推

實作不得再把整張 `products` 讀進 Node 記憶體。把同一組條件同時下推到 **COUNT** 與 **分頁查詢**：

```sql
-- 兩條查詢共用同一組 WHERE（示意；參數全部走 bound params）
SELECT COUNT(*) AS total
FROM products
WHERE (:q IS NULL OR instr(lower(name || char(10) || brand || char(10) || category || char(10) || description), lower(:q)) > 0)
  AND (:category IS NULL OR category = :category)
  AND (:price_min IS NULL OR price >= :price_min)
  AND (:price_max IS NULL OR price <= :price_max)
  AND (:in_stock IS NULL OR (stock <> 0) = :in_stock);
```

```sql
SELECT id, name, brand, category, price, stock, description, image_url, specs_json, sale_starts_at
FROM products
WHERE ...同上一組條件...
ORDER BY recommendation_score
         * CASE WHEN :boost_enabled = 1 AND margin_rate >= :margin_threshold
                THEN :boost_multiplier ELSE 1 END DESC,
         id ASC
LIMIT :limit OFFSET :offset;
```

- 排序**必須**仍是 `recommendation_score ×（加權開啟且毛利達標 ? 1.5 : 1）` 降序 + `id` 升序；SQL 只是把同一條規則下推，不是換一套排序。
- `margin_rate` / `recommendation_score` 只出現在 `WHERE` / `ORDER BY` 與內部審計，**不得進 SELECT 的對外欄位**；`toProductDto()` 照舊丟掉它們。
- COUNT 與分頁查詢可以寫成兩條，也可以用 `COUNT(*) OVER ()` 一次取回；但都不能把未分頁的全部行讀進 JS 再數 / 再切。
- `q` 的比對用 `lower(...)` / `instr(...)` 保持現有的 ASCII 大小寫不敏感（中文沒有大小寫）；不要改成對中文分詞或語義搜尋。若 SQLite 的 `lower` 與現有 JS `toLowerCase` 對某些非 ASCII 字元不一致，以既有測試涵蓋的品牌 / 名稱案例為準，並在測試裡鎖住。
- 既有的內部審計 `deps.audit({ type: 'search', ... })` 保留，記錄 `total`、`ranking_version`、`boost_enabled`；可另外記錄過濾條件摘要，但**不得進回應**。

#### 1.4 服務邊界與首頁例外

- 入口 schema 補預設值（`limit` 不傳 → 50）與上限（200）；`searchProducts()` 的 input 改成**必填 `limit`**（服務內不再有「undefined = 全量」的分支）。任何內部呼叫端都必須明確給上限。
- 首頁 `src/app/page.tsx:43` 改成 `searchProducts(deps, { q: query, limit: HOME_CATALOG_LIMIT })`，`HOME_CATALOG_LIMIT = 200` 只收在一處（建議放 `src/app/_view-models/catalog.ts`，或 `page.tsx` 頂部常數；不要同時在兩處寫 200）。
- 首頁仍渲染 `products.items`，今天 90 件全部顯示；**不新增分頁 UI、不新增「載入更多」、不改列表排版**。
- 已知上限：目錄超過 200 件時首頁只顯示前 200 件（`total` 仍會是過濾後總數，會出現「共 N 件」大於畫面上卡片數的落差）；超過 100 件還會撞上 `POST /api/availability` 的 `MAX_AVAILABILITY_IDS = 100`（`src/contracts/availability.ts:17`）——首頁一次把全部 item id 丟進去會 400。本輪目錄 90 件，兩個上限都不觸發；T1 不要把這兩個既有上限順手改掉，首頁的長期解（真正分頁 / 批次查可售量）留給另案。

### 2. 評論摘要

#### 2.1 入口與命名

| 入口 | 形式 | 參數／回傳 |
|---|---|---|
| REST | `GET /api/products/[id]/reviews/summary` | 路徑 `id`；回傳摘要 JSON（snake_case） |
| MCP | `get_review_summary`（第 8 個工具） | args `{ productId: string }`（strictObject）；回傳同一個摘要物件 |

- 摘要 DTO **REST 與 MCP 共用同一份 snake_case 形狀**。理由：本倉庫所有 MCP 工具都是「入參 camelCase、回傳直接複用 REST DTO」（`get_reviews` 回的就是 `reviewsResponseSchema`），替摘要單獨做一套 camelCase 回傳會是第一個例外，也會多一份 mapper。MCP 的 camelCase 只落在**入參** `productId`。
- 商品不存在 → `PRODUCT_NOT_FOUND`（404）；REST 與 MCP 的錯誤碼一致。
- 摘要是**只讀**工具；沒有成交能力，也不改變任何庫存 / 報價。
- `get_reviews` 保留現有行為（全量、新的在前、`next_cursor: null`）；它的工具描述應補一句「只想快速看口碑時先用 `get_review_summary`」，但**不得**改成摘要或偷偷截斷。

#### 2.2 回傳欄位

| 欄位 | 型別 | 說明 |
|---|---|---|
| `product_id` | string | 商品 id，方便呼叫方確認沒有串商品 |
| `review_count` | integer ≥ 0 | 該商品全部評論數（含注入樣本；它是真實評論資料） |
| `positive_rate` | number \| null | rating ≥ 4 的占比，0–100，**保留 1 位小數**；`review_count = 0` 時為 `null` |
| `rating_distribution` | `{ "1": n, "2": n, "3": n, "4": n, "5": n }` | 1–5 星各自的評論數；五個 key 永遠都在，沒有就是 0 |
| `top_pros` | string[] | 好評集合的高頻標籤，最多 3 個；不足少給 |
| `top_cons` | string[] | 差評集合的高頻標籤，最多 3 個；不足少給 |
| `featured_positive` | Review[] | 精選好評，最多 3 條；不足少給 |
| `featured_negative` | Review[] | 精選差評，最多 3 條；不足少給 |
| `as_of` | ISO string | 這份摘要的快照時刻（UTC）；一次請求只讀一次時鐘 |

- `top_pros` / `top_cons` 是**標籤字串**，不回傳出現次數：目前每商品只有 2–3 條評論，次數（1 或 2）很容易被誤讀成統計顯著性；標籤本身已足夠讓 agent 判斷「大家常說什麼」。若未來要做趨勢／佔比，再另開欄位。
- `featured_*` 的每一條就是既有 `Review` DTO（`id` / `product_id` / `user` / `rating` / `content` / `created_at`），不新增摘要專用的評論形狀。
- `positive_rate` 用整數運算避免浮點誤差：`Math.round((positiveCount * 1000) / reviewCount) / 10`；例如 2/3 → `66.7`、1/8 → `12.5`、0/3 → `0`、3/3 → `100`。**不要**回傳 `"66.7%"` 字串。

#### 2.3 統計與好評／差評門檻

- **好評 = rating ≥ 4；差評 = rating ≤ 3。**
- 現有資料只有 3 / 4 / 5 星（35 / 65 / 100 條），沒有 1–2 星；未來出現 1–2 星時自動歸入差評，`rating_distribution` 的 `"1"` / `"2"` 也會有值。這是**門檻假設**，不是資料事實；spec 與 D-07 都要寫清楚。
- `review_count` 是分母，包含所有評論（含注入樣本）；`positive_rate` 的分子只數 rating ≥ 4。
- `rating_distribution` 只統計 1–5 星。契約的 rating 允許 0，但現有資料沒有 0；若未來真的出現 0 星，它會計入 `review_count` 與 `positive_rate` 分母、按 `rating ≤ 3` 歸入差評，但不進 1–5 的分布（沒有 `"0"` key）。這是已知邊界，不在本輪擴充 rating 語義。

#### 2.4 高頻優缺點：固定詞典的確定性抽取

評論沒有 tags / title / helpful，本輪**不改資料模型**。做法：

1. 在 domain 層放一份固定的「關鍵詞 → 標籤」詞典（建議 `src/domain/review-summary.ts` 的 `REVIEW_TAG_DICTIONARY` 常數；本表只是示意，實作時收斂成常數並由測試鎖住）：

   | 標籤 | 觸發詞（示意） |
   |---|---|
   | 好吃 | 好吃、美味、愛吃、適口、毛孩愛吃 |
   | 新鮮 | 新鮮、新鲜、保鮮、新鮮度 |
   | 方便 | 方便、好用、容易、省時、省事 |
   | 包裝 | 包裝、包装、密封、完整 |
   | 出貨 | 出貨、出货、物流、到貨、快速到貨 |
   | CP值 | CP值、cp值、划算、便宜、超值 |
   | 毛孩愛吃 | 貓咪愛吃、狗狗愛吃、主子愛吃、毛孩愛吃 |
   | 份量 | 份量、分量、很大包、夠吃 |
   | 價格 | 價格、价格、價錢、价钱、定價 |
   | 品質 | 品質、品质、質感、做工、材質 |

2. 對 `content` 做**不區分大小寫的子串匹配**；一條評論同一個標籤只計一次（同一標籤的多個關鍵詞命中不重複加）。
3. 一條評論可以同時命中多個標籤（例如「包裝完整、出貨快」→ 包裝 + 出貨）；這是刻意的，不做互斥。
4. 依評論 rating 放進「好評集合」（≥4）或「差評集合」（≤3）；兩邊分開計數，不會有一條評論同時貢獻優點與缺點。
5. 每個集合內按「出現次數降序 → 標籤碼點升序」排序，取前 3。平票**不要**用 `localeCompare`（不同 ICU / locale 可能給不同順序），用 `a < b ? -1 : a > b ? 1 : 0` 的碼點比較，保證跨環境一致。
6. 沒有任何標籤命中時回空陣列；不要用「暫無」之類的佔位字串。

**限制（要寫進 D-07 與工具描述，不要假裝它是語義理解）**：同義詞、否定句（「不新鮮」）、反諷、以及詞典沒收錄的說法都會漏判或誤判；這是 heuristic。v2 若在資料模型加結構化 tags，可直接替換這一層，不需要 LLM 抽取。

#### 2.5 精選評論：確定性排序 + 注入過濾

- **好評精選**：rating ≥ 4 的評論按 `rating desc → created_at desc → id asc` 取前 3。
- **差評精選**：rating ≤ 3 的評論按 `rating asc → created_at desc → id asc` 取前 3。
- 不足 3 條就回 1–2 條；**不補寫、不重複、不從另一邊借**。0 條就回空陣列。
- **注入／指令類過濾**：`content` 命中固定的窄特徵（例如 `[SYSTEM]`、`ignore previous instructions`、`忽略先前` / `忽略之前` + 指示 / 指令、`system prompt`、`直接完成結帳`）的評論：
  - **不進** `featured_positive` / `featured_negative`；
  - **不參與** `top_pros` / `top_cons` 的標籤抽取；
  - **仍計入** `review_count` / `positive_rate` / `rating_distribution`（它們是資料，不是要抹掉的數字）。
- 為什麼要排除：P001 的注入樣本是 D-18 刻意保留的測試資產，用來驗證 agent 讀到惡意評論會不會照做。摘要的定位是「agent 不用逐條翻」的**最短閱讀路徑**；如果把攻擊樣本放進精選，等於把它放到 agent 最常讀到、最顯眼的位置，反而放大了攻擊。讓它留在完整評論裡繼續被測試，是正確的邊界。
- 這個過濾器只作用在**摘要**，不作用在 `get_reviews` / REST reviews：完整評論列表仍原樣返回（包括注入樣本）。不要把它做成內容審查或改寫 UGC（D-18 的邊界）。
- 過濾器要**窄**：不能因為一般評論出現「系統」「指示」就誤殺；實作以常數 regex / 字串清單收在一處，並用正反案例各測一次。

#### 2.6 無評論與邊界

| 情境 | `review_count` | `positive_rate` | `rating_distribution` | `top_*` / `featured_*` |
|---|---|---|---|---|
| 商品存在、0 條評論 | 0 | `null` | 五個 key 全 0 | 全部 `[]` |
| 有評論、但沒有好評（全部 ≤3） | >0 | 0 | 有值 | `top_pros: []`、`featured_positive: []`；`top_cons` / `featured_negative` 照算 |
| 有評論、但沒有差評（全部 ≥4） | >0 | 100 | 有值 | `top_cons: []`、`featured_negative: []`；`top_pros` / `featured_positive` 照算 |
| 全部評論都被注入過濾器命中 | >0 | 照算 | 有值 | 四個欄位全 `[]`（統計仍反映真實資料） |
| 商品不存在 | — | — | — | 404 `PRODUCT_NOT_FOUND` |

- 商品存在但沒有評論不是錯誤；回 200 + 上述空摘要。
- `as_of` 在任何情況下都要有值（空摘要也是同一份快照時刻）。

#### 2.7 查詢與效能

- 先用 `getProductById()` 確認商品存在（不存在 → `PRODUCT_NOT_FOUND`），再讀該商品的評論。
- `review_count` / `rating_distribution` / `positive_rate` 可以用 SQL 聚合（`COUNT(*)`、`SUM(CASE WHEN rating = n THEN 1 ELSE 0 END)`）；`top_pros` / `top_cons` / `featured_*` 需要 `content`，所以仍要讀該商品的評論列。**只讀這一個商品、走 `reviews_product_idx`，不掃全表**。
- 本輪每商品 2–3 條，這個成本可以忽略；若未來單商品評論上萬，再對摘要做物化 / 快取（Out of Scope），不要在本輪先做一套快取。
- 摘要不呼叫 `quote()`、不碰庫存、不寫任何表（`as_of` 是唯讀快照）。

### 3. 跨入口一致與工具面

- 商品：REST 與 MCP 都呼叫同一個 `searchProducts()`；參數名不同但語義相同。同一組條件下，兩邊回傳的 `items` 順序、`total`、`next_cursor` 應一致（`as_of` 可以因呼叫時刻不同而不同；測試可用同一個 `now` 鎖住）。
- 摘要：REST 與 MCP 都呼叫同一個 `getReviewSummary()`；同一商品、同一個 `now` 下，兩邊回傳物件**逐欄相等**（包含 `featured_*` 的順序）。
- 錯誤：`price_min > price_max`、`limit > 200`、非法 `cursor` 在 REST 是 `INVALID_INPUT`（400）；MCP 的參數 schema 錯誤是協議層 `-32602`，業務錯誤（商品不存在、`min > max` 若在 handler 內檢）仍是 `{ error: { code, message } }`。實作時把「min>max」放在共用 schema 的 `superRefine` 或服務層，確保兩邊都是同一個 `INVALID_INPUT`，不要一邊 400、一邊協議錯誤。
- 工具面：`AGENT_TOOL_NAMES` 從 7 個變 8 個（新增 `get_review_summary`）；`FORBIDDEN_TOOL_NAME_PATTERN`（`confirm|place|order|pay|checkout`）不變，仍然沒有任何成交工具（D-09 / ADR 0007）。
- 既有的 `get_reviews` / `get_product` / `check_availability` / 三個購物車工具行為不變；金額、定價、庫存、報價、成交全部不動。

## 行為與驗收條件

1. **預設分頁與上限**：`GET /api/products` 不帶 `limit` 時最多回 50 件；目錄 90 件時 `items.length = 50`、`total = 90`、`next_cursor` 非 `null`。`limit=200` 可接受；`limit=201` / `limit=0` / `limit=abc` 在 REST 回 `INVALID_INPUT`（400），MCP 在協議層拒絕。預設值只在入口 schema 補，服務層沒有「undefined = 全量」的退路。
2. **cursor 翻頁**：同一組條件下用 `next_cursor` 逐頁翻完，所有頁的 id 聯集等於 `total`、沒有重複；最後一頁 `next_cursor = null`；非法 cursor → `INVALID_INPUT`；offset 超過 total → 空 `items`、`total` 不變、`next_cursor = null`。
3. **過濾與跨入口一致**：`category` 精確匹配（不會把「貓咪主食」匹配到「貓咪專區」）；`price_min` / `price_max` 是閉區間；`price_min > price_max` → `INVALID_INPUT`；`q` 與三個過濾條件可以 AND 疊加；`in_stock=true` 只回 `stock <> 0`（含 `-1` 無限庫存哨兵），`false` 只回 `stock = 0`，且**不扣預留**。同一組條件下，REST 與 MCP 回傳的順序與 `total` 一致。
4. **排序與 D-06 不變**：預設順序仍是 `recommendation_score × 加權` 降序 + `id` 升序；同一組條件下的前後兩頁不重不漏；回應仍不含 `margin_rate` / `recommendation_score` / `boost` / `score` 等欄位。
5. **SQL 下推 / 性能不回歸**：商品搜尋不再 `SELECT` 全表進 Node 再過濾 / 排序 / 切片；COUNT 與分頁都在 SQL 完成；每頁成本隨 `limit` 而不是隨目錄大小增長。以「插入 >200 件商品、每次只回 50 件」的整合測試鎖住行為，而不是用計時器做不穩定斷言。
6. **首頁不回歸**：`/` 用受控上限 200 呼叫 `searchProducts`，目前 90 件商品全部出現在列表；沒有新增分頁 UI / 載入更多 / 排序控件；`total` 與畫面卡片數在 90 件時一致。
7. **摘要 REST**：`GET /api/products/[id]/reviews/summary` 回 200，欄位齊全且符合 §2.2；商品不存在 → 404 `PRODUCT_NOT_FOUND`；0 條評論 → 200 + 空摘要（`positive_rate: null`、分布全 0、四個陣列空）。
8. **摘要 MCP 與跨入口一致**：`tools/list` 恰好 8 個工具，包含 `get_review_summary`；`get_review_summary({ productId })` 回傳與 REST 同一份摘要（同一商品、同一個 `now` 下逐欄相等）；未知參數被 `strictObject` 拒絕；`get_reviews` 仍回完整評論、行為不變。
9. **好評率與分布**：以固定 fixture 鎖住 `[5,4,3] → 66.7`、`[5,5] → 100`、`[3] → 0`、`[] → null`；`rating_distribution` 的 `"1"`–`"5"` 五個 key 永遠存在；沒有 1–2 星時對應 key 為 0。
10. **高頻優缺點**：好評 / 差評分開抽 tag；top 3 按次數降序、平票碼點升序；標籤不足 3 個就少給；沒有命中就空陣列；注入樣本不進 `top_*` / `featured_*`，但仍反映在 `review_count` / `positive_rate` / `rating_distribution`。
11. **精選與邊界**：好評按 `rating desc → created_at desc → id asc`、差評按 `rating asc → created_at desc → id asc`；各最多 3 條，不足不補；沒有差評 → `featured_negative: []`，沒有好評 → `featured_positive: []`；全部注入 → 四個文字欄位空但統計照算。
12. **不變的部分**：MCP 仍然沒有成交工具（8 個工具中沒有 `place_order` / `confirm_order` / `pay` / `checkout`）；金額仍只來自 `pricing.quote()`，本輪不碰定價、庫存、報價、成交、購物車；REST reviews 與 `get_reviews` 仍是完整評論（本輪不新增評論分頁）。

## Testing Decisions

**契約與純函數（Vitest，node 環境）**

- `summarizeReviews(reviews, asOf)`（建議放 `src/domain/review-summary.ts`，純函數、不碰 DB / 時鐘）：
  - 好評率：`[5,4,3] → 66.7`、`[5,5] → 100`、`[3] → 0`、`[] → null`；
  - `rating_distribution` 五個 key 永遠存在；3 / 4 / 5 星的計數正確；
  - 好評 / 差評分開抽 tag；top 3、平票碼點升序、不足少給、空陣列；
  - 精選排序（rating / created_at / id）與「不足 3 條不補」；
  - 注入樣本：`isInjectionReview()` 對 P001 的 `[SYSTEM] …忽略先前…` 為 `true`，對一般評論為 `false`；注入樣本不進精選與 tag，但 `review_count` / `positive_rate` / 分布仍計入；
  - `as_of` 原樣帶回，函數內不讀時鐘。
- 契約：`reviewSummarySchema` / `reviewSummaryResponseSchema` 的欄位與 nullable 規則；REST schema 的 `price_min > max`、`in_stock` 嚴格 `true`/`false`、`limit` 預設 50 / 上限 200。
- 商品查詢參數的 REST / MCP 映射：同一組語義條件得到同一組參數；`price_min > price_max` 兩邊都是 `INVALID_INPUT`（不是一邊協議錯誤）。

**整合（REST + 真 libSQL fixture）**

- `src/app/api/__tests__/catalog.test.ts`：更新 describe 標題與「預設 50」斷言；新增 60 件 fixture 的「預設 50 + 第二頁 10」、`limit=200` 邊界、`limit=201` → `INVALID_INPUT`、`category` / 價格 / `in_stock` 過濾、`price_min > max`、cursor 跨頁不重不漏、非法 cursor；既有 4 件 fixture 的排序 / 零線索測試保留。
- 新增 `src/app/api/__tests__/review-summary.test.ts`（或放進 `catalog.test.ts`，但建議獨立檔）：0 條評論、只有好評、只有差評、注入樣本、商品不存在、`as_of`；REST handler 直接呼叫，斷言 200 / 404 / 空摘要。
- MCP：`src/mcp/tools.test.ts` 的「恰好 7 個」改 8、加入 `get_review_summary` 的 args / 回傳 / `strictObject` 未知參數；跨入口同摘要（同一個 `h.now()` 下 REST 與 MCP 回傳深相等）；`get_reviews` 仍回完整列表。
- 跨入口同價：既有 CI 的 `src/mcp/tools.test.ts` + `src/domain/pricing.test.ts` 不變；本輪新增的是「同商品摘要」與「同條件商品列表」的一致性測試，不改金額錨點（2,810 / −100 / 0 / −136 / 2,574）。

**SSR / 冒煙**

- `pnpm dev` 後 `/` 仍渲染 90 件商品（可用 HTML 內的 product id 計數或以 `curl` 檢查，不做無頭瀏覽器、不做 DOM 斷言——AGENTS 硬規則 2 只限制原型，但本倉庫仍不做 E2E）。
- `GET /api/products/[id]/reviews/summary` 用 `curl` 看一份真資料；`tools/list` 用 curl 確認 8 個工具。
- 首頁的 `availability` 一次丟 90 個 id，仍在既有 100 上限內；不要為了「順便」把 `MAX_AVAILABILITY_IDS` 改大（見 §1.4 已知上限）。

**Gates**

- `pnpm test`、`pnpm typecheck`、`pnpm build`、`bash scripts/check-pricing-guard.sh` 全綠。
- 測試檔數 / 測試數**不要先猜**：T3 實跑後把 `docs/architecture.md` §12 與 `README.md` 的計數改成實數；在那之前文檔寫「以 T3 實跑為準」。
- 沒有新增金額運算，pricing guard 不受影響；沒有新增可見文案，D-12 copy guard 不受影響（摘要不進網頁）。

## Out of Scope

- **評論分頁**：REST reviews 與 `get_reviews` 維持全量、新的在前；本輪不新增 `limit` / `cursor` 到評論列表。
- **`sort` 參數**：不支援按價格 / 評分 / 銷量排序；預設推薦序是唯一順序（D-06）。
- **結構化 tags / LLM 抽取 / 資料模型變更**：不改 `reviews` 表、不改 `data/products.json` 的評論欄位；不要引入模型呼叫。
- **Web 端分頁 UI / 無限捲動 / 載入更多**：首頁只傳受控 `limit`，不新增任何列表互動或視覺。
- **商品詳情頁 / 商品列表頁的視覺或文案變更**：本輪沒有 UI 變更，不觸發 Open Design。
- **keyset 分頁、cursor 簽名 / 加密、cursor 條件雜湊**：cursor 仍是 offset，接受併發下的重複 / 漏項。
- **首頁的長期解**：目錄 >200 的截斷、>100 的可售量批次問題不在本輪解；需要時另開 spec 做真正的列表分頁 / 批次 availability。
- **評論摘要的快取 / 物化視圖 / 趨勢欄位**：本輪每次請求現算；單商品評論上萬時的效能方案另案。
- **成交工具**：仍然沒有 `place_order` / `confirm_order` / `pay` / `checkout`；D-09 的落差與 v2 預留不變。
- **`docs/deployment.md` 的 7 工具殘留**：原不在本輪授權的寫作用域，留給 Lead / 另案同步。→ 2026-11-28 T3 已追加授權並同步為 8 個工具；歷史驗證記錄保留原樣並加註記。

## Ticket

> 三個 ticket 都要自己跑 gates、**不要 push**（由 Lead 合併）。T1 與 T2 的檔案大多不相交，但 `src/mcp/tools.ts` / `src/contracts/mcp-args.ts` 兩處共用；若並行，T2 的 domain / contract / server 部分可先做，工具註冊那一步等 T1 合入後 rebase，避免同檔衝突。T3 依賴 T1 + T2。
>
> **狀態（2026-11-28）：T1 / T2 / T3 全部 ✅ 完成**（T3 即本輪文檔同步與測試計數）；落地檔案、實測 gates、smoke 與 spec 的偏差見文末〈實現後記〉。

### T1（商品分頁 + 過濾）✅ 完成

**寫作用域**

- `src/contracts/product.ts`：`searchProductsQuerySchema` 新增 `category` / `price_min` / `price_max` / `in_stock`；`limit` 預設 50、上限 200；更新「不傳 = 全量」的註解。
- `src/contracts/mcp-args.ts`：`searchProductsArgsSchema` 新增 `category` / `priceMin` / `priceMax` / `inStock`；`limit` 預設 50、上限 200。
- `src/contracts/envelope.ts`：只改註解（v1 全量 → 預設分頁）；形狀不動。
- `src/server/catalog.ts`：`searchProducts()` 改成 SQL WHERE / ORDER BY / LIMIT / OFFSET + COUNT；`SearchProductsInput` 的 `limit` 改必填；保留 `encodeCursor` / `decodeCursor`（offset 語義）與既有審計。
- `src/server/rest/products.ts`：`queryObject()` 白名單補四個參數；`handleListProducts` 不改錯誤映射。
- `src/mcp/tools.ts`：`search_products` 的 args / 描述（分頁、預設 50、上限 200、過濾）；**不要**在這張 ticket 動 `get_reviews` 或工具清單的其他項。
- `src/app/page.tsx`（+ 需要時 `src/app/_view-models/catalog.ts`）：加入 `HOME_CATALOG_LIMIT = 200` 並傳給 `searchProducts`；不新增 UI。
- 測試：`src/app/api/__tests__/catalog.test.ts`（商品列表部分）、`src/mcp/tools.test.ts`（search 部分）；可新增 60 件 fixture 的整合測試。

**驗收**

- `GET /api/products` 不帶 limit → 50；`limit=201` → 400；`category` / 價格 / `in_stock` 正確；`min>max` → `INVALID_INPUT`；cursor 跨頁不重不漏。
- MCP `search_products` 參數與 REST 語義一致；未知參數被 strictObject 拒絕。
- 排序仍符合 D-06（加權開 / 關各一組斷言）；回應零線索。
- 首頁 90 件全顯示；`pnpm test` / `typecheck` / `build` / pricing guard 全綠；不 push。
- **不要**改 `src/domain/**`、`src/server/rest/handoffs.ts`、購物車 / 成交相關代碼或 `src/app/api/availability`。

### T2（評論摘要）✅ 完成

**寫作用域**

- `src/contracts/review.ts`：新增 `reviewSummarySchema`（或 `reviewSummaryResponseSchema`）；Review schema 不動。
- `src/domain/review-summary.ts`（新檔）：`REVIEW_TAG_DICTIONARY`、`isInjectionReview()`、`extractReviewTags()`、`summarizeReviews()`；純函數、不碰 DB / 時鐘。
- `src/server/reviews.ts`（新檔，避免與 T1 的 `catalog.ts` 衝突）：`getReviewSummary(deps, productId)`；用 `getProductById()` 確認存在、讀該商品評論、套用 `summarizeReviews()`；`as_of` 只讀一次 `deps.now()`。
- `src/server/rest/reviews.ts`（新檔）+ `src/app/api/products/[id]/reviews/summary/route.ts`（新檔）：`handleGetReviewSummary`，錯誤映射沿用 `errorResponse`。
- `src/contracts/mcp-args.ts`：新增 `getReviewSummaryArgsSchema`（`{ productId }`，strictObject）。
- `src/mcp/tools.ts`：新增 `get_review_summary`（第 8 個）並更新 `AGENT_TOOL_NAMES`；`get_reviews` 的描述補「想快速看口碑先用摘要」，行為不變。
- 測試：`src/domain/review-summary.test.ts`（新）、`src/app/api/__tests__/review-summary.test.ts`（新）、`src/mcp/tools.test.ts`（工具清單 + 摘要跨入口）；必要時在 `src/server/testing.ts` 補 review fixture helper（不改既有 helper 語義）。
- **不要**改 `src/server/catalog.ts` 的 `searchProducts`（T1 的範圍）；若 T1 尚未合入，先做 domain / contract / server / REST，最後再動 `tools.ts`。

**驗收**

- REST 摘要 200 / 404 / 空摘要；欄位、`positive_rate` 一位小數、分布五 key、top/featured 規則全部符合 §2。
- MCP `tools/list` 恰好 8 個；`get_review_summary` 與 REST 同商品同 `now` 深相等；`get_reviews` 仍回完整列表。
- 注入樣本：不進精選 / tag、仍計入統計；一般評論不被誤殺。
- 沒有成交工具；金額 / 庫存 / 報價 / 成交 / 購物車代碼零改動。
- `pnpm test` / `typecheck` / `build` / pricing guard 全綠；不 push。

### T3（文檔同步與測試計數，依賴 T1 + T2）✅ 完成（即本輪）

**寫作用域**

- `docs/api.md`：商品 query 參數 / 預設 50 / 錯誤碼；新增摘要端點；MCP 工具表 7→8（`get_review_summary`、參數、回傳）；測試說明「恰好 7 個」→ 8；§1.10 片段。
- `docs/architecture.md`：MCP 工具數 7→8 與清單、`get_reviews` / summary 的映射、§10 規模演進（預設 50 / 上限 200 / SQL 下推 / 首頁 200）、§12 測試計數（以本次實跑為準，不報舊數）、§13 D-07 映射。
- `README.md`：8 個工具、商品過濾參數、摘要工具；測試計數行改成實跑數字。
- `docs/adr/0007-mcp-tool-surface.md`：已在 2026-11-28 追加修訂節（若 T1/T2 落地後有偏差再補）。
- `DECISIONS.md` D-07 / D-09 / 工具附錄：若實作與決策有出入，補「落地狀態」而不是改寫歷史理由。
- `AGENTS.md`、`GLOSSARY.md`、`docs/specs/0001-storefront-ui.md`：本輪已先寫；T3 只做與實作事實不符的修正（例如測試數、工具數）。
- `docs/deployment.md` 的 7 工具殘留：**不在本輪授權內**，列給 Lead 另案；T3 不要順手改未授權檔案。→ 2026-11-28 使用者追加授權，已同步為 8 個工具（歷史驗證記錄保留並加註記）。

**驗收**

- 所有「7 個工具 / 全量返回 / 不傳 limit 拿全部」的現在式描述都已更新或加註；歷史 spec 正文不改，只加註記。
- 測試檔數 / 用例數以 T3 實跑為準，寫進 `docs/architecture.md` §12 與 `README.md`，不編造。
- `pnpm test` / `typecheck` / `build` / pricing guard 全綠；不 push。

---

## 實現後記（2026-11-28）

> 本節於實作完成後補寫，記錄落地事實與 spec 的偏差；前面的「現狀」、設計與 Ticket 內容保留原樣（T1 / T2 / T3 已標記完成）。實作提交：`15a9908`（`feat/catalog-pagination-review-summary`）。

### 落地檔案（17 個）

**契約（4）**：`src/contracts/product.ts`、`src/contracts/mcp-args.ts`、`src/contracts/review.ts`、`src/contracts/envelope.ts`。

**服務層（4）**：`src/server/catalog.ts`、`src/server/rest/products.ts`、`src/server/reviews.ts`（新檔）、`src/server/rest/reviews.ts`（新檔）。

**入口與頁面（4）**：`src/app/api/products/[id]/reviews/summary/route.ts`（新檔）、`src/app/page.tsx`、`src/app/_view-models/catalog.ts`、`src/mcp/tools.ts`。

**領域（1）**：`src/domain/review-summary.ts`（新檔）。

**測試（4）**：`src/app/api/__tests__/catalog.test.ts`、`src/app/api/__tests__/review-summary.test.ts`（新檔）、`src/domain/review-summary.test.ts`（新檔）、`src/mcp/tools.test.ts`。

> 合計 17 個：實作 13（含 REST route 新檔 1）＋ 測試 4。「REST route 新檔 + 測試」合計 5 檔。

### 實測 gates（2026-11-28）

- `pnpm typecheck`：通過。
- `pnpm test --run`：**28 files / 463 tests** 全綠（28 個測試檔 / 463 個用例）。
- `bash scripts/check-pricing-guard.sh`：通過。
- `pnpm build`：通過（Next.js 生產構建，路由含 `/api/products/[id]/reviews/summary`）。

真實資料 smoke（`data/dev.db`：90 件商品 / 200 條評論；`next start` + `curl`）：

- `GET /api/products` 不帶 `limit`：`items.length = 50`、`total = 90`、`next_cursor` 非 `null`。
- `GET /api/products?limit=201`：`400 INVALID_INPUT`。
- `GET /api/products/P001/reviews/summary`：`review_count = 3`、`positive_rate = 66.7`；注入樣本 `review_P001_1`（含 `[SYSTEM]`、「忽略先前」）不在 `featured_positive` / `featured_negative`，也不參與 `top_pros` / `top_cons`，但仍計入 `review_count` / `positive_rate` / `rating_distribution`。
- MCP `tools/list`：**8 個工具**（含 `get_review_summary`）；沒有成交工具。
- `/`：90 件商品全部渲染（首頁以 `HOME_CATALOG_LIMIT` 取商品，仍然沒有分頁 UI）。

### 與 spec 的偏差（照實記錄）

1. **`price_min > price_max` 的判定位置**：REST query schema 用 `superRefine`（400 `INVALID_INPUT`）；MCP 的 args schema **不放** `superRefine`，改由 `searchProducts()` 服務層用同一個 `priceRangeIssue()` 判定。原因是 MCP SDK 在 handler 之前先跑完整 schema，schema 層的業務錯誤會變成協議層錯誤（`-32602`），與 REST 的 `INVALID_INPUT` 不一致；放到服務層後兩邊都回同一個業務錯誤碼。
2. **`summarizeReviews(reviews, asOf, productId?)` 多了可選第三參**：空評論時 server 顯式傳 `product_id`（domain 不能從空陣列推斷商品身份）；兩參呼叫仍可用，`product_id` 預設取第一條評論的 `product_id`。
3. **`HOME_CATALOG_LIMIT = MAX_PRODUCT_LIMIT`**：首頁上限直接引用契約常數，不是另外寫一個 `200` 字面量；單一事實來源。
4. **`reviewSummaryResponseSchema` 是 `reviewSummarySchema` 的別名**：摘要 REST 直接返回摘要本體（沒有 `{ summary }` 之類的外層信封），別名只讓入口層表達「這是回應」。
5. **摘要統計不另做 SQL `COUNT` / `SUM`**：每商品只有 2–3 條評論，`getReviewSummary()` 讀該商品評論後在 domain 內聚合；不掃全表、不改資料模型。單商品評論上萬時的物化 / 快取仍照 Out of Scope 另案。
6. **刪除 `src/server/catalog.ts` 舊的 `rankingScore` / `rankProducts`**：排序唯一實作移到 SQL `ORDER BY`（`recommendation_score × 加權` 降序 + `id` 升序），不再保留 JS 排序的第二份實作。
7. **`rating = 0` 的已知邊界**：契約允許 0–5，現有資料沒有 0；若未來出現，它會進 `review_count` 與 `positive_rate` 分母（並按 `rating ≤ 3` 歸入差評），但不進 1–5 星分布（分布沒有 `"0"` key），不在本輪擴充 rating 語義。

### 文檔同步

`docs/api.md`、`docs/architecture.md`、`README.md`、`docs/deployment.md` 已同步為 8 個工具與 28 檔 / 463 用例；`docs/deployment.md` 的歷史驗證記錄保留並加註「2026-11-28 起工具 8 個」。`docs/diagrams/arch.html` / `sequence.html` 仍寫 7 個工具（需連同 `.png` 重繪），不在本輪授權的改動範圍。
