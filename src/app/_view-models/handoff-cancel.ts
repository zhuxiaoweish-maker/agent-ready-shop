/** 收据态上的取消模型（spec 0002「取消 Order」，页面接入归 spec 0001）。
 *
 * 判定只有一条：订单仍 `confirmed` 且 `now <= cancel_deadline`
 * （`domain/cancellation.ts` 的纯规则，领域用例用的是同一份实现）。
 * `now` 由页面注入，模型不读系统时钟；文案只依赖 `cancel_deadline` 与
 * `now`，不重算窗口长度。
 */

import type { OrderDto } from '../../contracts/order';
import {
  cancelWindowRemainingMinutes,
  isWithinCancelWindow,
} from '../../domain/cancellation';
import { HANDOFF_COPY } from './handoff-copy';
import { taipeiClock } from './time';

/**
 * 收据态上的取消模型（spec 0002「取消 Order」，页面接入归 spec 0001）。
 *
 * 判定只有一条：订单仍 `confirmed` 且 `now <= cancel_deadline`
 * （`domain/cancellation.ts` 的纯规则，领域用例用的是同一份实现）。
 * `now` 由页面注入，模型不读系统时钟，所以窗口文案可以单测。
 *
 * 已取消是绝对状态：`canCancel === false` 且给 `cancelledLabel`；窗口已关但
 * 订单仍 confirmed 时给 `closedLabel`，说明为什么没有按钮。
 */
export interface HandoffReceiptCancel {
  /** POST 目标；token 只用于拼路径，不渲染成可见文本。 */
  endpoint: string;
  canCancel: boolean;
  ctaLabel: string;
  /** 请求进行中的按钮文案。 */
  busyLabel: string;
  /** 窗口内：「可取消至 12:41（剩 28 分）」；其余为 null。 */
  windowLabel: string | null;
  /** 仍 confirmed 但窗口已关：一句解释；其余为 null。 */
  closedLabel: string | null;
  /** 已取消：一句状态说明；其余为 null。 */
  cancelledLabel: string | null;
}

/**
 * 取消模型：窗口内给截止钟点与剩余分钟，超窗给解释，已取消给状态说明。
 *
 * 窗口判定与剩余分钟都来自 `domain/cancellation.ts`（与领域用例同一份实现），
 * `now` 由页面注入——同一个 now 总是得到同一段文案。文案不重算窗口长度，
 * 也不读 `created_at`。
 */
export function buildCancel(
  token: string,
  order: OrderDto,
  now: Date,
): HandoffReceiptCancel {
  const base = {
    endpoint: `/api/handoffs/${encodeURIComponent(token)}/cancel`,
    ctaLabel: HANDOFF_COPY.cancel.cta,
    busyLabel: HANDOFF_COPY.cancel.busy,
  };

  if (order.status === 'cancelled') {
    return {
      ...base,
      canCancel: false,
      windowLabel: null,
      closedLabel: null,
      cancelledLabel: HANDOFF_COPY.cancel.cancelled,
    };
  }

  const deadline = new Date(order.cancel_deadline);
  const deadlineMs = deadline.getTime();
  const nowMs = now.getTime();
  const deadlineClock = taipeiClock(deadline);

  // 数据脏了（deadline 不可解析）时不要把 NaN 塞给领域函数；只说期限已过。
  if (deadlineClock === null) {
    return {
      ...base,
      canCancel: false,
      windowLabel: null,
      closedLabel: HANDOFF_COPY.cancel.closedUnknown,
      cancelledLabel: null,
    };
  }

  const canCancel = isWithinCancelWindow(
    { status: order.status, cancelDeadlineMs: deadlineMs },
    nowMs,
  );

  if (canCancel) {
    return {
      ...base,
      canCancel: true,
      windowLabel: HANDOFF_COPY.cancel.window(
        deadlineClock,
        cancelWindowRemainingMinutes(deadlineMs, nowMs),
      ),
      closedLabel: null,
      cancelledLabel: null,
    };
  }

  return {
    ...base,
    canCancel: false,
    windowLabel: null,
    closedLabel: HANDOFF_COPY.cancel.closed(deadlineClock),
    cancelledLabel: null,
  };
}
