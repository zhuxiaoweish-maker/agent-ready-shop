/**
 * Order 的对外契约（D-10）。
 *
 * 订单内容是不可变快照：商品名称、单价、五段金额都在成交时写死。
 * 五段金额与 Quote 同一符号约定，且满足恒等式：
 *
 *   pricing.subtotal = threshold_discount + shipping + agent_discount + total
 *
 * 渠道双记（D-05 / ADR 0006）：
 * - `created_channel`：建车入口，决定是否享受 AI 95 折；
 * - `checkout_channel`：顾客最后点确认的入口，在本期实现里恒为 web。
 *
 * 个资（ADR 0003）：订单 DTO 只返回掩码后的收件信息，完整个资不出服务端。
 */

import { z } from 'zod';
import { channelSchema } from './cart';
import { maskedRecipientSchema } from './recipient';

export const orderItemSchema = z.object({
  product_id: z.string(),
  /** 下单时的商品名称快照。 */
  name: z.string(),
  /** 下单时的商品图快照（D-21）；null = 商品无图或历史订单，渲染占位块。 */
  image_url: z.string().nullable(),
  /** 下单时的单价快照。 */
  unit_price: z.number().int().nonnegative(),
  quantity: z.number().int().positive(),
});

export type OrderItemDto = z.infer<typeof orderItemSchema>;

export const orderPricingSchema = z.object({
  subtotal: z.number().int().nonnegative(),
  threshold_discount: z.number().int().nonnegative(),
  /** 负数记账：0 = 免运，-100 = 收取 NT$100。 */
  shipping: z.number().int().nonpositive(),
  agent_discount: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  /** 成交所依据的报价快照 id 与该报价的 as_of。 */
  quote_id: z.string(),
  as_of: z.iso.datetime(),
});

export type OrderPricingDto = z.infer<typeof orderPricingSchema>;

export const orderSchema = z.object({
  id: z.string(),
  /** 给顾客看的订单编号，例如 ORD-20261127-1A2B3C4D。 */
  order_no: z.string(),
  cart_id: z.string(),
  status: z.enum(['confirmed', 'cancelled']),
  created_channel: channelSchema,
  checkout_channel: channelSchema,
  items: z.array(orderItemSchema),
  pricing: orderPricingSchema,
  recipient: maskedRecipientSchema,
  payment: z.object({
    /** v1 只有模拟付款（D-10）。 */
    method: z.string(),
    status: z.string(),
    paid_at: z.iso.datetime().nullable(),
  }),
  /** 30 分钟内可无损取消（D-09 的预留能力）。 */
  cancel_deadline: z.iso.datetime(),
  created_at: z.iso.datetime(),
});

export type OrderDto = z.infer<typeof orderSchema>;

/** 确认成交的返回：`created: false` 表示命中幂等，返回的是已有订单。 */
export const confirmOrderResponseSchema = z.object({
  order: orderSchema,
  created: z.boolean(),
  as_of: z.iso.datetime(),
});

export type ConfirmOrderResponse = z.infer<typeof confirmOrderResponseSchema>;
