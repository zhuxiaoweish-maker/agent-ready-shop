/**
 * 商品详情页与「加入購物車」按钮的可见文案。
 *
 * 为什么单独放在 `.ts` 模块，而不是并进 `_view-models/product-detail.ts`：
 * 客户端岛只需要文案与错误码映射，不该因此把 `domain/pricing`、money 与
 * 目录视图模型一起拖进浏览器 bundle。页面与视图模型都从这里取同一份文案，
 * D-12 的守卫测试也扫同一个对象（与 `_components/copy.ts` 同一范式）。
 *
 * D-12：详情页没有折扣行，因此这里一个 `AI` / `助理` 都不该出现。
 */

/** 详情页出现的站内路径；`返回列表` 指向商品列表。 */
export const PRODUCT_DETAIL_HREFS = {
  catalog: '/',
} as const;

export const PRODUCT_DETAIL_COPY = {
  metaTitle: '商品詳情｜SHEPHERD',
  backToCatalog: '返回列表',
  breadcrumbAriaLabel: '麵包屑',
  breadcrumbSeparator: '/',
  priceNote: '已含稅・TWD 整數元',
  specTitle: '商品規格',
  descriptionTitle: '商品說明',
  stockLabel: (quantity: number) => `可售 ${quantity} 件`,
  /** 无限库存不说假数字（stock === -1 不是可售量）。 */
  stockUnlimited: '充足',
  snapshotLabel: '快照',
  snapshotTime: (clock: string) => `${clock}（UTC+8）`,
  snapshotTimeUnknown: '（UTC+8）',
  /** 数量步进与加购按钮。 */
  quantityGroupLabel: '購買數量',
  quantityDecrease: '減少數量',
  quantityIncrease: '增加數量',
  quantityCapNote: (max: number) => `單次最多 ${max} 件`,
  quantityStockNote: (max: number) => `最多可買 ${max} 件`,
  addToCart: '加入購物車',
  submitting: '加入中…',
  retry: '再試一次',
  /**
   * 同车累加（推翻 D-14：加购后不再跳购物车页）。
   * `total` 是车里所有商品的数量合计，`max` 是单件商品上限。
   */
  addedToCart: (total: number) => `已加入購物車・車內共 ${total} 件`,
  addedToCartCapped: (total: number, max: number) =>
    `已加入購物車・車內共 ${total} 件（已達單品上限 ${max} 件）`,
  maxReached: (max: number) =>
    `這件商品已在車內 ${max} 件，達到單品上限，數量沒有變更。`,
  viewCart: '前往購物車',
  /** 同一标签页里已经有车时，详情页上常驻的入口。 */
  openCart: '查看購物車',
  /**
   * 三种禁用态各有独立文案（暫未開售 / 已售完 / 尚未開賣）。
   * `label` 是按钮上的短状态，`reason` 是按钮下面那句解释。
   */
  unavailable: {
    notOnSale: {
      label: '暫未開售',
      reason: '此商品暫未開售，目前無法加入購物車。',
    },
    soldOut: {
      label: '已售完',
      reason: '此商品已售完，目前無法加入購物車。',
    },
    upcoming: {
      label: '尚未開賣',
      reason: '此商品尚未開賣，目前無法加入購物車。',
      reasonWithSale: (saleLabel: string) =>
        `此商品尚未開賣（${saleLabel}），目前無法加入購物車。`,
    },
  },
  reviews: {
    title: '顧客評價',
    averageTitle: '平均評分',
    countLabel: (count: number) => `共 ${count} 則`,
    empty: '目前還沒有評價',
    foldLabel: (count: number) => `展開全部 ${count} 則`,
    ratingLabel: (rating: number) => `${rating} 星`,
  },
  errors: {
    insufficientStock: '這件商品的可售量剛剛被買走了，請稍後再試一次。',
    rateLimited: '操作太頻繁，請稍等一分鐘再試一次。',
    invalidInput: '請求格式不正確，請重新整理頁面再試一次。',
    productNotFound: '這件商品已下架，請回到列表重新選擇。',
    productNotReservable: '這件商品目前無法購買，請稍後再試一次。',
    idempotencyConflict: '重複的請求內容不一致，請重新整理頁面再試一次。',
    fallback: '加入購物車失敗，請再試一次。',
  },
  notFound: {
    title: '這件商品不存在',
    message: '商品可能已下架，或網址上的商品編號有誤。',
    back: '返回商品列表',
  },
} as const;

/**
 * 把统一错误信封里的 `code` 映射成人话。
 *
 * 只认契约里的稳定 `code`，不解析服务端 `message`；未列出的码（包括 `null`，
 * 即响应体不是错误信封）一律落到显式兜底文案，绝不返回空串。
 */
export function addToCartErrorMessage(code: string | null): string {
  switch (code) {
    case 'INSUFFICIENT_STOCK':
      return PRODUCT_DETAIL_COPY.errors.insufficientStock;
    case 'RATE_LIMITED':
      return PRODUCT_DETAIL_COPY.errors.rateLimited;
    case 'INVALID_INPUT':
      return PRODUCT_DETAIL_COPY.errors.invalidInput;
    case 'PRODUCT_NOT_FOUND':
      return PRODUCT_DETAIL_COPY.errors.productNotFound;
    case 'PRODUCT_NOT_RESERVABLE':
      return PRODUCT_DETAIL_COPY.errors.productNotReservable;
    case 'IDEMPOTENCY_CONFLICT':
      return PRODUCT_DETAIL_COPY.errors.idempotencyConflict;
    default:
      return PRODUCT_DETAIL_COPY.errors.fallback;
  }
}
