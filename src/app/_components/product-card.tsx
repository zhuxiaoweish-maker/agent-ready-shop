import type { CatalogAvailabilityKind, CatalogItemViewModel } from '../_view-models/catalog';

/**
 * 商品卡：整张卡是一条链接（键盘可 Tab 进入详情），不只是标题可点。
 *
 * 视觉来自 v3 的 .product-card / .p-thumb / .p-badge / .p-body：
 * 直角色块缩略位（固定 1:1，避免图片加载时跳版）、左上品牌、名称、价格、
 * 三态中「已售完 / 尚未開賣」在图区右上角加角标，可買不角标。
 *
 * 三态的文案与角标全部来自视图模型；这里只做样式映射，不重新判定状态。
 */
const BADGE_CLASS: Record<Exclude<CatalogAvailabilityKind, 'on_sale'>, string> = {
  sold_out: 'bg-badge-neutral leading-[22px] text-body',
  upcoming: 'border border-edge-strong leading-[20px] text-cocoa',
};

export function ProductCard({ product }: { product: CatalogItemViewModel }) {
  const { status } = product;

  return (
    <a
      href={product.href}
      className="flex h-full flex-col overflow-hidden rounded-ds border border-line bg-card transition-colors hover:border-card-hover"
    >
      <span className="relative grid aspect-square w-full place-items-center overflow-hidden border-b border-brown-ink/[0.06] bg-tile">
        {product.imageUrl !== null ? (
          <img
            src={product.imageUrl}
            alt=""
            referrerPolicy="no-referrer"
            loading="lazy"
            decoding="async"
            className="absolute inset-0 h-full w-full object-cover"
          />
        ) : (
          <span
            aria-hidden="true"
            className="text-note tracking-[0.08em] text-brown-ink"
          >
            {product.thumbLabel}
          </span>
        )}
        {status.badge !== null && status.kind !== 'on_sale' ? (
          <span
            className={`absolute top-2 right-2 h-[22px] rounded-ds px-2 text-label font-semibold tracking-[0.02em] ${BADGE_CLASS[status.kind]}`}
          >
            {status.badge}
          </span>
        ) : null}
      </span>

      <span className="flex min-w-0 flex-col gap-0.5 px-3 pt-2.5 pb-3">
        <span className="text-micro font-semibold tracking-[0.1em] text-mut">
          {product.brand}
        </span>
        <span className="text-copy-lg leading-[1.45] font-medium tracking-[0.01em] text-brown-ink">
          {product.name}
        </span>
        <span className="mt-0.5 text-copy-lg font-semibold tabular-nums text-brown-ink">
          {product.priceLabel}
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-x-1.5 text-meta text-mut">
          <span>{status.label}</span>
          {status.saleStartsAtLabel !== null ? (
            <>
              <span aria-hidden="true">・</span>
              <span>{status.saleStartsAtLabel}</span>
            </>
          ) : null}
        </span>
      </span>
    </a>
  );
}
