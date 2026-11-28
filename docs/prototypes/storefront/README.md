# 店面互动原型（SHEPHERD · 汪喵风）

> **当前版本：`storefront-v3.html`**（2026-11-28 第四轮修正，87 KB）。按 D-11 拆成「购物车页 → 下单页 → 收据」，按 D-12 去掉全部 AI 痕迹（只留「AI 助理 95 折」一行）。**第四轮（spec 0007 / D-27）只把商品列表页搜索框 placeholder 由「搜尋商品名稱，按 Enter 送出」改为「搜尋商品名稱」**，其余视觉、状态与工具面板一律不动。
> 当前文件由 Open Design 产出（项目 `storefront-v3-round2-20261128`，run `d3df1267-e0e5-4c88-9e51-982a9ed9d154`，status = succeeded）；v3 原始版来自项目 `storefront-v3-20261127`、run `6b66f4c0`。**agent 未做自动化验证，由使用者手动验收**（AGENTS 硬规则 2）。

> **2026-11-28（D-28 / spec 0008）**：P3 的「購物車 + 收據（同一個網址）」標註**已過時**——實作現在是兩條 URL（`/c/<token>` 與 `/c/<token>/receipt`，成交後 `/c/<token>` 3xx 到收據頁）。本輪**無視覺變更**（收據畫面照搬、只拆路由），因此**未重跑 Open Design**；原型內的「同一個網址」標註只作歷史記錄，同步非阻塞。

## 文件

| 文件 | 状态 |
|---|---|
| `storefront-v3.html` | ✅ 当前版本：四页 + 购物车三态 + 下单三态；第四轮只改列表页搜索框 placeholder |
| `storefront.html` | ❌ 已作废（v2：合并式单页 + AI 文案）。只作视觉参考：列表页、详情页、收据态仍有效；其搜索框仍是旧 placeholder，不随本轮回填 |
| `*-desktop.png` / `*-mobile.png` | v2 的截图，仅作视觉参考，不代表 v3 结构 |

## 第四轮修正（2026-11-28）：搜索框 placeholder 去掉「按 Enter 送出」

**背景**：使用者 2026-11-28 10:23 的截图＋录音。页面标题「商品｜SHEPHERD」，URL `localhost:3000`（商品列表页 `/`）；红框只框住搜索框 placeholder 的尾段「按 Enter 送出」（不是整个搜索框，也不含左侧放大镜图示）；语音：「把这里的按enter送出去掉」。结论：placeholder 只保留「搜尋商品名稱」，搜索功能与 Enter 提交行为不变，不新增「搜尋」按钮或其它说明。

**唯一变更**：`storefront-v3.html:687`

```diff
-        <input class="search-input" id="searchInput" type="text" autocomplete="off" placeholder="搜尋商品名稱，按 Enter 送出">
+        <input class="search-input" id="searchInput" type="text" autocomplete="off" placeholder="搜尋商品名稱">
```

文件从 87,460 bytes 变为 87,441 bytes（−19 bytes，正好是「，按 Enter 送出」的 UTF-8 长度），行数仍 1,845 行。与上一版（`6b66f4c0` 产出的 v3）`diff -u` 只有上述 1 行、1 个 hunk，没有空白、换行、属性顺序或其它噪音。

**明确未动**：

- 左侧放大镜 SVG；`.search-box` / `.search-input` 的尺寸、边框、圆角、内距、字体与 placeholder 颜色
- `form.search-form` 元素与 `searchForm` 的 submit 处理（含按 Enter 提交、`renderList`、`searchBtn` 聚焦、`clearSearch`）
- `placeholder` 之外的输入框属性：`id`、`type`、`autocomplete`、`class`
- header、公告条、商品卡、详情页、购物车/下单/收据、工具面板、配色/token/字级/间距、RWD
- 没有新增「搜尋」按钮、图标或任何替代提示

**单档自包含**：产物无 `<link rel=stylesheet>`、`<script src>`、`@import`、`@font-face` 或 `http(s)://` 外部引用；商品图仍是内嵌样式（本原型没有 `<img>`，也没有 CDN 热链）。

**run 记录**

| 项目 | 值 |
|---|---|
| daemon | `http://127.0.0.1:49546`（v0.11.0；开跑前 `GET /api/health` → `{"ok":true}`） |
| 项目 id | `storefront-v3-round2-20261128`（名称「店面原型 v3 第二輪修正」；沿用 `frontend-design` / `default`） |
| run id | `d3df1267-e0e5-4c88-9e51-982a9ed9d154` |
| run 状态 | **succeeded**（`status:"succeeded"`、`childExited:true`、`exitCode:0`；10:24:55 起跑、10:25:27 收尾） |
| 产出路径 | `~/Library/Application Support/Open Design/namespaces/release-stable/data/projects/storefront-v3-round2-20261128/storefront-v3.html`（另有 `.artifact.json`） |
| HTML 指纹 | `sha256:e074ef23b16be7584cf0d5ba253d48753c86592a306a53d8441e067759b1ebd7`（87,441 bytes / 1,845 行） |

**diff 验证**：只读文件文本核对。`diff -u` 上一版 vs 本轮产物 = 第 687 行 1 行差异；`placeholder="搜尋商品名稱"` 在列表 view 只出现 1 次，旧字串「按 Enter 送出」0 次；无外部资源引用。依 AGENTS 硬规则 2，**没有**用浏览器、截图、注入脚本或 DOM 断言验证原型，交付后由使用者手动验收。

**非本轮范围的既有落差**（本轮一律未动）：

1. **header 仍是 v3 旧版 icon**：搜索 pill、会员 icon、购物车 icon 与角标都是既有画法；页头动作区的当前设计以 `docs/prototypes/header-actions/` 为准。
2. 原型搜索表单没有显式 `method` / `action` 属性（demo 由 JS 接管 submit，浏览器默认 GET）；上一版即如此。实现端 `src/app/page.tsx` 仍是 `method="get"` 的表单，行为不受影响。
3. 已作废的 `storefront.html`（v2）仍是旧 placeholder，不删、不改，只作视觉参考。
4. 工具面板、checkout-v2 原型等其它状态不在本轮范围。

> 2026-11-28 規則更新：此類改文案可直接實作；本輪原型同步為記錄性工作，非實作 gate（見 AGENTS.md 規則 1 例外）。

## v3 的改动清单（从 v2 到 v3）

> 以下为 v3 原始版（2026-11-27）的历史改动；第四轮只改 placeholder，见上一节。

**A. 拆两页（D-11）**

- 购物车页 `/c/<token>`：明细 + 优惠 + 五段金额 + 「前往結帳」；**移除**右栏收货车表单；空车 / 已作废两态在这里
- 下单页 `/c/<token>/checkout`：收货信息（三个必填 + Email 选填）+ 金额摘要 + 「確認付款」+「← 回到購物車」；不可成交时显示说明卡、不出现输入框
- 收据：成交后回到 `/c/<token>`，同一个 URL 变收据（**已過時**：D-28 起是兩條 URL，`/c/<token>` 成交後 3xx 到 `/c/<token>/receipt`；見上方註記）

**B. 去 AI 痕迹（D-12）**

- 公告条：`報價有效至 12:39（剩 28 分）` / 列表页改优惠信息
- header：`AI 搜尋` → `搜尋`
- 删除购物车页来源标记、空车/作废文案里的「請你的 AI 助理…」
- **保留**：`AI 助理 95 折 −NT$136` 与 `・由 AI 助理建立報價時套用`

**C. 原型工具面板**

- 页签：列表 / 详情 / 购物车 / 下单 / 收据 + 购物车三态 + 下单三态 + `示範售罄`
- 收合后的胶囊改到左下角（v2 在右下会盖住金额行）

## 手动验收建议

1. 列表页：搜索框 placeholder 只显示「搜尋商品名稱」，没有「按 Enter 送出」或其它提示；左侧放大镜仍在；输入关键词按 Enter 仍能筛选，无结果时出现「清除搜尋」
2. 切到详情 / 购物车 / 下单 / 收据再回列表：placeholder 与搜索框外观不变
3. 列表 → 详情 → `加入購物車` → 购物车页（应无任何输入框）
4. `前往結帳` → 下单页（CTA 应先为禁用）→ 填三个必填 → `確認付款` → 落在收据、URL 仍是 `/c/<token>`（原型仍如此；實作已拆成 `/c/<token>/receipt`，見 D-28）
5. 面板切「空车 / 已作废 / 报价过期 / 不可结账」四态
6. 全文搜 `AI` / `助理`：应只剩折扣那两处
7. 1280 与 390 各看一遍（390 用浏览器的设备模拟，不要直接拉窗口）
