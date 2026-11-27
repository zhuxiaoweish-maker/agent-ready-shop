/**
 * 网页端「加购并入同一辆车」的纯规则。
 *
 * 背景：spec 0001 / D-14 原本是「网页端一次一件、每次加购新建一辆车」。
 * 验收时用户要求「加多件不要来回跳」，于是改为同车累加——**D-14 被反转**，
 * 决定由 Lead 落进 DECISIONS。本模块只负责计算「既有清单 + 本次加购 →
 * 新的绝对清单」：不碰网络、不读时钟、不读 sessionStorage，所以能用 fixture
 * 直接单测（与仓库既有的纯视图模型接缝同一层）。
 *
 * 不变量：
 * - 同一件商品在车里只有一行（`cart_items` 的主键约束）；
 * - 单件商品在车里的总数量不超过 `CART_LINE_MAX_QUANTITY`（与详情页
 *   「单次最多 10 件」同一口径）；已到上限时返回 `limit_reached`，不静默截断；
 * - 其它商品行原样保留、顺序不变（绝对清单语义，不重排）。
 */

/** 单件商品在车里的数量上限；详情页加购与同车累加共用这一条。 */
export const CART_LINE_MAX_QUANTITY = 10;

/** 车里的一行（只取累加需要的两个字段，与 CartDto.items 同形）。 */
export interface CartMergeLine {
  product_id: string;
  quantity: number;
}

export interface MergeAddToCartResult {
  kind: 'merged';
  /** 新的绝对清单；直接作为 `PATCH /api/carts/[id]` 的 items。 */
  items: CartMergeLine[];
  /** 本次实际加进去的数量（受上限约束后；恒为正）。 */
  addedQuantity: number;
  /** 车里所有商品的数量合计（「車內共 N 件」）。 */
  totalQuantity: number;
  /** true = 因为单件上限被少加了一些。 */
  capped: boolean;
}

export interface MergeAddToCartLimitResult {
  kind: 'limit_reached';
  /** 该商品在车里已有的数量（已达上限）。 */
  currentQuantity: number;
}

export type MergeAddToCartOutcome =
  | MergeAddToCartResult
  | MergeAddToCartLimitResult;

function assertPositiveInt(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${label} 必须是正整数，收到 ${String(value)}`);
  }
}

/**
 * 把一次加购并入既有清单。
 *
 * @param existing       车里现有的行（顺序会保留）。
 * @param productId      本次加购的商品。
 * @param quantity       本次加购的数量（正整数）。
 * @param options.maxPerProduct 单件商品在车里的上限；默认 10。
 */
export function mergeAddToCartItems(
  existing: readonly CartMergeLine[],
  productId: string,
  quantity: number,
  options: { maxPerProduct?: number } = {},
): MergeAddToCartOutcome {
  if (typeof productId !== 'string' || productId.trim() === '') {
    throw new TypeError('productId 必须是非空字符串');
  }
  assertPositiveInt(quantity, 'quantity');
  const maxPerProduct = options.maxPerProduct ?? CART_LINE_MAX_QUANTITY;
  assertPositiveInt(maxPerProduct, 'maxPerProduct');

  const currentQuantity =
    existing.find((line) => line.product_id === productId)?.quantity ?? 0;

  if (currentQuantity >= maxPerProduct) {
    return { kind: 'limit_reached', currentQuantity };
  }

  const addedQuantity = Math.min(quantity, maxPerProduct - currentQuantity);
  const mergedQuantity = currentQuantity + addedQuantity;
  const items: CartMergeLine[] = [];
  let replaced = false;

  for (const line of existing) {
    if (line.product_id !== productId) {
      items.push({ product_id: line.product_id, quantity: line.quantity });
      continue;
    }
    // 同一商品理论上只有一行；万一有重复，只保留合并后的那一行。
    if (replaced) continue;
    items.push({ product_id: productId, quantity: mergedQuantity });
    replaced = true;
  }
  if (!replaced) items.push({ product_id: productId, quantity: addedQuantity });

  return {
    kind: 'merged',
    items,
    addedQuantity,
    totalQuantity: items.reduce((sum, line) => sum + line.quantity, 0),
    capped: addedQuantity < quantity,
  };
}
