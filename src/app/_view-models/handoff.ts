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
 * review 态额外产出每行的编辑模型（上下限、可加购状态与禁用原因、移除语义）
 * 以及改车失败的错误码文案。编辑能力的判定集中在这里，客户端组件只按模型
 * 渲染与发 PATCH；数量上限从 availability 派生，页面不重算库存规则。
 *
 * receipt 态带取消模型（spec 0002「取消 Order」）：`canCancel` 只在订单仍
 * confirmed 且 `now <= cancel_deadline` 时为真（与领域层共用
 * `domain/cancellation.ts` 的纯规则），并给出窗口剩余时间、超窗解释与已取消
 * 说明。取消成功后同一条链接由服务端重渲染成「已取消」的收据，金额快照不变。
 *
 * 刻意不渲染每行小计：Cart / Order 的 DTO 都没有行小计字段，而「单价 × 数量」
 * 属于金额运算，与「页面零金额运算」是硬冲突。行内展示「單價 NT$X・× N」，
 * 逐行核对由五段金额与商品行明细共同承担（不新增 DTO 字段，见 spec Out of Scope）。
 */

import type { AvailabilityItemDto } from '../../contracts/availability';
import type { CartDto } from '../../contracts/cart';
import type { HandoffPreview } from '../../contracts/handoff';
import type { OrderDto } from '../../contracts/order';
import type { ProductDto } from '../../contracts/product';
import type { QuoteDto } from '../../contracts/quote';
import {
  cancelWindowRemainingMinutes,
  isWithinCancelWindow,
} from '../../domain/cancellation';
import { PRICING_THRESHOLDS } from '../../domain/pricing';
import { formatTWD } from '../../lib/money';
import { CATALOG_COPY } from './catalog';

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

/**
 * 行项目的编辑模型（review 态专用）。
 *
 * 边界：这里只描述「能不能按」与「按了是什么意思」，数量变化的权威判定仍在
 * 服务端（`replaceCartItems` 的绝对清单 + 可售量校验）。上限从 availability
 * 派生，不在这里重算库存规则：
 * - 有限库存：`availability.available + 本车自己的有效预留`。改车是绝对清单，
 *   自己占用的数量会被替换，所以这部分仍算「本车可用的量」；
 * - 无限库存：固定 10，与加购口径一致；
 * - 缺失 availability / 商品已删除：退回商品 DTO 或当前数量，宁可少放行一次，
 *   也不让页面给出一个注定被服务端拒绝的上限。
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
  /** 直角色块里的类目文字（商品图占位）。 */
  thumbLabel: string;
  unitPriceLabel: string;
  quantity: number;
  /** 「× 2」；不渲染成小计金额。 */
  quantityLabel: string;
  editor: HandoffEditorLine;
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

/**
 * 收据态上的取消模型（spec 0002「取消 Order」，页面接入归 spec 0001）。
 *
 * 判定只有一条：订单仍 `confirmed` 且 `now <= cancel_deadline`
 * （`domain/cancellation.ts` 的纯规则，领域用例用的是同一份实现）。
 * `now` 由页面注入，模型不读系统时钟，所以窗口文案可以单测。
 *
 * 已取消是绝对状态：`canCancel === false` 且给 `cancelledLabel`；窗口已关但
 * 订单仍 confirmed 时给 `closedLabel`，说明为什么没有按钮。
 */
export interface HandoffReceiptCancel {
  /** POST 目标；token 只用于拼路径，不渲染成可见文本。 */
  endpoint: string;
  canCancel: boolean;
  ctaLabel: string;
  /** 请求进行中的按钮文案。 */
  busyLabel: string;
  /** 窗口内：「30 分鐘內可取消（剩 28 分）」；其余为 null。 */
  windowLabel: string | null;
  /** 仍 confirmed 但窗口已关：一句解释；其余为 null。 */
  closedLabel: string | null;
  /** 已取消：一句状态说明；其余为 null。 */
  cancelledLabel: string | null;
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
   * 商品行要用的可售量快照（review 态的数量上限）。
   * 缺省为空：此时退回商品 DTO 的库存哨兵，页面只是更保守，不会自己算库存。
   */
  availability?: readonly AvailabilityItemDto[];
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
  cancelledBadge: '已取消',
  receiptSubtitle: '訂單已成立・請保存此連結，永久有效',
  cancelledSubtitle: '訂單已取消・請保存此連結，永久有效',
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
  announceCancelled: '已取消・此連結永久有效',
  /**
   * 取消模型（spec 0002）。窗口分鐘數取自订单快照
   * （`cancel_deadline − created_at`），不在文案里写死 30；权威值始终是
   * 每张订单自己的 `cancel_deadline`。
   */
  cancel: {
    cta: '取消訂單',
    busy: '取消中…',
    window: (windowMinutes: number, remainingMinutes: number) =>
      `${windowMinutes} 分鐘內可取消（剩 ${remainingMinutes} 分）`,
    /** 订单快照的截止时刻不可解析时的退路：只说能取消，不编造分钟数。 */
    windowUnknown: '在取消期限內可取消',
    closed: (windowMinutes: number) =>
      `已超過 ${windowMinutes} 分鐘的取消期限，這張訂單不能再取消。`,
    closedUnknown: '已超過取消期限，這張訂單不能再取消。',
    cancelled: '這張訂單已取消，商品數量已回到可售庫存。',
    /** POST 取消失败的错误码 → 人话；未列出的码落到 fallback。 */
    errors: {
      CANCEL_WINDOW_CLOSED: '已超過取消期限，這張訂單不能取消。庫存沒有變動。',
      WEB_ONLY: '這個操作只接受來自本商店頁面的請求，請重新整理頁面再試一次。',
      CART_NOT_CONVERTIBLE: '這輛購物車沒有可取消的訂單。',
      CART_NOT_FOUND: '找不到這張訂單，請重新開啟交接連結。',
      INVALID_INPUT: '請求格式不正確，請重新整理後再試一次。',
      INTERNAL: '取消失敗，請稍後再試一次。',
      fallback: '取消沒有完成，請重新整理後再試一次。',
    },
  },
  validityUnknown: '報價有效期資訊不可用',
  validity: (clock: string, minutes: number | null) =>
    minutes === null
      ? `報價有效至 ${clock}`
      : `報價有效至 ${clock}（剩 ${minutes} 分）`,
  freeShippingReached: (threshold: string) => `已達免運門檻 ${threshold}`,
  freeShippingMissing: (threshold: string, fee: string) =>
    `未達免運門檻 ${threshold}・運費 ${fee}`,
  editor: {
    repriced: '已重新報價',
    /** aria-live 播报：让读屏的人听到新总额。 */
    repricedAnnounce: (totalLabel: string) => `已重新報價・訂購總額 ${totalLabel}`,
    updating: '更新中…',
    quantityGroup: (name: string) => `${name} 數量`,
    decrease: (name: string) => `減少 ${name} 的數量`,
    decreaseToRemove: (name: string) => `減少 ${name} 的數量並移出購物車`,
    increase: (name: string) => `增加 ${name} 的數量`,
    remove: '移除',
    removeProduct: (name: string) => `移除 ${name}`,
    unavailable: (statusLabel: string) => `${statusLabel}，無法調整數量`,
    productUnavailable: '商品資訊不可用，無法調整數量',
    /** PATCH 失败的错误码 → 人话；未知码落到 fallback，不渲染空串。 */
    errors: {
      INSUFFICIENT_STOCK: '可售量不足，數量沒有變更。請重新整理後再試。',
      WEB_ONLY: '這個操作只接受來自本商店頁面的請求。',
      CART_NOT_FOUND: '找不到這輛購物車。',
      CART_NOT_CONVERTIBLE: '這輛購物車已經不能修改。',
      PRODUCT_NOT_FOUND: '有一件商品已不存在，請將它移除。',
      PRODUCT_NOT_RESERVABLE: '這件商品目前無法購買。',
      INVALID_INPUT: '數量或請求格式不正確，請重新整理後再試。',
      RATE_LIMITED: '操作太頻繁，請稍後再試。',
      INTERNAL: '更新失敗，請稍後再試。',
      fallback: '操作沒有完成，請重新整理後再試。',
    },
  },
} as const;

/**
 * 改车失败的错误码 → 人话。
 *
 * 覆盖 PATCH 当前可能返回的业务码；未知码（契约只增不改）落到显式兜底，
 * 不允许渲染空串。映射是纯函数，所以不需要 DOM 就能测。
 */
export function updateCartErrorMessage(code: string | null | undefined): string {
  if (code === null || code === undefined) {
    return HANDOFF_COPY.editor.errors.fallback;
  }
  const messages: Readonly<Record<string, string>> = HANDOFF_COPY.editor.errors;
  return messages[code] ?? HANDOFF_COPY.editor.errors.fallback;
}

/**
 * 取消失败的错误码 → 人话（收据页的取消岛用）。
 *
 * 覆盖取消端点当前可能返回的业务码；`CANCEL_WINDOW_CLOSED` 与
 * `CART_NOT_CONVERTIBLE` 各有独立文案（story 39：过期不该被说成「不能成交」）。
 * 未知码（契约只增不改）落到显式兜底，不允许渲染空串。
 */
export function cancelOrderErrorMessage(code: string | null | undefined): string {
  if (code === null || code === undefined) {
    return HANDOFF_COPY.cancel.errors.fallback;
  }
  const messages: Readonly<Record<string, string>> = HANDOFF_COPY.cancel.errors;
  return messages[code] ?? HANDOFF_COPY.cancel.errors.fallback;
}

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
 *
 * 导出给下单页复用：五段金额的符号与格式只该有一份实现，
 * 两个页面不能各自拼一遍（`formatTWD` 之外不再有第二个格式化路径）。
 */
export function buildSummary(fields: AmountFields, title: string): HandoffSummary {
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

/** 报价有效期文案（下单页复用；`now` 由调用方传入，不读时钟）。 */
export function buildValidity(quote: QuoteDto, now: Date): HandoffValidity {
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

/** 规格值以「・」连接（下单页的商品明细复用同一条展示规则）。 */
export function specLabelOf(product: ProductDto | undefined): string | null {
  if (product === undefined) return null;
  const values = Object.values(product.specs)
    .map((value) => value.trim())
    .filter((value) => value !== '');
  return values.length === 0 ? null : values.join('・');
}

/** 无限库存商品在改车 UI 里的数量上限（与加购口径一致）。 */
const UNLIMITED_EDIT_MAX = 10;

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
 * 不可售的人话原因；`null` = 这行可以继续加减。
 *
 * 刻意**不**用目录页的 `classifyProduct`：它会把「可售量被吃满」也判成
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
 * 一行的编辑模型。数量与上限的判断只集中在这里：
 * - `canIncrease` 由「可售状态」与「上限」两个条件共同决定；
 * - 不可售（暂未开售 / 售罄 / 未到开卖时刻）时给出人话原因；
 * - 数量为 1 时减号 = 移除，文案也要说明这一点。
 */
function buildEditorLine(
  item: CartDto['items'][number],
  product: ProductDto | undefined,
  availability: AvailabilityItemDto | undefined,
  ownReserved: number,
): HandoffEditorLine {
  const name = product?.name ?? item.product_id;
  const unavailableReason = unavailableReasonOf(product, availability);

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

function buildReviewItems(
  cart: CartDto,
  productsById: ReadonlyMap<string, ProductDto>,
  availabilityById: ReadonlyMap<string, AvailabilityItemDto>,
  ownReservedByProduct: ReadonlyMap<string, number>,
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
      editor: buildEditorLine(
        item,
        product,
        availabilityById.get(item.product_id),
        ownReservedByProduct.get(item.product_id) ?? 0,
      ),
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
  availability: readonly AvailabilityItemDto[],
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
    countLabel: HANDOFF_COPY.count(cart.items.length),
    itemsTitle: HANDOFF_COPY.itemsTitle,
    itemColumns: HANDOFF_COPY.itemColumns,
    items: buildReviewItems(
      cart,
      productsById,
      availabilityById,
      ownReservedQuantities(cart),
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

/** 窗口分钟数：从订单快照的 `cancel_deadline − created_at` 派生（不写死 30）。 */
function cancelWindowMinutesOf(order: OrderDto): number | null {
  const deadlineMs = new Date(order.cancel_deadline).getTime();
  const createdMs = new Date(order.created_at).getTime();
  if (!Number.isFinite(deadlineMs) || !Number.isFinite(createdMs)) return null;
  const minutes = Math.round((deadlineMs - createdMs) / 60_000);
  return minutes > 0 ? minutes : null;
}

/**
 * 取消模型：窗口内给剩余时间，超窗给解释，已取消给状态说明。
 *
 * 窗口判定与剩余分钟都来自 `domain/cancellation.ts`（与领域用例同一份实现），
 * `now` 由页面注入——同一个 now 总是得到同一段文案。
 */
function buildCancel(
  token: string,
  order: OrderDto,
  now: Date,
): HandoffReceiptCancel {
  const base = {
    endpoint: `/api/handoffs/${encodeURIComponent(token)}/cancel`,
    ctaLabel: HANDOFF_COPY.cancel.cta,
    busyLabel: HANDOFF_COPY.cancel.busy,
  };

  if (order.status === 'cancelled') {
    return {
      ...base,
      canCancel: false,
      windowLabel: null,
      closedLabel: null,
      cancelledLabel: HANDOFF_COPY.cancel.cancelled,
    };
  }

  const deadlineMs = new Date(order.cancel_deadline).getTime();
  const nowMs = now.getTime();
  const windowMinutes = cancelWindowMinutesOf(order);
  const canCancel = isWithinCancelWindow(
    { status: order.status, cancelDeadlineMs: deadlineMs },
    nowMs,
  );

  if (canCancel) {
    return {
      ...base,
      canCancel: true,
      windowLabel:
        windowMinutes === null
          ? HANDOFF_COPY.cancel.windowUnknown
          : HANDOFF_COPY.cancel.window(
              windowMinutes,
              cancelWindowRemainingMinutes(deadlineMs, nowMs),
            ),
      closedLabel: null,
      cancelledLabel: null,
    };
  }

  return {
    ...base,
    canCancel: false,
    windowLabel: null,
    closedLabel:
      windowMinutes === null
        ? HANDOFF_COPY.cancel.closedUnknown
        : HANDOFF_COPY.cancel.closed(windowMinutes),
    cancelledLabel: null,
  };
}

function buildReceipt(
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
 * 构建购物车页四态。
 *
 * 判定顺序照 spec：已成交 → 收据；已作废 → 已作废；空车 → 空车；其余 → 可核对。
 * token 不存在不在这里处理：那是页面层的 `notFound()`（ADR 0003 只承诺车存在
 * 的情况下永不 404）。
 */
export function buildHandoffView(input: HandoffViewModelInput): HandoffPageState {
  const { cart, order } = input.preview;

  if (order !== null) return buildReceipt(input.token, order, input.now);
  if (cart.state === 'void') return buildNotice('void');
  if (cart.items.length === 0) return buildNotice('empty_cart');
  return buildReview(
    input.token,
    cart,
    input.products,
    input.availability ?? [],
    input.now,
  );
}
