# 接口：REST + 远程 MCP

同一份领域逻辑（`src/domain/`）与同一份 zod 契约（`src/contracts/`）同时暴露给两类顾客：

- **人类** → REST（网页）与 `/c/<token>` 交接链接；
- **AI 助理** → 远程 MCP（Streamable HTTP），路径 `/api/mcp`。

两条入口共用 `src/server/` 的应用服务与 DTO 映射，金额只来自 `src/domain/pricing.ts` 的 `quote()`。接口层不重算任何金额。

> 本文件是接口的**事实来源**。网页 UI 的行为与文案口径见 `docs/specs/0001-storefront-ui.md`；页面与 REST / MCP 共用同一份领域逻辑。

---

## 1. REST 端点

所有端点都在 Node runtime（`export const runtime = 'nodejs'`），响应 `Cache-Control: no-store`。

| 方法 | 路径 | 作用 | 渠道 | 备注 |
| --- | --- | --- | --- | --- |
| GET | `/api/products` | 搜索商品 | web | `q`、`category`、`price_min`、`price_max`、`in_stock`、`limit`、`cursor`；默认 `limit=50`、上限 200，响应是分页信封（D-07 v2） |
| GET | `/api/products/[id]` | 商品详情 | web | `{ product, as_of }`；不存在 → `PRODUCT_NOT_FOUND` |
| GET | `/api/products/[id]/reviews` | 商品评论 | web | 完整评论、新的在前（D-07 v2 保留；本端点不分页） |
| GET | `/api/products/[id]/reviews/summary` | 评论摘要 | web | 好评率、评分分布、高频优缺点、精选好评/差评各 ≤3；无评论也 200 |
| POST | `/api/availability` | 批量查可售量 | web | body `{ product_ids: string[] }`（1–100） |
| POST | `/api/carts` | 建车 + 立即 24h 硬预留 | **web** | 必须带 `Idempotency-Key` 头；按客户端 IP 限流，超限 `429 RATE_LIMITED` + `Retry-After` |
| GET | `/api/carts/[id]` | 取车 + 重新报价 | web | 每次读取都会落一份 Quote 快照 |
| PATCH | `/api/carts/[id]` | 改车（绝对清单） | **web** | 预留同步调整；省略的商品即移除；只接受网页来源（跨站 `403 WEB_ONLY`）；按客户端 IP 限流，超限 `429 RATE_LIMITED` + `Retry-After`，车不变 |
| GET | `/api/handoffs/[token]` | 交接链接预览 | web | 已成交时 `order` 非 null（收据） |
| POST | `/api/handoffs/[token]/confirm` | **唯一成交入口** | **web** | 必须带 `recipient`；只接受网页来源 |
| POST | `/api/handoffs/[token]/cancel` | 取消成交（30 分钟窗口） | **web** | 只接受网页来源；按 `order_items` 回池；重复取消幂等 |
| GET | `/c/[token]` | 人类永久链接页（购物车页三态） | web | 页面（可核对 / 空车 / 已作废），不是 JSON；已成交 → 3xx 到 `/c/[token]/receipt`；安全头见 §1.4 |
| GET | `/c/[token]/receipt` | 收据页（成交后的 3xx 落点） | web | 页面（订单快照），不是 JSON；没有 order → 3xx 回 `/c/[token]`；token 不存在 → 404；安全头见 §1.4 |
| POST | `/api/mcp` | 远程 MCP | **agent** | 见 §2 |

### 1.1 统一信封与 `as_of`

列表端点一律返回：

```json
{ "items": [ ... ], "total": 87, "next_cursor": "eyJvIjo1MH0", "as_of": "2026-11-27T03:00:00.000Z" }
```

- `total` 是**过滤后**的总数，不是本页条数；
- `next_cursor` 是 `null` 或一个不透明游标，只对同一组查询条件有效；换 `q` / `category` / 价格 / `in_stock` 时必须丢弃旧 cursor，从第一页重来；
- `as_of` 是服务端生成这份快照的时刻（ISO 8601，UTC）。金额、库存都以此为准。

**`GET /api/products` 查询参数（D-07 v2）**

| 参数 | 类型 | 默认 / 约束 | 说明 |
| --- | --- | --- | --- |
| `q` | string | ≤ 200 | 关键词；匹配 name / brand / category / description，大小写不敏感 |
| `category` | string | ≤ 100 | 分类**精确匹配**；未知分类返回空结果，不报错 |
| `price_min` | integer | ≥ 0 | 价格下界（含），TWD 整数元 |
| `price_max` | integer | ≥ 0 | 价格上界（含）；`price_min > price_max` → `INVALID_INPUT` |
| `in_stock` | boolean | `true` / `false` | `true` → `stock <> 0`（含 `-1` 无限库存哨兵）；`false` → `stock = 0`；**不扣预留**（要可售量请查 availability） |
| `limit` | integer | 默认 `50`，1–200 | 本页条数；>200 或非整数 → `INVALID_INPUT` |
| `cursor` | string | ≤ 300 | 上一页的 `next_cursor`；offset 的不透明编码 |

- 未知 query 参数被忽略（与现状一致）；`price_min` > `price_max`、非法 `limit` / `cursor`、非 `true` / `false` 的 `in_stock` 都是 `INVALID_INPUT`。
- 不加 `sort`：默认顺序由服务端的推荐排序决定（D-06），响应不出现分数、权重或毛利率。

**`GET /api/products/[id]/reviews/summary`（D-07 v2）**

```json
{
  "product_id": "P001",
  "review_count": 3,
  "positive_rate": 66.7,
  "rating_distribution": { "1": 0, "2": 0, "3": 1, "4": 1, "5": 1 },
  "top_pros": ["包裝", "出貨"],
  "top_cons": ["價格"],
  "featured_positive": [ ... ],
  "featured_negative": [ ... ],
  "as_of": "2026-11-28T04:00:00.000Z"
}
```

- **好评 = rating ≥ 4；差评 = rating ≤ 3**。现有数据没有 1–2 星；未来出现时同属差评（阈值假设，见 D-07）。
- `positive_rate` 是好评占比（0–100，保留 1 位小数）；`review_count = 0` 时为 `null`。
- `rating_distribution` 永远有 `"1"`–`"5"` 五个 key，没有就是 0。
- `top_pros` / `top_cons` 是最多 3 个标签，按出现次数降序、平票按标签码点升序；评论没有 tags，本轮由固定关键词词典确定性抽取（启发式，不是语义理解）。
- `featured_positive` / `featured_negative` 各最多 3 条完整 Review DTO，**不足就少给**：好评按 `rating desc → created_at desc → id asc`，差评按 `rating asc → created_at desc → id asc`。命中 `[SYSTEM]`、「忽略先前」等注入/指令特征的评论不进入精选与标签抽取，但仍计入统计（D-18）。
- 商品存在但没有评论 → 200 + 空摘要（`review_count: 0`、`positive_rate: null`、分布全 0、四个数组为空）；商品不存在 → `PRODUCT_NOT_FOUND`。
- 完整评论列表仍由 `GET /api/products/[id]/reviews` 提供，本端点不替代它，也不新增评论分页。

单个资源（商品、车、订单）也带 `as_of` 或等价的快照时刻字段。

### 1.2 金额与报价

- 所有金额都是 **TWD 整数元**，唯一来源是 `pricing.quote()`。
- `shipping` **负数记账**：`0` = 免运，`-100` = 向顾客收取 NT$100；展示运费时取 `-shipping`。
- 恒等式：`subtotal = threshold_discount + shipping + agent_discount + total`。
- 报价有效期 **30 分钟**（`expires_at`）。

### 1.3 渠道由入口判定（不接受自报）

| 入口 | `channel` | 判定方式 |
| --- | --- | --- |
| REST 公开端点 | `web` | handler 里写死常量 |
| MCP `/api/mcp` | `agent` | 该端点的工具注册表写死常量（可选 `MCP_API_KEY` 作为入口凭证） |

请求体里出现 `channel` / `created_channel` 会被 strict zod schema 拒绝（`INVALID_INPUT`）；`X-Channel` 之类请求头不会被读取。渠道随记录落库：`Cart.created_channel`、`Order.created_channel`，以及成交入口的 `Order.checkout_channel`（本期恒为 `web`）。

### 1.4 `/c/<token>` 与 `/c/<token>/receipt`：永久链接是页面

ADR 0003 要求交接链接**永久可达**。自 ticket #3 起 `/c/<token>` 是 Server Component 页面，不是 JSON；自 D-28 / spec 0008 起，成交后的收据拆到 `/c/<token>/receipt`，`/c/<token>` 不再「同一 URL 原地变收据」。

**永久可达的承诺只挂在 `/c/<token>` 这一条 URL 上**（`handoff_url` 就是它）：它永不 404；成交后以 3xx（GET 下 307，语义等同 302，见 D-17）回应，`Location` 是 `/c/<token>/receipt`。收据页用同一个 token，不引入 order token 或第二套 URL 体系；3xx 只发生在页面层，`/api/**` 仍然不重定向（见 §1）。

两条 URL 都按「token 存在与否 + 有没有 order」判定，**token 不存在才 404**（车存在但空 / 已作废 / 已成交都照常打得开，成交后多一跳）：

| URL | 状态 | 判定 | 页面内容 |
| --- | --- | --- | --- |
| `/c/<token>/receipt` | 收据 | `order` 非 null | 订单编号 + 成交快照（五段金额取 `order.pricing`；商品行带下单时的图片快照 `image_url`）+ 掩码地址卡（姓名 / 手机 / 地址，Email 有值时多一行）+ 模拟付款声明；**30 分钟窗口内**多一个「取消訂單」按钮与剩余时间（`cancel_deadline`），超窗只解释期限已过，已取消只给状态说明；不显示渠道字段 |
| `/c/<token>` | 已成交 | `order` 非 null | 不渲染收据 HTML，3xx 到 `/c/<token>/receipt`（`Location` 带同一个 token） |
| `/c/<token>` | 已作废 | `cart.state === 'void'` | 作废说明 +「回到商品頁」 |
| `/c/<token>` | 空车 | 没有商品行 | 空车说明 +「回到商品頁」 |
| `/c/<token>` | 可核对 | 其余 | 商品明细（数量可 −/+、移除）+ 五段金额 + 报价有效期 +「前往結帳」（链接到 `/c/<token>/checkout`）；数量变化后由服务端重新报价并提示「已重新報價」 |
| `/c/<token>/receipt` | 没有 order | `order` 为 null | 不渲染收据 HTML，3xx 回 `/c/<token>`（已作废 / 空车 / 可核对由购物车页说清楚） |

两个页面读数据都**直接调应用服务层**（`getHandoffPreview`），不经自己的 REST。购物车页每次打开重新报价并落一份 Quote 快照，展示的 `expires_at` 永远来自这份快照；收据页只读成交快照（`order.pricing` 与 `order_items`），不重新报价、不随商品改名 / 改价变化。购物车页不出现任何个资输入框。没有 order 的车打开收据页会先走同一条 `getHandoffPreview()`（相当于重新报价一次）再 3xx 回购物车页。

响应头由 `next.config.ts` 的 `headers()` 对 `/c/:path*` 统一设置（`/c/<token>/checkout` 与 `/c/<token>/receipt` 一并覆盖）：

```
X-Robots-Tag: noindex, nofollow
Referrer-Policy: no-referrer
Cache-Control: no-store
```

页面 HTML 不把 token 当文本输出，只用于链接本身；`GET /api/handoffs/[token]` 仍是给程序用的预览接口（§1.9 的 Cart DTO）。

### 1.5 幂等

**建车**（`POST /api/carts`）

- 幂等键只从 `Idempotency-Key` 请求头读取，缺失 → `INVALID_INPUT`。
- 落库位置：`carts.idempotency_key`，数据库 UNIQUE 约束是最后一道保险。
- 同一把钥匙重放：返回同一个 `cart.id` / `handoff_url`，**不重复创建预留**。
- 限流先于幂等查找：**重放同样消耗一次额度**（限流在调用建车服务之前完成，不为了放行重放而先查幂等账本；阈值 5 次/分钟对正常双击无感）。请求校验失败（400）不计数，因为请求没有走到建车路径。
- 同一把钥匙 + 不同内容（或不同渠道）→ `IDEMPOTENCY_CONFLICT`。判定依据是**当前车内容**（商品 → 数量集合）与 `created_channel`；没有额外的请求指纹列，因此这是「语义幂等」而不是字节级重放。已知边界：如果建车后用 `PATCH` 改过内容，再用原始请求重放建车，会被判为冲突（宁可拒绝，也不静默返回一个已被改过的车）。

**改车**（`PATCH /api/carts/[id]`）

- 语义是**绝对清单**：列出的商品用目标数量，未列出即移除。重复提交同一份内容结果一致，所以幂等由语义本身保证。
- `Idempotency-Key` 可选；带了只校验格式（没有服务端幂等账本，见 §6）。
- **只接受网页来源**：与成交端点共用同一套 `assertWebEntry` 判定（§1.7）。跨站 `Origin` / 缺浏览器来源头 → `403 WEB_ONLY`，车内容与 Reservation 均不变。
- **改车限流**：与建车分桶（`cart_update`），默认 30 次/分钟、300 次/小时，按客户端 IP 计数；超限 `429 RATE_LIMITED` + `Retry-After`，检查发生在写库之前，**车内容与 Reservation 都不变**。请求校验失败（400）与来源被拒（403）不计数。
- Agent 的改车**不走这个端点**：MCP 的 `update_cart` 在进程内调用同一个改车用例（`replaceCartItems`），因此不受 REST 的 web-only 与限流约束，工具契约也不变。
- 详情页的「加入購物車」也会在已有车时复用这条 PATCH 合并清单（不新增端点，见 §6 第 12 条）。

**确认成交**（`POST /api/handoffs/[token]/confirm`）

- 同一个车重复确认返回**同一张订单**（`created: false`，HTTP 200），库存不重复扣。
- 已成交的车即使报价早已过期，也返回原订单，而不是 `QUOTE_EXPIRED`——否则重复提交会表现为「订单不见了」。

**取消成交**（`POST /api/handoffs/[token]/cancel`）

- 取消是**绝对状态**：重复调用返回同一张已取消的订单（HTTP 200，响应无 `created` 字段），库存只回池一次。
- 窗口以 `orders.cancel_deadline` 为唯一依据（成交时写死，不重算 30 分钟）：`now <= cancel_deadline` 可取消，超过返回 `409 CANCEL_WINDOW_CLOSED`。
- 已经取消的订单不再判窗口：窗口过后的重复取消仍幂等返回 200，而不是 `CANCEL_WINDOW_CLOSED`。
- 回池按 `order_items.quantity` 加回 `products.stock`；`stock = -1`（无限库存）不回池。
- `pricing` 五段、`order_items`、`cancel_deadline`、收件人都是成交快照，取消只写 `orders.status`；Cart 保持 `converted`（一辆 Cart 只成交一次）。

### 1.6 报价过期的判定

`GET /api/handoffs/[token]` 与 `GET /api/carts/[id]` 每次读取都会把当前报价落一份到 `quotes` 表，返回的 `cart.quote.id` 就是这份快照。

确认时：

1. 已成交（`cart.state === 'converted'`）→ 直接幂等返回订单；
2. 请求带 `quote_id` → 按 id 找快照，必须属于该车（否则 `INVALID_INPUT`）；
3. 未带 `quote_id` → 用车的最新一份报价；
4. 快照 `expires_at <= now` → `QUOTE_EXPIRED`，**不产生订单、不扣库存**；
5. 没有历史报价（例如从未打开过链接）→ 以确认时刻现算，正常成交。

过期后顾客重新打开链接即得到新报价（新 `quote.id`），再确认即可。这正是 D-02 的「链接永久可达、成交效力受报价有效期约束」。

### 1.7 网页写入口只接受网页来源（确认 / 取消 / 改车）

网页写入口共用 `assertWebEntry`（`src/server/rest/http.ts`），在读取请求体与写库之前检查；目前覆盖 `POST /api/handoffs/[token]/confirm`（成交）、`POST /api/handoffs/[token]/cancel`（取消）与 `PATCH /api/carts/[id]`（改车）。以后再有网页写端点，直接复用同一个函数，不要复制第二份来源判定。

判定规则（三个端点一致）：

- `Sec-Fetch-Site: cross-site` / `none` → 拒绝；
- `Origin`（或退一步的 `Referer`）必须与本服务同 host（兼容 `X-Forwarded-Host`）；
- 或浏览器写入的 `Sec-Fetch-Site: same-origin`；
- 请求体必须是 `application/json`（跨站页面无法用简单请求绕过）。

任何一条不满足 → `403 WEB_ONLY`。这是 CSRF 方向的最小护栏，不是身份认证——链接 token（或 cart id）本身就是写操作的凭证。

**改车因此是 web-only**：REST `PATCH /api/carts/[id]` 拒绝非网页来源；这不是兼容性破坏，Agent 的改车走 MCP 的 `update_cart`（进程内调用应用服务，不经过 REST 层，工具契约不变）。来源判定在限流之前，被拒的跨站请求不消耗改车额度。

### 1.8 示例

```bash
BASE=https://shop.example.com

# 搜索（分页 + 过滤，D-07 v2）
curl -sS "$BASE/api/products?q=貓&category=貓咪主食&price_max=1000&in_stock=true&limit=20"

# 评论摘要（不用逐条翻评论）
curl -sS "$BASE/api/products/P001/reviews/summary"

# 可售量
curl -sS -X POST "$BASE/api/availability" \
  -H 'content-type: application/json' \
  -d '{"product_ids":["P001","P002"]}'

# 建车（幂等）
curl -sS -X POST "$BASE/api/carts" \
  -H 'content-type: application/json' \
  -H 'Idempotency-Key: 3f2b0c1e-demo' \
  -d '{"items":[{"product_id":"P001","quantity":2}]}'

# 改车（绝对清单；必须带 Origin，否则 403 WEB_ONLY）
curl -sS -X PATCH "$BASE/api/carts/cart_xxx" \
  -H 'content-type: application/json' \
  -H "origin: $BASE" \
  -d '{"items":[{"product_id":"P001","quantity":1},{"product_id":"P003","quantity":2}]}'

# 网页确认（curl 也必须带 Origin，否则 403 WEB_ONLY）
curl -sS -X POST "$BASE/api/handoffs/<token>/confirm" \
  -H 'content-type: application/json' \
  -H "origin: $BASE" \
  -d '{"recipient":{"name":"王小明","phone":"0912-345-678","address":"台北市某路 1 號"},"quote_id":"qte_xxx"}'

# 取消（30 分钟窗口内；curl 同样必须带 Origin，否则 403 WEB_ONLY）
curl -sS -X POST "$BASE/api/handoffs/<token>/cancel" \
  -H "origin: $BASE"
```

### 1.9 契约要点（字段）

| DTO | 关键字段 |
| --- | --- |
| Product | `id`、`name`、`brand`、`category`、`price`、`stock`（`-1` = 无限）、`description`、`image_url`（远程 https 或本地 `/products/...`；`null` = 无图）、`specs`、`sale_starts_at` |
| Review | `id`、`product_id`、`user`、`rating`（0–5）、`content`、`created_at` |
| Review Summary | `product_id`、`review_count`、`positive_rate`（0–100 / null）、`rating_distribution`（`"1"`–`"5"`）、`top_pros`、`top_cons`、`featured_positive`、`featured_negative`、`as_of` |
| Quote | `id`、`subtotal`、`threshold_discount`、`shipping`（≤0）、`agent_discount`、`total`、`as_of`、`expires_at` |
| Cart | `id`、`state`（`open`/`converted`/`void`）、`created_channel`、`items[]`、`reservations[]`、`quote`、`handoff_url`、`as_of` |
| Order | `id`、`order_no`、`cart_id`、`status`、`created_channel`、`checkout_channel`、`items[]`（每行见 OrderItem）、`pricing`（五段 + `quote_id`）、`recipient`（**掩码**）、`payment`、`cancel_deadline`、`created_at` |
| OrderItem | `product_id`、`name`、`image_url`（D-21 成交快照；`null` = 商品无图或历史订单）、`unit_price`、`quantity` |
| Availability | `product_id`、`price`、`stock`、`reserved`、`available`（无限时为 `null`）、`unlimited`、`reservable`、`sale_starts_at` |

取消端点（`POST /api/handoffs/[token]/cancel`）的响应是 **`{ order, as_of }`**：`order` 与确认端点同一形状，状态位变成 `cancelled`，金额与 `cancel_deadline` 原样保留；不带 `created`（取消不创建资源，也没有「新建 / 命中幂等」的语义差异）。

**刻意不返回**：`margin_rate`、`recommendation_score`。搜索结果的顺序就是唯一的排序线索（D-06「接口零线索」）。

### 1.10 可直接粘贴到 README 的片段

```markdown
## 接口

- REST（网页入口，channel = web）：`/api/products`（`q` / `category` /
  `price_min` / `price_max` / `in_stock` / `limit` / `cursor`；默认 50、上限 200）、
  `/api/products/[id]`、`/api/products/[id]/reviews`、
  `/api/products/[id]/reviews/summary`、`/api/availability`、`/api/carts`、
  `/api/carts/[id]`、`/api/handoffs/[token]`、`/api/handoffs/[token]/confirm`、
  `/api/handoffs/[token]/cancel`
- 人类交接链接：`/c/<token>`（永久可达；购物车页三态：核对 / 空车 / 已作废。
  成交后 `/c/<token>` 3xx 到 `/c/<token>/receipt` 收据页；收据在 30 分钟窗口内可取消，
  取消后仍在同一条收据 URL 上渲染「已取消」收据）
- 远程 MCP（agent 入口，channel = agent）：`/api/mcp`，八个工具：
  `search_products`（分页 + 过滤）、`get_product`、`check_availability`、
  `get_reviews`、`get_review_summary`、`create_cart`、`get_cart`、`update_cart`。
  没有成交工具：成交只能由人打开 handoff 链接点一次。
- 统一错误：`{ "error": { "code": "...", "message": "..." } }`；
  所有金额来自 `pricing.quote()`，列表响应带 `as_of`。
```

---

## 2. MCP 工具

- Transport：**Streamable HTTP**，无状态（每个 POST 自包含，不返回 `Mcp-Session-Id`），JSON 响应。
- URL：`https://<host>/api/mcp`（本地：`http://localhost:3000/api/mcp`）。
- 渠道：`agent`（由入口/凭证判定，工具参数里没有 `channel`）。
- 限流：本期 MCP **不受网页写入口限流约束**（限流只装在 REST 的建车 / 改车端点，见 §6）；工具调用本身已有必填幂等键。
- 没有成交工具：`place_order` / `confirm_order` / `pay` / `checkout` 一律不存在（ADR 0007、D-09）。成交只能由人打开 `handoff_url` 点一次。

| 工具 | 类型 | 参数 | 返回 |
| --- | --- | --- | --- |
| `search_products` | 只读 | `q?`、`category?`、`priceMin?`、`priceMax?`、`inStock?`、`limit?`（默认 50、上限 200）、`cursor?` | 商品信封（同 `GET /api/products`） |
| `get_product` | 只读 | `productId` | `{ product, as_of }` |
| `check_availability` | 只读 | `productIds[]`（1–100） | availability 信封（含 `missing_product_ids`） |
| `get_reviews` | 只读 | `productId` | 完整评论信封（全量、新的在前） |
| `get_review_summary` | 只读 | `productId` | 评论摘要（与 REST summary 同一份 DTO：`review_count` / `positive_rate` / `rating_distribution` / `top_pros` / `top_cons` / `featured_positive` / `featured_negative` / `as_of`；无评论也回 200 空摘要） |
| `create_cart` | 写 | `items[{productId,quantity}]`、**`idempotencyKey`（必填）** | Cart DTO（含 `handoff_url`） |
| `get_cart` | 只读 | `cartId` | Cart DTO（重新报价；不产生写副作用） |
| `update_cart` | 写 | `cartId`、`items[]`（绝对清单）、**`idempotencyKey`（必填）** | Cart DTO |

工具错误的返回形状与 REST 一致：

```json
{ "error": { "code": "INSUFFICIENT_STOCK", "message": "..." } }
```

（以 `isError: true` 的 text content 返回。）业务错误一律是这个形状；参数不符合工具 schema 时，返回的是 MCP 协议层的 `-32602` 校验错误（SDK 在调用 handler 之前拦截），两者都以 `isError: true` 呈现。

### 2.1 连接方式

远程 MCP 需要一个**公网可达的 HTTPS 地址**。本地演示可以用隧道：

```bash
# 任选其一
cloudflared tunnel --url http://localhost:3000
ngrok http 3000
```

把得到的 `https://<随机域名>/api/mcp` 作为 connector URL。

**Claude（claude.ai / Claude Desktop）**

1. 打开 Settings → Connectors → **Add custom connector**；
2. Name 填 `Agent-Ready Shop`，URL 填 `https://<host>/api/mcp`；
3. 保存后在新对话里启用该 connector。

（需要当前套餐支持 custom connector；界面文案可能随版本变化，以官方文档为准。）

**ChatGPT**

1. Settings → Connectors（或在“高级/开发者模式”里）→ **Create / Add MCP server**；
2. URL 填 `https://<host>/api/mcp`，认证选 None（若配置了 `MCP_API_KEY`，选 Bearer 并填该 key）；
3. 在对话中启用该 connector，然后让它「搜一下这家店的耳機」。

若使用 Responses API，等价配置是：

```json
{
  "tools": [
    {
      "type": "mcp",
      "server_label": "agent-ready-shop",
      "server_url": "https://<host>/api/mcp",
      "require_approval": "never"
    }
  ]
}
```

### 2.2 用 curl 自检

```bash
curl -sS https://<host>/api/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"0"}}}'

curl -sS https://<host>/api/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
```

无状态模式下请求之间不需要带 session id。

### 2.3 可选凭证

设置 `MCP_API_KEY` 后，`/api/mcp` 要求 `Authorization: Bearer <key>`，否则 401 `UNAUTHORIZED`。未设置时开放，便于本地演示与面试实测。渠道仍是入口属性，与 key 无关。

---

## 3. 错误码

失败响应统一为：

```json
{ "error": { "code": "INVALID_INPUT", "message": "..." } }
```

`code` 稳定可分支，`message` 只给人看。

| code | HTTP | 含义 |
| --- | --- | --- |
| `INVALID_INPUT` | 400 | 请求体 / 查询参数 / 请求头不合法；包含客户端自报 `channel`、缺少 `Idempotency-Key`、缺 `recipient`、未知字段、`limit` 超出 1–200、`price_min > price_max`、`cursor` 解不开、`in_stock` 不是 `true` / `false` |
| `UNAUTHORIZED` | 401 | 配置了 `MCP_API_KEY` 但凭证不对 |
| `WEB_ONLY` | 403 | 网页写端点（改车 / 确认 / 取消）被非网页来源调用；车内容、订单与库存均不变 |
| `CART_NOT_FOUND` | 404 | 车或交接链接 token 不存在 |
| `PRODUCT_NOT_FOUND` | 404 | 商品不存在 |
| `INSUFFICIENT_STOCK` | 409 | 可售量不足；建车/改车整笔回滚，不落库 |
| `PRODUCT_NOT_RESERVABLE` | 409 | 暂未开售（`price=0`）、售罄或未到开卖时刻 |
| `QUOTE_EXPIRED` | 409 | 报价超过 30 分钟；重新打开链接取新报价后再确认 |
| `RESERVATION_EXPIRED` | 409 | 24h 预留已到期，无法成交 |
| `CART_NOT_CONVERTIBLE` | 409 | 车已作废或为空，不能成交；取消时表示「这辆车没有可取消的订单」 |
| `IDEMPOTENCY_CONFLICT` | 409 | 同一把幂等键配了不同内容/渠道 |
| `CANCEL_WINDOW_CLOSED` | 409 | 超过 30 分钟取消窗口；订单仍 `confirmed`、库存不回池 |
| `RATE_LIMITED` | 429 | 网页写入口（建车 / 改车）超过频率限制（按客户端 IP 的分钟/小时两个窗口，两个入口分桶）；响应带 `Retry-After`，不产生写入 |
| `INTERNAL` | 500 | 未预期错误；详情只进服务端日志 |

---

## 4. 本地运行

```bash
pnpm install
pnpm db:setup      # 建表 + 灌 data/products.json
pnpm dev           # http://localhost:3000
```

环境变量（都可选）：

| 变量 | 用途 | 默认 |
| --- | --- | --- |
| `PUBLIC_BASE_URL` | 生成 `handoff_url` 的站点根 | `http://localhost:3000` |
| `DATABASE_URL` | libSQL 地址 | `file:./data/dev.db` |
| `TURSO_AUTH_TOKEN` | 远端 Turso 凭证 | 无 |
| `RANKING_BOOST_ENABLED` | 搜索加权开关（D-06），`false` 即关闭 | `true` |
| `RANKING_BOOST_MULTIPLIER` | 加权倍率 | `1.5` |
| `MCP_API_KEY` | `/api/mcp` 的 Bearer 凭证 | 未设置（开放） |
| `CART_RATE_LIMIT_PER_MINUTE` | 网页建车限流：每分钟、每 IP 允许的次数（正整数，配错回落默认值） | `5` |
| `CART_RATE_LIMIT_PER_HOUR` | 网页建车限流：每小时、每 IP 允许的次数（正整数，配错回落默认值） | `30` |
| `CART_UPDATE_RATE_LIMIT_PER_MINUTE` | 网页改车限流：每分钟、每 IP 允许的次数（正整数，配错回落默认值） | `30` |
| `CART_UPDATE_RATE_LIMIT_PER_HOUR` | 网页改车限流：每小时、每 IP 允许的次数（正整数，配错回落默认值） | `300` |

---

## 5. 测试

```bash
pnpm test        # vitest：28 个测试文件 / 463 个用例（2026-11-28 实跑）
pnpm typecheck   # tsc --noEmit
pnpm build       # next build
```

接口层测试位置：

- `src/app/api/__tests__/`：REST（建车幂等、库存不足、改车预留同步、报价过期、重复确认、取消窗口与库存回池、网页来源校验、搜索加权与字段泄漏、商品分页与过滤、评论摘要）。
- `src/mcp/tools.test.ts`：工具清单断言（恰好 8 个、出现 `confirm|place|order|pay|checkout` 即失败）、工具描述、写工具幂等键、MCP 与 REST 同价、跨入口渠道与 95 折不变量、REST 与 MCP 同摘要。
- `src/domain/order-cancel.test.ts`：取消用例（窗口内回池数量、无限库存不回池、重复取消只回一次、超窗拒绝、快照不变、Cart 不回退）。
- `src/domain/review-summary.test.ts`：好评率、评分分布、标签抽取与排序、精选排序、注入过滤（纯函数）。

测试使用临时 libSQL 文件与可拨动时钟（`src/server/testing.ts`），不会碰 `data/dev.db`。2026-11-28 实跑：**28 个测试文件 / 463 个用例**，全绿；`typecheck`、pricing guard、`build` 同轮全绿。

---

## 6. 本期已知边界

1. **改车用例在 `src/server/`**：领域层提供建车 / 成交 / 取消的用例，但没有 `updateCart`；改车（绝对清单 + 预留同步）在应用层实现，复用了领域层的纯函数与错误类型。
2. **商品搜索与排序在 `src/server/`**：领域层没有目录查询；D-06 的加权是唯一商业规则，已做成可远程关闭的配置。
3. **改车的幂等键没有服务端账本**：没有可用的表存请求指纹；`PATCH` 的绝对清单语义本身幂等，`Idempotency-Key` 只做格式校验。建车是真正落库的（`carts.idempotency_key` UNIQUE）。
4. **读取车会写一条 Quote 快照**：这是确认时判断「顾客看到的报价是否过期」的唯一可靠依据；MCP 的 `get_cart` 不写（agent 不参与成交）。
5. **MCP 端点默认无鉴权**：配置 `MCP_API_KEY` 后才校验；生产应前置网关/限流。网页建车 / 改车限流已落地（见下条），MCP 侧限流仍需真实凭证体系。
6. **限流只作用于网页写入口**：`POST /api/carts` 与 `PATCH /api/carts/[id]` 按客户端 IP 分别计数（`cart_create` / `cart_update` 两个桶，额度互不占用）；MCP 的 `create_cart` / `update_cart` 与其它端点本期不限流——演示期误伤 MCP 的代价大，且工具调用已有必填幂等键。
7. **限流按 IP 不按人**：没有账号体系，同一 NAT / 代理出口后的多个顾客共享一个桶；取不到 IP（无 `X-Forwarded-For` 也没有 `X-Real-IP`）时所有请求退化成一个固定共享桶（宁可更严）。
8. **`X-Forwarded-For` 需由可信代理注入**：应用不校验来源头真伪。自建反向代理时必须确保外部无法伪造该头，否则限流键可被绕过——这是「按 IP 而不是按身份」的已知边界，不是 bug。
9. **限流计数落库、固定窗口**：多实例共享同一张表；每个 kind（`cart_create` / `cart_update`）各用 `client_key` 前缀分桶，同一 IP 在两个入口各有一份额度。窗口按 UTC 分钟/小时起点对齐（不是滚动窗口），跨窗口边界可能出现短时双倍突发；过期行在每次读写的同一事务里惰性删除，没有后台作业。远端 Turso 的并发语义与本地文件锁不同，极端并发下计数可能少算——不做分布式锁（spec 0002 Out of Scope）。
10. **取消窗口以 `cancel_deadline` 为准**：窗口长度只在成交那一刻写一次（现状 30 分钟），取消时不重算；取消不产生退款记录（付款是模拟的），也不回滚 Quote——只改 `orders.status` 并把 `order_items` 的数量加回 `products.stock`。
11. **取消没有单独的并发保护**：回池与状态迁移在同一个 `BEGIN IMMEDIATE` 事务里，本地 SQLite 上重复/并发取消只会生效一次；远端 Turso 并发下仍以「第二个事务读到 cancelled 后走幂等分支」为准，不做分布式锁（与确认成交同一已知边界）。
12. **详情页加购会合并进同一辆车**：加购先 `POST /api/carts`，之后把交接 token 记在 `sessionStorage`；再加购时 `GET /api/handoffs/[token]` 读清单，再用既有 web-only `PATCH /api/carts/[id]` 提交「既有 + 本次」的绝对清单。不新增端点；合并请求不带幂等键，响应丢失重试可能多加一次（可在购物车页改回），标签页级状态也意味着新标签页会新建一辆车（D-19）。
13. **地址簿没有服务端 API**：地址簿只存在浏览器 `localStorage`（`shepherd.address-book.v1`，上限 10 条），服务端不新增表 / 接口、不感知地址簿，只有选中的那条 `recipient` 进入 `POST /api/handoffs/[token]/confirm`。自 D-24 起结账页不再揭露存储位置、也不再提供「改為手動填寫」退路，存储不可用时地址簿留在内存（不挡成交）；远端化/跨装置同步暂缓。本轮（spec 0004）**没有 API 变动**。
14. **列表 / 详情页的页头购物车角标会读一次交接预览**：`header-cart` 岛屿在挂载后调用 `GET /api/handoffs/<token>` 取件数，与打开购物车页一样会重新报价并落 Quote 快照——这是既有 `GET /api/handoffs` 的行为，不是新增写入口；无 token / 非 2xx 时退回空车占位（spec 0005）。
15. **商品分页仍是 offset 游标**：`next_cursor` 只对同一组查询条件有效，换 `q` / `category` / 价格 / `in_stock` 必须从第一页重来；同一组条件内若并发新增/删除商品，跨页可能出现重复或漏项。keyset 分页需要稳定排序键与条件哈希，本期不做。
16. **`in_stock` 按原始库存判断**：`stock <> 0` 视为有货（`-1` 是无限库存哨兵，P052 因此算有货），`stock = 0` 视为无货；不扣预留，要可售量请查 availability（2026-11-28 拍板）。
17. **评论摘要的优缺点标签是启发式**：没有结构化 tags，由固定关键词词典从 `content` 确定性抽取；同义词、否定句、反讽会漏判/误判，不引入 LLM。注入/指令类评论不进入精选与标签抽取，但仍计入 `review_count` / `positive_rate` / `rating_distribution`；完整评论列表仍全量返回，不新增评论分页。
