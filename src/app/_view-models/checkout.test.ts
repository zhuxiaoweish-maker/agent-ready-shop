/**
 * 下单页（`/c/<token>/checkout`）的纯视图模型单测。
 *
 * 接缝只有一个：契约类型（HandoffPreview / ProductDto / now）→ 三态渲染模型。
 * 不需要 DOM、不读时钟、不碰数据库——下单页的表单字段、五段金额摘要、报价
 * 有效期、错误码文案与 CTA 可用性只在这里被验证。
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
import { RECIPIENT_MAX_LENGTHS } from '../../contracts/recipient';
import type { AddressBook } from '../../lib/address-book';
import {
  addAddress,
  clearAddressBook,
  emptyAddressBook,
  removeAddress,
  selectAddress,
} from '../../lib/address-book';
import { STORE_SHELL_COPY } from '../_components/copy';
import {
  aiCopyOffenders,
  collectStrings,
} from './copy-guard.testing';
import {
  addressEntryToValues,
  buildAddressCardView,
  buildCheckoutSubmission,
  buildCheckoutView,
  buildRefreshedCheckoutView,
  canSubmitCheckout,
  CHECKOUT_COPY,
  checkoutAddressToast,
  checkoutErrorMessage,
  checkoutFieldLengthError,
  formatAddressPhone,
  initialCheckoutAddressMode,
  selectedAddressEntry,
  toConfirmRecipient,
  validateCheckoutAddressForm,
  type CheckoutAddressMode,
  type CheckoutFieldId,
  type CheckoutFormState,
  type CheckoutPageState,
  type CheckoutRecipientValues,
} from './checkout';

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

function previewOf(overrides: Partial<HandoffPreview> = {}): HandoffPreview {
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
    specs: { 顏色: '米白', 尺寸: 'M' },
    category: '襯衫',
    image_url: 'https://cdn.example.test/P001-510x510.jpg',
  }),
  product({
    id: 'P002',
    name: '陶瓷馬克杯',
    specs: { 顏色: '灰藍' },
    category: '居家',
    image_url: null,
  }),
  product({ id: 'P003', name: '帆布托特包', specs: { 顏色: '原色' }, category: '配件' }),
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
      { product_id: 'P001', name: '亞麻襯衫（成交快照）', image_url: null, unit_price: 1_280, quantity: 1 },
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
      email: null,
    },
    payment: { method: 'simulated', status: 'paid', paid_at: '2026-11-27T04:11:00.000Z' },
    cancel_deadline: '2026-11-27T04:41:00.000Z',
    created_at: '2026-11-27T04:11:00.000Z',
    ...overrides,
  };
}

function viewOf(
  preview: HandoffPreview,
  options: {
    products?: readonly ProductDto[];
    now?: Date;
    refreshedAfterExpiry?: boolean;
  } = {},
): CheckoutPageState {
  return buildCheckoutView({
    token: TOKEN,
    preview,
    products: options.products ?? PRODUCTS,
    now: options.now ?? NOW,
    refreshedAfterExpiry: options.refreshedAfterExpiry,
  });
}

function formView(): CheckoutFormState {
  const view = viewOf(previewOf());
  if (view.kind !== 'form') throw new Error('expected form');
  return view;
}

function refreshedView() {
  const view = viewOf(previewOf(), { refreshedAfterExpiry: true });
  if (view.kind !== 'refreshed_after_expiry') throw new Error('expected refreshed');
  return view;
}

function rejectedView(preview: HandoffPreview) {
  const view = viewOf(preview);
  if (view.kind !== 'rejected') throw new Error('expected rejected');
  return view;
}

function amountValues(view: CheckoutFormState): string[] {
  return view.summary.lines.map((line) => line.valueLabel);
}

function values(overrides: Partial<CheckoutRecipientValues> = {}): CheckoutRecipientValues {
  return {
    name: '王小明',
    phone: '0912-345-678',
    address: '台北市某路 1 號',
    email: '',
    ...overrides,
  };
}

function fieldOf(view: CheckoutFormState, id: CheckoutFieldId) {
  const field = view.fields.find((candidate) => candidate.id === id);
  if (field === undefined) throw new Error(`没有字段 ${id}`);
  return field;
}

/** 两条地址：addr_1 是默认项，addr_2 是后加的选中项（T2 的不变量）。 */
function addressBookOf(): AddressBook {
  let book = emptyAddressBook();
  book = addAddress(
    book,
    {
      name: '王小明',
      phone: '0912345678',
      address: '台北市大安區復興南路二段 168 號 5 樓',
      email: 'ming@example.com',
    },
    { isDefault: true, now: NOW, makeId: () => 'addr_1' },
  );
  book = addAddress(
    book,
    {
      name: '陳大文',
      phone: '0933221456',
      address: '新北市板橋區文化路一段 266 號 9 樓',
      email: null,
    },
    { now: NOW, makeId: () => 'addr_2' },
  );
  return book;
}

function submissionOf(
  book: AddressBook,
  options: {
    hydrated?: boolean;
    storageAvailable?: boolean;
    mode?: CheckoutAddressMode;
    manualValues?: CheckoutRecipientValues;
    pending?: boolean;
  } = {},
) {
  return buildCheckoutSubmission({
    hydrated: options.hydrated ?? true,
    storageAvailable: options.storageAvailable ?? true,
    mode: options.mode ?? 'address_book',
    book,
    manualValues: options.manualValues ?? values(),
    pending: options.pending,
  });
}

describe('三态判定：优先级与互斥', () => {
  it('车可成交（order 为 null、state = open、有商品）→ form', () => {
    expect(viewOf(previewOf()).kind).toBe('form');
  });

  it('提交后拿到 QUOTE_EXPIRED 才出现 refreshed_after_expiry（首屏没有这个状态）', () => {
    expect(formView().notice).toBeNull();

    const refreshed = refreshedView();
    expect(refreshed.notice).toBe('報價已過期，已為你刷新，請再確認一次');
    expect(refreshed.cta.expiredLabel).toBe('再次確認付款');
  });

  it('QUOTE_EXPIRED 后由纯函数把当前表单提升为 refreshed 态，文案取自模型', () => {
    const form = formView();
    const refreshed = buildRefreshedCheckoutView(form);

    expect(refreshed.kind).toBe('refreshed_after_expiry');
    expect(refreshed.notice).toBe(CHECKOUT_COPY.quoteExpiredNotice);
    // 只换 kind / notice：金额、quote id 与 CTA 模型原样保留。
    expect(refreshed.quoteId).toBe(form.quoteId);
    expect(refreshed.summary).toEqual(form.summary);
    expect(refreshed.cta).toEqual(form.cta);
    // 纯函数不改入参。
    expect(form.notice).toBeNull();
  });

  it('已成交 → rejected（路由层回 /c/<token>，落地即收据）', () => {
    const view = rejectedView(
      previewOf({ cart: cartDto({ state: 'converted' }), order: orderDto() }),
    );
    expect(view.reason).toBe(CHECKOUT_COPY.rejected.completed);
  });

  it('已作废 → rejected，即使车里还有商品', () => {
    const view = rejectedView(previewOf({ cart: cartDto({ state: 'void' }) }));
    expect(view.reason).toBe(CHECKOUT_COPY.rejected.void);
  });

  it('空车 → rejected（不能停在填不了的下单页）', () => {
    const view = rejectedView(previewOf({ cart: cartDto({ items: [] }) }));
    expect(view.reason).toBe(CHECKOUT_COPY.rejected.empty);
  });

  it('状态是 converted 但读不到订单时也不放行', () => {
    const view = rejectedView(previewOf({ cart: cartDto({ state: 'converted' }) }));
    expect(view.kind).toBe('rejected');
  });

  it('rejected 的 redirectTo 恒为 /c/<token>（四个原因一致）', () => {
    const rejected = [
      rejectedView(previewOf({ cart: cartDto({ state: 'converted' }), order: orderDto() })),
      rejectedView(previewOf({ cart: cartDto({ state: 'void' }) })),
      rejectedView(previewOf({ cart: cartDto({ items: [] }) })),
      rejectedView(previewOf({ cart: cartDto({ state: 'converted' }) })),
    ];

    for (const view of rejected) {
      expect(view.redirectTo).toBe(`/c/${TOKEN}`);
    }
  });

  it('三态各自可达且互斥：同一份输入只落在一个 kind 上', () => {
    const kinds = [
      viewOf(previewOf()).kind,
      viewOf(previewOf(), { refreshedAfterExpiry: true }).kind,
      viewOf(previewOf({ cart: cartDto({ items: [] }) })).kind,
    ];

    expect(new Set(kinds).size).toBe(3);
    expect(kinds).toEqual(['form', 'refreshed_after_expiry', 'rejected']);
  });

  it('rejected 不携带表单模型（页面不会渲染输入框）', () => {
    const view = rejectedView(previewOf({ cart: cartDto({ items: [] }) }));
    expect('fields' in view).toBe(false);
    expect('summary' in view).toBe(false);
    expect('quoteId' in view).toBe(false);
  });
});

describe('可填写态：收货信息表单', () => {
  it('四个字段：姓名 / 手机 / 地址必填，Email 选填', () => {
    const view = formView();

    expect(view.fields.map((field) => field.id)).toEqual([
      'name',
      'phone',
      'address',
      'email',
    ]);
    expect(view.fields.map((field) => field.label)).toEqual([
      '收件人姓名',
      '手機',
      '地址',
      'Email',
    ]);
    expect(view.fields.map((field) => field.required)).toEqual([true, true, true, false]);
    expect(view.fields.map((field) => field.requirement)).toEqual([
      '必填',
      '必填',
      '必填',
      '選填',
    ]);
    expect(view.fieldsTitle).toBe('收貨資訊');
  });

  it('长度上限直接取契约 RECIPIENT_MAX_LENGTHS，不另立规则', () => {
    const view = formView();

    expect(fieldOf(view, 'name').maxLength).toBe(RECIPIENT_MAX_LENGTHS.name);
    expect(fieldOf(view, 'phone').maxLength).toBe(RECIPIENT_MAX_LENGTHS.phone);
    expect(fieldOf(view, 'address').maxLength).toBe(RECIPIENT_MAX_LENGTHS.address);
    expect(fieldOf(view, 'email').maxLength).toBe(RECIPIENT_MAX_LENGTHS.email);
  });

  it('输入类型与 autocomplete 只服务输入体验，不引入格式校验', () => {
    const view = formView();

    expect(fieldOf(view, 'name')).toMatchObject({
      type: 'text',
      autoComplete: 'name',
      required: true,
    });
    expect(fieldOf(view, 'phone')).toMatchObject({
      type: 'tel',
      inputMode: 'tel',
      autoComplete: 'tel',
    });
    expect(fieldOf(view, 'address')).toMatchObject({
      type: 'text',
      autoComplete: 'street-address',
    });
    expect(fieldOf(view, 'email')).toMatchObject({
      type: 'email',
      inputMode: 'email',
      autoComplete: 'email',
      required: false,
    });
  });

  it('提交目标：token 与页面渲染时那份报价的 id；成交后回同一条链接', () => {
    const view = formView();

    expect(view.token).toBe(TOKEN);
    expect(view.quoteId).toBe('qte_test');
    expect(view.receiptHref).toBe(`/c/${TOKEN}`);
    expect(view.back).toEqual({ label: '← 回到購物車', href: `/c/${TOKEN}` });
  });

  it('报价 id 为 null（即时计算、未落库）时也如实进入模型，由提交侧省略', () => {
    const view = viewOf(
      previewOf({ cart: cartDto({ quote: quoteDto({ id: null }) }) }),
    );
    if (view.kind !== 'form') throw new Error('expected form');
    expect(view.quoteId).toBeNull();
  });
});

describe('金额摘要：五段逐行、同一份 Quote 快照', () => {
  it('商品總計 / 優惠折扣 / 運費 / AI 助理 95 折 / 訂購總額 = 2,810 / −100 / 0 / −136 / 2,574', () => {
    const view = formView();

    expect(view.summary.title).toBe('訂購金額');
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
          quote: quoteDto({ shipping: -100, total: 2_674 }),
        }),
      }),
    );
    if (view.kind !== 'form') throw new Error('expected form');

    const shipping = view.summary.lines.find((line) => line.id === 'shipping');
    expect(shipping?.valueLabel).toBe('NT$100');
    expect(JSON.stringify(shipping)).not.toContain('-NT$');
  });

  it('折扣为 0 显示 NT$0，不出现 -NT$0', () => {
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
    if (view.kind !== 'form') throw new Error('expected form');

    expect(amountValues(view)).toEqual([
      'NT$990',
      'NT$0',
      'NT$0',
      'NT$0',
      'NT$990',
    ]);
    expect(JSON.stringify(view.summary)).not.toContain('-NT$0');
  });

  it('摘要来自传进来的 quote 快照，不是另算一份', () => {
    const view = viewOf(
      previewOf({
        cart: cartDto({
          quote: quoteDto({
            // 已验证锚点：web S=1050 → 950（满千折百、满 990 免运）。
            subtotal: 1_050,
            threshold_discount: 100,
            shipping: 0,
            agent_discount: 0,
            total: 950,
          }),
        }),
      }),
    );
    if (view.kind !== 'form') throw new Error('expected form');

    expect(amountValues(view)).toEqual([
      'NT$1,050',
      '-NT$100',
      'NT$0',
      'NT$0',
      'NT$950',
    ]);
  });

  it('移动端固定条的总额就是第五段，不重新格式化第二份', () => {
    const view = formView();
    const total = view.summary.lines.find((line) => line.id === 'total');

    expect(view.mobileBar).toEqual({ label: '訂購總額', totalLabel: total?.valueLabel });
  });
});

describe('商品明细：常显、带图、没有折叠与行小计（D-22 / D-16）', () => {
  it('明细不再有展开/收起：首屏就有全部行与「共 N 件」', () => {
    const view = formView();

    expect(view.items.countLabel).toBe('共 3 件');
    expect('expandLabel' in view.items).toBe(false);
    expect('collapseLabel' in view.items).toBe(false);
    expect(view.items.lines).toHaveLength(3);
    expect(view.items.lines[0]).toMatchObject({
      productId: 'P001',
      name: '亞麻襯衫',
      specLabel: '米白・M',
      unitPriceLabel: 'NT$1,280',
      quantityLabel: '× 1',
    });
    expect(view.items.lines[1]).toMatchObject({
      name: '陶瓷馬克杯',
      specLabel: '灰藍',
      unitPriceLabel: 'NT$420',
      quantityLabel: '× 2',
    });
  });

  it('每行都带商品目录的 imageUrl，并保留品类文字作破图/无图占位', () => {
    const view = formView();

    expect(view.items.lines[0]).toMatchObject({
      imageUrl: 'https://cdn.example.test/P001-510x510.jpg',
      thumbLabel: '襯衫',
    });
    // 无图商品：imageUrl = null，页面退回品类色块。
    expect(view.items.lines[1]).toMatchObject({
      imageUrl: null,
      thumbLabel: '居家',
    });
    expect(view.items.lines[2]).toMatchObject({
      imageUrl: null,
      thumbLabel: '配件',
    });
  });

  it('行内只有单价与数量标签，没有行小计（前端不做单价 × 数量）', () => {
    const view = formView();
    const line = view.items.lines[0];

    expect(view.items.columns).toEqual({ unitPrice: '單價', quantity: '數量' });
    expect(line).not.toHaveProperty('lineTotal');
    expect(line).not.toHaveProperty('subtotal');
    expect(JSON.stringify(view.items)).not.toContain('小計');
  });

  it('商品找不到时退回 product_id 作名称、无图、无规格，不崩、不编造金额', () => {
    const view = viewOf(previewOf(), { products: [] });
    if (view.kind !== 'form') throw new Error('expected form');

    expect(view.items.lines.map((line) => line.name)).toEqual(['P001', 'P002', 'P003']);
    expect(view.items.lines[0]?.specLabel).toBeNull();
    expect(view.items.lines[0]?.imageUrl).toBeNull();
    expect(view.items.lines[0]?.thumbLabel).toBe('');
    expect(amountValues(view)).toEqual([
      'NT$2,810',
      '-NT$100',
      'NT$0',
      '-NT$136',
      'NT$2,574',
    ]);
  });
});

describe('报价有效期：复用交接页的纯函数，now 由页面传入', () => {
  it('報價有效至 12:39（剩 28 分），公告条用同一句', () => {
    const view = formView();

    expect(view.validity.label).toBe('報價有效至 12:39（剩 28 分）');
    expect(view.validity.expiresAt).toBe('2026-11-27T04:39:00.000Z');
    expect(view.announce).toBe(view.validity.label);
  });

  it('同一个 now 总是得到同一句话（不读系统时钟）', () => {
    expect(viewOf(previewOf())).toEqual(viewOf(previewOf()));
  });

  it('刷新后（新的 expires_at）文案随之变化', () => {
    const view = viewOf(
      previewOf({
        cart: cartDto({
          quote: quoteDto({ expires_at: '2026-11-27T04:41:00.000Z' }),
        }),
      }),
    );
    if (view.kind !== 'form') throw new Error('expected form');

    expect(view.validity.label).toBe('報價有效至 12:41（剩 30 分）');
  });
});

describe('成交按钮口径', () => {
  it('「確認付款」+ 忙碌态 + 过期后再确认文案 + 模拟付款声明', () => {
    const view = formView();

    expect(view.cta.label).toBe('確認付款');
    expect(view.cta.busyLabel).toBe('處理中…');
    expect(view.cta.expiredLabel).toBe('再次確認付款');
    expect(view.cta.note).toBe('模擬付款，不會真實扣款');
  });

  it('页面标题是「結帳」，不是购物车页的「前往結帳」', () => {
    const view = formView();
    expect(view.title).toBe('結帳');
    expect(JSON.stringify(view)).not.toContain('前往結帳');
  });
});

describe('错误码 → 人话（成交端点）', () => {
  const REQUIRED_CODES = [
    'QUOTE_EXPIRED',
    'RESERVATION_EXPIRED',
    'INSUFFICIENT_STOCK',
    'CART_NOT_CONVERTIBLE',
    'CART_NOT_FOUND',
    'INVALID_INPUT',
    'WEB_ONLY',
    'INTERNAL',
  ] as const;

  it('列出的业务码都有非空、且不是兜底的文案', () => {
    for (const code of REQUIRED_CODES) {
      const message = checkoutErrorMessage(code);
      expect(message).not.toBe('');
      expect(message).not.toBe(CHECKOUT_COPY.errors.fallback);
    }
    expect(new Set(REQUIRED_CODES.map((code) => checkoutErrorMessage(code))).size).toBe(
      REQUIRED_CODES.length,
    );
  });

  it('QUOTE_EXPIRED 映射到「已刷新、请再确认一次」', () => {
    expect(checkoutErrorMessage('QUOTE_EXPIRED')).toBe(
      '報價已過期，已為你刷新，請再確認一次',
    );
    expect(checkoutErrorMessage('QUOTE_EXPIRED')).toBe(CHECKOUT_COPY.quoteExpiredNotice);
  });

  it('未列出的码 / 空响应落到显式兜底，不渲染空串', () => {
    expect(checkoutErrorMessage('SOME_FUTURE_CODE')).toBe(CHECKOUT_COPY.errors.fallback);
    expect(checkoutErrorMessage(undefined)).toBe(CHECKOUT_COPY.errors.fallback);
    expect(checkoutErrorMessage(null)).toBe(CHECKOUT_COPY.errors.fallback);
    expect(CHECKOUT_COPY.errors.fallback.length).toBeGreaterThan(0);
  });
});

describe('表单校验谓词：只做必填 + 长度', () => {
  it('三个必填都有值才可提交；空串 / 纯空白都不算填了', () => {
    expect(canSubmitCheckout(values({ name: '' }))).toBe(false);
    expect(canSubmitCheckout(values({ phone: '   ' }))).toBe(false);
    expect(canSubmitCheckout(values({ address: '' }))).toBe(false);
    expect(canSubmitCheckout(values())).toBe(true);
  });

  it('请求进行中不可再按（前端只做这一层幂等，不自造幂等键）', () => {
    expect(canSubmitCheckout(values(), { pending: true })).toBe(false);
    expect(canSubmitCheckout(values(), { pending: false })).toBe(true);
  });

  it('长度上限取契约值：等于上限可提交，超一个字不可', () => {
    for (const [id, max] of Object.entries(RECIPIENT_MAX_LENGTHS) as [
      CheckoutFieldId,
      number,
    ][]) {
      expect(canSubmitCheckout(values({ [id]: '字'.repeat(max) }))).toBe(true);
      expect(canSubmitCheckout(values({ [id]: '字'.repeat(max + 1) }))).toBe(false);
    }
  });

  it('Email 选填：留空可提交，填了就要守住长度上限', () => {
    expect(canSubmitCheckout(values({ email: '' }))).toBe(true);
    expect(
      canSubmitCheckout(values({ email: 'a'.repeat(RECIPIENT_MAX_LENGTHS.email) })),
    ).toBe(true);
    expect(
      canSubmitCheckout(values({ email: 'a'.repeat(RECIPIENT_MAX_LENGTHS.email + 1) })),
    ).toBe(false);
  });

  it('长度错误只在超限时提示，等于上限/留空时不打扰', () => {
    const view = formView();

    expect(checkoutFieldLengthError(fieldOf(view, 'phone'), '')).toBeNull();
    expect(
      checkoutFieldLengthError(
        fieldOf(view, 'phone'),
        '0'.repeat(RECIPIENT_MAX_LENGTHS.phone),
      ),
    ).toBeNull();
    expect(
      checkoutFieldLengthError(
        fieldOf(view, 'phone'),
        '0'.repeat(RECIPIENT_MAX_LENGTHS.phone + 1),
      ),
    ).toBe(CHECKOUT_COPY.lengthError(RECIPIENT_MAX_LENGTHS.phone));
  });

  it('请求体只带契约字段；Email 留空时省略（服务端按选填处理）', () => {
    expect(toConfirmRecipient(values())).toEqual({
      name: '王小明',
      phone: '0912-345-678',
      address: '台北市某路 1 號',
    });

    expect(toConfirmRecipient(values({ email: 'ming@example.com' }))).toEqual({
      name: '王小明',
      phone: '0912-345-678',
      address: '台北市某路 1 號',
      email: 'ming@example.com',
    });

    // 纯空白的 Email 视为没填，不要把空串送到服务端。
    expect(toConfirmRecipient(values({ email: '   ' }))).not.toHaveProperty('email');
  });
});

describe('收货地址卡：载入 / 空态 / 选中态（D-23）', () => {
  it('首帧是 loading，模型里没有任何地址数据（服务端不读 localStorage）', () => {
    const card = buildAddressCardView(addressBookOf(), { loading: true });

    expect(card.kind).toBe('loading');
    expect(card.title).toBe(CHECKOUT_COPY.address.loading);
    expect(card.selected).toBeNull();
    expect(card.actionLabel).toBeNull();
    expect(card.foot).toBe('僅儲存在此裝置');
  });

  it('空簿显示「還沒有收貨地址」+ 新增入口 + 仅本装置说明', () => {
    const card = buildAddressCardView(emptyAddressBook());

    expect(card).toMatchObject({
      kind: 'empty',
      label: '收貨資訊',
      title: '還沒有收貨地址',
      description: '新增一筆收貨地址，才能確認付款。',
      actionLabel: '新增收貨地址',
      foot: '僅儲存在此裝置',
      selected: null,
    });
  });

  it('选中条目 → 姓名 / 手机 / 地址 / Email / 默认 pill / 切換（没有第二颗按钮的数据）', () => {
    const book = selectAddress(addressBookOf(), 'addr_1');
    const card = buildAddressCardView(book);

    expect(card.kind).toBe('selected');
    expect(card.title).toBeNull();
    expect(card.description).toBeNull();
    expect(card.actionLabel).toBe('切換');
    expect(card.selected).toEqual({
      id: 'addr_1',
      name: '王小明',
      phoneLabel: '0912 345 678',
      address: '台北市大安區復興南路二段 168 號 5 樓',
      email: 'ming@example.com',
      isDefault: true,
    });
  });

  it('选中非默认地址时 isDefault 为 false；默认标记不跟着选中项走', () => {
    const book = addressBookOf(); // 第二笔 addr_2 被 T2 选中，但默认仍是 addr_1
    const card = buildAddressCardView(book);

    expect(card.selected?.id).toBe('addr_2');
    expect(card.selected?.isDefault).toBe(false);
    expect(card.selected?.email).toBeNull();
    expect(selectedAddressEntry(book)?.id).toBe('addr_2');
  });

  it('手机 10 码按 4-3-3 展示；不足 10 码原样显示（不猜格式）', () => {
    expect(formatAddressPhone('0912345678')).toBe('0912 345 678');
    expect(formatAddressPhone('0912 345 678')).toBe('0912 345 678');
    expect(formatAddressPhone('0912-345-678')).toBe('0912 345 678');
    expect(formatAddressPhone('12345')).toBe('12345');
    expect(formatAddressPhone('+886 912 345 678')).toBe('+886 912 345 678');
  });

  it('空簿 / 选中 id 失效时 selectedAddressEntry 返回 null，不崩', () => {
    expect(selectedAddressEntry(emptyAddressBook())).toBeNull();
    const book = addressBookOf();
    expect(
      selectedAddressEntry({ ...book, selectedId: 'missing' }),
    ).toBeNull();
  });

  it('地址条目转四字段值：Email 为 null 时给空串（契约里 Email 选填）', () => {
    const book = addressBookOf();
    const defaultEntry = book.entries[0];
    const secondEntry = book.entries[1];
    if (defaultEntry === undefined || secondEntry === undefined) {
      throw new Error('expected entries');
    }

    expect(addressEntryToValues(defaultEntry)).toEqual({
      name: '王小明',
      phone: '0912345678',
      address: '台北市大安區復興南路二段 168 號 5 樓',
      email: 'ming@example.com',
    });
    expect(addressEntryToValues(secondEntry).email).toBe('');
  });
});

describe('新增 / 编辑地址表单：只校验必填 + 长度（story 47）', () => {
  it('三个必填为空时逐字段给「請填寫…」，Email 选填不报错', () => {
    const errors = validateCheckoutAddressForm(
      values({ name: '', phone: '', address: '', email: '' }),
    );

    expect(errors.name).toBe('請填寫收件人姓名');
    expect(errors.phone).toBe('請填寫手機號碼');
    expect(errors.address).toBe('請填寫完整收貨地址');
    expect(errors.email).toBeNull();
  });

  it('不猜手机 / Email 格式：abc、not-an-email 都能通过（只要非空且不超长）', () => {
    const errors = validateCheckoutAddressForm(
      values({ phone: 'abc', email: 'not-an-email' }),
    );

    expect(Object.values(errors)).toEqual([null, null, null, null]);
  });

  it('只有超过契约长度才报「最多 N 字」；等于上限通过', () => {
    for (const [id, max] of Object.entries(RECIPIENT_MAX_LENGTHS) as [
      CheckoutFieldId,
      number,
    ][]) {
      const atLimit = validateCheckoutAddressForm(values({ [id]: '字'.repeat(max) }));
      expect(atLimit[id]).toBeNull();

      const overLimit = validateCheckoutAddressForm(
        values({ [id]: '字'.repeat(max + 1) }),
      );
      expect(overLimit[id]).toBe(CHECKOUT_COPY.lengthError(max));
    }
  });

  it('必填未填优先于长度提示；纯空白也算没填', () => {
    const errors = validateCheckoutAddressForm(
      values({ name: '   ', phone: '  ', address: '\n' }),
    );

    expect(errors.name).toBe('請填寫收件人姓名');
    expect(errors.phone).toBe('請填寫手機號碼');
    expect(errors.address).toBe('請填寫完整收貨地址');
  });

  it('合法值全部无错误（Email 留空 / 混用分隔符的手机号都可保存）', () => {
    const errors = validateCheckoutAddressForm(
      values({ phone: '0912-345-678', email: '' }),
    );

    expect(Object.values(errors)).toEqual([null, null, null, null]);
  });
});

describe('地址簿确认框：清除的装置范围说明（原型 :956）', () => {
  it('清除确认框补上「僅儲存在此裝置，清除後不影響其他裝置」', () => {
    expect(CHECKOUT_COPY.address.confirm.clearNote).toBe(
      '這些地址僅儲存在此裝置，清除後不影響其他裝置。',
    );
  });

  it('删除单条仍然只说「只會影響這台裝置」；两种确认共用同一段装置范围语义', () => {
    expect(CHECKOUT_COPY.address.confirm.deleteBody).toBe(
      '刪除後無法復原，且只會影響這台裝置。',
    );
    expect(CHECKOUT_COPY.address.confirm.clearBody(3)).toBe(
      '這台裝置上的 3 筆收貨地址會被刪除，無法復原。',
    );
  });
});

describe('地址簿操作回饋：toast 与 aria-live 共用同一句（原型 :1187 / :1253）', () => {
  it('新增 / 编辑保存 / 清除全部各有一句与原型一致的文案', () => {
    expect(checkoutAddressToast('created')).toBe('已新增收貨地址');
    expect(checkoutAddressToast('updated')).toBe('已儲存變更');
    expect(checkoutAddressToast('cleared')).toBe('已清除此裝置的地址');
  });

  it('回馈文案全部来自 CHECKOUT_COPY，三句互不重复且非空', () => {
    const messages = [
      checkoutAddressToast('created'),
      checkoutAddressToast('updated'),
      checkoutAddressToast('cleared'),
    ];

    for (const message of messages) expect(message.trim()).not.toBe('');
    expect(new Set(messages).size).toBe(messages.length);
    expect(messages).toEqual(Object.values(CHECKOUT_COPY.address.toast));
  });
});

describe('成交按钮与请求体：地址簿选中 / 无地址 / 手动 fallback', () => {
  it('首帧尚未载入地址簿时一律不可提交', () => {
    const submission = submissionOf(addressBookOf(), { hydrated: false });

    expect(submission.recipient).toBeNull();
    expect(submission.canSubmit).toBe(false);
    expect(submission.hint).toBeNull();
  });

  it('空地址簿 → 禁用 + 「請先新增收貨地址」', () => {
    const submission = submissionOf(emptyAddressBook());

    expect(submission.recipient).toBeNull();
    expect(submission.canSubmit).toBe(false);
    expect(submission.hint).toBe('請先新增收貨地址');
  });

  it('选中一条 → 可用，请求体只含这一条（其他地址不泄漏）', () => {
    const book = selectAddress(addressBookOf(), 'addr_1');
    const submission = submissionOf(book);

    expect(submission.canSubmit).toBe(true);
    expect(submission.hint).toBeNull();
    expect(submission.recipient).toEqual({
      name: '王小明',
      phone: '0912345678',
      address: '台北市大安區復興南路二段 168 號 5 樓',
      email: 'ming@example.com',
    });
    expect(JSON.stringify(submission.recipient)).not.toContain('陳大文');
    expect(JSON.stringify(submission.recipient)).not.toContain('0933221456');
  });

  it('切换选中项后请求体跟着换；仍然只有一条', () => {
    const book = addressBookOf(); // T2 的 selectedId = addr_2
    const submission = submissionOf(book);

    expect(submission.recipient).toEqual({
      name: '陳大文',
      phone: '0933221456',
      address: '新北市板橋區文化路一段 266 號 9 樓',
    });
    expect(JSON.stringify(submission.recipient)).not.toContain('王小明');
  });

  it('清除地址簿后回到空态：卡片空、CTA 重新禁用并给提示', () => {
    const cleared = clearAddressBook();

    expect(buildAddressCardView(cleared).kind).toBe('empty');
    const submission = submissionOf(cleared);
    expect(submission.canSubmit).toBe(false);
    expect(submission.recipient).toBeNull();
    expect(submission.hint).toBe(CHECKOUT_COPY.address.ctaHint);
  });

  it('删除默认地址：T2 把剩余第一条提升为默认，视图模型直接消费', () => {
    const next = removeAddress(addressBookOf(), 'addr_1');

    expect(next.entries).toHaveLength(1);
    expect(next.entries[0]).toMatchObject({ id: 'addr_2', isDefault: true });
    expect(buildAddressCardView(next).selected).toMatchObject({
      id: 'addr_2',
      isDefault: true,
    });
    expect(submissionOf(next).canSubmit).toBe(true);
  });

  it('存储不可用 → 强制手动填写；三必填 + 长度守好后仍可成交', () => {
    expect(initialCheckoutAddressMode(false)).toBe('manual');
    expect(initialCheckoutAddressMode(true)).toBe('address_book');

    const submission = submissionOf(addressBookOf(), {
      storageAvailable: false,
      mode: 'address_book',
      manualValues: values(),
    });

    expect(submission.canSubmit).toBe(true);
    expect(submission.recipient).toEqual(toConfirmRecipient(values()));
  });

  it('存储不可用且手动字段不全时不可提交，但不因地址簿为空而误导提示', () => {
    const submission = submissionOf(emptyAddressBook(), {
      storageAvailable: false,
      mode: 'address_book',
      manualValues: values({ address: '' }),
    });

    expect(submission.canSubmit).toBe(false);
    expect(submission.recipient).toBeNull();
    expect(submission.hint).toBeNull();
  });

  it('手动模式同样只做必填 + 长度；超长不可提交', () => {
    const ok = submissionOf(emptyAddressBook(), {
      mode: 'manual',
      manualValues: values(),
    });
    expect(ok.canSubmit).toBe(true);

    const tooLong = submissionOf(emptyAddressBook(), {
      mode: 'manual',
      manualValues: values({
        name: '字'.repeat(RECIPIENT_MAX_LENGTHS.name + 1),
      }),
    });
    expect(tooLong.canSubmit).toBe(false);
    expect(tooLong.recipient).toBeNull();
  });

  it('请求进行中禁用按钮，但模型仍保留可提交的 recipient', () => {
    const submission = submissionOf(selectAddress(addressBookOf(), 'addr_1'), {
      pending: true,
    });

    expect(submission.canSubmit).toBe(false);
    expect(submission.recipient).not.toBeNull();
  });
});

describe('D-12 文案守卫（页面可见字符串）', () => {
  it('三态 + 文案表 + 外壳文案里，除白名单外没有 AI / 助理', () => {
    const strings = [
      ...collectStrings([
        viewOf(previewOf()),
        viewOf(previewOf(), { refreshedAfterExpiry: true }),
        viewOf(previewOf({ cart: cartDto({ items: [] }) })),
      ]),
      ...collectStrings(CHECKOUT_COPY),
      ...collectStrings(STORE_SHELL_COPY),
    ];

    expect(strings.length).toBeGreaterThan(30);

    expect(aiCopyOffenders(strings)).toEqual([]);
  });

  it('白名单里的折扣行确实出现（守卫不是空转）', () => {
    const strings = collectStrings(formView());

    expect(strings).toContain('AI 助理 95 折');
    expect(strings).toContain('・由 AI 助理建立報價時套用');
  });
});

describe('不渲染退化值', () => {
  it('模型里没有 Infinity / NaN', () => {
    const serialized = JSON.stringify([
      viewOf(previewOf()),
      viewOf(previewOf(), { refreshedAfterExpiry: true }),
      viewOf(previewOf({ cart: cartDto({ state: 'void' }) })),
    ]);

    expect(serialized).not.toContain('Infinity');
    expect(serialized).not.toContain('NaN');
  });
});
