/**
 * 可售量查询：REST 的 `POST /api/availability` 与 MCP 的 `check_availability`
 * 共用这一个函数，底层是领域层唯一的 `getAvailableQtyFor()`。
 *
 * `stock === -1` 的无限库存在领域层是 `Infinity`，JSON 无法表达，这里统一
 * 映射成 `{ unlimited: true, available: null }`。
 */

import type { AvailabilityResponse } from '../contracts/availability';
import { getAvailableQtyFor } from '../domain/cart-service';
import type { ServerDeps } from './deps';

export async function getAvailability(
  deps: ServerDeps,
  productIds: readonly string[],
): Promise<AvailabilityResponse> {
  const now = deps.now();
  const result = await getAvailableQtyFor(productIds, now, deps.db);
  return {
    items: result.items.map((item) => {
      const unlimited = item.available === Infinity;
      return {
        product_id: item.productId,
        name: item.name,
        price: item.price,
        stock: item.stock,
        reserved: item.reserved,
        available: unlimited ? null : item.available,
        unlimited,
        reservable: item.reservable,
        sale_starts_at: item.saleStartsAt?.toISOString() ?? null,
      };
    }),
    total: result.items.length,
    next_cursor: null,
    as_of: result.asOf,
    missing_product_ids: result.missingProductIds,
  };
}
