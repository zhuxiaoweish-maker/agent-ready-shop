/** 交接链接页（`/c/<token>`）的页面可见文案与错误码映射。
 *
 * 文案集中在这一个模块里产出，D-12 的守卫测试才能扫到全部字符串；错误码
 * 映射是纯函数（未知码落到显式兜底，不渲染空串），不需要 DOM 就能测。
 *
 * 从 `handoff.ts` 拆出：四态装配与文案是两类关注点，改文案不该碰到状态机。
 */

/** 页面可见文案集中在这里产出，D-12 的守卫测试才能扫到全部字符串。 */
export const HANDOFF_COPY = {
  metaTitle: '購物車｜SHEPHERD',
  cartTitle: '購物車',
  itemsTitle: '商品明細',
  itemColumns: { product: '商品', unitPrice: '單價', quantity: '數量' },
  amountsTitle: '訂購金額',
  backToProducts: '回到商品頁',
  checkoutCta: '前往結帳',
  checkoutNote: '下一步才需要填寫收貨資訊',
  amountLabels: {
    subtotal: '商品總計',
    thresholdDiscount: '優惠折扣',
    shipping: '運費',
    agentDiscount: 'AI 助理 95 折',
    total: '訂購總額',
  },
  agentDiscountNote: '・由 AI 助理建立報價時套用',
  emptyTitle: '這輛購物車是空的',
  emptyMessage: '請重新建立一輛購物車，或回到商品頁自己建立。',
  voidTitle: '這輛購物車已被作廢',
  voidMessage: '無法成交。請重新建立一輛購物車。',
  receiptBadge: '已完成',
  cancelledBadge: '已取消',
  receiptSubtitle: '訂單已成立・請保存此連結，永久有效',
  cancelledSubtitle: '訂單已取消・請保存此連結，永久有效',
  receiptItemsTitle: '成交明細',
  receiptAmountsTitle: '金額',
  recipientTitle: '收件資訊',
  recipientLabels: { name: '收件人', phone: '手機', address: '地址', email: 'Email' },
  paymentTitle: '付款',
  paymentDeclaration: '模擬付款，不會真實扣款',
  unitPrice: '單價',
  quantity: (value: number) => `× ${value}`,
  /** 「共 N 件」：N 是總件數（Σ quantity），唯一口徑在 `cart-count.ts`。 */
  count: (value: number) => `共 ${value} 件`,
  announceReceipt: '已完成・此連結永久有效',
  announceCancelled: '已取消・此連結永久有效',
  /**
   * 取消模型（spec 0002）。文案只依赖 `cancel_deadline` 与页面传入的 `now`：
   * 显示截止钟点与剩余分钟，**不推导窗口长度**（不拿 `cancel_deadline −
   * created_at` 算「30 分鐘」）。权威值始终是每张订单自己的 `cancel_deadline`。
   */
  cancel: {
    cta: '取消訂單',
    busy: '取消中…',
    window: (deadlineClock: string, remainingMinutes: number) =>
      `可取消至 ${deadlineClock}（剩 ${remainingMinutes} 分）`,
    closed: (deadlineClock: string) =>
      `已超過取消期限（${deadlineClock}），這張訂單不能再取消。`,
    /** 订单快照的截止时刻不可解析时的退路：只说期限已过，不编造钟点。 */
    closedUnknown: '已超過取消期限，這張訂單不能再取消。',
    cancelled: '這張訂單已取消，商品數量已回到可售庫存。',
    /** POST 取消失败的错误码 → 人话；未列出的码落到 fallback。 */
    errors: {
      CANCEL_WINDOW_CLOSED: '已超過取消期限，這張訂單不能取消。庫存沒有變動。',
      WEB_ONLY: '這個操作只接受來自本商店頁面的請求，請重新整理頁面再試一次。',
      CART_NOT_CONVERTIBLE: '這輛購物車沒有可取消的訂單。',
      CART_NOT_FOUND: '找不到這張訂單，請重新開啟交接連結。',
      INVALID_INPUT: '請求格式不正確，請重新整理後再試一次。',
      INTERNAL: '取消失敗，請稍後再試一次。',
      fallback: '取消沒有完成，請重新整理後再試一次。',
    },
  },
  validityUnknown: '報價有效期資訊不可用',
  validity: (clock: string, minutes: number | null) =>
    minutes === null
      ? `報價有效至 ${clock}`
      : `報價有效至 ${clock}（剩 ${minutes} 分）`,
  freeShippingReached: (threshold: string) => `已達免運門檻 ${threshold}`,
  freeShippingMissing: (threshold: string, fee: string) =>
    `未達免運門檻 ${threshold}・運費 ${fee}`,
  editor: {
    repriced: '已重新報價',
    /** aria-live 播报：让读屏的人听到新总额。 */
    repricedAnnounce: (totalLabel: string) => `已重新報價・訂購總額 ${totalLabel}`,
    updating: '更新中…',
    quantityGroup: (name: string) => `${name} 數量`,
    decrease: (name: string) => `減少 ${name} 的數量`,
    decreaseToRemove: (name: string) => `減少 ${name} 的數量並移出購物車`,
    increase: (name: string) => `增加 ${name} 的數量`,
    remove: '移除',
    removeProduct: (name: string) => `移除 ${name}`,
    unavailable: (statusLabel: string) => `${statusLabel}，無法調整數量`,
    productUnavailable: '商品資訊不可用，無法調整數量',
    /** PATCH 失败的错误码 → 人话；未知码落到 fallback，不渲染空串。 */
    errors: {
      INSUFFICIENT_STOCK: '可售量不足，數量沒有變更。請重新整理後再試。',
      WEB_ONLY: '這個操作只接受來自本商店頁面的請求。',
      CART_NOT_FOUND: '找不到這輛購物車。',
      CART_NOT_CONVERTIBLE: '這輛購物車已經不能修改。',
      PRODUCT_NOT_FOUND: '有一件商品已不存在，請將它移除。',
      PRODUCT_NOT_RESERVABLE: '這件商品目前無法購買。',
      INVALID_INPUT: '數量或請求格式不正確，請重新整理後再試。',
      RATE_LIMITED: '操作太頻繁，請稍後再試。',
      INTERNAL: '更新失敗，請稍後再試。',
      fallback: '操作沒有完成，請重新整理後再試。',
    },
  },
} as const;

/**
 * 改车失败的错误码 → 人话。
 *
 * 覆盖 PATCH 当前可能返回的业务码；未知码（契约只增不改）落到显式兜底，
 * 不允许渲染空串。映射是纯函数，所以不需要 DOM 就能测。
 */
export function updateCartErrorMessage(code: string | null | undefined): string {
  if (code === null || code === undefined) {
    return HANDOFF_COPY.editor.errors.fallback;
  }
  const messages: Readonly<Record<string, string>> = HANDOFF_COPY.editor.errors;
  return messages[code] ?? HANDOFF_COPY.editor.errors.fallback;
}

/**
 * 取消失败的错误码 → 人话（收据页的取消岛用）。
 *
 * 覆盖取消端点当前可能返回的业务码；`CANCEL_WINDOW_CLOSED` 与
 * `CART_NOT_CONVERTIBLE` 各有独立文案（story 39：过期不该被说成「不能成交」）。
 * 未知码（契约只增不改）落到显式兜底，不允许渲染空串。
 */
export function cancelOrderErrorMessage(code: string | null | undefined): string {
  if (code === null || code === undefined) {
    return HANDOFF_COPY.cancel.errors.fallback;
  }
  const messages: Readonly<Record<string, string>> = HANDOFF_COPY.cancel.errors;
  return messages[code] ?? HANDOFF_COPY.cancel.errors.fallback;
}
