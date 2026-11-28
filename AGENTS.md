# AGENTS.md

给所有在本仓库工作的 AI agent 的上下文文件。规则优先于个人偏好；与代码冲突时，先改代码，再来改这里。

## 这个仓库是什么

一家虚构零售店的面试作业（Agent-Ready Shop）：同一份商业逻辑同时暴露给人类网页与 AI 助理（远程 MCP + REST）。解释「为什么这样做」的文件是 `DECISIONS.md`（对 PM）与 `docs/adr/`（对未来的工程师），术语表是 `GLOSSARY.md`，**分层与依赖规则见 `docs/architecture.md`**（改代码前先读它的第 2 节）。

## 视觉基线

UI 风格已暂定：借参考品牌（汪喵星球）的**信息结构与视觉语言**——`#FF9E1B` 只做公告条与主 CTA、4px 圆角、直角商品图、dotted 分隔线、米白底 `#F9F8F4`、深棕文字 `#6C5C53`。
**商店身份是 `SHEPHERD`，不是参考品牌**；商品目录自 D-20 起改用参考品牌「汪喵星球」的真实商品与图片（用户新指令覆盖原「不要照搬参考品牌商品」规则；仅面试演示，版权/ToS 风险见 D-20），不再使用虚构三件套。定价测试的已验证金额锚点（2,810 / −100 / 0 / −136 / 2,574）仍以测试 fixture 为准，不随商品数据变化。

## 硬规则

1. **所有 UI 与视觉设计相关的问题，一律交给 Open Design，不要自己直接处理。**
   范围包括但不限于：页面布局、视觉层级、配色调色、字体、间距、组件样式、图标、动效、响应式断点、手机端呈现、原型稿、设计评审意见。
   本地 Open Design 是运行中的桌面 App（`/Applications/Open Design.app`），其 daemon 的 HTTP API 端口每次启动会变，从 `~/Library/Application Support/Open Design/namespaces/release-stable/logs/daemon/latest.log` 末尾那个 JSON 里的 `url` 取（例：`http://127.0.0.1:65411`）。工作流：
   - `POST /api/projects` body `{id, name, skillId, designSystemId, metadata:{skipDiscoveryBrief:true}}` 建项目（`id` 必填，会落到 `data/projects/<id>/`）
   - `POST /api/runs` body `{message, projectId, agentId:"claude"}` 启动设计任务，返回 `runId`
   - `GET /api/runs/<runId>` 轮询状态（跑的时候别并发打接口，daemon 会卡死）；产物写在项目目录里，交付前只读文件文本
   - 参考 skill：`frontend-design`、`design-taste-frontend`、`ui-ux-pro-max`、`web-artifacts-builder`
   如果它不可用：**先报告并等待**，不要自己顶上，也不要临时自创一套视觉规范。
   **这条规则没有例外：即使原型里已经画好了某个元素（图标、角标、空态、间距、文案排版、移动端适配），把它补进页面也算 UI 变更——必须先确认 Open Design 原型里有这个状态；原型没有的状态，先让 Open Design 补原型，再实现。实现只能照验收过的原型落地，不得用既有 token「顺手」猜一套视觉。**

   **例外（2026-11-28 使用者新增）：只改文案、或删除既有元素，不必交给 Open Design，直接改实现并跑 gates 即可。**
   - **只改文案**：不改布局、间距、字号、颜色、层级、断点与交互，只替换可见文字 / placeholder / aria-label / 标题等字符串。
   - **删除既有元素**：整块移除既有 DOM / 样式 / 文案，不新增、不替换、不重排任何视觉元素；若删除后需要重新设计周围的间距或布局（不只是移除元素本身），仍按规则 1 交给 Open Design 或先问使用者。
   - **原型/设计稿同步是可选的**：原型仍保留被删元素或旧文案时，实现直接改，并在相应 prototype README / 文檔加一行「已於 2026-11-28 起直接移除/改文案，原型同步非阻塞」；重跑原型只是可选的同步动作，不是实作 gate。
   - 不確定是否屬於「只改文案 / 刪元素」時，仍按本規則 1 處理，或先問使用者。
2. **Open Design 产出的原型/设计稿，agent 不要自己跑自动化验证**（无头浏览器截图、注入脚本点界面、DOM 断言一律不做）。原型由使用者手动验收；agent 只负责交付文件路径与「这一版改了什么」的清单。需要核对事实时最多读文件文本，不动浏览器。
3. **价格与库存只有一份实现**，放在 `src/domain/`。网页、REST、MCP 只能 import，不得各自重算金额。任何绕过它的写法都等同于 bug。
4. **先写决定，再写代码**。每个影响产品行为的判断先进 `DECISIONS.md`（原需求 / 我的假设 / 我的判断 / 取舍）。难以逆转、未来读者会问「为什么这样做」的，另写 `docs/adr/NNNN-slug.md`。
5. **commit 粒度 = 一个可指认的判断**，不 squash。harness 组件每次改版单独提交并打 tag。
6. **术语以 `GLOSSARY.md` 为准**：Product、Review、Price、Cart、Order、Customer、Channel、Handoff Link、Quote、Reservation、Shipping Fee。新词先加进术语表，再在代码里用。
7. **可以并行的任务，必须交给多个子 agent 并行完成**，不要串行地一个个做。典型可并行：独立页面的实现、互不依赖的调研、多个设计方向的探索、测试与文档的分头准备。分配给子 agent 的写作用域必须互不重叠，并在任务描述里写清边界。
8. **向用户说明方案时优先用图，不要只堆段落。** 架构、流程、状态机、数据关系、取舍对比，都先画图再配一句结论。图的产出方式：`docs/diagrams/*.html`（手写 SVG）+ 无头 Chrome 截图成同名 `.png`，然后在回复里用 `![说明](相对路径)` 内嵌。图要和代码同步更新，过期图比没有图更糟。
9. **子 agent 与 Lead 同等受本文件约束，Lead 对子 agent 的产出负最终责任。**
   派子 agent 时，Lead 必须遵守：
   - 在任务 prompt 里写明「先读仓库根 `AGENTS.md`，严格遵守其中硬规则」，并**内嵌硬规则 1/2/7 的要点**（UI 一律 Open Design、不得自动化验证原型、可并行任务拆子 agent）；
   - 涉及 UI 的任务，必须给出 Open Design 原型的具体文件路径，并写明「实现只按该原型的视觉规格，不得自创样式/图标/间距/文案排版；原型缺的状态先回报，不得自己补设计」；**规则 1 的文案/删元素例外同样适用：此类改动可直接实现、直接跑 gates，不必等原型同步，但仍要写清写作用域；**
   - 给子 agent 的写作用域必须互不重叠，并要求它自己跑 gates、不要 push（由 Lead 合并推送）；
   - 子 agent 的产出若违反硬规则 1/2，视为未完成、必须返工；不得因为「看起来差不多」而合入。
   **任何 agent（含子 agent）不得以「原型里已经画过」为理由跳过 Open Design 直接实现 UI 变更；也不得用无头浏览器/截图/DOM 断言验证原型。**

## 已知的刻意取舍（不要「顺手修好」）

- 建车即硬预留 24 小时（D-03 / ADR 0004）：这是 v1 的刻意照做，优化方向已登记，不要擅自改成 30 分钟。
- 交接链接永久可达，但成交效力受报价有效期约束（ADR 0003）：不要给链接加过期返回 404。
- 搜索结果含未披露的商业加权（D-06）：只影响排序位置，不要让它影响价格、库存、评分、评论。
- MCP 工具里没有成交工具（D-09 / ADR 0007）：这是刻意的，不是遗漏。
- 商品与评论不再全量返回（D-07 v2）：商品搜索默认分页（`limit` 50、上限 200）并支持 `category` / `price_min` / `price_max` / `in_stock` 过滤；评论给 agent 用摘要工具（好评率 / 高频优缺点 / 精选各 ≤ 3 条），完整评论仍可读。不要退回「一次回传全部」。

## 命令

```
pnpm dev        # 本地启动（libSQL 文件库，自动建表与灌入 products.json）
pnpm test       # Vitest，重点是定价管线与预留/扣减
pnpm typecheck  # tsc --noEmit
pnpm build      # 生产构建
```
