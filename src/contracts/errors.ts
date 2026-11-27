/**
 * 统一错误契约。
 *
 * 所有失败响应都只有这一个形状，HTTP 状态码另行表达严重程度：
 *
 *   { error: { code: "INSUFFICIENT_STOCK", message: "..." } }
 *
 * `code` 是稳定值，agent 与网页都应据此分支；`message` 是给人看的说明，
 * 可以改文案，不可解析。
 *
 * 命名与 HTTP 状态的对应见 `src/server/errors.ts`：
 * - 400 INVALID_INPUT：请求体/查询参数不合法（含客户端自报 channel）
 * - 401 UNAUTHORIZED：MCP 端点配置了 MCP_API_KEY 但请求凭证不对
 * - 403 WEB_ONLY：只接受来自网页的调用，但请求不像浏览器发起的
 * - 404 CART_NOT_FOUND / PRODUCT_NOT_FOUND
 * - 409 INSUFFICIENT_STOCK / QUOTE_EXPIRED / RESERVATION_EXPIRED /
 *       CART_NOT_CONVERTIBLE / PRODUCT_NOT_RESERVABLE / IDEMPOTENCY_CONFLICT /
 *       CANCEL_WINDOW_CLOSED
 * - 429 RATE_LIMITED：建车 / 改车超过频率限制（只作用于网页写入口，带 Retry-After）
 * - 500 INTERNAL
 */

import { z } from 'zod';

export const API_ERROR_CODES = [
  'INVALID_INPUT',
  'WEB_ONLY',
  'UNAUTHORIZED',
  'CART_NOT_FOUND',
  'PRODUCT_NOT_FOUND',
  'INSUFFICIENT_STOCK',
  'QUOTE_EXPIRED',
  'RESERVATION_EXPIRED',
  'CART_NOT_CONVERTIBLE',
  'PRODUCT_NOT_RESERVABLE',
  'IDEMPOTENCY_CONFLICT',
  'CANCEL_WINDOW_CLOSED',
  'RATE_LIMITED',
  'INTERNAL',
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export const apiErrorSchema = z.object({
  error: z.object({
    code: z.enum(API_ERROR_CODES),
    message: z.string(),
  }),
});

export type ApiErrorBody = z.infer<typeof apiErrorSchema>;

/** 统一的败响结构；服务端所有 catch 分支都收敛到这里。 */
export function makeApiErrorBody(code: ApiErrorCode, message: string): ApiErrorBody {
  return { error: { code, message } };
}
