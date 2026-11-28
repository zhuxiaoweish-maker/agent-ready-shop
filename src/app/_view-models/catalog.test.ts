/**
 * 商品列表视图模型的单测。
 *
 * 接缝只有一个：契约类型（ProductDto / AvailabilityItemDto）→ 渲染模型。
 * 不需要 DOM、不需要数据库、不读时钟——这也是页面状态文案与金额展示
 * 在没有浏览器的情况下唯一被验证的地方。
 *
 * 金额断言只用已验证锚点：2,810 / −100 / 0 / −136 / 2,574（列表页只用得到
 * 商品单价，因此这里只验证千分位与币别，不重新计算任何金额）。
 */

import { describe, expect, it } from 'vitest';
import type { AvailabilityItemDto } from '../../contracts/availability';
import type { ProductDto } from '../../contracts/product';
import { STORE_SHELL_COPY } from '../_components/copy';
import {
  ALLOWED_AI_COPY,
  aiCopyOffenders,
  collectStrings,
} from './copy-guard.testing';
import { buildCatalogView, CATALOG_COPY } from './catalog';

const AS_OF = '2026-11-27T03:00:00.000Z';

function product(overrides: Partial<ProductDto> = {}): ProductDto {
  return {
    id: 'P001',
    name: 'Aero 無線藍牙耳機',
    brand: 'Pulso',
    category: '3C 配件',
    price: 1_890,
    stock: 35,
    description: '測試商品',
    image_url: null,
    specs: {},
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

function viewOf(
  products: readonly ProductDto[],
  availability: readonly AvailabilityItemDto[],
  options: { query?: string; asOf?: string; total?: number } = {},
) {
  return buildCatalogView({
    products,
    total: options.total ?? products.length,
    availability,
    asOf: options.asOf ?? AS_OF,
    query: options.query ?? '',
  });
}

describe('可售状态三分类', () => {
  it('可買 / 已售完 / 尚未開賣 三种状态都由视图模型给出，并带文字标签', () => {
    const onSale = product({ id: 'P001', name: '無線耳機' });
    const soldOut = product({ id: 'P002', name: '藍牙喇叭', stock: 0 });
    const upcoming = product({ id: 'P010', name: '手沖濾杯組', price: 0, stock: 40 });

    const view = viewOf(
      [onSale, soldOut, upcoming],
      [availabilityFor(onSale), availabilityFor(soldOut), availabilityFor(upcoming)],
    );

    expect(view.items.map((item) => item.status.kind)).toEqual([
      'on_sale',
      'sold_out',
      'upcoming',
    ]);
    expect(view.items.map((item) => item.status.label)).toEqual([
      '可買',
      '已售完',
      '尚未開賣',
    ]);
    expect(view.items.map((item) => item.status.badge)).toEqual([
      null,
      '已售完',
      '尚未開賣',
    ]);
  });

  it('暂未开售（price === 0）不展示开卖时刻：判定不出来就不编造', () => {
    const item = product({
      id: 'P010',
      price: 0,
      stock: 40,
      // 即使数据里带了开卖时刻，价格哨兵优先级更高，仍然不展示。
      sale_starts_at: '2026-12-01T04:00:00.000Z',
    });
    const view = viewOf([item], [availabilityFor(item, { reservable: false })]);

    expect(view.items[0]?.status.kind).toBe('upcoming');
    expect(view.items[0]?.status.label).toBe('尚未開賣');
    expect(view.items[0]?.status.saleStartsAtLabel).toBeNull();
  });

  it('价格与库存正常但未到开卖时刻：展示台北时间的开卖时刻', () => {
    const item = product({
      id: 'P031',
      price: 888,
      stock: 100,
      sale_starts_at: '2026-11-28T12:00:00.000Z', // 台北 11/28 20:00
    });
    const view = viewOf([item], [availabilityFor(item, { reservable: false })]);

    expect(view.items[0]?.status.kind).toBe('upcoming');
    expect(view.items[0]?.status.label).toBe('尚未開賣');
    expect(view.items[0]?.status.saleStartsAtLabel).toBe('11/28 20:00 開賣');
  });

  it('库存被有效预留吃满（available === 0）时按已售完处理', () => {
    const item = product({ id: 'P005', stock: 12 });
    const view = viewOf(
      [item],
      [availabilityFor(item, { reserved: 12, available: 0, reservable: true })],
    );

    expect(view.items[0]?.status.kind).toBe('sold_out');
    expect(view.items[0]?.status.label).toBe('已售完');
  });

  it('无限库存是可買，且不会渲染成 Infinity', () => {
    const item = product({ id: 'P008', stock: -1 });
    const view = viewOf([item], [availabilityFor(item)]);
    const serialized = JSON.stringify(view);

    expect(view.items[0]?.status.kind).toBe('on_sale');
    expect(serialized).not.toContain('Infinity');
    expect(serialized).not.toContain('NaN');
  });

  it('availability 缺失时退回商品 DTO 的价格/库存判定，页面不崩', () => {
    const inStock = product({ id: 'P003', stock: 120 });
    const empty = product({ id: 'P016', stock: 0 });
    const view = viewOf([inStock, empty], []);

    expect(view.items.map((item) => item.status.kind)).toEqual([
      'on_sale',
      'sold_out',
    ]);
  });
});

describe('列表顺序与卡片内容', () => {
  it('顺序完全来自服务端输入，视图模型不排序', () => {
    const first = product({ id: 'P003', name: '行動電源' });
    const second = product({ id: 'P001', name: '無線耳機' });
    const third = product({ id: 'P002', name: '藍牙喇叭' });

    const view = viewOf(
      [first, second, third],
      [availabilityFor(first), availabilityFor(second), availabilityFor(third)],
    );

    expect(view.items.map((item) => item.id)).toEqual(['P003', 'P001', 'P002']);
  });

  it('卡片给出名称、品牌、类目占位、主图、格式化价格与详情链接', () => {
    const item = product({
      id: 'P001',
      name: 'Aero 無線藍牙耳機',
      brand: 'Pulso',
      image_url: 'https://cdn-v2.dogcatstar.com/prod/demo-510x510.jpg',
    });
    const view = viewOf([item], [availabilityFor(item)]);
    const card = view.items[0];

    expect(card).toMatchObject({
      id: 'P001',
      name: 'Aero 無線藍牙耳機',
      brand: 'Pulso',
      thumbLabel: '3C 配件',
      imageUrl: 'https://cdn-v2.dogcatstar.com/prod/demo-510x510.jpg',
      priceLabel: 'NT$1,890',
      href: '/p/P001',
    });
  });

  it('无图时 imageUrl 为 null，页面保留原来的类目占位块', () => {
    const item = product({ id: 'P001', image_url: null });
    const view = viewOf([item], [availabilityFor(item)]);

    expect(view.items[0]?.imageUrl).toBeNull();
    expect(view.items[0]?.thumbLabel).toBe('3C 配件');
  });

  it('金额只经过 formatTWD：千分位与 NT$ 前缀，零金额也照原样展示', () => {
    const paid = product({ id: 'P001', price: 1_890 });
    const free = product({ id: 'P010', price: 0, stock: 40 });
    const view = viewOf(
      [paid, free],
      [availabilityFor(paid), availabilityFor(free, { reservable: false })],
    );

    expect(view.items[0]?.priceLabel).toBe('NT$1,890');
    expect(view.items[1]?.priceLabel).toBe('NT$0');
  });

  it('件数来自信封 total，而不是当前渲染的卡片数（分页后仍然正确）', () => {
    const item = product({ id: 'P001' });
    const view = viewOf([item], [availabilityFor(item)], { total: 90 });

    expect(view.countLabel).toBe('共 90 件');
  });
});

describe('搜索与空状态', () => {
  it('关键词进 URL：表单是 GET，参数名 q，当前值回填', () => {
    const item = product({ id: 'P001' });
    const view = viewOf([item], [availabilityFor(item)], { query: ' 耳機 ' });

    expect(view.search).toMatchObject({
      action: '/',
      paramName: 'q',
      value: '耳機',
      anchorId: 'search',
    });
  });

  it('placeholder 只提示搜尋，不再写「按 Enter 送出」（D-27）', () => {
    const item = product({ id: 'P001' });
    const view = viewOf([item], [availabilityFor(item)]);

    expect(view.search.placeholder).toBe('搜尋商品名稱');
    expect(view.search.placeholder).not.toMatch(/Enter/i);
    // 文案守卫：整个 CATALOG_COPY 也不再出现「按 Enter」提示。
    expect(
      collectStrings(CATALOG_COPY).filter((text) => /按\s*Enter/i.test(text)),
    ).toEqual([]);
  });

  it('无结果时给出空状态与「清除搜尋」，链接回列表页', () => {
    const view = viewOf([], [], { query: '不存在' });

    expect(view.empty).toEqual({
      visible: true,
      message: '找不到符合「不存在」的商品',
      clear: { label: '清除搜尋', href: '/' },
    });
  });

  it('目录本身为空（没有关键词）时不说「找不到」，也不给清除动作', () => {
    const view = viewOf([], []);

    expect(view.empty.visible).toBe(true);
    expect(view.empty.message).toBe('目前沒有商品');
    expect(view.empty.clear).toBeNull();
  });

  it('有结果时不渲染空状态', () => {
    const item = product({ id: 'P001' });
    const view = viewOf([item], [availabilityFor(item)], { query: '耳機' });

    expect(view.empty).toEqual({ visible: false, message: '', clear: null });
  });
});

describe('快照时刻', () => {
  it('as_of 只用于显示：格式化为台北时间 HH:mm（UTC+8）', () => {
    const view = viewOf([], [], { asOf: AS_OF });

    expect(view.snapshot.label).toBe('價格與庫存快照時間');
    expect(view.snapshot.timeLabel).toBe('11:00（UTC+8）');
    expect(view.snapshot.asOf).toBe(AS_OF);
  });

  it('午夜使用 00:00，不会渲染成 24:00', () => {
    const view = viewOf([], [], { asOf: '2026-11-27T16:00:00.000Z' });

    expect(view.snapshot.timeLabel).toBe('00:00（UTC+8）');
  });
});

describe('D-12 文案守卫', () => {
  it('视图模型与外壳产出的全部可见字符串都不含 AI / 助理', () => {
    const item = product({ id: 'P001' });
    const view = viewOf([item], [availabilityFor(item)], { query: '耳機' });
    const strings = [
      ...collectStrings(view),
      ...collectStrings(STORE_SHELL_COPY),
      ...collectStrings(CATALOG_COPY),
    ];

    expect(aiCopyOffenders(strings, ALLOWED_AI_COPY)).toEqual([]);
  });

  it('列表页公告条只写优惠信息', () => {
    const view = viewOf([], []);

    expect(view.announce).toBe('全館滿 NT$1,000 折 NT$100・滿 NT$990 免運');
  });
});

describe('接口零线索（D-06 / requirement 73）', () => {
  it('视图模型里不出现 margin / recommendation / score 之类的内部字段', () => {
    const item = product({ id: 'P001' });
    const serialized = JSON.stringify(
      viewOf([item], [availabilityFor(item)], { query: '' }),
    );

    expect(serialized).not.toContain('margin');
    expect(serialized).not.toContain('recommendation');
    expect(serialized).not.toContain('score');
    expect(serialized).not.toContain('排序');
  });
});
