/**
 * 頁頭動作區 icon 按鈕的共用樣式（spec 0005；唯一來源
 * `docs/prototypes/header-actions/header-actions.html` §02/§06）。
 *
 * 44×44、4px 圓角、22 icon、hover 底 `--pill` 且顏色不變；空車態 `--mut`、
 * 無 hover 底、`cursor: default`。focus-visible 由 globals.css 的 2px 深棕
 * 外框統一提供，這裡不重寫。
 *
 * 放在一般 `.ts`（不是 `'use client'`）讓 server 的會員按鈕與 client 的購物車
 * 島共用同一串 class，避免兩邊各抄一份而漂移。
 */
const BASE_ICON_BUTTON_CLASS =
  'relative inline-flex h-tap w-tap shrink-0 items-center justify-center rounded-ds transition-colors duration-[160ms] ease-out';

/** `disabled` = 空車 / 未解析：低調色、無 hover 回饋，但仍可聚焦。 */
export function headerIconButtonClass(disabled: boolean): string {
  return disabled
    ? `${BASE_ICON_BUTTON_CLASS} cursor-default text-mut`
    : `${BASE_ICON_BUTTON_CLASS} text-brown-ink hover:bg-pill`;
}

/**
 * 角標：min 17×17、4px 圓角、top 6 / right 4、深棕底白字 10px / 700、
 * tabular-nums、2px `--card` 描邊（原型 §02）。絕對定位不佔排版空間。
 */
export const HEADER_CART_BADGE_CLASS =
  'absolute top-1.5 right-1 inline-block h-[17px] min-w-[17px] rounded-ds bg-brown-ink px-1 text-center text-micro leading-[17px] font-bold whitespace-nowrap tabular-nums text-card shadow-[0_0_0_2px_var(--color-card)]';
