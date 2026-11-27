/**
 * 商品列表页的纯视图模型：DTO + availability + as_of + query → 渲染模型。
 *
 * 边界（spec 0001「类型与模块边界」「数据读取与快照时刻」）：
 * - 不读时钟：`as_of` 是服务端给的快照时刻，这里只负责把它格式化成人能读的
 *   「11:00（UTC+8）」；「尚未開賣」的判定来自 availability 的 `reservable`，
 *   不拿当前时间自己算。
 * - 不碰数据库、不发网络请求：输入全是契约类型，测试可以用 fixture 直接喂。
 * - 零金额运算：价格只经过 `formatTWD`，不乘不加。
 * - 不做排序：服务端返回的顺序就是渲染顺序（D-06）。
 *
 * 可售状态的三分类（唯一实现，页面不再重写）：
 * 判定顺序刻意与 `domain/inventory.ts` 的 `isReservable()` 一致（价格 → 库存 →
 * 开卖时刻），这样「卡片说可買」与「加入購物車会成功」不会互相打架：
 *
 * 1. `price === 0`            → 尚未開賣（数据哨兵：暂未开售；没有开卖时刻可展示）
 * 2. `stock === 0`            → 已售完
 * 3. `reservable === false`   → 尚未開賣（价格与库存都正常，只剩开卖闸门，
 *                               此时 `sale_starts_at` 一定在未来，才敢展示）
 * 4. 有限库存且 `available <= 0` → 已售完（库存被有效预留吃满）
 * 5. 其余                      → 可買（含无限库存）
 */

import type { AvailabilityItemDto } from '../../contracts/availability';
import type { ProductDto } from '../../contracts/product';
import { PRICING_THRESHOLDS } from '../../domain/pricing';
import { formatTWD } from '../../lib/money';

/** 三种可售状态；`kind` 用于样式分支，`label` 是给人看的文字（不靠颜色表意）。 */
export type CatalogAvailabilityKind = 'on_sale' | 'sold_out' | 'upcoming';

export interface CatalogStatusViewModel {
  kind: CatalogAvailabilityKind;
  /** 始终存在的文字状态（需求 3 / story 12：售罄必须是文字，不只靠颜色）。 */
  label: string;
  /** 图区角标；可買不角标（prototype v3 只有 已售完 / 尚未開賣 两种角标）。 */
  badge: string | null;
  /** 例如「11/28 20:00 開賣」；判定不出来时为 null。 */
  saleStartsAtLabel: string | null;
}

export interface CatalogItemViewModel {
  id: string;
  name: string;
  brand: string;
  /** 直角色块里的类目文字（商品图占位）。 */
  thumbLabel: string;
  /** 已格式化金额，例如 NT$1,890。 */
  priceLabel: string;
  href: string;
  status: CatalogStatusViewModel;
}

export interface CatalogSearchViewModel {
  /** 纯 HTML GET 表单，关键词因此天然进 URL：刷新、回退、分享都成立。 */
  action: string;
  paramName: string;
  value: string;
  label: string;
  placeholder: string;
  /** 表单锚点；header 的「搜尋」指向 `/#search`。 */
  anchorId: string;
}

export interface CatalogEmptyViewModel {
  visible: boolean;
  message: string;
  /** 无结果时才有「清除搜尋」；目录本身为空时不显示。 */
  clear: { label: string; href: string } | null;
}

export interface CatalogSnapshotViewModel {
  label: string;
  /** 只显示、不参与判断：`as_of` 是服务端快照时刻，不是本地时钟。 */
  timeLabel: string;
  asOf: string;
}

export interface CatalogViewModel {
  announce: string;
  title: string;
  countLabel: string;
  search: CatalogSearchViewModel;
  items: CatalogItemViewModel[];
  empty: CatalogEmptyViewModel;
  snapshot: CatalogSnapshotViewModel;
}

export interface CatalogViewModelInput {
  /** 服务端按 D-06 排好序的商品，顺序即渲染顺序。 */
  products: readonly ProductDto[];
  /** 过滤后的总件数（信封的 total）。 */
  total: number;
  availability: readonly AvailabilityItemDto[];
  /** 商品列表信封的 as_of。 */
  asOf: string;
  query: string;
}

const STATUS_LABEL: Record<CatalogAvailabilityKind, string> = {
  on_sale: '可買',
  sold_out: '已售完',
  upcoming: '尚未開賣',
};

/**
 * 列表页公告条：优惠信息（D-12 里明确允许的两种公告之一）。
 *
 * 门槛与折扣额从定价域常量派生，不在文案里复制定价规则。原因不是洁癖：
 * 定价单一实现守卫会拦下 domain 之外的 1,000 / 990，而这两个数字本来就是
 * 定价事实，复制一份等于给「文案」和「报价」两处各留一个会漂移的真相。
 */
const PROMO_ANNOUNCEMENT = `全館滿 ${formatTWD(PRICING_THRESHOLDS.thresholdTwd)} 折 ${formatTWD(
  PRICING_THRESHOLDS.thresholdDiscountTwd,
)}・滿 ${formatTWD(PRICING_THRESHOLDS.freeShippingThresholdTwd)} 免運`;

/** 页面可见文案集中在这里产出，D-12 的守卫测试才能扫到全部字符串。 */
export const CATALOG_COPY = {
  title: '商品',
  announce: PROMO_ANNOUNCEMENT,
  searchLabel: '搜尋商品',
  searchPlaceholder: '搜尋商品名稱，按 Enter 送出',
  clearSearch: '清除搜尋',
  catalogEmpty: '目前沒有商品',
  snapshotLabel: '價格與庫存快照時間',
  snapshotZone: 'UTC+8',
  status: STATUS_LABEL,
} as const;

/** 列表页表单锚点（与 `STORE_SHELL_HREFS.search` 的 `/#search` 对应）。 */
export const CATALOG_SEARCH_ANCHOR_ID = 'search';

/** 商品卡目标路由；详情页由后续 ticket 落地。 */
export function productHref(productId: string): string {
  return `/p/${productId}`;
}

interface TaipeiClock {
  month: string;
  day: string;
  hour: string;
  minute: string;
}

/**
 * 把一个 ISO 时刻拆成台北时间（UTC+8）的数字片段。
 *
 * 只做格式化，不读时钟；返回 null = 输入不是合法时刻（例如数据脏了），
 * 此时宁可不显示时间，也不要渲染「NaN」。
 */
function taipeiClock(iso: string): TaipeiClock | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Taipei',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);

  const read = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? '';

  const month = read('month');
  const day = read('day');
  const hour = read('hour');
  const minute = read('minute');
  if (month === '' || day === '' || hour === '' || minute === '') return null;
  return { month, day, hour, minute };
}

/** 「11:00（UTC+8）」；输入不合法时只留时区，不编造数字。 */
function snapshotTimeLabel(asOf: string): string {
  const clock = taipeiClock(asOf);
  if (clock === null) return `（${CATALOG_COPY.snapshotZone}）`;
  return `${clock.hour}:${clock.minute}（${CATALOG_COPY.snapshotZone}）`;
}

/** 「11/28 20:00 開賣」；判定不出来时返回 null（不显示模糊的「即將開賣」）。 */
function saleStartsAtLabel(saleStartsAt: string | null): string | null {
  if (saleStartsAt === null) return null;
  const clock = taipeiClock(saleStartsAt);
  if (clock === null) return null;
  return `${clock.month}/${clock.day} ${clock.hour}:${clock.minute} 開賣`;
}

function onSale(): CatalogStatusViewModel {
  return {
    kind: 'on_sale',
    label: CATALOG_COPY.status.on_sale,
    badge: null,
    saleStartsAtLabel: null,
  };
}

function soldOut(): CatalogStatusViewModel {
  return {
    kind: 'sold_out',
    label: CATALOG_COPY.status.sold_out,
    badge: CATALOG_COPY.status.sold_out,
    saleStartsAtLabel: null,
  };
}

function upcoming(label: string | null): CatalogStatusViewModel {
  return {
    kind: 'upcoming',
    label: CATALOG_COPY.status.upcoming,
    badge: CATALOG_COPY.status.upcoming,
    saleStartsAtLabel: label,
  };
}

/**
 * 判定一件商品的可售状态。
 *
 * `availability` 缺失时退回商品 DTO 的价格/库存（拿不到预留与开卖闸门）；
 * 正常路径下 availability 一定齐（页面用同一次查询取回全部商品的可售量）。
 */
export function classifyProduct(
  product: ProductDto,
  availability: AvailabilityItemDto | undefined,
): CatalogStatusViewModel {
  // 价格与库存以 availability 的同刻快照为准，缺失时用商品 DTO 兜底。
  const price = availability?.price ?? product.price;
  const stock = availability?.stock ?? product.stock;
  const saleStartsAt = availability?.sale_starts_at ?? product.sale_starts_at;

  // 1. 价格哨兵：暂未开售。开卖时刻默认不可判定，不展示。
  if (price === 0) return upcoming(null);

  // 2. 库存为 0：售罄。
  if (stock === 0) return soldOut();

  // 3. 价格与库存都正常却不可预留 → 只可能是开卖闸门。
  //    领域层已经判过 now < sale_starts_at，因此这里展示的开卖时刻一定是未来。
  if (availability !== undefined && !availability.reservable) {
    return upcoming(saleStartsAtLabel(saleStartsAt));
  }

  // 4. 有限库存被有效预留吃满：当前买不到。
  if (
    availability !== undefined &&
    !availability.unlimited &&
    (availability.available ?? 0) <= 0
  ) {
    return soldOut();
  }

  // 5. 其余（含无限库存）可買。
  return onSale();
}

function toItemViewModel(
  product: ProductDto,
  availability: AvailabilityItemDto | undefined,
): CatalogItemViewModel {
  return {
    id: product.id,
    name: product.name,
    brand: product.brand,
    thumbLabel: product.category,
    // 页面零金额运算：只调用唯一的整数金额格式化工具。
    priceLabel: formatTWD(product.price),
    href: productHref(product.id),
    status: classifyProduct(product, availability),
  };
}

/**
 * 构建列表页渲染模型。
 *
 * 顺序不重排：`products` 已经是服务端按 D-06 排好的顺序，页面不提供任何
 * 排序控件，也不解释排序（story 7 / requirement 73）。
 */
export function buildCatalogView(
  input: CatalogViewModelInput,
): CatalogViewModel {
  const byProductId = new Map(
    input.availability.map((item) => [item.product_id, item]),
  );

  const items = input.products.map((product) =>
    toItemViewModel(product, byProductId.get(product.id)),
  );

  const query = input.query.trim();
  const hasQuery = query !== '';

  return {
    announce: CATALOG_COPY.announce,
    title: CATALOG_COPY.title,
    countLabel: `共 ${input.total} 件`,
    search: {
      action: '/',
      paramName: 'q',
      value: query,
      label: CATALOG_COPY.searchLabel,
      placeholder: CATALOG_COPY.searchPlaceholder,
      anchorId: CATALOG_SEARCH_ANCHOR_ID,
    },
    items,
    empty: {
      visible: items.length === 0,
      message:
        items.length === 0
          ? hasQuery
            ? `找不到符合「${query}」的商品`
            : CATALOG_COPY.catalogEmpty
          : '',
      clear:
        items.length === 0 && hasQuery
          ? { label: CATALOG_COPY.clearSearch, href: '/' }
          : null,
    },
    snapshot: {
      label: CATALOG_COPY.snapshotLabel,
      timeLabel: snapshotTimeLabel(input.asOf),
      asOf: input.asOf,
    },
  };
}
