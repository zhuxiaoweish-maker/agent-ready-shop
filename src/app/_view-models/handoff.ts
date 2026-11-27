/**
 * 交接链接页（`/c/<token>`）的纯视图模型：HandoffPreview + 商品快照 + now →
 * 四态渲染模型（收据 / 已作废 / 空车 / 可核对）。
 *
 * 边界（spec 0001「类型与模块边界」「金额与格式化」）：
 * - 不读时钟：`now` 由页面传入，报价剩余分钟与有效期才可复现、可单测；
 * - 不碰数据库、不发网络请求：输入只用契约类型（HandoffPreview / ProductDto）；
 * - 零金额运算：五段金额只从 `quote` 或 `order.pricing` 取字段，运费展示取
 *   `-shipping`，折扣展示加负号前缀，格式化只走 `formatTWD`；
 * - 免运门槛从 `PRICING_THRESHOLDS.freeShippingThresholdTwd` 派生，不在文案里
 *   复制定价常量（`scripts/check-pricing-guard.sh` 会红），也不自己算「還差多少」；
 * - 页面不自行判定报价过期：每次读交接预览服务端都已重新报价，这里只显示
 *   `expires_at` 与剩余分钟；万一传入的 now 已越过 expires_at，只省略剩余分钟，
 *   不把车判成「过期」。
 *
 * 四态判定顺序（spec 0001 Implementation Decisions）：
 *   order !== null → receipt；cart.state === 'void' → void；
 *   items.length === 0 → empty_cart；其余 → review。
 *
 * 刻意不渲染每行小计：Cart / Order 的 DTO 都没有行小计字段，而「单价 × 数量」
 * 属于金额运算，与「页面零金额运算」是硬冲突。行内展示「單價 NT$X・× N」，
 * 逐行核对由五段金额与商品行明细共同承担（不新增 DTO 字段，见 spec Out of Scope）。
 */

import type { CartDto } from '../../contracts/cart';
import type { HandoffPreview } from '../../contracts/handoff';
import type { OrderDto } from '../../contracts/order';
import type { ProductDto } from '../../contracts/product';
import type { QuoteDto } from '../../contracts/quote';
import { PRICING_THRESHOLDS } from '../../domain/pricing';
import { formatTWD } from '../../lib/money';

export type HandoffAmountLineId =
  | 'subtotal'
  | 'threshold_discount'
  | 'shipping'
  | 'agent_discount'
  | 'total';

export interface HandoffAmountLine {
  id: HandoffAmountLineId;
  label: string;
  /** 已带好符号并格式化：折扣是 -NT$100，运费是 NT$100。 */
  valueLabel: string;
  /** 折扣金额用红（设计合约：红只给折扣金额）；总价另行强调。 */
  emphasis: 'none' | 'discount';
  /** 行下的补充说明：免運門檻 / AI 折套用說明。 */
  note: string | null;
}

export interface HandoffSummary {
  title: string;
  lines: HandoffAmountLine[];
}

export interface HandoffCta {
  label: string;
  href: string;
}

export interface HandoffValidity {
  /** 「報價有效至 12:39（剩 28 分）」。 */
  label: string;
  /** 原始 ISO 时刻，给 `<time dateTime>` 用。 */
  expiresAt: string;
}

export interface HandoffNotice {
  title: string;
  message: string;
  action: HandoffCta;
}

export interface HandoffCartItem {
  productId: string;
  name: string;
  /** 规格值以「・」连接，例如「米白・M」；没有规格时为 null。 */
  specLabel: string | null;
  /** 直角色块里的类目文字（商品图占位）。 */
  thumbLabel: string;
  unitPriceLabel: string;
  quantity: number;
  /** 「× 2」；不渲染成小计金额。 */
  quantityLabel: string;
}

export interface HandoffReceiptItem {
  productId: string;
  /** 成交时的商品名称快照。 */
  name: string;
  /** 成交时的单价快照。 */
  unitPriceLabel: string;
  quantity: number;
  quantityLabel: string;
}

export interface HandoffMobileBar {
  label: string;
  totalLabel: string;
  cta: HandoffCta;
}

export interface HandoffReviewState {
  kind: 'review';
  announce: string;
  title: string;
  countLabel: string;
  itemsTitle: string;
  itemColumns: { product: string; unitPrice: string; quantity: string };
  items: HandoffCartItem[];
  summary: HandoffSummary;
  validity: HandoffValidity;
  cta: HandoffCta;
  ctaNote: string;
  mobileBar: HandoffMobileBar;
}

export interface HandoffReceiptState {
  kind: 'receipt';
  announce: string;
  badge: string;
  /** 订单编号放在标题位置（需求 59）。 */
  title: string;
  subtitle: string;
  itemsTitle: string;
  items: HandoffReceiptItem[];
  unitPriceLabel: string;
  summary: HandoffSummary;
  recipient: {
    title: string;
    rows: { label: string; value: string }[];
  };
  payment: {
    title: string;
    declaration: string;
  };
  back: HandoffCta;
}

export interface HandoffEmptyState {
  kind: 'empty_cart';
  /** 空车没有公告条。 */
  announce: null;
  notice: HandoffNotice;
}

export interface HandoffVoidState {
  kind: 'void';
  /** 已作废没有公告条。 */
  announce: null;
  notice: HandoffNotice;
}

export type HandoffPageState =
  | HandoffReviewState
  | HandoffReceiptState
  | HandoffEmptyState
  | HandoffVoidState;

export interface HandoffViewModelInput {
  /** 交接链接里的 token；只用于拼 CTA 链接，不渲染成可见文本。 */
  token: string;
  preview: HandoffPreview;
  /** 商品行要展示的名称/类目/规格；收据态不依赖它（用成交快照）。 */
  products: readonly ProductDto[];
  /** 页面请求时刻；用于计算报价剩余分钟，不读系统时钟。 */
  now: Date;
}

/** 页面可见文案集中在这里产出，D-12 的守卫测试才能扫到全部字符串。 */
export const HANDOFF_COPY = {
  metaTitle: '購物車｜SHEPHERD',
  cartTitle: '購物車',
  itemsTitle: '商品明細',
  itemColumns: { product: '商品', unitPrice: '單價', quantity: '數量' },
  amountsTitle: '訂購金額',
  backToProducts: '回到商品頁',
  checkoutCta: '前往結帳',
  checkoutNote: '下一步才需要填寫收貨資訊',
  amountLabels: {
    subtotal: '商品總計',
    thresholdDiscount: '優惠折扣',
    shipping: '運費',
    agentDiscount: 'AI 助理 95 折',
    total: '訂購總額',
  },
  agentDiscountNote: '・由 AI 助理建立報價時套用',
  emptyTitle: '這輛購物車是空的',
  emptyMessage: '請重新建立一輛購物車，或回到商品頁自己建立。',
  voidTitle: '這輛購物車已被作廢',
  voidMessage: '無法成交。請重新建立一輛購物車。',
  receiptBadge: '已完成',
  receiptSubtitle: '訂單已成立・請保存此連結，永久有效',
  receiptItemsTitle: '成交明細',
  receiptAmountsTitle: '金額',
  recipientTitle: '收件資訊',
  recipientLabels: { name: '收件人', phone: '手機', address: '地址', email: 'Email' },
  paymentTitle: '付款',
  paymentDeclaration: '模擬付款，不會真實扣款',
  unitPrice: '單價',
  quantity: (value: number) => `× ${value}`,
  count: (value: number) => `共 ${value} 件`,
  announceReceipt: '已完成・此連結永久有效',
  validityUnknown: '報價有效期資訊不可用',
  validity: (clock: string, minutes: number | null) =>
    minutes === null
      ? `報價有效至 ${clock}`
      : `報價有效至 ${clock}（剩 ${minutes} 分）`,
  freeShippingReached: (threshold: string) => `已達免運門檻 ${threshold}`,
  freeShippingMissing: (threshold: string, fee: string) =>
    `未達免運門檻 ${threshold}・運費 ${fee}`,
} as const;

/** 同时具备五段金额字段的两种快照：Quote 与 Order.pricing。 */
interface AmountFields {
  subtotal: number;
  threshold_discount: number;
  shipping: number;
  agent_discount: number;
  total: number;
}

const TAIPEI_TIME = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Taipei',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function taipeiClock(date: Date): string | null {
  if (Number.isNaN(date.getTime())) return null;
  return TAIPEI_TIME.format(date);
}

/** 折扣展示「负号 + 绝对值」；0 仍然显示 NT$0（不出现 -NT$0）。 */
function discountLabel(amount: number): string {
  return amount === 0 ? formatTWD(0) : formatTWD(-amount);
}

/** 运费展示取 -shipping：-100 → NT$100；0 → NT$0。 */
function shippingLabel(shipping: number): string {
  return formatTWD(shipping === 0 ? 0 : -shipping);
}

/**
 * 免运状态：只从快照字段读，门槛从定价常量派生。
 * 不自己算「還差 NT$X」（那需要金额减法，且属于定价层的表述）。
 */
function freeShippingNote(fields: AmountFields): string | null {
  if (fields.subtotal === 0) return null;
  const threshold = formatTWD(PRICING_THRESHOLDS.freeShippingThresholdTwd);
  if (fields.shipping === 0) {
    return HANDOFF_COPY.freeShippingReached(threshold);
  }
  return HANDOFF_COPY.freeShippingMissing(threshold, shippingLabel(fields.shipping));
}

/**
 * 五段金额逐行。字段只从传入的快照取，不做任何加减乘除；
 * 折扣行编号决定是否渲染成红色。
 */
function buildSummary(fields: AmountFields, title: string): HandoffSummary {
  return {
    title,
    lines: [
      {
        id: 'subtotal',
        label: HANDOFF_COPY.amountLabels.subtotal,
        valueLabel: formatTWD(fields.subtotal),
        emphasis: 'none',
        note: null,
      },
      {
        id: 'threshold_discount',
        label: HANDOFF_COPY.amountLabels.thresholdDiscount,
        valueLabel: discountLabel(fields.threshold_discount),
        // 0 元折扣不标红：红色只给真正发生的折扣金额。
        emphasis: fields.threshold_discount === 0 ? 'none' : 'discount',
        note: null,
      },
      {
        id: 'shipping',
        label: HANDOFF_COPY.amountLabels.shipping,
        valueLabel: shippingLabel(fields.shipping),
        emphasis: 'none',
        note: freeShippingNote(fields),
      },
      {
        id: 'agent_discount',
        label: HANDOFF_COPY.amountLabels.agentDiscount,
        valueLabel: discountLabel(fields.agent_discount),
        emphasis: fields.agent_discount === 0 ? 'none' : 'discount',
        note: HANDOFF_COPY.agentDiscountNote,
      },
      {
        id: 'total',
        label: HANDOFF_COPY.amountLabels.total,
        valueLabel: formatTWD(fields.total),
        emphasis: 'none',
        note: null,
      },
    ],
  };
}

function buildValidity(quote: QuoteDto, now: Date): HandoffValidity {
  const expiresAt = new Date(quote.expires_at);
  const clock = taipeiClock(expiresAt);
  if (clock === null) {
    return { label: HANDOFF_COPY.validityUnknown, expiresAt: quote.expires_at };
  }
  // 剩余分钟是展示信息，不是过期判定：页面不因为 0/负数改文案为「已过期」。
  const remainingMinutes = Math.floor(
    (expiresAt.getTime() - now.getTime()) / 60_000,
  );
  return {
    label: HANDOFF_COPY.validity(
      clock,
      remainingMinutes < 0 ? null : remainingMinutes,
    ),
    expiresAt: quote.expires_at,
  };
}

function specLabelOf(product: ProductDto | undefined): string | null {
  if (product === undefined) return null;
  const values = Object.values(product.specs)
    .map((value) => value.trim())
    .filter((value) => value !== '');
  return values.length === 0 ? null : values.join('・');
}

function buildReviewItems(
  cart: CartDto,
  productsById: ReadonlyMap<string, ProductDto>,
): HandoffCartItem[] {
  return cart.items.map((item) => {
    const product = productsById.get(item.product_id);
    return {
      productId: item.product_id,
      // 商品被删掉时退回 id：宁可显示得笨，也不要让页面崩掉。
      name: product?.name ?? item.product_id,
      specLabel: specLabelOf(product),
      thumbLabel: product?.category ?? '',
      unitPriceLabel: formatTWD(item.unit_price),
      quantity: item.quantity,
      quantityLabel: HANDOFF_COPY.quantity(item.quantity),
    };
  });
}

function buildReceiptItems(order: OrderDto): HandoffReceiptItem[] {
  return order.items.map((item) => ({
    productId: item.product_id,
    // 成交快照：商品后来改名/改价不影响凭证。
    name: item.name,
    unitPriceLabel: formatTWD(item.unit_price),
    quantity: item.quantity,
    quantityLabel: HANDOFF_COPY.quantity(item.quantity),
  }));
}

function buildReview(
  token: string,
  cart: CartDto,
  products: readonly ProductDto[],
  now: Date,
): HandoffReviewState {
  const productsById = new Map(products.map((product) => [product.id, product]));
  const validity = buildValidity(cart.quote, now);
  const checkout: HandoffCta = {
    label: HANDOFF_COPY.checkoutCta,
    href: `/c/${token}/checkout`,
  };

  return {
    kind: 'review',
    announce: validity.label,
    title: HANDOFF_COPY.cartTitle,
    countLabel: HANDOFF_COPY.count(cart.items.length),
    itemsTitle: HANDOFF_COPY.itemsTitle,
    itemColumns: HANDOFF_COPY.itemColumns,
    items: buildReviewItems(cart, productsById),
    summary: buildSummary(cart.quote, HANDOFF_COPY.amountsTitle),
    validity,
    cta: checkout,
    ctaNote: HANDOFF_COPY.checkoutNote,
    mobileBar: {
      label: HANDOFF_COPY.amountLabels.total,
      totalLabel: formatTWD(cart.quote.total),
      cta: checkout,
    },
  };
}

function buildReceipt(order: OrderDto): HandoffReceiptState {
  const rows: { label: string; value: string }[] = [
    { label: HANDOFF_COPY.recipientLabels.name, value: order.recipient.name },
    { label: HANDOFF_COPY.recipientLabels.phone, value: order.recipient.phone },
    { label: HANDOFF_COPY.recipientLabels.address, value: order.recipient.address },
  ];
  if (order.recipient.email !== null) {
    rows.push({
      label: HANDOFF_COPY.recipientLabels.email,
      value: order.recipient.email,
    });
  }

  return {
    kind: 'receipt',
    announce: HANDOFF_COPY.announceReceipt,
    badge: HANDOFF_COPY.receiptBadge,
    title: order.order_no,
    subtitle: HANDOFF_COPY.receiptSubtitle,
    itemsTitle: HANDOFF_COPY.receiptItemsTitle,
    items: buildReceiptItems(order),
    unitPriceLabel: HANDOFF_COPY.unitPrice,
    summary: buildSummary(order.pricing, HANDOFF_COPY.receiptAmountsTitle),
    recipient: { title: HANDOFF_COPY.recipientTitle, rows },
    // 刻意不展示 created_channel / checkout_channel：渠道是内部记账字段。
    // 也刻意没有取消动作：取消用例本期未实现（story 65）。
    payment: {
      title: HANDOFF_COPY.paymentTitle,
      declaration: HANDOFF_COPY.paymentDeclaration,
    },
    back: {
      label: HANDOFF_COPY.backToProducts,
      href: '/',
    },
  };
}

function buildNotice(kind: 'empty_cart' | 'void'): HandoffEmptyState | HandoffVoidState {
  const isVoid = kind === 'void';
  return {
    kind,
    announce: null,
    notice: {
      title: isVoid ? HANDOFF_COPY.voidTitle : HANDOFF_COPY.emptyTitle,
      message: isVoid ? HANDOFF_COPY.voidMessage : HANDOFF_COPY.emptyMessage,
      action: { label: HANDOFF_COPY.backToProducts, href: '/' },
    },
  };
}

/**
 * 构建购物车页四态。
 *
 * 判定顺序照 spec：已成交 → 收据；已作废 → 已作废；空车 → 空车；其余 → 可核对。
 * token 不存在不在这里处理：那是页面层的 `notFound()`（ADR 0003 只承诺车存在
 * 的情况下永不 404）。
 */
export function buildHandoffView(input: HandoffViewModelInput): HandoffPageState {
  const { cart, order } = input.preview;

  if (order !== null) return buildReceipt(order);
  if (cart.state === 'void') return buildNotice('void');
  if (cart.items.length === 0) return buildNotice('empty_cart');
  return buildReview(input.token, cart, input.products, input.now);
}
