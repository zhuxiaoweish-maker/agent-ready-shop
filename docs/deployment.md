# 部署：Netlify（长期公网）+ Turso（Vercel 临时部署存档）

> 最后验证：2026-11-28，分支 `deploy/netlify`（基于 `feat/storefront-ui` @ `e6e2e86`）。
>
> 工具面：2026-11-28 起 MCP 为 **8 个工具**（新增只读 `get_review_summary`）。本文 §4.5 / §7.4 的实测记录若早于该变更，保留当时的 7 个并已加注；重新部署后按 8 个验收。
>
> **当前线上形态**：Netlify 长期部署 **https://agent-ready-shop.netlify.app**，
> 没有过期时间。Next.js 16.4.6 由 Netlify 官方 OpenNext adapter
> （`@netlify/plugin-nextjs` 5.16.9）运行；数据库是 Turso 单库
> `agent-ready-shop`（`aws-ap-northeast-1`），网页、REST 与远程 MCP 共用
> 同一个库。
>
> **Vercel 路线已排除**：Vercel 账号的手机号被临时封禁 12 小时，无法完成
> 账号验证；匿名临时部署只有约 59 分钟寿命，不能作为交付地址。Netlify 与
> Render 都是候选，本次选 Netlify（GitHub 登录、免费长期站点、官方支持
> Next.js 16）。本文 §4 是 Netlify 长期部署，§5 起保留 Vercel 的完整踩坑
> 记录作为存档。

目标拓扑：

```
本地 worktree（deploy/netlify）
        │  netlify deploy --build --prod
        │  本机构建：pnpm build（Next 16 / Turbopack）
        │  @netlify/plugin-nextjs 打包 .next → Netlify Function
        ▼
Netlify（Node.js Function，nodejs24.x，区域 cmh / us-east-2）
        │  libSQL over HTTPS
        │  DATABASE_URL + TURSO_AUTH_TOKEN（站点环境变量）
        ▼
Turso（远程 libSQL，单主区域 aws-ap-northeast-1）

交接链接的域名来自 PUBLIC_BASE_URL（Netlify 不会注入 VERCEL_*）。

本地开发不依赖 Turso：默认 file:./data/dev.db，pnpm dev 自动迁移 + 灌种子。
```

---

## 1. 前置条件

- Node.js 20.9+（仓库开发环境是 Node 24）、pnpm 10。
- Turso CLI 已登录（`~/.turso/turso`）。
- Netlify CLI 27.20.1 已装在仓库外（`~/.local/share/netlify-cli`），**已登录**
  （GitHub，账号 `zhuxiaoweish@gmail.com` / team `zhuxiaoweish-maker’s team`，
  Free 计划）。
- Vercel CLI v67 仍装着（`~/.local/bin/vercel`），**当前未登录**；Vercel 账号
  的手机号被临时封 12 小时，这条路线只作存档。
- 能访问 Netlify / Vercel / Turso API 的网络。中国大陆环境命令都要带代理：

```bash
export HTTPS_PROXY=http://127.0.0.1:7890 \
       HTTP_PROXY=http://127.0.0.1:7890 \
       ALL_PROXY=http://127.0.0.1:7890 \
       NO_PROXY=127.0.0.1,localhost,::1
```

- 仓库根会生成 `.vercel/`（Vercel 关联信息、匿名 claim token、本地构建产物）
  与 `.netlify/`（site id）；两者都已在 `.gitignore` 中。**不要提交它们，
  也不要把 token、claim 链接、Turso/Netlify 凭证写进文档、提交记录、聊天
  群或最终报告。** 这些等同部署控制权，只放在负责人机器上；备份放仓库外
  并设 600 权限（本次备份在 `~/agent-ready-shop-notes/netlify-deploy.*`）。
- 已知阻塞（Vercel 存档）：Vercel 账号的手机验证暂时无法完成（临时封 12 小时），
  因此不能 `vercel login`，也不能 claim 匿名项目。Netlify 不需要手机号，
  已是当前交付路径。

CLI 检查：

```bash
~/.turso/turso auth whoami          # 应输出已登录账号
~/.local/share/netlify-cli/node_modules/.bin/netlify status   # 应显示邮箱与 team
~/.local/bin/vercel --version       # 67.x（存档，未登录）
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

**Netlify 生产必须三个都设**（写在站点环境变量里，见 §4.2）；Vercel 临时部署
至少两个，用 `--env` 按 deployment 传入：

| 变量 | 必填 | 值 | 作用 |
| --- | --- | --- | --- |
| `DATABASE_URL` | 是 | `libsql://agent-ready-shop-<org>.aws-ap-northeast-1.turso.io` | 远程 libSQL 地址；不要带 `https://` |
| `TURSO_AUTH_TOKEN` | 是 | `turso db tokens create` 的输出 | Turso 数据库凭证；只放在站点环境变量或当前 shell |
| `PUBLIC_BASE_URL` | Netlify 必填 / Vercel 可选 | `https://<正式域名>`，无尾斜杠 | 生成 `handoff_url` 的显式覆盖；**Netlify 不注入 `VERCEL_*`，不设会退回 localhost** |

`PUBLIC_BASE_URL` 的解析顺序（`src/server/deps.ts` 的 `baseUrlFromEnv`）：

1. `PUBLIC_BASE_URL`（显式配置，优先）；
2. `VERCEL_PROJECT_PRODUCTION_URL`（Vercel 永久域名，生产环境自动注入）；
3. `VERCEL_URL`（本次部署的域名，预览 / 匿名临时部署时只有这个）；
4. `http://localhost:3000`（本地回退）。

因此在 Netlify 上**必须显式设置** `PUBLIC_BASE_URL`；Vercel 匿名临时部署
不设也能自动用 `https://<本次部署域名>/c/<token>`，不会回退到 localhost。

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
- `TURSO_AUTH_TOKEN` 可以不过期；轮换时新建 token、替换站点环境变量
  （Netlify：`netlify env:set ... --secret`）并重新部署。
- 临时部署的 `--env` 是**本次 deployment 级**的；即使之后 claim 成功，
  也要在 Vercel 项目设置里重新添加这些变量，永久部署才能用。
- Netlify 的变量按 context 存：本次同时设了 `production` 与 `deploy-preview`，
  `TURSO_AUTH_TOKEN` 是 secret（写入后不可读回）；改完变量要重新部署才生效。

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

## 4. Netlify：长期公网部署（当前线上）

**站点**：<https://agent-ready-shop.netlify.app>（site id
`3984414e-b024-4eae-a5e4-011c26adf071`，team `zhuxiaoweish-maker’s team`，
Free 计划）。2026-11-28 首次部署，**没有过期时间**。站点是「手动部署」形态：
本地 worktree 构建后由 Netlify CLI 上传，没有连接 Git 仓库。

### 4.1 为什么是 Netlify

- Netlify 官方支持 Next.js 16（OpenNext adapter，零配置，见
  <https://www.netlify.com/changelog/next-js-16-deploy-on-netlify/>）；
- 免费计划即可长期持有 `*.netlify.app` 域名，没有 Vercel 匿名部署那种
  59 分钟倒计时；
- 用 GitHub 登录即可，不需要手机号（Vercel 的手机验证被封 12 小时）；
- 静态资源走 CDN，函数常驻，不会像 Render 免费层那样休眠；
- 备用方案 Render 需要用户手动在 dashboard 连 GitHub 仓库并配
  `render.yaml`，能省则省。

### 4.2 一次性准备（已做完，换机器时照做）

CLI 不进仓库依赖，装在仓库外的工具目录（避免把 900+ 个包塞进
`package.json`）：

```bash
mkdir -p ~/.local/share/netlify-cli && cd ~/.local/share/netlify-cli
printf '{"name":"netlify-cli-local","private":true,"version":"1.0.0"}\n' > package.json
pnpm add netlify-cli@latest        # 2026-11-28 装的是 27.20.1
./node_modules/.bin/netlify --version
```

登录（会打开浏览器，用 GitHub / Google / email 授权，不需要手机号）：

```bash
~/.local/share/netlify-cli/node_modules/.bin/netlify login
```

建站并关联 worktree：

```bash
cd /Users/zxw/agent-ready-shop-wt/netlify-deploy
netlify sites:create --name agent-ready-shop   # 被占用就换 agent-ready-shop-shepherd
netlify link --id 3984414e-b024-4eae-a5e4-011c26adf071
```

`netlify link` 会写 `.netlify/state.json`（只有 site id，不是秘密），并自动
把 `.netlify` 加进 `.gitignore`；**不要提交**。

环境变量（production 与 deploy-preview 都要，来自站点设置而不是仓库）：

```bash
netlify env:set DATABASE_URL "$DATABASE_URL" --context production deploy-preview
netlify env:set TURSO_AUTH_TOKEN "$TURSO_AUTH_TOKEN" --context production deploy-preview --secret
netlify env:set PUBLIC_BASE_URL "https://agent-ready-shop.netlify.app" --context production deploy-preview
```

| 变量 | 值 | 说明 |
| --- | --- | --- |
| `DATABASE_URL` | `libsql://agent-ready-shop-<org>.aws-ap-northeast-1.turso.io` | 不能带 `https://` |
| `TURSO_AUTH_TOKEN` | `turso db tokens create`（本次新建，`never` 过期） | 设为 secret，之后不可读回 |
| `PUBLIC_BASE_URL` | `https://agent-ready-shop.netlify.app` | **必须设**，Netlify 不注入 `VERCEL_*` |

`netlify.toml` 已随分支提交：

```toml
[build]
  command = "pnpm build"
  publish = ".next"

[build.environment]
  NODE_VERSION = "22"
  NEXT_TELEMETRY_DISABLED = "1"

[[plugins]]
  package = "@netlify/plugin-nextjs"
```

`publish = ".next"` 是给 adapter 的输入目录，不是最终交付目录；adapter 会把
页面/路由打包成 `___netlify-server-handler` 函数，不要手动改 publish。

### 4.3 部署命令

```bash
cd /Users/zxw/agent-ready-shop-wt/netlify-deploy
export HTTPS_PROXY=http://127.0.0.1:7890 HTTP_PROXY=http://127.0.0.1:7890 \
       ALL_PROXY=http://127.0.0.1:7890 NO_PROXY=127.0.0.1,localhost,::1
~/.local/share/netlify-cli/node_modules/.bin/netlify deploy --build --prod \
  --message "Netlify 长期部署（Next.js 16 / OpenNext adapter）"
```

2026-11-28 首次部署的实测输出：

```
❯ Using Next.js Runtime - v5.16.9
build.command: pnpm build → ✓ Compiled successfully（Next 16.4.6 / Turbopack）
Functions bundling: ___netlify-server-handler（46.8 MB）
✔ Deploy is live!   (Netlify Build completed in 1m 16.2s)
Production URL: https://agent-ready-shop.netlify.app
```

`--build` 现在已是默认行为（CLI 会提示可以省略）；`netlify deploy` 不带
`--prod` 会生成 deploy preview，不覆盖线上。

### 4.4 必须知道的坑

1. **新项目默认开启 visitor SSO，公网会 401。** 首次部署后 `GET /` 返回
   `401 Login Redirect`（跳到 `app.netlify.com/edge-access?...`）。这是项目级
   「访问保护」，不是代码问题。把 `sso_login` / `account_sso_login` 关掉才公开：

   ```bash
   netlify api updateSite \
     -d '{"site_id":"<site-id>","body":{"sso_login":false,"account_sso_login":false}}'
   ```

   关闭后 `has_password=false`、`sso_login=false`，公网可读。

2. **`PUBLIC_BASE_URL` 不能省。** `src/server/deps.ts` 只认
   `PUBLIC_BASE_URL` / `VERCEL_PROJECT_PRODUCTION_URL` / `VERCEL_URL`；
   Netlify 一个都不注入。不设时 `/api/carts` 返回的 `handoff_url` 是
   `http://localhost:3000/c/...`，AI 交给顾客的链接直接失效。

3. **本机构建 = 上传 Linux 函数。** `netlify deploy --build` 在 macOS 上跑
   `next build`，adapter 把函数打包上传；`@libsql/client` 的 Linux 原生
   binding 必须已在 `node_modules` 里（`@libsql/linux-arm64-gnu`、
   `@libsql/linux-x64-gnu`，版本跟随 `libsql` 0.5.x，不进 git）。缺了的表现
   是**所有读库路由 500**。本次部署前已确认这两个包存在，`/api/products`
   直接读到 90 条。

4. **函数 runtime 由本机 Node 决定。** 本机 Node 24 → 函数是
   `nodejs24.x`；`netlify.toml` 的 `NODE_VERSION="22"` 只对「Netlify 构建
   镜像」生效（以后若改成 Git 自动部署）。两者 Next 16 都支持，不要因此改
   业务代码。

5. **函数区域固定 `cmh`（Ohio），免费计划不能改。** 换区域是 Pro 功能；
   Turso 在东京，跨区 RTT 会让 TTFB 多几百毫秒。要更快只能升级或把库放到
   us-east。

6. **中国大陆直连 Netlify CDN 很慢。** 实测（上海家宽，直连）首屏 HTML
   236 KB 要 20–30 秒，`/api/products` 4–13 秒；挂本地代理
   （`HTTPS_PROXY`）后分别是 3.9 秒 / 2.3 秒。慢在跨境链路，不是函数或
   数据库。演示时建议说明，或挂代理/换网络。

### 4.5 线上验证（2026-11-28 实测）

全部请求打 `https://agent-ready-shop.netlify.app`；交接 token 是一次性演示
数据，不写进本文。

| 检查 | 结果 |
| --- | --- |
| `GET /` | `200`，236 KB；页头有「會員中心」占位与购物车角标（`aria-label="購物車…"`） |
| `GET /p/P001` | `200` |
| `GET /api/products` | `200`，`total=90`，90/90 商品带 `image_url` |
| `POST /api/carts`（带 `Origin` + `Idempotency-Key`） | `201`，`handoff_url=https://agent-ready-shop.netlify.app/c/<token>`（**不是 localhost**） |
| `GET /c/<token>` | `200`；`x-robots-tag: noindex, nofollow`、`referrer-policy: no-referrer`、`cache-control: no-store`；`aria-label="購物車，共 1 件商品"` |
| `GET /c/<token>/checkout` | `200`；同上安全头；HTML 含商品图 CDN URL |
| `POST /api/handoffs/<token>/confirm`（`Origin`/`Referer`/`Sec-Fetch-Site: same-origin`） | `201`，`created: true`，订单 `confirmed`，商品行带 `image_url` 快照 |
| 成交后 `GET /c/<token>` | `307`，`Location: .../c/<token>/receipt`（D-28：不再原地渲染收据） |
| 收据 `GET /c/<token>/receipt` | `200`，含「模擬付款，不會真實扣款」；安全头同上 |
| `GET /api/handoffs/<token>` | `200`，`order.status=confirmed` |
| MCP `initialize` | `200`，`protocolVersion=2025-06-18` |
| MCP `tools/list` | **恰好 8 个**（2026-11-28 起）：`search_products`、`get_product`、`check_availability`、`get_reviews`、`get_review_summary`、`create_cart`、`get_cart`、`update_cart`；无成交工具。本表实测的旧构建是 7 个，重新部署后按 8 个验收 |
| MCP `search_products`（`q:"貓"`） | `200`，`total=62` |
| MCP `create_cart`（P001×1） | `200`，`created_channel=agent`，`agent_discount=18`，`total=331`（`floor((249+100)×95/100)`，AI 95 折含运费） |

> 工具面（2026-11-28）：MCP 工具 7 → 8，新增只读 `get_review_summary`；上表的
> `tools/list` 行已按新工具面更新，实际线上要重新部署后才会看到第 8 个工具。
>
> D-28 / spec 0008（2026-11-28）：成交后的收据改在 `/c/<token>/receipt`。上表的
> 「成交后 `GET /c/<token>`」与「收据」两行是拆分后的验收口径，重新部署后要按这两行
> 重跑；其余各行是 2026-11-28 的线上实测（拆分前的构建，成交后仍是同一条
> `/c/<token>` 渲染收据）。

金额锚点：网页建车 P001×1 是 `249 / 0 / −100 / 0 / 349`；agent 渠道同一行
商品是 `249 / 0 / −100 / 18 / 331`，差额就是 95 折，符合 `pricing.ts` 的
渠道规则。

### 4.6 重新部署与回滚

```bash
cd /Users/zxw/agent-ready-shop-wt/netlify-deploy
git merge feat/storefront-ui   # 这个分支只在本地，没有 upstream
netlify deploy --build --prod  # 环境变量沿用站点设置，不用重复传
```

- 改了环境变量要重新部署才生效；`PUBLIC_BASE_URL` 若换域名，先改 env 再部署。
- 回滚：Netlify 项目页 → **Deploys** → 找到上一版 → **Publish deploy**；
  或调用 Netlify API 的 `restoreSiteDeploy`。CLI 没有 `rollback` 子命令。
- 站点没接 Git：这是 `deploy_source: cli` 的手动项目。若以后要 CI/CD，在
  dashboard 里连 GitHub 仓库，并确认 GitHub 仓库分支上也提交了
  `netlify.toml`；环境变量沿用同一个站点即可。
- 数据库仍按 §3 管理：迁移/种子只对 Turso 跑一次，不在构建期跑。

---

## 5. Vercel：匿名临时部署（存档 / 备用）

> 这一节是 2026-11-27 的 Vercel 路线记录。**当前不用它交付**：匿名部署约
> 59 分钟过期，claim 需要 Vercel 账号，而账号被手机号临时封禁 12 小时。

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

### 5.1 先处理本地构建的 libSQL 原生包（macOS 必看）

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

### 5.2 部署命令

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

### 5.3 备份匿名状态（仓库外）

`.vercel/anonymous.json` 含 claim token，不能提交；部署后复制到仓库外并设
600 权限：

```bash
install -d -m 700 "$HOME/agent-ready-shop-notes"
cp .vercel/anonymous.json "$HOME/agent-ready-shop-notes/vercel-temp-deploy.json"
chmod 600 "$HOME/agent-ready-shop-notes/vercel-temp-deploy.json"
```

### 5.4 账号可用后：claim / 永久化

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

## 6. 远程 MCP

部署完成后地址是：

```
https://<部署域名>/api/mcp
```

当前是 **无鉴权** 开放（`MCP_API_KEY` 未设置）。Transport 是 Streamable HTTP、
无状态、JSON 响应；没有 session id，每个 POST 自包含。8 个工具（2026-11-28 起）：

```
search_products, get_product, check_availability, get_reviews,
get_review_summary, create_cart, get_cart, update_cart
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

期望 `result.tools` 恰好 8 个，名字与上面一致。

生产建议：在 Vercel 环境变量加 `MCP_API_KEY`（临时部署用 `--env` 再传一次），
客户端认证选 Bearer 并填该 key；否则任何知道 URL 的人都能建车并占用 24h
库存。MCP 侧应用层限流尚未实现。

Claude / ChatGPT 的 UI 入口见 `docs/api.md` §2.1。

---

## 7. 线上验证清单（Vercel 临时部署，2026-11-27 实测存档）

以下结果来自当前分支 `8d8dda5` 的匿名临时部署；把 `<BASE>` 换成真实域名。
旧快照的 31 / 54 数量已不适用，当前种子是 90 / 200。

### 7.1 页面与接口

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

### 7.2 建车、交接链接、安全响应头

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

### 7.3 成交与收据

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
# 成交后旧链接应 3xx 到收据页（不直接回收据 HTML）
curl -sSI "$BASE/c/$TOKEN" | grep -iE '^(HTTP|location)'
# 收据页本体
curl -sS "$BASE/c/$TOKEN/receipt" -o /tmp/receipt.html
grep -c '訂購總額' /tmp/receipt.html   # 1
grep -c '模擬付款' /tmp/receipt.html   # 1
```

`/c/<token>` 回 `307` + `Location: .../c/<token>/receipt`；收据页 `HTTP 200`，
同时仍带 `X-Robots-Tag: noindex, nofollow`、`Referrer-Policy: no-referrer`、
`Cache-Control: ... no-store ...`。本节其余 curl 与实测是拆分前旧构建的记录；
D-28 / spec 0008 之后按上面两条 URL 验收。

### 7.4 远程 MCP（官方 SDK）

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

7 个工具齐全（2026-11-27 存档时点；2026-11-28 起工具面为 8 个，新增
`get_review_summary`，重新部署后 `tools/list` 应多出它）；`search_products` 传 `q:"貓"` 返回 3 个商品
（P026 機能優格丁、P005 貓咪餐包、P063 貓咪 95% 鮮食主食餐包），
说明远程 MCP 与 Turso 数据链路正常。

### 7.5 数据库计数

```bash
~/.turso/turso db shell agent-ready-shop \
  "select count(*) from products; select count(*) from reviews;"
# 90 / 200（旧快照 72aaf6a 为 31 / 54）
```

---

## 8. 已知边界 / 风险

- **Netlify 免费层**：`*.netlify.app` 域名长期有效，但带宽、函数调用次数有
  免费额度；本部署是本地构建上传，不消耗 Netlify build minutes。额度用尽
  站点会限流/暂停，演示前确认用量（Netlify 控制台 → Usage）。
- **Netlify 函数区域固定 `cmh`（Ohio）**：免费计划不能改区域（Pro 功能）；
  Turso 在 `aws-ap-northeast-1`，跨区访问让 TTFB 多几百毫秒。中国大陆直连
  Netlify CDN 也慢（首屏 20–30 秒，挂代理约 4 秒），见 §4.4/§4.5。
- **Netlify 是手动部署，没有 Git CI**：站点 `deploy_source=cli`，以后改代码
  要重新跑 `netlify deploy --build --prod`；谁都能用本机 CLI 覆盖线上。
  要自动化，需在 Netlify 后台连接 GitHub 仓库（会引入 Git 构建）。
- **Netlify 新项目默认开 visitor SSO**：不关就是 401；本部署已关
  （`sso_login=false`）。换新项目/新站点时要重做一次，见 §4.4。
- **临时部署只有约 59 分钟（Vercel 存档）**：从匿名项目创建时开始计时，
  不是每次部署续期；过期后域名失效。claim 需要 Vercel 账号，而账号目前被
  手机验证挡住。**当前交付不再依赖这条路线**，见 §4。
- **匿名部署不适合放真实数据**：没有账号归属、没有 SLA，过期即失效；
  只用于演示/验收。真实数据应走 Netlify + Turso（当前形态），并另行评估
  隐私与备份。
- **本地构建的 libSQL 原生包**：macOS 上做本机构建上传（Netlify / Vercel
  临时部署同理会）必须保证 `node_modules` 里有 Linux binding，否则所有
  读库路由 500；详见 §5.1。这是本机构建特有的坑，不是产品代码 bug。
- **MCP 默认开放**：不设 `MCP_API_KEY` 时任何知道 URL 的人都能建车并占用
  24h 库存。公开演示建议加 key，或在前端加 WAF/网关限流。
- **限流按 IP**：同一 NAT 后的多人共享额度；取不到 IP 时退化为固定共享桶。
  Vercel 会注入 `X-Forwarded-For`，不要自建会覆盖/伪造它的代理。
- **免费额度**：Netlify / Vercel 与 Turso 免费层都有带宽/存储/行读取上限；
  演示前确认额度，生产流量需要升级。Netlify 函数包约 46.8 MB，冷启动约
  1–2 秒；本 MCP 是无状态短请求，影响较小。
- **单区域**：Netlify 函数（`cmh`）与 Turso 数据库（`aws-ap-northeast-1`）
  都按单区域部署；跨区域访问有额外延迟，不做多区域复制。
- **无分布式锁**：远端 Turso 的并发语义与本地 SQLite 文件锁不同；极端的
  建车/取消并发仍以条件更新与唯一约束兜底，未做分布式锁（见
  `docs/api.md` §6）。
- **无备份/定时任务**：Turso 免费层没有自动备份；重要数据用
  `turso db export` 自行备份。
- **`*.netlify.app` / `*.tmp.now` 在中国大陆可能不稳定**；面试/演示前用
  目标网络实测。
- **不要在构建阶段跑迁移**：页面是 `force-dynamic`，构建不读库；迁移与
  种子在本地对远程库执行一次即可（Netlify 与 Vercel 同理）。
- **不要提交 `.vercel/`、`.netlify/`、token、claim 链接**：它们都是凭证。

---

## 9. 重新部署与回滚

### 9.1 临时部署重新跑（约 1 分钟）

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

### 9.2 永久部署重新跑

```bash
~/.local/bin/vercel --prod --yes
```

环境变量不变时不需要重新 `env add`；改了变量要重新部署才生效。

### 9.3 回滚

- 已登录的 Vercel 项目：`vercel list` 看历史，`vercel rollback <deployment>`
  回滚；匿名临时项目没有这个能力，只能重新部署旧提交。
- 数据库不可回滚：迁移是增量 DDL，不删数据；需要回到某个数据快照时，
  先 `turso db export` 备份，再新建库并更新 `DATABASE_URL` /
  `TURSO_AUTH_TOKEN`，不要直接删生产表。
