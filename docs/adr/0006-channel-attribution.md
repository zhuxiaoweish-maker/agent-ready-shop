# 渠道由凭证判定，Cart 与 Order 双记

需求 11 要求所有购物车与订单都记录来源。但主流程是「AI 建车 → 顾客在网页点链接成交」，所以单字段无论记哪一头都会丢信息：只记成交渠道，AI 的贡献被网页吞掉；只记建车渠道，客服看不到顾客最后在哪成交。因此 channel 由请求入口凭证判定（MCP/API 凭证 → `agent`，网页 session → `web`），不接受请求体自报；`Cart` 记 `created_channel`，`Order` 同时记 `created_channel` 与 `checkout_channel`。

## Consequences

- AI 95 折绑定 `created_channel`，因此「AI 建车 → 网页成交」仍享折扣。这是一条必须被测试锁死的不变量，否则顾客会在成交瞬间丢掉折扣。
- 营销口径的「AI 购物车数」= `created_channel = agent` 的 Cart；「AI 成交数」= `created_channel = agent` 且已成交的 Order。两个数字都要能被 SQL 直接数出来。
- 渠道不可由客户端自报，否则网页脚本改一个字段就能骗到 95 折，需求 11 的数据也同时作废。
