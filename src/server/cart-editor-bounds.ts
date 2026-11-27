/**
 * 购物车页数量编辑的每行可改上限（服务端纯函数，唯一实现）。
 *
 * 为什么在 `server/` 而不是页面视图模型：`app/` 层不许判断库存
 * （`docs/architecture.md` §2）。原来这条「可售量 + 本车自己的有效预留」的
 * 加法写在 `src/app/_view-models/handoff.ts` 里，等于在页面层出现了第二份
 * 可售量计算。现在页面只调用这个函数，视图模型只消费算好的 `maxQuantity`。
 *
 * 判定与改车用例（`replaceCartItems`）保持同一套口径：改车是绝对清单，
 * 本车自己的预留会被替换，所以这一行真正可改到的上限是
 * `availability.available（已扣掉本车预留）+ 本车该商品的有效预留`。
 *
 * 边界（行为与迁移前逐条一致）：
 * - 无限库存（availability.unlimited 或商品 DTO 的 stock = -1）→ 固定 10，
 *   与详情页加购口径一致；
 * - 缺失 availability → 退回商品 DTO 的 stock（宁可少放行一次）；
 * - 商品已删除 → 上限 = 当前数量（只保留移除动作，不给「加回去」的错觉）；
 * - 上限永远不低于当前数量（否则减号之外的行会被判成非法状态）。
 *
 * 这个函数只读传入的 DTO，不碰数据库、不读时钟，所以可以直接单测。
 */

import type { AvailabilityItemDto } from '../contracts/availability';
import type { CartDto } from '../contracts/cart';
import type { ProductDto } from '../contracts/product';

/** 无限库存商品在改车 UI 里的数量上限（与加购口径一致）。 */
export const UNLIMITED_EDIT_MAX = 10;

export interface CartEditorBoundsInput {
  cart: CartDto;
  /** 车里的商品快照；已删除的商品不在其中。 */
  products: readonly ProductDto[];
  /** 同刻可售量；缺行时退回商品 DTO。 */
  availability: readonly AvailabilityItemDto[];
}

/** 本车自己仍有效的预留数量（按商品）；改车时这部分会被绝对清单替换。 */
function ownReservedQuantities(cart: CartDto): Map<string, number> {
  const reserved = new Map<string, number>();
  for (const row of cart.reservations) {
    if (!row.active) continue;
    reserved.set(row.product_id, (reserved.get(row.product_id) ?? 0) + row.quantity);
  }
  return reserved;
}

/**
 * 计算购物车每行可改到的数量上限，返回 `productId → maxQuantity`。
 *
 * 页面把这个 map 交给 `buildHandoffView`，视图模型不再看 stock / available
 * 做加法；改车的权威判定仍在 `replaceCartItems`（这里只决定 UI 放不放行）。
 */
export function cartEditorBounds(
  input: CartEditorBoundsInput,
): Record<string, number> {
  const productsById = new Map(
    input.products.map((product) => [product.id, product]),
  );
  const availabilityById = new Map(
    input.availability.map((row) => [row.product_id, row]),
  );
  const ownReservedByProduct = ownReservedQuantities(input.cart);
  const bounds: Record<string, number> = {};

  for (const item of input.cart.items) {
    const product = productsById.get(item.product_id);
    const availability = availabilityById.get(item.product_id);
    const ownReserved = ownReservedByProduct.get(item.product_id) ?? 0;

    let maxQuantity: number;
    if (product === undefined) {
      // 商品已删除：不给任何「能加回去」的错觉，只保留移除动作。
      maxQuantity = item.quantity;
    } else if (availability?.unlimited === true || product.stock === -1) {
      maxQuantity = Math.max(item.quantity, UNLIMITED_EDIT_MAX);
    } else if (availability !== undefined) {
      // availability.available 已扣掉本车的预留；绝对清单会替换这部分，
      // 所以把本车自己的有效预留加回来，才是这一行真正可改到的上限。
      maxQuantity = Math.max(
        item.quantity,
        (availability.available ?? 0) + ownReserved,
      );
    } else {
      // 没有 availability 时退回商品 DTO 的库存；页面只是更保守，不算库存。
      maxQuantity = Math.max(item.quantity, product.stock);
    }

    bounds[item.product_id] = maxQuantity;
  }

  return bounds;
}
