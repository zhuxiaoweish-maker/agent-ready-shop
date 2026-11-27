/**
 * 店铺外壳的可见文案。
 *
 * 单独放在 `.ts` 模块（不是组件文件）里，有两个目的：
 * 1. 视图模型的 D-12 文案守卫（见 `_view-models/catalog.test.ts`）可以像扫页面
 *    文案一样扫外壳文案，而不需要 import React；
 * 2. 后续三个页面复用外壳时，文案只有这一处可改。
 *
 * D-12 白名单之外不得出现 `AI` / `助理` —— 这里一句都没有。
 */
export const STORE_SHELL_COPY = {
  /** 字标；不是可翻译文案，但同样要过文案守卫。 */
  wordmark: 'SHEPHERD',
  homeAriaLabel: 'SHEPHERD 首頁',
  /** header 的搜寻入口（D-12：只能写「搜尋」）。 */
  search: '搜尋',
  searchAriaLabel: '搜尋商品',
  allProducts: '全部商品',
  footerNavAriaLabel: '頁尾導覽',
  footerRights: '© 2026 SHEPHERD. All rights reserved.',
  footerDemoNote: '本頁為設計演示，不提供真實交易。',
} as const;

/** 外壳里出现的站内路径。 */
export const STORE_SHELL_HREFS = {
  home: '/',
  /** 回到列表页并把焦点/视口带到搜寻框。 */
  search: '/#search',
} as const;

/**
 * 頁頭動作區（會員 / 購物車）的文案；設計來源
 * `docs/prototypes/header-actions/header-actions.html` §07 的 aria-label 表。
 *
 * 角標只顯示數字、沒有可見文案，數字本身由視圖模型決定（0 不顯示角標）；
 * 件數寫進購物車控制項的 `aria-label`，角標 `aria-hidden`，不重複朗讀。
 * D-12：這裡同樣不得出現 `AI` / `助理`。
 */
export const HEADER_ACTIONS_COPY = {
  /** 會員中心是佔位按鈕（D-25）：不加「尚未開放」可見文案，也不導航。 */
  memberAriaLabel: '會員中心',
  /** 空車 / 未解析：購物車不可點，仍保留 44×44 可聚焦區。 */
  emptyCartAriaLabel: '購物車，尚無商品',
  /** 有車：件數與頁面「共 N 件」同源（`cart.items.length`）。 */
  cartAriaLabel: (count: number) => `購物車，共 ${count} 件商品`,
} as const;
