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
import type { CartDto } from '../../contracts/cart';
import type { HandoffPreview } from '../../contracts/handoff';
import type { OrderDto } from '../../contracts/order';
import type { ProductDto } from '../../contracts/product';
import type { QuoteDto } from '../../contracts/quote';
import { STORE_SHELL_COPY } from '../_components/copy';
import { buildHandoffView, HANDOFF_COPY } from './handoff';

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
    specs: { 顏色: '米白', 尺寸: 'M' },
    sale_starts_at: null,
  };
  return { ...base, ...overrides };
}

const PRODUCTS: ProductDto[] = [
  product({ id: 'P001', name: '亞麻襯衫', category: '襯衫', specs: { 顏色: '米白', 尺寸: 'M' } }),
  product({ id: 'P002', name: '陶瓷馬克杯', category: '居家', specs: { 顏色: '灰藍' } }),
  product({ id: 'P003', name: '帆布托特包', category: '配件', specs: { 顏色: '原色' } }),
];

function orderDto(overrides: Partial<OrderDto> = {}): OrderDto {
  return {
    id: 'ord_1',
    order_no: 'ORD-20261127-1A2B3C4D',
    cart_id: 'cart_1',
    status: 'confirmed',
    created_channel: 'agent',
    checkout_channel: 'web',
    items: [
      { product_id: 'P001', name: '亞麻襯衫（成交快照）', unit_price: 1_280, quantity: 1 },
      { product_id: 'P002', name: '陶瓷馬克杯（成交快照）', unit_price: 420, quantity: 2 },
      { product_id: 'P003', name: '帆布托特包（成交快照）', unit_price: 690, quantity: 1 },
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
  options: { products?: readonly ProductDto[]; now?: Date } = {},
) {
  return buildHandoffView({
    token: TOKEN,
    preview,
    products: options.products ?? PRODUCTS,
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
    expect(view.countLabel).toBe('共 3 件');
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

  it('不显示取消按钮、不承诺取消（本期未实现）', () => {
    const view = receiptView();
    const serialized = JSON.stringify(view);

    expect(serialized).not.toContain('取消');
    expect(serialized).not.toContain('cancel');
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
  /** 白名单只有折扣行与它的说明；其余任何可见文案都不得出现 AI / 助理。 */
  const ALLOWED_AI_STRINGS = new Set([
    'AI 助理 95 折',
    '・由 AI 助理建立報價時套用',
  ]);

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

  it('四态 + 视图模型文案 + 外壳文案里，除白名单外没有 AI / 助理', () => {
    const strings = [
      ...collectStrings([reviewView(), receiptView(), emptyView(), voidView()]),
      ...collectStrings(HANDOFF_COPY),
      ...collectStrings(STORE_SHELL_COPY),
    ];
    const offenders = strings.filter(
      (text) => /AI|助理/.test(text) && !ALLOWED_AI_STRINGS.has(text),
    );

    expect(offenders).toEqual([]);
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
