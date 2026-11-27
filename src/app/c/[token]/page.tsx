import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import type {
  HandoffEmptyState,
  HandoffReceiptState,
  HandoffReviewState,
  HandoffSummary,
  HandoffVoidState,
} from '../../_view-models/handoff';
import { buildHandoffView, HANDOFF_COPY } from '../../_view-models/handoff';
import { StoreShell } from '../../_components/store-shell';
import { getHandoffPreview } from '../../../server/carts';
import { getProductsByIds } from '../../../server/catalog';
import { createServerDeps } from '../../../server/deps';
import { isApiError } from '../../../server/errors';

/**
 * 购物车页 `/c/<token>`：Handoff Link 的落地页，四态共用这一个 URL。
 *
 * 三步：取数据（`getHandoffPreview` 应用服务，不经自己的 REST）→ 视图模型
 * （纯函数）→ JSX。页面不做状态判定、不算金额、不写死文案。
 *
 * 链接承诺（ADR 0003）：token 不存在才 404；车存在但空 / 已作废 / 已成交都
 * 照常打开 —— 成交后同一条 URL 变成收据。
 *
 * `force-dynamic` 是硬要求：worktree 与 CI 里没有 seed 数据，页面读库，
 * 不能在建置阶段被预渲染。
 *
 * 本期零客户端组件：数量编辑属于后续 ticket，本页纯服务端渲染。
 * 安全响应头（noindex / no-referrer / no-store）在 `next.config.ts` 里按
 * `/c/:path*` 统一设置，未来的 `/checkout` 子路由一并覆盖。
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

  const products = await getProductsByIds(
    deps,
    preview.cart.items.map((item) => item.product_id),
  );

  const view = buildHandoffView({ token, preview, products, now });

  switch (view.kind) {
    case 'receipt':
      return <ReceiptPage view={view} />;
    case 'review':
      return <ReviewPage view={view} />;
    case 'empty_cart':
    case 'void':
      return <NoticePage view={view} />;
  }
}

// ── 可核对态（review） ────────────────────────────────────────────────

function ReviewPage({ view }: { view: HandoffReviewState }) {
  return (
    <StoreShell variant="document" announce={view.announce}>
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
          <div className="hidden grid-cols-[72px_minmax(0,1fr)_112px_96px] items-center gap-x-3.5 border-b border-dotted border-dot px-panel-lg pt-3 pb-2.5 text-meta tracking-[0.04em] text-mut md:grid">
            <span className="col-span-2">{view.itemColumns.product}</span>
            <span className="text-right">{view.itemColumns.unitPrice}</span>
            <span className="text-center">{view.itemColumns.quantity}</span>
          </div>

          <ul className="px-panel md:px-panel-lg">
            {view.items.map((item) => (
              <li
                key={item.productId}
                className="grid grid-cols-[64px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 border-t border-dotted border-dot py-4 first:border-t-0 md:grid-cols-[72px_minmax(0,1fr)_112px_96px] md:gap-x-3.5 md:py-[18px]"
              >
                <span
                  aria-hidden="true"
                  className="grid h-16 w-16 place-items-center border border-brown-ink/[0.06] bg-tile text-label tracking-[0.08em] text-brown-ink md:h-[72px] md:w-[72px]"
                >
                  {item.thumbLabel}
                </span>

                <span className="min-w-0">
                  <span className="block text-copy-lg leading-[1.4] font-medium tracking-[0.01em] text-brown-ink md:text-[15.5px]">
                    {item.name}
                  </span>
                  {item.specLabel !== null ? (
                    <span className="mt-0.5 block text-[12.5px] leading-normal text-mut md:text-note-lg">
                      {item.specLabel}
                    </span>
                  ) : null}
                </span>

                <span className="text-right text-note-lg font-semibold whitespace-nowrap tabular-nums text-brown-ink">
                  {item.unitPriceLabel}
                  <span className="mt-0.5 block text-note font-medium text-mut md:hidden">
                    {item.quantityLabel}
                  </span>
                </span>

                <span className="hidden text-center text-note-lg tabular-nums text-cocoa md:block">
                  {item.quantityLabel}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <aside
          className="min-w-0 lg:sticky lg:top-6"
          aria-label={view.summary.title}
        >
          <section className="rounded-ds border border-line bg-card p-panel md:p-panel-lg">
            <h2 className="text-title-sm font-semibold tracking-[0.04em] text-brown-ink">
              {view.summary.title}
            </h2>
            <AmountLines summary={view.summary} />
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

// ── 收据态（receipt） ─────────────────────────────────────────────────

function ReceiptPage({ view }: { view: HandoffReceiptState }) {
  return (
    <StoreShell variant="document" announce={view.announce}>
      <article
        aria-labelledby="receipt-title"
        className="mx-auto max-w-[720px] rounded-ds border border-line bg-card px-[18px] pt-[26px] pb-6 md:px-10 md:pt-9 md:pb-8"
      >
        <span
          className="inline-flex h-[22px] items-center rounded-ds bg-brand-orange px-2.5 text-label leading-none font-bold tracking-[0.04em] text-white"
          data-on-brand-orange=""
        >
          {view.badge}
        </span>

        {/* 订单编号在标题位置：需求 59，方便顾客抄给别人。 */}
        <h1
          id="receipt-title"
          className="mt-2.5 font-mono text-title font-semibold tracking-[0.02em] text-brown-ink"
        >
          {view.title}
        </h1>
        <p className="mt-1 text-meta text-mut">{view.subtitle}</p>

        <ReceiptSection title={view.itemsTitle}>
          <ul className="mt-1">
            {view.items.map((item) => (
              <li
                key={item.productId}
                className="border-t border-dotted border-line py-2 first:border-t-0 first:pt-0.5"
              >
                <p className="text-copy font-medium text-brown-ink">{item.name}</p>
                <p className="mt-px text-meta text-mut">
                  {view.unitPriceLabel} {item.unitPriceLabel}・{item.quantityLabel}
                </p>
              </li>
            ))}
          </ul>
        </ReceiptSection>

        <ReceiptSection title={view.summary.title}>
          <AmountLines summary={view.summary} grand="receipt" />
        </ReceiptSection>

        <ReceiptSection title={view.recipient.title}>
          <dl className="mt-1">
            {view.recipient.rows.map((row) => (
              <div
                key={row.label}
                className="grid grid-cols-[92px_minmax(0,1fr)] gap-3 py-[7px] text-note-lg"
              >
                <dt className="text-mut">{row.label}</dt>
                <dd className="text-cocoa">{row.value}</dd>
              </div>
            ))}
          </dl>
        </ReceiptSection>

        <ReceiptSection title={view.payment.title}>
          <p className="mt-2 text-note-lg text-cocoa">{view.payment.declaration}</p>
        </ReceiptSection>

        {/* 本期没有取消用例：这里只有回商品页，不承诺任何取消能力（story 65）。 */}
        <div className="mt-6.5 flex flex-col gap-1.5 border-t border-dotted border-dot pt-4.5">
          <a
            href={view.back.href}
            className="flex h-cta items-center justify-center rounded-ds border border-edge bg-card text-copy font-semibold text-brown-ink transition-colors hover:border-cocoa"
          >
            {view.back.label}
          </a>
        </div>
      </article>
    </StoreShell>
  );
}

function ReceiptSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="mt-[22px] border-t border-dotted border-dot pt-[18px]">
      <h2 className="text-note font-bold tracking-[0.04em] text-brown-ink">{title}</h2>
      {children}
    </section>
  );
}

// ── 空车 / 已作废 ─────────────────────────────────────────────────────

function NoticePage({ view }: { view: HandoffEmptyState | HandoffVoidState }) {
  const isVoid = view.kind === 'void';

  return (
    <StoreShell variant="document" announce={null}>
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

// ── 五段金额（review 与 receipt 共用） ────────────────────────────────

function AmountLines({
  summary,
  grand = 'card',
}: {
  summary: HandoffSummary;
  grand?: 'card' | 'receipt';
}) {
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
