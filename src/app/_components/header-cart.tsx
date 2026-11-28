'use client';

/**
 * 頁頭購物車圖示 + 件數角標（spec 0005 / D-25）。
 *
 * 兩種資料來源：
 * - **document 頁**（購物車 / 下單 / 收據）：`serverCart` 由伺服器傳入已知的
 *   token 與總件數，首屏即最終狀態；有車 → `<a href="/c/<token>">` + 角標，
 *   0 件 → 不可點的 `aria-disabled` 按鈕。不做 fetch、不監聽事件。
 * - **default 頁**（列表 / 詳情）：不傳 `serverCart`。SSR 與首帧一律渲染
 *   「未知 / 空車」佔位（無角標、不可點），掛載後才讀
 *   `sessionStorage['shepherd.handoff_token']`、`GET /api/handoffs/<token>`
 *   （cache no-store）解析總件數，並監聽加購成功事件
 *   `shepherd:cart-changed` 更新。這樣首帧與 SSR 一致，不會 hydration
 *   mismatch，也不會在未 hydrate 時產生死鏈或 404。
 *
 * 視覺照 `docs/prototypes/header-actions/header-actions.html`：44×44 按鈕、
 * 22 icon、角標 17×17 / 4px 圓角 / top 6 / right 4；空車 `--mut`、無 hover、
 * 無角標。會員按鈕是 server 端佔位，留給 `store-shell.tsx`（同 cluster）。
 *
 * §07 的件數 live region（sr-only、polite）屬於實作：事件更新時用同一句
 * aria-label 播報；初始解析不播報，避免載入頁面就重複朗讀。
 */

import { useEffect, useRef, useState } from 'react';
import {
  CART_CHANGED_EVENT,
  buildHeaderCartView,
  handoffHref,
  parseCartChangedDetail,
  readHandoffUnitCount,
  readHandoffToken,
  type HandoffTokenStorage,
  type HeaderCartState,
  type HeaderCartSummary,
} from '../_view-models/header-cart';
import {
  HEADER_CART_BADGE_CLASS,
  headerIconButtonClass,
} from './header-actions-style';
import { CartIcon } from './icons';

export interface HeaderCartProps {
  /** document 頁由伺服器傳入；default 頁省略，由客戶端島解析。 */
  serverCart?: HeaderCartSummary | null;
}

/** sessionStorage getter 本身也可能拋錯（隱私模式），取不到就當沒有車。 */
function sessionStorageOrNull(): HandoffTokenStorage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function HeaderCart({ serverCart }: HeaderCartProps) {
  const hasServerCart = serverCart !== null && serverCart !== undefined;
  const [resolved, setResolved] = useState<HeaderCartState>(() =>
    buildHeaderCartView(null),
  );
  const [announcement, setAnnouncement] = useState('');
  /** 事件已帶來較新的車時，較慢的首輪 GET 不得覆蓋它。 */
  const liveUpdateVersion = useRef(0);

  useEffect(() => {
    // document 頁以伺服器資料為準，不需要讀取或監聽。
    if (hasServerCart) return;

    let cancelled = false;
    const controller = new AbortController();
    const token = readHandoffToken(sessionStorageOrNull());

    if (token !== null) {
      void (async () => {
        try {
          const response = await fetch(
            `/api/handoffs/${encodeURIComponent(token)}`,
            { cache: 'no-store', signal: controller.signal },
          );
          // 404 / 非 2xx：保留空車佔位，不造成死鏈。
          if (!response.ok) return;
          const payload: unknown = await response.json().catch(() => null);
          const count = readHandoffUnitCount(payload);
          if (cancelled || count === null || liveUpdateVersion.current > 0) return;
          setResolved(
            buildHeaderCartView({ href: handoffHref(token), count }),
          );
        } catch {
          // 網路失敗 / 解析失敗 / abort：保留空車佔位。
        }
      })();
    }

    function handleCartChanged(event: Event) {
      const detail = parseCartChangedDetail(
        (event as CustomEvent<unknown>).detail,
      );
      if (detail === null) return;
      liveUpdateVersion.current += 1;
      const next = buildHeaderCartView({
        href: handoffHref(detail.token),
        count: detail.count,
      });
      setResolved(next);
      setAnnouncement(next.ariaLabel);
    }

    window.addEventListener(CART_CHANGED_EVENT, handleCartChanged);
    return () => {
      cancelled = true;
      controller.abort();
      window.removeEventListener(CART_CHANGED_EVENT, handleCartChanged);
    };
  }, [hasServerCart]);

  const cart = hasServerCart
    ? buildHeaderCartView(serverCart)
    : resolved;

  return (
    <>
      {cart.kind === 'filled' ? (
        <a
          href={cart.href}
          aria-label={cart.ariaLabel}
          className={headerIconButtonClass(false)}
        >
          <CartIcon />
          <span aria-hidden="true" className={HEADER_CART_BADGE_CLASS}>
            {cart.badgeLabel}
          </span>
        </a>
      ) : (
        <button
          type="button"
          aria-disabled="true"
          aria-label={cart.ariaLabel}
          className={headerIconButtonClass(true)}
        >
          <CartIcon />
        </button>
      )}

      <span role="status" aria-live="polite" className="sr-only">
        {announcement}
      </span>
    </>
  );
}
