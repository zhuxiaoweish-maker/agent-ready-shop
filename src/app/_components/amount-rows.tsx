/**
 * 五段金额逐行（购物车页、收据、下单页共用）。
 *
 * 纯展示：金额行由视图模型的 `buildSummary()` 产好，这里只排版，不做任何
 * 金额运算；运费取 `-shipping`、折扣带负号、总价单独强调的规则都在
 * `buildSummary()` 里，两处页面不再各拼一份 JSX。
 *
 * `grand` 只控制总价的字号：`card` 用于核对/下单页，`receipt` 用于收据。
 * 组件无状态、不读时钟、不 import 服务端模块，Server Component 与客户端岛
 * 都可以直接渲染。
 */

import type { HandoffSummary } from '../_view-models/handoff';

export interface AmountRowsProps {
  summary: HandoffSummary;
  grand?: 'card' | 'receipt';
}

export function AmountRows({ summary, grand = 'card' }: AmountRowsProps) {
  const total = summary.lines.find((line) => line.id === 'total');
  if (total === undefined) return null;

  return (
    <>
      <dl className="mt-2.5">
        {summary.lines
          .filter((line) => line.id !== 'total')
          .map((line) => (
            <div
              key={line.id}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3.5 py-2 text-note-lg leading-normal"
            >
              <dt className="min-w-0 text-cocoa">
                {line.label}
                {line.note !== null ? (
                  <span className="mt-px block text-meta leading-[1.5] text-mut">
                    {line.note}
                  </span>
                ) : null}
              </dt>
              <dd
                className={
                  line.emphasis === 'discount'
                    ? 'text-right font-semibold whitespace-nowrap tabular-nums text-save'
                    : 'text-right whitespace-nowrap tabular-nums text-brown-ink'
                }
              >
                {line.valueLabel}
              </dd>
            </div>
          ))}
      </dl>

      <div className="mt-2 flex items-baseline justify-between gap-3 border-t border-dotted border-dot pt-3.5">
        <span className="text-base font-bold tracking-[0.02em] text-brown-ink">
          {total.label}
        </span>
        <strong
          className={
            grand === 'card'
              ? 'text-display leading-[1.1] font-bold whitespace-nowrap tabular-nums text-brown-ink'
              : 'text-title leading-[1.1] font-bold whitespace-nowrap tabular-nums text-brown-ink'
          }
        >
          {total.valueLabel}
        </strong>
      </div>
    </>
  );
}
