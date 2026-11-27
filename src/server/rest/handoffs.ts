/**
 * Handoff Link 的两个 REST 端点：
 *   GET  /api/handoffs/[token]          预览（前端确认页用）
 *   POST /api/handoffs/[token]/confirm  人在网页点确认（唯一的成交入口）
 *
 * 人类永久链接 `/c/[token]` 自 ticket #3 起是页面（`src/app/c/[token]/page.tsx`），
 * 不再是 JSON 路由：页面直接调应用服务层，不经自己的 REST。ADR 0003 的承诺
 * 仍然只挂在 `/c/[token]` 这一条 URL 上，不做 302。
 */

import {
  confirmHandoffRequestSchema,
  confirmOrderResponseSchema,
  handoffPreviewSchema,
} from '../../contracts';
import { getHandoffPreview } from '../carts';
import { createServerDeps, type ServerDeps } from '../deps';
import { errorResponse, jsonResponse, parseWith, readJsonBody } from '../errors';
import { confirmHandoff } from '../handoff';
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
