import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PRODUCT_DETAIL_COPY } from '../../_components/product-detail-copy';
import { StoreShell } from '../../_components/store-shell';
import type { ProductReviewViewModel } from '../../_view-models/product-detail';
import { buildProductDetailView } from '../../_view-models/product-detail';
import { getAvailability } from '../../../server/availability';
import { getProductById, getProductReviews } from '../../../server/catalog';
import { createServerDeps } from '../../../server/deps';
import { normalizeError } from '../../../server/errors';
import { AddToCart } from './add-to-cart';

/**
 * 商品详情页 `/p/[id]`。
 *
 * 三步：取数据（server 用例）→ 视图模型（纯函数）→ JSX。页面本身不做可售
 * 判定、不算金额、不写死文案；唯一的交互是客户端岛 `AddToCart`。
 *
 * 商品不存在 → `notFound()`，渲染同目录的 `not-found.tsx`（404，不是 500）。
 *
 * `force-dynamic` 是硬要求：worktree 与 CI 里没有 seed 数据，页面读库，不能
 * 在建置阶段被预渲染。
 */
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const metadata: Metadata = {
  title: PRODUCT_DETAIL_COPY.metaTitle,
};

interface ProductDetailPageProps {
  /** Next 16：params 是 Promise。 */
  params: Promise<{ id: string }>;
}

export default async function ProductDetailPage({ params }: ProductDetailPageProps) {
  const { id } = await params;

  // 只读一次时钟：可售量与 as_of 共用同一个快照时刻。
  const now = new Date();
  const deps = createServerDeps({ now: () => now });

  let product;
  try {
    product = await getProductById(deps, id);
  } catch (error) {
    // 商品不存在是 404 页面，不是 500；其余错误照常抛给错误边界。
    if (normalizeError(error).code === 'PRODUCT_NOT_FOUND') notFound();
    throw error;
  }

  const [availability, reviews] = await Promise.all([
    getAvailability(deps, [product.id]),
    getProductReviews(deps, product.id),
  ]);

  const view = buildProductDetailView({
    product,
    availability: availability.items[0],
    reviews: reviews.items,
    asOf: availability.as_of,
  });

  const { buy } = view;

  return (
    <StoreShell announce={view.announce}>
      <nav
        aria-label={PRODUCT_DETAIL_COPY.breadcrumbAriaLabel}
        className="mb-4 flex flex-wrap items-center gap-2 text-note text-mut"
      >
        <a
          href={view.back.href}
          className="inline-flex min-h-8 items-center text-cocoa underline decoration-1 underline-offset-4 transition-colors hover:text-brown-ink"
        >
          {view.back.label}
        </a>
        <span aria-hidden="true" className="text-edge-strong">
          {PRODUCT_DETAIL_COPY.breadcrumbSeparator}
        </span>
        <span className="min-w-0 truncate">{view.product.name}</span>
      </nav>

      <div className="grid grid-cols-1 gap-grid md:gap-6 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-start lg:gap-12">
        {/* 商品图位：有图时填满既有 1:1 图位，无图时保留类目占位块。 */}
        <div className="relative grid aspect-square w-full place-items-center overflow-hidden rounded-ds border border-line bg-tile">
          {view.product.imageUrl !== null ? (
            <img
              src={view.product.imageUrl}
              alt=""
              referrerPolicy="no-referrer"
              loading="lazy"
              decoding="async"
              className="absolute inset-0 h-full w-full object-cover"
            />
          ) : (
            <span className="text-title tracking-[0.12em] text-brown-ink">
              {view.product.thumbLabel}
            </span>
          )}
        </div>

        <div className="min-w-0">
          <p className="text-label font-semibold tracking-[0.14em] text-mut">
            {view.product.brand}
            <span aria-hidden="true">・</span>
            {view.product.category}
          </p>
          <h1 className="mt-1 text-display leading-[1.35] font-bold tracking-[0.02em] text-brown-ink">
            {view.product.name}
          </h1>

          <div className="mt-3 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <strong className="text-display leading-none font-bold tabular-nums text-brown-ink">
              {view.product.priceLabel}
            </strong>
            <span className="text-meta text-mut">{view.product.priceNote}</span>
          </div>

          {view.product.specs.length > 0 ? (
            <dl className="mt-4.5 border-t border-dotted border-dot">
              {view.product.specs.map((row) => (
                <div
                  key={row.label}
                  className="grid grid-cols-[88px_minmax(0,1fr)] gap-3 border-b border-dotted border-dot py-2.5 text-note-lg"
                >
                  <dt className="text-mut">{row.label}</dt>
                  <dd className="text-cocoa">{row.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}

          <p className="mt-3.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-note text-mut">
            <strong className="font-semibold text-brown-ink">{view.stock.label}</strong>
            <span aria-hidden="true">・</span>
            <span>
              {view.stock.snapshotLabel}{' '}
              <time dateTime={view.stock.asOf}>{view.stock.timeLabel}</time>
            </span>
          </p>

          <AddToCart
            productId={view.product.id}
            maxQuantity={buy.kind === 'available' ? buy.maxQuantity : 0}
            unavailableLabel={buy.kind === 'unavailable' ? buy.label : null}
            unavailableReason={buy.kind === 'unavailable' ? buy.reasonText : null}
            quantityLimitNote={buy.kind === 'available' ? buy.quantityLimitNote : null}
          />

          <section
            aria-labelledby="product-description"
            className="mt-10 border-t border-dotted border-dot pt-6"
          >
            <h2
              id="product-description"
              className="text-title-sm font-bold tracking-[0.02em] text-brown-ink"
            >
              {PRODUCT_DETAIL_COPY.descriptionTitle}
            </h2>
            <p className="mt-2.5 max-w-[68ch] text-copy-lg leading-[1.85] text-cocoa">
              {view.product.description}
            </p>
          </section>
        </div>
      </div>

      <section
        aria-labelledby="product-reviews"
        className="mt-10 border-t border-dotted border-dot pt-6"
      >
        <h2
          id="product-reviews"
          className="text-title-sm font-bold tracking-[0.02em] text-brown-ink"
        >
          {view.reviews.title}
        </h2>

        <div className="mt-4.5 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] lg:gap-10">
          <div>
            {view.reviews.rating !== null ? (
              <>
                <p className="text-meta font-bold tracking-[0.08em] text-mut">
                  {view.reviews.rating.averageTitle}
                </p>
                <p className="mt-1 text-display leading-[1.1] font-bold tracking-[-0.01em] tabular-nums text-brown-ink">
                  {view.reviews.rating.averageLabel}
                </p>
                <p className="mt-0.5 text-note text-mut">
                  {view.reviews.rating.countLabel}
                </p>
              </>
            ) : (
              <p className="text-copy text-cocoa">{view.reviews.emptyLabel}</p>
            )}
          </div>

          <div>
            {view.reviews.visible.length > 0 ? (
              <ul>
                {view.reviews.visible.map((item) => (
                  <ReviewCard key={item.id} review={item} />
                ))}
              </ul>
            ) : null}

            {/* 纯展示折叠：原生 <details>，不改变接口全量返回（D-07）。 */}
            {view.reviews.folded !== null ? (
              <details className="mt-2.5">
                <summary className="inline-flex min-h-tap cursor-pointer items-center text-note-lg font-semibold text-cocoa underline decoration-1 underline-offset-4 transition-colors hover:text-brown-ink">
                  {view.reviews.folded.label}
                </summary>
                <ul className="mt-1">
                  {view.reviews.folded.items.map((item) => (
                    <ReviewCard key={item.id} review={item} />
                  ))}
                </ul>
              </details>
            ) : null}
          </div>
        </div>
      </section>
    </StoreShell>
  );
}

function ReviewCard({ review }: { review: ProductReviewViewModel }) {
  return (
    <li className="border-b border-dotted border-dot py-3.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-copy font-semibold text-brown-ink">{review.author}</span>
        <time dateTime={review.createdAt} className="shrink-0 text-meta text-mut">
          {review.dateLabel}
        </time>
      </div>
      <p className="mt-0.5 text-meta tracking-[0.16em] text-cocoa">
        <span aria-hidden="true">{review.stars}</span>
        <span className="sr-only">{review.ratingLabel}</span>
      </p>
      <p className="mt-1.5 text-copy leading-[1.7] text-cocoa">{review.content}</p>
    </li>
  );
}
