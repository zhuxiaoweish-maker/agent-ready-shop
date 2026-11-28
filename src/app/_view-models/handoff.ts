/**
 * 交接链接（`/c/<token>` 与 `/c/<token>/receipt`）的纯视图模型：HandoffPreview
 * + 商品快照 + now → 四态渲染模型（收据 / 已作废 / 空车 / 可核对）。
 *
 * D-28 起两条 URL 各渲染一半：`/c/<token>` 只渲染购物车三态（成交后 3xx 到
 * 收据页），`/c/<token>/receipt` 只渲染 receipt。状态机仍是单一四态纯函数，
 * 拆分在页面层；`cartHref()` / `receiptHref()` 是两条 URL 的唯一拼接处。
 *
 * 边界（spec 0001「类型与模块边界」「金额与格式化」）：
 * - 不读时钟：`now` 由页面传入，报价剩余分钟与有效期才可复现、可单测；
 * - 不碰数据库、不发网络请求：输入只用契约类型（HandoffPreview / ProductDto）；
 * - 零金额运算：五段金额只从 `quote` 或 `order.pricing` 取字段，运费展示取
 *   `-shipping`，折扣展示加负号前缀，格式化只走 `formatTWD`；
 * - 免运门槛从定价常量派生（实现在 `handoff-amounts.ts`），不在文案里复制
 *   定价常量（`scripts/check-pricing-guard.sh` 会红），也不自己算「還差多少」；
 * - 页面不自行判定报价过期：每次读交接预览服务端都已重新报价，这里只显示
 *   `expires_at` 与剩余分钟；万一传入的 now 已越过 expires_at，只省略剩余分钟，
 *   不把车判成「过期」。
 *
 * 四态判定顺序（spec 0001 Implementation Decisions）：
 *   order !== null → receipt；cart.state === 'void' → void；
 *   items.length === 0 → empty_cart；其余 → review。
 *
 * review 态额外产出每行的编辑模型（上下限、可加购状态与禁用原因、移除语义）
 * 以及改车失败的错误码文案。编辑能力的判定集中在这里，客户端组件只按模型
 * 渲染与发 PATCH；**数量上限由页面调服务端纯函数 `cartEditorBounds()` 算好
 * 传入**，视图模型只消费 `maxQuantity`，不做「可售量 + 本车预留」的库存运算。
 *
 * receipt 态带取消模型（spec 0002「取消 Order」）：`canCancel` 只在订单仍
 * confirmed 且 `now <= cancel_deadline` 时为真（与领域层共用
 * `domain/cancellation.ts` 的纯规则），并给出窗口剩余时间、超窗解释与已取消
 * 说明。取消成功后同一条收据链接（`/c/<token>/receipt`）由服务端重渲染成
 * 「已取消」的收据，金额快照不变。
 *
 * 刻意不渲染每行小计：Cart / Order 的 DTO 都没有行小计字段，而「单价 × 数量」
 * 属于金额运算，与「页面零金额运算」是硬冲突。行内展示「單價 NT$X・× N」，
 * 逐行核对由五段金额与商品行明细共同承担（不新增 DTO 字段，见 spec Out of Scope）。
 *
 * 结构：本文件只做四态装配（review / receipt / empty / void）。金额与有效期在
 * `handoff-amounts.ts`、行编辑模型在 `handoff-editor.ts`、取消窗在
 * `handoff-cancel.ts`、文案与错误映射在 `handoff-copy.ts`；所有公开名字仍从
 * 这里 re-export，既有 import 路径不变。
 */

import type { AvailabilityItemDto } from '../../contracts/availability';
import type { CartDto } from '../../contracts/cart';
import type { HandoffPreview } from '../../contracts/handoff';
import type { OrderDto } from '../../contracts/order';
import type { ProductDto } from '../../contracts/product';
import { formatTWD } from '../../lib/money';
import { totalCartUnits } from './cart-count';
import {
  buildSummary,
  buildValidity,
  type HandoffSummary,
  type HandoffValidity,
} from './handoff-amounts';
import { buildCancel, type HandoffReceiptCancel } from './handoff-cancel';
import { HANDOFF_COPY } from './handoff-copy';
import { buildReviewItems, type HandoffCartItem } from './handoff-editor';

// 拆分后的模块仍从 handoff.ts re-export：所有既有 import 路径保持不变。
export {
  cancelOrderErrorMessage,
  updateCartErrorMessage,
} from './handoff-copy';
export { HANDOFF_COPY } from './handoff-copy';
export { buildSummary, buildValidity } from './handoff-amounts';
export type {
  HandoffAmountLine,
  HandoffAmountLineId,
  HandoffSummary,
  HandoffValidity,
} from './handoff-amounts';
export { specLabelOf } from './handoff-editor';
export type { HandoffCartItem, HandoffEditorLine } from './handoff-editor';
export type { HandoffReceiptCancel } from './handoff-cancel';

export interface HandoffCta {
  label: string;
  href: string;
}

export interface HandoffNotice {
  title: string;
  message: string;
  action: HandoffCta;
}

export interface HandoffReceiptItem {
  productId: string;
  /** 成交时的商品名称快照。 */
  name: string;
  /** 成交时的商品图快照（D-21）；null = 历史订单/无图，渲染占位块。 */
  imageUrl: string | null;
  /** 占位块的短文字：订单行没有类目，取名称首字。 */
  thumbLabel: string;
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
  /** PATCH /api/carts/[id] 的目标；内部 id，不渲染成可见文本。 */
  cartId: string;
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
  cancel: HandoffReceiptCancel;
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
  /**
   * 商品行要用的可售量快照：只用于判定「这行还能不能改」（`reservable`、
   * 价格/库存哨兵），**不参与数量上限的加法**。
   * 缺省为空：此时退回商品 DTO 的哨兵，页面只是更保守。
   */
  availability?: readonly AvailabilityItemDto[];
  /**
   * 每行可改到的数量上限（`productId → maxQuantity`），由页面调用
   * `server/cart-editor-bounds.ts` 的纯函数算好；视图模型只消费，不重算。
   */
  editorBounds: Readonly<Record<string, number>>;
  /** 页面请求时刻；用于计算报价剩余分钟，不读系统时钟。 */
  now: Date;
}

/**
 * 交接链接的两条页面 URL（D-28）。
 *
 * 唯一拼接处：购物车页、收据页、成交成功后的客户端导向与测试都从这里取，
 * 避免 `/c/<token>` 与 `/c/<token>/receipt` 在两个文件里各拼一次。token 是
 * 高熵 base64url（ADR 0003），不需要再转义；这里与 `buildReview()` 的
 * `/c/<token>/checkout` 保持同一写法。
 */
export function cartHref(token: string): string {
  return `/c/${token}`;
}

/** 收据页 `/c/<token>/receipt`：成交成功后导到这里，购物车页成交后 3xx 到这里。 */
export function receiptHref(token: string): string {
  return `/c/${token}/receipt`;
}

function buildReceiptItems(order: OrderDto): HandoffReceiptItem[] {
  return order.items.map((item) => ({
    productId: item.product_id,
    // 成交快照：商品后来改名/改价/换图都不影响凭证。
    name: item.name,
    imageUrl: item.image_url,
    thumbLabel: Array.from(item.name)[0] ?? '',
    unitPriceLabel: formatTWD(item.unit_price),
    quantity: item.quantity,
    quantityLabel: HANDOFF_COPY.quantity(item.quantity),
  }));
}

function buildReview(
  token: string,
  cart: CartDto,
  products: readonly ProductDto[],
  availability: readonly AvailabilityItemDto[],
  editorBounds: Readonly<Record<string, number>>,
  now: Date,
): HandoffReviewState {
  const productsById = new Map(products.map((product) => [product.id, product]));
  const availabilityById = new Map(
    availability.map((row) => [row.product_id, row]),
  );
  const validity = buildValidity(cart.quote, now);
  const checkout: HandoffCta = {
    label: HANDOFF_COPY.checkoutCta,
    href: `/c/${token}/checkout`,
  };

  return {
    kind: 'review',
    announce: validity.label,
    cartId: cart.id,
    title: HANDOFF_COPY.cartTitle,
    countLabel: HANDOFF_COPY.count(totalCartUnits(cart.items)),
    itemsTitle: HANDOFF_COPY.itemsTitle,
    itemColumns: HANDOFF_COPY.itemColumns,
    items: buildReviewItems(
      cart,
      productsById,
      availabilityById,
      editorBounds,
    ),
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

/**
 * 成交快照 → 收据态（D-28：收据页 `/c/<token>/receipt` 唯一的装配入口）。
 *
 * 不依赖商品目录与库存：收据只用 Order 的成交快照（名称 / 图 / 单价 /
 * `pricing` / 掩码收件人），所以收据页不需要 `getProductsByIds()` 或
 * `getAvailability()`。`order` 必须非 null——页面层先判定，再调用这里。
 */
export function buildReceiptView(
  token: string,
  order: OrderDto,
  now: Date,
): HandoffReceiptState {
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

  const cancelled = order.status === 'cancelled';

  return {
    kind: 'receipt',
    announce: cancelled
      ? HANDOFF_COPY.announceCancelled
      : HANDOFF_COPY.announceReceipt,
    badge: cancelled ? HANDOFF_COPY.cancelledBadge : HANDOFF_COPY.receiptBadge,
    title: order.order_no,
    subtitle: cancelled
      ? HANDOFF_COPY.cancelledSubtitle
      : HANDOFF_COPY.receiptSubtitle,
    itemsTitle: HANDOFF_COPY.receiptItemsTitle,
    items: buildReceiptItems(order),
    unitPriceLabel: HANDOFF_COPY.unitPrice,
    summary: buildSummary(order.pricing, HANDOFF_COPY.receiptAmountsTitle),
    recipient: { title: HANDOFF_COPY.recipientTitle, rows },
    // 刻意不展示 created_channel / checkout_channel：渠道是内部记账字段。
    payment: {
      title: HANDOFF_COPY.paymentTitle,
      declaration: HANDOFF_COPY.paymentDeclaration,
    },
    // 取消模型只在收据上；窗口内才有按钮，已取消 / 超窗只给一句说明。
    cancel: buildCancel(token, order, now),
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
 * 构建交接链接的四态（D-28 起由两条页面分别消费）。
 *
 * 判定顺序照 spec：已成交 → 收据；已作废 → 已作废；空车 → 空车；其余 → 可核对。
 * 页面层在调用前先看 `preview.order`：`/c/<token>` 成交后直接 3xx 到收据页，
 * `/c/<token>/receipt` 没有 order 则 3xx 回购物车页；页面因此不消费
 * `buildHandoffView()` 的 receipt 分支（收据页直接调 `buildReceiptView()`），
 * 四态状态机本身不为拆页而改。token 不存在不在这里处理：那是页面层的
 * `notFound()`（ADR 0003 只承诺车存在的情况下永不 404）。
 */
export function buildHandoffView(input: HandoffViewModelInput): HandoffPageState {
  const { cart, order } = input.preview;

  if (order !== null) return buildReceiptView(input.token, order, input.now);
  if (cart.state === 'void') return buildNotice('void');
  if (cart.items.length === 0) return buildNotice('empty_cart');
  return buildReview(
    input.token,
    cart,
    input.products,
    input.availability ?? [],
    input.editorBounds,
    input.now,
  );
}
