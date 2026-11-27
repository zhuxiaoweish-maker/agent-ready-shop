/**
 * 商品可售三态的共享判定（列表页与详情页的唯一实现）。
 *
 * 判定顺序刻意与 `domain/inventory.ts` 的 `isReservable()` 一致（价格 → 库存
 * → 开卖时刻），这样「卡片说可買」与「加入購物車会成功」不会互相打架：
 *
 * 1. `price === 0`            → 尚未開賣（数据哨兵：暂未开售；没有开卖时刻可展示）
 * 2. `stock === 0`            → 已售完
 * 3. `reservable === false`   → 尚未開賣（价格与库存都正常，只剩开卖闸门，
 *                               此时 `sale_starts_at` 一定在未来，才敢展示）
 * 4. 有限库存且 `available <= 0` → 已售完（库存被有效预留吃满）
 * 5. 其余                      → 可買（含无限库存）
 *
 * 这里只判定状态、不顺带产出 badge/label：标签映射归目录页的
 * `classifyProduct()`（它把状态包成展示模型），详情页则只取 kind 与开卖时刻。
 * 改车行的「不可调整」判定是**刻意不同**的（见 `handoff.ts`），不调用这里。
 */

import type { AvailabilityItemDto } from '../../contracts/availability';
import type { ProductDto } from '../../contracts/product';
import { taipeiMinuteParts } from './time';

export type ProductAvailabilityKind = 'on_sale' | 'sold_out' | 'upcoming';

export interface ProductAvailabilityStatus {
  kind: ProductAvailabilityKind;
  /** 「11/28 20:00 開賣」；只有 upcoming 且时刻可解析时非 null。 */
  saleStartsAtLabel: string | null;
}

/** 「11/28 20:00 開賣」；判定不出来时返回 null（不显示模糊的「即將開賣」）。 */
function saleStartsAtLabel(saleStartsAt: string | null): string | null {
  if (saleStartsAt === null) return null;
  const parts = taipeiMinuteParts(saleStartsAt);
  if (parts === null) return null;
  return `${parts.month}/${parts.day} ${parts.hour}:${parts.minute} 開賣`;
}

/**
 * 判定一件商品的可售状态。
 *
 * `availability` 缺失时退回商品 DTO 的价格/库存（拿不到预留与开卖闸门）；
 * 正常路径下 availability 一定齐（页面用同一次查询取回全部商品的可售量）。
 */
export function classifyProductAvailability(
  product: ProductDto,
  availability: AvailabilityItemDto | undefined,
): ProductAvailabilityStatus {
  // 价格与库存以 availability 的同刻快照为准，缺失时用商品 DTO 兜底。
  const price = availability?.price ?? product.price;
  const stock = availability?.stock ?? product.stock;
  const saleStartsAt = availability?.sale_starts_at ?? product.sale_starts_at;

  // 1. 价格哨兵：暂未开售。开卖时刻默认不可判定，不展示。
  if (price === 0) return { kind: 'upcoming', saleStartsAtLabel: null };

  // 2. 库存为 0：售罄。
  if (stock === 0) return { kind: 'sold_out', saleStartsAtLabel: null };

  // 3. 价格与库存都正常却不可预留 → 只可能是开卖闸门。
  //    领域层已经判过 now < sale_starts_at，因此这里展示的开卖时刻一定是未来。
  if (availability !== undefined && !availability.reservable) {
    return { kind: 'upcoming', saleStartsAtLabel: saleStartsAtLabel(saleStartsAt) };
  }

  // 4. 有限库存被有效预留吃满：当前买不到。
  if (
    availability !== undefined &&
    !availability.unlimited &&
    (availability.available ?? 0) <= 0
  ) {
    return { kind: 'sold_out', saleStartsAtLabel: null };
  }

  // 5. 其余（含无限库存）可買。
  return { kind: 'on_sale', saleStartsAtLabel: null };
}
