/**
 * 定价领域层：全店唯一的报价实现（ADR 0005）。
 *
 * 网页、REST、MCP 都必须 import 这一个 `quote`，不允许在别处重算金额。
 * 本函数是纯函数：只读取传入的 items / channel / now，不读数据库、不读时钟、
 * 不修改入参。成交时服务端必须用同一个函数重算，并与 Quote 快照比对。
 *
 * 管线（顺序即规则）：
 *
 *   S = Σ(unitPrice × quantity)                 // 特价商品由调用方传入特价作为 unitPrice
 *   A: S >= 1000 → thresholdDiscount = 100      // 只套一次，门槛用折前 S
 *   B: S >= 990  → 运费 0，否则收取 100          // 门槛同样用折前 S
 *   C: channel === 'agent' → total = floor((S - A + 运费) × 95 / 100)
 *
 * 全链唯一的取整点是 C；网页渠道没有 C，所有金额天然是整数。
 *
 * 返回分项的符号约定（重要，前后端与 Quote 展示共同遵守）：
 *
 *   subtotal = thresholdDiscount + shipping + agentDiscount + total
 *
 * 也就是说 `total = subtotal - thresholdDiscount - shipping - agentDiscount`。
 * - thresholdDiscount：正数（0 或 100），A 折扣额。
 * - agentDiscount：正数（>= 0），C 95 折的折扣额，含运费被打折的部分。
 * - shipping：负数记账。0 = 免运；-100 = 向顾客收取 NT$100 运费。
 *   之所以用负数，是为了让上面的对账恒等式在数学上严格成立；展示层
 *   显示「運費 NT$100」时取 `-shipping`，不要直接把 -100 印给顾客。
 *   这不是随手选的符号：S=989、web 时两个折扣都是 0、total=1089，代入
 *   恒等式得到 989 = 0 + shipping + 0 + 1089，故 shipping 只能是 -100。
 *
 * 数据哨兵（本层刻意不特殊处理）：
 * - `stock === -1` 表示无限库存。定价不读 stock，可售量由库存/预留层负责；
 *   Quote 只负责金额，是否买得到由上层判定。
 * - `unitPrice === 0` 表示暂未开售（如 products.json 的 P010）。定价层照常
 *   参与计算（若购物车里真出现它，S 会少算这笔），是否允许加购必须由上层
 *   在调用 quote 之前按上架状态 / sale_starts_at 拦截。pricing 不猜业务状态。
 *
 * 空购物车是唯一例外：没有商品时不适用 B（否则 S = 0 会被收 NT$100 运费），
 * 直接返回全 0 的 Quote。
 */

import {
  assertNonNegativeSafeInteger,
  assertPositiveSafeInteger,
  mulDivFloor,
} from '../lib/money';

export type Channel = 'web' | 'agent';

export interface QuoteItem {
  /** 商品 ID，例如 products.json 里的 P001。 */
  productId: string;
  /**
   * 下单时的单价快照（TWD 整数元）。
   * 特价商品由调用方传入特价，而不是原价；本函数不查商品表。
   */
  unitPrice: number;
  /** 数量，正整数。 */
  quantity: number;
  /**
   * 库存快照。`-1` 表示无限库存。
   * 定价层不读取该字段；保留它是为了调用方把同一份 Cart 行原样传进来。
   */
  stock?: number;
}

export interface QuoteInput {
  items: readonly QuoteItem[];
  channel: Channel;
  /**
   * 报价时刻。必须由调用方传入，保证 quote 是纯函数、测试可复现；
   * 不要在这里调用 new Date()。
   */
  now: Date;
}

export interface Quote {
  /** Σ(unitPrice × quantity)，折前商品金额。 */
  subtotal: number;
  /** A 满千折百的折扣额：0 或 100（正数）。 */
  thresholdDiscount: number;
  /**
   * B 运费：0 = 免运；-100 = 收取 NT$100（负数记账）。
   * 展示层取 -shipping 得到向顾客收取的运费。
   */
  shipping: number;
  /**
   * C AI 95 折的折扣额（正数，0 表示无该折扣）。
   * 它作用于含运费的总额，因此也包含运费被 95 折的那部分。
   */
  agentDiscount: number;
  /** 应付总额，TWD 整数元。 */
  total: number;
  /** 报价时刻（ISO 8601，UTC）。 */
  asOf: string;
  /** 报价失效时刻（ISO 8601，UTC）；有效期 30 分钟（ADR 0003 / 0004）。 */
  expiresAt: string;
}

/** A：满 NT$1,000 折 NT$100。 */
const THRESHOLD_DISCOUNT_TWD = 100;
const THRESHOLD_TWD = 1_000;

/** B：满 NT$990 免运，否则收 NT$100。 */
const FREE_SHIPPING_THRESHOLD_TWD = 990;
const SHIPPING_FEE_TWD = 100;

/** C：AI 渠道 95 折。 */
const AGENT_PERCENT = 95;

/**
 * 定价门槛与折扣额（只读导出）。
 *
 * 唯一用途：让需要展示门槛的界面文案（例如列表页公告条）从同一份常量派生，
 * 而不是把 1,000 / 990 / 100 在 domain 之外再写一遍——那正是定价单一实现
 * 守卫（`scripts/check-pricing-guard.sh`）要拦的复制。**不要**用这些常量
 * 做金额计算：计算只走 `quote()`，这里只负责「展示用的定价事实」。
 */
export const PRICING_THRESHOLDS = {
  /** A 门槛：满额折抵的折前商品金额。 */
  thresholdTwd: THRESHOLD_TWD,
  /** A 折扣额。 */
  thresholdDiscountTwd: THRESHOLD_DISCOUNT_TWD,
  /** B 门槛：满额免运的折前商品金额。 */
  freeShippingThresholdTwd: FREE_SHIPPING_THRESHOLD_TWD,
  /** B 未达门槛时收取的运费。 */
  shippingFeeTwd: SHIPPING_FEE_TWD,
} as const;

/** Quote 有效期 30 分钟；必须短于 24 小时的预留（ADR 0004）。 */
const QUOTE_TTL_MS = 30 * 60 * 1_000;

/**
 * 计算一份 Quote。
 *
 * @throws {TypeError}  channel 非法、items 不是数组、now 不是有效 Date
 * @throws {RangeError} 单价/数量不是合法的非负/正整数，或金额超出安全整数范围
 */
export function quote(input: QuoteInput): Quote {
  if (input === null || typeof input !== 'object') {
    throw new TypeError('quote: input 必须是对象');
  }
  if (input.channel !== 'web' && input.channel !== 'agent') {
    throw new TypeError(`quote: channel 必须是 'web' 或 'agent'，收到 ${String(input.channel)}`);
  }
  if (!(input.now instanceof Date) || Number.isNaN(input.now.getTime())) {
    throw new TypeError('quote: now 必须是有效的 Date');
  }
  if (!Array.isArray(input.items)) {
    throw new TypeError('quote: items 必须是数组');
  }

  const asOf = input.now.toISOString();
  const expiresAt = new Date(input.now.getTime() + QUOTE_TTL_MS).toISOString();

  // 空购物车：不进入 A/B/C，避免 S = 0 被 B 收运费。
  if (input.items.length === 0) {
    return {
      subtotal: 0,
      thresholdDiscount: 0,
      shipping: 0,
      agentDiscount: 0,
      total: 0,
      asOf,
      expiresAt,
    };
  }

  let subtotal = 0;
  for (const [index, item] of input.items.entries()) {
    if (item === null || typeof item !== 'object') {
      throw new TypeError(`quote: items[${index}] 必须是对象`);
    }
    assertNonNegativeSafeInteger(item.unitPrice, `items[${index}].unitPrice`);
    assertPositiveSafeInteger(item.quantity, `items[${index}].quantity`);

    const lineTotal = item.unitPrice * item.quantity;
    if (!Number.isSafeInteger(lineTotal)) {
      throw new RangeError(`quote: items[${index}] 小计超出安全整数范围`);
    }
    subtotal += lineTotal;
    if (!Number.isSafeInteger(subtotal)) {
      throw new RangeError('quote: subtotal 超出安全整数范围');
    }
  }

  // A：门槛用折前 S，只套一次。
  const thresholdDiscount = subtotal >= THRESHOLD_TWD ? THRESHOLD_DISCOUNT_TWD : 0;

  // B：门槛同样用折前 S。
  const shippingFee = subtotal >= FREE_SHIPPING_THRESHOLD_TWD ? 0 : SHIPPING_FEE_TWD;

  // C 的计税基数是「A 后的商品金额 + 正数运费」。
  const beforeAgentDiscount = subtotal - thresholdDiscount + shippingFee;

  // C：只在 agent 渠道、且全链只在这里取整一次。
  const total =
    input.channel === 'agent'
      ? mulDivFloor(beforeAgentDiscount, AGENT_PERCENT, 100)
      : beforeAgentDiscount;

  const agentDiscount = beforeAgentDiscount - total;

  return {
    subtotal,
    thresholdDiscount,
    // 显式写 0，避免 shippingFee = 0 时产生 -0（Object.is 下等于 -0，会破坏快照比对）。
    shipping: shippingFee === 0 ? 0 : -SHIPPING_FEE_TWD,
    agentDiscount,
    total,
    asOf,
    expiresAt,
  };
}
