/**
 * 商品详情页（`/p/[id]`）的纯视图模型：ProductDto + availability + Review 列表 +
 * 快照时刻 → 渲染模型。
 *
 * 边界（spec 0001「类型与模块边界」「数据读取与快照时刻」）：
 * - 不读时钟：`as_of` 由服务端传入，这里只格式化成人能读的「11:00（UTC+8）」；
 * - 不碰数据库、不发网络请求：输入全是契约类型，测试可以用 fixture 直接喂；
 * - 零金额运算：价格只经过 `formatTWD`，不乘不加；
 * - 可售三态不在这里重写：判定直接复用列表页的 `classifyProduct()`（它又对齐
 *   `domain/inventory.ts` 的 `isReservable()` 顺序），详情页只把「不可预留」
 *   再分成三种展示文案：暫未開售（price === 0）/ 已售完 / 尚未開賣（开卖闸门）；
 * - 数量上限 = `min(可售量, 10)`，无限库存按 10；可售量来自 availability，
 *   页面不自己用实库存减预留。
 *
 * 评论折叠纯展示：前 N 条直接渲染，其余交给原生 `<details>`；不改变服务端
 * 全量返回的行为（D-07），也不做客户端分页。
 *
 * 文案全部从 `_components/product-detail-copy.ts` 取，页面 JSX 不写死中文字符串，
 * D-12 的守卫测试因此可以扫到同一份对象。
 */

import type { AvailabilityItemDto } from '../../contracts/availability';
import type { ProductDto } from '../../contracts/product';
import type { ReviewDto } from '../../contracts/review';
import { formatTWD } from '../../lib/money';
import { PRODUCT_DETAIL_COPY, PRODUCT_DETAIL_HREFS } from '../_components/product-detail-copy';
import { CATALOG_COPY, classifyProduct } from './catalog';

/** 首屏直接展示的评论条数；其余折叠进「展開全部」。 */
export const REVIEW_FOLD_THRESHOLD = 3;

/** 单次加购的数量上限（与 spec 0001「数量上限 = min(可售量, 10)」一致）。 */
export const MAX_QUANTITY_PER_LINE = 10;

export type ProductUnavailableReason = 'not_on_sale' | 'sold_out' | 'upcoming';

export interface ProductSpecViewModel {
  label: string;
  value: string;
}

export interface ProductReviewViewModel {
  id: string;
  /** 评论者展示名（数据源里已去识别化，例如「陳**」）。 */
  author: string;
  rating: number;
  /** 「4 星」，给星星图形做可读替代。 */
  ratingLabel: string;
  /** 「★★★★☆」；不靠颜色表意。 */
  stars: string;
  content: string;
  /** 「2026-11-18」；台北时区的日历日。 */
  dateLabel: string;
  /** 原始 ISO，给 `<time dateTime>` 用。 */
  createdAt: string;
}

export interface ProductRatingViewModel {
  averageTitle: string;
  /** 「4.7」；保留一位小数。 */
  averageLabel: string;
  /** 「共 3 則」。 */
  countLabel: string;
}

export interface ProductReviewsViewModel {
  title: string;
  /** 没有评论时为 null（不渲染假平均分）。 */
  rating: ProductRatingViewModel | null;
  emptyLabel: string | null;
  visible: ProductReviewViewModel[];
  /** 折叠的剩余评论；不需要折叠时为 null（页面用原生 `<details>`）。 */
  folded: { label: string; items: ProductReviewViewModel[] } | null;
}

export interface ProductStockViewModel {
  /** 「可售 3 件」或「充足」。 */
  label: string;
  snapshotLabel: string;
  /** 「11:00（UTC+8）」。 */
  timeLabel: string;
  /** 原始 ISO，给 `<time dateTime>` 用。 */
  asOf: string;
}

export interface ProductAvailableBuyViewModel {
  kind: 'available';
  /** min(可售量, 10)；无限库存按 10。 */
  maxQuantity: number;
  /** 「單次最多 10 件」/「最多可買 3 件」，解释步进器为什么停在这里。 */
  quantityLimitNote: string;
}

export interface ProductUnavailableBuyViewModel {
  kind: 'unavailable';
  reason: ProductUnavailableReason;
  /** 按钮上的短状态：暫未開售 / 已售完 / 尚未開賣。 */
  label: string;
  /** 按钮下面那句解释；未開賣时带开卖时刻。 */
  reasonText: string;
}

export type ProductBuyViewModel =
  | ProductAvailableBuyViewModel
  | ProductUnavailableBuyViewModel;

export interface ProductDetailViewModel {
  /** 公告条：与列表页同一条店铺优惠（外壳默认模式）。 */
  announce: string;
  product: {
    id: string;
    name: string;
    brand: string;
    category: string;
    /** 商品图占位的类目文字。 */
    thumbLabel: string;
    description: string;
    specs: ProductSpecViewModel[];
    /** 已格式化金额，例如 NT$2,810。 */
    priceLabel: string;
    /** 「已含稅・TWD 整數元」。 */
    priceNote: string;
  };
  stock: ProductStockViewModel;
  buy: ProductBuyViewModel;
  reviews: ProductReviewsViewModel;
  back: { label: string; href: string };
}

export interface ProductDetailViewModelInput {
  product: ProductDto;
  /** 同刻的可售量；理论上一定存在，缺失时退回商品 DTO 的库存。 */
  availability: AvailabilityItemDto | undefined;
  /** 服务端全量返回的评论，顺序即渲染顺序（新的在前）。 */
  reviews: readonly ReviewDto[];
  /** availability 信封里的 as_of。 */
  asOf: string;
}

const COPY = PRODUCT_DETAIL_COPY;

const TAIPEI_CLOCK = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Taipei',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const TAIPEI_DATE = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Taipei',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** 「11:00（UTC+8）」；输入不合法时只留时区，不编造数字。 */
function snapshotTimeLabel(asOf: string): string {
  const date = new Date(asOf);
  if (Number.isNaN(date.getTime())) return COPY.snapshotTimeUnknown;
  return COPY.snapshotTime(TAIPEI_CLOCK.format(date));
}

/** 「2026-11-18」；输入不合法时原样返回，至少不丢信息。 */
function reviewDateLabel(createdAt: string): string {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return createdAt;

  const parts = TAIPEI_DATE.formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? '';

  const year = read('year');
  const month = read('month');
  const day = read('day');
  if (year === '' || month === '' || day === '') return createdAt;
  return `${year}-${month}-${day}`;
}

function starsFor(rating: number): string {
  return `${'★'.repeat(rating)}${'☆'.repeat(5 - rating)}`;
}

function toReviewViewModel(item: ReviewDto): ProductReviewViewModel {
  return {
    id: item.id,
    author: item.user,
    rating: item.rating,
    ratingLabel: COPY.reviews.ratingLabel(item.rating),
    stars: starsFor(item.rating),
    content: item.content,
    dateLabel: reviewDateLabel(item.created_at),
    createdAt: item.created_at,
  };
}

/** 平均分只在这里算一次：输入已经全量在手，页面不重复统计。 */
function buildRating(items: readonly ProductReviewViewModel[]): ProductRatingViewModel | null {
  if (items.length === 0) return null;
  const total = items.reduce((sum, item) => sum + item.rating, 0);
  return {
    averageTitle: COPY.reviews.averageTitle,
    averageLabel: (total / items.length).toFixed(1),
    countLabel: COPY.reviews.countLabel(items.length),
  };
}

function buildReviews(reviews: readonly ReviewDto[]): ProductReviewsViewModel {
  const items = reviews.map(toReviewViewModel);
  const visible = items.slice(0, REVIEW_FOLD_THRESHOLD);
  const foldedItems = items.slice(REVIEW_FOLD_THRESHOLD);

  return {
    title: COPY.reviews.title,
    rating: buildRating(items),
    emptyLabel: items.length === 0 ? COPY.reviews.empty : null,
    visible,
    folded:
      foldedItems.length === 0
        ? null
        : { label: COPY.reviews.foldLabel(items.length), items: foldedItems },
  };
}

function buildStock(
  product: ProductDto,
  availability: AvailabilityItemDto | undefined,
  asOf: string,
): ProductStockViewModel {
  let label: string;
  if (availability !== undefined) {
    label = availability.unlimited
      ? COPY.stockUnlimited
      : COPY.stockLabel(availability.available ?? 0);
  } else {
    label = product.stock === -1 ? COPY.stockUnlimited : COPY.stockLabel(product.stock);
  }

  return {
    label,
    snapshotLabel: COPY.snapshotLabel,
    timeLabel: snapshotTimeLabel(asOf),
    asOf,
  };
}

/** 可售量：优先 availability；无限库存与缺失时退回商品 DTO。 */
function maxQuantityFor(
  product: ProductDto,
  availability: AvailabilityItemDto | undefined,
): number {
  if (availability !== undefined) {
    if (availability.unlimited) return MAX_QUANTITY_PER_LINE;
    return Math.min(availability.available ?? 0, MAX_QUANTITY_PER_LINE);
  }
  if (product.stock === -1) return MAX_QUANTITY_PER_LINE;
  return Math.min(product.stock, MAX_QUANTITY_PER_LINE);
}

const UNAVAILABLE_COPY: Record<
  ProductUnavailableReason,
  { readonly label: string; readonly reason: string }
> = {
  not_on_sale: COPY.unavailable.notOnSale,
  sold_out: COPY.unavailable.soldOut,
  upcoming: COPY.unavailable.upcoming,
};

function buildUnavailable(
  reason: ProductUnavailableReason,
  saleStartsAtLabel: string | null,
): ProductUnavailableBuyViewModel {
  const copy = UNAVAILABLE_COPY[reason];
  const reasonText =
    reason === 'upcoming' && saleStartsAtLabel !== null
      ? COPY.unavailable.upcoming.reasonWithSale(saleStartsAtLabel)
      : copy.reason;

  return { kind: 'unavailable', reason, label: copy.label, reasonText };
}

/**
 * 可售三态 + 数量上限。
 *
 * 三分类复用 `classifyProduct()`（列表页已对齐领域层的判定顺序）；这里只做
 * 「upcoming 到底是价格哨兵还是开卖闸门」的文案拆分，不重写任何规则。
 */
function buildBuy(
  product: ProductDto,
  availability: AvailabilityItemDto | undefined,
): ProductBuyViewModel {
  const status = classifyProduct(product, availability);

  if (status.kind === 'sold_out') return buildUnavailable('sold_out', null);

  if (status.kind === 'on_sale') {
    const maxQuantity = maxQuantityFor(product, availability);
    // 防御：availability 说可预留、可售量却是 0 时，宁可显示售完也不允许提交。
    if (maxQuantity <= 0) return buildUnavailable('sold_out', null);

    return {
      kind: 'available',
      maxQuantity,
      quantityLimitNote:
        maxQuantity === MAX_QUANTITY_PER_LINE
          ? COPY.quantityCapNote(MAX_QUANTITY_PER_LINE)
          : COPY.quantityStockNote(maxQuantity),
    };
  }

  // upcoming：价格哨兵优先（price === 0 → 暫未開售），否则是开卖闸门。
  const price = availability?.price ?? product.price;
  if (price === 0) return buildUnavailable('not_on_sale', null);
  return buildUnavailable('upcoming', status.saleStartsAtLabel);
}

/**
 * 构建商品详情页渲染模型。
 *
 * 顺序不重排：评论按服务端返回的顺序（新的在前）渲染；规格按 `specs` 的
 * 键顺序渲染。页面只做「取数据 → 视图模型 → JSX」。
 */
export function buildProductDetailView(
  input: ProductDetailViewModelInput,
): ProductDetailViewModel {
  const { product, availability, reviews, asOf } = input;

  return {
    // 与列表页同一条店铺优惠公告；详情页属于浏览态，用默认外壳。
    announce: CATALOG_COPY.announce,
    product: {
      id: product.id,
      name: product.name,
      brand: product.brand,
      category: product.category,
      thumbLabel: product.category,
      description: product.description,
      specs: Object.entries(product.specs).map(([label, value]) => ({ label, value })),
      priceLabel: formatTWD(product.price),
      priceNote: COPY.priceNote,
    },
    stock: buildStock(product, availability, asOf),
    buy: buildBuy(product, availability),
    reviews: buildReviews(reviews),
    back: { label: COPY.backToCatalog, href: PRODUCT_DETAIL_HREFS.catalog },
  };
}
