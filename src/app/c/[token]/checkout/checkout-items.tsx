/**
 * 下单页的商品明细（常显，不折叠 —— D-22）。
 *
 * 每行只有图、名称、规格、单价、数量；**没有行小计**（D-16：单价 × 数量是
 * 金额运算，Cart/Quote 契约里没有这个字段）。金额核对仍只由右侧五段金额行
 * 承担。
 *
 * 纯展示组件：数据全部来自 `CheckoutItemsViewModel`，这里不做任何状态判断、
 * 金额运算或图片 URL 派生。
 */

import type { CheckoutItemsViewModel } from '../../../_view-models/checkout';
import { ProductThumb } from './product-thumb';

export interface CheckoutItemsProps {
  items: CheckoutItemsViewModel;
}

export function CheckoutItems({ items }: CheckoutItemsProps) {
  return (
    <section
      aria-label={items.title}
      className="rounded-ds border border-line bg-card p-panel md:p-panel-lg"
    >
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <h2 className="text-copy font-semibold tracking-[0.02em] text-brown-ink">
          {items.title}
        </h2>
        <span className="whitespace-nowrap text-[12.5px] text-mut">
          {items.countLabel}
        </span>
      </div>

      <ul>
        {items.lines.map((item) => (
          <li
            key={item.productId}
            className="grid grid-cols-[64px_minmax(0,1fr)] items-start gap-x-3 gap-y-1 border-b border-dotted border-dot py-4 first:pt-2 last:border-b-0 last:pb-1 sm:grid-cols-[72px_minmax(0,1fr)_128px] sm:gap-x-4"
          >
            <ProductThumb
              imageUrl={item.imageUrl}
              label={item.thumbLabel !== '' ? item.thumbLabel : Array.from(item.name)[0] ?? ''}
              className="h-16 w-16 sm:h-[72px] sm:w-[72px]"
            />

            <span className="block min-w-0">
              <span className="block text-[15px] leading-[1.4] font-semibold text-brown-ink">
                {item.name}
              </span>
              {item.specLabel !== null ? (
                <span className="mt-0.5 line-clamp-2 text-note leading-[1.5] text-cocoa">
                  {item.specLabel}
                </span>
              ) : null}
            </span>

            <span className="col-start-2 mt-1.5 flex flex-wrap items-baseline gap-x-4 gap-y-1 sm:col-start-3 sm:mt-0 sm:flex-col sm:items-end sm:gap-y-1">
              <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
                <span className="text-label tracking-[0.04em] text-mut">
                  {items.columns.unitPrice}
                </span>
                <span className="text-copy text-brown-ink">
                  {item.unitPriceLabel}
                </span>
              </span>
              <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
                <span className="text-label tracking-[0.04em] text-mut">
                  {items.columns.quantity}
                </span>
                <span className="text-copy text-brown-ink">
                  {item.quantityLabel}
                </span>
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
