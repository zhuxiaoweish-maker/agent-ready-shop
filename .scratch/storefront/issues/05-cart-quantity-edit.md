# 05: 购物车页改数量（含改车端点的来源护栏）

**What to build:** 购物车页的数量步进器变成真的能用：改数量、移除商品、金额重新报价；同时把改车端点收紧成只接受网页来源，跨站改车被明确拒绝。Agent 的改车仍走 MCP 工具，不受影响。

**Blocked by:** 02

**Status:** ready-for-agent

- [ ] 改车端点接入与成交端点同一套来源判定；跨站 `Origin` 返回 `403 WEB_ONLY`，且车内容与 Reservation 均未变化
- [ ] 同源网页改车正常，返回重新报价后的 Cart
- [ ] 数量变化后页面金额更新，并出现「已重新報價」提示与 `aria-live` 播报
- [ ] 移除商品或数量归零时，对应的 Reservation 同步释放
- [ ] MCP 的 `update_cart` 在同样场景下仍然工作（证明两条入口边界不同）
- [ ] 暂未开售 / 售罄的商品在 UI 上不可加回
- [ ] `docs/api.md` 记录「REST 改车 = web-only，Agent 走 MCP」这条边界
