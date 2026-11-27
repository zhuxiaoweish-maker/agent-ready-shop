/** 交接页 / 收据 / 下单页共用的五段金额与报价有效期（纯函数）。
 *
 * 边界：不读时钟（`now` 由调用方传入）、零金额运算（字段只从 Quote 或
 * Order.pricing 快照取，运费取 `-shipping`、折扣加负号、格式化只走
 * `formatTWD`）、免运门槛从定价常量派生而不是复制定价数字。
 */

import type { QuoteDto } from '../../contracts/quote';
import { PRICING_THRESHOLDS } from '../../domain/pricing';
import { formatTWD } from '../../lib/money';
import { HANDOFF_COPY } from './handoff-copy';
import { taipeiClock } from './time';

export type HandoffAmountLineId =
  | 'subtotal'
  | 'threshold_discount'
  | 'shipping'
  | 'agent_discount'
  | 'total';

export interface HandoffAmountLine {
  id: HandoffAmountLineId;
  label: string;
  /** 已带好符号并格式化：折扣是 -NT$100，运费是 NT$100。 */
  valueLabel: string;
  /** 折扣金额用红（设计合约：红只给折扣金额）；总价另行强调。 */
  emphasis: 'none' | 'discount';
  /** 行下的补充说明：免運門檻 / AI 折套用說明。 */
  note: string | null;
}

export interface HandoffSummary {
  title: string;
  lines: HandoffAmountLine[];
}

export interface HandoffValidity {
  /** 「報價有效至 12:39（剩 28 分）」。 */
  label: string;
  /** 原始 ISO 时刻，给 `<time dateTime>` 用。 */
  expiresAt: string;
}

/** 同时具备五段金额字段的两种快照：Quote 与 Order.pricing。 */
interface AmountFields {
  subtotal: number;
  threshold_discount: number;
  shipping: number;
  agent_discount: number;
  total: number;
}

/** 折扣展示「负号 + 绝对值」；0 仍然显示 NT$0（不出现 -NT$0）。 */
function discountLabel(amount: number): string {
  return amount === 0 ? formatTWD(0) : formatTWD(-amount);
}

/** 运费展示取 -shipping：-100 → NT$100；0 → NT$0。 */
function shippingLabel(shipping: number): string {
  return formatTWD(shipping === 0 ? 0 : -shipping);
}

/**
 * 免运状态：只从快照字段读，门槛从定价常量派生。
 * 不自己算「還差 NT$X」（那需要金额减法，且属于定价层的表述）。
 */
function freeShippingNote(fields: AmountFields): string | null {
  if (fields.subtotal === 0) return null;
  const threshold = formatTWD(PRICING_THRESHOLDS.freeShippingThresholdTwd);
  if (fields.shipping === 0) {
    return HANDOFF_COPY.freeShippingReached(threshold);
  }
  return HANDOFF_COPY.freeShippingMissing(threshold, shippingLabel(fields.shipping));
}

/**
 * 五段金额逐行。字段只从传入的快照取，不做任何加减乘除；
 * 折扣行编号决定是否渲染成红色。
 *
 * 导出给下单页复用：五段金额的符号与格式只该有一份实现，
 * 两个页面不能各自拼一遍（`formatTWD` 之外不再有第二个格式化路径）。
 */
export function buildSummary(fields: AmountFields, title: string): HandoffSummary {
  return {
    title,
    lines: [
      {
        id: 'subtotal',
        label: HANDOFF_COPY.amountLabels.subtotal,
        valueLabel: formatTWD(fields.subtotal),
        emphasis: 'none',
        note: null,
      },
      {
        id: 'threshold_discount',
        label: HANDOFF_COPY.amountLabels.thresholdDiscount,
        valueLabel: discountLabel(fields.threshold_discount),
        // 0 元折扣不标红：红色只给真正发生的折扣金额。
        emphasis: fields.threshold_discount === 0 ? 'none' : 'discount',
        note: null,
      },
      {
        id: 'shipping',
        label: HANDOFF_COPY.amountLabels.shipping,
        valueLabel: shippingLabel(fields.shipping),
        emphasis: 'none',
        note: freeShippingNote(fields),
      },
      {
        id: 'agent_discount',
        label: HANDOFF_COPY.amountLabels.agentDiscount,
        valueLabel: discountLabel(fields.agent_discount),
        emphasis: fields.agent_discount === 0 ? 'none' : 'discount',
        note: HANDOFF_COPY.agentDiscountNote,
      },
      {
        id: 'total',
        label: HANDOFF_COPY.amountLabels.total,
        valueLabel: formatTWD(fields.total),
        emphasis: 'none',
        note: null,
      },
    ],
  };
}

/** 报价有效期文案（下单页复用；`now` 由调用方传入，不读时钟）。 */
export function buildValidity(quote: QuoteDto, now: Date): HandoffValidity {
  const expiresAt = new Date(quote.expires_at);
  const clock = taipeiClock(expiresAt);
  if (clock === null) {
    return { label: HANDOFF_COPY.validityUnknown, expiresAt: quote.expires_at };
  }
  // 剩余分钟是展示信息，不是过期判定：页面不因为 0/负数改文案为「已过期」。
  const remainingMinutes = Math.floor(
    (expiresAt.getTime() - now.getTime()) / 60_000,
  );
  return {
    label: HANDOFF_COPY.validity(
      clock,
      remainingMinutes < 0 ? null : remainingMinutes,
    ),
    expiresAt: quote.expires_at,
  };
}
