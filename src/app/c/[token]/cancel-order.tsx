'use client';

/**
 * 收据页的取消岛（`/c/<token>` 收据态唯一写入口）。
 *
 * 只有窗口内（订单 confirmed 且页面渲染时 `now <= cancel_deadline`）才挂载，
 * 判定在纯视图模型里（`_view-models/handoff.ts` 的 `cancel.canCancel`）；
 * 本组件不自己算窗口、不读时钟。
 *
 * 边界：
 * - 写路径是 `POST /api/handoffs/<token>/cancel`（web-only，与成交端点共用
 *   同一套来源护栏），不新开端点、不带请求体、不自造幂等键——取消是绝对状态，
 *   重复调用返回同一张已取消的订单；
 * - 成功后 `router.refresh()`：同一条链接由 server 重渲染成「已取消」的收据，
 *   金额快照与按钮状态都跟着服务端走，客户端不自己改数；
 * - 失败只把错误码映射成一句人话（`cancelOrderErrorMessage`），按钮可以重试；
 * - 文案全部来自视图模型的 props，JSX 不写死中文字符串（D-12 的守卫可扫到）。
 */

import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';
import { cancelOrderErrorMessage } from '../../_view-models/handoff';

export interface CancelOrderLabels {
  cta: string;
  busy: string;
  /** 窗口内的剩余时间文案；窗口模型不完整时为 null（只渲染按钮）。 */
  windowLabel: string | null;
}

export interface CancelOrderProps {
  /** 取消端点路径；token 只用于拼路径，不渲染成可见文本。 */
  endpoint: string;
  labels: CancelOrderLabels;
}

/** 从统一错误信封里读稳定的 `code`；形状不对时返回 null → 兜底文案。 */
function readErrorCode(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const error = (payload as { error?: unknown }).error;
  if (typeof error !== 'object' || error === null) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

export function CancelOrder({ endpoint, labels }: CancelOrderProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [isRefreshing, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const busy = pending || isRefreshing;

  async function submit() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError(null);

    try {
      const response = await fetch(endpoint, { method: 'POST' });
      if (!response.ok) {
        // 失败不改变当前收据：订单仍是 confirmed，按钮可以再按一次。
        const payload: unknown = await response.json().catch(() => null);
        setError(cancelOrderErrorMessage(readErrorCode(payload)));
        return;
      }
      // 成功：让服务端重渲染同一条链接（收据变「已取消」、按钮消失）。
      startTransition(() => {
        router.refresh();
      });
    } catch {
      // 网络层失败同样保留收据，再按一次就是重试。
      setError(cancelOrderErrorMessage(undefined));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <div>
      {labels.windowLabel !== null ? (
        <p className="mb-2 text-note leading-[1.6] text-mut">
          {labels.windowLabel}
        </p>
      ) : null}

      <button
        type="button"
        onClick={() => void submit()}
        disabled={busy}
        aria-busy={busy}
        className="flex h-cta w-full items-center justify-center rounded-ds border border-edge bg-card px-5 text-copy font-semibold text-brown-ink transition-colors enabled:hover:border-cocoa disabled:cursor-not-allowed disabled:opacity-40"
      >
        {busy ? labels.busy : labels.cta}
      </button>

      {error !== null ? (
        <p
          role="alert"
          className="mt-2 rounded-ds border border-line bg-paper px-3 py-2 text-note leading-[1.6] text-brown-ink"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
