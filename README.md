# SHEPHERD — Agent-Ready Shop

同一份商店业务逻辑，同时暴露给两种顾客：**人**用浏览器逛店、结账，**AI 助理**用远程 MCP 搜商品、建车、拿交接链接。AI 能把事情办到「车建好、库存留住、链接发出来」，最后一下付款确认永远由人点。

这是「Agent-Ready Shop」面试作业的实现仓库：一家虚构的宠物用品店（品牌 **SHEPHERD**，商品目录借参考品牌的真实数据，见 D-20/D-09 的边界说明）。

**状态**：店面四页、写入口护栏、结账页 v2、真实目录、远程 MCP、Turso + Netlify 长期部署与 CI 均已落地；远端地址簿、账号体系、真实付款等属明确不做的范围（`DECISIONS.md` 与 `docs/specs/*` 的 Out of Scope）。

---

## 目录

- [快速开始](#快速开始)
- [两个入口](#两个入口)
- [架构](#架构)
- [核心不变量与护栏](#核心不变量与护栏)
- [连接 MCP](#连接-mcp)
- [数据与种子](#数据与种子)
- [测试与质量门](#测试与质量门)
- [部署](#部署)
- [目录结构](#目录结构)
- [文档地图](#文档地图)
- [设计流程与协作方式](#设计流程与协作方式)
- [已知边界](#已知边界)

---

## 快速开始

前置：**Node.js 20.9+**（CI 用 Node 22）、**pnpm 10**。

```bash
pnpm install
pnpm db:reset      # 删本地库 + 建表 + 灌 data/products.json（90 商品 / 200 评论）
pnpm dev           # http://localhost:3000
```

本地默认用 `file:./data/dev.db`（libSQL 文件库），不依赖 Turso。`pnpm dev` 首次启动也会自动迁移 + 灌种子。

> **用 `127.0.0.1` 打开时注意**：Next 16 dev 默认只信任 `localhost`，`next.config.ts` 已显式 `allowedDevOrigins: ['127.0.0.1']`；否则客户端不会 hydrate，按钮看起来「没反应」（`docs/deployment.md` §1.1）。

常用脚本：

| 命令 | 作用 |
| --- | --- |
| `pnpm dev` | 本地开发服务器 |
| `pnpm test` | Vitest 全量（临时 libSQL 文件 + 可拨动时钟，不碰 `data/dev.db`） |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm build` | 生产构建 |
| `pnpm db:setup` | 迁移 + 种子（不删库） |
| `pnpm db:reset` | 删库重来 + 迁移 + 种子 |
| `bash scripts/check-pricing-guard.sh` | 定价常量守卫（CI 同样执行） |

---

## 两个入口

| 入口 | 路径 | 渠道 | 能做什么 |
| --- | --- | --- | --- |
| 网页：商品列表 | `/` | `web` | 搜索 / 浏览商品（D-06 商业加权只影响排序） |
| 网页：商品详情 | `/p/[id]` | `web` | 看规格、评论、可售量、加入购物车 |
| 网页：交接购物车页 | `/c/<token>` | `web` | 人类永久链接的四种状态：待确认 / 空车 / 已作废 / 收据 |
| 网页：下单页 | `/c/<token>/checkout` | `web` | 收货地址卡 + 地址管理、商品明细带图、五段金额、确认付款 |
| REST | `/api/**` | `web` | 与网页同源的 JSON 接口 |
| 远程 MCP | `/api/mcp` | `agent` | 7 个薄工具（见下），**没有成交工具** |

![两个入口共用一条链路](docs/diagrams/arch.png)

### Agent 购物的人类确认链路

```
agent ── MCP create_cart（idempotencyKey）──▶ Cart + 24h 硬预留
                                              │
                                   handoff_url（永久可达）
                                              ▼
人 ── 打开 /c/<token> ──▶ 核对商品/报价 ──▶ /c/<token>/checkout ──▶ 填收货信息 ──▶ 確認付款
                                              │
                         30 分钟内可取消：POST /api/handoffs/<token>/cancel（库存回池）
```

- **成交只开一道门**：`POST /api/handoffs/<token>/confirm`，且只接受网页来源（`Origin` / `Sec-Fetch-Site` 校验，跨站 `403 WEB_ONLY`）。MCP 侧刻意没有 `place_order` / `confirm_order` / `pay`（ADR 0007、D-09）。
- **交接链接永久可达，但不永久可成交**：同一条 URL 在成交后变成收据；成交效力受报价有效期（30 分钟）约束（ADR 0003、D-02）。
- **加购不跳转**：详情页加购走 `POST /api/carts` → 记 token 到 `sessionStorage` → 再加购用 web-only `PATCH /api/carts/[id]` 合并（D-19）。
- **全站頁頭**（spec 0005 / D-25）：商品頁右側是「搜尋」pill + 會員 icon + 購物車 icon（件數角標）；單據頁（購物車／下單／收據）只放會員 + 購物車，沒有搜尋。無車時購物車不可點、不顯示角標；會員 icon 是刻意佔位（無功能、無路由）。

---

## 架构

一个 Next.js 工程，四层向下依赖；价格与库存因此只有一份实现。

```
app/        入口层：网页页面、REST Route Handlers、MCP Streamable HTTP
server/     用例层：catalog · carts · quotes · handoff · availability · dto
domain/     纯规则：pricing · inventory · cart-service（事务边界）
db/         Drizzle schema + libSQL client + seed
contracts/  跨层 DTO（zod），上面每层都可引用，自身不引用任何层
```

三条已经写成事实的护栏：

1. **定价单一实现守卫**：`scripts/check-pricing-guard.sh` 扫全仓库，`0.95 / 95/100 / 990 / 1000` 只允许出现在 `src/domain/pricing.ts`，否则 CI 红。
2. **工具清单断言**：MCP 用真 SDK 列工具，名字必须**恰好**是那 7 个；命中 `confirm|place|order|pay|checkout` 即失败。
3. **渠道不可自报**：`channel` 是入口常量（REST = `web`、MCP = `agent`），请求体里出现 `channel` 直接 400；工具 schema 里根本没有这个参数。

金额固定五行：**商品總計 / 優惠折扣 / 運費 / AI 助理 95 折 / 訂購總額**，没有行小计、没有「已折抵」、没有自由运费差额（D-16）。测试锚点：`2,810 / −100 / 0 / −136 / 2,574`（多件含 AI 折扣）与 `1,750 / −100 / 0 / −83 / 1,567`（单件）。详细分层规则见 `docs/architecture.md`。

---

## 核心不变量与护栏

| 主题 | 事实 | 依据 |
| --- | --- | --- |
| 定价 | A（满 1,000 折 100）→ B（运费 100，满 1,000 免运）→ C（agent 渠道 95 折）；只有 `src/domain/pricing.ts` 做金额数学 | ADR 0005、D-04 |
| 库存 | 建车即硬预留 24 小时，成交消费预留；取消/过期惰性回池 | ADR 0004、D-03 |
| 报价 | 每次读车落 Quote 快照，有效期 30 分钟；过期确认返回 `QUOTE_EXPIRED` 并就地刷新 | D-02、ADR 0003、D-13 |
| 成交 | 只有人的网页可以确认；重复确认返回同一张订单（幂等） | ADR 0002、ADR 0007、D-13 |
| 渠道归因 | Cart 与 Order 双边记录 `web` / `agent`；agent 建的 Cart 自动获得 AI 95 折；报价刷新沿用 Cart 的渠道 | ADR 0006、D-05 |
| 写入口护栏 | 建车/改车按 IP 固定窗口限流（`429 RATE_LIMITED` + `Retry-After`）；网页写入口校验同源；建车幂等键落库 UNIQUE | spec 0002、D-06 之外的 D-19 |
| 交接链接安全 | `/c/<token>` 与 `/c/<token>/checkout` 统一 `noindex, nofollow`、`no-referrer`、`no-store` | spec 0001 §安全与响应头 |
| 页面无 AI 痕迹 | 所有可见文案不出现 AI/助理字样，唯一例外是金额区「AI 助理 95 折」列与下方「由 AI 助理建立報價時套用」说明 | D-12（copy guard 测试） |
| 演示数据 | 商品/评论用参考品牌真实目录（90/200）与图片热链，仅面试演示 | D-20 |

更多「为什么这么做」：`DECISIONS.md`（D-01…D-24）、`docs/adr/0001…0009`。

---

## 连接 MCP

- Endpoint：`http://localhost:3000/api/mcp`（线上为 `https://<host>/api/mcp`）
- Transport：**Streamable HTTP，无状态**（每个 POST 自包含，无 `Mcp-Session-Id`）
- 工具（恰好 7 个）：

| 工具 | 类型 | 说明 |
| --- | --- | --- |
| `search_products` | 只读 | `q?`、`limit?`、`cursor?` |
| `get_product` | 只读 | 商品详情 |
| `check_availability` | 只读 | 批量可售量（1–100） |
| `get_reviews` | 只读 | 商品评论 |
| `create_cart` | 写 | `items[]` + **`idempotencyKey` 必填**，返回 Cart DTO 含 `handoff_url` |
| `get_cart` | 只读 | 重新报价 |
| `update_cart` | 写 | 绝对清单改车 + **`idempotencyKey` 必填** |

**刻意没有**：`place_order` / `confirm_order` / `pay`（ADR 0007）。

本地用 Claude Code 接入：

```bash
claude mcp add --transport http --scope local agent-ready-shop http://localhost:3000/api/mcp
claude mcp list    # 应显示 agent-ready-shop ✓ Connected
```

用 MCP Inspector 调试：`npx @modelcontextprotocol/inspector`，Transport 选 Streamable HTTP，URL 填上面的 endpoint。用 curl 自检 initialize / tools/list 的请求体见 `docs/api.md` §2.2。

可选鉴权：配置 `MCP_API_KEY` 后要求 `Authorization: Bearer <key>`；未配置时开放，便于面试实测。渠道仍由入口判定，与 key 无关。

---

## 数据与种子

- `data/products.json`：90 个商品、200 条评论（D-20 起为参考品牌真实目录，图片直连 CDN、不下载托管）。
- `pnpm db:reset` → 迁移 `drizzle/0000…` 全量 + 灌种子；本地库落在 `file:./data/dev.db`。
- 远端 Turso 用同一套迁移与种子（见 `docs/deployment.md`）。
- 定价测试的金额锚点以**测试 fixture** 为准，不随商品数据变化（见上）。

---

## 测试与质量门

```bash
pnpm test        # Vitest：25 个文件 / 409 个用例
pnpm typecheck   # tsc --noEmit
pnpm build       # next build
bash scripts/check-pricing-guard.sh
```

### 在 GitHub Actions 上跑的測試

Workflow 文件是 [`.github/workflows/ci.yml`](.github/workflows/ci.yml)：**所有分支 push 与任何 PR** 都触发（`on.push.branches: ['**']` + `on.pull_request`），单 job、Node 22 + pnpm 10。

| GitHub Actions 步骤 | 作用 | 文件 / 命令 |
| --- | --- | --- |
| 定價單一實作守衛（只允許 src/domain/pricing.ts） | 静态扫描 `src/`、`app/`：`0.95 / 95/100 / 990 / 1000` 只允许出现在 [`src/domain/pricing.ts`](src/domain/pricing.ts)，测试、契约与注释除外；在别处重算金额立即红 | `bash scripts/check-pricing-guard.sh` |
| 跨入口同價（REST / MCP 共用 quote） | 直接跑跨入口与定价单测，证明两种接口读取同一辆车时五个金额字段逐一相等，且渠道规则由 `quote()` 决定 | `pnpm vitest run src/mcp/tools.test.ts src/domain/pricing.test.ts` |
| 类型检查 | `tsc --noEmit` | `pnpm typecheck` |
| 测试 | 全量 Vitest（新步骤不会替代或跳过它） | `pnpm test --run` |
| 构建 | Next 生产构建 | `pnpm build` |

两条可以直接从 CI 核对的事实：

- **价格计算唯一实现**：金额数学只在 [`src/domain/pricing.ts`](src/domain/pricing.ts) 的 `quote()` 里。REST 网页路径（`src/server/rest/carts.ts` → `src/server/carts.ts` → `src/server/quotes.ts`）与 MCP agent 路径（`src/mcp/tools.ts`）都只调用这同一个函数；入口只决定 `channel`（REST = `web`、MCP = `agent`），不各自算金额。任何在别处重算金额的代码会被第一步守卫拦下。
- **跨入口同價测试**：[`src/mcp/tools.test.ts`](src/mcp/tools.test.ts) 里 MCP `get_cart` 与 REST `GET /api/carts/[id]` 读取同一辆车，`subtotal / threshold_discount / shipping / agent_discount / total` **五个金额字段逐一相等**（不是只比总价）；同一文件还覆盖反向用例：网页建的车经 MCP 读取时保持 `created_channel = web`、不追加 AI 95 折。CI 中对应步骤名为「跨入口同價（REST / MCP 共用 quote）」。

本地等价命令（与 CI 顺序一致）：

```bash
bash scripts/check-pricing-guard.sh
pnpm vitest run src/mcp/tools.test.ts src/domain/pricing.test.ts
pnpm typecheck
pnpm test
pnpm build
```

测试覆盖的重点：定价管线与金额锚点、预留/回池/成交/取消、报价过期与刷新、幂等、限流、网页来源校验、MCP 工具清单与跨入口一致性、DTO 契约、页面视图模型与文案守卫（含「页面无 AI 痕迹」与地址簿文案）。测试使用临时 libSQL 文件与可拨动时钟（`src/server/testing.ts`），不碰 `data/dev.db`。

---

## 部署

**长期公网地址：<https://agent-ready-shop.netlify.app>**（2026-11-28 起，
Netlify Free 计划，无过期时间；Next.js 16 由官方 OpenNext adapter 运行）。

目标拓扑：

```
本地 worktree ──netlify deploy --build --prod──▶ Netlify
                                                  │  Node.js Function（nodejs24.x）
                                                  │  DATABASE_URL + TURSO_AUTH_TOKEN
                                                  │  PUBLIC_BASE_URL（交接链接域名）
                                                  ▼
                                             Turso（远程 libSQL，单主区域 aws-ap-northeast-1）
```

- 本地开发不依赖远端：默认 `file:./data/dev.db`。
- 线上持久化演示：Turso 单库同时服务网页、REST 与远程 MCP。
- **Netlify 长期部署**是当前交付形态：`netlify.toml` 已提交，部署是「本地
  `pnpm build` + Netlify CLI 上传」，没有 60 分钟过期问题。完整命令、环境
  变量、SSO 默认开启等踩坑与线上验证见 **`docs/deployment.md` §4**。
- 备用/存档：Vercel 匿名临时部署（`vercel deploy --temporary`，约 60 分钟
  过期；Vercel 账号手机验证被临时封 12 小时，目前不可用）记录在
  `docs/deployment.md` §5。
- 中国大陆直连 `*.netlify.app` 较慢（跨境链路），演示前用目标网络实测；
  详见 `docs/deployment.md` §4.4。

环境变量（本地全部可选；**线上 Netlify 必须设前三个**）：

| 变量 | 用途 | 默认 |
| --- | --- | --- |
| `PUBLIC_BASE_URL` | 生成 `handoff_url` 的站点根；Netlify 不注入平台域名，**线上必填** | `http://localhost:3000` |
| `DATABASE_URL` | libSQL 地址 | `file:./data/dev.db` |
| `TURSO_AUTH_TOKEN` | 远端 Turso 凭证（**线上必填**，存站点 secret） | 无 |
| `MCP_API_KEY` | `/api/mcp` 的 Bearer 凭证 | 未设置（开放） |
| `RANKING_BOOST_ENABLED` / `RANKING_BOOST_MULTIPLIER` | 搜索商业加权开关/倍率 | `true` / `1.5` |
| `CART_RATE_LIMIT_*` / `CART_UPDATE_RATE_LIMIT_*` | 建车/改车限流额度 | 见 `docs/api.md` §4 |

---

## 目录结构

```
src/
  app/          页面（RSC）+ 客户端岛 + REST/MCP Route Handlers
    _components/    共享展示组件（金额行、店铺外壳等）
    _view-models/   页面视图模型与可见文案（纯函数，测试覆盖）
    api/            REST + MCP 路由
    c/[token]/      交接购物车页（四态）+ checkout 下单页
    p/[id]/         商品详情
  contracts/    跨层 zod DTO
  db/           Drizzle schema、client、迁移 CLI、seed
  domain/       定价 / 库存 / 建车 / 成交 / 取消（纯规则）
  lib/          展示层共用小工具（金额格式化、地址簿纯函数等）
  mcp/          MCP server 定义与工具注册
  server/       用例编排、DTO、错误、限流、测试替身
docs/
  specs/        0001–0004 规格（先写规格再实现）
  adr/          0001–0009 架构决策
  prototypes/   Open Design 产出的验收原型（使用者手动验收）
  diagrams/     SVG/PNG 架构与流程示意图
  api.md        接口清单与错误码
  architecture.md 分层规则与实现事实
  deployment.md 部署与匿名部署语义
data/           本地库（gitignore）+ 商品种子 products.json
drizzle/        迁移 SQL
scripts/        定价守卫、爬虫脚本
```

---

## 文档地图

| 文件 | 内容 |
| --- | --- |
| `DECISIONS.md` | 对 PM 解释「为什么这样做」的 24 条决定（D-01…D-24） |
| `docs/adr/` | 难以逆转的架构决策（入口、人确认、交接链接、24h 预留、定价管线、渠道、工具面、技术栈、视觉） |
| `docs/specs/` | 四份规格：店面四页、写入口收拢、结账页 v2、结账页第三轮反馈 |
| `docs/api.md` | REST + MCP 接口清单、契约字段、错误码、本地运行与已知边界 |
| `docs/architecture.md` | 四层依赖规则、状态机、数据模型、路由与决策映射 |
| `docs/deployment.md` | Netlify 长期部署（当前线上）+ Turso 远端库；Vercel 临时部署存档 |
| `docs/prototypes/` | Open Design 原型（结账页 v2 及修正），用户手动验收 |
| `docs/diagrams/` | 架构 / 分层 / 交接拆分 / 时序 / 用例图 |
| `GLOSSARY.md` | 术语表（Product、Cart、Quote、Reservation、Handoff Link…） |
| `AGENTS.md` | 给在本仓库工作的 AI agent 的上下文与硬规则 |

---

## 设计流程与协作方式

- **先写决定，再写代码**：影响产品行为的判断先进 `DECISIONS.md`，难逆转的另写 ADR；规格放 `docs/specs/`，再拆 ticket 实现。
- **视觉问题交给 Open Design**：页面视觉/布局/原型由本地 Open Design 产出，agent 不自行发明视觉规范、也不对原型做自动化验证——原型由使用者手动验收。
- **并行实现**：可并行的工作拆到独立分支/worktree，由多个子 agent 按互不重叠的写作用域完成，Lead 合并、跑 gates、做最终审计。
- **历史不 squash**：每个可指认的判断一个 commit；PR #8（`feat/storefront-ui` → `main`）保留完整提交历史。

---

## 已知边界

完整清单见 `docs/api.md` §6、各 spec 的 Out of Scope、以及 `DECISIONS.md` 的取舍段。几个关键的：

- **没有账号体系**（spec 0001 明确不做）：交接链接就是凭证；地址簿只存在浏览器本机（localStorage，上限 10 条，服务端不新增地址接口），结账页自 D-24 起不再在 UI 揭露存储位置；远端地址簿/跨装置同步需要账号，暂缓。
- **没有真实付款 / 物流 / 订单查询入口**：付款是模拟按钮；成交只由人在网页确认一次。
- **MCP 默认无鉴权**：生产应前置网关/限流；网页建车/改车限流已落地，MCP 侧限流留待真实凭证体系。
- **搜索含未披露的商业加权**（D-06）：只影响排序，不影响价格/库存/评分/评论。
- **商品与评论 v1 全量返回**：契约已按分页信封设计（D-07），不在本期翻页。
- **无 JS 无法成交**：确认由客户端 `fetch` 完成（D-13），页面可读不可下单。
- **长期地址的运行边界**：<https://agent-ready-shop.netlify.app> 在 Netlify 免费层，函数区域 `cmh`、无自定义域名；中国大陆直连较慢；站点是 CLI 手动部署，没有 Git 自动发布（详见 `docs/deployment.md` §4.4/§8）。
- **商品图片热链 CDN**：不做下载托管（D-20，仅面试演示，版权/ToS 风险已知）。
