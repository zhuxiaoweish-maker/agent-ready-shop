import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import type {
  CheckoutFormState,
  CheckoutRefreshedState,
} from '../../../_view-models/checkout';
import { buildCheckoutView, CHECKOUT_COPY } from '../../../_view-models/checkout';
import { StoreShell } from '../../../_components/store-shell';
import { getHandoffPreview } from '../../../../server/carts';
import { getProductsByIds } from '../../../../server/catalog';
import { createServerDeps } from '../../../../server/deps';
import { isApiError } from '../../../../server/errors';
import { CheckoutForm } from './checkout-form';

/**
 * 下单页 `/c/<token>/checkout`：只做成交的第二步，URL 是购物车页的一步。
 *
 * 三步：取数据（`getHandoffPreview` + 商品，不经自己的 REST）→ 视图模型（纯函数）
 * → JSX。页面不做状态判定、不算金额、不写死文案；唯一交互在客户端岛
 * `CheckoutForm` 里（提交 + 错误态 + 失败后保留输入）。
 *
 * 边界：
 * - token 不存在才 `notFound()`；车已作废 / 空 / 已成交不 404，而是
 *   `redirect('/c/<token>')` —— 已成交落地即收据，顾客复用一个书签也不会撞错误页；
 * - 成交只走既有的 `POST /api/handoffs/<token>/confirm`（D-13），页面不新开端点、
 *   不做 Server Action；
 * - 「打开即过期」在结构上不存在：每次读交接预览服务端都重新报价，页面上的
 *   `expires_at` 永远来自最新快照；过期只发生在停留超过有效期后按下确认这一刻。
 *
 * `force-dynamic` 是硬要求：worktree 与 CI 里没有 seed 数据，页面读库，不能
 * 在建置阶段被预渲染。
 *
 * 安全响应头（noindex / no-referrer / no-store）由 `next.config.ts` 的
 * `/c/:path*` 规则统一覆盖，本页不需要再设一遍。
 */
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const metadata: Metadata = {
  title: CHECKOUT_COPY.metaTitle,
  robots: { index: false, follow: false },
};

interface CheckoutPageProps {
  /** Next 16：params 是 Promise。 */
  params: Promise<{ token: string }>;
}

export default async function CheckoutPage({ params }: CheckoutPageProps) {
  const { token } = await params;

  // 页面只读一次时钟：报价有效期与数据库读取共用同一个时刻。
  const now = new Date();
  const deps = createServerDeps({ now: () => now });

  let preview;
  try {
    preview = await getHandoffPreview(deps, token);
  } catch (error) {
    // 链接不存在才是 404；已成交 / 已作废 / 空车都走下面的 302（ADR 0003）。
    if (isApiError(error) && error.code === 'CART_NOT_FOUND') notFound();
    throw error;
  }

  const products = await getProductsByIds(
    deps,
    preview.cart.items.map((item) => item.product_id),
  );

  const view = buildCheckoutView({ token, preview, products, now });

  // 车不可成交：不渲染输入框，回购物车页说明原因（已成交落地即收据）。
  if (view.kind === 'rejected') redirect(view.redirectTo);

  return <CheckoutPageView view={view} />;
}

function CheckoutPageView({
  view,
}: {
  view: CheckoutFormState | CheckoutRefreshedState;
}) {
  return (
    <StoreShell
      variant="document"
      announce={view.announce}
      headerCart={{ href: `/c/${view.token}`, count: view.items.lines.length }}
    >
      <div className="mb-4.5 flex flex-col items-start gap-0.5">
        <a
          href={view.back.href}
          className="inline-flex min-h-tap items-center text-copy font-semibold text-cocoa underline decoration-1 underline-offset-4 transition-colors hover:text-brown-ink"
        >
          {view.back.label}
        </a>
        <h1 className="text-title font-semibold tracking-[0.02em] text-brown-ink">
          {view.title}
        </h1>
      </div>

      {/* 收货地址卡/地址簿、明细常显、金额摘要与 CTA 都在这个客户端岛里。 */}
      <CheckoutForm view={view} />
    </StoreShell>
  );
}
