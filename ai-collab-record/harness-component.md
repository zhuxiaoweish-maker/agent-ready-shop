# Harness 元件：定價單一實作守衛（CI check）

> **结论**：`scripts/check-pricing-guard.sh` + `.github/workflows/ci.yml` 的对应步骤，就是我自己设计并真实使用的 harness 元件（CI check）。它存在 git 历史里（v1 → v2），被真实使用 78 次 CI run + 31 次本地调用，并在合并门禁中真实拦下过 1 次违规。
>
> 本文是 `AI_WORKFLOW.md` §2.2 的展开版，证据索引与核对命令在最后一节。

## 1. 它是什么

一个 34 行的 bash 脚本，接在 GitHub Actions 的**第一步**：

- 扫描全仓 `.ts/.tsx` 里的定价链常量：`0.95`、`95 / 100`、`990`、`1000`；
- 这些常量**只允许**出现在 `src/domain/pricing.ts`（`quote()` 的唯一实现）；
- 豁免三类：测试文件（断言要写死期望金额）、`src/contracts/`、纯注释行；
- 任何命中 → 打印 `文件:行号` + 修复指引 → `exit 1` → **CI 红，挡住合并**。

它不参与算钱，只负责一件事：**「算钱这件事只能发生在一个地方」**。
这也正是它与业务代码、与普通 lint 的区别——它是一层自动生效、有失败语义、可版本化的外部约束。

它在五层 harness 全景里同时落在「约束」（不许另写一份）与「反馈」（错了就红）两层：

![Agent harness：模型外面那一圈脚手架](../docs/diagrams/agent-harness.png)

真实输出：

```
$ bash scripts/check-pricing-guard.sh
✓ 定价单一实现守卫通过：商圈常量只出现在 src/domain/pricing.ts

# 故意在 src/ 写一行 Math.floor(100 * 0.95) 后：
✗ 定价单一实现守卫失败：这些位置出现了定价链上的常量，疑似在别处重算金额。
src/_guard_demo.ts:1:export const demo = Math.floor(100 * 0.95);
修正方式：把计算挪回 src/domain/pricing.ts，其他层只调用 quote()
```

## 2. 为什么选它

这道题明确考核「价格计算只能有一份实现，网页与 agent 共用」。这条纪律有三种放法：

| 放法 | 为什么不够 |
|---|---|
| 写进 prompt / 文档 | 只是劝告。agent 新建入口时最省事的做法就是再写一次 `* 0.95`，它不会记得去看文档 |
| 靠 code review | 取决于 review 的人是否盯到这一行；而且 review 也是 AI 做的 |
| **CI check（采用）** | **在模型之外自动生效、有 exit code、每次 push 都跑**；不依赖 agent 记性，也不依赖人类巡检 |

选 CI check 还有一个现实理由：它极便宜（跑一次 < 1 秒）、无外部依赖、不会因网络或环境抖动失效，适合放进 CI 最前面——出了问题最先红，且不浪费后续步骤。

## 3. 实际被用了多少次（可核对）

| 指标 | 数字 | 说明 / 核对方式 |
|---|---|---|
| CI 每次 push / PR 自动执行 | **78 次**（75 绿 / 3 红） | `gh run list`；3 次红都是 typecheck 失败，不是守卫误报；首个 run 在 v1 commit 之后 |
| 「跨入口同價」step（v2 才加入） | **26 次** | v2 commit `37cb6a1` 之后的 run 数 |
| 本地 bash 调用（运行 / 检查 / 验证） | **31 次** | 会话记录里含 `check-pricing-guard` 的 bash 调用 |
| **真实拦下违规** | **1 次** | 合并门禁发现公告条复制定价门槛，merge 被挡，修复 commit `ec03b2b`（详见 §5） |
| 负向验证（故意注入违规） | 1 次 | 故意在 `src/server/quotes.ts` 写 `Math.floor(x * 0.95)` → 守卫红并指出行号，验证后还原 |
| 误报修正 | 1 次 | 首次运行被 `src/lib/money.ts` 注释里的「$1,000」误伤 → 加注释行豁免（同一次提交内修正） |

## 4. 改过几版 + 版本保留在 git 历史

| 版本 | commit | 日期 | 改了什么 |
|---|---|---|---|
| **v1** | `0c71e92` | 2026-11-27 13:50 | CI 四道门 + `scripts/check-pricing-guard.sh` 本体（含注释豁免） |
| **v2** | `37cb6a1` + `57b389f` | 2026-11-28 00:13 | CI 显式加「跨入口同價（REST / MCP 共用 quote）」step + job summary；补 REST→MCP 金额一致性断言 |
| 效果证据（非版本） | `ec03b2b` | 2026-11-27 14:15 | 守卫拦下公告条后，文案改为从 `PRICING_THRESHOLDS` 派生，不再复制门槛 |

说明：**组件整体是 2 个版本**（v1 → v2）；`scripts/check-pricing-guard.sh` 文件本身只有 v1 一次提交（注释豁免在 v1 提交前就修好了）。v2 是同一个 harness 组件的扩展（把「静态防重写」补上「动态验证两入口一致」），不是另一个东西。

git 历史核对（未 squash，两个版本都是真实 commit）：

```bash
git log --oneline --follow -- scripts/check-pricing-guard.sh   # 1 个 commit（v1）
git log --oneline -- .github/workflows/ci.yml                  # 2 个 commit（v1 → v2）
git show 0c71e92 --stat                                        # v1：CI 四道门 + 守卫脚本
git show 37cb6a1 --stat                                        # v2：跨入口同價 step
git show 57b389f --stat                                        # v2 配套：跨入口金额一致性断言
```

## 5. 真实战果：它拦下过一次真实违规

- 合并 agent 在门禁里发现守卫红：`src/app/_view-models/catalog.ts` 的列表页公告条写死了 `全館滿 NT$1,000 折 NT$100・滿 NT$990 免運`——等于把定价事实复制到了 `src/domain/` 之外。
- 按规则，merge agent **没有 push、也没有擅自改文案**，报告了原因。
- 修复 commit `ec03b2b`：公告条改为从 `PRICING_THRESHOLDS` 派生，不再复制门槛。现在那段代码的注释里还写着「守卫会拦下 domain 之外的 1,000 / 990」。

这是它从「设计」变成「有效」的一刻：拦下的不是假想违规，而是 agent 自己差点合入的真实违规。

## 6. 边界与下一步

- **局限**：`grep` 是启发式——只认这几个字面量；换一种写法（例如 `950 / 1000`）就抓不到。
- **下一步（v3，尚未实现）**：给守卫本身写自检——构造一个违规文件断言 `exit 1`、构造干净文件断言 `exit 0`，并接进 CI。动机很具体：v1 发生过一次误报，而 v2 只加了步骤，没测规则本身；否则哪天有人改坏了守卫，它会永远绿着说「一切正常」。

## 7. 证据索引

路径均相对仓库根目录。

| 证据 | 位置 |
|---|---|
| 守卫脚本 | `scripts/check-pricing-guard.sh` |
| CI 工作流 | `.github/workflows/ci.yml`（步骤名：定價單一實作守衛／跨入口同價） |
| v1 / v2 / 配套断言 / 拦截后修复 | commits `0c71e92`、`37cb6a1`、`57b389f`、`ec03b2b` |
| 设计、正反验证、真实拦截的对话记录 | `ai-collab-record/session-record-0001.md` `L2250`–`L2295`（Turn 37）、`L4802`–`L4890`（Turn 71） |
| 五层 harness 全景（本文组件在其中「约束 + 反馈」层） | `docs/diagrams/agent-harness.png` |
| 展开叙述（为什么、在哪里、边界） | `AI_WORKFLOW.md` §2.2 |

> 注：行号按 2026-11-28 13:46 导出的 `session-record-0001.md` 版本；若重新导出，按 turn 号（37 / 71）定位更稳。
