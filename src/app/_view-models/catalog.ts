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
 * 可售状态的三分类复用 `availability.ts` 的 `classifyProductAvailability()`
 * （列表页与详情页的唯一实现）；这里只把 kind 映射成 label / badge。
 */

import type { AvailabilityItemDto } from '../../contracts/availability';
import { MAX_PRODUCT_LIMIT, type ProductDto } from '../../contracts/product';
import { PRICING_THRESHOLDS } from '../../domain/pricing';
import { formatTWD } from '../../lib/money';
import { classifyProductAvailability } from './availability';
import { taipeiClock } from './time';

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
  /** 直角色块里的类目文字（无图时的商品图占位）。 */
  thumbLabel: string;
  /** 商品主图；null = 无图，渲染占位块。 */
  imageUrl: string | null;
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
  searchPlaceholder: '搜尋商品名稱',
  clearSearch: '清除搜尋',
  catalogEmpty: '目前沒有商品',
  snapshotLabel: '價格與庫存快照時間',
  snapshotZone: 'UTC+8',
  status: STATUS_LABEL,
} as const;

/** 列表页表单锚点（与 `STORE_SHELL_HREFS.search` 的 `/#search` 对应）。 */
export const CATALOG_SEARCH_ANCHOR_ID = 'search';

/**
 * 首页一次渲染的商品上限。
 *
 * 搜索默认只回 50 件（D-07 v2），首页要显式给一个上限才能继续显示完整目录；
 * 这里复用入口契约的 200，不另写一个魔数。目录超过 200 件时首页会截断，
 * 长期解是真正的列表分页 / 批次可售量，不在本轮（spec 0009 §1.4）。
 */
export const HOME_CATALOG_LIMIT = MAX_PRODUCT_LIMIT;

/** 商品卡目标路由；详情页由后续 ticket 落地。 */
export function productHref(productId: string): string {
  return `/p/${productId}`;
}

/** 「11:00（UTC+8）」；输入不合法时只留时区，不编造数字。 */
function snapshotTimeLabel(asOf: string): string {
  const clock = taipeiClock(asOf);
  if (clock === null) return `（${CATALOG_COPY.snapshotZone}）`;
  return `${clock}（${CATALOG_COPY.snapshotZone}）`;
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
 * 把共享的可售状态映射成列表页展示模型（文字状态 + 角标 + 开卖时刻）。
 *
 * 判定本身只有一份：`availability.ts` 的 `classifyProductAvailability()`。
 */
export function classifyProduct(
  product: ProductDto,
  availability: AvailabilityItemDto | undefined,
): CatalogStatusViewModel {
  const status = classifyProductAvailability(product, availability);
  switch (status.kind) {
    case 'on_sale':
      return onSale();
    case 'sold_out':
      return soldOut();
    case 'upcoming':
      return upcoming(status.saleStartsAtLabel);
  }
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
    imageUrl: product.image_url,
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
