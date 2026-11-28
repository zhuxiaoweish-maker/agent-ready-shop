'use client';

/**
 * 详情页「加入購物車」客户端岛——本页唯一的交互。
 *
 * 行为（验收后调整：D-14「网页端一次一件」被反转）：
 * - 加购**不跳转**：留在详情页，显示「已加入・車內共 N 件」+「前往購物車」；
 * - **同车累加**：第一次加购 `POST /api/carts` 建车，并把交接 token 记在
 *   `sessionStorage`（标签页级）；之后加购先 `GET /api/handoffs/<token>` 读当前
 *   清单，再用 `PATCH /api/carts/<id>` 提交「既有 + 本次」的绝对清单。
 *   两条都是既有端点：不新开写入口；合并走的 PATCH 与购物车页改数量是同一个
 *   web-only 端点（spec 0002 的来源护栏）；
 * - 旧车已成交 / 已作废 / 不存在（`CART_NOT_CONVERTIBLE` / `CART_NOT_FOUND`）：
 *   忘掉它并静默新建一辆；其它失败保留当前车、给人话，按钮可重试；
 * - 单件商品在车里的总数量上限 10（与「单次最多 10 件」同一口径）；到上限时
 *   不发请求，明确告知「数量没有变更」；
 * - 加购成功后派发 `shepherd:cart-changed`（detail = 交接 token + 車的總件數），
 *   页头购物车岛据此即时更新角标；事件不是资料源，派发失败不影响加购；
 * - `Idempotency-Key` 只在建车时使用，且**建车成功后轮换**：双击/失败重试复用
 *   同一把钥匙（不会建出两辆车），旧车失效后再建车用新钥匙（不会拿回旧车）。
 *
 * 已知边界（写进交接说明，不是 bug）：
 * - `sessionStorage` 是标签页级的——新标签页会新建一辆车；
 * - 「查看購物車」入口只在挂载后出现（服务端渲染不读浏览器存储，避免水合不一致）；
 * - 合并不是幂等「加一次」：请求已生效但响应丢失时重试会再加一次（网页端接受
 *   这个边界；购物车页的数量可直接改成目标值）。
 *
 * 文案与错误映射来自 `_components/product-detail-copy`：客户端只 import 纯文案，
 * 不会把 domain/pricing、money 或目录视图模型带进浏览器 bundle。
 */

import { useEffect, useRef, useState } from 'react';
import type { CreateCartRequest } from '../../../contracts/cart';
import { errorCodeOf } from '../../_components/api-error';
import {
  addToCartErrorMessage,
  PRODUCT_DETAIL_COPY,
} from '../../_components/product-detail-copy';
import {
  CART_LINE_MAX_QUANTITY,
  mergeAddToCartItems,
  type CartMergeLine,
} from '../../_view-models/cart-merge';
import {
  CART_CHANGED_EVENT,
  HANDOFF_TOKEN_STORAGE_KEY,
  readCartUnitCount,
  type CartChangedDetail,
} from '../../_view-models/header-cart';

const COPY = PRODUCT_DETAIL_COPY;

export interface AddToCartProps {
  productId: string;
  /** 0 = 不可购买（暫未開售 / 已售完 / 尚未開賣）。 */
  maxQuantity: number;
  /** 禁用态下按钮上的短状态；可购买时为 null。 */
  unavailableLabel: string | null;
  /** 禁用态下按钮下面的解释；可购买时为 null。 */
  unavailableReason: string | null;
  /** 可购买时解释数量上限；禁用态为 null。 */
  quantityLimitNote: string | null;
}

interface AddNotice {
  message: string;
  cartHref: string;
}

/** 成功响应是 CartDto；只取跳转/链接需要的 `handoff_url`。 */
function readHandoffUrl(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const handoffUrl = (payload as { handoff_url?: unknown }).handoff_url;
  return typeof handoffUrl === 'string' && handoffUrl !== '' ? handoffUrl : null;
}

/** 交接链接末段就是 token；解析不出来时返回 null。 */
function tokenFromHandoffUrl(handoffUrl: string): string | null {
  const [path] = handoffUrl.split(/[?#]/);
  const segments = (path ?? '').split('/').filter((segment) => segment !== '');
  return segments.at(-1) ?? null;
}

/** `GET /api/handoffs/<token>` 里我们需要的部分（CartDto 的子集）。 */
interface CartPreview {
  id: string;
  state: 'open' | 'converted' | 'void';
  items: CartMergeLine[];
}

function readCartPreview(payload: unknown): CartPreview | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const cart = (payload as { cart?: unknown }).cart;
  if (typeof cart !== 'object' || cart === null) return null;

  const id = (cart as { id?: unknown }).id;
  const state = (cart as { state?: unknown }).state;
  const items = (cart as { items?: unknown }).items;
  if (typeof id !== 'string' || id === '') return null;
  if (state !== 'open' && state !== 'converted' && state !== 'void') return null;
  if (!Array.isArray(items)) return null;

  const lines: CartMergeLine[] = [];
  for (const item of items) {
    if (typeof item !== 'object' || item === null) return null;
    const productId = (item as { product_id?: unknown }).product_id;
    const quantity = (item as { quantity?: unknown }).quantity;
    if (typeof productId !== 'string' || typeof quantity !== 'number') return null;
    lines.push({ product_id: productId, quantity });
  }
  return { id, state, items: lines };
}

function readStoredCartToken(): string | null {
  try {
    return window.sessionStorage.getItem(HANDOFF_TOKEN_STORAGE_KEY);
  } catch {
    // 隐私模式等禁用存储的环境：退化成「每次都新建一辆车」，不阻塞加购。
    return null;
  }
}

function writeStoredCartToken(token: string): void {
  try {
    window.sessionStorage.setItem(HANDOFF_TOKEN_STORAGE_KEY, token);
  } catch {
    // 存不下就退化成一次一件；加购本身已经成功了。
  }
}

function clearStoredCartToken(): void {
  try {
    window.sessionStorage.removeItem(HANDOFF_TOKEN_STORAGE_KEY);
  } catch {
    // 忽略：读回时拿不到就没有车，与清空等价。
  }
}

/**
 * 加購成功後通知頁頭購物車島（spec 0005）：
 * 事件名與 payload 形狀由 `_view-models/header-cart` 共用，島端會容錯解析；
 * 派發失敗不影響加購結果（事件只是頁頭的即時更新，不是資料來源）。
 */
function announceCartChanged(token: string, count: number): void {
  try {
    window.dispatchEvent(
      new CustomEvent<CartChangedDetail>(CART_CHANGED_EVENT, {
        detail: { token, count },
      }),
    );
  } catch {
    // 事件监听器抛错不应把已成功的加购变成错误态：页头顶多慢一拍更新。
  }
}

type ExistingCartOutcome =
  | { kind: 'added'; notice: AddNotice }
  /** 旧车不能再加（成交/作废/不存在）：调用方应新建一辆。 */
  | { kind: 'unusable' }
  /** 已经设好错误文案，停止本次加购。 */
  | { kind: 'failed' };

type CreateCartOutcome =
  | { kind: 'created'; token: string; notice: AddNotice }
  | { kind: 'failed' };

export function AddToCart({
  productId,
  maxQuantity,
  unavailableLabel,
  unavailableReason,
  quantityLimitNote,
}: AddToCartProps) {
  const purchasable = maxQuantity > 0 && unavailableLabel === null;
  const [quantity, setQuantity] = useState(1);
  const [pending, setPending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<AddNotice | null>(null);
  /** 当前标签页里已有车的 token；挂载后从 sessionStorage 读，避免水合不一致。 */
  const [storedToken, setStoredToken] = useState<string | null>(null);
  /**
   * 建车用的幂等键：建车成功后轮换。重试/双击复用同一把钥匙，
   * 服务端幂等因此成立；旧车失效后再建车用的是新钥匙。
   */
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const inFlight = useRef(false);

  useEffect(() => {
    setStoredToken(readStoredCartToken());
  }, []);

  function cartNotice(
    token: string,
    totalQuantity: number,
    capped: boolean,
  ): AddNotice {
    return {
      message: capped
        ? COPY.addedToCartCapped(totalQuantity, CART_LINE_MAX_QUANTITY)
        : COPY.addedToCart(totalQuantity),
      cartHref: `/c/${encodeURIComponent(token)}`,
    };
  }

  /** 并入已有车；旧车不能用时返回 unusable，交给调用方新建。 */
  async function addToExistingCart(
    token: string,
    amount: number,
  ): Promise<ExistingCartOutcome> {
    const previewResponse = await fetch(
      `/api/handoffs/${encodeURIComponent(token)}`,
      { cache: 'no-store' },
    );
    const previewPayload: unknown = await previewResponse.json().catch(() => null);

    if (!previewResponse.ok) {
      if (errorCodeOf(previewPayload) === 'CART_NOT_FOUND') {
        return { kind: 'unusable' };
      }
      setErrorMessage(addToCartErrorMessage(errorCodeOf(previewPayload)));
      return { kind: 'failed' };
    }

    const cart = readCartPreview(previewPayload);
    if (cart === null) {
      setErrorMessage(COPY.errors.fallback);
      return { kind: 'failed' };
    }
    // 已成交 / 已作废的车不能加：静默新建一辆（顾客不需要理解车的生命周期）。
    if (cart.state !== 'open') return { kind: 'unusable' };

    const merged = mergeAddToCartItems(cart.items, productId, amount);
    if (merged.kind === 'limit_reached') {
      setErrorMessage(COPY.maxReached(CART_LINE_MAX_QUANTITY));
      return { kind: 'failed' };
    }

    const patchResponse = await fetch(
      `/api/carts/${encodeURIComponent(cart.id)}`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ items: merged.items }),
      },
    );
    const patchPayload: unknown = await patchResponse.json().catch(() => null);

    if (!patchResponse.ok) {
      const code = errorCodeOf(patchPayload);
      if (code === 'CART_NOT_CONVERTIBLE' || code === 'CART_NOT_FOUND') {
        return { kind: 'unusable' };
      }
      setErrorMessage(addToCartErrorMessage(code));
      return { kind: 'failed' };
    }

    const handoffUrl = readHandoffUrl(patchPayload);
    const nextToken =
      handoffUrl === null
        ? token
        : (tokenFromHandoffUrl(handoffUrl) ?? token);
    // 頁頭角標口徑是「總件數」（Σ quantity，D-25 修訂），不是行數；
    // PATCH 回應是 CartDto，解析不到時退回本次送出的絕對清單數量合計。
    const unitCount =
      readCartUnitCount(patchPayload) ?? merged.totalQuantity;
    announceCartChanged(nextToken, unitCount);
    return {
      kind: 'added',
      notice: cartNotice(nextToken, merged.totalQuantity, merged.capped),
    };
  }

  async function createCart(amount: number): Promise<CreateCartOutcome> {
    const body: CreateCartRequest = {
      items: [{ product_id: productId, quantity: amount }],
    };
    const response = await fetch('/api/carts', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': idempotencyKey,
      },
      body: JSON.stringify(body),
    });
    const payload: unknown = await response.json().catch(() => null);

    if (!response.ok) {
      setErrorMessage(addToCartErrorMessage(errorCodeOf(payload)));
      return { kind: 'failed' };
    }

    const handoffUrl = readHandoffUrl(payload);
    const token = handoffUrl === null ? null : tokenFromHandoffUrl(handoffUrl);
    if (token === null) {
      setErrorMessage(COPY.errors.fallback);
      return { kind: 'failed' };
    }

    // 新建的车只有本次这一行；响应解析不到时按本次加入的件数处理。
    announceCartChanged(token, readCartUnitCount(payload) ?? amount);
    // 建车成功后轮换幂等键：旧车失效后再建车不会拿回同一辆。
    setIdempotencyKey(crypto.randomUUID());
    return { kind: 'created', token, notice: cartNotice(token, amount, false) };
  }

  async function handleAddToCart() {
    if (!purchasable || pending || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setErrorMessage(null);
    setNotice(null);

    try {
      const stored = readStoredCartToken();
      if (stored !== null) {
        const outcome = await addToExistingCart(stored, quantity);
        if (outcome.kind === 'added') {
          setStoredToken(stored);
          setNotice(outcome.notice);
          setQuantity(1);
          return;
        }
        if (outcome.kind === 'failed') return;
        // unusable：旧车留着也没用，忘掉它再新建。
        clearStoredCartToken();
        setStoredToken(null);
      }

      const created = await createCart(quantity);
      if (created.kind === 'created') {
        writeStoredCartToken(created.token);
        setStoredToken(created.token);
        setNotice(created.notice);
        setQuantity(1);
      }
    } catch {
      // 网络层失败：保留当前车与幂等键，再按一次是重试。
      setErrorMessage(COPY.errors.fallback);
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  const buttonLabel = (() => {
    if (pending) return COPY.submitting;
    if (unavailableLabel !== null) return unavailableLabel;
    // 失败后按钮改成重试文案，但保留同一把幂等键（见上）。
    if (errorMessage !== null) return COPY.retry;
    return COPY.addToCart;
  })();

  return (
    <div className="mt-4.5">
      {purchasable ? (
        <div
          role="group"
          aria-label={COPY.quantityGroupLabel}
          className="inline-flex h-10 items-center overflow-hidden rounded-ds border border-edge bg-card"
        >
          <button
            type="button"
            aria-label={COPY.quantityDecrease}
            disabled={quantity <= 1 || pending}
            onClick={() => setQuantity((current) => Math.max(1, current - 1))}
            className="inline-flex h-full w-[38px] items-center justify-center text-title leading-none text-cocoa transition-colors enabled:hover:bg-pill enabled:hover:text-brown-ink disabled:cursor-not-allowed disabled:text-edge-strong"
          >
            −
          </button>
          <span
            aria-live="polite"
            className="min-w-[34px] text-center text-copy tabular-nums text-brown-ink"
          >
            {quantity}
          </span>
          <button
            type="button"
            aria-label={COPY.quantityIncrease}
            disabled={quantity >= maxQuantity || pending}
            onClick={() =>
              setQuantity((current) => Math.min(maxQuantity, current + 1))
            }
            className="inline-flex h-full w-[38px] items-center justify-center text-title leading-none text-cocoa transition-colors enabled:hover:bg-pill enabled:hover:text-brown-ink disabled:cursor-not-allowed disabled:text-edge-strong"
          >
            +
          </button>
        </div>
      ) : null}

      <button
        type="button"
        onClick={() => void handleAddToCart()}
        disabled={!purchasable || pending}
        aria-busy={pending}
        className="mt-3 flex h-cta w-full items-center justify-center rounded-ds bg-brand-orange px-5 text-copy font-semibold tracking-[0.03em] text-white transition-colors enabled:hover:bg-brand-orange-hover disabled:cursor-not-allowed disabled:opacity-40"
        data-on-brand-orange=""
      >
        {buttonLabel}
      </button>

      {unavailableReason !== null ? (
        <p className="mt-2 text-note leading-[1.6] text-mut">{unavailableReason}</p>
      ) : null}

      {purchasable && quantityLimitNote !== null ? (
        <p className="mt-2 text-note leading-[1.6] text-mut">{quantityLimitNote}</p>
      ) : null}

      {/*
        加购后不跳转：一句「已加入」+ 去购物车的链接。
        role=status 让读屏也能听到加购成功（不是只变颜色）。
      */}
      {notice !== null ? (
        <p
          role="status"
          className="mt-2 text-note leading-[1.6] text-cocoa"
        >
          {notice.message}
          <a
            href={notice.cartHref}
            className="ml-1.5 font-semibold text-brown-ink underline decoration-1 underline-offset-4 transition-colors hover:text-cocoa"
          >
            {COPY.viewCart}
          </a>
        </p>
      ) : storedToken !== null ? (
        // 同一标签页里已经有车：给一个低干扰的入口，避免刷新后找不到购物车。
        <a
          href={`/c/${encodeURIComponent(storedToken)}`}
          className="mt-2 inline-flex min-h-8 items-center text-note font-semibold text-cocoa underline decoration-1 underline-offset-4 transition-colors hover:text-brown-ink"
        >
          {COPY.openCart}
        </a>
      ) : null}

      {errorMessage !== null ? (
        <p role="alert" className="mt-2 text-note leading-[1.6] text-cocoa">
          {errorMessage}
        </p>
      ) : null}
    </div>
  );
}
