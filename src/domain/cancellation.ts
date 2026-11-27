/**
 * 取消窗口的纯规则（spec 0002「取消 Order」）。
 *
 * 窗口以每张订单的 `cancel_deadline` 为唯一依据：这里不重算窗口长度，
 * 也不读系统时钟——`now` 由调用方注入（页面、接口、测试共用同一个入参）。
 *
 * 边界：`now <= cancel_deadline` 视为窗口仍开（与「过一秒返回 409」互补）；
 * 已取消是绝对状态，状态不是 confirmed 时窗口一律视为关闭。
 *
 * 这两条规则同时被领域用例（`order-cancel.ts`）与收据页视图模型使用，
 * 所以放在一个不依赖数据库、不依赖 React 的模块里。
 */

export interface CancelWindowState {
  /** 只有 confirmed 的订单可以取消。 */
  status: 'confirmed' | 'cancelled';
  /** 取消截止时刻（epoch 毫秒）。 */
  cancelDeadlineMs: number;
}

function assertEpochMs(value: number, label: string): void {
  if (!Number.isFinite(value)) {
    throw new TypeError(`${label} 必须是有限的 epoch 毫秒，收到 ${String(value)}`);
  }
}

/** 是否仍可取消：订单未取消，且 now 没有越过 cancel_deadline。 */
export function isWithinCancelWindow(
  state: CancelWindowState,
  nowMs: number,
): boolean {
  assertEpochMs(state.cancelDeadlineMs, 'cancelDeadlineMs');
  assertEpochMs(nowMs, 'nowMs');
  return state.status === 'confirmed' && nowMs <= state.cancelDeadlineMs;
}

/** 剩余分钟（向下取整、不小于 0）；窗口已过返回 0。 */
export function cancelWindowRemainingMinutes(
  cancelDeadlineMs: number,
  nowMs: number,
): number {
  assertEpochMs(cancelDeadlineMs, 'cancelDeadlineMs');
  assertEpochMs(nowMs, 'nowMs');
  return Math.max(0, Math.floor((cancelDeadlineMs - nowMs) / 60_000));
}
