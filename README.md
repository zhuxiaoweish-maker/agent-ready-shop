# SHEPHERD — Agent-Ready Shop

## 启动

**已部署（可直接连）：<https://agent-ready-shop.netlify.app>**（Netlify 长期部署 + Turso 远端数据库）

**本地一条指令启动：**

```bash
pnpm start:local
```

脚本会自动：缺依赖则 `pnpm install` → 建表 + 灌入 `data/products.json`（90 个商品 / 200 条评论，幂等）→ 启动 `http://localhost:3000`。端口被占用时用 `PORT=3100 pnpm start:local`。

前置：**Node.js 20.9+**、**pnpm 10**。开发时直接 `pnpm dev` 也可以，`predev` 会自动做建表 + 种子。

启动后可验证：`/`（商品列表）、`/p/P001`（商品详情）、`/api/products`（REST）。

本地默认使用文件库 `file:./data/dev.db`，不需要额外配置。需要远端 Turso 时设置环境变量：

| 变量 | 用途 | 默认 |
| --- | --- | --- |
| `DATABASE_URL` | libSQL 地址 | `file:./data/dev.db` |
| `TURSO_AUTH_TOKEN` | 远端 Turso 凭证 | 无 |
| `PUBLIC_BASE_URL` | 生成交接链接的站点根地址 | `http://localhost:3000` |
| `MCP_API_KEY` | `/api/mcp` 的 Bearer 凭证 | 未设置（开放） |

> 用 `http://127.0.0.1:3000` 打开也可以：`next.config.ts` 已放行该 dev origin；若不放行，客户端不会 hydrate，按钮看起来会「没反应」。

其他脚本：`pnpm db:setup`（迁移 + 种子，不删库）、`pnpm db:migrate`、`pnpm db:seed`、`pnpm db:reset`（删库重来）、`pnpm build`、`pnpm start`。

---

## 测试

```bash
pnpm test        # Vitest：28 个测试文件 / 463 个用例（2026-11-28 实跑）
pnpm typecheck   # tsc --noEmit
pnpm build       # 生产构建
bash scripts/check-pricing-guard.sh
```

2026-11-28 实跑：**28 个测试文件 / 463 个用例**全绿；`typecheck`、pricing guard、`build` 同轮全绿。

GitHub Actions（`.github/workflows/ci.yml`）在每次 push 和 PR 上依次跑：

1. **定价单一实现守卫**：`0.95 / 95 折 / 免运门槛 990 / 1000` 只允许出现在 `src/domain/pricing.ts`，其他位置重算金额会让 CI 变红。
2. **跨入口同价（REST / MCP 共用 `quote()`）**：`src/mcp/tools.test.ts` + `src/domain/pricing.test.ts`，断言 REST 与 MCP 读取同一辆车时五个金额字段逐一相等，且渠道规则跟随 `created_channel`。
3. **类型检查**：`pnpm typecheck`。
4. **全量测试**：`pnpm test --run`（新步骤不会替代或跳过全量测试）。
5. **构建**：`pnpm build`。

测试重点：定价管线与金额锚点、库存预留/回池、成交与取消幂等、报价过期/刷新、限流、网页来源校验、商品分页/过滤、评论摘要、MCP 工具清单与跨入口一致、DTO 契约、页面视图模型与文案守卫。

---

## 让 agent 连上你的界面

MCP 端点（Streamable HTTP，无状态，每个 POST 自包含）：

- 本地：`http://localhost:3000/api/mcp`
- 线上：`https://agent-ready-shop.netlify.app/api/mcp`

工具恰好 8 个：

| 工具 | 类型 | 参数 |
| --- | --- | --- |
| `search_products` | 只读 | `q?`、`category?`、`priceMin?`、`priceMax?`、`inStock?`、`limit?`（默认 50、上限 200）、`cursor?` |
| `get_product` | 只读 | `productId` |
| `check_availability` | 只读 | `productIds[]`（1–100） |
| `get_reviews` | 只读 | `productId`（完整评论） |
| `get_review_summary` | 只读 | `productId`（好评率 / 评分分布 / 高频优缺点 / 精选各 ≤3） |
| `create_cart` | 写 | `items[]` + **`idempotencyKey` 必填** |
| `get_cart` | 只读 | `cartId`（会重新报价） |
| `update_cart` | 写 | `cartId`、`items[]`（绝对清单）+ **`idempotencyKey` 必填** |

- **商品搜索默认分页**：`limit` 默认 50、上限 200；`cursor` 取下一页。过滤参数用 `category`（精确）、`priceMin` / `priceMax`（闭区间）、`inStock`（`stock <> 0`，含无限库存哨兵；不扣预留）。不提供 `sort`，默认顺序是店内推荐序。
- **评论摘要**：`get_review_summary` 一次拿到好评率（rating ≥ 4）、评分分布、高频优缺点与精选好评/差评（各最多 3 条，不足少给）；完整评论仍可用 `get_reviews`，不会为了摘要被截断。

**没有成交工具**：agent 只能建车并返回 `handoff_url`（`/c/<token>`）；人打开链接核对金额、进入 `/c/<token>/checkout` 填收货信息，点「确认付款」后才生成订单。

### 连接方式

**Claude Code**

```bash
claude mcp add --transport http --scope local agent-ready-shop http://localhost:3000/api/mcp
claude mcp list        # 应显示 agent-ready-shop ✓ Connected
```

**Claude（claude.ai / Claude Desktop）**

Settings → Connectors → Add custom connector，URL 填 `https://agent-ready-shop.netlify.app/api/mcp`。

**ChatGPT**

Settings → Connectors → Create / Add MCP server，URL 填 `https://agent-ready-shop.netlify.app/api/mcp`，认证选 None（若服务端设置了 `MCP_API_KEY`，选 Bearer 并填入该 key）。

**MCP Inspector**

```bash
npx @modelcontextprotocol/inspector
```

Transport 选 Streamable HTTP，URL 填上面的端点。

**curl 自检**

```bash
curl -sS http://localhost:3000/api/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"0"}}}'

curl -sS http://localhost:3000/api/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
```

> 鉴权：设置 `MCP_API_KEY` 后，`/api/mcp` 要求 `Authorization: Bearer <key>`；未设置时开放，便于本地演示。

### 一条完整链路

让 agent「搜一下猫粮，然后建一辆车」→ 它返回 `handoff_url` → 人打开 `https://<host>/c/<token>` 核对商品与金额 → 点「前往结账」填收货信息 → 点「确认付款」→ 落在收据页 `/c/<token>/receipt`。成交后再打开旧的交接链接 `/c/<token>`，会 3xx 到同一条收据页；交接链接本身仍永久可达。
