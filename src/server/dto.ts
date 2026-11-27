/**
 * 领域对象 → 对外 DTO 的唯一映射点。
 *
 * REST 与 MCP 都从这里拿 DTO：同一辆车的金额只有一份来源
 * （`quotes.ts` → `pricing.quote()`），两个入口不可能出现两个总价。
 */

import type { Cart, CartItem, Order, OrderItem, Reservation } from '../db/schema';
import type { CartDto, CartReservationDto } from '../contracts/cart';
import type { OrderDto } from '../contracts/order';
import type { MaskedRecipient } from '../contracts/recipient';
import type { QuoteDto } from '../contracts/quote';
import { isReservationActive } from '../domain/inventory';

/** 永久交接链接；URL 即凭证（ADR 0003），不要写日志。 */
export function handoffUrl(baseUrl: string, token: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/c/${token}`;
}

/**
 * 预留摘要：`active` 直接用领域层的判断（未过期且未消耗），
 * 接口层不复述「过期」规则。
 */
export function toCartReservationDtos(
  reservations: readonly Reservation[],
  now: Date,
): CartReservationDto[] {
  return reservations.map((row) => ({
    product_id: row.productId,
    quantity: row.quantity,
    expires_at: row.expiresAt.toISOString(),
    active: isReservationActive(row, now),
  }));
}

/** Cart DTO；`quote` 必须已经由 `quotes.ts` 算好/落库。 */
export function toCartDto(input: {
  cart: Cart;
  items: readonly CartItem[];
  reservations: readonly Reservation[];
  quote: QuoteDto;
  now: Date;
  baseUrl: string;
  asOf: string;
}): CartDto {
  return {
    id: input.cart.id,
    state: input.cart.state,
    created_channel: input.cart.channelCreated,
    created_at: input.cart.createdAt.toISOString(),
    updated_at: input.cart.updatedAt.toISOString(),
    items: input.items.map((item) => ({
      product_id: item.productId,
      unit_price: item.unitPrice,
      quantity: item.quantity,
    })),
    reservations: toCartReservationDtos(input.reservations, input.now),
    quote: input.quote,
    handoff_url: handoffUrl(input.baseUrl, input.cart.handoffToken),
    as_of: input.asOf,
  };
}

// --- 个资掩码（ADR 0003：成交前后不展示完整个资） -------------------------

function maskName(name: string): string {
  const chars = [...name];
  const first = chars[0];
  return first === undefined ? '' : `${first}**`;
}

function maskPhone(phone: string): string {
  const chars = [...phone];
  if (chars.length <= 4) return '*'.repeat(chars.length);
  const keep = Math.min(4, chars.length - 2);
  const masked = '*'.repeat(chars.length - keep - 2);
  return `${chars.slice(0, keep).join('')}${masked}${chars.slice(-2).join('')}`;
}

function maskAddress(address: string): string {
  const chars = [...address];
  const keep = Math.min(3, chars.length);
  return `${chars.slice(0, keep).join('')}***`;
}

function maskEmail(email: string | null): string | null {
  if (email === null || email === '') return null;
  const at = email.lastIndexOf('@');
  if (at <= 0) return '***';
  const local = [...email.slice(0, at)];
  const visible = local.slice(0, 2).join('');
  return `${visible}***${email.slice(at)}`;
}

export function maskOrderRecipient(order: Order): MaskedRecipient {
  return {
    name: maskName(order.recipientName),
    phone: maskPhone(order.recipientPhone),
    address: maskAddress(order.recipientAddress),
    email: maskEmail(order.recipientEmail),
  };
}

/**
 * Order DTO。五段金额是成交时写死的快照，恒等式与 Quote 相同：
 * subtotal = threshold_discount + shipping + agent_discount + total。
 */
export function toOrderDto(
  order: Order,
  items: readonly OrderItem[],
): OrderDto {
  return {
    id: order.id,
    order_no: order.orderNo,
    cart_id: order.cartId,
    status: order.status,
    created_channel: order.createdChannel,
    checkout_channel: order.checkoutChannel,
    items: items.map((item) => ({
      product_id: item.productId,
      name: item.nameSnapshot,
      // D-21：图片是下单时快照；历史订单为 null，页面用占位块。
      image_url: item.imageSnapshot ?? null,
      unit_price: item.unitPriceSnapshot,
      quantity: item.quantity,
    })),
    pricing: {
      subtotal: order.pricingSubtotal,
      threshold_discount: order.pricingThresholdDiscount,
      shipping: order.pricingShipping,
      agent_discount: order.pricingAgentDiscount,
      total: order.pricingTotal,
      quote_id: order.quoteId,
      // 领域层用同一个 now 生成 Quote 与 Order，因此二者时刻相同。
      as_of: order.createdAt.toISOString(),
    },
    recipient: maskOrderRecipient(order),
    payment: {
      method: order.paymentMethod,
      status: order.paymentStatus,
      paid_at: order.paidAt?.toISOString() ?? null,
    },
    cancel_deadline: order.cancelDeadline.toISOString(),
    created_at: order.createdAt.toISOString(),
  };
}
