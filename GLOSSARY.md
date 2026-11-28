# Agent-Ready Shop

一家虚构的零售商店，同一份商业逻辑同时暴露给两类顾客：人类在自己的浏览器里，AI 助理经由远程 MCP 与 REST 接口。本文件只定义语言，不记录实现与决策。

## 商品与价格

**Product**: 可被浏览、查询与购买的商品。
_Avoid_: item、SKU（SKU 是 Product 的一个属性，不是 Product 本身）

**Review**: 顾客对某个 Product 留下的评价内容。
_Avoid_: comment、feedback

**Review Summary**（评论摘要）: 某个 Product 的评论聚合视图，一次给出好评率、评分分布、高频优缺点与精选评论，供 agent 不必逐条翻阅即可判断口碑；不替代完整评论列表。
_Avoid_: review report、rating digest、feedback overview

**Positive Rate**（好评率）: Review Summary 中评分 ≥ 4 的评论占全部评论的百分比，保留 1 位小数；没有评论时为 null。
_Avoid_: satisfaction rate、good rate、score

**Featured Review**（精选评论）: Review Summary 中按固定规则挑出的代表性评论，好评与差评各最多 3 条；不足时少给，不补写，也不摘选注入内容。
_Avoid_: top review、best review、highlight

**Price**: 某 Product 在某一时刻的单位售价，属于报价快照的一部分，不随页面渲染而重新计算。
_Avoid_: cost、amount

## 交易

**Cart**: 顾客表达购买意向的集合，尚未成交，不产生履约义务。
_Avoid_: basket、bag、shopping list

**Order**: Cart 被确认后产生的成交记录，有唯一编号与不可变的内容快照。
_Avoid_: purchase、transaction、invoice

**Customer**: 下单或意图下单的人；在本商店中通常没有账号，只能由 Cart 与 Order 反推。
_Avoid_: user、buyer、account、member

**Handoff Link**: 指向某个 Cart 的、免登录且永久可达的 URL，路径为 `/c/<token>`。成交前是购物车页；成交后 3xx 到 `/c/<token>/receipt` 收据页。永久指可达性（URL 永不 404），不指成交效力。
_Avoid_: checkout link、magic link、confirm link、deep link

**Receipt**: 成交后由 `/c/<token>/receipt` 渲染的订单收据页，凭据仍是同一个 Handoff Link token；金额与商品取成交快照，个资只以掩码出现，30 分钟窗口内可取消。
_Avoid_: invoice、confirmation page

**Quote**: 某一时刻针对某个 Cart 算出的价格与可售量快照，带查询时间与有效期。成交必须基于未过期的 Quote。
_Avoid_: price、total、estimate

**Reservation**: 为某个 Cart 保留的库存数量及其有效期。有效期内该数量不计入可售量，成交时转为实扣。
_Avoid_: hold、lock、block

**Shipping Fee**: 依 Cart 商品金额（折扣前）是否达到免运门槛决定的配送费，在金额链的最后一步计入。
_Avoid_: delivery cost、freight、postage

## 渠道

**Channel**: 一次 Cart 或 Order 是在哪类入口产生的，取值 web 或 agent，由服务端判定并随记录保存。
_Avoid_: source、platform、client（source 指流量来源，与本词的归因含义不同）

## 入口与限制

**Rate Limit**: 对网页写入口按来源（客户端 IP）在时间窗口内允许的请求次数上限；超限返回 429 `RATE_LIMITED` 并带 `Retry-After`，且不产生任何写入。
_Avoid_: throttle、quota

## 收货与个资

**Recipient**: 一次 Order 的收货信息（姓名、手机、地址、可选 email），只在下单页采集；成交后写进 Order 快照，回显时只给掩码。
_Avoid_: receiver、shipping info、contact

**Address Book**: 顾客在本机保存的收货地址集合，用于结账时切换与复用；不属于服务端数据，只有被选中的那条 Recipient 会随成交进入 Order。v1 仍只存在浏览器本机（`localStorage`，上限 10 条）；但结账页自 D-24 起不再在 UI 揭露存储位置，远端化/跨装置同步（需要账号体系）暂缓。
_Avoid_: address list、contacts、profile、saved addresses
