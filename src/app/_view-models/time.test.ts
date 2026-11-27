/**
 * 台北时间格式化的单测（目录 / 详情 / 交接三个视图模型共用的唯一实现）。
 *
 * 只断言格式化结果：时区换算、跨日、非法输入返回 null（调用方自行决定
 * 「不显示时间」），不涉及任何业务判断。
 */

import { describe, expect, it } from 'vitest';
import { taipeiClock, taipeiDate, taipeiMinuteParts } from './time';

describe('taipeiClock：HH:mm', () => {
  it('UTC 04:11 → 台北 12:11（24 小时制）', () => {
    expect(taipeiClock('2026-11-27T04:11:00.000Z')).toBe('12:11');
    expect(taipeiClock(new Date('2026-11-27T04:11:00.000Z'))).toBe('12:11');
  });

  it('非法时刻返回 null，不渲染 NaN / Invalid Date', () => {
    expect(taipeiClock('not-a-date')).toBeNull();
    expect(taipeiClock(new Date('invalid'))).toBeNull();
  });
});

describe('taipeiDate：YYYY-MM-DD', () => {
  it('按台北日历日切日：UTC 前一天 16:30 → 台北次日', () => {
    expect(taipeiDate('2026-11-17T16:30:00.000Z')).toBe('2026-11-18');
  });

  it('非法时刻返回 null', () => {
    expect(taipeiDate('oops')).toBeNull();
  });
});

describe('taipeiMinuteParts：月/日/时/分片段', () => {
  it('拆成两位数片段，供「11/28 20:00 開賣」这类组合文案使用', () => {
    expect(taipeiMinuteParts('2026-11-28T12:00:00.000Z')).toEqual({
      month: '11',
      day: '28',
      hour: '20',
      minute: '00',
    });
  });

  it('非法时刻返回 null', () => {
    expect(taipeiMinuteParts('')).toBeNull();
  });
});
