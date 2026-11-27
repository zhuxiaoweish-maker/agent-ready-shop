/** review 态的商品行编辑模型（数量上下限、禁用原因、移除语义）。
 *
 * 边界：这里只描述「能不能按」与「按了是什么意思」，数量变化的权威判定仍在
 * 服务端（`replaceCartItems` 的绝对清单 + 可售量校验）；`maxQuantity` 由页面
 * 传入（`server/cart-editor-bounds.ts` 的唯一实现），本模块不做库存算术。
 */

import type { AvailabilityItemDto } from '../../contracts/availability';
import type { CartDto } from '../../contracts/cart';
import type { ProductDto } from '../../contracts/product';
import { formatTWD } from '../../lib/money';
import { CATALOG_COPY } from './catalog';
import { HANDOFF_COPY } from './handoff-copy';

/**
 * 行项目的编辑模型（review 态专用）。
 *
 * 边界：这里只描述「能不能按」与「按了是什么意思」，数量变化的权威判定仍在
 * 服务端（`replaceCartItems` 的绝对清单 + 可售量校验）。`maxQuantity` 由页面
 * 传入（`server/cart-editor-bounds.ts` 的唯一实现）；视图模型不做任何库存算术，
 * 只把它与当前数量比较得出 `canIncrease`。
 */
export interface HandoffEditorLine {
  /** 下限固定为 1；减到 1 再减 = 移除整行（不会出现数量 0）。 */
  minQuantity: number;
  maxQuantity: number;
  canIncrease: boolean;
  /**
   * 减号是否可用。不可售的行连「减少数量」也会被服务端拒绝——改车是绝对清单，
   * 保留这行就会触发 PRODUCT_NOT_RESERVABLE；这种行只能整行移除。
   */
  canDecrease: boolean;
  /** 不可售时禁用加/减的人话原因；单纯到上限时为 null。 */
  unavailableReason: string | null;
  /** true = 数量为 1，再按一次减号会把这行移出购物车。 */
  decreaseRemovesItem: boolean;
  quantityGroupLabel: string;
  decreaseAriaLabel: string;
  increaseAriaLabel: string;
  removeAriaLabel: string;
}

export interface HandoffCartItem {
  productId: string;
  name: string;
  /** 规格值以「・」连接，例如「米白・M」；没有规格时为 null。 */
  specLabel: string | null;
  /** 商品目录主图（成交前用实时图，D-21）；null = 无图，渲染品类色块。 */
  imageUrl: string | null;
  /** 无图/破图时色块里的类目文字。 */
  thumbLabel: string;
  unitPriceLabel: string;
  quantity: number;
  /** 「× 2」；不渲染成小计金额。 */
  quantityLabel: string;
  editor: HandoffEditorLine;
}

/** 规格值以「・」连接（下单页的商品明细复用同一条展示规则）。 */
export function specLabelOf(product: ProductDto | undefined): string | null {
  if (product === undefined) return null;
  const values = Object.values(product.specs)
    .map((value) => value.trim())
    .filter((value) => value !== '');
  return values.length === 0 ? null : values.join('・');
}

/**
 * 不可售的人话原因；`null` = 这行可以继续加减。
 *
 * 刻意**不**用共享的 `classifyProductAvailability`：它会把「可售量被吃满」也判成
 * 已售完，而在改车场景里那可能正是本车自己的预留——此时用户仍应能减少数量
 * 或移除。这里只认商品级的不可预留（`availability.reservable`），不看
 * `available === 0`；是否到上限由 `canIncrease` 表达。
 */
function unavailableReasonOf(
  product: ProductDto | undefined,
  availability: AvailabilityItemDto | undefined,
): string | null {
  if (product === undefined) return HANDOFF_COPY.editor.productUnavailable;

  if (availability === undefined) {
    // 没有 availability 时退回商品 DTO（价格 / 库存）；开卖闸门不可判定，
    // 宁可放行一次，也不在页面里另造一套库存规则。
    if (product.price === 0) {
      return HANDOFF_COPY.editor.unavailable(CATALOG_COPY.status.upcoming);
    }
    if (product.stock === 0) {
      return HANDOFF_COPY.editor.unavailable(CATALOG_COPY.status.sold_out);
    }
    return null;
  }

  if (availability.reservable) return null;
  const label =
    availability.price === 0
      ? CATALOG_COPY.status.upcoming
      : availability.stock === 0
        ? CATALOG_COPY.status.sold_out
        : CATALOG_COPY.status.upcoming;
  return HANDOFF_COPY.editor.unavailable(label);
}

/**
 * 一行的编辑模型。数量上限由调用方算好传入（服务端唯一实现）：
 * - `canIncrease` 由「可售状态」与「上限」两个条件共同决定；
 * - 不可售（暂未开售 / 售罄 / 未到开卖时刻）时给出人话原因；
 * - 数量为 1 时减号 = 移除，文案也要说明这一点。
 */
function buildEditorLine(
  item: CartDto['items'][number],
  product: ProductDto | undefined,
  availability: AvailabilityItemDto | undefined,
  maxQuantity: number,
): HandoffEditorLine {
  const name = product?.name ?? item.product_id;
  const unavailableReason = unavailableReasonOf(product, availability);

  return {
    minQuantity: 1,
    maxQuantity,
    canIncrease: unavailableReason === null && item.quantity < maxQuantity,
    canDecrease: unavailableReason === null,
    unavailableReason,
    decreaseRemovesItem: item.quantity <= 1,
    quantityGroupLabel: HANDOFF_COPY.editor.quantityGroup(name),
    decreaseAriaLabel:
      item.quantity <= 1
        ? HANDOFF_COPY.editor.decreaseToRemove(name)
        : HANDOFF_COPY.editor.decrease(name),
    increaseAriaLabel: HANDOFF_COPY.editor.increase(name),
    removeAriaLabel: HANDOFF_COPY.editor.removeProduct(name),
  };
}

export function buildReviewItems(
  cart: CartDto,
  productsById: ReadonlyMap<string, ProductDto>,
  availabilityById: ReadonlyMap<string, AvailabilityItemDto>,
  editorBounds: Readonly<Record<string, number>>,
): HandoffCartItem[] {
  return cart.items.map((item) => {
    const product = productsById.get(item.product_id);
    return {
      productId: item.product_id,
      // 商品被删掉时退回 id：宁可显示得笨，也不要让页面崩掉。
      name: product?.name ?? item.product_id,
      specLabel: specLabelOf(product),
      imageUrl: product?.image_url ?? null,
      thumbLabel: product?.category ?? '',
      unitPriceLabel: formatTWD(item.unit_price),
      quantity: item.quantity,
      quantityLabel: HANDOFF_COPY.quantity(item.quantity),
      editor: buildEditorLine(
        item,
        product,
        availabilityById.get(item.product_id),
        // 页面没给这一行上限（理论上不会发生）：退回当前数量，宁可少放行。
        editorBounds[item.product_id] ?? item.quantity,
      ),
    };
  });
}
