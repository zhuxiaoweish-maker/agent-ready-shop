# 部署：Vercel（匿名临时部署）+ Turso

> 最后验证：2026-11-27，分支 `feat/storefront-ui` @ `8d8dda5`。
>
> **当前线上形态**：Vercel 匿名临时部署（`vercel deploy --temporary`），未登录，
> 有效期约 59 分钟；需要 claim 到 Vercel 账号后才能长期保留。Vercel 账号目前被
> 手机验证挡住，这是已知阻塞。本文先给可重复的临时部署路径，再给账号可用后的
> 永久化步骤。
>
> 数据库：Turso 单库 `agent-ready-shop`（`aws-ap-northeast-1`），网页、REST 与
> 远程 MCP 共用同一个库。

目标拓扑：

```
GitHub（feat/storefront-ui）
        │  匿名：vercel deploy --temporary
        │  CLI 在构建机本地构建，再上传 .vercel/output
        ▼
Vercel 临时项目（Next.js App Router，Node.js Functions）
        │  libSQL over HTTPS
        │  DATABASE_URL + TURSO_AUTH_TOKEN
        ▼
Turso（远程 libSQL，单主区域 aws-ap-northeast-1）

本地开发不依赖 Turso：默认 file:./data/dev.db，pnpm dev 自动迁移 + 灌种子。
```

临时部署的寿命是**匿名项目级**的，不是每次 deploy 重新计时：

```
t0        vercel deploy --temporary
          ├─ 创建匿名项目 + 本次 deployment
          ├─ 打印 https://<name>.tmp.now 与 claim 链接
          └─ 项目在 t0 + 约 59 分钟过期

t0 + n   同一 .vercel/anonymous.json 再 deploy
          ├─ 生成新 deployment（同一域名）
          └─ 过期时刻仍是 t0 + 59 分钟，不会续期

过期前    打开 claim 链接 → 登录/手机验证 → 归到账号 → 可长期保留
过期后    域名失效；只能新建匿名项目（换干净目录或删除 .vercel/anonymous.json）
```

---

## 1. 前置条件

- Node.js 20.9+（仓库开发环境是 Node 24）、pnpm 10。
- Turso CLI 已登录（`~/.turso/turso`）；Vercel CLI v67 已安装
  （`~/.local/bin/vercel`），**当前未登录**。
- 能访问 Vercel / Turso API 的网络。中国大陆环境命令都要带代理：

```bash
export HTTPS_PROXY=http://127.0.0.1:7890 \
       HTTP_PROXY=http://127.0.0.1:7890 \
       ALL_PROXY=http://127.0.0.1:7890 \
       NO_PROXY=127.0.0.1,localhost,::1
```

- 仓库根会生成 `.vercel/`（关联信息、匿名 claim token、本地构建产物），
  已在 `.gitignore` 中。**不要提交 `.vercel/`，也不要把 claim 链接或 token
  写进文档、提交记录、聊天群或最终报告。** claim 链接等同于部署控制权，
  只交给负责人；需要备份时放在仓库外并设 600 权限。
- 已知阻塞：Vercel 账号的手机验证暂时无法完成，因此不能 `vercel login`，
  也不能 claim。匿名临时部署不依赖登录，是当前唯一可用的线上路径。

CLI 检查：

```bash
~/.turso/turso auth whoami          # 应输出已登录账号
~/.local/bin/vercel --version       # 67.x
```

### 1.1 本地 dev 用 `127.0.0.1` 打开

Next 16 的 dev server 默认只信任 `localhost`。若用 `http://127.0.0.1:3000` 打开，`/_next/*` 的 dev 资源会被当作跨源请求拦掉，服务端日志出现：

```
Blocked cross-origin request to Next.js dev resource ... from "127.0.0.1"
```

现象是页面能渲染、但客户端不 hydrate：点「加入購物車」或「確認付款」没有反应。`next.config.ts` 因此显式放行该 origin（`feat/storefront-ui` 的 `8744c1e` 已加入）：

```ts
const DEV_ALLOWED_ORIGINS = ['127.0.0.1'];

const nextConfig: NextConfig = {
  // ...
  allowedDevOrigins: DEV_ALLOWED_ORIGINS,
};
```

只影响 `next dev`，不影响生产构建；用 `localhost` 打开时行为不变。若本地分支的 `next.config.ts` 没有这一项，用 `127.0.0.1` 验收前先补上，否则按钮的点击不会触发任何客户端逻辑。

---

## 2. 环境变量

Vercel 部署至少需要两个变量；临时部署用 `--env` 传入，永久部署用项目环境变量：

| 变量 | 必填 | 值 | 作用 |
| --- | --- | --- | --- |
| `DATABASE_URL` | 是 | `libsql://agent-ready-shop-<org>.aws-ap-northeast-1.turso.io` | 远程 libSQL 地址；不要带 `https://` |
| `TURSO_AUTH_TOKEN` | 是 | `turso db tokens create` 的输出 | Turso 数据库凭证；只在当前 shell 与 Vercel 环境中出现 |
| `PUBLIC_BASE_URL` | 可选 | `https://<正式域名>`，无尾斜杠 | 生成 `handoff_url` 的显式覆盖；**临时部署不需要设置** |

`PUBLIC_BASE_URL` 的解析顺序（`src/server/deps.ts` 的 `baseUrlFromEnv`）：

1. `PUBLIC_BASE_URL`（显式配置，优先）；
2. `VERCEL_PROJECT_PRODUCTION_URL`（Vercel 永久域名，生产环境自动注入）；
3. `VERCEL_URL`（本次部署的域名，预览 / 匿名临时部署时只有这个）；
4. `http://localhost:3000`（本地回退）。

因此匿名临时部署不设置 `PUBLIC_BASE_URL` 时，`handoff_url` 会自动使用
`https://<本次部署域名>/c/<token>`，不会回退到 localhost。

可选变量：

| 变量 | 默认 | 何时设置 |
| --- | --- | --- |
| `MCP_API_KEY` | 未设置（开放） | 公开演示、或不想让任何人直接调 MCP 时；设置后 `/api/mcp` 要求 `Authorization: Bearer <key>` |
| `RANKING_BOOST_ENABLED` | `true` | 想关闭 D-06 商业加权时设 `false` |
| `RANKING_BOOST_MULTIPLIER` | `1.5` | 调整加权倍率（≥ 1） |
| `CART_RATE_LIMIT_PER_MINUTE` / `..._PER_HOUR` | `5` / `30` | 网页建车限流 |
| `CART_UPDATE_RATE_LIMIT_PER_MINUTE` / `..._PER_HOUR` | `30` / `300` | 网页改车限流 |

约束：

- 变量值是秘密：不要写进 `.env`、README、提交记录或聊天记录；本仓库
  `.env*` 已被忽略。
- `TURSO_AUTH_TOKEN` 可以不过期；轮换时新建 token、替换 Vercel 环境变量、
  重新部署。
- 临时部署的 `--env` 是**本次 deployment 级**的；即使之后 claim 成功，
  也要在 Vercel 项目设置里重新添加这些变量，永久部署才能用。

---

## 3. Turso：建库、迁移、种子

### 3.1 建库与取凭证

```bash
# 建库；不指定 region，使用默认 group（本机实测落在 aws-ap-northeast-1）
~/.turso/turso db create agent-ready-shop

# 已存在则复用，不要重复建
~/.turso/turso db show agent-ready-shop --url

# 建 token；只放进当前 shell，不要 echo
export DATABASE_URL="$(~/.turso/turso db show agent-ready-shop --url)"
export TURSO_AUTH_TOKEN="$(~/.turso/turso db tokens create agent-ready-shop)"
```

### 3.2 迁移 + 种子（本地跑，连远程库）

```bash
pnpm db:migrate
pnpm db:seed
```

`db:migrate` 按编号执行 `drizzle/0000_init.sql` 与
`drizzle/0001_product_image.sql`。0001 的 `ALTER TABLE ... ADD COLUMN`
没有 `IF NOT EXISTS`，迁移入口会容忍「duplicate column name」；全新库的
0000 已带 `image_url`，0001 会被安全跳过。

当前分支（`8d8dda5`，D-20 真实商品目录）的期望输出：

```
[db:seed] 完成：libsql://agent-ready-shop-<org>.aws-ap-northeast-1.turso.io
  商品 +90（共 90）
  评论 +200（共 200）
```

> 旧快照 `72aaf6a` 的期望是 31 商品 / 54 评论；D-20 合并真实目录后已变为
> 90 / 200。如果部署的是旧提交，数量按旧提交的 `data/products.json` 为准。

复核：

```bash
~/.turso/turso db shell agent-ready-shop \
  "select count(*) from products; select count(*) from reviews;"
# products=90, reviews=200（旧快照为 31 / 54）
```

再跑一次种子，期望 `+0 / 共 90`、`+0 / 共 200`。

### 3.3 目录升级时的注意点

- `db:seed` 对 products 是 `ON CONFLICT DO NOTHING`：**不会更新已存在行的
  名称、价格、图片、库存**。D-20 把 P001–P031 从旧商品换成了真实商品，
  只补种子会得到「旧行 + 新行」的混合目录，因此本次对演示库做了重置：
  先 `DROP TABLE` 九张业务表，再 `pnpm db:migrate && pnpm db:seed`。
  只有确认是演示库、没有真实订单时才能这样做；有真实数据时改用增量 SQL。
- `pnpm db:reset` 只删本地 `data/dev.db`，对远程库没有意义；不要拿它当远程重置。
- 迁移是手写幂等 DDL；生产不要为了「干净」反复删表。
- 以后改 schema：先改 `src/db/schema.ts` 与 `drizzle/` DDL，再对远程库执行
  `pnpm db:migrate`；不要在 Vercel 构建阶段跑迁移。
- 远程库没有自动备份；重要数据用
  `turso db export agent-ready-shop --output-file backup.db` 自行备份。

---

## 4. Vercel：匿名临时部署

### 4.1 先处理本地构建的 libSQL 原生包（macOS 必看）

`vercel deploy --temporary` 未登录时会走**本机构建**（输出里能看到
`Building your project locally…`），然后把 `.vercel/output` 上传。构建机上
`@libsql/client` 会把当前平台的原生 binding 打进函数：

- macOS arm64 构建 → 产物里是 `@libsql/darwin-arm64/index.node`；
- Vercel 函数跑 Linux → 加载这个 macOS binding 失败；
- 表现是**所有读库路由 500**（`/`、`/p/P001`、`/api/products`、`/api/mcp`），
  而静态 404 正常。

解决：构建前把对应 Linux 版本的 `@libsql/linux-*` 包放进 `node_modules`
（不进 git）。版本要和 `libsql` 一致（当前 `0.5.29`，由
`@libsql/client@0.18.0` 带入）：

```bash
LIBSQL_VERSION=0.5.29
for target in linux-arm64-gnu linux-x64-gnu; do
  tmp="$(mktemp -d)"
  npm pack "@libsql/${target}@${LIBSQL_VERSION}" --pack-destination "$tmp" >/dev/null
  rm -rf "node_modules/@libsql/${target}"
  mkdir -p "node_modules/@libsql/${target}"
  tar -xzf "$tmp/libsql-${target}-${LIBSQL_VERSION}.tgz" \
    -C "node_modules/@libsql/${target}" --strip-components=1
done
```

- 当前构建机是 arm64 Mac，函数配置也是 `architecture: arm64`，实际生效的是
  `linux-arm64-gnu`；同时放 `linux-x64-gnu` 作为平台变化的保险。
- 这两个包只存在于本地 `node_modules`，`pnpm install` 可能按当前平台清掉它们；
  **每次重新部署前确认 `node_modules/@libsql/linux-*/index.node` 还在**。
- 正常登录后的 Vercel 远程构建会在 Linux 构建机上安装正确的包，一般不需要
  这段本地补包；它只针对匿名临时部署的「本机构建」路径。

### 4.2 部署命令

```bash
export DATABASE_URL="$(~/.turso/turso db show agent-ready-shop --url)"
export TURSO_AUTH_TOKEN="$(~/.turso/turso db tokens create agent-ready-shop)"

~/.local/bin/vercel deploy --temporary --yes --force \
  --env "DATABASE_URL=$DATABASE_URL" \
  --env "TURSO_AUTH_TOKEN=$TURSO_AUTH_TOKEN"
```

- 不要加 `--prod`；匿名部署本身就是 production target，但不会创建永久
  production deployment。
- `--force` 用于避免「没有变更」时复用旧部署；临时部署每次都会本机构建。
- 输出里会给出：

```
▲ Temporary       https://<随机名>.tmp.now
> This deployment expires in <N> minutes. Claim it to keep it live
  (don't share this link): <claim-url>
```

记录部署 URL 和剩余时间；claim 链接只给负责人。`N` 会随着重复部署变小，
因为过期时刻由匿名项目创建时间决定。

### 4.3 备份匿名状态（仓库外）

`.vercel/anonymous.json` 含 claim token，不能提交；部署后复制到仓库外并设
600 权限：

```bash
install -d -m 700 "$HOME/agent-ready-shop-notes"
cp .vercel/anonymous.json "$HOME/agent-ready-shop-notes/vercel-temp-deploy.json"
chmod 600 "$HOME/agent-ready-shop-notes/vercel-temp-deploy.json"
```

### 4.4 账号可用后：claim / 永久化

1. 在过期前打开 CLI 打印的 claim 链接，登录 Vercel 并完成手机验证，点击
   claim。claim 成功后，临时项目会归到账号下，域名可以继续使用。
2. 本地登录并关联项目：

```bash
~/.local/bin/vercel login
~/.local/bin/vercel link --yes
```

3. 把数据库变量加成**项目环境变量**（临时部署的 `--env` 不会自动迁移）：

```bash
printf '%s' "$DATABASE_URL"     | ~/.local/bin/vercel env add DATABASE_URL production
printf '%s' "$TURSO_AUTH_TOKEN" | ~/.local/bin/vercel env add TURSO_AUTH_TOKEN production
```

4. 首次永久部署拿域名：

```bash
~/.local/bin/vercel --prod --yes
# 形如 https://agent-ready-shop-xxx.vercel.app
```

5. 设 `PUBLIC_BASE_URL` 后再部署一次，让 `handoff_url` 固定到正式域名：

```bash
PROD_URL='https://agent-ready-shop-xxx.vercel.app'   # 换成上一步真实域名
printf '%s' "$PROD_URL" | ~/.local/bin/vercel env add PUBLIC_BASE_URL production
~/.local/bin/vercel --prod --yes
```

6. 可选：给 MCP 加 Bearer 凭证，加在 Vercel 环境变量即可：

```bash
export MCP_API_KEY="$(openssl rand -hex 32)"
printf '%s' "$MCP_API_KEY" | ~/.local/bin/vercel env add MCP_API_KEY production
~/.local/bin/vercel --prod --yes
# 客户端改为 Authorization: Bearer <MCP_API_KEY>
```

7. 永久化后把客户端里的临时 `*.tmp.now` 地址换成正式域名。

> 如果 claim 时已经过期，claim 链接会失效；只能重新建匿名项目并重新验证，
> 之前那次的部署 URL 不会恢复。

---

## 5. 远程 MCP

部署完成后地址是：

```
https://<部署域名>/api/mcp
```

当前是 **无鉴权** 开放（`MCP_API_KEY` 未设置）。Transport 是 Streamable HTTP、
无状态、JSON 响应；没有 session id，每个 POST 自包含。7 个工具：

```
search_products, get_product, check_availability, get_reviews,
create_cart, get_cart, update_cart
```

没有成交工具（D-09）：成交只能由人打开 `handoff_url` 点一次。

客户端配置示例（URL 换成自己的域名）：

```json
{
  "mcpServers": {
    "agent-ready-shop": {
      "type": "http",
      "url": "https://<部署域名>/api/mcp"
    }
  }
}
```

curl 自检：

```bash
curl -sS "https://<部署域名>/api/mcp" \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

期望 `result.tools` 恰好 7 个，名字与上面一致。

生产建议：在 Vercel 环境变量加 `MCP_API_KEY`（临时部署用 `--env` 再传一次），
客户端认证选 Bearer 并填该 key；否则任何知道 URL 的人都能建车并占用 24h
库存。MCP 侧应用层限流尚未实现。

Claude / ChatGPT 的 UI 入口见 `docs/api.md` §2.1。

---

## 6. 线上验证清单（2026-11-27 实测）

以下结果来自当前分支 `8d8dda5` 的匿名临时部署；把 `<BASE>` 换成真实域名。
旧快照的 31 / 54 数量已不适用，当前种子是 90 / 200。

### 6.1 页面与接口

```bash
BASE='https://<name>.tmp.now'
for p in / /p/P001 /api/products /api/mcp; do
  curl -sS -o /dev/null -w "$p %{http_code}\n" "$BASE$p"
done
```

实测：

| 路径 | 结果 |
| --- | --- |
| `/` | `200`，HTML 含真实商品名（如「貓罐補水體驗組」） |
| `/p/P001` | `200` |
| `/api/products` | `200`，`total=90`，商品带 `image_url` |
| `/api/mcp`（GET） | `405`（只接受 POST） |

### 6.2 建车、交接链接、安全响应头

```bash
BASE='https://<name>.tmp.now'
UUID="$(uuidgen | tr '[:upper:]' '[:lower:]')"
curl -sS -X POST "$BASE/api/carts" \
  -H "Origin: $BASE" \
  -H "Idempotency-Key: $UUID" \
  -H 'content-type: application/json' \
  -d '{"items":[{"product_id":"P001","quantity":1}]}' | tee /tmp/cart.json
```

实测：`HTTP 201`；返回 `handoff_url` 形如
`https://<name>.tmp.now/c/<token>`，前缀就是本次部署域名（`VERCEL_URL` 回退
生效，无需 `PUBLIC_BASE_URL`）；`quote.total=349`。

```bash
HANDOFF="$(jq -r .handoff_url /tmp/cart.json)"
curl -sSI "$HANDOFF" | grep -iE 'x-robots-tag|referrer-policy|cache-control'
```

实测：

```
x-robots-tag: noindex, nofollow
referrer-policy: no-referrer
cache-control: private, no-cache, no-store, max-age=0, must-revalidate
```

`Cache-Control` 是 Next.js 生成的组合值，其中包含 `no-store`；不要只按
字符串完全相等断言。

### 6.3 成交与收据

```bash
TOKEN="${HANDOFF##*/}"
QUOTE="$(jq -r .quote.id /tmp/cart.json)"
curl -sS -X POST "$BASE/api/handoffs/$TOKEN/confirm" \
  -H "Origin: $BASE" \
  -H 'content-type: application/json' \
  -d "{\"recipient\":{\"name\":\"測試\",\"phone\":\"<測試手機>\",\"address\":\"<測試地址>\"},\"quote_id\":\"$QUOTE\"}"
```

实测：`HTTP 201`，返回 `order.status=confirmed`、`payment.method=simulated`、
`pricing.total=349`。

```bash
curl -sS "$BASE/c/$TOKEN" -o /tmp/receipt.html
grep -c '訂購總額' /tmp/receipt.html   # 1
grep -c '模擬付款' /tmp/receipt.html   # 1
```

收据页 `HTTP 200`，同时仍带 `X-Robots-Tag: noindex, nofollow`、
`Referrer-Policy: no-referrer`、`Cache-Control: ... no-store ...`。

### 6.4 远程 MCP（官方 SDK）

脚本放 `/tmp`，用仓库 `node_modules` 里的 SDK；Node 24 需要
`NODE_USE_ENV_PROXY=1` 才会让 `fetch` 走代理：

```js
// /tmp/verify-mcp.mjs；在仓库根执行
import { createRequire } from 'node:module';

const require = createRequire(`${process.cwd()}/`);
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require(
  '@modelcontextprotocol/sdk/client/streamableHttp.js',
);

const client = new Client({ name: 'deploy-verify', version: '0.0.0' });
await client.connect(new StreamableHTTPClientTransport(new URL(process.env.MCP_URL)));
const tools = (await client.listTools()).tools.map((t) => t.name).sort();
console.log('tools:', tools.join(','));
const result = await client.callTool({
  name: 'search_products',
  arguments: { q: '貓', limit: 3 },
});
console.log(JSON.stringify(result).slice(0, 800));
await client.close();
```

```bash
MCP_URL="https://<name>.tmp.now/api/mcp" NODE_USE_ENV_PROXY=1 node /tmp/verify-mcp.mjs
```

实测：

```
tools: check_availability,create_cart,get_cart,get_product,get_reviews,search_products,update_cart
```

7 个工具齐全；`search_products` 传 `q:"貓"` 返回 3 个商品
（P026 機能優格丁、P005 貓咪餐包、P063 貓咪 95% 鮮食主食餐包），
说明远程 MCP 与 Turso 数据链路正常。

### 6.5 数据库计数

```bash
~/.turso/turso db shell agent-ready-shop \
  "select count(*) from products; select count(*) from reviews;"
# 90 / 200（旧快照 72aaf6a 为 31 / 54）
```

---

## 7. 已知边界 / 风险

- **临时部署只有约 59 分钟**：从匿名项目创建时开始计时，不是每次部署续期；
  过期后域名失效。claim 需要 Vercel 账号，而账号目前被手机验证挡住——这是
  当前最大的已知阻塞。
- **匿名部署不适合放真实数据**：没有账号归属、没有 SLA，过期即失效；
  只用于演示/验收。真实数据应先 claim 或永久部署，并另行评估隐私与备份。
- **本地构建的 libSQL 原生包**：macOS 上做匿名临时部署必须手动补 Linux
  binding，否则所有读库路由 500；详见 §4.1。这是临时部署特有的坑，不是
  产品代码 bug。
- **MCP 默认开放**：不设 `MCP_API_KEY` 时任何知道 URL 的人都能建车并占用
  24h 库存。公开演示建议加 key，或在前端加 WAF/网关限流。
- **限流按 IP**：同一 NAT 后的多人共享额度；取不到 IP 时退化为固定共享桶。
  Vercel 会注入 `X-Forwarded-For`，不要自建会覆盖/伪造它的代理。
- **免费额度**：Vercel Hobby 与 Turso 免费层都有带宽/存储/行读取上限；
  演示前确认额度，生产流量需要升级。Vercel 函数有执行时长上限，本 MCP
  是无状态短请求，影响较小。
- **单区域**：Vercel 函数与 Turso 数据库都按单区域部署（Turso 建库时选定
  `aws-ap-northeast-1`）；跨区域访问有额外延迟，不做多区域复制。
- **无分布式锁**：远端 Turso 的并发语义与本地 SQLite 文件锁不同；极端的
  建车/取消并发仍以条件更新与唯一约束兜底，未做分布式锁（见
  `docs/api.md` §6）。
- **无备份/定时任务**：Turso 免费层没有自动备份；重要数据用
  `turso db export` 自行备份。
- **`*.tmp.now` 在中国大陆可能不稳定**；面试/演示前用目标网络实测。
- **不要在 Vercel 构建阶段跑迁移**：页面是 `force-dynamic`，构建不读库；
  迁移与种子在本地对远程库执行一次即可。
- **不要提交 `.vercel/`、token、claim 链接**：它们都是凭证。

---

## 8. 重新部署与回滚

### 8.1 临时部署重新跑（约 1 分钟）

先确认数据库环境变量和 Linux binding 还在，然后重跑：

```bash
cd /path/to/agent-ready-shop
export DATABASE_URL="$(~/.turso/turso db show agent-ready-shop --url)"
export TURSO_AUTH_TOKEN="$(~/.turso/turso db tokens create agent-ready-shop)"
~/.local/bin/vercel deploy --temporary --yes --force \
  --env "DATABASE_URL=$DATABASE_URL" \
  --env "TURSO_AUTH_TOKEN=$TURSO_AUTH_TOKEN"
```

如果匿名项目已经过期，CLI 会提示需要重新建项目；删除 `.vercel/anonymous.json`
后重跑会创建新的匿名项目、重新获得约 59 分钟（旧 claim 链接随之失效；
如果还要 claim，先备份/使用旧链接）。也可以换一个干净 checkout/目录来部署，
效果相同。

### 8.2 永久部署重新跑

```bash
~/.local/bin/vercel --prod --yes
```

环境变量不变时不需要重新 `env add`；改了变量要重新部署才生效。

### 8.3 回滚

- 已登录的 Vercel 项目：`vercel list` 看历史，`vercel rollback <deployment>`
  回滚；匿名临时项目没有这个能力，只能重新部署旧提交。
- 数据库不可回滚：迁移是增量 DDL，不删数据；需要回到某个数据快照时，
  先 `turso db export` 备份，再新建库并更新 `DATABASE_URL` /
  `TURSO_AUTH_TOKEN`，不要直接删生产表。
