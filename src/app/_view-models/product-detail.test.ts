/**
 * 商品详情页（`/p/[id]`）视图模型的单测。
 *
 * 接缝只有一个：契约类型（ProductDto / AvailabilityItemDto / ReviewDto）+ 快照时刻
 * → 渲染模型。不需要 DOM、不读时钟、不碰数据库；这也是详情页的可售状态、数量上限、
 * 评论折叠与错误文案在没有浏览器的情况下唯一被验证的地方。
 *
 * 金额断言只用已验证锚点：2,810 / 0；价格只经过 formatTWD，不在这里重算。
 */

import { describe, expect, it } from 'vitest';
import type { AvailabilityItemDto } from '../../contracts/availability';
import type { ProductDto } from '../../contracts/product';
import type { ReviewDto } from '../../contracts/review';
import { API_ERROR_CODES } from '../../contracts/errors';
import { STORE_SHELL_COPY } from '../_components/copy';
import {
  addToCartErrorMessage,
  PRODUCT_DETAIL_COPY,
} from '../_components/product-detail-copy';
import {
  buildProductDetailView,
  MAX_QUANTITY_PER_LINE,
  REVIEW_FOLD_THRESHOLD,
  type ProductDetailViewModel,
} from './product-detail';

const AS_OF = '2026-11-27T03:00:00.000Z';

function product(overrides: Partial<ProductDto> = {}): ProductDto {
  return {
    id: 'P001',
    name: '亞麻襯衫',
    brand: 'SHEPHERD',
    category: '襯衫',
    price: 2_810,
    stock: 3,
    description: '以歐洲亞麻織成，透氣親膚，洗後自然起皺。',
    specs: {
      材質: '100% 亞麻',
      尺寸: 'M（胸寬 55・衣長 72 cm）',
    },
    sale_starts_at: null,
    ...overrides,
  };
}

/** 由商品 DTO 生成一份「同刻、可售」的 availability，测试只覆盖差异字段。 */
function availabilityFor(
  item: ProductDto,
  overrides: Partial<AvailabilityItemDto> = {},
): AvailabilityItemDto {
  const unlimited = item.stock === -1;
  return {
    product_id: item.id,
    name: item.name,
    price: item.price,
    stock: item.stock,
    reserved: 0,
    available: unlimited ? null : item.stock,
    unlimited,
    reservable: item.price > 0 && item.stock !== 0,
    sale_starts_at: item.sale_starts_at,
    ...overrides,
  };
}

function review(overrides: Partial<ReviewDto> = {}): ReviewDto {
  return {
    id: 'rev_1',
    product_id: 'P001',
    user: '陳**',
    rating: 5,
    content: '版型偏寬鬆，布料很挺，夏天單穿剛好。',
    created_at: '2026-11-18T00:00:00.000Z',
    ...overrides,
  };
}

function viewOf(input: {
  product: ProductDto;
  availability?: AvailabilityItemDto | undefined;
  reviews?: readonly ReviewDto[];
  asOf?: string;
}): ProductDetailViewModel {
  return buildProductDetailView({
    product: input.product,
    availability: input.availability,
    reviews: input.reviews ?? [],
    asOf: input.asOf ?? AS_OF,
  });
}

describe('商品详情内容', () => {
  it('名称、品牌、分类、描述与规格键值原样进入渲染模型', () => {
    const view = viewOf({
      product: product(),
      availability: availabilityFor(product()),
    });

    expect(view.product.id).toBe('P001');
    expect(view.product.name).toBe('亞麻襯衫');
    expect(view.product.brand).toBe('SHEPHERD');
    expect(view.product.category).toBe('襯衫');
    expect(view.product.thumbLabel).toBe('襯衫');
    expect(view.product.description).toContain('歐洲亞麻');
    expect(view.product.specs).toEqual([
      { label: '材質', value: '100% 亞麻' },
      { label: '尺寸', value: 'M（胸寬 55・衣長 72 cm）' },
    ]);
  });

  it('单价只经过 formatTWD（2,810 的已验证锚点），不做任何金额运算', () => {
    const view = viewOf({
      product: product({ price: 2_810 }),
      availability: availabilityFor(product({ price: 2_810 })),
    });

    expect(view.product.priceLabel).toBe('NT$2,810');
    expect(view.product.priceNote).toBe('已含稅・TWD 整數元');
  });

  it('提供返回列表的动作，路径是列表页', () => {
    const view = viewOf({
      product: product(),
      availability: availabilityFor(product()),
    });

    expect(view.back.label).toBe('返回列表');
    expect(view.back.href).toBe('/');
  });

  it('接口零线索：渲染模型里不出现 margin / recommendation / score', () => {
    const item = product();
    const serialized = JSON.stringify(
      viewOf({ product: item, availability: availabilityFor(item) }),
    );

    expect(serialized).not.toContain('margin');
    expect(serialized).not.toContain('recommendation');
    expect(serialized).not.toContain('score');
  });
});

describe('可售量与快照时刻', () => {
  it('有限库存显示精确可售量', () => {
    const item = product({ stock: 3 });
    const view = viewOf({ product: item, availability: availabilityFor(item) });

    expect(view.stock.label).toBe('可售 3 件');
  });

  it('无限库存显示「充足」，不渲染 -1 或 Infinity', () => {
    const item = product({ stock: -1 });
    const view = viewOf({
      product: item,
      availability: availabilityFor(item, {
        stock: -1,
        reserved: 0,
        available: null,
        unlimited: true,
        reservable: true,
      }),
    });

    expect(view.stock.label).toBe('充足');
    expect(view.stock.label).not.toContain('-1');
    expect(JSON.stringify(view)).not.toContain('Infinity');
  });

  it('可售量展示的是 availability 的 available，而不是实库存', () => {
    const item = product({ stock: 5 });
    const view = viewOf({
      product: item,
      availability: availabilityFor(item, { reserved: 2, available: 3 }),
    });

    expect(view.stock.label).toBe('可售 3 件');
  });

  it('快照时刻格式化为台北时间，并保留原始 ISO 给 <time dateTime>', () => {
    const view = viewOf({ product: product(), availability: availabilityFor(product()) });

    expect(view.stock.snapshotLabel).toBe('快照');
    expect(view.stock.timeLabel).toBe('11:00（UTC+8）');
    expect(view.stock.asOf).toBe(AS_OF);
  });

  it('availability 缺失时退回商品 DTO 的可售量，不抛错', () => {
    const view = viewOf({ product: product({ stock: 4 }), availability: undefined });

    expect(view.stock.label).toBe('可售 4 件');
  });
});

describe('加入購物車的三种禁用态', () => {
  it('暫未開售：price === 0 有独立文案，优先于库存与开卖时刻', () => {
    const item = product({
      price: 0,
      stock: 40,
      sale_starts_at: '2026-12-01T04:00:00.000Z',
    });
    const view = viewOf({
      product: item,
      availability: availabilityFor(item, { price: 0, reservable: false }),
    });

    expect(view.buy.kind).toBe('unavailable');
    if (view.buy.kind !== 'unavailable') throw new Error('unreachable');
    expect(view.buy.reason).toBe('not_on_sale');
    expect(view.buy.label).toBe('暫未開售');
    expect(view.buy.reasonText).toContain('暫未開售');
  });

  it('已售完：实库存为 0 时有独立文案', () => {
    const item = product({ stock: 0 });
    const view = viewOf({ product: item, availability: availabilityFor(item) });

    expect(view.buy.kind).toBe('unavailable');
    if (view.buy.kind !== 'unavailable') throw new Error('unreachable');
    expect(view.buy.reason).toBe('sold_out');
    expect(view.buy.label).toBe('已售完');
    expect(view.buy.reasonText).toContain('已售完');
  });

  it('已售完：库存被有效预留吃满（available === 0）同样落到售完', () => {
    const item = product({ stock: 1 });
    const view = viewOf({
      product: item,
      availability: availabilityFor(item, { reserved: 1, available: 0 }),
    });

    expect(view.buy.kind).toBe('unavailable');
    if (view.buy.kind !== 'unavailable') throw new Error('unreachable');
    expect(view.buy.reason).toBe('sold_out');
  });

  it('尚未開賣：未到 sale_starts_at 时有独立文案，并说明开卖时刻', () => {
    const item = product({
      price: 888,
      stock: 100,
      sale_starts_at: '2026-11-28T12:00:00.000Z', // 台北 11/28 20:00
    });
    const view = viewOf({
      product: item,
      availability: availabilityFor(item, { reservable: false }),
    });

    expect(view.buy.kind).toBe('unavailable');
    if (view.buy.kind !== 'unavailable') throw new Error('unreachable');
    expect(view.buy.reason).toBe('upcoming');
    expect(view.buy.label).toBe('尚未開賣');
    expect(view.buy.reasonText).toContain('11/28 20:00 開賣');
  });

  it('三种禁用原因互斥，文案两两不同', () => {
    const notOnSale = product({ id: 'P010', price: 0, stock: 40 });
    const soldOut = product({ id: 'P011', stock: 0 });
    const upcoming = product({
      id: 'P012',
      sale_starts_at: '2026-11-28T12:00:00.000Z',
    });

    const views = [
      { item: notOnSale, availability: availabilityFor(notOnSale) },
      { item: soldOut, availability: availabilityFor(soldOut) },
      // 开卖闸门由 availability 的 reservable 表达；fixture 手动置 false。
      { item: upcoming, availability: availabilityFor(upcoming, { reservable: false }) },
    ].map(({ item, availability }) =>
      viewOf({ product: item, availability }),
    );

    expect(views.map((view) => view.buy.kind)).toEqual([
      'unavailable',
      'unavailable',
      'unavailable',
    ]);

    const buys = views.map((view) => {
      if (view.buy.kind !== 'unavailable') throw new Error('expected unavailable');
      return view.buy;
    });

    expect(new Set(buys.map((buy) => buy.reason)).size).toBe(3);
    expect(new Set(buys.map((buy) => buy.label)).size).toBe(3);
    expect(new Set(buys.map((buy) => buy.reasonText)).size).toBe(3);
  });
});

describe('数量上限', () => {
  it('可售量小于 10 时上限等于可售量', () => {
    const item = product({ stock: 3 });
    const view = viewOf({ product: item, availability: availabilityFor(item) });

    expect(view.buy.kind).toBe('available');
    if (view.buy.kind !== 'available') throw new Error('unreachable');
    expect(view.buy.maxQuantity).toBe(3);
    expect(view.buy.quantityLimitNote).toBe('最多可買 3 件');
  });

  it('可售量大于 10 时按单次上限 10 封顶', () => {
    const item = product({ stock: 35 });
    const view = viewOf({ product: item, availability: availabilityFor(item) });

    expect(view.buy.kind).toBe('available');
    if (view.buy.kind !== 'available') throw new Error('unreachable');
    expect(view.buy.maxQuantity).toBe(MAX_QUANTITY_PER_LINE);
    expect(view.buy.quantityLimitNote).toBe('單次最多 10 件');
  });

  it('可售量恰好 10 时上限也是 10', () => {
    const item = product({ stock: 10 });
    const view = viewOf({ product: item, availability: availabilityFor(item) });

    if (view.buy.kind !== 'available') throw new Error('expected available');
    expect(view.buy.maxQuantity).toBe(10);
  });

  it('无限库存按 10 计', () => {
    const item = product({ stock: -1 });
    const view = viewOf({ product: item, availability: availabilityFor(item) });

    if (view.buy.kind !== 'available') throw new Error('expected available');
    expect(view.buy.maxQuantity).toBe(MAX_QUANTITY_PER_LINE);
  });

  it('禁用态不提供可选数量（判别联合里没有 maxQuantity）', () => {
    const item = product({ stock: 0 });
    const view = viewOf({ product: item, availability: availabilityFor(item) });

    expect(view.buy.kind).toBe('unavailable');
    expect('maxQuantity' in view.buy).toBe(false);
  });
});

describe('评分摘要与评论折叠', () => {
  it('平均分 + 条数：平均分保留一位小数', () => {
    const item = product();
    const view = viewOf({
      product: item,
      availability: availabilityFor(item),
      reviews: [review({ id: 'r1', rating: 5 }), review({ id: 'r2', rating: 4 }), review({ id: 'r3', rating: 5 })],
    });

    expect(view.reviews.rating).not.toBeNull();
    expect(view.reviews.rating?.averageLabel).toBe('4.7');
    expect(view.reviews.rating?.countLabel).toBe('共 3 則');
    expect(view.reviews.title).toBe('顧客評價');
  });

  it('评论渲染评论者、评分、内容与日期，保持服务端顺序（新的在前）', () => {
    const item = product();
    const view = viewOf({
      product: item,
      availability: availabilityFor(item),
      reviews: [
        review({
          id: 'r1',
          user: '陳**',
          rating: 5,
          content: '版型偏寬鬆。',
          created_at: '2026-11-18T00:00:00.000Z',
        }),
        review({
          id: 'r2',
          user: '林**',
          rating: 4,
          content: '顏色比照片再暖一點。',
          created_at: '2026-11-11T00:00:00.000Z',
        }),
      ],
    });

    expect(view.reviews.visible.map((entry) => entry.author)).toEqual(['陳**', '林**']);
    expect(view.reviews.visible[0]).toEqual({
      id: 'r1',
      author: '陳**',
      rating: 5,
      ratingLabel: '5 星',
      stars: '★★★★★',
      content: '版型偏寬鬆。',
      dateLabel: '2026-11-18',
      createdAt: '2026-11-18T00:00:00.000Z',
    });
    expect(view.reviews.visible[1]?.stars).toBe('★★★★☆');
  });

  it('阈值边界：恰好 N 条不折叠', () => {
    const items = Array.from({ length: REVIEW_FOLD_THRESHOLD }, (_, index) =>
      review({ id: `r${index}`, rating: 5, content: `第 ${index} 則` }),
    );
    const item = product();
    const view = viewOf({
      product: item,
      availability: availabilityFor(item),
      reviews: items,
    });

    expect(view.reviews.visible).toHaveLength(REVIEW_FOLD_THRESHOLD);
    expect(view.reviews.folded).toBeNull();
  });

  it('阈值边界：N + 1 条时第 N + 1 条进入「展開全部」', () => {
    const items = Array.from({ length: REVIEW_FOLD_THRESHOLD + 1 }, (_, index) =>
      review({ id: `r${index}`, rating: 5, content: `第 ${index} 則` }),
    );
    const item = product();
    const view = viewOf({
      product: item,
      availability: availabilityFor(item),
      reviews: items,
    });

    expect(view.reviews.visible).toHaveLength(REVIEW_FOLD_THRESHOLD);
    expect(view.reviews.folded).not.toBeNull();
    expect(view.reviews.folded?.items).toHaveLength(1);
    expect(view.reviews.folded?.label).toBe(`展開全部 ${items.length} 則`);
    expect(view.reviews.folded?.items[0]?.id).toBe(`r${REVIEW_FOLD_THRESHOLD}`);
  });

  it('没有评论时给空状态，不渲染平均分', () => {
    const item = product();
    const view = viewOf({ product: item, availability: availabilityFor(item), reviews: [] });

    expect(view.reviews.rating).toBeNull();
    expect(view.reviews.emptyLabel).toBe('目前還沒有評價');
    expect(view.reviews.visible).toEqual([]);
    expect(view.reviews.folded).toBeNull();
  });
});

describe('加入購物車的错误文案映射', () => {
  function collectStrings(value: unknown, output: string[] = []): string[] {
    if (typeof value === 'string') {
      output.push(value);
      return output;
    }
    if (Array.isArray(value)) {
      for (const item of value) collectStrings(item, output);
      return output;
    }
    if (value !== null && typeof value === 'object') {
      for (const item of Object.values(value)) collectStrings(item, output);
      return output;
    }
    return output;
  }

  it('契约里的每个错误码都映射到非空文案，未知码落到显式兜底', () => {
    const fallback = PRODUCT_DETAIL_COPY.errors.fallback;

    for (const code of API_ERROR_CODES) {
      const message = addToCartErrorMessage(code);
      expect(message.trim()).not.toBe('');
      expect(collectStrings(PRODUCT_DETAIL_COPY)).toContain(message);
    }

    expect(addToCartErrorMessage(null)).toBe(fallback);
    expect(addToCartErrorMessage('SOMETHING_NEW')).toBe(fallback);
  });

  it('INSUFFICIENT_STOCK / RATE_LIMITED / INVALID_INPUT 各有独立人话', () => {
    const messages = [
      addToCartErrorMessage('INSUFFICIENT_STOCK'),
      addToCartErrorMessage('RATE_LIMITED'),
      addToCartErrorMessage('INVALID_INPUT'),
    ];

    expect(new Set(messages).size).toBe(3);
    expect(messages[0]).toContain('可售量');
    expect(messages[1]).toContain('太頻繁');
    expect(messages[2]).toContain('重新整理');
  });
});

describe('D-12 文案守卫', () => {
  /**
   * 详情页没有折扣行，因此白名单是空的：任何可见字符串都不得出现 `AI` / `助理`。
   * 正则按规范区分大小写（`AI` 特指折扣行，不是任意含 ai 的英文单词）。
   */
  const ALLOWED_AI_STRINGS = new Set<string>([]);

  function collectStrings(value: unknown, output: string[] = []): string[] {
    if (typeof value === 'string') {
      output.push(value);
      return output;
    }
    if (Array.isArray(value)) {
      for (const item of value) collectStrings(item, output);
      return output;
    }
    if (value !== null && typeof value === 'object') {
      for (const item of Object.values(value)) collectStrings(item, output);
      return output;
    }
    return output;
  }

  it('视图模型（四态都可达）与文案表里没有 AI / 助理', () => {
    const items = [
      product({ id: 'P001' }),
      product({ id: 'P002', stock: 0 }),
      product({ id: 'P003', price: 0, stock: 40 }),
      product({ id: 'P004', stock: -1 }),
    ];
    const views = items.map((item) =>
      viewOf({
        product: item,
        availability: availabilityFor(item),
        reviews: [review({ id: `r_${item.id}` })],
      }),
    );

    const strings = [
      ...collectStrings(views),
      ...collectStrings(PRODUCT_DETAIL_COPY),
      ...collectStrings(STORE_SHELL_COPY),
    ];

    expect(strings.length).toBeGreaterThan(30);

    const offenders = strings.filter(
      (text) => /AI|助理/.test(text) && !ALLOWED_AI_STRINGS.has(text),
    );

    expect(offenders).toEqual([]);
  });
});
