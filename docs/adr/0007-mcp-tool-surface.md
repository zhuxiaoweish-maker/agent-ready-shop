# 工具集：七个薄工具，没有成交工具

MCP 只暴露与 REST 一一对应的薄工具：`search_products`、`get_product`、`check_availability`、`get_reviews`（只读）与 `create_cart`、`get_cart`、`update_cart`（写）。工具之所以薄，是因为它们是 REST 的封装而不是第二套业务逻辑，这也保证了价格与库存只有一份实现。故意不提供 `place_order` / `confirm_order` / `pay`：agent 因此没有能力替顾客完成交易，成交只能由人打开 Handoff Link 点一次。这是产品原则在接口层的表达，也比任何提示词约束更强——约束的是能力，不是意愿。

## Considered Options

- 厚工具（`buy_now`、`checkout_for_customer`）：流程封装会绕过人工确认，出错时也无法分辨是意图理解错还是封装流程错。
- 极简工具（`search` + `cart_op` 万能工具）：要求模型自己拼操作参数，错误率明显上升。
- 薄工具 + 允许 agent 操作网页（WebMCP）：与 ADR 0001 的传输选择冲突，且把确认的最后一公里交给最不确定的链路。

## Consequences

- 需求 3「不需要顾客再操作」在 v1 未满足，属于已知落差，见 DECISIONS D-09。
- 写工具必须带幂等键：agent 会重试，`create_cart` 重复调用不得建两个车、锁两次库存。
- 工具清单本身要被测试断言：出现 `confirm|place|order|pay` 一类工具即失败。
- v2 打开直接成交时，只需按配置多注册一个工具，不需要改已有工具体系（见 D-09 的实现预留）。
