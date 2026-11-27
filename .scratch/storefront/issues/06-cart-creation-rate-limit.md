# 06: 建立 Cart 的频率限制

**What to build:** 同一个人在一分钟内开不出几十辆车——建车被限流后返回明确的 429，而且**没有**产生 Cart、没有占住库存。正常顾客完全感觉不到这个限制。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] 计数落在共享存储（数据库）而不是进程内存；键取客户端 IP，取不到时退化为共享桶
- [ ] 两个窗口（分钟级突发 + 小时级总量），阈值走配置且默认值集中在一处常量表
- [ ] 超限返回 `429 RATE_LIMITED` 并带 `Retry-After`；**关键**：被限流时不落 Cart、不建 Reservation
- [ ] 窗口滑动后恢复；过期计数行被惰性清理，表不会无限增长
- [ ] 只作用于网页写入口；MCP 端点不受限（这条边界写进文档）
- [ ] `docs/api.md` 错误码表加入 `RATE_LIMITED`
