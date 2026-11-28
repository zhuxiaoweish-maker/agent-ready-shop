# 应用架构

> 状态：已实现的部分与代码一致；测试为 **28 个测试文件 / 463 个用例**（2026-11-28 实跑，全绿）。标 🔲 的是尚未落地。
> D-07 v2（spec 0009）的商品分页 / 过滤与评论摘要已于 2026-11-28 落地（提交 `15a9908`）；落地文件、实测 gates 与 spec 的偏差见 spec 0009〈實現後記〉。
> 相关决策：`DECISIONS.md`、`docs/adr/`、接口清单 `docs/api.md`、术语 `GLOSSARY.md`。

## 1. 一句话

一个 Next.js 工程，四层向下依赖：**入口层（网页 / REST / MCP）→ 用例层 → 领域层 → 数据层**。领域层不碰 IO，入口层不含业务规则，价格与库存因此只有一份实现。

```
             ┌─────────────────────────────────────────────┐
   人 ──────▶│  app/  网页页面（React Server Components）   │
             │  app/api/**   REST Route Handlers            │
   AI 助理 ─▶│  app/api/mcp  MCP Streamable HTTP            │
             └───────────────┬─────────────────────────────┘
                             │  只允许向下调用
             ┌───────────────▼─────────────────────────────┐
             │  server/  用例层：catalog · carts · quotes   │
             │           handoff · availability · dto       │
             └───────────────┬─────────────────────────────┘
             ┌───────────────▼─────────────────────────────┐
             │  domain/  纯规则：pricing · inventory        │
             │           review-summary · cart-service      │
             └───────────────┬─────────────────────────────┘
             ┌───────────────▼─────────────────────────────┐
             │  db/  Drizzle schema + libSQL client + seed   │
             └─────────────────────────────────────────────┘
     contracts/  跨层 DTO（zod）—— 上面每一层都可以引用，本身不引用任何层
```

## 2. 分层规则（可执行，不是口号）

| 层 | 可以做 | **不可以做** |
|---|---|---|
| `app/` | 解析请求、校验 schema、调 server、渲染页面 | 算金额、读数据库、判断库存 |
| `server/` | 编排用例、DTO 映射、错误码映射 | 定义「95 折」「免运门槛」这类商业常量 |
| `domain/` | 纯函数、不变量、事务边界（cart-service） | import server/db、读时钟以外的环境、发网络请求 |
| `db/` | schema、迁移、连接、种子 | 业务判断 |
| `contracts/` | zod schema 与类型 | 引用任何其他层的实现 |

三条已经写成事实的护栏：

- **定价常量守卫**：`scripts/check-pricing-guard.sh` 扫全仓库，`0.95 / 95/100 / 990 / 1000` 只许出现在 `src/domain/pricing.ts`，否则 CI 红。
- **工具清单断言**：MCP 用真 SDK 列工具，名字必须恰好是那 8 个，`confirm|place|order|pay|checkout` 命中即失败。
- **渠道不可自报**：`channel` 是入口常量（REST=`web`、MCP=`agent`），请求体里出现就 400；工具 schema 里根本没有这个参数。

## 3. 两个入口，一条链路

| MCP 工具（agent） | 用例（server） | REST（web） |
|---|---|---|
| `search_products`（分页 + 过滤） | `catalog.search` | `GET /api/products` |
| `get_product` | `catalog.get` | `GET /api/products/[id]` |
| `check_availability` | `availability.batch` | `POST /api/availability` |
| `get_reviews` | `catalog.reviews` | `GET /api/products/[id]/reviews` |
| `get_review_summary` | `reviews.summary`（`domain/review-summary` 纯函数） | `GET /api/products/[id]/reviews/summary` |
| `create_cart` + `idempotencyKey` | `carts.create`（立即 24h 硬预留） | `POST /api/carts` + `Idempotency-Key` |
| `get_cart` | `carts.get` + 重新报价 | `GET /api/carts/[id]` |
| `update_cart` | `cart-update` | `PATCH /api/carts/[id]` |
| —（刻意不存在） | `handoff.confirm` | `POST /api/handoffs/[token]/confirm` |
| —（刻意不存在） | `handoff.cancel` | `POST /api/handoffs/[token]/cancel` |

**成交动作只存在于 REST 一侧**，且要求 `recipient` + 同源校验（`Origin` / `Sec-Fetch-Site`）。AI 助理能把事情办到「车建好、库存留住、链接给出」，最后一下由人点。这是 ADR 0007 的接口级表达。

商品搜索的两个入口共用 `src/server/catalog.ts` 的 `searchProducts()`：REST 的 `q` / `category` / `price_min` / `price_max` / `in_stock` / `limit` / `cursor` 与 MCP 的 `q` / `category` / `priceMin` / `priceMax` / `inStock` / `limit` / `cursor` 一一对应，默认 `limit=50`、上限 200；过滤与排序下推 SQL，`total` 是过滤后总数。评论摘要的两个入口共用 `GET /api/products/[id]/reviews/summary` / `get_review_summary` 与同一份 DTO；`get_reviews` 仍是完整评论。

## 4. 状态机

```
Cart:        open ──confirm──▶ converted
              └──TTL/取消────▶ void

Reservation: active(expires_at) ──confirm──▶ consumed (consumed_at)
              └──expires_at <= now──────▶ 失效（不删行，惰性判定）

Quote:       fresh(expires_at = as_of + 30min) ──▶ expired（confirm 时校验，过期返回 QUOTE_EXPIRED）

Order:       confirmed ──▶ cancelled（30 分钟内无损取消，库存回池）

Handoff Link: 永久可达（ADR 0003）：`/c/<token>` 永不 404
              待确认 / 已失效（空车 / 作废）→ `/c/<token>` 渲染
              已成交 → 3xx 到 `/c/<token>/receipt`（同一 token 的收据页，D-28）
```

## 5. 数据模型（9 张表）

```
products ──1:n── reviews
   │
   └──1:n── cart_items ──n:1── carts ──1:n── reservations
                                  │              │
                                  │              └──n:1── products
                                  └──1:n── quotes
                                  └──1:1── orders ──1:n── order_items
```

| 表 | 关键字段与约束 |
|---|---|
| `products` | `image_url` 为商品主图（远程 https 或 `/products/...`；`null` = 无图，页面保留占位）；`stock = -1` 表示无限库存；`price = 0` 表示暂未开售（上层拦截） |
| `reviews` | 自然唯一键，重复灌种子不产生重复 |
| `carts` | `handoff_token UNIQUE`、`idempotency_key UNIQUE`、`state` |
| `cart_items` | `UNIQUE(cart_id, product_id)` |
| `reservations` | `expires_at`、`ttl_policy`、`consumed_at`；索引 `(product_id, expires_at)` |
| `quotes` | 五段金额快照 + `as_of` + `expires_at` |
| `orders` | 五列金额快照、`created_channel` + `checkout_channel`、`cancel_deadline` |
| `order_items` | 名称、单价与图片**快照**（`image_snapshot TEXT`，D-21；历史订单为 `NULL`，收据退回占位），之后改商品价格 / 换图不影响历史订单 |
| `rate_limit_counters` | 网页写入口限流的固定窗口计数：`client_key`（含 `cart_create` / `cart_update` 前缀）+ `window_kind` + `window_start` 为主键，`expires_at` 惰性清理；与业务表无外键 |

时间统一存 epoch ms；`review.created_at` 为日期字符串，按 UTC 零点解析，避免机器时区漂移。

`rate_limit_counters` 是独立的护栏表，不参与上面的商品—购物车—订单关系图。

## 6. 一致性与并发

- **可售量 = 实库存 − Σ(未过期预留)**：纯函数 `availableQty`，`expires_at <= now` 的预留不计入，过期不需要后台清扫（惰性自愈）。
- **事务**：建车与转单都跑在 `BEGIN IMMEDIATE` 事务里（libSQL 本地默认 write 模式），保证「检查 + 写入」不被插入。
- **幂等**：`carts.idempotency_key` 唯一约束兜底；重复建车返回同一车、不重复预留；`confirm` 重复调用返回同一订单、不重复扣库存。
- **超卖**：事务内二次校验可售量；并发测试证明「最多一个预留成功」，但**只证明串行化事务下的正确性**，不证明远端 Turso 的分布式语义——线上还需要条件更新或分布式锁，这一条已写进风险清单。
- **限流计数**：网页建车与改车各自在同一个 `BEGIN IMMEDIATE` 事务里对分钟/小时两个固定窗口计数并判定，两个入口分桶互不占用；计数落库，多实例共享（见 `src/server/rate-limit.ts`）。
- **空购物车**是唯一不套运费规则的例外（否则会给空车加 100 元运费）。

金额符号约定（全系统一致）：

```
subtotal = thresholdDiscount + shipping + agentDiscount + total
其中 shipping 以负数记账（-100 = 向顾客收 100），展示层取 -shipping
```

## 7. 页面与路由

| 路由 | 内容 | 状态 |
|---|---|---|
| `/` | 商品列表（URL 搜索、2 列 / 4 列网格；排序由服务端决定，页面无排序控件；首页以受控 `limit=200` 取商品，当前 90 件全显示，**无分页 UI**，D-07 v2） | ✅ |
| `/p/[id]` | 详情：规格、可售量 + `as_of`、全部评论、加入購物車 | ✅ |
| `/c/[token]` | 购物车页三态（核对 / 空车 / 已作废）：核对金额、零个资；review 态可改数量；成交后 3xx 到收据页（D-28） | ✅ |
| `/c/[token]/receipt` | 收据页：订单编号 + 成交快照（商品行带下单快照图、收件信息为掩码地址卡）+ 30 分钟窗口内可取消；没有 order 时 3xx 回 `/c/[token]`，token 不存在 404 | ✅ |
| `/c/[token]/checkout` | 下单页：無返回連結（返回靠頁頭購物車 icon，D-26）+ 收货地址卡（本机地址簿切换 / 管理，D-23；地址输入只在管理 sheet，无手动填写，D-24）+ 商品明细常显带图 + 金额摘要 + 確認付款；车不可成交时重定向回购物车页 | ✅ |
| `/api/**` | REST + MCP（含建车 / 改车限流、改车 web-only、取消端点） | ✅ |

交接链路拆成两步（D-11）：核对要慢、成交要快，不放在同一页；个资只出现在 `/checkout`，永久链接承诺仍只挂在 `/c/[token]` 上。成交后的收据独立在 `/c/[token]/receipt`，`/c/[token]` 成交后 3xx 到它（D-28）；两条 URL 用同一个 token，永久可达性不变。地址簿只存在浏览器（D-23）：不新增服务端表或接口，只有被选中的那条 Recipient 随 confirm 提交；自 D-24 起页面不再揭露存储位置、也不再提供「改為手動填寫」退路，存储不可用时地址簿留在内存（不挡成交），远端化/跨装置同步暂缓。

頁頭動作區（spec 0005 / D-25）：所有頁面共用 `src/app/_components/store-shell.tsx` 的 header；右側是 `header-cart` 客戶端島——document 頁由 server 傳已知 token + 總件數，default 頁由島在掛載後讀 `sessionStorage` 並 `GET /api/handoffs/<token>` 解析，另監聽加購成功事件 `shepherd:cart-changed`。角標與頁面「共 N 件」同源，口徑是總件數（Σ quantity，唯一實作 `src/app/_view-models/cart-count.ts`）；0 件時不可點、無角標；會員 icon 是刻意佔位（無功能、無路由）。視覺唯一來源 `docs/prototypes/header-actions/header-actions.html`；document 頁刻意不放搜尋。

页面实现约定：读数据用 Server Component 直接调 `server/`，状态判定与文案收在 `src/app/_view-models/` 的纯函数里；写操作共四处，全部由客户端岛调用既有 REST 端点——建车/并车（详情页，建车 + 既有 web-only PATCH 合并）、改车（购物车页，web-only）、成交（下单页，唯一的 confirm 端点，D-13）、取消（收据页，web-only）；成交 / 改车 / 取消三处共享同一套 `assertWebEntry` 来源护栏，建车由限流 + 幂等键保护；**前端不出现任何金额运算**，只渲染 `quote()` 返回的分项。视觉基线是 `docs/prototypes/storefront/storefront-v3.html`（橙色只做公告条与主 CTA，token 收在 `src/app/globals.css` 的 `@theme`）；行为原语用浏览器原生语义元素（`<details>`、`<button>`；数量步进是原生按钮 + 文本，不用 `input`），不引入 shadcn/ui 或 Radix（D-15）。

## 8. 失败模式

| 场景 | 行为 |
|---|---|
| 库存不足 | `INSUFFICIENT_STOCK`，不落车、不留预留 |
| 报价过期 | `QUOTE_EXPIRED`，页面自动重新报价并要求再确认 |
| 重复确认 | 幂等返回同一订单（200），不重复扣库存 |
| 取消超窗 | `CANCEL_WINDOW_CLOSED`（409），订单仍 `confirmed`、库存不回池 |
| 重复取消 | 幂等返回同一张已取消订单（200），库存只回一次 |
| 建车重放但内容不同 | `IDEMPOTENCY_CONFLICT`（409） |
| 商品暂未开售 / 售罄 | 不可加购；agent 收到 `available: 0` + 原因 |
| 无限库存商品 | 不产生预留，永不售罄 |
| MCP 连接断开 | 工具无状态，客户端重试即可；写工具靠幂等键去重 |
| libSQL 远端超时 | 接口 5xx + 错误码，不吞异常；页面显示可重试状态 |

## 9. 可观测与审计

- **每个响应带 `as_of`**（需求 10）：AI 与人看到的是同一条报价时间。
- **渠道双记**（D-05）：`created_channel` 给营销（AI 建车数），`checkout_channel` 给客服（最后在哪成交）。
- **排序加权审计**（D-06）：倍率与开关是配置，生效时只写服务端日志；响应里没有任何 `boost / score / margin` 字段。
- **错误码**：`INVALID_INPUT`、`INSUFFICIENT_STOCK`、`QUOTE_EXPIRED`、`CART_NOT_FOUND`、`IDEMPOTENCY_CONFLICT`、`WEB_ONLY`、`TOOL_NOT_ALLOWED`。

## 10. 规模演进（现在 90 件 → 未来 10 万件）

| 现在（90 件 / 200 条评论） | 10 万件时需要 |
|---|---|
| 商品搜索默认 `limit=50`、上限 200；`category` / `price_min` / `price_max` / `in_stock` 过滤；WHERE / ORDER / LIMIT / COUNT 下推 SQL（D-07 v2） | 加检索索引或搜索服务；cursor 改 keyset（仍只返回排序结果，不泄露分数） |
| 首页以受控 `limit=200` 一次取商品（无分页 UI），90 件全显示 | 首页做真正的分页 / 只展示精选，不能靠继续加大 limit |
| 评论摘要一次调用拿到好评率 / 分布 / 高频优缺点 / 精选；完整评论仍全量（D-07 v2） | 评论列表分页；摘要改用 SQL 聚合 + 物化/缓存，应付单商品大量评论 |
| 可售量按 `(product_id, expires_at)` 索引扫 | 加预留聚合缓存或物化可用量 |
| 单机 SQLite | 换远端 Turso / Postgres；超卖防护升级为条件更新 |

## 11. 部署拓扑

```
本地 worktree ──netlify deploy --build──▶ Netlify（Next.js 16 + @netlify/plugin-nextjs，长期公网）
                                                │  站点 env：PUBLIC_BASE_URL / DATABASE_URL / TURSO_AUTH_TOKEN
                                                └──▶ Turso（libSQL over HTTP，aws-ap-northeast-1）
本地：pnpm i && pnpm dev ──▶ libSQL 文件 data/dev.db（自动迁移 + 灌种子）
```

长期站点：<https://agent-ready-shop.netlify.app>（Netlify Free 层、CLI 手动部署、无自定义域名）。Vercel 匿名临时部署（约 60 分钟过期）只作历史验证存档。部署拓扑的完整命令、环境变量、验证清单与 Vercel 存档见 [deployment.md](./deployment.md)。

MCP 必须跑在 Node runtime（不能 Edge）；serverless 上长连接会被函数时长限制约束，所以 README 必须给「一条指令本地启动」的兜底路径。

## 12. 测试策略（28 个测试文件 / 463 个用例，2026-11-28 实跑）

| 层 | 覆盖 |
|---|---|
| 领域单元 | 定价八个金额向量 + 属性不变量；库存哨兵；24h 过期；评论摘要纯函数（好评率 / 分布 / 标签 / 精选 / 注入过滤） |
| 用例集成 | 幂等建车、超卖拒绝、转单幂等、可用量恢复；商品分页 / 过滤（SQL 下推、60 件 fixture） |
| 接口契约 | REST 与 MCP 同价、工具清单（8 个）、渠道落库、报价过期、建车 / 改车限流、REST/MCP 跨入口同摘要（同商品同 `now` 逐栏相等）、REST/MCP 商品列表同条件一致 |
| 构建守卫 | 定价常量扫描（CI 第一步，独立脚本，不计入 Vitest 总数） |
| 冒烟 | `next start` + curl 真服务（REST / MCP / confirm / summary） |

2026-11-28 实跑：**28 个测试文件 / 463 个用例**全绿；`pnpm typecheck`、`bash scripts/check-pricing-guard.sh`、`pnpm build` 同轮全绿。

CI 显式包含「跨入口同價」步骤（`.github/workflows/ci.yml` 第二步，`pnpm vitest run src/mcp/tools.test.ts src/domain/pricing.test.ts`）：同一辆车分别经 MCP `get_cart` 与 REST `GET /api/carts/[id]` 读取，五个金额字段逐一相等，证明价格只有 `src/domain/pricing.ts` 一份实现、网页与 agent 接口共用它。

本轮新增的覆盖集中在 `src/lib/address-book*.test.ts`（增删改 / 默认 / 上限 10 / 损坏存储 / SSR）与 `src/app/_view-models/checkout.test.ts`（明细带图、地址卡与提交谓词、四字段长度、地址簿文案与 toast）；頁頭輪次另加 `src/app/_view-models/header-cart.test.ts`（角標顯示/隱藏、aria-label、事件 payload、token 儲存讀取）；件數口徑修訂再補 `src/app/_view-models/cart-count.test.ts`（Σ quantity 的唯一實作）並在 handoff / checkout 測試鎖住「共 4 件」錨點；第四輪回饋再補 `checkout.test.ts` 的「無 `back`／無返回連結文案」守衛，與 `catalog.test.ts` 的 placeholder 等於「搜尋商品名稱」及「按 Enter」0 筆斷言；既有金额锚点未变。收據拆頁（D-28 / spec 0008）再補：`handoff.test.ts` 的 `receiptHref()`／`cartHref()`（URL 拼接唯一處）與 `buildReceiptView()` 直裝配（不依賴商品目錄／庫存），以及 `checkout.test.ts` 的 `receiptHref` 改指 `/c/<token>/receipt`；拆頁後的 3xx 語義（成交後 `/c/<token>` → receipt、無 order 的 receipt → 購物車、token 不存在兩條都 404）不進 node 單測，由 SSR／curl 冒煙覆蓋（`redirect()`／`notFound()` 依賴 Next 請求上下文，見 spec 0008）。

D-07 v2（spec 0009）落地（2026-11-28）再補：商品分頁 / 過濾（預設 50、上限 200、`category` / 價格 / `in_stock`、WHERE / ORDER BY / LIMIT / COUNT 下推 SQL、首頁 `limit=200` 且 90 件全顯示）與評論摘要（`src/domain/review-summary.ts` 純函數、REST / MCP 跨入口同摘要、注入過濾、8 工具清單）；摘要統計在 domain 內聚合，不另做 SQL COUNT/SUM。實跑 **28 個測試檔 / 463 個用例**全綠。

## 13. 与决策的映射

| 决策 | 落点 |
|---|---|
| D-01 成交前有人确认 | `app/api/handoffs/[token]/confirm` 是唯一成交入口；MCP 无成交工具 |
| D-02 链接永久可达 | `/c/[token]` 不 404；购物车页三态 + 成交后 3xx 到 `/c/[token]/receipt`（D-28），永久可达性不变 |
| D-03 建车即 24h 硬预留 | `reservations.expires_at` + `ttl_policy`，TTL 不硬编码 |
| D-04 定价 A→B→C | `src/domain/pricing.ts` 唯一实现 + CI 守卫 |
| D-05 渠道双记 | `orders.created_channel` / `checkout_channel` |
| D-06 排序加权 | `src/server/catalog.ts` 配置化，响应无痕迹 |
| D-07 商品分页 + 过滤 / 评论摘要 | `contracts/product.ts` + `server/catalog.ts`（WHERE / ORDER / LIMIT / COUNT 下推 SQL）；`domain/review-summary.ts` + REST summary / MCP `get_review_summary`；`contracts/envelope.ts` 分页信封 |
| D-09 无成交工具 | 工具清单断言 |
| D-10 订单快照 | `orders` 五列金额 + `order_items` 快照 |
| D-21 订单行图片快照 | `order_items.image_snapshot` + `OrderItemDto.image_url`；收据渲染快照 |
| D-22 明细常显 | 下单页 `CheckoutItems` 无折叠状态；收据同样逐行带图 |
| D-23 地址簿只存本机 | `src/lib/address-book*.ts` + `localStorage`；不新增服务端表 / 接口 |
| D-24 地址簿不揭露本机存储 | 结账页移除「僅儲存在此裝置」与「改為手動填寫」；`localStorage` 与上限 10 不变，远端化/跨装置同步暂缓 |
| D-03 v2 网页写入口限流 | `src/server/rate-limit.ts`：建车 / 改车两个桶、各两固定窗口、计数落库、超限 429 |

## 14. 未决问题（按优先级）

1. ✅ **UI 落地**：页面已实现（列表 / 详情 / 购物车页三态 / 下单页三态 / 收据页 `/c/[token]/receipt`），视觉基线是 `docs/prototypes/storefront/storefront-v3.html`；页面只渲染视图模型，金额零运算。
2. 🔲 **更高级的防刷**：建车 / 改车频率限制已落地（spec 0002：两个入口各自两个窗口 + 429，计数落库）；验证码/设备指纹与 MCP 侧限流仍未做，后者需要真实凭证体系。
3. 🔲 **部署实测**：Vercel + Turso 真实跑一次，并用外部 agent 连 MCP 走一遍。
4. ✅ **取消订单**：`cancel_deadline` 为唯一窗口依据，领域用例 `src/domain/order-cancel.ts`（状态迁移 + 按 `order_items` 回池 + 幂等），入口 `POST /api/handoffs/[token]/cancel`，页面在 `/c/[token]/receipt`；不产生退款记录（模拟付款）。
5. 🔲 **README / AI_WORKFLOW / SHARE**：交付文档尚未动笔。
6. ✅ **`in_stock` 与无限库存哨兵**：2026-11-28 拍板按 `stock <> 0` 判断有货（`-1` 無限庫存哨兵算有货），`stock = 0` 为无货；不扣预留。已落地（`contracts/product.ts` + `server/catalog.ts` 的 SQL `stock <> 0`），无待办。
