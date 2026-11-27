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
 *
 * 同一个文件里还有取消用例的入口 `cancelHandoff`：token → cart → order，
 * 窗口与回池都在领域层（`domain/order-cancel.ts`），这里只做 DTO 映射。
 */

import type { CancelOrderResponse } from '../contracts/handoff';
import type { ConfirmOrderResponse } from '../contracts/order';
import {
  CartNotConvertibleError,
  convertCartToOrder,
  type Recipient,
} from '../domain/cart-service';
import { cancelOrder } from '../domain/order-cancel';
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

export interface CancelHandoffServiceInput {
  /** 交接链接里的 token；取消的凭证与下单时是同一张凭证（没有账号体系）。 */
  token: string;
}

/**
 * 取消成交（spec 0002「取消 Order」）。
 *
 * 入口是 Handoff Link 而不是订单号：没有账号体系，链接就是凭证（ADR 0003）。
 * 规则都不在这里：状态迁移、30 分钟窗口判定、按 `order_items` 回池、
 * 无限库存不回池、重复取消幂等，全部由领域用例 `cancelOrder` 在同一事务里
 * 完成。这里只做三件事：
 * 1. token → cart（token 不存在 → 404 `CART_NOT_FOUND`）；
 * 2. 调领域用例（车未成交 → 409 `CART_NOT_CONVERTIBLE`；超窗 → 409
 *    `CANCEL_WINDOW_CLOSED`，错误映射在 `server/errors.ts`）；
 * 3. 把订单行映射成 DTO（掩码个资、五段金额快照原样）。
 *
 * 取消不改金额：响应里的 `pricing` 与成交时逐项相同，`cancel_deadline` 保留原值。
 */
export async function cancelHandoff(
  deps: ServerDeps,
  input: CancelHandoffServiceInput,
): Promise<CancelOrderResponse> {
  const now = deps.now();
  const cart = await findCartByToken(deps.db, input.token);
  if (cart === undefined) {
    // 不回显 token（URL 即凭证）。
    throw new ApiError('CART_NOT_FOUND', '交接链接不存在或已作废');
  }

  const result = await cancelOrder({ cartId: cart.id, now }, deps.db);
  return {
    order: toOrderDto(result.order, result.items),
    as_of: now.toISOString(),
  };
}
