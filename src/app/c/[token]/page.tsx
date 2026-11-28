import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import type {
  HandoffEmptyState,
  HandoffPageState,
  HandoffReviewState,
  HandoffVoidState,
} from '../../_view-models/handoff';
import {
  buildHandoffView,
  cartHref,
  HANDOFF_COPY,
  receiptHref,
} from '../../_view-models/handoff';
import { totalCartUnits } from '../../_view-models/cart-count';
import type { HeaderCartSummary } from '../../_view-models/header-cart';
import { AmountRows } from '../../_components/amount-rows';
import { StoreShell } from '../../_components/store-shell';
import { getAvailability } from '../../../server/availability';
import { cartEditorBounds } from '../../../server/cart-editor-bounds';
import { getHandoffPreview } from '../../../server/carts';
import { getProductsByIds } from '../../../server/catalog';
import { createServerDeps } from '../../../server/deps';
import { isApiError } from '../../../server/errors';
import { CartEditor } from './cart-editor';

/**
 * 购物车页 `/c/<token>`：Handoff Link 的落地页，只渲染购物车三态
 * （可核对 / 空车 / 已作废）。
 *
 * 三步：取数据（`getHandoffPreview` + `getAvailability`，不经自己的 REST）→
 * 视图模型（纯函数）→ JSX。页面不做状态判定、不算金额、不写死文案。
 *
 * 拆页（D-28 / spec 0008）：成交后不再在这条 URL 上原地变收据，而是 3xx 到
 * `/c/<token>/receipt`；取完预览、看到 `order !== null` 就 `redirect()`，不再
 * 为已成交的车查目录 / 库存。链接承诺（ADR 0003）不变：token 不存在才 404，
 * 车存在但空 / 已作废 / 已成交都照常打开，成交后由收据页承接。
 *
 * `force-dynamic` 是硬要求：worktree 与 CI 里没有 seed 数据，页面读库，
 * 不能在建置阶段被预渲染。
 *
 * 只有 review 态挂一个客户端岛（`CartEditor`）：数量 −/+、移除、重新报价
 * 提示。写路径是既有的 `PATCH /api/carts/[id]`（绝对清单、web-only），
 * 成功后 `router.refresh()` 从服务端拿新报价；页面本身仍零金额运算。
 *
 * 收据（含 `CancelOrder` 岛）在独立的 `/c/<token>/receipt` 页面；安全响应头
 * （noindex / no-referrer / no-store）在 `next.config.ts` 里按 `/c/:path*`
 * 统一设置，`/checkout` 与 `/receipt` 子路由一并覆盖。
 */
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const metadata: Metadata = {
  title: HANDOFF_COPY.metaTitle,
  robots: { index: false, follow: false },
};

interface HandoffPageProps {
  /** Next 16：params 是 Promise。 */
  params: Promise<{ token: string }>;
}

export default async function HandoffPage({ params }: HandoffPageProps) {
  const { token } = await params;

  // 页面只读一次时钟：报价剩余分钟、as_of 与数据库写入共用同一个时刻。
  const now = new Date();
  const deps = createServerDeps({ now: () => now });

  let preview;
  try {
    preview = await getHandoffPreview(deps, token);
  } catch (error) {
    // token 不存在才是 404；车已作废 / 空 / 已成交都不 404（ADR 0003）。
    if (isApiError(error) && error.code === 'CART_NOT_FOUND') notFound();
    throw error;
  }

  // 成交后不再在购物车 URL 上渲染收据：3xx 到独立收据页（D-28）。放在目录 /
  // 库存查询之前，已成交的车不需要为购物车页多做两次查询。
  if (preview.order !== null) redirect(receiptHref(token));

  const productIds = preview.cart.items.map((item) => item.product_id);
  const products = await getProductsByIds(deps, productIds);

  // 每行可改到的上限由 server 的纯函数算（唯一实现）；页面不自己算库存。
  const availability = await getAvailability(deps, productIds);
  const editorBounds = cartEditorBounds({
    cart: preview.cart,
    products,
    availability: availability.items,
  });

  const view = buildHandoffView({
    token,
    preview,
    products,
    availability: availability.items,
    editorBounds,
    now,
  });

  // 頁頭購物車（spec 0005）：三態都指向同一條交接連結；件數與頁面「共 N 件」
  // 同源（D-25 修訂：總件數 Σ quantity；review = 車的數量合計、空車 / 作廢 = 0）。
  // receipt 分支不可達（成交後上面的 redirect 已離開本頁），保留只為型別窮盡性。
  const headerCart = headerCartFor(view, token);

  switch (view.kind) {
    case 'receipt':
      // 防禦性、不可達：成交後已在上面 redirect 到收據頁（D-28）。
      redirect(receiptHref(token));
    case 'review':
      return <ReviewPage view={view} headerCart={headerCart} />;
    case 'empty_cart':
    case 'void':
      return <NoticePage view={view} headerCart={headerCart} />;
  }
}

function headerCartFor(
  view: HandoffPageState,
  token: string,
): HeaderCartSummary {
  switch (view.kind) {
    case 'review':
    case 'receipt':
      return { href: cartHref(token), count: totalCartUnits(view.items) };
    case 'empty_cart':
    case 'void':
      // 空車不可點、無角標（原型 §04 B1）；仍保留連結資料，未來若要開放
      // 空車頁可只改渲染規則。
      return { href: cartHref(token), count: 0 };
  }
}

// ── 可核对态（review） ────────────────────────────────────────────────

function ReviewPage({
  view,
  headerCart,
}: {
  view: HandoffReviewState;
  headerCart: HeaderCartSummary;
}) {
  return (
    <StoreShell
      variant="document"
      announce={view.announce}
      headerCart={headerCart}
    >
      <div className="mb-4.5 flex items-baseline justify-between gap-3">
        <h1 className="text-title-lg font-bold tracking-[0.03em] text-brown-ink">
          {view.title}
        </h1>
        <p className="text-note whitespace-nowrap text-mut">{view.countLabel}</p>
      </div>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,8fr)_minmax(0,4fr)] lg:gap-6">
        <section
          className="rounded-ds border border-line bg-card"
          aria-label={view.itemsTitle}
        >
          <div className="hidden grid-cols-[72px_minmax(0,1fr)_96px_112px_48px] items-center gap-x-3.5 border-b border-dotted border-dot px-panel-lg pt-3 pb-2.5 text-meta tracking-[0.04em] text-mut md:grid">
            <span className="col-span-2">{view.itemColumns.product}</span>
            <span className="text-right">{view.itemColumns.unitPrice}</span>
            <span className="text-center">{view.itemColumns.quantity}</span>
            <span aria-hidden="true" />
          </div>

          {/* 数量 −/+、移除与重新报价提示都在这个客户端岛里；写路径仍是 PATCH。 */}
          <CartEditor cartId={view.cartId} items={view.items} />
        </section>

        <aside
          className="min-w-0 lg:sticky lg:top-6"
          aria-label={view.summary.title}
        >
          <section className="rounded-ds border border-line bg-card p-panel md:p-panel-lg">
            <h2 className="text-title-sm font-semibold tracking-[0.04em] text-brown-ink">
              {view.summary.title}
            </h2>
            <AmountRows summary={view.summary} />
            <div className="mt-3.5">
              <a
                href={view.cta.href}
                className="flex h-cta items-center justify-center rounded-ds bg-brand-orange text-copy font-semibold text-white transition-colors hover:bg-brand-orange-hover"
                data-on-brand-orange=""
              >
                {view.cta.label}
              </a>
              <p className="mt-2 text-center text-meta text-mut">{view.ctaNote}</p>
            </div>
          </section>
        </aside>
      </div>

      {/* 手机固定条会盖住页尾，留出与固定条等高的空白。 */}
      <div aria-hidden="true" className="h-[72px] md:hidden" />

      <div className="fixed inset-x-0 bottom-0 z-50 flex h-16 items-center justify-between gap-3.5 border-t border-line bg-card px-page-x pb-[env(safe-area-inset-bottom)] md:hidden">
        <span className="flex min-w-0 flex-col leading-[1.15]">
          <span className="text-label tracking-[0.02em] text-mut">
            {view.mobileBar.label}
          </span>
          <strong className="mt-px text-title font-bold tracking-[-0.01em] whitespace-nowrap tabular-nums text-brown-ink">
            {view.mobileBar.totalLabel}
          </strong>
        </span>
        <a
          href={view.mobileBar.cta.href}
          className="flex h-tap w-[140px] shrink-0 items-center justify-center rounded-ds bg-brand-orange text-copy font-semibold text-white transition-colors hover:bg-brand-orange-hover"
          data-on-brand-orange=""
        >
          {view.mobileBar.cta.label}
        </a>
      </div>
    </StoreShell>
  );
}

// ── 空车 / 已作废 ─────────────────────────────────────────────────────

function NoticePage({
  view,
  headerCart,
}: {
  view: HandoffEmptyState | HandoffVoidState;
  headerCart: HeaderCartSummary;
}) {
  const isVoid = view.kind === 'void';

  return (
    <StoreShell variant="document" announce={null} headerCart={headerCart}>
      <div
        className={
          isVoid
            ? 'mx-auto max-w-[520px] rounded-ds border border-line bg-pink-white px-5 py-10 text-center'
            : 'mx-auto max-w-[520px] rounded-ds border border-dashed border-edge-strong bg-card px-5 py-10 text-center'
        }
      >
        {/* 空车/已作废没有商品区，说明本身就是这一页的主标题。 */}
        <h1 className="text-title-sm font-semibold text-brown-ink">{view.notice.title}</h1>
        <p className="mt-1.5 text-copy leading-[1.7] text-body">
          {view.notice.message}
        </p>
        <a
          href={view.notice.action.href}
          className="mt-5 inline-flex h-tap items-center justify-center rounded-ds border border-edge bg-card px-6 text-copy font-semibold text-brown-ink transition-colors hover:border-cocoa"
        >
          {view.notice.action.label}
        </a>
      </div>
    </StoreShell>
  );
}
