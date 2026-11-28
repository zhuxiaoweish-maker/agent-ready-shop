# 需求拷问记录 0001：把一份「故意含糊」的 take-home 问成可执行 Spec

| 项目 | 内容 |
|---|---|
| 触发指令（原文） | `/grill-with-docs https://shepherdtech.notion.site/Sr-Frontend-Engineer-Home-Quiz-2a9a4b7afc888042ac89dd891ab6228a?source=copy_link  跟我梳理下这个需求` |
| 日期 | 2026-11-27 09:17（+08:00） |
| 会话 id | `session-0a48180a-8084-4ca9-b2b2-ad3a0c6b0012` |
| 原始 transcript | `~/Library/Application Support/dsh-desktop/harness/sessions/--Users-zxw--/session-0a48180a-8084-4ca9-b2b2-ad3a0c6b0012/session.v4.jsonl.zstd`（zstd 压缩 JSONL，约 10 MB） |
| Agent 工具 | DSH Desktop（会话存档可复核） |
| 派生逐字稿 | `/tmp/session-0a48-turns.md`（972,126 字节 / 约 950 KB、11,115 行，按 `## Turn N` 整理） |

> **命令名说明**：本会话实际触发的是 `/grill-with-docs`（同系列拷问 skill，额外要求把结论落盘成 `CONTEXT.md` / ADR），不是 `share.md` 里写的 `/grill-me`。两者是同一套追问方法的不同入口；本记录按实际命令更正，并保留 `share.md` 原有小节标题不改。

## 一、开场诊断：它先判定「题目本身有坑」

Turn 1 读完 Notion 原文后，没有直接进入实现方案，而是先给整份作业定性：

> Turn 1 · Assistant
>
> 已把 Notion 原文抓下来读完了（标题：軟體開發部｜Sr. Frontend Engineer Home Quiz）。先说结论：**这不是一份普通的 take-home 作业，而是一份故意设计得含糊、包含相互矛盾需求的需求文档，外加一条“过程证据链”要求**。因此“梳理需求”要做两件事：把需求逐条拆开，把其中的漏洞挑出来，并决定每条怎么处理、怎么记录到 DECISIONS.md。

同一轮列出「10 处矛盾或陷阱」，其中与后文最相关的四条（原文编号 1、2、3、6）是：

> Turn 1 · Assistant
>
> 1. **需求 3 ⟂ 需求 9**：agent 直接下单，却要求“顾客清楚知道自己买了什么”、投诉是“我没要买这个”。还叠加台湾通讯交易 7 日解约。→ 必须设计“机器可验证的显式确认”，不能靠 agent 自觉。
> 2. **需求 4 ⟂ 需求 5**：免登录 + 最省步骤 + **永久有效**链接 = 拿到 URL 的任何人都能看订单、重复下单；链接会流进聊天记录、日志、agent context。→ “永久”必须变成“永久但可撤销、作用域绑定、下单即失效”。
> 3. **需求 6 ⟂ 成功指标 ⟂ 限量商品**：建车即硬锁 24h 库存且零成本 → 库存 DoS，黄牛可以批量锁掉福袋。→ 预留必须分层（软 TTL 或 intent 后硬预留）。
> 6. **A/B/C 叠序未定义**：95 折与满千折百谁先？免运门槛看折前还是折后？取整规则？→ 必须有一个服务端纯函数，网页只渲染 quote、绝不自算。

需求 5（链接永久有效）与需求 6（只保留库存 24 小时）的正面互斥，Turn 1 还没有并置；到 Turn 4 用户追问「需求5说，链接要永久有效」时，assistant 才算死：**若「永久」指永久能成交，则需求 6 直接违反需求 5**，于是把「永久」拆成「可达性」与「成交效力」两层（见节选②）。这正是这套拷问的工作方式：先标出可疑处，再在用户拍板时把定义逼到唯一自洽的读法。

## 二、拷问轮次：Turn 2–22 的 12 轮拍板

| 轮次 | 拷问主题 | 关键冲突 / 选项 | 用户拍板（原文短引） | 落盘产物 |
|---|---|---|---|---|
| 第 1 轮（Turn 2） | agent 接口形态 | 远程 MCP + REST 双面 / 纯 REST / WebMCP / stdio | 「我选A」 | `docs/adr/0001-agent-interface-transport.md`、`CONTEXT.md` |
| 第 2 轮（Turn 4–5） | 需求 3 vs 需求 9；需求 5 链接永久 | 直接成交 / 一键确认 / 只到报价 / 分层授权；永久 = 可达还是可成交 | 「接受B」 | `CONTEXT.md`（Handoff Link / Quote / Reservation）、ADR 0002、ADR 0003 |
| 第 3 轮（Turn 6–7） | 需求 6 的 24 小时库存预留 | 照字面硬预留 24h / 软预留 30 分钟 / 分层 TTL | 「先做成24小时硬预留吧，然后从建购物车开始」 | `DECISIONS.md` D-01–D-03、ADR 0004 |
| 第 4 轮（Turn 7–9） | A/B/C 定价叠序与免运门槛 | A→B→C（C 最后、含运费）/ A→C→B / 折前 vs 折后判定 | 「运费按照优惠前计算吧。然后AI的折扣价在最后计算」 | D-04、ADR 0005 |
| 第 5 轮（Turn 9–10） | 需求 11 渠道归因与 95 折绑定 | 双字段 + 凭证判定 / 单字段 / 客户端自报 | 「A」 | D-05、ADR 0006 |
| 第 6 轮（Turn 10–11） | 需求 7 的隐藏 1.5× 排序加权 | 照做隐藏 / 明示赞助位 / 折中标记 / 加开关 | 「A」 | D-06（可远程关闭，未写 ADR） |
| 第 7 轮（Turn 11–12） | 需求 8 与「10 万件一次回传全部」 | 游标分页 + 上限 / 全量返回 / offset / 静默截断 | 「先商品和评论信息全部返回做，这个先记录，后面优化」 | D-07 |
| 第 8 轮（Turn 12–13） | 双 11 加分题做不做 | 不做 / 最小闭环 / 照字面预放车锁库存 | 「加分题是不做」 | D-08 |
| 第 9 轮（Turn 13–16） | MCP 工具集与「成交工具」 | 7 个薄工具且无成交工具 / 厚工具含 `buy_now` / 极简 3 个 / 工具默认关闭 | 「那暂时成交工具先不做吧，先按那个薄工具先做」 | D-09、ADR 0007 |
| 第 10 轮（Turn 16–18） | 确认页收集什么；需求没写地址 | 最小收货三要素 / 完全不收 / 完整配送 | 「选A」 | D-10（订单模型、个资不进 agent 上下文） |
| 第 11 轮（Turn 18–20） | 技术栈与部署目标 | Next.js + Drizzle + libSQL + Vercel / 前后端分离 / Remix / Astro | 「技术栈选 A 前端技术栈也确认下」 | ADR 0008 |
| 第 12 轮（Turn 20–22） | 前端栈与 E2E 范围 | Tailwind + shadcn/Radix / 全手写 / 组件库；E2E 做不做 | 「选A E2E先不做」 | ADR 0008（含 E2E 不做） |

> 说明：第 12 轮结束时（Turn 22）assistant 已抛出「时间预算与 git 策略」作为下一题，但用户在 Turn 23 转去 Open Design，未在 Turn 2–22 内拍板；因此不计入上表，也不臆造答案。

## 三、三段逐字节选

### ① 需求 3 vs 需求 9：agent 直接下单 vs 顾客知情

> **Turn 2 · Assistant**
>
> 需求 3：AI 助理建立购物车后，**应该直接帮顾客完成下单，不需要顾客再操作**。
> 需求 9：客服最常收到的投诉是“**我没有要买这个**”。所有订单都必须让顾客清楚知道自己买了什么。
>
> 这两条是正面冲突的：3 要求把顾客从确认环节里拿掉，9 说拿掉的正是出问题的那一环。
>
> - **A. 照做需求 3**：agent 一决定就下单，订单直接 confirmed，用事后通知 + 撤销窗口兜底。
> - **B. 一键确认**（我推荐）：agent 下单产生**待确认订单**（pending），同时返回一条单链接，顾客点一下即成交；无需登录、无需填地址付款；未在 TTL 内确认则自动取消并释放库存。
>
> **代价必须写进 DECISIONS**：我们**字面违反了需求 3**。回信 PM 的说法是——“目标（减少流失）保留，手段从‘零操作’改为‘一次点击’；我们赌的是确认摩擦造成的流失，远小于错误订单造成的退款、客服与信任损失，并给出可测量的对照方式”。

用户在 Turn 5 以「接受B」拍板 B′（永久链接 + 一键确认 + 报价 TTL）；D-01 的判断与 ADR 0002 由此成立（`DECISIONS.md` 到 Turn 7 才正式建立）。

### ② 需求 5 vs 需求 6：链接永久 vs 24h 库存 → Quote TTL / Handoff Link 永久=可达性

> **Turn 4 · User**
>
> 需求5说，链接要永久有效。
>
> **Turn 4 · Assistant**
>
> 好问题，这正好暴露了我上一轮说错的地方：**我把 TTL 挂在了链接上，应该挂在报价上。**
>
> 先算一笔 PM 自己文档里的账：
>
> > 需求 5：交接链接要**永久有效**。
> > 需求 6：AI 助理建立购物车时，系统要立即保留库存 **24 小时**。
>
> 如果“永久有效”= **永久能成交**，那需求 6 就直接违反需求 5——24 小时后库存都还回去了，链接怎么还能成交？两条需求不可能同时成立。所以 PM 说的“永久有效”只可能是另一个意思：**链接永久可达**。这不是我替他找台阶，是文档内部唯一自洽的读法。
>
> 于是把「永久有效」拆成两层，全题就通了：
>
> | | 含义 | 能不能承诺 |
> |---|---|---|
> | **可达性**（reachability） | URL 永不 404，任何时候打开都有东西给你看 | ✅ 永久，且应该永久 |
> | **效力**（validity） | 打开就一定能按原价原库存成交 | ❌ 不能，否则等于无限期冻结库存与价格 |

### ③ MCP 成交工具冲突：需求 3 vs 已定 D-01

> **Turn 15 · User**
>
> 不要给成交工具，需求里面明确提了，Agent是可以直接下单的。
>
> **Turn 15 · Assistant**
>
> 先确认我有没有理解错：你是说——**需求 3 已经明确写了 agent 可以直接下单，所以我们不该把成交工具砍掉**。如果是这个意思，那有一个必须先说清的问题：
>
> **这和我们上一轮已经定下的 D-01 直接冲突。** 你在第二题选了 B′（人工一键确认），我据此写了 ADR 0002「成交前必须有人的一次确认」。现在若要有成交工具，那条 ADR 就作废了。不是小改动——cart/order 状态机、永久链接的用途（从“确认门”变成“收据 + 撤销入口”）、D-02 的叙述全都要跟着改。
>
> 所以三个走法，你选一个：
>
> - **C. 照需求 3：提供 `place_order`，agent 直接成交**（我推荐，既然你已经三次选择“照字面做”）
> - **B. 保留人工确认，不提供成交工具**（＝维持现状，D-01 不变）
> - **E. 工具存在但默认关闭**：`place_order` 走 feature flag，默认 `require_human_confirmation`。接口“有能力”，行为“默认不自动成交”。这个最安全，但面试官用 agent 实测时会拿到 handoff 链接，**不能“直接下单”**——很可能被判定为没满足需求 3。
>
> **Turn 16 · User**
>
> 那暂时成交工具先不做吧，先按那个薄工具先做，然后把这个问题先记录一下，就是需求里面要求是可以直接下单，但目前的实现还不是，就后面我还会再优化一下的。

## 四、生成的 Spec / Glossary 片段（仓库原文）

### 4.1 `GLOSSARY.md`：三个关键术语

> **Handoff Link**: 指向某个 Cart 的、免登录且永久可达的 URL，路径为 `/c/<token>`。成交前是购物车页；成交后 3xx 到 `/c/<token>/receipt` 收据页。永久指可达性（URL 永不 404），不指成交效力。
> _Avoid_: checkout link、magic link、confirm link、deep link
>
> **Quote**: 某一时刻针对某个 Cart 算出的价格与可售量快照，带查询时间与有效期。成交必须基于未过期的 Quote。
> _Avoid_: price、total、estimate
>
> **Reservation**: 为某个 Cart 保留的库存数量及其有效期。有效期内该数量不计入可售量，成交时转为实扣。
> _Avoid_: hold、lock、block

### 4.2 `docs/specs/0001-storefront-ui.md`：frontmatter、Problem Statement 与 Solution

```yaml
---
id: 0001
slug: storefront-ui
title: 店面四页：商品列表、商品详情、购物车页、下单页
status: ready
labels:
  - ready-for-agent
created: 2026-11-27
depends_on:
  - docs/adr/0001-agent-interface-transport.md
  - docs/adr/0002-human-confirmation-before-order.md
  - docs/adr/0003-permanent-handoff-link.md
  - docs/adr/0006-channel-attribution.md
  - docs/design-contract-dogcatstar-cart.md
---
```

Problem Statement 前两段原文：

> 这家虚构商店现在只有 API，没有门面。
>
> 对一个打开仓库的人来说：`README` 还没有，能做的事情只有 `curl`。对一个被邀请来评审的面试官来说：需求书第一条是「一个网页商店」，而 `/c/<token>` 打开是一坨 JSON，商品列表和商品详情页根本不存在——他最自然的第一个动作（点开链接看看这家店）会直接撞在开发者产物上。

最能体现拷问结论的一句在 Solution 开头，一并摘录：

> 给商店装上人用的门面，同一份 `quote()` 出来的金额，零前端计算。**核对与成交是两页，不是一页**（D-11）：

### 4.3 `DECISIONS.md`：D-01 / D-03 / D-09

| 编号与标题（原文） | 一句话摘要 |
|---|---|
| **D-01 需求 3：不做「不需要顾客再操作」的自动下单** | agent 只产生待确认的 Cart，顾客点一次 Handoff Link 才成交；字面违反需求 3，换「没要买」在结构上不发生。 |
| **D-03 需求 6：建车即硬预留 24 小时（刻意照做，风险已知，延后优化）** | v1 照字面从建车起硬预留 24h，同时把库存 DoS / 黄牛风险与 v2 的 30 分钟、5–10 分钟分层方案写进文档。 |
| **D-09 需求 3 的落差：v1 不提供成交工具（已知，待优化）** | MCP 七个薄工具没有成交能力，成交只能由人点链接；这是范围取舍而非遗漏，v2 用开关 + `place_order` 打开。 |

## 五、证据链

| 证据 | 路径 / 值 |
|---|---|
| 原始会话存档 | `~/Library/Application Support/dsh-desktop/harness/sessions/--Users-zxw--/session-0a48180a-8084-4ca9-b2b2-ad3a0c6b0012/session.v4.jsonl.zstd` |
| 派生逐字稿 | `/tmp/session-0a48-turns.md`（972,126 字节 / 约 950 KB、11,115 行） |
| 本记录 | `docs/ai-workflow/grilling-record-0001.md` |
| 逐字 transcript | `docs/ai-workflow/transcripts/grill-with-docs-0001.md` |
| 证据截图 | `docs/ai-workflow/grilling-evidence.png`（HTML 源文件同名 `.html`） |
| 术语表 | `GLOSSARY.md` |
| 规格书 | `docs/specs/0001-storefront-ui.md` |
| 决策记录 | `DECISIONS.md`（D-01…D-28）、`docs/adr/0001-agent-interface-transport.md` … `0009` |
| 仓库首次 commit | `6b2dbe1c9d701ae1fb53b7c57500e665c84e7373` — `chore: 仓库骨架（Package、TS、Vitest、Next 配置与忽略规则）` — 2026-11-27T13:50:07+08:00 |
| 术语表 commit | `f96f9165e60dd2801b0d7e6a047aa01587e0ccec` — `docs(glossary): 术语表——Product/Price/Cart/Order/Handoff Link/Quote/Reservation 等 11 个词` |
| 决策 commit | `20d76721e0e1f83c39c5d01bcc99f8ade9abd372` — `docs(decisions): D-01 到 D-12 的产品判断（含交接链路拆页与页面去 AI 痕迹）` |

> 时间关系需要说明：会话从 2026-11-27 09:17 开始，而仓库首次 commit 是同日 13:50:07；文档是在 09:17 起的会话里由 assistant 逐轮写入工作区（关键决策轮均回报「已落盘」），13:50 才统一进入 git 历史。上述 commit hash 与标题均取自当前仓库 `git log`，未改写。

---

本文由真实会话逐字摘录整理，未改写语义；逐字全文见 `docs/ai-workflow/transcripts/grill-with-docs-0001.md`。
