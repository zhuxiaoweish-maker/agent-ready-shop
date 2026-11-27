# 部署：Vercel + Turso

本文是可复现的生产部署步骤。目标拓扑：

```
GitHub（feat/storefront-ui）
        │  vercel link + vercel --prod
        ▼
Vercel（Next.js App Router，Node.js Functions）
        │  libSQL over HTTPS
        │  DATABASE_URL + TURSO_AUTH_TOKEN
        ▼
Turso（远程 libSQL，单主区域）

本地开发不依赖 Turso：默认 file:./data/dev.db，pnpm dev 自动迁移 + 灌种子。
```

网页、REST 与远程 MCP（`/api/mcp`）都跑在同一个 Vercel 项目里，共用同一份
`src/domain/` 与同一个 Turso 数据库；没有第二个服务、没有队列、没有定时任务。

---

## 1. 前置条件

- Node.js 20.9+（仓库开发环境是 Node 24）、pnpm 10。
- 一个 Vercel 账号和一个 Turso 账号（GitHub 登录即可）。
- 部署到生产需要登录，CLI 的登录态**不属于仓库**，不要提交。

CLI 不是仓库依赖，装到用户目录即可：

```bash
# Vercel（本机实测 v67；装到 ~/.local，避免写系统目录）
npm i -g vercel@latest --prefix "$HOME/.local"
export PATH="$HOME/.local/bin:$PATH"
vercel --version

# Turso（官方安装脚本；会装到 ~/.turso）
curl -sSfL https://get.tur.so/install.sh | bash
export PATH="$HOME/.turso:$PATH"
turso --version
```

> 在中国大陆网络下，npm 大包建议直连 registry，Vercel / Turso API 走本机代理：
> `export HTTPS_PROXY=http://127.0.0.1:7890 HTTP_PROXY=http://127.0.0.1:7890 ALL_PROXY=http://127.0.0.1:7890 NO_PROXY=127.0.0.1,localhost,::1`。
> 代理只影响命令环境，不会写进仓库。

登录（浏览器授权，CLI 会等待回调）：

```bash
vercel login          # 设备授权页会打印 https://vercel.com/oauth/device?user_code=...
turso auth login      # 浏览器打开 app.turso.tech 登录并授权 CLI
```

---

## 2. 环境变量

Vercel 的 **Production** 环境至少需要下面三个：

| 变量 | 必填 | 值 | 作用 |
| --- | --- | --- | --- |
| `DATABASE_URL` | 是 | `libsql://agent-ready-shop-<org>.turso.io` | 远程 libSQL 地址；不要带 `https://` |
| `TURSO_AUTH_TOKEN` | 是 | `turso db tokens create` 的输出 | Turso 数据库凭证；**只在 Vercel 与本地临时 shell 中出现** |
| `PUBLIC_BASE_URL` | 推荐显式设置 | `https://<生产域名>`，无尾斜杠 | 生成 `handoff_url`；不设置时 Vercel 会用 `VERCEL_PROJECT_PRODUCTION_URL` / `VERCEL_URL` 兜底，本地回退 `http://localhost:3000` |

可选/按需：

| 变量 | 默认 | 何时设置 |
| --- | --- | --- |
| `MCP_API_KEY` | 未设置（开放） | 公开演示、或不想让任何人直接调 MCP 时；设置后 `/api/mcp` 要求 `Authorization: Bearer <key>` |
| `RANKING_BOOST_ENABLED` | `true` | 想关闭 D-06 商业加权时设 `false` |
| `RANKING_BOOST_MULTIPLIER` | `1.5` | 调整加权倍率（≥ 1） |
| `CART_RATE_LIMIT_PER_MINUTE` / `..._PER_HOUR` | `5` / `30` | 网页建车限流 |
| `CART_UPDATE_RATE_LIMIT_PER_MINUTE` / `..._PER_HOUR` | `30` / `300` | 网页改车限流 |

约束：

- `PUBLIC_BASE_URL` 是显式覆盖，优先于 Vercel 平台注入的
  `VERCEL_PROJECT_PRODUCTION_URL` / `VERCEL_URL`；生产仍建议显式设置，避免预览
  域名或平台变量变化导致 `handoff_url` 漂移。本地不设置时回退 `http://localhost:3000`。
- 变量值是秘密：不要写进 `.env`、README、提交记录或聊天记录；本仓库 `.env*` 已被忽略。
- `TURSO_AUTH_TOKEN` 用 `never` 过期（默认）也可以；轮换时新建 token、覆盖 Vercel 变量、重新部署。

---

## 3. Turso：建库、迁移、种子

```bash
# 1) 建库（区域不填则取离本机最近的区域；--group default 失败就去掉）
turso db create agent-ready-shop --group default

# 2) 取地址
turso db show agent-ready-shop --url
# 形如 libsql://agent-ready-shop-<org>.turso.io

# 3) 建 token（只放进当前 shell / Vercel；不要 echo）
export DATABASE_URL="$(turso db show agent-ready-shop --url)"
export TURSO_AUTH_TOKEN="$(turso db tokens create agent-ready-shop)"

# 4) 用远程库跑迁移 + 种子（脚本读取 DATABASE_URL / TURSO_AUTH_TOKEN）
pnpm db:migrate
pnpm db:seed
```

期望输出（种子是幂等的，重复跑不会翻倍）：

```
[db:seed] 完成：libsql://...
  商品 +31（共 31）
  评论 +54（共 54）
```

验证：

```bash
turso db shell agent-ready-shop \
  "SELECT (SELECT count(*) FROM products) AS products, (SELECT count(*) FROM reviews) AS reviews;"
# products=31, reviews=54

# 再跑一次，期望 +0 / 共 31、+0 / 共 54
pnpm db:seed
```

注意：

- `pnpm db:reset` 只删**本地** `data/dev.db`，对远程库没有意义；远程不要用它。
- 迁移是手写幂等 DDL（`drizzle/0000_init.sql`），可以重复执行；不要为了「干净」删库。
- 若之后要改 schema，先改 `src/db/schema.ts` 与 DDL，再跑迁移；生产不要在 Vercel 构建里跑迁移。
- 本地临时验证可把 `DATABASE_URL` 指向 `file:/tmp/...`，不会碰线上库。

---

## 4. Vercel：link、环境变量、部署

在仓库根执行（`vercel` 会在本地生成 `.vercel/`，该目录只用于关联，**不要提交**）：

```bash
vercel login
vercel link --yes            # 交互里项目名用 agent-ready-shop；scope 用默认个人 scope
```

首次创建项目也可以直接：

```bash
vercel --prod --yes --project agent-ready-shop --create-if-missing
```

但推荐先 `vercel link --yes` 把项目与当前目录关联，再设置变量。设置 Production 变量：

```bash
# 值从 stdin 传入，避免出现在命令参数 / shell history 里
printf '%s' "$DATABASE_URL"     | vercel env add DATABASE_URL production
printf '%s' "$TURSO_AUTH_TOKEN" | vercel env add TURSO_AUTH_TOKEN production

# 首轮可不设 PUBLIC_BASE_URL（Vercel 会用平台 URL 兜底）
vercel --prod --yes
```

从部署输出里取生产域名（形如 `https://agent-ready-shop-xxx.vercel.app`），然后：

```bash
PROD_URL='https://agent-ready-shop-xxx.vercel.app'   # 换成上一步的真实域名
printf '%s' "$PROD_URL" | vercel env add PUBLIC_BASE_URL production
vercel --prod --yes                                  # 第二次部署，显式 PUBLIC_BASE_URL 生效
```

如果变量已存在，加 `--force`：

```bash
printf '%s' "$PROD_URL" | vercel env add PUBLIC_BASE_URL production --force
```

可选：给 MCP 加 Bearer 凭证（公开演示建议加）：

```bash
export MCP_API_KEY="$(openssl rand -hex 32)"
printf '%s' "$MCP_API_KEY" | vercel env add MCP_API_KEY production
vercel --prod --yes
# 客户端改为 Authorization: Bearer <MCP_API_KEY>
```

获取部署 ID / 查看状态：

```bash
vercel inspect "$PROD_URL"        # 输出里有 deployment id、状态、构建日志入口
vercel logs "$PROD_URL"
```

> 代理注意：`vercel` 是原生二进制，若登录/部署卡在网络上，先确认 `HTTPS_PROXY`
> 在命令环境里；npm 安装阶段可临时直连 registry（`unset HTTPS_PROXY`），
> API 调用再带上代理。不要为了绕过网络改产品代码，也不要换平台。

---

## 5. 远程 MCP

部署完成后，地址是：

```
https://<生产域名>/api/mcp
```

Transport 是 **Streamable HTTP、无状态、JSON 响应**；没有 session id，每个 POST 自包含。
7 个工具：

```
search_products, get_product, check_availability, get_reviews,
create_cart, get_cart, update_cart
```

没有成交工具（这是刻意的，D-09）：成交只能由人打开 `handoff_url` 点一次。

客户端配置示例（支持 Streamable HTTP 的客户端；URL 换成自己的域名）：

```json
{
  "mcpServers": {
    "agent-ready-shop": {
      "type": "http",
      "url": "https://agent-ready-shop-xxx.vercel.app/api/mcp"
    }
  }
}
```

Claude / ChatGPT 的 UI 入口见 `docs/api.md` §2.1；配置了 `MCP_API_KEY` 时认证选
Bearer 并填该 key，否则选 None。

curl 自检：

```bash
curl -sS "https://<生产域名>/api/mcp" \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

期望 `result.tools` 恰好 7 个，名字与上面一致。

---

## 6. 线上验证清单

以下命令把 `<PROD>` 换成真实域名；建议全部记录下来作为部署证据。

### 6.1 页面与状态码

```bash
curl -sS -o /dev/null -w '%{http_code}\n' "https://<PROD>/"          # 200
curl -sS -o /dev/null -w '%{http_code}\n' "https://<PROD>/p/P001"    # 200
curl -sS -o /dev/null -w '%{http_code}\n' "https://<PROD>/c/unknown" # 404
```

### 6.2 建车并拿交接链接（REST）

```bash
BASE="https://<PROD>"
RESP="$(curl -sS -X POST "$BASE/api/carts" \
  -H "Origin: $BASE" \
  -H "Idempotency-Key: $(uuidgen)" \
  -H 'content-type: application/json' \
  -d '{"items":[{"product_id":"P001","quantity":1}]}')"
echo "$RESP" | jq -r '.handoff_url, .id'
# handoff_url 必须以 https://<PROD>/c/ 开头
TOKEN="$(echo "$RESP" | jq -r '.handoff_url' | sed 's#.*/c/##')"
curl -sS -o /dev/null -w '%{http_code}\n' "$BASE/c/$TOKEN"   # 200
```

### 6.3 交接页安全响应头

```bash
curl -sSI "$BASE/c/<token>" | grep -iE 'x-robots-tag|referrer-policy|cache-control'
# x-robots-tag: noindex, nofollow
# referrer-policy: no-referrer
# cache-control: no-store
```

### 6.4 MCP 工具清单与搜索

用官方 SDK（仓库已依赖 `@modelcontextprotocol/sdk`）写一个临时脚本放 `/tmp`，
连 `https://<PROD>/api/mcp`，做 `initialize` + `tools/list` + 一次
`search_products`：

```js
// /tmp/verify-mcp.mjs；在仓库根执行 node /tmp/verify-mcp.mjs
// 脚本在 /tmp，用 createRequire 从当前仓库的 node_modules 解析 SDK
import { createRequire } from 'node:module';

const require = createRequire(`${process.cwd()}/`);
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require(
  '@modelcontextprotocol/sdk/client/streamableHttp.js',
);

const url = new URL(process.env.MCP_URL);
const client = new Client({ name: 'deploy-verify', version: '0.0.0' });
await client.connect(new StreamableHTTPClientTransport(url));
const tools = (await client.listTools()).tools.map((t) => t.name).sort();
console.log('tools:', tools.join(','));
const result = await client.callTool({
  name: 'search_products',
  arguments: { q: '', limit: 3 },
});
console.log(JSON.stringify(result).slice(0, 800));
await client.close();
```

```bash
MCP_URL="https://<PROD>/api/mcp" node /tmp/verify-mcp.mjs
```

期望工具列表恰好是：

```
check_availability, create_cart, get_cart, get_product, get_reviews,
search_products, update_cart
```

### 6.5 数据库计数

```bash
turso db shell agent-ready-shop \
  "SELECT (SELECT count(*) FROM products), (SELECT count(*) FROM reviews);"
```

### 6.6 已知边界 / 风险

- **MCP 默认开放**：不设 `MCP_API_KEY` 时，任何知道 URL 的人都能建车并占用 24h 库存。
  公开演示务必加 key，或在 Vercel 前面加 WAF/网关限流；MCP 侧应用层限流尚未实现。
- **限流按 IP**：同一 NAT 后的多人共享额度；取不到 IP 时退化为固定共享桶。Vercel
  会注入 `X-Forwarded-For`，不要自建会覆盖/伪造它的代理。
- **免费额度**：Vercel Hobby 与 Turso 免费层都有带宽/存储/行读取上限；演示前确认额度，
  生产流量需要升级。Vercel 函数有执行时长上限，长时间流式连接会被截断（本 MCP 无状态、
  短请求，影响较小）。
- **单区域**：Vercel 函数与 Turso 数据库都按单区域部署（Turso 建库时选定最近区域）；
  跨区域访问有额外延迟，不做多区域复制。
- **无分布式锁**：远端 Turso 的并发语义与本地 SQLite 文件锁不同；极端的建车/取消并发
  仍以条件更新与唯一约束兜底，未做分布式锁（见 `docs/api.md` §6）。
- **无备份/定时任务**：Turso 免费层没有自动备份；重要数据请用
  `turso db export agent-ready-shop --output-file backup.db` 自行备份。
- **`*.vercel.app` 在中国大陆可能不稳定**；面试/演示前用目标网络实测。
- **不要在 Vercel 构建阶段跑迁移**：页面是 `force-dynamic`，构建不读库；迁移与种子在
  本地对远程库执行一次即可。

---

## 7. 回滚与重部署

```bash
# 查看历史部署
vercel list

# 回滚到上一个生产部署（换成真实 deployment id 或 URL）
vercel rollback <deployment-id-or-url>

# 代码推送后重新部署（不改变环境变量）
vercel --prod --yes
```

数据库不可回滚：`db:migrate` 是幂等 DDL，不删除数据；如果要重建，先备份再新建库并
更新 `DATABASE_URL` / `TURSO_AUTH_TOKEN`。
