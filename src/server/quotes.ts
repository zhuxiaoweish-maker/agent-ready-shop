/**
 * Quote 快照的读写。
 *
 * 金额唯一的来源是 `src/domain/pricing.ts` 的 `quote()`；本文件只做三件事：
 * 1. 把 Cart 行整理成 `quote()` 的入参（单价用加入时的快照）；
 * 2. 把 `quote()` 的结果映射成对外 DTO；
 * 3. 把报价落一份到 `quotes` 表，让「顾客看到的那份报价」在确认时可被追溯。
 *
 * 为什么读取车时要落一份 Quote：`POST /api/handoffs/<token>/confirm` 必须判断
 * 「顾客看到的那份报价是否已过期」（D-02 / ADR 0003）。只靠确认时现算永远
 * 不会过期，等于把有效期条款丢掉。`quote.id` 就是确认时可选回传的凭证。
 *
 * 注意：报价的定价渠道恒为 Cart 的 `created_channel`（AI 95 折绑定建车渠道，
 * ADR 0006），不是成交入口渠道。
 */

import { randomUUID } from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import type { Database } from '../db/client';
import { quotes, type Cart, type CartItem, type QuoteRow } from '../db/schema';
import type { QuoteDto } from '../contracts/quote';
import { quote as priceCart, type Channel, type QuoteItem } from '../domain/pricing';

/** Cart 行 → 定价入参；单价用行内快照，建车后改价不影响已看到的金额。 */
export function toQuoteItems(items: readonly CartItem[]): QuoteItem[] {
  return items.map((item) => ({
    productId: item.productId,
    unitPrice: item.unitPrice,
    quantity: item.quantity,
  }));
}

/** 调用领域层唯一实现；这里不出现任何金额运算。 */
export function priceCartItems(
  items: readonly CartItem[],
  channel: Channel,
  now: Date,
) {
  return priceCart({ items: toQuoteItems(items), channel, now });
}

/** `quote()` 结果 → 对外 DTO；`id` 为 null 表示尚未落库。 */
export function toQuoteDto(
  priced: ReturnType<typeof priceCart>,
  id: string | null,
): QuoteDto {
  return {
    id,
    subtotal: priced.subtotal,
    threshold_discount: priced.thresholdDiscount,
    shipping: priced.shipping,
    agent_discount: priced.agentDiscount,
    total: priced.total,
    as_of: priced.asOf,
    expires_at: priced.expiresAt,
  };
}

/** 已落库的 Quote 行 → DTO。 */
export function quoteRowToDto(row: QuoteRow): QuoteDto {
  return {
    id: row.id,
    subtotal: row.subtotal,
    threshold_discount: row.thresholdDiscount,
    shipping: row.shipping,
    agent_discount: row.agentDiscount,
    total: row.total,
    as_of: row.asOf.toISOString(),
    expires_at: row.expiresAt.toISOString(),
  };
}

/**
 * 落一份报价快照并返回带 id 的 DTO。
 *
 * 失败向上抛（数据库错误会被映射成 500）：宁可让调用方拿不到报价，
 * 也不要返回一个以后无法验证有效期的金额。
 */
export async function persistQuoteSnapshot(
  db: Database,
  cart: Cart,
  priced: ReturnType<typeof priceCart>,
): Promise<QuoteDto> {
  const row: QuoteRow = {
    id: `qte_${randomUUID()}`,
    cartId: cart.id,
    channel: cart.channelCreated,
    subtotal: priced.subtotal,
    thresholdDiscount: priced.thresholdDiscount,
    shipping: priced.shipping,
    agentDiscount: priced.agentDiscount,
    total: priced.total,
    asOf: new Date(priced.asOf),
    expiresAt: new Date(priced.expiresAt),
  };
  await db.insert(quotes).values(row);
  return quoteRowToDto(row);
}

/** 该车最新的一份报价快照（按 as_of 倒序）。 */
export async function latestQuoteForCart(
  db: Database,
  cartId: string,
): Promise<QuoteRow | undefined> {
  const [row] = await db
    .select()
    .from(quotes)
    .where(eq(quotes.cartId, cartId))
    .orderBy(desc(quotes.asOf))
    .limit(1);
  return row;
}

/** 按 id 取报价快照（确认时可选传 quote_id）。 */
export async function findQuoteById(
  db: Database,
  quoteId: string,
): Promise<QuoteRow | undefined> {
  const [row] = await db
    .select()
    .from(quotes)
    .where(eq(quotes.id, quoteId))
    .limit(1);
  return row;
}
