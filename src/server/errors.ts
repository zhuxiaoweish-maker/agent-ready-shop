/**
 * REST 错误处理：把领域层异常、zod 校验失败与程序错误统一收敛成
 * `{ error: { code, message } }`。
 *
 * 原则：
 * - 领域层不认识的错误一律 500，且不把内部堆栈/数据库细节回给调用方；
 * - 业务拒绝用稳定的 `code` 表达，`message` 只给人看；
 * - 客户端自报 channel、未知字段等都走 `INVALID_INPUT`（400），不静默忽略。
 */

import { z, ZodError, type ZodType } from 'zod';
import {
  makeApiErrorBody,
  type ApiErrorCode,
} from '../contracts/errors';
import {
  CartNotConvertibleError,
  CartNotFoundError,
  CartValidationError,
  InsufficientStockError,
  ProductNotFoundError,
  ProductNotReservableError,
  ReservationExpiredError,
} from '../domain/cart-service';
import { OrderCancelWindowClosedError } from '../domain/order-cancel';

const DEFAULT_STATUS: Record<ApiErrorCode, number> = {
  INVALID_INPUT: 400,
  UNAUTHORIZED: 401,
  WEB_ONLY: 403,
  CART_NOT_FOUND: 404,
  PRODUCT_NOT_FOUND: 404,
  INSUFFICIENT_STOCK: 409,
  QUOTE_EXPIRED: 409,
  RESERVATION_EXPIRED: 409,
  CART_NOT_CONVERTIBLE: 409,
  PRODUCT_NOT_RESERVABLE: 409,
  IDEMPOTENCY_CONFLICT: 409,
  CANCEL_WINDOW_CLOSED: 409,
  RATE_LIMITED: 429,
  INTERNAL: 500,
};

/** 可以在服务函数里直接抛的业务错误。 */
export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  /**
   * 额外的响应头（例如 429 的 `Retry-After`）。
   * 业务错误只增不改：默认空对象，已有调用方不需要改动。
   */
  readonly headers: Record<string, string>;

  constructor(
    code: ApiErrorCode,
    message: string,
    status?: number,
    headers: Record<string, string> = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status ?? DEFAULT_STATUS[code];
    this.headers = headers;
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}

/** 把任意异常映射成 ApiError；未知异常不泄露内部细节。 */
export function normalizeError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;

  if (error instanceof ZodError) {
    const first = error.issues[0];
    const path = first?.path.join('.') ?? '';
    const detail = first === undefined ? '请求参数不合法' : first.message;
    return new ApiError(
      'INVALID_INPUT',
      path === '' ? `请求参数不合法：${detail}` : `请求参数不合法：${path} ${detail}`,
    );
  }

  if (error instanceof CartValidationError) {
    return new ApiError('INVALID_INPUT', error.message);
  }
  if (error instanceof ProductNotFoundError) {
    return new ApiError('PRODUCT_NOT_FOUND', error.message);
  }
  if (error instanceof ProductNotReservableError) {
    return new ApiError('PRODUCT_NOT_RESERVABLE', error.message);
  }
  if (error instanceof InsufficientStockError) {
    return new ApiError('INSUFFICIENT_STOCK', error.message);
  }
  if (error instanceof CartNotFoundError) {
    return new ApiError('CART_NOT_FOUND', error.message);
  }
  if (error instanceof CartNotConvertibleError) {
    return new ApiError('CART_NOT_CONVERTIBLE', error.message);
  }
  if (error instanceof ReservationExpiredError) {
    // 预留过期与报价过期是两件事：前者是 24h 库存占用到点，后者是 30min
    // 报价失效（D-02 / D-03）。这里不合并，避免调用方误以为还能原价成交。
    return new ApiError('RESERVATION_EXPIRED', error.message);
  }
  if (error instanceof OrderCancelWindowClosedError) {
    // 与 CART_NOT_CONVERTIBLE 分开：这张订单曾经可以取消，只是窗口关了，
    // 调用方不该据此判断「车不能成交」（story 39）。
    return new ApiError('CANCEL_WINDOW_CLOSED', error.message);
  }

  return new ApiError('INTERNAL', '服务器内部错误');
}

/** 统一 JSON 响应；一律 no-store（价格与库存都是实时快照）。 */
export function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  });
}

/** 统一错误响应；500 时在服务端留日志，响应体里只给通用文案。 */
export function errorResponse(error: unknown): Response {
  const apiError = normalizeError(error);
  if (apiError.code === 'INTERNAL') {
    console.error('[api] unhandled error', error);
  }
  return jsonResponse(
    makeApiErrorBody(apiError.code, apiError.message),
    apiError.status,
    apiError.headers,
  );
}

/** 读 JSON 请求体：要求 `application/json`，并给出可定位的 INVALID_INPUT。 */
export async function readJsonBody(request: Request): Promise<unknown> {
  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new ApiError('INVALID_INPUT', '请求体必须是 application/json');
  }
  const text = await request.text();
  if (text.trim() === '') {
    throw new ApiError('INVALID_INPUT', '请求体不能为空');
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ApiError('INVALID_INPUT', '请求体不是合法 JSON');
  }
}

/** 用 zod schema 校验任意值；失败时抛出 INVALID_INPUT。 */
export function parseWith<Schema extends ZodType>(
  schema: Schema,
  value: unknown,
): z.output<Schema> {
  const result = schema.safeParse(value);
  if (!result.success) {
    const first = result.error.issues[0];
    const path = first?.path.join('.') ?? '';
    const detail = first?.message ?? '格式不合法';
    throw new ApiError(
      'INVALID_INPUT',
      path === '' ? `请求参数不合法：${detail}` : `请求参数不合法：${path} ${detail}`,
    );
  }
  return result.data;
}

/** 幂等键长度上限，与领域层一致。 */
const MAX_IDEMPOTENCY_KEY_LENGTH = 200;

/**
 * 从 `Idempotency-Key` 头读幂等键。
 *
 * 只认请求头，不接受请求体字段：幂等是传输层语义，放进 body 会被
 * 「同一份 body 重放」之外的因素影响。缺少时按 `required` 决定是否报错。
 */
export function idempotencyKeyFromRequest(
  request: Request,
  options: { required: true },
): string;
export function idempotencyKeyFromRequest(
  request: Request,
  options: { required: false },
): string | null;
export function idempotencyKeyFromRequest(
  request: Request,
  options: { required: boolean },
): string | null {
  const raw = request.headers.get('idempotency-key');
  if (raw === null || raw.trim() === '') {
    if (options.required) {
      throw new ApiError('INVALID_INPUT', '缺少 Idempotency-Key 请求头');
    }
    return null;
  }
  const key = raw.trim();
  if (key.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    throw new ApiError(
      'INVALID_INPUT',
      `Idempotency-Key 长度不能超过 ${MAX_IDEMPOTENCY_KEY_LENGTH}`,
    );
  }
  return key;
}
