import { describe, expect, it } from 'vitest';
import { quote, type Channel, type Quote, type QuoteItem } from './pricing';

const NOW = new Date('2026-11-27T03:17:20.000Z');
const QUOTE_TTL_MS = 30 * 60 * 1_000;

interface Scenario {
  channel: Channel;
  subtotal: number;
  thresholdDiscount: number;
  shipping: number;
  agentDiscount: number;
  total: number;
}

/**
 * ADR 0005 的硬性样例。这里的 total 是面试题给定的数字，不允许为了
 * 让实现好看而调整。注意 shipping 是负数记账（-100 = 向顾客收取运费 100）。
 */
const SCENARIOS: readonly Scenario[] = [
  // 网页：A 后 950，免运，无 C。
  { channel: 'web', subtotal: 1_050, thresholdDiscount: 100, shipping: 0, agentDiscount: 0, total: 950 },
  // AI：950 含运费 0，95 折 = floor(902.5) = 902，折扣额 48。
  { channel: 'agent', subtotal: 1_050, thresholdDiscount: 100, shipping: 0, agentDiscount: 48, total: 902 },

  // AI：单件 1,750 → A 后 1,650，95 折 floor(1567.5)=1567，折扣额 83（spec 0001 锚点）。
  { channel: 'agent', subtotal: 1_750, thresholdDiscount: 100, shipping: 0, agentDiscount: 83, total: 1_567 },

  // 网页：刚好满千，A 后 900，B 用折前 1000 判定免运。
  { channel: 'web', subtotal: 1_000, thresholdDiscount: 100, shipping: 0, agentDiscount: 0, total: 900 },
  // AI：floor(900 × 0.95) = 855，折扣额 45。
  { channel: 'agent', subtotal: 1_000, thresholdDiscount: 100, shipping: 0, agentDiscount: 45, total: 855 },

  // 网页：990 未满千，但刚好免运。
  { channel: 'web', subtotal: 990, thresholdDiscount: 0, shipping: 0, agentDiscount: 0, total: 990 },
  // AI：floor(990 × 0.95) = floor(940.5) = 940，折扣额 50。
  { channel: 'agent', subtotal: 990, thresholdDiscount: 0, shipping: 0, agentDiscount: 50, total: 940 },

  // 网页：989 未达免运，运费 100（分项 -100），应付 1089。
  { channel: 'web', subtotal: 989, thresholdDiscount: 0, shipping: -100, agentDiscount: 0, total: 1_089 },
  // AI：floor(1089 × 0.95) = floor(1034.55) = 1034，折扣额 55。
  { channel: 'agent', subtotal: 989, thresholdDiscount: 0, shipping: -100, agentDiscount: 55, total: 1_034 },
];

function singleLineQuote(channel: Channel, subtotal: number): Quote {
  return quote({
    items: [{ productId: 'TEST-001', unitPrice: subtotal, quantity: 1 }],
    channel,
    now: NOW,
  });
}

describe('quote()：ADR 0005 的硬性数字', () => {
  it.each(SCENARIOS)(
    '$channel / S=$subtotal → total=$total',
    ({ channel, subtotal, thresholdDiscount, shipping, agentDiscount, total }) => {
      const result = singleLineQuote(channel, subtotal);

      expect(result).toEqual({
        subtotal,
        thresholdDiscount,
        shipping,
        agentDiscount,
        total,
        asOf: NOW.toISOString(),
        expiresAt: new Date(NOW.getTime() + QUOTE_TTL_MS).toISOString(),
      });

      // 对账恒等式：subtotal = A 折扣 + 运费（负数记账）+ C 折扣 + 应付。
      expect(result.subtotal).toBe(
        result.thresholdDiscount + result.shipping + result.agentDiscount + result.total,
      );
    },
  );

  it('每个报价都带 30 分钟的 asOf / expiresAt，且不读系统时钟', () => {
    const result = singleLineQuote('web', 1_050);
    expect(result.asOf).toBe('2026-11-27T03:17:20.000Z');
    expect(result.expiresAt).toBe('2026-11-27T03:47:20.000Z');
    expect(new Date(result.expiresAt).getTime() - new Date(result.asOf).getTime()).toBe(
      QUOTE_TTL_MS,
    );
  });
});

describe('quote()：行项目、空车与数据哨兵', () => {
  it('按 单价 × 数量 聚合多行；特价由调用方以特价作为 unitPrice 传入', () => {
    const items: QuoteItem[] = [
      { productId: 'P001', unitPrice: 445, quantity: 2 }, // 890
      { productId: 'P031', unitPrice: 100, quantity: 1 }, // 100，特价示例
    ];
    const result = quote({ items, channel: 'web', now: NOW });

    expect(result.subtotal).toBe(990);
    expect(result.thresholdDiscount).toBe(0);
    expect(result.shipping).toBe(0);
    expect(result.total).toBe(990);
  });

  it('空购物车返回全 0，且不抛错（空车不适用 B 的运费规则）', () => {
    const build = () =>
      quote({ items: [], channel: 'agent', now: NOW });

    expect(build).not.toThrow();
    expect(build()).toEqual({
      subtotal: 0,
      thresholdDiscount: 0,
      shipping: 0,
      agentDiscount: 0,
      total: 0,
      asOf: NOW.toISOString(),
      expiresAt: new Date(NOW.getTime() + QUOTE_TTL_MS).toISOString(),
    });
  });

  it('stock = -1（无限库存）不改变定价结果', () => {
    const withUnlimited: QuoteItem[] = [
      { productId: 'P008', unitPrice: 500, quantity: 2, stock: -1 },
    ];
    const withFinite: QuoteItem[] = [
      { productId: 'P008', unitPrice: 500, quantity: 2, stock: 7 },
    ];

    expect(quote({ items: withUnlimited, channel: 'agent', now: NOW })).toEqual(
      quote({ items: withFinite, channel: 'agent', now: NOW }),
    );
  });

  it('unitPrice = 0（暂未开售）不特殊处理：由上层在调用 quote 前拦截', () => {
    const result = quote({
      items: [{ productId: 'P010', unitPrice: 0, quantity: 1 }],
      channel: 'web',
      now: NOW,
    });

    // 定价层不猜「未开售」，只按纯粹的金额规则计算；因此这里会落进 B 的收费档。
    // 正常链路里 P010 不应进入 Cart——这正说明拦截必须发生在上层。
    expect(result.subtotal).toBe(0);
    expect(result.shipping).toBe(-100);
    expect(result.total).toBe(100);
  });

  it('拒绝非法输入，避免把负数或小数带进金额链', () => {
    expect(() => singleLineQuote('web', -1)).toThrow(RangeError);
    expect(() =>
      quote({
        items: [{ productId: 'BAD', unitPrice: 100, quantity: 0 }],
        channel: 'web',
        now: NOW,
      }),
    ).toThrow(RangeError);
    expect(() =>
      quote({
        items: [],
        channel: 'mobile' as unknown as Channel,
        now: NOW,
      }),
    ).toThrow(TypeError);
    expect(() =>
      quote({ items: [], channel: 'web', now: new Date('not-a-date') }),
    ).toThrow(TypeError);
  });
});

describe('quote()：不变量（属性测试，至少 200 组随机 S 与渠道）', () => {
  const ITERATIONS = 250;

  /** 可复现的 LCG，避免测试用 Math.random 导致失败无法重放。 */
  function createLcg(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
      state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
      return state / 0x1_0000_0000;
    };
  }

  it(`AI total = floor(网页 total × 95 / 100)，且各项非负、对账恒等（${ITERATIONS} 组）`, () => {
    const random = createLcg(0x5eed_2026);

    for (let group = 0; group < ITERATIONS; group += 1) {
      const lineCount = 1 + Math.floor(random() * 4);
      const items: QuoteItem[] = [];

      for (let line = 0; line < lineCount; line += 1) {
        items.push({
          productId: `P-${group}-${line}`,
          unitPrice: Math.floor(random() * 2_000),
          quantity: 1 + Math.floor(random() * 3),
          // 顺带覆盖无限库存哨兵不影响金额。
          ...(line === 0 && random() < 0.1 ? { stock: -1 } : {}),
        });
      }

      const web = quote({ items, channel: 'web', now: NOW });
      const agent = quote({ items, channel: 'agent', now: NOW });

      // 同内容订单：AI 永远等于网页价的 95% 向下取整，不会比网页贵。
      expect(agent.total).toBe(Math.floor((web.total * 95) / 100));
      expect(agent.total).toBeLessThanOrEqual(web.total);

      for (const result of [web, agent]) {
        expect(Number.isInteger(result.subtotal)).toBe(true);
        expect(Number.isInteger(result.thresholdDiscount)).toBe(true);
        expect(Number.isInteger(result.shipping)).toBe(true);
        expect(Number.isInteger(result.agentDiscount)).toBe(true);
        expect(Number.isInteger(result.total)).toBe(true);

        expect(result.total).toBeGreaterThanOrEqual(0);
        expect(result.thresholdDiscount).toBeGreaterThanOrEqual(0);
        expect(result.agentDiscount).toBeGreaterThanOrEqual(0);

        // 对账恒等式：唯一允许的分解方式。
        expect(result.subtotal).toBe(
          result.thresholdDiscount + result.shipping + result.agentDiscount + result.total,
        );
      }

      const expectedThreshold = web.subtotal >= 1_000 ? 100 : 0;
      const expectedShipping = web.subtotal >= 990 ? 0 : -100;

      expect(web.thresholdDiscount).toBe(expectedThreshold);
      expect(web.shipping).toBe(expectedShipping);
      expect(web.agentDiscount).toBe(0);
      expect(web.total).toBe(web.subtotal - expectedThreshold - expectedShipping);

      expect(agent.thresholdDiscount).toBe(expectedThreshold);
      expect(agent.shipping).toBe(expectedShipping);
      expect(agent.agentDiscount).toBe(web.total - agent.total);
    }
  });
});
