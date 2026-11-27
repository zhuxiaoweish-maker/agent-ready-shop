/**
 * Cart 的 REST 端点：
 *   POST  /api/carts          建车 + 立即 24h 硬预留（必须带 Idempotency-Key）
 *   GET   /api/carts/[id]     取车（含重新报价）
 *   PATCH /api/carts/[id]     改车（绝对清单，预留同步调整）
 *
 * 渠道：这三个端点都在公开 REST 入口下，因此一律 `channel = 'web'`。
 * 请求体里出现 `channel` / `created_channel` 之类字段会被 strict schema 拒绝
 * （INVALID_INPUT），请求头里的任何渠道声明也不读取。
 */

import {
  cartSchema,
  createCartRequestSchema,
  updateCartRequestSchema,
} from '../../contracts';
import { createCart, getCart } from '../carts';
import { replaceCartItems } from '../cart-update';
import { createServerDeps, type ServerDeps } from '../deps';
import {
  errorResponse,
  idempotencyKeyFromRequest,
  jsonResponse,
  parseWith,
  readJsonBody,
} from '../errors';
import type { RouteContext } from './http';

/** REST 公开入口的渠道，写死在 handler 里，不接受任何外部输入。 */
const REST_CHANNEL = 'web' as const;

/**
 * 建车。同一 `Idempotency-Key` 重复调用返回同一个车，且只产生一份预留；
 * 同一把钥匙配不同内容（或不同渠道）会得到 IDEMPOTENCY_CONFLICT。
 */
export async function handleCreateCart(
  request: Request,
  deps: ServerDeps = createServerDeps(),
): Promise<Response> {
  try {
    const idempotencyKey = idempotencyKeyFromRequest(request, { required: true });
    const body = parseWith(createCartRequestSchema, await readJsonBody(request));
    const cart = await createCart(
      deps,
      {
        items: body.items.map((item) => ({
          productId: item.product_id,
          quantity: item.quantity,
        })),
        idempotencyKey,
      },
      REST_CHANNEL,
    );
    return jsonResponse(cartSchema.parse(cart), 201);
  } catch (error) {
    return errorResponse(error);
  }
}

/** 取车：每次读取都会重新报价并落一份 Quote 快照。 */
export async function handleGetCart(
  request: Request,
  context: RouteContext<{ id: string }>,
  deps: ServerDeps = createServerDeps(),
): Promise<Response> {
  try {
    const { id } = await context.params;
    const cart = await getCart(deps, id);
    return jsonResponse(cartSchema.parse(cart));
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * 改车：请求体是目标状态的绝对清单，省略商品即移除。
 *
 * `Idempotency-Key` 可选：PATCH 采用绝对清单语义，重复提交同一份内容的结果
 * 一致，不依赖服务端额外的幂等账本。若带了该头，只做格式校验。
 */
export async function handleUpdateCart(
  request: Request,
  context: RouteContext<{ id: string }>,
  deps: ServerDeps = createServerDeps(),
): Promise<Response> {
  try {
    idempotencyKeyFromRequest(request, { required: false });
    const { id } = await context.params;
    const body = parseWith(updateCartRequestSchema, await readJsonBody(request));
    const cart = await replaceCartItems(
      deps,
      id,
      body.items.map((item) => ({
        productId: item.product_id,
        quantity: item.quantity,
      })),
    );
    return jsonResponse(cartSchema.parse(cart));
  } catch (error) {
    return errorResponse(error);
  }
}
