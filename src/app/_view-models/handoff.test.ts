/**
 * 交接链接页（`/c/<token>`）的纯视图模型单测。
 *
 * 接缝只有一个：契约类型（HandoffPreview / OrderDto / ProductDto / now）→
 * 四态渲染模型。不需要 DOM、不读时钟、不碰数据库——页面状态的文案与金额
 * 展示在没有浏览器的情况下只在这里被验证。
 *
 * 金额断言只用已验证锚点：2,810 / −100 / 0 / −136 / 2,574；
 * 运费符号用 shipping = -100 → 展示 NT$100（不重新计算任何金额）。
 */

import { describe, expect, it } from 'vitest';
import type { AvailabilityItemDto } from '../../contracts/availability';
import type { CartDto } from '../../contracts/cart';
import type { HandoffPreview } from '../../contracts/handoff';
import type { OrderDto } from '../../contracts/order';
import type { ProductDto } from '../../contracts/product';
import type { QuoteDto } from '../../contracts/quote';
import { cartEditorBounds } from '../../server/cart-editor-bounds';
import { STORE_SHELL_COPY } from '../_components/copy';
import {
  aiCopyOffenders,
  collectStrings,
} from './copy-guard.testing';
import {
  buildHandoffView,
  buildReceiptView,
  cancelOrderErrorMessage,
  cartHref,
  HANDOFF_COPY,
  receiptHref,
  updateCartErrorMessage,
} from './handoff';

const TOKEN = 'KR7mT2qA';
/** 台北 12:11；报价 12:39 到期 → 剩 28 分。 */
const NOW = new Date('2026-11-27T04:11:00.000Z');

function quoteDto(overrides: Partial<QuoteDto> = {}): QuoteDto {
  return {
    id: 'qte_test',
    subtotal: 2_810,
    threshold_discount: 100,
    shipping: 0,
    agent_discount: 136,
    total: 2_574,
    as_of: '2026-11-27T04:11:00.000Z',
    expires_at: '2026-11-27T04:39:00.000Z',
    ...overrides,
  };
}

const CART_ITEMS: CartDto['items'] = [
  { product_id: 'P001', unit_price: 1_280, quantity: 1 },
  { product_id: 'P002', unit_price: 420, quantity: 2 },
  { product_id: 'P003', unit_price: 690, quantity: 1 },
];

function cartDto(overrides: Partial<CartDto> = {}): CartDto {
  return {
    id: 'cart_1',
    state: 'open',
    created_channel: 'agent',
    created_at: '2026-11-27T03:00:00.000Z',
    updated_at: '2026-11-27T03:00:00.000Z',
    items: CART_ITEMS,
    reservations: [],
    quote: quoteDto(),
    handoff_url: `https://shop.test/c/${TOKEN}`,
    as_of: '2026-11-27T04:11:00.000Z',
    ...overrides,
  };
}

function previewOf(
  overrides: Partial<HandoffPreview> = {},
): HandoffPreview {
  return {
    cart: cartDto(),
    order: null,
    as_of: '2026-11-27T04:11:00.000Z',
    ...overrides,
  };
}

function product(overrides: Partial<ProductDto> & { id: string }): ProductDto {
  const base: ProductDto = {
    id: overrides.id,
    name: '亞麻襯衫',
    brand: 'SHEPHERD',
    category: '襯衫',
    price: 1_280,
    stock: 10,
    description: '測試商品',
    image_url: null,
    specs: { 顏色: '米白', 尺寸: 'M' },
    sale_starts_at: null,
  };
  return { ...base, ...overrides };
}

const PRODUCTS: ProductDto[] = [
  product({
    id: 'P001',
    name: '亞麻襯衫',
    category: '襯衫',
    specs: { 顏色: '米白', 尺寸: 'M' },
    image_url: 'https://cdn.example.test/P001-current.jpg',
  }),
  product({
    id: 'P002',
    name: '陶瓷馬克杯',
    category: '居家',
    specs: { 顏色: '灰藍' },
    image_url: null,
  }),
  product({
    id: 'P003',
    name: '帆布托特包',
    category: '配件',
    specs: { 顏色: '原色' },
    image_url: 'https://cdn.example.test/P003-current.jpg',
  }),
];

function availabilityOf(
  overrides: Partial<AvailabilityItemDto> & { product_id: string },
): AvailabilityItemDto {
  return {
    name: '測試商品',
    price: 1_280,
    stock: 10,
    reserved: 0,
    available: 10,
    unlimited: false,
    reservable: true,
    sale_starts_at: null,
    ...overrides,
  };
}

/** 默认可售：P001 库存 10、P002 库存 10、P003 无限库存。 */
function defaultAvailability(): AvailabilityItemDto[] {
  return [
    availabilityOf({ product_id: 'P001', stock: 10, available: 10 }),
    availabilityOf({ product_id: 'P002', stock: 10, available: 10 }),
    availabilityOf({
      product_id: 'P003',
      price: 690,
      stock: -1,
      available: null,
      unlimited: true,
    }),
  ];
}

function editorLineOf(view: ReturnType<typeof buildHandoffView>, productId: string) {
  if (view.kind !== 'review') throw new Error('expected review');
  const line = view.items.find((item) => item.productId === productId);
  if (line === undefined) throw new Error(`没有商品行 ${productId}`);
  return line.editor;
}

function orderDto(overrides: Partial<OrderDto> = {}): OrderDto {
  return {
    id: 'ord_1',
    order_no: 'ORD-20261127-1A2B3C4D',
    cart_id: 'cart_1',
    status: 'confirmed',
    created_channel: 'agent',
    checkout_channel: 'web',
    items: [
      {
        product_id: 'P001',
        name: '亞麻襯衫（成交快照）',
        image_url: 'https://cdn.example.test/P001-snapshot.jpg',
        unit_price: 1_280,
        quantity: 1,
      },
      { product_id: 'P002', name: '陶瓷馬克杯（成交快照）', image_url: null, unit_price: 420, quantity: 2 },
      { product_id: 'P003', name: '帆布托特包（成交快照）', image_url: null, unit_price: 690, quantity: 1 },
    ],
    pricing: {
      subtotal: 2_810,
      threshold_discount: 100,
      shipping: 0,
      agent_discount: 136,
      total: 2_574,
      quote_id: 'qte_test',
      as_of: '2026-11-27T04:11:00.000Z',
    },
    recipient: {
      name: '王**',
      phone: '0912***678',
      address: '台北市***',
      email: 'mi***@example.com',
    },
    payment: {
      method: 'simulated',
      status: 'paid',
      paid_at: '2026-11-27T04:11:00.000Z',
    },
    cancel_deadline: '2026-11-27T04:41:00.000Z',
    created_at: '2026-11-27T04:11:00.000Z',
    ...overrides,
  };
}

function viewOf(
  preview: HandoffPreview,
  options: {
    products?: readonly ProductDto[];
    availability?: readonly AvailabilityItemDto[];
    /** 覆盖页面算好的上限；缺省用 server 纯函数按同一份输入算。 */
    editorBounds?: Readonly<Record<string, number>>;
    now?: Date;
  } = {},
) {
  const products = options.products ?? PRODUCTS;
  const availability = options.availability ?? defaultAvailability();
  return buildHandoffView({
    token: TOKEN,
    preview,
    products,
    availability,
    editorBounds:
      options.editorBounds ??
      cartEditorBounds({ cart: preview.cart, products, availability }),
    now: options.now ?? NOW,
  });
}

function reviewView() {
  return viewOf(previewOf());
}

function receiptView() {
  return viewOf(previewOf({ cart: cartDto({ state: 'converted' }), order: orderDto() }));
}

function emptyView() {
  return viewOf(previewOf({ cart: cartDto({ items: [] }) }));
}

function voidView() {
  return viewOf(previewOf({ cart: cartDto({ state: 'void' }) }));
}

type AmountsState = Extract<
  ReturnType<typeof buildHandoffView>,
  { kind: 'review' | 'receipt' }
>;

function amountValues(view: AmountsState): string[] {
  return view.summary.lines.map((line) => line.valueLabel);
}

describe('四态判定：优先级与互斥', () => {
  it('可核对：order 为 null、车可成交且有商品 → review', () => {
    expect(reviewView().kind).toBe('review');
  });

  it('已成交：order 非 null → receipt，即使 cart 已被写成 converted', () => {
    expect(receiptView().kind).toBe('receipt');
  });

  it('已成交优先级最高：order 非 null 且车已作废/为空也仍是 receipt', () => {
    const view = viewOf(
      previewOf({
        cart: cartDto({ state: 'void', items: [] }),
        order: orderDto(),
      }),
    );
    expect(view.kind).toBe('receipt');
  });

  it('已作废：cart.state === void → void，优先于空车', () => {
    expect(voidView().kind).toBe('void');
    expect(
      viewOf(previewOf({ cart: cartDto({ state: 'void', items: [] }) })).kind,
    ).toBe('void');
  });

  it('空车：车可成交但没有商品行 → empty_cart', () => {
    expect(emptyView().kind).toBe('empty_cart');
  });

  it('四态两两互斥：同一份输入只会落在一个 kind 上', () => {
    const kinds = [
      reviewView().kind,
      receiptView().kind,
      emptyView().kind,
      voidView().kind,
    ];
    expect(new Set(kinds).size).toBe(4);
  });
});

describe('页面 URL 与收据装配（D-28 拆页）', () => {
  it('receiptHref：一般 token → /c/<token>/receipt（成交後導向與 3xx 共用）', () => {
    expect(receiptHref(TOKEN)).toBe(`/c/${TOKEN}/receipt`);
  });

  it('cartHref：一般 token → /c/<token>（購物車頁、頁頭購物車與回退導向共用）', () => {
    expect(cartHref(TOKEN)).toBe(`/c/${TOKEN}`);
  });

  it('buildReceiptView 直接由訂單建出收據態，不需要商品目錄 / 庫存查詢', () => {
    const view = buildReceiptView(TOKEN, orderDto(), NOW);

    expect(view.kind).toBe('receipt');
    expect(view.items).toHaveLength(3);
    expect(view.cancel.endpoint).toBe(`/api/handoffs/${TOKEN}/cancel`);
    expect(view.summary.lines.map((line) => line.valueLabel)).toEqual([
      'NT$2,810',
      '-NT$100',
      'NT$0',
      '-NT$136',
      'NT$2,574',
    ]);
  });
});

describe('可核对态：商品行与五段金额', () => {
  it('商品行取名称、规格、单价、数量；名称与规格来自商品，金额来自 cart 行快照', () => {
    const view = reviewView();
    expect(view.kind).toBe('review');
    if (view.kind !== 'review') return;

    expect(view.items).toHaveLength(3);
    expect(view.items[0]).toMatchObject({
      productId: 'P001',
      name: '亞麻襯衫',
      specLabel: '米白・M',
      thumbLabel: '襯衫',
      unitPriceLabel: 'NT$1,280',
      quantity: 1,
      quantityLabel: '× 1',
    });
    expect(view.items[1]).toMatchObject({
      name: '陶瓷馬克杯',
      specLabel: '灰藍',
      unitPriceLabel: 'NT$420',
      quantityLabel: '× 2',
    });
    // 「共 N 件」= 總件數（Σ quantity）：1 + 2 + 1 = 4，不是 3 行（D-25 修訂）。
    expect(view.countLabel).toBe('共 4 件');
  });

  it('购物车行带商品目录的 imageUrl；无图商品保留品类文字作占位（D-21 成交前实时图）', () => {
    const view = reviewView();
    if (view.kind !== 'review') throw new Error('expected review');

    expect(view.items[0]).toMatchObject({
      productId: 'P001',
      imageUrl: 'https://cdn.example.test/P001-current.jpg',
      thumbLabel: '襯衫',
    });
    expect(view.items[1]).toMatchObject({
      productId: 'P002',
      imageUrl: null,
      thumbLabel: '居家',
    });
    expect(view.items[2]).toMatchObject({
      productId: 'P003',
      imageUrl: 'https://cdn.example.test/P003-current.jpg',
      thumbLabel: '配件',
    });
  });

  it('商品缺失时 imageUrl 为 null、占位文字为空串，不崩', () => {
    const view = viewOf(previewOf(), { products: [] });
    if (view.kind !== 'review') throw new Error('expected review');

    expect(view.items[0]).toMatchObject({
      name: 'P001',
      imageUrl: null,
      thumbLabel: '',
    });
  });

  it('五段金额逐行：2,810 / -100 / 0 / -136 / 2,574（全部来自 quote）', () => {
    const view = reviewView();
    if (view.kind !== 'review') throw new Error('expected review');

    expect(view.summary.lines.map((line) => line.id)).toEqual([
      'subtotal',
      'threshold_discount',
      'shipping',
      'agent_discount',
      'total',
    ]);
    expect(view.summary.lines.map((line) => line.label)).toEqual([
      '商品總計',
      '優惠折扣',
      '運費',
      'AI 助理 95 折',
      '訂購總額',
    ]);
    expect(amountValues(view)).toEqual([
      'NT$2,810',
      '-NT$100',
      'NT$0',
      '-NT$136',
      'NT$2,574',
    ]);
  });

  it('运费展示取 -shipping：-100 → NT$100，不把负数印成運費 -NT$100', () => {
    const view = viewOf(
      previewOf({
        cart: cartDto({
          quote: quoteDto({
            subtotal: 2_810,
            threshold_discount: 0,
            shipping: -100,
            agent_discount: 0,
            total: 2_910,
          }),
        }),
      }),
    );
    if (view.kind !== 'review') throw new Error('expected review');

    const shipping = view.summary.lines.find((line) => line.id === 'shipping');
    expect(shipping?.valueLabel).toBe('NT$100');
    expect(JSON.stringify(shipping)).not.toContain('-NT$');
  });

  it('折扣行显示负号；折扣为 0 时显示 NT$0（不出现 -NT$0）', () => {
    const view = viewOf(
      previewOf({
        cart: cartDto({
          quote: quoteDto({
            subtotal: 990,
            threshold_discount: 0,
            shipping: 0,
            agent_discount: 0,
            total: 990,
          }),
        }),
      }),
    );
    if (view.kind !== 'review') throw new Error('expected review');

    expect(amountValues(view)).toEqual([
      'NT$990',
      'NT$0',
      'NT$0',
      'NT$0',
      'NT$990',
    ]);
    expect(JSON.stringify(view.summary)).not.toContain('-NT$0');
  });

  it('免运提示的门槛从定价常量派生（NT$990），不写死在页面里', () => {
    const free = reviewView();
    if (free.kind !== 'review') throw new Error('expected review');
    expect(
      free.summary.lines.find((line) => line.id === 'shipping')?.note,
    ).toBe('已達免運門檻 NT$990');

    const charged = viewOf(
      previewOf({
        cart: cartDto({
          quote: quoteDto({ shipping: -100, total: 2_674 }),
        }),
      }),
    );
    if (charged.kind !== 'review') throw new Error('expected review');
    expect(
      charged.summary.lines.find((line) => line.id === 'shipping')?.note,
    ).toBe('未達免運門檻 NT$990・運費 NT$100');
  });

  it('「AI 助理 95 折」下带套用说明（白名单里的第二句）', () => {
    const view = reviewView();
    if (view.kind !== 'review') throw new Error('expected review');

    const agent = view.summary.lines.find((line) => line.id === 'agent_discount');
    expect(agent?.label).toBe('AI 助理 95 折');
    expect(agent?.note).toBe('・由 AI 助理建立報價時套用');
  });

  it('报价有效期由 expires_at 与传入的 now 算出：報價有效至 12:39（剩 28 分）', () => {
    const view = reviewView();
    if (view.kind !== 'review') throw new Error('expected review');

    expect(view.validity.label).toBe('報價有效至 12:39（剩 28 分）');
    expect(view.announce).toBe('報價有效至 12:39（剩 28 分）');
  });

  it('剩余分钟不读系统时钟：同一个 now 总是得到同一句话', () => {
    const first = reviewView();
    const second = reviewView();
    expect(first).toEqual(second);
  });

  it('CTA 只承诺下一步：「前往結帳」链接到 checkout 子路由', () => {
    const view = reviewView();
    if (view.kind !== 'review') throw new Error('expected review');

    expect(view.cta).toEqual({
      label: '前往結帳',
      href: `/c/${TOKEN}/checkout`,
    });
    expect(view.ctaNote).toBe('下一步才需要填寫收貨資訊');
    expect(view.mobileBar).toMatchObject({
      label: '訂購總額',
      totalLabel: 'NT$2,574',
      cta: { label: '前往結帳', href: `/c/${TOKEN}/checkout` },
    });
  });
});

describe('可核对态：数量编辑模型', () => {
  it('每行都有下限 1、上限与移除语义；review 态带上 PATCH 需要的 cartId', () => {
    const view = reviewView();
    if (view.kind !== 'review') throw new Error('expected review');

    expect(view.cartId).toBe('cart_1');

    const p001 = editorLineOf(view, 'P001');
    expect(p001).toMatchObject({
      minQuantity: 1,
      // 默认 fixture：库存 10、本车无有效预留 → 上限 10。
      maxQuantity: 10,
      canIncrease: true,
      canDecrease: true,
      unavailableReason: null,
      decreaseRemovesItem: true,
    });
    // 数量为 1：减号会移除整行，无障碍名称必须说清楚。
    expect(p001.decreaseAriaLabel).toBe('減少 亞麻襯衫 的數量並移出購物車');
    expect(p001.increaseAriaLabel).toBe('增加 亞麻襯衫 的數量');
    expect(p001.removeAriaLabel).toBe('移除 亞麻襯衫');

    const p002 = editorLineOf(view, 'P002');
    expect(p002.decreaseRemovesItem).toBe(false);
    expect(p002.decreaseAriaLabel).toBe('減少 陶瓷馬克杯 的數量');
    expect(p002.quantityGroupLabel).toBe('陶瓷馬克杯 數量');
  });

  it('有限库存的上限取可售量 + 本车自己的有效预留（绝对清单会替换掉它）', () => {
    const view = viewOf(
      previewOf({
        cart: cartDto({
          items: [{ product_id: 'P001', unit_price: 1_280, quantity: 1 }],
          reservations: [
            {
              product_id: 'P001',
              quantity: 1,
              expires_at: '2026-11-28T03:00:00.000Z',
              active: true,
            },
          ],
        }),
      }),
      {
        availability: [
          availabilityOf({
            product_id: 'P001',
            stock: 5,
            reserved: 1,
            // availability 只算「别人现在能买到的」：5 − 本车 1 = 4。
            available: 4,
          }),
        ],
      },
    );

    expect(editorLineOf(view, 'P001')).toMatchObject({
      maxQuantity: 5,
      canIncrease: true,
    });
  });

  it('数量上限只消费页面算好的 editorBounds，视图模型不再重算库存', () => {
    const view = viewOf(previewOf(), {
      // 故意给比 availability 更小的上限：模型必须照用，不能自己再算一次。
      editorBounds: { P001: 2, P002: 5, P003: 1 },
    });

    expect(editorLineOf(view, 'P001')).toMatchObject({
      maxQuantity: 2,
      canIncrease: true,
    });
    expect(editorLineOf(view, 'P002')).toMatchObject({
      maxQuantity: 5,
      canIncrease: true,
    });
    // 当前数量 1、上限 1：到顶但商品可售，不给误导原因。
    expect(editorLineOf(view, 'P003')).toMatchObject({
      maxQuantity: 1,
      canIncrease: false,
      unavailableReason: null,
    });
  });

  it('无限库存给固定上限 10（与加购口径一致），不渲染 Infinity', () => {
    const view = reviewView();
    const p003 = editorLineOf(view, 'P003');

    expect(p003.maxQuantity).toBe(10);
    expect(p003.canIncrease).toBe(true);
    expect(JSON.stringify(p003)).not.toContain('Infinity');
  });

  it('售罄 / 暂未开售的行不可加回：加号禁用 + 各自的禁用原因', () => {
    const view = viewOf(
      previewOf({
        cart: cartDto({
          items: [
            { product_id: 'P002', unit_price: 420, quantity: 1 },
            { product_id: 'P001', unit_price: 1_280, quantity: 1 },
          ],
          reservations: [],
        }),
      }),
      {
        availability: [
          availabilityOf({
            product_id: 'P002',
            stock: 0,
            available: 0,
            reservable: false,
          }),
          availabilityOf({
            product_id: 'P001',
            price: 0,
            stock: 10,
            available: 10,
            reservable: false,
          }),
        ],
      },
    );

    expect(editorLineOf(view, 'P002')).toMatchObject({
      canIncrease: false,
      // 保留这行就会被服务端拒绝（PRODUCT_NOT_RESERVABLE）；只能整行移除。
      canDecrease: false,
      unavailableReason: '已售完，無法調整數量',
    });
    expect(editorLineOf(view, 'P001')).toMatchObject({
      canIncrease: false,
      canDecrease: false,
      unavailableReason: '尚未開賣，無法調整數量',
    });
  });

  it('未到开卖时刻（价格与库存正常但不可预留）同样不可加回', () => {
    const view = viewOf(
      previewOf({
        cart: cartDto({
          items: [{ product_id: 'P002', unit_price: 420, quantity: 1 }],
          reservations: [],
        }),
      }),
      {
        availability: [
          availabilityOf({
            product_id: 'P002',
            stock: 10,
            available: 10,
            reservable: false,
            sale_starts_at: '2026-11-28T04:00:00.000Z',
          }),
        ],
      },
    );

    expect(editorLineOf(view, 'P002')).toMatchObject({
      canIncrease: false,
      canDecrease: false,
      unavailableReason: '尚未開賣，無法調整數量',
    });
  });

  it('可售量被本车自己吃满（available = 0）仍可减少数量，不误判成售罄', () => {
    const view = viewOf(
      previewOf({
        cart: cartDto({
          items: [{ product_id: 'P002', unit_price: 420, quantity: 3 }],
          reservations: [
            {
              product_id: 'P002',
              quantity: 3,
              expires_at: '2026-11-28T03:00:00.000Z',
              active: true,
            },
          ],
        }),
      }),
      {
        availability: [
          availabilityOf({
            product_id: 'P002',
            stock: 3,
            reserved: 3,
            available: 0,
            reservable: true,
          }),
        ],
      },
    );

    expect(editorLineOf(view, 'P002')).toMatchObject({
      maxQuantity: 3,
      canIncrease: false,
      canDecrease: true,
      unavailableReason: null,
    });
  });

  it('到上限但商品仍可售：加号禁用，但不给「已售完」这类误导原因', () => {
    const view = viewOf(
      previewOf({
        cart: cartDto({
          items: [{ product_id: 'P002', unit_price: 420, quantity: 3 }],
          reservations: [],
        }),
      }),
      {
        availability: [
          availabilityOf({ product_id: 'P002', stock: 3, available: 3 }),
        ],
      },
    );

    expect(editorLineOf(view, 'P002')).toMatchObject({
      maxQuantity: 3,
      canIncrease: false,
      canDecrease: true,
      unavailableReason: null,
    });
  });

  it('编辑模型只在 review 态出现：收据 / 空车 / 作废没有数量或移除动作', () => {
    for (const view of [receiptView(), emptyView(), voidView()]) {
      const serialized = JSON.stringify(view);
      expect(serialized).not.toContain('maxQuantity');
      expect(serialized).not.toContain('移除');
    }
  });
});

describe('改车失败：错误码 → 人话', () => {
  it('库存不足 / 跨站被拒各有独立文案', () => {
    expect(updateCartErrorMessage('INSUFFICIENT_STOCK')).toBe(
      HANDOFF_COPY.editor.errors.INSUFFICIENT_STOCK,
    );
    expect(updateCartErrorMessage('WEB_ONLY')).toBe(
      HANDOFF_COPY.editor.errors.WEB_ONLY,
    );
    expect(updateCartErrorMessage('INSUFFICIENT_STOCK')).not.toBe(
      updateCartErrorMessage('WEB_ONLY'),
    );
  });

  it('PATCH 可能出现的业务码都有非空文案，未列出的码落到显式兜底', () => {
    const codes = [
      'INSUFFICIENT_STOCK',
      'WEB_ONLY',
      'CART_NOT_FOUND',
      'CART_NOT_CONVERTIBLE',
      'PRODUCT_NOT_FOUND',
      'PRODUCT_NOT_RESERVABLE',
      'INVALID_INPUT',
      'RATE_LIMITED',
      'INTERNAL',
    ];

    for (const code of codes) {
      const message = updateCartErrorMessage(code);
      expect(message).not.toBe('');
      expect(message).not.toBe(HANDOFF_COPY.editor.errors.fallback);
    }

    // 契约只增不改：未来新增码在页面更新前也必须给人话，而不是空串或 undefined。
    expect(updateCartErrorMessage('SOME_FUTURE_CODE')).toBe(
      HANDOFF_COPY.editor.errors.fallback,
    );
    expect(updateCartErrorMessage(undefined)).toBe(
      HANDOFF_COPY.editor.errors.fallback,
    );
    expect(updateCartErrorMessage(null)).toBe(
      HANDOFF_COPY.editor.errors.fallback,
    );
  });
});

describe('重新报价：提示与 aria-live 播报文案', () => {
  it('页面提示固定是「已重新報價」，播报里带新总额', () => {
    expect(HANDOFF_COPY.editor.repriced).toBe('已重新報價');
    expect(HANDOFF_COPY.editor.repricedAnnounce('NT$1,900')).toBe(
      '已重新報價・訂購總額 NT$1,900',
    );
  });
});

describe('收据态：成交快照', () => {
  it('订单编号在标题位置，带已完成角标与永久有效说明', () => {
    const view = receiptView();
    if (view.kind !== 'receipt') throw new Error('expected receipt');

    expect(view.title).toBe('ORD-20261127-1A2B3C4D');
    expect(view.badge).toBe('已完成');
    expect(view.subtitle).toContain('訂單已成立');
  });

  it('五段金额取成交快照（order.pricing），不是当前重新报价的 cart.quote', () => {
    const view = viewOf(
      previewOf({
        // 故意让当前报价与成交快照不同：页面必须展示成交那一刻的数字。
        cart: cartDto({
          state: 'converted',
          quote: quoteDto({ total: 9_999 }),
        }),
        order: orderDto(),
      }),
    );
    if (view.kind !== 'receipt') throw new Error('expected receipt');

    expect(amountValues(view)).toEqual([
      'NT$2,810',
      '-NT$100',
      'NT$0',
      '-NT$136',
      'NT$2,574',
    ]);
  });

  it('商品名与单价取订单行快照，不随商品表改名改价', () => {
    const view = viewOf(
      previewOf({ cart: cartDto({ state: 'converted' }), order: orderDto() }),
      {
        products: [
          product({ id: 'P001', name: '改過名的商品', price: 1 }),
          product({ id: 'P002', name: '改過名的商品', price: 1 }),
          product({ id: 'P003', name: '改過名的商品', price: 1 }),
        ],
      },
    );
    if (view.kind !== 'receipt') throw new Error('expected receipt');

    expect(view.items.map((item) => item.name)).toEqual([
      '亞麻襯衫（成交快照）',
      '陶瓷馬克杯（成交快照）',
      '帆布托特包（成交快照）',
    ]);
    expect(view.items.map((item) => item.unitPriceLabel)).toEqual([
      'NT$1,280',
      'NT$420',
      'NT$690',
    ]);
  });

  it('收据商品图取下单时的订单快照 image_url，不是商品目录的当前图', () => {
    const view = viewOf(
      previewOf({ cart: cartDto({ state: 'converted' }), order: orderDto() }),
      {
        products: [
          product({
            id: 'P001',
            name: '改過圖的商品',
            image_url: 'https://cdn.example.test/P001-changed.jpg',
          }),
        ],
      },
    );
    if (view.kind !== 'receipt') throw new Error('expected receipt');

    expect(view.items.map((item) => item.imageUrl)).toEqual([
      'https://cdn.example.test/P001-snapshot.jpg',
      null,
      null,
    ]);
    expect(JSON.stringify(view.items)).not.toContain('P001-changed.jpg');
  });

  it('历史订单 / 无图订单的 imageUrl 是 null，并用名称首字作占位（不 404、不崩）', () => {
    const view = receiptView();
    if (view.kind !== 'receipt') throw new Error('expected receipt');

    expect(view.items[1]?.imageUrl).toBeNull();
    expect(view.items[1]?.thumbLabel).toBe('陶');
    expect(view.items[2]?.imageUrl).toBeNull();
    expect(view.items[2]?.thumbLabel).toBe('帆');
  });

  it('收件信息是掩码后的 DTO 值，不出现完整个资', () => {
    const view = receiptView();
    if (view.kind !== 'receipt') throw new Error('expected receipt');

    const values = view.recipient.rows.map((row) => row.value);
    expect(values).toEqual(['王**', '0912***678', '台北市***', 'mi***@example.com']);
    expect(view.recipient.rows.map((row) => row.label)).toEqual([
      '收件人',
      '手機',
      '地址',
      'Email',
    ]);
  });

  it('付款声明是「模擬付款，不會真實扣款」', () => {
    const view = receiptView();
    if (view.kind !== 'receipt') throw new Error('expected receipt');

    expect(view.payment.declaration).toBe('模擬付款，不會真實扣款');
  });

  it('已取消的收据仍可打开：金额、掩码个资与付款声明与成交时一致', () => {
    const view = viewOf(
      previewOf({
        cart: cartDto({ state: 'converted' }),
        order: orderDto({ status: 'cancelled' }),
      }),
    );
    if (view.kind !== 'receipt') throw new Error('expected receipt');

    expect(amountValues(view)).toEqual([
      'NT$2,810',
      '-NT$100',
      'NT$0',
      '-NT$136',
      'NT$2,574',
    ]);
    expect(view.recipient.rows.map((row) => row.value)).toEqual([
      '王**',
      '0912***678',
      '台北市***',
      'mi***@example.com',
    ]);
    expect(view.payment.declaration).toBe('模擬付款，不會真實扣款');
    expect(view.items).toHaveLength(3);
  });

  it('不显示渠道归因字段（created_channel / checkout_channel）', () => {
    const serialized = JSON.stringify(receiptView());

    expect(serialized).not.toContain('created_channel');
    expect(serialized).not.toContain('checkout_channel');
    expect(serialized).not.toContain('channel');
  });

  it('同一条链接重开仍是同一张收据（确定性）', () => {
    expect(receiptView()).toEqual(receiptView());
  });

  it('收据只有回到商品页的出口，没有 checkout 链接', () => {
    const serialized = JSON.stringify(receiptView());

    expect(serialized).not.toContain('/checkout');
    expect(serialized).not.toContain('前往結帳');
  });
});

describe('收据态：取消模型（30 分钟窗口）', () => {
  /** orderDto 的 cancel_deadline = 04:41，默认 NOW = 04:11 → 窗口 30 分。 */

  it('窗口内：canCancel 为真，剩余时间由 now 与 cancel_deadline 算出', () => {
    const view = receiptView();
    if (view.kind !== 'receipt') throw new Error('expected receipt');

    expect(view.cancel.canCancel).toBe(true);
    expect(view.cancel.windowLabel).toBe('可取消至 12:41（剩 30 分）');
    expect(view.cancel.ctaLabel).toBe('取消訂單');
    expect(view.cancel.busyLabel).toBe('取消中…');
    expect(view.cancel.cancelledLabel).toBeNull();
    expect(view.cancel.closedLabel).toBeNull();
    expect(view.cancel.endpoint).toBe(`/api/handoffs/${TOKEN}/cancel`);
  });

  it('剩余分钟只由传入的 now 决定：04:13 → 剩 28 分，且同一输入总是同一句话', () => {
    const at = new Date('2026-11-27T04:13:00.000Z');
    const first = viewOf(
      previewOf({ cart: cartDto({ state: 'converted' }), order: orderDto() }),
      { now: at },
    );
    const second = viewOf(
      previewOf({ cart: cartDto({ state: 'converted' }), order: orderDto() }),
      { now: at },
    );
    if (first.kind !== 'receipt') throw new Error('expected receipt');

    expect(first.cancel.windowLabel).toBe('可取消至 12:41（剩 28 分）');
    expect(first).toEqual(second);
  });

  it('窗口边界：now === cancel_deadline 仍可取消（剩 0 分），晚 1ms 不可取消并解释原因', () => {
    const base = previewOf({ cart: cartDto({ state: 'converted' }), order: orderDto() });

    const atDeadline = viewOf(base, {
      now: new Date('2026-11-27T04:41:00.000Z'),
    });
    if (atDeadline.kind !== 'receipt') throw new Error('expected receipt');
    expect(atDeadline.cancel.canCancel).toBe(true);
    expect(atDeadline.cancel.windowLabel).toBe('可取消至 12:41（剩 0 分）');

    const late = viewOf(base, { now: new Date('2026-11-27T04:41:00.001Z') });
    if (late.kind !== 'receipt') throw new Error('expected receipt');
    expect(late.cancel.canCancel).toBe(false);
    expect(late.cancel.windowLabel).toBeNull();
    expect(late.cancel.cancelledLabel).toBeNull();
    expect(late.cancel.closedLabel).toBe(
      '已超過取消期限（12:41），這張訂單不能再取消。',
    );
  });

  it('已取消：角标与说明变成「已取消」，按钮不可用，窗口文案消失', () => {
    const view = viewOf(
      previewOf({
        cart: cartDto({ state: 'converted' }),
        order: orderDto({ status: 'cancelled' }),
      }),
    );
    if (view.kind !== 'receipt') throw new Error('expected receipt');

    expect(view.badge).toBe('已取消');
    expect(view.subtitle).toContain('訂單已取消');
    expect(view.announce).toBe('已取消・此連結永久有效');
    expect(view.cancel.canCancel).toBe(false);
    expect(view.cancel.windowLabel).toBeNull();
    expect(view.cancel.closedLabel).toBeNull();
    expect(view.cancel.cancelledLabel).toBe(HANDOFF_COPY.cancel.cancelled);

    // 已取消是绝对状态：即使 now 还在窗口内也不再可取消。
    const withinWindow = viewOf(
      previewOf({
        cart: cartDto({ state: 'converted' }),
        order: orderDto({ status: 'cancelled' }),
      }),
      { now: new Date('2026-11-27T04:12:00.000Z') },
    );
    if (withinWindow.kind !== 'receipt') throw new Error('expected receipt');
    expect(withinWindow.cancel.canCancel).toBe(false);
  });

  it('文案不重算窗口长度：只看 cancel_deadline 与 now，不看 created_at', () => {
    const view = viewOf(
      previewOf({
        cart: cartDto({ state: 'converted' }),
        order: orderDto({
          // 即使 created_at 与 deadline 相差很多天，也只显示截止钟点。
          created_at: '2026-11-01T00:00:00.000Z',
          cancel_deadline: '2026-11-27T04:26:00.000Z',
        }),
      }),
      { now: new Date('2026-11-27T04:13:00.000Z') },
    );
    if (view.kind !== 'receipt') throw new Error('expected receipt');

    expect(view.cancel.windowLabel).toBe('可取消至 12:26（剩 13 分）');
    expect(JSON.stringify(view.cancel)).not.toContain('30 分鐘');
    expect(JSON.stringify(view.cancel)).not.toContain('15 分鐘');
  });

  it('cancel_deadline 不可解析时不崩：只说期限已过，不编造钟点', () => {
    const view = viewOf(
      previewOf({
        cart: cartDto({ state: 'converted' }),
        order: orderDto({ cancel_deadline: 'not-a-date' }),
      }),
    );
    if (view.kind !== 'receipt') throw new Error('expected receipt');

    expect(view.cancel.canCancel).toBe(false);
    expect(view.cancel.windowLabel).toBeNull();
    expect(view.cancel.closedLabel).toBe(HANDOFF_COPY.cancel.closedUnknown);
  });

  it('取消模型只在收据态出现：其余三态没有取消端点或取消按钮', () => {
    for (const view of [reviewView(), emptyView(), voidView()]) {
      const serialized = JSON.stringify(view);
      expect(serialized).not.toContain('/cancel');
      expect(serialized).not.toContain('取消訂單');
    }
  });
});

describe('取消失败：错误码 → 人话', () => {
  it('窗口关闭 / 跨站被拒 / 车没有订单各有独立文案（过期不等于不能成交）', () => {
    const windowClosed = cancelOrderErrorMessage('CANCEL_WINDOW_CLOSED');
    const webOnly = cancelOrderErrorMessage('WEB_ONLY');
    const notConvertible = cancelOrderErrorMessage('CART_NOT_CONVERTIBLE');

    expect(windowClosed).toBe(HANDOFF_COPY.cancel.errors.CANCEL_WINDOW_CLOSED);
    expect(webOnly).toBe(HANDOFF_COPY.cancel.errors.WEB_ONLY);
    expect(notConvertible).toBe(HANDOFF_COPY.cancel.errors.CART_NOT_CONVERTIBLE);
    expect(new Set([windowClosed, webOnly, notConvertible]).size).toBe(3);
    expect(windowClosed).toContain('取消期限');
  });

  it('取消端点可能返回的业务码都有非空文案，未列出的码落到显式兜底', () => {
    const codes = [
      'CANCEL_WINDOW_CLOSED',
      'WEB_ONLY',
      'CART_NOT_CONVERTIBLE',
      'CART_NOT_FOUND',
      'INVALID_INPUT',
      'INTERNAL',
    ];

    for (const code of codes) {
      const message = cancelOrderErrorMessage(code);
      expect(message).not.toBe('');
      expect(message).not.toBe(HANDOFF_COPY.cancel.errors.fallback);
    }

    // 契约只增不改：未来新增码在页面更新前也必须给人话，而不是空串或 undefined。
    expect(cancelOrderErrorMessage('SOME_FUTURE_CODE')).toBe(
      HANDOFF_COPY.cancel.errors.fallback,
    );
    expect(cancelOrderErrorMessage(undefined)).toBe(
      HANDOFF_COPY.cancel.errors.fallback,
    );
    expect(cancelOrderErrorMessage(null)).toBe(
      HANDOFF_COPY.cancel.errors.fallback,
    );
  });
});

describe('空车与已作废：说明 + 回到商品页', () => {
  it('空车有独立文案与「回到商品頁」，不承诺成交', () => {
    const view = emptyView();
    if (view.kind !== 'empty_cart') throw new Error('expected empty_cart');

    expect(view.notice.title).toBe('這輛購物車是空的');
    expect(view.notice.message).toContain('請重新建立一輛購物車');
    expect(view.notice.action).toEqual({ label: '回到商品頁', href: '/' });
    expect(view.announce).toBeNull();
  });

  it('已作废有独立文案（請重新建立一輛購物車），且没有「前往結帳」', () => {
    const view = voidView();
    if (view.kind !== 'void') throw new Error('expected void');

    expect(view.notice.title).toBe('這輛購物車已被作廢');
    expect(view.notice.message).toContain('請重新建立一輛購物車');
    expect(view.notice.action).toEqual({ label: '回到商品頁', href: '/' });
    expect(JSON.stringify(view)).not.toContain('/checkout');
    expect(JSON.stringify(view)).not.toContain('前往結帳');
  });

  it('空车与已作废的文案彼此独立（不是同一句复用）', () => {
    const empty = emptyView();
    const voided = voidView();
    if (empty.kind !== 'empty_cart' || voided.kind !== 'void') {
      throw new Error('expected empty_cart & void');
    }

    expect(empty.notice.title).not.toBe(voided.notice.title);
    expect(empty.notice.message).not.toBe(voided.notice.message);
  });
});

describe('D-12 文案守卫（页面可见字符串）', () => {
  it('四态 + 视图模型文案 + 外壳文案里，除白名单外没有 AI / 助理', () => {
    const strings = [
      ...collectStrings([reviewView(), receiptView(), emptyView(), voidView()]),
      ...collectStrings(HANDOFF_COPY),
      ...collectStrings(STORE_SHELL_COPY),
    ];
    expect(aiCopyOffenders(strings)).toEqual([]);
  });

  it('白名单里的两句确实出现（守卫不是空转）', () => {
    const view = reviewView();
    if (view.kind !== 'review') throw new Error('expected review');
    const strings = collectStrings(view);

    expect(strings).toContain('AI 助理 95 折');
    expect(strings).toContain('・由 AI 助理建立報價時套用');
  });
});

describe('不渲染退化值', () => {
  it('无限库存（stock = -1）的渲染模型里没有 Infinity / NaN', () => {
    const view = viewOf(
      previewOf(),
      {
        products: [
          product({ id: 'P001', stock: -1 }),
          product({ id: 'P002', stock: -1 }),
          product({ id: 'P003', stock: -1 }),
        ],
      },
    );
    const serialized = JSON.stringify(view);

    expect(serialized).not.toContain('Infinity');
    expect(serialized).not.toContain('NaN');
  });

  it('商品行找不到对应商品时退回 product_id 作为名称，不崩、不编造金额', () => {
    const view = viewOf(previewOf(), { products: [] });
    if (view.kind !== 'review') throw new Error('expected review');

    expect(view.items.map((item) => item.name)).toEqual(['P001', 'P002', 'P003']);
    expect(view.items[0]?.specLabel).toBeNull();
    expect(amountValues(view)).toEqual([
      'NT$2,810',
      '-NT$100',
      'NT$0',
      '-NT$136',
      'NT$2,574',
    ]);
  });
});
