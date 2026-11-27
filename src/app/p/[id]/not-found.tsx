import {
  PRODUCT_DETAIL_COPY,
  PRODUCT_DETAIL_HREFS,
} from '../../_components/product-detail-copy';
import { StoreShell } from '../../_components/store-shell';
import { CATALOG_COPY } from '../../_view-models/catalog';

/**
 * 商品详情页的 404：商品不存在时的落地页（不是 500）。
 *
 * 复用默认店铺外壳：顾客还能从 header / footer / 「返回商品列表」回到列表，
 * 不走进死胡同。这一页不读库、不读时钟。
 */
export default function ProductNotFound() {
  const copy = PRODUCT_DETAIL_COPY.notFound;

  return (
    <StoreShell announce={CATALOG_COPY.announce}>
      <div className="mx-auto max-w-[520px] rounded-ds border border-line bg-card px-5 py-10 text-center">
        <h1 className="text-title-sm font-semibold text-brown-ink">{copy.title}</h1>
        <p className="mt-1.5 text-copy leading-[1.7] text-body">{copy.message}</p>
        <a
          href={PRODUCT_DETAIL_HREFS.catalog}
          className="mt-5 inline-flex h-tap items-center justify-center rounded-ds border border-edge bg-card px-6 text-copy font-semibold text-brown-ink transition-colors hover:border-cocoa"
        >
          {copy.back}
        </a>
      </div>
    </StoreShell>
  );
}
