/**
 * 共享契约层（REST 与 MCP 的唯一事实来源）。
 *
 * 这里只做三件事：
 * 1. 定义对外 JSON 形状（DTO）与统一信封 / 错误结构；
 * 2. 定义入参校验 schema（REST 用 snake_case，MCP 用 camelCase，字段约束共用）；
 * 3. 提供把领域对象映射成 DTO 时需要的纯类型。
 *
 * 这里**不计算任何金额**：所有金额来自 `src/domain/pricing.ts` 的 `quote()`。
 * 这里也**不判定渠道**：渠道由入口决定（REST 公开端点 = web，MCP = agent）。
 */

export * from './envelope';
export * from './errors';
export * from './product';
export * from './review';
export * from './quote';
export * from './recipient';
export * from './cart';
export * from './order';
export * from './availability';
export * from './handoff';
export * from './mcp-args';
