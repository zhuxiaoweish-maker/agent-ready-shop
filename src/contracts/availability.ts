/**
 * 可售量（availability）的对外契约。
 *
 * 可售量 = 实库存 − Σ(未过期且未消耗的预留)，唯一实现在
 * `src/domain/inventory.ts`。本契约只规定序列化形状。
 *
 * `stock === -1`（无限库存）无法用 JSON 表达 Infinity，因此拆成两个字段：
 * `unlimited: true` + `available: null`。调用方不要用 `available` 做数值比较
 * 前先判断 `unlimited`。
 */

import { z } from 'zod';
import { envelopeSchema } from './envelope';
import { productIdSchema } from './cart';

/** 一次最多查多少个商品。 */
export const MAX_AVAILABILITY_IDS = 100;

export const checkAvailabilityRequestSchema = z.strictObject({
  product_ids: z.array(productIdSchema).min(1).max(MAX_AVAILABILITY_IDS),
});

export type CheckAvailabilityRequest = z.infer<typeof checkAvailabilityRequestSchema>;

export const availabilityItemSchema = z.object({
  product_id: z.string(),
  name: z.string(),
  /** 单位售价，TWD 整数元；0 = 暂未开售。 */
  price: z.number().int().nonnegative(),
  /** 实库存；-1 = 无限库存。 */
  stock: z.number().int().min(-1),
  /** 未过期、未消耗的预留总和；无限库存固定为 0。 */
  reserved: z.number().int().nonnegative(),
  /** 可售量；`unlimited === true` 时为 null。 */
  available: z.number().int().nonnegative().nullable(),
  /** true = 无限库存（stock === -1）。 */
  unlimited: z.boolean(),
  /** 当前是否允许加购（未开售/售罄/未到开卖时刻为 false）。 */
  reservable: z.boolean(),
  /** 开卖时刻；null = 无开卖闸门。 */
  sale_starts_at: z.iso.datetime().nullable(),
});

export type AvailabilityItemDto = z.infer<typeof availabilityItemSchema>;

export const availabilityResponseSchema = envelopeSchema(availabilityItemSchema).extend({
  /** 查询里不存在于目录的 id；不伪造 0 库存行。 */
  missing_product_ids: z.array(z.string()),
});

export type AvailabilityResponse = z.infer<typeof availabilityResponseSchema>;
