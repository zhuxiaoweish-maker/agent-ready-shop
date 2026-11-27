/**
 * 统一错误信封解析（客户端岛共用）的单测。
 *
 * 只断言外部可观察行为：合法信封取出 code / message，形状不对时给 null
 * （调用方据此落到显式兜底文案），不抛错。
 */

import { describe, expect, it } from 'vitest';
import { errorCodeOf, parseApiError } from './api-error';

describe('parseApiError：统一错误信封', () => {
  it('合法信封取出 code 与 message', () => {
    expect(
      parseApiError({
        error: { code: 'RATE_LIMITED', message: '操作太频繁' },
      }),
    ).toEqual({ code: 'RATE_LIMITED', message: '操作太频繁' });
  });

  it('缺 message 时只保证 code；缺 code 时 code 为 null', () => {
    expect(parseApiError({ error: { code: 'WEB_ONLY' } })).toEqual({
      code: 'WEB_ONLY',
      message: null,
    });
    expect(parseApiError({ error: { message: '只说了一句话' } })).toEqual({
      code: null,
      message: '只说了一句话',
    });
  });

  it('形状不对（null / 数组 / 非对象 / 没有 error）一律返回 null，不抛错', () => {
    for (const payload of [null, undefined, 42, 'oops', [], {}, { error: null }]) {
      expect(parseApiError(payload)).toBeNull();
    }
  });

  it('errorCodeOf 是只要错误码的便捷入口', () => {
    expect(errorCodeOf({ error: { code: 'QUOTE_EXPIRED' } })).toBe(
      'QUOTE_EXPIRED',
    );
    expect(errorCodeOf({ error: [] })).toBeNull();
    expect(errorCodeOf(null)).toBeNull();
  });
});
