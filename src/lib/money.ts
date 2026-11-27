/**
 * 整数金额工具。
 *
 * 本店以 TWD 整数元计价，金额不允许出现小数。这里不提供任何浮点运算：
 * 百分比折算用 BigInt 做精确整除，格式化只负责千分位与货币前缀。
 */

/** 断言 value 是安全整数（Number.isSafeInteger）。 */
export function assertSafeInteger(value: number, label = 'value'): void {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${label} 必须是安全整数，收到 ${String(value)}`);
  }
}

/** 断言 value 是 >= 0 的安全整数（金额、数量等）。 */
export function assertNonNegativeSafeInteger(value: number, label = 'value'): void {
  assertSafeInteger(value, label);
  if (value < 0) {
    throw new RangeError(`${label} 必须 >= 0，收到 ${value}`);
  }
}

/** 断言 value 是 > 0 的安全整数（数量、除数等）。 */
export function assertPositiveSafeInteger(value: number, label = 'value'): void {
  assertSafeInteger(value, label);
  if (value <= 0) {
    throw new RangeError(`${label} 必须 > 0，收到 ${value}`);
  }
}

/**
 * 精确计算 floor(value × numerator / denominator)，全程使用 BigInt。
 *
 * 定价管线只允许在 AI 95 折这一步取整，其它步骤都不做除法。
 * 用 BigInt 而不是 `Math.floor(value * 95 / 100)`，是为了避免先产生浮点中间值。
 */
export function mulDivFloor(
  value: number,
  numerator: number,
  denominator: number,
): number {
  assertNonNegativeSafeInteger(value, 'value');
  assertNonNegativeSafeInteger(numerator, 'numerator');
  assertPositiveSafeInteger(denominator, 'denominator');

  const result = (BigInt(value) * BigInt(numerator)) / BigInt(denominator);
  const asNumber = Number(result);
  if (!Number.isSafeInteger(asNumber)) {
    throw new RangeError(`mulDivFloor 结果超出安全整数范围：${result.toString()}`);
  }
  return asNumber;
}

/**
 * 金额千分位格式化，例如 1089 → "1,089"，-100 → "-100"。
 * 只接受安全整数，避免把浮点金额悄悄格式化出去。
 */
export function formatAmount(amount: number): string {
  assertSafeInteger(amount, 'amount');
  const sign = amount < 0 ? '-' : '';
  const digits = String(Math.abs(amount));
  return `${sign}${digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
}

/**
 * TWD 货币格式化，例如 1089 → "NT$1,089"，-100 → "-NT$100"。
 *
 * 注意：定价结果里的 shipping 是负数记账（见 pricing.ts），
 * 展示运费时请先取 -shipping，不要把负号直接印成「運費 -NT$100」。
 */
export function formatTWD(amount: number): string {
  assertSafeInteger(amount, 'amount');
  const sign = amount < 0 ? '-' : '';
  return `${sign}NT$${formatAmount(Math.abs(amount))}`;
}
