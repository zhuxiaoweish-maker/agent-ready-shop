# AI_WORKFLOW.md — 我如何与 AI 协作完成 Agent-Ready Shop

> 本文是本项目（虚构零售店 SHEPHERD，同时开放网页与远程 MCP）的 AI 协作记录（由 AI 起草、我核对证据后定稿）：从拿到需求到交付，我和 AI 各自负责什么、我建了哪些 harness 来约束它、以及 4 个真实失败与修正。
> 第二题 `SHARE.md` 讲的是**通用的工作流设计**（Matt Pocock 的 Skills 体系 + Open Design + 随便说）；本文是**同一套工作流在本 repo 的落地证据版**——每个说法都附 commit / 文件 / 对话记录行号。
> 对话记录全文见 `ai-collab-record/session-record-0001.md`（可读版，168 turns），文中的 `L…` 指该文件行号，按 2026-11-28 13:46 导出版本。

## 0. 30 秒版

- **交付**：可运作网页（Next.js 16 + Tailwind + Drizzle/libSQL）+ 远程 MCP（8 个工具，无成交工具）+ REST；线上 <https://agent-ready-shop.netlify.app>（Netlify + Turso 远端库）。**28 个测试文件 / 463 个用例**全绿，CI 5 道门。
- **协作方式**：我负责定义问题、做产品与视觉判断、管账号与最后验收；AI（Lead + 子 agent + Open Design）负责实现、写文档、自证与跑门禁。本项目的业务代码与测试**全部由 AI 写出**，我没有手写业务代码——所以我的工作重点不是「写」，而是**设计一道能让 AI 的产出可被验证、可被拒绝的流水线**。
- **最想讲的 harness 元件**：CI 检查「定价单一实现守卫」——一个 34 行的 bash 脚本，把「价格只能有一份实现」这条考题要求变成每次 push 都会执行的失败判定。**78 次 CI run、31 次本地调用、真实拦下 1 次违规、git 里 2 个版本**（§2.2）。
- **4 个失败**：子 agent 不落盘、守卫误报、守卫真拦截、`in_stock` 哨兵口径（§3）。

---

## 1. 整体流程：从拿到需求到交付

### 1.1 一条流水线（六步，全部有证据）

```mermaid
flowchart TD
    classDef a fill:#fff3e0,stroke:#f57c00,color:#e65100
    classDef d fill:#e1f5fe,stroke:#0288d1,color:#01579b
    classDef e fill:#e8f5e9,stroke:#388e3c,color:#1b5e20
    classDef v fill:#f3e5f5,stroke:#7b1fa2,color:#4a148c

    S1["① 需求拷问<br/>/grill-with-docs 12 轮"]:::a
    S2["② 视觉定调<br/>Open Design 多风格抽卡"]:::d
    S3["③ 任务切片<br/>/to-tickets → issues #1–#14"]:::e
    S4["④ 并行实现<br/>61 个子 agent + worktree 隔离"]:::e
    S5["⑤ 工程闭环<br/>TDD 红绿 + 两轴独立 review + CI 5 道门"]:::v
    S6["⑥ 人工验收<br/>真人走查 + 随便说圈选语音"]:::v
    S7(["⑦ 发布<br/>Netlify + Turso"]):::v
    S1 --> S2 --> S3 --> S4 --> S5 --> S6
    S6 -->|有反馈| S3
    S6 -->|达标| S7
```

| 阶段 | 产出 | 关键证据 |
|---|---|---|
| ① 需求拷问 | `DECISIONS.md` D-01–D-12、ADR 0001–0009、`GLOSSARY.md`、spec 0001 | commit `20d7672`、`b084a63`、`f96f916`、`8f66c62`；归档 `docs/ai-workflow/grilling-record-0001.md` |
| ② 视觉定调 | 7 套风格方向 → 收敛到 SHEPHERD 的 storefront 原型（v3） | `docs/prototypes/`、`docs/ai-workflow/style-gacha-comparison.png`；用户手动验收（硬规则 2） |
| ③ 任务切片 | 14 个 GitHub issue（初始 7 个 tracer-bullet 依赖图 + 后续反馈/收尾票） | issues #1–#14（全 closed）、`docs/specs/` 9 份 spec |
| ④ 并行实现 | 每个 ticket 一个 fresh 子 agent + 独立 worktree/分支；merger 子 agent 合并 | 61 次子 agent 调用；`docs/ai-workflow/multi-agent-parallel-tasks.png`；PR #8（7 个 ticket 合并） |
| ⑤ 工程闭环 | TDD 红绿、两轴独立 review、CI 5 道门 | review 报告见 `L5670`–`L5800`；修复 commit 串见 §2.3；`docs/ai-workflow/tdd-full-suite-green.png` |
| ⑥ 人工验收 | 多轮反馈 → D-22–D-29；PR #15–#18 | `docs/ai-workflow/suibianshuo-feedback-cart-badge.png`；PR #15/#16/#17/#18；`L13309`–`L13695` |
| ⑦ 发布 | Netlify 长期站点 + Turso 远端库；线上 MCP 验证 | commits `8e54382`、`7acfe42`、`bd26416`、`41c08e3`；`docs/deployment.md`；PR #8 |

### 1.2 我和 AI 各自负责什么

| 环节 | 我（候选人） | AI（Lead + 子 agent + Open Design） |
|---|---|---|
| 需求理解 | 回答拷问、拍板模糊点（例：`L106`「我选A」；D-02/D-03 选「照字面做 + 记录风险」） | 出问题、列选项与后果、把结论落成 DECISIONS/ADR/GLOSSARY/spec |
| 视觉 | **手动验收**每版原型；用「随便说」圈选 + 语音给局部反馈 | 产出多方向原型；按验收稿实现；**不得**自己截图验证原型（硬规则 2） |
| 工程 | 定硬规则与验收标准；决定哪些反馈要做（D-07 v2 范围、D-29 暂缓） | 写代码/测试/文档；自己跑 gates；交叉 review；不 squash 提交 |
| 账号与发布 | Turso 设备登录、Netlify 授权由我本人点按完成（`L6406`、`L10050`） | 用已登录的 CLI 建库、部署、线上验证、回填文档；凭证不进仓库 |
| 最终验收 | 本地/线上真人走查；驳回不合格的视觉或交互 | 按反馈修复、复验、再交付 |

一句话：**AI 负责「做出来并自证」，我负责「定义什么算对、并判断它是否真的对了」。**

### 1.3 刻意不交给 AI 的四件事，以及为什么

1. **视觉与体验的最终验收**——审美和「这个间距变别扭了」无法写成自动断言，交给 agent 自己截图验证只会制造虚假信心。所以硬规则 2 明令：agent 不得用无头浏览器/截图/DOM 断言验证 Open Design 原型，原型由我手动验收（`AGENTS.md` 硬规则 2，commit `6a7c04a`）。落地时我是这样做的：开发中反复要求「设计稿回来先给我看」，验收后才允许派实现。
2. **账号、凭证与登录**——不可逆、且涉及第三方授权。Turso 的设备授权与 Netlify 的 GitHub 授权都是我本人在浏览器里点按完成的（`L6406`、`L10050`；agent 只拿到已登录的 CLI 会话，部署凭证只落在仓库外的 600 权限文件里）；Vercel 因手机验证无法长期化，也是我这边决策改用 Netlify（`L6231`–`L6236`、`L10140`–`L10146`）。
3. **产品范围与「哪些反馈要做」**——最后一轮我判定「成交后点购物车会跳回收据页」是逻辑错误，但决定**先记录不改**（D-29，commit `dacf3bf`）；同样，D-07 从「全量返回」改成「分页 + 摘要」的范围也是我拍板的。AI 负责给选项、写清代价，不替我做产品优先级。
4. **需求原意的裁决**——这份作业的需求故意含糊、互相矛盾（需求 3 与 9、需求 4 与 5、非功能 D 与规模化）。哪些按字面做、哪些要反对 PM，由我决定并承担后果；AI 的职责是把矛盾摊开、把每种读法的代价写清楚。典型证据：D-02/D-03 我选「照字面做，把风险写进 DECISIONS」，`L290`、`L716`。

> 补充：真实金流与个资也刻意不交给 agent——付款是模拟的（`paymentMethod: 'simulated'`），个资只在网页端由我本人填写，从不经过 agent。

---

## 2. Harness 设计

我建的不是一个「更大的 prompt」，而是五层脚手架：上下文、工具、约束、反馈、编排。这里先给全景，再深挖一个元件。

### 2.1 五层脚手架（全景）

![Agent harness：模型外面那一圈脚手架](docs/diagrams/agent-harness.png)

| 层 | 作用 | 我在本 repo 建的东西 |
|---|---|---|
| ① 上下文 | 让 agent 知道规则与背景 | `AGENTS.md`（9 条硬规则）、`DECISIONS.md`（29 条决定）、`GLOSSARY.md`、9 份 spec、9 份 ADR、会话压缩检查点 |
| ② 工具 | 让 agent 能作用于世界 | MCP 8 个工具（刻意没有成交工具，ADR 0007）、REST、文件/shell/浏览器工具 |
| ③ 约束 | 把「不该发生」变成硬约束 | **定价单一实现守卫（CI check）**、`WEB_ONLY` 同源校验、Open Design 硬规则、commit 不 squash、子 agent 写作用域不重叠 |
| ④ 反馈 | 让 agent 自己知道对不对 | CI 5 道门、463 测试、typecheck、build、跨入口同價、78 次 CI run 的反馈 |
| ⑤ 编排 | 多 agent / 多步骤协作 | 61 次子 agent、ticket 依赖图、worktree 隔离、两轴独立 review、Lead 复核 |

### 2.2 深挖：定价单一实现守卫（CI check）

**为什么选这个形式。** 题目点名考核「价格计算只能有一份实现，网页与 agent 共用」。这条纪律有三种放法：

| 放法 | 为什么不够 |
|---|---|
| 写进 prompt / 文档 | 只是劝告。agent 新建一个入口时最省事的做法就是再写一次 `* 0.95`，它不会记得去看文档 |
| 靠 code review | 取决于 review 的人有没有盯到这一行；而且 review 也是 AI 做的 |
| **CI check** | **在模型之外自动生效、有 exit code、每次 push 都跑**——它不参与算钱，只负责「算钱这件事只能发生在一个地方」 |

**它怎么工作**（`scripts/check-pricing-guard.sh`，34 行）：

1. `grep` 全仓 `.ts/.tsx` 里的定价链常量：`0.95 | 95 / 100 | 990 | 1000`；
2. 只允许出现在 `src/domain/pricing.ts`（`quote()` 的唯一实现）；
3. 豁免三类会误伤的：测试文件（断言要写死期望金额）、`src/contracts/`、纯注释行；
4. 有命中 → 打印 `文件:行号` + 修复指引 → `exit 1` → CI 红。

真实输出（本次实跑）：

```
$ bash scripts/check-pricing-guard.sh
✓ 定价单一实现守卫通过：商圈常量只出现在 src/domain/pricing.ts

# 故意在 src/ 写一行 Math.floor(100 * 0.95) 后：
✗ 定价单一实现守卫失败：这些位置出现了定价链上的常量，疑似在别处重算金额。
src/_guard_demo.ts:1:export const demo = Math.floor(100 * 0.95);
修正方式：把计算挪回 src/domain/pricing.ts，其他层只调用 quote()
```

**实际被用了多少次（可核对）**：

| 指标 | 数字 | 核对方式 |
|---|---|---|
| CI 每次 push/PR 自动执行 | **78 次**（75 绿 / 3 红；3 次红都是 typecheck，不是守卫误报） | `gh run list`；首个 run 在 commit `0c71e92` 之后 |
| 「跨入口同價」step（v2 才加入） | **26 次** | v2 commit `37cb6a1` 之后的 run 数 |
| 本地 bash 调用（运行 / 检查 / 验证） | **31 次** | 会话记录里含 `check-pricing-guard` 的 bash 调用 |
| **真实拦下违规** | **1 次** | 合并门禁发现 `src/app/_view-models/catalog.ts` 公告条复制了 `1,000 / 990`，merge 被挡；修复 commit `ec03b2b`（`L4802`–`L4890`） |
| 负向验证（故意注入违规） | 1 次 | v1 写完在 `src/server/quotes.ts` 写 `Math.floor(x * 0.95)` → 守卫红并指出行号，验证后还原（`L2250`–`L2295`） |
| 误报修正 | 1 次 | 第一次跑被 `src/lib/money.ts` 注释里的「$1,000」误伤 → 加注释豁免（同一次提交内修正） |

**改过几版（git 历史）**：

| 版本 | commit | 改了什么 |
|---|---|---|
| v1 | `0c71e92` | CI 四道门 + `scripts/check-pricing-guard.sh` 本体（含注释豁免） |
| v2 | `37cb6a1` + `57b389f` | CI 显式加「跨入口同價（REST / MCP 共用 quote）」step + job summary；补 REST→MCP 金额一致性断言 |
| 效果证据（非版本） | `ec03b2b` | 守卫拦下后，公告条改为从 `PRICING_THRESHOLDS` 派生，不再复制门槛 |

**它的边界与下一步**：`grep` 是启发式——换一种写法（例如 `950 / 1000`）就抓不到。这正是我想加的 v3：**给守卫本身写自检**（构造违规文件断言 exit 1、干净文件断言 exit 0），否则哪天有人改坏了守卫，它会永远绿着说「一切正常」。

> 完整证据卡（含核对命令与 git 历史）：`ai-collab-record/harness-component.md`。

### 2.3 第二元件：并行子 agent 编排（约束与复核）

- **61 次子 agent 调用**：每个 ticket 一个 fresh implementer（独立分支/worktree），merger 子 agent 负责合并；design helper 由 Open Design 承担。
- **权限边界**：子 agent 不 push、不合并、不改自己写作用域外的文件（硬规则 9，commit `1f7ce74`）；Lead 负责合并与最终验证。
- **独立 review**：写码会话**不**自审。集成完成后开两个 fresh 子 agent 并行做 **Standards 轴 + Spec 轴** review，对照 `git diff main...HEAD`（63 files / +8,896 行）。Standards 轴一次报出 8 条硬违规——包括「app 层又算了一遍库存」（违反规则 3）、`quota` 术语漂移、文档声称的护栏不存在、决策追记、spec 未回写等（`L5670`–`L5800`）。
- **修完再合**：由 fresh implementer 修，修复落在 10+ 个独立 commit（`c0bb89b` rate-limit 去 quota、`463da8f` 改车上限移到 server 纯函数、`d572511` 标题从 `CATALOG_COPY.title` 派生、`d55b13d` handoff 视图模型按关注点拆分、`c21a07a`/`cbb1364`/`877831f`/`3093ef8`/`11ff996`/`6375419` 等），没有 squash。
- **历史即证据**：5 个 PR 全部用 merge commit 合并（`02d49ee`、`daa4cce`、`d336e6d`、`c0b4972`、`f39993f`），14 个 issue 一一对应。

### 2.4 九条硬规则的用途

`AGENTS.md` 不是「AI 规矩集」，是**给 agent 的可执行约束**，每条都对应一次真实踩坑（§3）：

| 规则 | 内容 | 对应证据 |
|---|---|---|
| 1 | UI 一律 Open Design，**无例外**（原型里画过也要先确认） | `6a7c04a`、`1f7ce74` |
| 2 | 不得自动验证 Open Design 原型（无头浏览器/截图/DOM 断言） | `6a7c04a` |
| 3 | 价格与库存只有一份实现（`src/domain/`） | 守卫 `0c71e92`、review 修复 `463da8f` |
| 4 | 先写决定，再写代码 | `DECISIONS.md` 29 条、ADR 9 份 |
| 5 | commit 粒度 = 一个可指认的判断，不 squash | 全部 PR/commit 历史 |
| 6 | 术语以 `GLOSSARY.md` 为准 | review 抓到的 `quota/throttle` 漂移 → `c0bb89b` |
| 7 | 可并行的任务必须交给多个子 agent | 61 次 spawn、issue 依赖图 |
| 8 | 说明方案优先用图 | `docs/diagrams/` 5+ 张图 |
| 9 | 子 agent 与 Lead 同等受约束；派活必须内嵌规则、写域不重叠、自己跑 gates 不 push | `1f7ce74` |

---

## 3. 失败与修正（4 个关键时刻）

### 3.1 子 agent「不落盘」：派活没有要求阶段性产出

- **发生了什么**：调研 Open Design 参考品牌的子 agent 建了目录、但 20 分钟没写任何文件；我以为它卡住了，用户说「我明明看到它还在跑」。我承认观测边界：我只能看到仓库里的文件，看不到它的临时产物。
- **谁抓到**：用户（「它还在跑」）+ 我复核。
- **修正方向**：接管并改用 `--dump-dom` 取 JS 渲染后的 DOM（不再靠截图重试，避免弹窗/懒加载干扰）；同时改委派规则——**任何委派任务的第一个产出必须是「一个可打开的文件」**，不是「一份完成品」。
- **落成的 harness 调整**：子 agent 任务的验收标准里加上「阶段性落盘」；后续 ticket 都先写 spec/测试文件再实现。
- **证据**：`ai-collab-record/session-record-0001.md` `L2040`–`L2095`（Turn 33–34）。

### 3.2 守卫误报：harness 也会误伤，先做正反两向验证

- **发生了什么**：守卫第一次跑就红——命中的是 `src/lib/money.ts` 注释里提到的「$1,000」，不是真的重算金额。
- **修正**：加「纯注释行豁免」；随后做负向验证：故意在 `src/server/quotes.ts` 写 `Math.floor(x * 0.95)` → 守卫红并指出 `文件:行号`，验证后还原。
- **落成**：守卫从「能跑」变成「已知会红、红的理由正确」；CI 的第一步固定为它。
- **证据**：commit `0c71e92`；`L2250`–`L2295`（Turn 37）。

### 3.3 守卫真拦截：公告条把定价门槛复制到了 UI

- **发生了什么**：合并门禁里守卫红——`src/app/_view-models/catalog.ts` 的列表页公告条写死 `全館滿 NT$1,000 折 NT$100・滿 NT$990 免運`，把定价事实复制到了 domain 之外。merge agent 按规则没有 push、没有擅自改文案。
- **修正**：`ec03b2b` 把公告条改成从 `PRICING_THRESHOLDS` 派生，现在代码注释里写着「守卫会拦下 domain 之外的 1,000 / 990」。
- **意义**：这是这个 harness 从「设计」变成「有效」的一刻——它拦下的不是假想违规，而是 agent 自己差点合入的真实违规。
- **证据**：commit `ec03b2b`；`L4802`–`L4890`（Turn 71）。

### 3.4 `in_stock` 口径：我给的 spec 不完整，子 agent 没有擅自改

- **发生了什么**：D-07 v2 的 spec 里 `in_stock` 写的是 `stock > 0`，但数据里 `stock = -1` 是「无限库存」哨兵（P052）。子 agent 实现时明确标注「按你给的 `stock>0` 写死，但 `-1` 会被误判；已在文档标注待 Lead 拍板，未擅自改成 `stock<>0`」。
- **谁抓到**：子 agent 主动上报 + 我复核（这正是我希望的行为：**不确定就停，不要替用户决定**）。
- **修正**：口径统一为 `stock <> 0`（含 `-1` 无限库存、不扣预留），同步 spec 0009、REST/MCP 过滤与验收断言。
- **落成**：spec 里把「边界/哨兵」写成显式验收条件；后续 `in_stock=false` 的 SSR 实测也按这个口径核对。
- **证据**：`L12850`（Turn 161）、`docs/specs/0009-catalog-pagination-review-summary.md` L100/L276。

> 另有一条不算「失败」但值得记的时刻：独立 review 抓到 8 条硬违规（含 app 层第二份库存计算、术语漂移、文档与实现相反），说明**写码会话一定不能自审**——见 §2.3。

---

## 4. 证据索引

### 4.1 说法 → 证据

| 说法 | commit / 文件 | 对话记录 |
|---|---|---|
| 需求拷问 12 轮 → D-01–D-12 / ADR / GLOSSARY / spec | `20d7672`、`b084a63`、`f96f916`、`8f66c62`；`docs/ai-workflow/grilling-record-0001.md` | 拷问阶段（turn 1 起） |
| 视觉多风格抽卡 | `docs/prototypes/`、`docs/ai-workflow/style-gacha-comparison.png` | —（视觉验收为人工，无可引用的 agent 对话） |
| 14 个 issue / 7 个 ticket 并行 / 5 个 PR 不 squash | issues #1–#14；PR #8/#15/#16/#17/#18；merge commits `02d49ee`…`f39993f` | `L4960`–`L5100` |
| 两轴独立 review 抓到 8 条硬违规 + 修复 commit 串 | `c0bb89b`、`463da8f`、`d572511`、`d55b13d`、`c21a07a`、`cbb1364`、`877831f`、`3093ef8`、`11ff996`、`6375419` | `L5670`–`L5800`（Turn 80–82） |
| 守卫 v1（含注释豁免） | `0c71e92`、`scripts/check-pricing-guard.sh`、`.github/workflows/ci.yml` | `L2250`–`L2295`（Turn 37） |
| 守卫真拦截公告条 → 修复 | `ec03b2b` | `L4802`–`L4890`（Turn 71） |
| 守卫 v2（跨入口同價 + 断言） | `37cb6a1`、`57b389f` | 对应 CI 步骤名 |
| `in_stock` 哨兵口径 | spec 0009 L100/L276；实现 `src/server/catalog.ts` | `L12850`（Turn 161） |
| 子 agent 不落盘 → 委派规则 | — | `L2040`–`L2095`（Turn 33–34） |
| 硬规则 1/2/9 | `6a7c04a`、`1f7ce74`、`AGENTS.md` | `L9482`–`L9566` |
| 多轮用户反馈（D-22–D-29） | `dacf3bf`（D-29）、DECISIONS.md、PR #15–#18 | Turn 100–166 |
| 线上部署与 MCP 验证 | commits `8e54382`、`7acfe42`、`bd26416`、`41c08e3`；`docs/deployment.md` | 部署轮次 |

### 4.2 快速核对命令

```bash
pnpm test --run                              # 28 files / 463 tests
bash scripts/check-pricing-guard.sh          # 守卫：✓ / exit 0
pnpm typecheck && pnpm build                 # 与 CI 同款
gh run list --limit 300                      # CI 运行次数（78）
git log --oneline --follow -- scripts/check-pricing-guard.sh   # 守卫历史（1 个 commit）
git log --oneline -- .github/workflows/ci.yml                  # 守卫 v1→v2（2 个 commit）
git log --oneline --merges                   # 不 squash 的 merge 历史
```

### 4.3 数据快照（2026-11-28）

- 测试：**28 files / 463 tests** 全绿；typecheck、build、pricing guard 同轮绿。
- CI：**78 次 run**（75 绿 / 3 红，红都是 typecheck），首 run 在守卫落地之后。
- 子 agent：**61 次**调用；issues #1–#14；PR #8/#15/#16/#17/#18（全 merge commit）。
- 文档：9 份 spec、9 份 ADR、`DECISIONS.md` D-01–D-29、`GLOSSARY.md`。
- MCP：**8 个工具**（只读 5 + 写 3），**刻意没有**成交/下单/支付工具（ADR 0007）。
- 线上：<https://agent-ready-shop.netlify.app>（Netlify + Turso）。

### 4.4 原始对话记录

- 可读全文：`ai-collab-record/session-record-0001.md`（168 turns，含每轮时间、工具调用摘要、子 agent 消息、7 个压缩检查点；已脱敏）。
- 原始存档（未编辑、含 reasoning 与完整工具输出）：DSH 会话目录 `session-0a48180a-…/session.v4.jsonl.zstd`（路径见记录文件头部）。

---

## 5. 这套工作流的边界

和 `SHARE.md` 第 5 节一致，这套东西不是万能的：

- **它不提升视觉质量**：TDD 管不了「好看」，所以视觉必须 Open Design + 人验收；这也是我保留「不交给 AI」清单的原因。
- **它对 0→1 的探索期不划算**：需求还没想清楚时，硬走拷问 → spec → ticket 纯属内耗；这个项目需求是明确的（只是刻意矛盾），所以适用。
- **Token 成本与集成风险**：每次 fresh 子 agent 都要重载上下文；ticket 切片不好时，「单元测试全绿但合起来跑不通」的集成陷阱会出现——本项目的对策是接口契约先锁死（spec/GLOSSARY）+ 集成分支上再跑全量门禁 + 两轴 review。
