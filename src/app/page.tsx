import type { Metadata } from 'next';
import { getAvailability } from '../server/availability';
import { searchProducts } from '../server/catalog';
import { createServerDeps } from '../server/deps';
import { ProductCard } from './_components/product-card';
import { SearchIcon } from './_components/icons';
import { StoreShell } from './_components/store-shell';
import {
  buildCatalogView,
  CATALOG_COPY,
  HOME_CATALOG_LIMIT,
} from './_view-models/catalog';

/**
 * 商品列表页 `/`。
 *
 * 三步：取数据（server 用例）→ 视图模型（纯函数）→ JSX。
 * 页面本身不做状态判定、不排序、不算金额、不写死文案。
 *
 * `force-dynamic` 是硬要求：worktree 与 CI 里没有 `data/dev.db`，页面读库，
 * 不能在建置阶段被预渲染。读库失败也不在 build 里发生——只有真实请求才查库。
 */
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: `${CATALOG_COPY.title}｜SHEPHERD`,
};

interface CatalogPageProps {
  /** Next 16：searchParams 是 Promise。关键词只从 URL 来，页面不维护第二份状态。 */
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function firstValue(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? '';
  return value ?? '';
}

export default async function CatalogPage({ searchParams }: CatalogPageProps) {
  const params = await searchParams;
  const query = firstValue(params.q);

  // 商品与可售量共用同一个快照时刻：页面只显示一次 as_of，不读两次时钟。
  const now = new Date();
  const deps = createServerDeps({ now: () => now });

  // 首页显式传受控上限（200），否则会掉进搜索的默认 50 件；不新增分页 UI。
  const products = await searchProducts(deps, {
    q: query,
    limit: HOME_CATALOG_LIMIT,
  });
  const availability = await getAvailability(
    deps,
    products.items.map((product) => product.id),
  );

  const view = buildCatalogView({
    products: products.items,
    total: products.total,
    availability: availability.items,
    asOf: products.as_of,
    query,
  });

  return (
    <StoreShell announce={view.announce}>
      <div className="mb-4.5 flex items-center justify-between gap-3">
        <h1 className="text-title-lg font-bold tracking-[0.03em] text-brown-ink">
          {view.title}
        </h1>
        <p className="text-note whitespace-nowrap text-mut">{view.countLabel}</p>
      </div>

      {/* 纯 HTML GET 表单：关键词进 URL，刷新、回退、分享都保持。 */}
      <form
        id={view.search.anchorId}
        role="search"
        action={view.search.action}
        method="get"
        className="mb-4"
      >
        <label htmlFor="catalog-search" className="sr-only">
          {view.search.label}
        </label>
        <div className="relative max-w-[440px]">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-[13px] -translate-y-1/2 text-mut" />
          <input
            id="catalog-search"
            type="text"
            name={view.search.paramName}
            defaultValue={view.search.value}
            placeholder={view.search.placeholder}
            autoComplete="off"
            className="h-tap w-full rounded-ds border border-edge bg-card pr-3.5 pl-[38px] text-copy text-brown-ink transition-colors placeholder:text-mut focus-visible:border-brand-orange focus-visible:outline-none"
          />
        </div>
      </form>

      {view.items.length > 0 ? (
        <ul className="grid grid-cols-2 gap-grid md:grid-cols-3 md:gap-grid-md lg:grid-cols-4 lg:gap-grid-lg">
          {view.items.map((item) => (
            <li key={item.id} className="min-w-0">
              <ProductCard product={item} />
            </li>
          ))}
        </ul>
      ) : (
        <div className="px-2 py-14 text-center">
          <p className="text-copy text-body">
            {view.empty.message}
            {view.empty.clear !== null ? (
              <>
                <span aria-hidden="true" className="mx-1 text-mut">
                  ・
                </span>
                <a
                  href={view.empty.clear.href}
                  className="inline-flex min-h-tap items-center text-note-lg font-semibold text-cocoa underline decoration-1 underline-offset-4 transition-colors hover:text-brown-ink"
                >
                  {view.empty.clear.label}
                </a>
              </>
            ) : null}
          </p>
        </div>
      )}

      <p className="mt-7 border-t border-dotted border-dot pt-3.5 text-right text-meta text-mut">
        {view.snapshot.label}{' '}
        <time dateTime={view.snapshot.asOf}>{view.snapshot.timeLabel}</time>
      </p>
    </StoreShell>
  );
}
