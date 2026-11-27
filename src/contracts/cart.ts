/**
 * Cart 的对外契约。
 *
 * 渠道（D-05 / ADR 0006）：`created_channel` 由服务端按入口判定并落库，
 * 不接受请求体自报。REST 公开端点固定 web，MCP 会话固定 agent。
 *
 * Cart 的金额只能来自 `pricing.quote()`：DTO 里直接嵌入一份 Quote 快照，
 * 而不是几个散落的金额字段，避免调用方自己拼总价。
 *
 * 建车即硬预留 24 小时（D-03 / ADR 0004）。`reservations` 只是给调用方看的
 * 当前占用摘要，真正的可售量以 availability 接口为准；`active` 由服务端按
 * 「未过期且未消耗」计算。
 */

import { z } from 'zod';
import { quoteSchema } from './quote';

/** 商品 id 的形状约束（REST 与 MCP 共用）。 */
export const productIdSchema = z.string().trim().min(1).max(64);

/** 行项目数量约束（REST 与 MCP 共用）。 */
export const quantitySchema = z.number().int().min(1).max(10_000);

/** 一个车最多多少个不同商品。 */
export const MAX_CART_LINES = 50;

/** REST 入参：snake_case。 */
export const cartLineInputSchema = z.strictObject({
  product_id: productIdSchema,
  quantity: quantitySchema,
});

export type CartLineInput = z.infer<typeof cartLineInputSchema>;

/** 建车：必须至少一行。 */
export const createCartRequestSchema = z.strictObject({
  items: z.array(cartLineInputSchema).min(1).max(MAX_CART_LINES),
});

export type CreateCartRequest = z.infer<typeof createCartRequestSchema>;

/**
 * 改车：整份替换语义（绝对清单）。
 * - 省略某个商品 = 从车里移除；
 * - 数量 = 目标数量（不是增量）；
 * - 允许空数组（清空车），但空车不能成交。
 *
 * 之所以选绝对清单而不是 add/remove 指令：重复提交同一份请求结果一致，
 * agent 重试不会把数量加两次。
 */
export const updateCartRequestSchema = z.strictObject({
  items: z.array(cartLineInputSchema).max(MAX_CART_LINES),
});

export type UpdateCartRequest = z.infer<typeof updateCartRequestSchema>;

/** 改车请求里的一行；客户端岛直接用它，避免另立一份行形状。 */
export type UpdateCartLine = UpdateCartRequest['items'][number];

export const cartStateSchema = z.enum(['open', 'converted', 'void']);

export const channelSchema = z.enum(['web', 'agent']);

/** 车里的一个商品行；`unit_price` 是加入时的快照。 */
export const cartItemSchema = z.object({
  product_id: z.string(),
  unit_price: z.number().int().nonnegative(),
  quantity: z.number().int().positive(),
});

export type CartItemDto = z.infer<typeof cartItemSchema>;

/** 预留摘要：只暴露「占了多少、到什么时候」，不暴露内部 id。 */
export const cartReservationSchema = z.object({
  product_id: z.string(),
  quantity: z.number().int().positive(),
  expires_at: z.iso.datetime(),
  /** 未过期且未转实扣。 */
  active: z.boolean(),
});

export type CartReservationDto = z.infer<typeof cartReservationSchema>;

export const cartSchema = z.object({
  id: z.string(),
  state: cartStateSchema,
  /** 建车入口渠道，由服务端判定。 */
  created_channel: channelSchema,
  created_at: z.iso.datetime(),
  updated_at: z.iso.datetime(),
  items: z.array(cartItemSchema),
  reservations: z.array(cartReservationSchema),
  /** 当前报价（重新报价后的结果）。 */
  quote: quoteSchema,
  /** 永久交接链接（ADR 0003）。URL 即凭证，不要写进日志。 */
  handoff_url: z.string(),
  /** 本次读取/改写后的快照时刻（ISO 8601，UTC）。 */
  as_of: z.iso.datetime(),
});

export type CartDto = z.infer<typeof cartSchema>;
