import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import type { HandoffReceiptState } from '../../../_view-models/handoff';
import {
  buildReceiptView,
  cartHref,
  HANDOFF_COPY,
} from '../../../_view-models/handoff';
import { totalCartUnits } from '../../../_view-models/cart-count';
import type { HeaderCartSummary } from '../../../_view-models/header-cart';
import { AmountRows } from '../../../_components/amount-rows';
import { StoreShell } from '../../../_components/store-shell';
import { getHandoffPreview } from '../../../../server/carts';
import { createServerDeps } from '../../../../server/deps';
import { isApiError } from '../../../../server/errors';
import { CancelOrder } from '../cancel-order';
import { ProductThumb } from '../checkout/product-thumb';

/**
 * 收据页 `/c/<token>/receipt`（D-28 / spec 0008）：只渲染成交后的收据。
 *
 * 三步：`getHandoffPreview()`（token 不存在 → 与购物车页相同的 `notFound()`）→
 * `buildReceiptView()`（纯函数，只用 Order 的成交快照）→ JSX。没有 order
 * （open / 空车 / 已作废）就 3xx 回 `/c/<token>`，由购物车页说明状态；本页不
 * 渲染任何购物车 UI，也不为收据额外查商品目录或库存。
 *
 * 成交后旧链接 `/c/<token>` 会 3xx 到这里；链接永久可达（ADR 0003）的承诺
 * 不变，只是「同一 URL 同画面」的附加语义换成两条 URL 各司其职。
 *
 * 取消岛 `CancelOrder` 只挂在这里（窗口内）：写路径是既有的
 * `POST /api/handoffs/<token>/cancel`，成功后 `router.refresh()` 让同一条
 * 收据 URL 由服务端重渲染成「已取消」——金额快照不变、按钮消失。
 *
 * `force-dynamic` 是硬要求：worktree 与 CI 里没有 seed 数据，页面读库，不能
 * 在建置阶段被预渲染。安全响应头（noindex / no-referrer / no-store）由
 * `next.config.ts` 的 `/c/:path*` 覆盖，本页不需要再设一遍。
 */
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const metadata: Metadata = {
  // 頁籤標題沿用購物車頁的既有值（spec 0008 明確不改文案）。
  title: HANDOFF_COPY.metaTitle,
  robots: { index: false, follow: false },
};

interface ReceiptPageProps {
  /** Next 16：params 是 Promise。 */
  params: Promise<{ token: string }>;
}

export default async function ReceiptPage({ params }: ReceiptPageProps) {
  const { token } = await params;

  // 页面只读一次时钟：取消窗口的剩余时间与数据库读取共用同一个时刻。
  const now = new Date();
  const deps = createServerDeps({ now: () => now });

  let preview;
  try {
    preview = await getHandoffPreview(deps, token);
  } catch (error) {
    // token 不存在才是 404（与购物车页同一套判定）；其余错误照常抛出。
    if (isApiError(error) && error.code === 'CART_NOT_FOUND') notFound();
    throw error;
  }

  // 没有 order：收据不存在，3xx 回购物车页（open / 空车 / 已作废都由它说明）。
  const order = preview.order;
  if (order === null) redirect(cartHref(token));

  const view = buildReceiptView(token, order, now);

  // 页头购物车沿用 document 页口径（D-25）：href 仍是交接链接，件数取订单行
  // 数量合计（Σ quantity）；成交后点它会被 `/c/<token>` 再 3xx 回本页。
  const headerCart: HeaderCartSummary = {
    href: cartHref(token),
    count: totalCartUnits(view.items),
  };

  return <ReceiptView view={view} headerCart={headerCart} />;
}

function ReceiptView({
  view,
  headerCart,
}: {
  view: HandoffReceiptState;
  headerCart: HeaderCartSummary;
}) {
  return (
    <StoreShell
      variant="document"
      announce={view.announce}
      headerCart={headerCart}
    >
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
                className="flex items-center gap-3 border-t border-dotted border-line py-2 first:border-t-0 first:pt-0.5"
              >
                {/* 收据用下单时的快照（D-21）；null / 破图退回占位块。 */}
                <ProductThumb
                  imageUrl={item.imageUrl}
                  label={
                    item.thumbLabel !== ''
                      ? item.thumbLabel
                      : Array.from(item.name)[0] ?? ''
                  }
                  className="h-14 w-14"
                />
                <div className="min-w-0">
                  <p className="text-copy font-medium text-brown-ink">
                    {item.name}
                  </p>
                  <p className="mt-px text-meta text-mut">
                    {view.unitPriceLabel} {item.unitPriceLabel}・{item.quantityLabel}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </ReceiptSection>

        <ReceiptSection title={view.summary.title}>
          <AmountRows summary={view.summary} grand="receipt" />
        </ReceiptSection>

        <ReceiptSection title={view.recipient.title}>
          {/*
            个资永远是掩码后的（ADR 0003 / maskedRecipient）；容器与结账页地址卡
            一致（spec 0003 Solution 4），但行数据与掩码规则原样来自视图模型。
          */}
          <div className="mt-2 rounded-ds border border-line bg-card p-panel md:p-panel-lg">
            <dl>
              {view.recipient.rows.map((row) => (
                <div
                  key={row.label}
                  className="grid grid-cols-[92px_minmax(0,1fr)] items-baseline gap-3 py-[7px] text-note-lg first:pt-0 last:pb-0"
                >
                  <dt className="text-mut">{row.label}</dt>
                  <dd className="text-cocoa [overflow-wrap:anywhere]">{row.value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </ReceiptSection>

        <ReceiptSection title={view.payment.title}>
          <p className="mt-2 text-note-lg text-cocoa">{view.payment.declaration}</p>
        </ReceiptSection>

        {/*
          取消：窗口内挂客户端岛（POST 取消端点 → router.refresh 成「已取消」收据）；
          超窗只解释为什么没有按钮；已取消只给状态说明。金额快照不受影响。
        */}
        <div className="mt-[22px] border-t border-dotted border-dot pt-[18px]">
          {view.cancel.canCancel ? (
            <CancelOrder
              endpoint={view.cancel.endpoint}
              labels={{
                cta: view.cancel.ctaLabel,
                busy: view.cancel.busyLabel,
                windowLabel: view.cancel.windowLabel,
              }}
            />
          ) : view.cancel.cancelledLabel !== null ? (
            <p className="rounded-ds border border-line bg-paper px-3 py-2.5 text-note leading-[1.6] text-brown-ink">
              {view.cancel.cancelledLabel}
            </p>
          ) : view.cancel.closedLabel !== null ? (
            <p className="text-note leading-[1.6] text-mut">
              {view.cancel.closedLabel}
            </p>
          ) : null}
        </div>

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
