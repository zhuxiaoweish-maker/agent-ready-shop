import { describe, expect, it } from 'vitest';
import { formatAmount, formatTWD, mulDivFloor } from './money';

describe('money：整数金额工具', () => {
  it('千分位格式化', () => {
    expect(formatAmount(0)).toBe('0');
    expect(formatAmount(989)).toBe('989');
    expect(formatAmount(1_089)).toBe('1,089');
    expect(formatAmount(1_234_567)).toBe('1,234,567');
    expect(formatAmount(-1_089)).toBe('-1,089');
  });

  it('TWD 货币格式化', () => {
    expect(formatTWD(0)).toBe('NT$0');
    expect(formatTWD(1_050)).toBe('NT$1,050');
    expect(formatTWD(-100)).toBe('-NT$100');
  });

  it('mulDivFloor 用整数除法精确向下取整', () => {
    expect(mulDivFloor(950, 95, 100)).toBe(902);
    expect(mulDivFloor(1_089, 95, 100)).toBe(1_034);
    expect(mulDivFloor(990, 95, 100)).toBe(940);
    expect(mulDivFloor(0, 95, 100)).toBe(0);
  });

  it('拒绝小数金额，避免浮点进入金额链', () => {
    expect(() => formatTWD(1.5)).toThrow(RangeError);
    expect(() => mulDivFloor(1.5, 95, 100)).toThrow(RangeError);
    expect(() => mulDivFloor(100, 95, 0)).toThrow(RangeError);
  });
});
