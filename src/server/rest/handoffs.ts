/**
 * Handoff Link 的三个 REST 端点：
 *   GET  /api/handoffs/[token]          预览（前端确认页用）
 *   POST /api/handoffs/[token]/confirm  人在网页点确认（唯一的成交入口）
 *   POST /api/handoffs/[token]/cancel   人在网页点取消（30 分钟窗口，web-only）
 *
 * 人类永久链接 `/c/[token]` 自 ticket #3 起是页面（`src/app/c/[token]/page.tsx`），
 * 不再是 JSON 路由：页面直接调应用服务层，不经自己的 REST。ADR 0003 的承诺
 * 仍然只挂在 `/c/[token]` 这一条 URL 上，不做 302。
 */

import {
  cancelOrderResponseSchema,
  confirmHandoffRequestSchema,
  confirmOrderResponseSchema,
  handoffPreviewSchema,
} from '../../contracts';
import { getHandoffPreview } from '../carts';
import { createServerDeps, type ServerDeps } from '../deps';
import { errorResponse, jsonResponse, parseWith, readJsonBody } from '../errors';
import { cancelHandoff, confirmHandoff } from '../handoff';
import { assertWebEntry, type RouteContext } from './http';

/** 交接链接预览；已成交时 `order` 非 null。 */
export async function handleGetHandoff(
  request: Request,
  context: RouteContext<{ token: string }>,
  deps: ServerDeps = createServerDeps(),
): Promise<Response> {
  try {
    const { token } = await context.params;
    const preview = await getHandoffPreview(deps, token);
    return jsonResponse(handoffPreviewSchema.parse(preview));
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * 确认成交。
 *
 * 硬约束：
 * - 必须带 `recipient`（个资不经过 agent，D-10）；
 * - 只接受网页来源（Origin / Sec-Fetch-Site），MCP 与脚本不能调用；
 * - 需要 `application/json`（跨站页面无法用简单请求绕过）；
 * - 渠道固定 web，由入口判定。
 */
export async function handleConfirmHandoff(
  request: Request,
  context: RouteContext<{ token: string }>,
  deps: ServerDeps = createServerDeps(),
): Promise<Response> {
  try {
    assertWebEntry(request);
    const { token } = await context.params;
    const body = parseWith(confirmHandoffRequestSchema, await readJsonBody(request));
    const result = await confirmHandoff(deps, {
      token,
      recipient: body.recipient,
      quoteId: body.quote_id,
    });
    return jsonResponse(
      confirmOrderResponseSchema.parse(result),
      result.created ? 201 : 200,
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * 取消成交（30 分钟窗口）。
 *
 * 与成交端点同一套来源护栏（`assertWebEntry`，spec 0002 要求复用而不是复制）：
 * - 只接受网页来源，跨站 / 无浏览器来源头 → 403 `WEB_ONLY`；
 * - 不需要请求体：取消的凭证是 URL 里的 token，没有可调的参数；
 * - 成功 200（取消是**对既有订单的状态变更**，不创建资源，所以不是 201），
 *   响应形状是「订单本体 + `as_of`」；
 * - token 不存在 404 `CART_NOT_FOUND`；车未成交 409 `CART_NOT_CONVERTIBLE`；
 *   超窗 409 `CANCEL_WINDOW_CLOSED`；重复取消 200 返回同一张已取消订单。
 */
export async function handleCancelHandoff(
  request: Request,
  context: RouteContext<{ token: string }>,
  deps: ServerDeps = createServerDeps(),
): Promise<Response> {
  try {
    assertWebEntry(request, '该端点只接受来自网页收据页的调用');
    const { token } = await context.params;
    const result = await cancelHandoff(deps, { token });
    return jsonResponse(cancelOrderResponseSchema.parse(result));
  } catch (error) {
    return errorResponse(error);
  }
}
