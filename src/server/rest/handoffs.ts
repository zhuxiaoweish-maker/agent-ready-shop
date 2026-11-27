/**
 * Handoff Link 的三个端点：
 *   GET  /api/handoffs/[token]          预览（前端确认页用）
 *   POST /api/handoffs/[token]/confirm  人在网页点确认（唯一的成交入口）
 *   GET  /c/[token]                     人类永久链接（本期直接返回 JSON）
 *
 * 为什么 `/c/[token]` 不重定向：本任务不做 UI 页面，重定向目标不存在，
 * 那会让一条「永久有效」的链接变成 404，正好违反 ADR 0003。所以这里返回
 * 一份说明性 JSON（含当前报价与确认端点），等前端页面就绪后改成 302 即可，
 * 链接本身不变。响应头带 no-referrer / noindex / no-store，避免 token 泄漏。
 */

import {
  confirmHandoffRequestSchema,
  confirmOrderResponseSchema,
  handoffLandingSchema,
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

const LANDING_NOTE =
  '本期没有实现前端交接页面，这条永久链接直接返回 JSON：包含当前报价、' +
  '已成交订单（若有）与确认端点。前端页面就绪后，本路由改为 302 到确认页，' +
  '链接本身不变（ADR 0003：链接永久可达）。';

/** `/c/[token]`：人类可读的永久链接；本期返回 JSON 而不是制造一个 404。 */
export async function handleHandoffLanding(
  request: Request,
  context: RouteContext<{ token: string }>,
  deps: ServerDeps = createServerDeps(),
): Promise<Response> {
  try {
    const { token } = await context.params;
    const preview = await getHandoffPreview(deps, token);
    const payload = handoffLandingSchema.parse({
      ...preview,
      note: LANDING_NOTE,
      confirm_endpoint: `/api/handoffs/${token}/confirm`,
    });
    return jsonResponse(payload, 200, {
      'referrer-policy': 'no-referrer',
      'x-robots-tag': 'noindex, nofollow',
    });
  } catch (error) {
    return errorResponse(error);
  }
}
