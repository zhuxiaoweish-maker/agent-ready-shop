# 07: 取消 Order（30 分钟窗口）

**What to build:** 顾客在收据页看到「30 分钟内可取消」，按下它，Order 变成已取消、库存回到池子里、收据仍可查；重复点只生效一次，超过窗口给明确解释。入口仍然是那条 Handoff Link，不需要登录。

**Blocked by:** 04

**Status:** ready-for-agent

- [ ] 取消用例在领域层：状态迁移 + 按 `order_items` 回池 + 单事务；`stock = -1` 的商品不回池；`pricing` 快照不动
- [ ] 新增 `POST /api/handoffs/<token>/cancel`，与成交端点同级来源护栏（web-only）
- [ ] 幂等：重复取消返回同一张已取消 Order，库存只回一次
- [ ] 窗口外返回 `409 CANCEL_WINDOW_CLOSED`；token 不存在 404；车未成交或已作废 409
- [ ] 收据页出现「取消订单」与剩余时间；取消后同一条链接仍可打开并显示已取消的收据
- [ ] 收据页文案从「不承诺取消」改写为真实的 30 分钟窗口
- [ ] 取消后 Cart 仍为 `converted`（一辆 Cart 只成交一次）
- [ ] `docs/api.md` 加入取消端点与 `CANCEL_WINDOW_CLOSED`
