/**
 * REST 统一错误信封的客户端解析（纯函数，client-safe）。
 *
 * 四个客户端岛（加购 / 改车 / 成交 / 取消）都只关心一件事：从
 * `{ error: { code, message } }` 里拿到稳定的 `code`，再交给视图模型的
 * `xxxErrorMessage()` 映射成人话。信封形状不是契约时要静默退化成 `null`，
 * 让调用方落到显式兜底文案——绝不因为响应体脏了就渲染空串或抛错。
 *
 * 不 import 任何服务端模块、不读 `window`、不发请求；客户端组件与测试都能用。
 */

export interface ParsedApiError {
  /** 契约里的稳定错误码；信封不合法或缺字段时为 null。 */
  code: string | null;
  /** 服务端给人看的说明；不用于分支，缺字段时为 null。 */
  message: string | null;
}

/** 解析统一错误信封；形状不对时返回 null（不是抛错）。 */
export function parseApiError(payload: unknown): ParsedApiError | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const error = (payload as { error?: unknown }).error;
  if (typeof error !== 'object' || error === null) return null;

  const code = (error as { code?: unknown }).code;
  const message = (error as { message?: unknown }).message;
  return {
    code: typeof code === 'string' ? code : null,
    message: typeof message === 'string' ? message : null,
  };
}

/** 只要错误码的便捷入口；拿不到时返回 null。 */
export function errorCodeOf(payload: unknown): string | null {
  return parseApiError(payload)?.code ?? null;
}
