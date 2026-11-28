/**
 * 購物車「件數」的唯一口徑（D-25 修訂）。
 *
 * 件數 = 所有商品行的 `quantity` 之和（**總件數**），不是商品行數／種類數：
 * - 同一商品 3 件 → 3 件；
 * - 兩種商品各 1 件 → 2 件；
 * - 空車 → 0 件。
 *
 * 頁頭角標、「共 N 件」標籤、加購後的 live region 與事件 payload 全部走這裡，
 * 避免出現第二套口徑。形狀解析與容錯在 `header-cart.ts`（`read*UnitCount`），
 * 本模組只做加法，不碰金額、庫存或報價。
 */

/** 參與計數的一行商品：只需要數量（CartItemDto / 訂單行都符合）。 */
export interface CartQuantityLine {
  quantity: number;
}

/** 總件數 = Σ quantity；空車 = 0。 */
export function totalCartUnits(lines: readonly CartQuantityLine[]): number {
  return lines.reduce((sum, line) => sum + line.quantity, 0);
}
