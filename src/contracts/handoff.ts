/**
 * Handoff Link 的对外契约（ADR 0003 / D-02）。
 *
 * 链接永久可达，但成交效力受 Quote 有效期约束：
 * - 报价过期时，链接照常打开、返回一份**新**的报价，并要求顾客再确认一次；
 * - 成交后，同一条链接返回该 Order 的收据（`order` 非 null）。
 *
 * 确认请求必须带 `recipient`（D-10：个资只在网页确认页采集，不经过 agent），
 * 且该端点只接受来自网页的调用。`channel` 不在请求体里——服务端按入口判定。
 */

import { z } from 'zod';
import { cartSchema } from './cart';
import { orderSchema } from './order';
import { recipientSchema } from './recipient';

export const handoffPreviewSchema = z.object({
  cart: cartSchema,
  /** 已成交时非 null；此时 `cart.state === 'converted'`。 */
  order: orderSchema.nullable(),
  as_of: z.iso.datetime(),
});

export type HandoffPreview = z.infer<typeof handoffPreviewSchema>;

export const confirmHandoffRequestSchema = z.strictObject({
  /** 必填；只在网页确认页采集。 */
  recipient: recipientSchema,
  /**
   * 顾客看到的那份报价 id（`GET /api/handoffs/<token>` 返回的 `cart.quote.id`）。
   * 不传时按该车最新的一份报价判断有效期；没有历史报价则按当前时刻现算。
   */
  quote_id: z.string().trim().min(1).max(100).optional(),
});

export type ConfirmHandoffRequest = z.infer<typeof confirmHandoffRequestSchema>;

/**
 * 取消成交后的返回：**订单本体 + `as_of`**，不新增第三种信封。
 *
 * 取消没有「新建 / 命中幂等」的语义差异（同一张订单就是同一张订单），
 * 所以不带 `created` 字段；重复取消返回的仍是同一个 `order.id`。
 */
export const cancelOrderResponseSchema = z.object({
  order: orderSchema,
  as_of: z.iso.datetime(),
});

export type CancelOrderResponse = z.infer<typeof cancelOrderResponseSchema>;
