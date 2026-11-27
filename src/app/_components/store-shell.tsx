import type { ReactNode } from 'react';
import { STORE_SHELL_COPY, STORE_SHELL_HREFS } from './copy';
import { SearchIcon } from './icons';

/**
 * 四个页面共用的一条店铺外壳：公告条 → header → main → footer。
 *
 * 两种密度（`variant`）：
 * - `default`：商品列表 / 商品详情。header 带搜寻入口、有浅阴影，footer 有
 *   页尾导航；商品页面的视觉密度。
 * - `document`：购物车 / 下单 / 收据（单据）。去掉 header 的搜寻入口与阴影、
 *   去掉页尾导航，只留字标与版权行；页面本身是「一张单据」。
 *
 * 两种模式都保留橙色公告条（购物车/下单页需要把报价有效期放在这里，见 D-12），
 * 公告内容由页面通过 `announce` 插槽传入 —— 外壳不产生任何金额、时间或状态文案。
 *
 * 刻意没有的东西：会员/购物车图标、分类导航。它们没有对应路由，做成 `href="#"`
 * 就是死链；等对应页面存在后再由设计评审决定是否加回。
 */
export type StoreShellVariant = 'default' | 'document';

export interface StoreShellProps {
  variant?: StoreShellVariant;
  /** 公告条内容；`null` = 不显示公告条。文案由页面视图模型产出。 */
  announce?: ReactNode;
  /** 页尾附加说明（例如「此連結永久有效」），显示在版权行之前。 */
  footerNote?: ReactNode;
  children: ReactNode;
}

export function StoreShell({
  variant = 'default',
  announce,
  footerNote,
  children,
}: StoreShellProps) {
  const isDocument = variant === 'document';
  // 5 处 `isDocument ? ... : ...` 收敛成一次派生：样式与「哪些 chrome 出现」
  // 都从这里取，JSX 只做渲染。
  const showCatalogChrome = !isDocument;
  const headerClass = isDocument
    ? 'relative z-30 border-b border-line bg-card'
    : 'relative z-30 bg-card shadow-[0_1px_10px_rgba(0,0,0,0.15)]';
  const footerBottomClass = isDocument
    ? 'flex flex-wrap justify-between gap-x-4 gap-y-1 text-meta text-mut'
    : 'mt-6 flex flex-wrap justify-between gap-x-4 gap-y-1 border-t border-dotted border-dot pt-3.5 text-meta text-mut';

  return (
    <div className="flex min-h-screen flex-col">
      {announce !== null && announce !== undefined ? (
        <div
          role="note"
          aria-live="polite"
          data-on-brand-orange=""
          className="flex h-announce items-center justify-center overflow-hidden bg-brand-orange px-3.5 text-meta leading-none tracking-[0.02em] whitespace-nowrap text-white max-[430px]:text-label"
        >
          <span className="overflow-hidden text-ellipsis">{announce}</span>
        </div>
      ) : null}

      <header className={headerClass}>
        <div className="mx-auto flex h-header max-w-page items-center justify-between gap-3 px-page-x md:h-header-lg md:px-page-x-lg">
          <a
            href={STORE_SHELL_HREFS.home}
            aria-label={STORE_SHELL_COPY.homeAriaLabel}
            className="group inline-flex shrink-0 items-center gap-2"
          >
            <span
              aria-hidden="true"
              className="h-[13px] w-[13px] shrink-0 rounded-[2px] bg-orange-deep"
            />
            <span className="text-brand leading-none font-bold tracking-[0.12em] text-brown-ink transition-colors group-hover:text-cocoa">
              {STORE_SHELL_COPY.wordmark}
            </span>
          </a>

          {showCatalogChrome ? (
            <a
              href={STORE_SHELL_HREFS.search}
              aria-label={STORE_SHELL_COPY.searchAriaLabel}
              className="inline-flex h-[34px] shrink-0 items-center gap-1.5 rounded-ds bg-pill px-3 text-[12.5px] tracking-[0.02em] text-cocoa transition-colors hover:bg-badge-neutral hover:text-brown-ink max-[379px]:px-2.5"
            >
              <SearchIcon />
              <span className="max-[379px]:hidden">{STORE_SHELL_COPY.search}</span>
            </a>
          ) : null}
        </div>
      </header>

      <main className="mx-auto w-full max-w-page flex-1 px-page-x pt-page-top pb-page-bottom md:px-page-x-lg md:pt-page-top-lg md:pb-page-bottom-lg">
        {children}
      </main>

      <footer className="mt-auto border-t border-line bg-paper">
        <div className="mx-auto max-w-page px-page-x pb-[18px] pt-6 md:px-page-x-lg md:pt-8">
          {showCatalogChrome ? (
            <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
              <span className="text-note font-bold tracking-[0.04em] text-brown-ink">
                {STORE_SHELL_COPY.wordmark}
              </span>
              <nav
                aria-label={STORE_SHELL_COPY.footerNavAriaLabel}
                className="flex items-center gap-5"
              >
                <a
                  href={STORE_SHELL_HREFS.home}
                  className="text-note text-mut transition-colors hover:text-cocoa hover:underline hover:underline-offset-4"
                >
                  {STORE_SHELL_COPY.allProducts}
                </a>
                <a
                  href={STORE_SHELL_HREFS.search}
                  className="text-note text-mut transition-colors hover:text-cocoa hover:underline hover:underline-offset-4"
                >
                  {STORE_SHELL_COPY.search}
                </a>
              </nav>
            </div>
          ) : null}

          {footerNote !== null && footerNote !== undefined ? (
            <p className="mt-4 text-note text-cocoa">{footerNote}</p>
          ) : null}

          <div className={footerBottomClass}>
            <span>{STORE_SHELL_COPY.footerRights}</span>
            <span>{STORE_SHELL_COPY.footerDemoNote}</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
