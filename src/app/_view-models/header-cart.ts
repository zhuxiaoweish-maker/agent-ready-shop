/**
 * 頁頭動作區（會員 / 購物車）的純邏輯（spec 0005 / D-25）。
 *
 * 邊界：
 * - 不 import React、不碰 `window` / `sessionStorage` / `fetch`：儲存與網路留在
 *   客戶端島 `_components/header-cart.tsx`，這裡只回答「有車 / 空車 / 未知」
 *   三態、角標顯示謂詞、aria-label 與事件 payload 校驗，因此可在 node 環境直測
 *   （倉庫沒有 DOM 測試環境）。
 * - 件數口徑是「總件數」（Σ quantity，唯一實作在 `_view-models/cart-count.ts`），
 *   與頁面「共 N 件」同源（D-25 修訂）；本模組只決定顯示與否與文案，不碰金額、
 *   庫存或報價。
 * - 視覺（44×44、22 icon、角標 17×17 / top 6 / right 4）在元件與樣式常數裡，
 *   唯一來源是 `docs/prototypes/header-actions/header-actions.html`。
 *
 * 三態：
 * - `unknown`：尚未 hydrate / 還沒讀到車（default 頁首帧）；
 * - `empty`：確定 0 件（或伺服器傳入 count = 0）；
 * - `filled`：有件數，可導航到 `/c/<token>` 並顯示角標。
 * 前兩者的渲染完全一樣（不可點、無角標），分開只是為了讓測試能斷言來源。
 */

import { HEADER_ACTIONS_COPY } from '../_components/copy';
import { totalCartUnits, type CartQuantityLine } from './cart-count';

/** sessionStorage key：只存交接 token，與詳情頁加購共用（D-19）。 */
export const HANDOFF_TOKEN_STORAGE_KEY = 'shepherd.handoff_token';

/** 加購成功事件名；`detail` 形狀見 `CartChangedDetail`。 */
export const CART_CHANGED_EVENT = 'shepherd:cart-changed';

/** 頁頭購物車的伺服器已知資料：document 頁由 page 傳入。 */
export interface HeaderCartSummary {
  /** 交接連結 `/c/<token>`；沒有獨立 `/cart` 路由（D-25）。 */
  href: string;
  /** 總件數（Σ quantity）；與頁面「共 N 件」同源。0 = 空車。 */
  count: number;
}

interface HeaderCartBaseState {
  /** 有車時的連結；不可點時為 `null`（不產生死鏈）。 */
  href: string | null;
  /** 0 = 空車 / 未知；> 0 才有角標。 */
  count: number;
  /** 角標文字；`null` = 不渲染角標。 */
  badgeLabel: string | null;
  /** 給購物車控制項的 aria-label（件數或空車）。 */
  ariaLabel: string;
  /** true = 空車 / 未知，用 `aria-disabled` 而非 `disabled`（仍可聚焦）。 */
  disabled: boolean;
}

export interface HeaderCartUnknownState extends HeaderCartBaseState {
  kind: 'unknown';
  href: null;
  count: 0;
  badgeLabel: null;
  disabled: true;
}

export interface HeaderCartEmptyState extends HeaderCartBaseState {
  kind: 'empty';
  href: null;
  count: 0;
  badgeLabel: null;
  disabled: true;
}

export interface HeaderCartFilledState extends HeaderCartBaseState {
  kind: 'filled';
  href: string;
  count: number;
  badgeLabel: string;
  disabled: false;
}

export type HeaderCartState =
  | HeaderCartUnknownState
  | HeaderCartEmptyState
  | HeaderCartFilledState;

/** 角標顯示謂詞：null / 未知 / 0（含負數與非整數）都不顯示。 */
export function shouldShowCartBadge(
  count: number | null | undefined,
): count is number {
  return typeof count === 'number' && Number.isSafeInteger(count) && count > 0;
}

/**
 * 把「伺服器 / 客戶端解析到的車」映射成頁頭三態。
 *
 * `null` / `undefined` = 還不知道（default 頁首帧）；count = 0 或 href 為空
 * 都是空車佔位。有車時 href 原樣使用，角標文字與 aria-label 由件數派生。
 */
export function buildHeaderCartView(
  cart: HeaderCartSummary | null | undefined,
): HeaderCartState {
  if (cart === null || cart === undefined) {
    return {
      kind: 'unknown',
      href: null,
      count: 0,
      badgeLabel: null,
      ariaLabel: HEADER_ACTIONS_COPY.emptyCartAriaLabel,
      disabled: true,
    };
  }

  if (!shouldShowCartBadge(cart.count) || cart.href.trim() === '') {
    return {
      kind: 'empty',
      href: null,
      count: 0,
      badgeLabel: null,
      ariaLabel: HEADER_ACTIONS_COPY.emptyCartAriaLabel,
      disabled: true,
    };
  }

  return {
    kind: 'filled',
    href: cart.href,
    count: cart.count,
    badgeLabel: String(cart.count),
    ariaLabel: HEADER_ACTIONS_COPY.cartAriaLabel(cart.count),
    disabled: false,
  };
}

/** 交接 token → 站內連結；token 只含 URL 安全字元時原樣，其餘照常轉義。 */
export function handoffHref(token: string): string {
  return `/c/${encodeURIComponent(token)}`;
}

/** 事件 payload：加購成功後由詳情頁派發。 */
export interface CartChangedDetail {
  /** 加購後的交接 token（舊車失效重建時可能與加購前不同）。 */
  token: string;
  /** 加購後車的總件數（Σ quantity），與頁面「共 N 件」同源。 */
  count: number;
}

/**
 * 校驗 `shepherd:cart-changed` 的 `detail`；非法輸入一律忽略（回 null），
 * 不讓第三方腳本或舊版頁面把頁頭帶到錯誤狀態。
 */
export function parseCartChangedDetail(
  detail: unknown,
): CartChangedDetail | null {
  if (typeof detail !== 'object' || detail === null) return null;

  const rawToken = (detail as { token?: unknown }).token;
  if (typeof rawToken !== 'string') return null;
  const token = normalizeHandoffToken(rawToken);
  if (token === null) return null;

  const count = (detail as { count?: unknown }).count;
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
    return null;
  }
  return { token, count };
}

/** 空白 / 非字串的 token 視為沒有車；其餘原樣（token 是 URL 憑證，不改造）。 */
export function normalizeHandoffToken(
  value: string | null | undefined,
): string | null {
  if (typeof value !== 'string') return null;
  const token = value.trim();
  return token === '' ? null : token;
}

/** 可注入的最小儲存介面；正式路徑傳 `window.sessionStorage`。 */
export interface HandoffTokenStorage {
  getItem(key: string): string | null;
}

/**
 * 讀目前標籤頁的交接 token。
 *
 * 隱私模式 / 停用儲存時 `getItem` 會拋錯，或整個 storage 取不到：一律當作
 * 「沒有車」，頁頭退回空車佔位（與詳情頁加購的降級一致，不阻塞頁面）。
 */
export function readHandoffToken(
  storage: HandoffTokenStorage | null | undefined,
): string | null {
  if (storage === null || storage === undefined) return null;
  try {
    return normalizeHandoffToken(storage.getItem(HANDOFF_TOKEN_STORAGE_KEY));
  } catch {
    return null;
  }
}

/**
 * 從 `GET /api/handoffs/<token>` 的 HandoffPreview 取總件數（Σ quantity）；
 * 形狀不對回 null，讓客戶端島保留空車佔位而不是顯示錯數字。
 */
export function readHandoffUnitCount(payload: unknown): number | null {
  if (typeof payload !== 'object' || payload === null) return null;
  return readItemsUnitCount((payload as { cart?: unknown }).cart);
}

/** 從 CartDto（POST / PATCH 的回應）直接取總件數；形狀不對回 null。 */
export function readCartUnitCount(payload: unknown): number | null {
  return readItemsUnitCount(payload);
}

/**
 * items 陣列 → Σ quantity。
 *
 * 任何一行缺 quantity / 非正整數就整份回 null：寧可退回空車佔位，也不把
 * 壞資料加總成一個看似正常的角標數字。
 */
function readItemsUnitCount(value: unknown): number | null {
  if (typeof value !== 'object' || value === null) return null;
  const items = (value as { items?: unknown }).items;
  if (!Array.isArray(items) || !items.every(isQuantityLine)) return null;
  return totalCartUnits(items);
}

function isQuantityLine(value: unknown): value is CartQuantityLine {
  if (typeof value !== 'object' || value === null) return false;
  const quantity = (value as { quantity?: unknown }).quantity;
  return (
    typeof quantity === 'number' &&
    Number.isSafeInteger(quantity) &&
    quantity > 0
  );
}
