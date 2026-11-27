'use client';

/**
 * 详情页「加入購物車」客户端岛——本页唯一的交互。
 *
 * 行为约定（spec 0001「加入購物車（写路径二）」）：
 * - 调已有的 `POST /api/carts`，渠道由服务端按入口判定为 `web`，请求体里不出现；
 * - `Idempotency-Key` 每次**页面加载**生成一次（不是每次点击）：双击/失败重试
 *   复用同一把钥匙，服务端因此最多建出一辆车；
 * - 成功立即用响应里的 `handoff_url` 做客户端跳转，不留在详情页；
 * - 请求进行中禁用按钮；失败解析统一错误信封的 `code`，映射成人话并允许重试；
 * - 数量上限由视图模型给定（`min(可售量, 10)`），这里只把步进器夹在 1..上限。
 *
 * 文案与错误映射来自 `_components/product-detail-copy`：客户端只 import 纯文案，
 * 不会把 domain/pricing、money 或目录视图模型带进浏览器 bundle。
 */

import { useState } from 'react';
import type { CreateCartRequest } from '../../../contracts/cart';
import {
  addToCartErrorMessage,
  PRODUCT_DETAIL_COPY,
} from '../../_components/product-detail-copy';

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

/** 从统一错误信封里读稳定的 `code`；形状不对时返回 null → 兜底文案。 */
function readErrorCode(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const error = (payload as { error?: unknown }).error;
  if (typeof error !== 'object' || error === null) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

/** 成功响应是 CartDto；只取跳转需要的 `handoff_url`。 */
function readHandoffUrl(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const handoffUrl = (payload as { handoff_url?: unknown }).handoff_url;
  return typeof handoffUrl === 'string' && handoffUrl !== '' ? handoffUrl : null;
}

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
  /**
   * 每次页面加载生成一次。重试/双击复用同一把钥匙，服务端幂等因此成立；
   * 若改成每次点击新生成，连点两次就会建出两辆车。
   */
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  async function handleAddToCart() {
    if (!purchasable || pending) return;

    setPending(true);
    setErrorMessage(null);

    try {
      const body: CreateCartRequest = {
        items: [{ product_id: productId, quantity }],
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

      if (response.ok) {
        const handoffUrl = readHandoffUrl(payload);
        if (handoffUrl === null) {
          setErrorMessage(COPY.errors.fallback);
          return;
        }
        // 车已经建好：直接落到它的交接页，不在详情页等 toast。
        window.location.assign(handoffUrl);
        return;
      }

      setErrorMessage(addToCartErrorMessage(readErrorCode(payload)));
    } catch {
      // 网络层失败也保留同一把幂等键：再按一次是重试，不是建第二辆车。
      setErrorMessage(COPY.errors.fallback);
    } finally {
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
        onClick={handleAddToCart}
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

      {errorMessage !== null ? (
        <p role="alert" className="mt-2 text-note leading-[1.6] text-cocoa">
          {errorMessage}
        </p>
      ) : null}
    </div>
  );
}
