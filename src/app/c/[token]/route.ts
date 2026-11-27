/**
 * GET /c/[token] —— 人类永久交接链接。
 *
 * 本期没有前端页面，所以直接返回 JSON（含报价、收据与确认端点），而不是
 * 重定向到一个还不存在的页面：那会让「永久有效」的链接变成 404，违反 ADR 0003。
 */
import { handleHandoffLanding } from '../../../server/rest/handoffs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(
  request: Request,
  context: { params: Promise<{ token: string }> },
): Promise<Response> {
  return handleHandoffLanding(request, context);
}
