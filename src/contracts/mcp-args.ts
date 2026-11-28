/**
 * MCP 工具入参契约。
 *
 * 为什么和 REST 的入参 schema 分开一份：MCP 客户端按 JSON-RPC 传参，
 * 行业惯例是 camelCase（`productId`、`idempotencyKey`），而 REST 的 JSON
 * 本仓库统一用 snake_case。字段约束（长度、数量、正整数）与 DTO 形状仍从
 * `cart.ts` / `product.ts` / `availability.ts` 复用，不复制第二套规则。
 *
 * 两个刻意的缺失：
 * - 没有 `channel` 参数：渠道由入口（MCP 会话）判定为 agent，不接受自报；
 * - 没有 `recipient` 参数：个资不经过 agent（D-10）。
 *
 * 写工具（`create_cart` / `update_cart`）必须带 `idempotencyKey`：agent 会
 * 重试，重复调用不得建两个车、锁两次库存（ADR 0007）。
 */

import { z } from 'zod';
import {
  MAX_CART_LINES,
  productIdSchema,
  quantitySchema,
} from './cart';
import { MAX_AVAILABILITY_IDS } from './availability';
import { DEFAULT_PRODUCT_LIMIT, MAX_PRODUCT_LIMIT } from './product';

/** 幂等键：与领域层上限一致（200 字符）。 */
export const idempotencyKeySchema = z.string().trim().min(1).max(200);

export const mcpCartLineSchema = z.strictObject({
  productId: productIdSchema,
  quantity: quantitySchema,
});

/**
 * `search_products` 入参：语义与 REST `GET /api/products` 一一对应，只有命名
 * 从 snake_case 换成 camelCase。`strictObject` 在协议层拒绝未知参数。
 *
 * 过滤条件之间是 AND；`category` 精确匹配；`inStock` 只接受 boolean
 * （`true` = stock <> 0，含 -1 无限库存哨兵；`false` = stock = 0；不扣预留）。
 * `limit` 默认 50、上限 200，与 REST 共用同一组常数。
 */
export const searchProductsArgsSchema = z
  .strictObject({
    q: z.string().trim().max(200).optional(),
    category: z.string().trim().max(100).optional(),
    priceMin: z.number().int().min(0).optional(),
    priceMax: z.number().int().min(0).optional(),
    inStock: z.boolean().optional(),
    limit: z.number().int().min(1).max(MAX_PRODUCT_LIMIT).default(DEFAULT_PRODUCT_LIMIT),
    cursor: z.string().trim().max(300).optional(),
  });

export type SearchProductsArgs = z.infer<typeof searchProductsArgsSchema>;

export const getProductArgsSchema = z.strictObject({
  productId: productIdSchema,
});

export type GetProductArgs = z.infer<typeof getProductArgsSchema>;

export const checkAvailabilityArgsSchema = z.strictObject({
  productIds: z.array(productIdSchema).min(1).max(MAX_AVAILABILITY_IDS),
});

export type CheckAvailabilityArgs = z.infer<typeof checkAvailabilityArgsSchema>;

export const getReviewsArgsSchema = z.strictObject({
  productId: productIdSchema,
});

export type GetReviewsArgs = z.infer<typeof getReviewsArgsSchema>;

/**
 * `get_review_summary` 入参：只认商品 ID，strictObject 拒绝未知参数。
 * 返回与 REST 摘要端点同一份 snake_case DTO（MCP 只有入参是 camelCase）。
 */
export const getReviewSummaryArgsSchema = z.strictObject({
  productId: productIdSchema,
});

export type GetReviewSummaryArgs = z.infer<typeof getReviewSummaryArgsSchema>;

export const createCartArgsSchema = z.strictObject({
  items: z.array(mcpCartLineSchema).min(1).max(MAX_CART_LINES),
  /** 必填；重试时必须复用同一个值。 */
  idempotencyKey: idempotencyKeySchema,
});

export type CreateCartArgs = z.infer<typeof createCartArgsSchema>;

export const getCartArgsSchema = z.strictObject({
  cartId: z.string().trim().min(1).max(100),
});

export type GetCartArgs = z.infer<typeof getCartArgsSchema>;

export const updateCartArgsSchema = z.strictObject({
  cartId: z.string().trim().min(1).max(100),
  /** 整份替换的绝对清单；省略某个商品即移除。 */
  items: z.array(mcpCartLineSchema).max(MAX_CART_LINES),
  /** 必填；重试时必须复用同一个值。 */
  idempotencyKey: idempotencyKeySchema,
});

export type UpdateCartArgs = z.infer<typeof updateCartArgsSchema>;
