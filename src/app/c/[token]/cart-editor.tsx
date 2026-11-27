'use client';

/**
 * 购物车行项目的编辑岛：数量 −/+、移除、重新报价提示。
 *
 * 只有 review 态会挂这个组件（收据 / 空车 / 作废都不渲染数量与移除动作）。
 *
 * 边界：
 * - 写路径仍是 `PATCH /api/carts/[id]`（绝对清单，web-only）——不新开端点，
 *   也不在客户端自己改报价；
 * - 成功后用 `router.refresh()` 从服务端拿新报价，金额仍只来自服务端渲染；
 * - 客户端只做格式化（`formatTWD`）与错误码转文案，不做任何金额运算；
 * - 失败时保留当前显示，只把错误码映射成一句人话。
 *
 * 减号语义：数量 1 时再按一次 = 从绝对清单里移除这一行（不存在数量 0）。
 */

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { formatTWD } from '../../../lib/money';
import {
  HANDOFF_COPY,
  updateCartErrorMessage,
  type HandoffCartItem,
} from '../../_view-models/handoff';

interface CartEditorProps {
  cartId: string;
  items: readonly HandoffCartItem[];
}

/** PATCH 请求体的行形状（snake_case，与契约一致）。 */
interface CartLine {
  product_id: string;
  quantity: number;
}

interface RepricedNotice {
  /** 服务端重新报价后的总额；读不到时为 null（仍提示，但不播报数字）。 */
  totalLabel: string | null;
}

function errorCodeOf(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return null;
  const error = (body as { error?: unknown }).error;
  if (typeof error !== 'object' || error === null) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

function quoteTotalOf(body: unknown): number | null {
  if (typeof body !== 'object' || body === null) return null;
  const quote = (body as { quote?: unknown }).quote;
  if (typeof quote !== 'object' || quote === null) return null;
  const total = (quote as { total?: unknown }).total;
  return typeof total === 'number' && Number.isSafeInteger(total) ? total : null;
}

export function CartEditor({ cartId, items }: CartEditorProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [notice, setNotice] = useState<RepricedNotice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const announceTimer = useRef<number | null>(null);
  const hideTimer = useRef<number | null>(null);

  const busy = isSubmitting || isPending;

  useEffect(() => {
    return () => {
      if (announceTimer.current !== null) window.clearTimeout(announceTimer.current);
      if (hideTimer.current !== null) window.clearTimeout(hideTimer.current);
    };
  }, []);

  function clearTimers() {
    if (announceTimer.current !== null) {
      window.clearTimeout(announceTimer.current);
      announceTimer.current = null;
    }
    if (hideTimer.current !== null) {
      window.clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
  }

  /**
   * 先清空再写入，确保连续两次改车即使总额相同也会被 aria-live 再播报一次。
   * 6 秒后淡出提示，避免它一直挂在一个已经不是「刚刚」的状态上。
   */
  function showRepriced(totalLabel: string | null) {
    clearTimers();
    setNotice(null);
    announceTimer.current = window.setTimeout(() => {
      announceTimer.current = null;
      setNotice({ totalLabel });
      hideTimer.current = window.setTimeout(() => {
        hideTimer.current = null;
        setNotice(null);
      }, 6_000);
    }, 30);
  }

  async function submit(next: readonly CartLine[]) {
    if (inFlight.current) return;
    inFlight.current = true;
    setIsSubmitting(true);
    setError(null);

    try {
      const response = await fetch(`/api/carts/${encodeURIComponent(cartId)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ items: next }),
      });
      const body: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        // 失败不破坏当前显示：数量与金额都还是服务端上一次渲染的样子。
        setError(updateCartErrorMessage(errorCodeOf(body)));
        return;
      }

      const total = quoteTotalOf(body);
      showRepriced(total === null ? null : formatTWD(total));
      // 金额、件数、有效期都以服务端重新渲染为准；客户端不自己改数。
      startTransition(() => {
        router.refresh();
      });
    } catch {
      setError(updateCartErrorMessage(undefined));
    } finally {
      inFlight.current = false;
      setIsSubmitting(false);
    }
  }

  function nextLines(productId: string, quantity: number | null): CartLine[] {
    const next: CartLine[] = [];
    for (const item of items) {
      if (item.productId !== productId) {
        next.push({ product_id: item.productId, quantity: item.quantity });
        continue;
      }
      if (quantity !== null) {
        next.push({ product_id: item.productId, quantity });
      }
    }
    return next;
  }

  function decrease(item: HandoffCartItem) {
    if (busy) return;
    // 数量 1 再减 = 移除这一行（下限 1，不存在数量 0）。
    void submit(nextLines(item.productId, item.quantity > 1 ? item.quantity - 1 : null));
  }

  function increase(item: HandoffCartItem) {
    if (busy || !item.editor.canIncrease) return;
    void submit(nextLines(item.productId, item.quantity + 1));
  }

  function remove(item: HandoffCartItem) {
    if (busy) return;
    void submit(nextLines(item.productId, null));
  }

  return (
    <>
      <ul className="px-panel md:px-panel-lg" aria-busy={busy}>
        {items.map((item, index) => {
          const editor = item.editor;
          const reasonId = `qty-reason-${index}`;

          return (
            <li
              key={item.productId}
              className="grid grid-cols-[64px_minmax(0,1fr)_auto] grid-rows-[auto_auto] items-start gap-x-3 gap-y-2 border-t border-dotted border-dot py-4 first:border-t-0 md:grid-cols-[72px_minmax(0,1fr)_96px_112px_48px] md:grid-rows-1 md:items-center md:gap-x-3.5 md:py-[18px]"
            >
              <span
                aria-hidden="true"
                className="col-start-1 row-span-2 row-start-1 grid h-16 w-16 place-items-center border border-brown-ink/[0.06] bg-tile text-label tracking-[0.08em] text-brown-ink md:col-start-1 md:row-span-1 md:h-[72px] md:w-[72px]"
              >
                {item.thumbLabel}
              </span>

              <span className="col-start-2 row-start-1 min-w-0 md:col-start-2">
                <span className="block text-copy-lg leading-[1.4] font-medium tracking-[0.01em] text-brown-ink md:text-[15.5px]">
                  {item.name}
                </span>
                {item.specLabel !== null ? (
                  <span className="mt-0.5 block text-[12.5px] leading-normal text-mut md:text-note-lg">
                    {item.specLabel}
                  </span>
                ) : null}
              </span>

              <span className="col-start-3 row-start-1 text-right text-note-lg font-semibold whitespace-nowrap tabular-nums text-brown-ink md:col-start-3">
                {item.unitPriceLabel}
              </span>

              <span className="col-start-2 row-start-2 flex flex-col items-start gap-1 md:col-start-4 md:row-start-1 md:items-center">
                <span
                  role="group"
                  aria-label={editor.quantityGroupLabel}
                  className="inline-flex h-10 items-center overflow-hidden rounded-ds border border-edge bg-card"
                >
                  <button
                    type="button"
                    onClick={() => decrease(item)}
                    disabled={busy || !editor.canDecrease}
                    aria-label={editor.decreaseAriaLabel}
                    aria-describedby={
                      editor.unavailableReason !== null ? reasonId : undefined
                    }
                    className="inline-flex h-full w-[34px] items-center justify-center text-[15px] leading-none text-cocoa transition-colors hover:bg-pill hover:text-brown-ink disabled:cursor-not-allowed disabled:text-edge-strong disabled:hover:bg-transparent"
                  >
                    −
                  </button>
                  <span className="min-w-[30px] text-center text-[13px] tabular-nums text-brown-ink">
                    {item.quantity}
                  </span>
                  <button
                    type="button"
                    onClick={() => increase(item)}
                    disabled={busy || !editor.canIncrease}
                    aria-label={editor.increaseAriaLabel}
                    aria-describedby={
                      editor.unavailableReason !== null ? reasonId : undefined
                    }
                    className="inline-flex h-full w-[34px] items-center justify-center text-[15px] leading-none text-cocoa transition-colors hover:bg-pill hover:text-brown-ink disabled:cursor-not-allowed disabled:text-edge-strong disabled:hover:bg-transparent"
                  >
                    +
                  </button>
                </span>

                {editor.unavailableReason !== null ? (
                  <span id={reasonId} className="text-[11.5px] leading-normal text-mut">
                    {editor.unavailableReason}
                  </span>
                ) : null}
              </span>

              <button
                type="button"
                onClick={() => remove(item)}
                disabled={busy}
                aria-label={editor.removeAriaLabel}
                className="col-start-3 row-start-2 min-h-[40px] justify-self-end px-0.5 text-[12.5px] text-mut transition-colors hover:text-save hover:underline disabled:cursor-not-allowed disabled:text-edge-strong md:col-start-5 md:row-start-1 md:min-h-0"
              >
                {HANDOFF_COPY.editor.remove}
              </button>
            </li>
          );
        })}
      </ul>

      <div className="border-t border-dotted border-dot px-panel py-3 md:px-panel-lg">
        <p
          role="status"
          aria-live="polite"
          className="min-h-[17px] text-meta font-semibold text-green-ink"
        >
          {busy ? (
            <span className="text-mut">{HANDOFF_COPY.editor.updating}</span>
          ) : notice !== null ? (
            notice.totalLabel === null
              ? HANDOFF_COPY.editor.repriced
              : HANDOFF_COPY.editor.repricedAnnounce(notice.totalLabel)
          ) : null}
        </p>
        {error !== null ? (
          <p role="alert" className="mt-1 text-note leading-relaxed text-brown-ink">
            {error}
          </p>
        ) : null}
      </div>
    </>
  );
}
