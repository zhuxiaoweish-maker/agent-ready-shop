/**
 * 人在网页点确认：成交入口（ADR 0002 / 0003 / D-09）。
 *
 * 这是本仓库里**唯一**能把 Cart 变成 Order 的路径，而且它：
 * - 只接受来自网页的调用（在 REST handler 里校验 Origin / Sec-Fetch-Site）；
 * - 必须带 `recipient`（个资不经过 agent，D-10）；
 * - 成交渠道由入口判定为 web，**不接受请求体自报**；
 * - 校验顾客看到的那份报价没有过期，否则返回 QUOTE_EXPIRED、不产生订单；
 * - 幂等：同一个车重复确认返回同一张订单，库存不重复扣（领域层保证）。
 *
 * 金额不在这里算：`convertCartToOrder` 内部调用 `pricing.quote()`，订单行与
 * 五段金额都是成交时的快照。
 */

import type { ConfirmOrderResponse } from '../contracts/order';
import {
  CartNotConvertibleError,
  convertCartToOrder,
  type Recipient,
} from '../domain/cart-service';
import { findCartByToken } from './carts';
import type { ServerDeps } from './deps';
import { toOrderDto } from './dto';
import { ApiError } from './errors';
import { findQuoteById, latestQuoteForCart } from './quotes';

export interface ConfirmHandoffServiceInput {
  /** 交接链接里的 token。 */
  token: string;
  /** 必填；只在网页确认页采集。 */
  recipient: Recipient;
  /** 顾客看到的那份报价 id；不传则按该车最新报价判断有效期。 */
  quoteId?: string | undefined;
}

export async function confirmHandoff(
  deps: ServerDeps,
  input: ConfirmHandoffServiceInput,
): Promise<ConfirmOrderResponse> {
  const now = deps.now();
  const cart = await findCartByToken(deps.db, input.token);
  if (cart === undefined) {
    // 不回显 token（URL 即凭证）。
    throw new ApiError('CART_NOT_FOUND', '交接链接不存在或已作废');
  }

  // 已成交的车直接走领域层的幂等路径：即使报价早已过期，也要返回同一张订单，
  // 而不是让顾客看到 QUOTE_EXPIRED（否则重复提交会变成「订单不见了」）。
  if (cart.state === 'converted') {
    const result = await convertCartToOrder(
      {
        cartId: cart.id,
        // 入口即渠道：确认端点只挂在网页上。
        channelCheckout: 'web',
        recipient: input.recipient,
        now,
      },
      deps.db,
    );
    return {
      order: toOrderDto(result.order, result.items),
      created: !result.reused,
      as_of: now.toISOString(),
    };
  }

  if (cart.state !== 'open') {
    throw new CartNotConvertibleError(cart.id, cart.state);
  }

  const quoteRow =
    input.quoteId === undefined
      ? await latestQuoteForCart(deps.db, cart.id)
      : await findQuoteById(deps.db, input.quoteId);

  if (input.quoteId !== undefined && quoteRow === undefined) {
    throw new ApiError('INVALID_INPUT', 'quote_id 不存在');
  }
  if (quoteRow !== undefined) {
    if (quoteRow.cartId !== cart.id) {
      throw new ApiError('INVALID_INPUT', 'quote_id 不属于该购物车');
    }
    // D-02：报价 30 分钟有效；过期必须重新报价并再次确认，不能顺势成交。
    if (quoteRow.expiresAt.getTime() <= now.getTime()) {
      throw new ApiError(
        'QUOTE_EXPIRED',
        '报价已过期，请重新打开交接链接获取新报价后再确认',
      );
    }
  }

  const result = await convertCartToOrder(
    {
      cartId: cart.id,
      channelCheckout: 'web',
      recipient: input.recipient,
      now,
    },
    deps.db,
  );

  return {
    order: toOrderDto(result.order, result.items),
    created: !result.reused,
    as_of: now.toISOString(),
  };
}
