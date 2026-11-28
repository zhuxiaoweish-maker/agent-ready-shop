/**
 * 頁頭購物車純邏輯的單測（spec 0005）。
 *
 * 接縫與其它視圖模型一致：node 環境、不碰 React / DOM / 網路。儲存與 fetch 由
 * `_components/header-cart.tsx` 負責，這裡只鎖住三件事：角標顯示謂詞、
 * aria-label 生成、事件 payload 與 handoff 預覽的容錯解析。
 */

import { describe, expect, it } from 'vitest';
import { HEADER_ACTIONS_COPY } from '../_components/copy';
import {
  aiCopyOffenders,
  collectStrings,
  NO_ALLOWED_AI_COPY,
} from './copy-guard.testing';
import {
  CART_CHANGED_EVENT,
  HANDOFF_TOKEN_STORAGE_KEY,
  buildHeaderCartView,
  handoffHref,
  parseCartChangedDetail,
  readCartUnitCount,
  readHandoffUnitCount,
  readHandoffToken,
  shouldShowCartBadge,
  type HandoffTokenStorage,
} from './header-cart';

describe('shouldShowCartBadge()：角標顯示謂詞', () => {
  it('null / undefined / 0 / 負數都不顯示角標', () => {
    expect(shouldShowCartBadge(null)).toBe(false);
    expect(shouldShowCartBadge(undefined)).toBe(false);
    expect(shouldShowCartBadge(0)).toBe(false);
    expect(shouldShowCartBadge(-1)).toBe(false);
  });

  it('非整數不是合法件數，不顯示角標', () => {
    expect(shouldShowCartBadge(1.5)).toBe(false);
  });

  it('1 / 3 / 12 顯示角標', () => {
    expect(shouldShowCartBadge(1)).toBe(true);
    expect(shouldShowCartBadge(3)).toBe(true);
    expect(shouldShowCartBadge(12)).toBe(true);
  });
});

describe('buildHeaderCartView()：未知 / 空車 / 有車三態', () => {
  it('null / undefined = 未知（default 頁首帧）：不可點、無角標', () => {
    for (const input of [null, undefined]) {
      const state = buildHeaderCartView(input);
      expect(state.kind).toBe('unknown');
      expect(state.href).toBeNull();
      expect(state.count).toBe(0);
      expect(state.badgeLabel).toBeNull();
      expect(state.disabled).toBe(true);
      expect(state.ariaLabel).toBe('購物車，尚無商品');
    }
  });

  it('count = 0 = 空車：不可點、無角標', () => {
    const state = buildHeaderCartView({ href: '/c/t1', count: 0 });
    expect(state.kind).toBe('empty');
    expect(state.href).toBeNull();
    expect(state.badgeLabel).toBeNull();
    expect(state.disabled).toBe(true);
    expect(state.ariaLabel).toBe('購物車，尚無商品');
  });

  it('href 為空時退化為空車，不產生 href="" 的死鏈', () => {
    expect(buildHeaderCartView({ href: '', count: 3 }).kind).toBe('empty');
    expect(buildHeaderCartView({ href: '   ', count: 3 }).kind).toBe('empty');
  });

  it('有車：保留 href / 件數，角標與 aria-label 同源', () => {
    const state = buildHeaderCartView({ href: '/c/t1', count: 3 });
    expect(state.kind).toBe('filled');
    expect(state.href).toBe('/c/t1');
    expect(state.count).toBe(3);
    expect(state.badgeLabel).toBe('3');
    expect(state.disabled).toBe(false);
    expect(state.ariaLabel).toBe('購物車，共 3 件商品');
  });

  it('兩位數角標原樣輸出，不截斷也不加「+」', () => {
    const state = buildHeaderCartView({ href: '/c/t1', count: 12 });
    expect(state.kind).toBe('filled');
    expect(state.badgeLabel).toBe('12');
    expect(state.ariaLabel).toBe('購物車，共 12 件商品');
  });
});

describe('parseCartChangedDetail()：加購事件 payload 容錯', () => {
  it('合法 detail 回傳 token + count（token 去頭尾空白）', () => {
    expect(parseCartChangedDetail({ token: ' t1 ', count: 2 })).toEqual({
      token: 't1',
      count: 2,
    });
    expect(parseCartChangedDetail({ token: 't1', count: 0 })).toEqual({
      token: 't1',
      count: 0,
    });
  });

  it('非法 detail 一律忽略', () => {
    const invalid: unknown[] = [
      null,
      undefined,
      't1',
      {},
      { token: '', count: 1 },
      { token: '   ', count: 1 },
      { token: 7, count: 1 },
      { token: 't1' },
      { token: 't1', count: -1 },
      { token: 't1', count: 1.5 },
      { token: 't1', count: '2' },
      { token: 't1', count: null },
    ];
    for (const detail of invalid) {
      expect(parseCartChangedDetail(detail)).toBeNull();
    }
  });

  it('事件名與 sessionStorage key 是頁頭島與詳情頁共用的契約', () => {
    expect(CART_CHANGED_EVENT).toBe('shepherd:cart-changed');
    expect(HANDOFF_TOKEN_STORAGE_KEY).toBe('shepherd.handoff_token');
  });
});

describe('readHandoffUnitCount()：HandoffPreview → 總件數', () => {
  it('Σ quantity，不是品項行數：行數 2 但件數 3+1=4', () => {
    expect(
      readHandoffUnitCount({
        cart: {
          items: [
            { product_id: 'P001', quantity: 3 },
            { product_id: 'P002', quantity: 1 },
          ],
        },
      }),
    ).toBe(4);
    expect(readHandoffUnitCount({ cart: { items: [] } })).toBe(0);
  });

  it('形狀不對回 null（客戶端島保留空車佔位）', () => {
    expect(readHandoffUnitCount(null)).toBeNull();
    expect(readHandoffUnitCount({})).toBeNull();
    expect(readHandoffUnitCount({ cart: null })).toBeNull();
    expect(readHandoffUnitCount({ cart: { items: 'x' } })).toBeNull();
  });

  it('任一行的 quantity 不是正整數就整份回 null，不把壞資料加總成角標', () => {
    const invalidQuantityRows: unknown[] = [
      { product_id: 'P001' }, // 缺 quantity
      { product_id: 'P001', quantity: 0 },
      { product_id: 'P001', quantity: -1 },
      { product_id: 'P001', quantity: 1.5 },
      { product_id: 'P001', quantity: '2' },
    ];
    for (const row of invalidQuantityRows) {
      expect(readHandoffUnitCount({ cart: { items: [row] } })).toBeNull();
    }
  });
});

describe('readCartUnitCount()：CartDto → 總件數（POST / PATCH 回應）', () => {
  it('CartDto 的 items 直接在頂層，取 Σ quantity', () => {
    expect(
      readCartUnitCount({ items: [{ quantity: 2 }, { quantity: 3 }] }),
    ).toBe(5);
    expect(readCartUnitCount({ items: [] })).toBe(0);
  });

  it('preview 形狀或非物件回 null', () => {
    expect(readCartUnitCount({ cart: { items: [] } })).toBeNull();
    expect(readCartUnitCount(null)).toBeNull();
  });
});

describe('readHandoffToken()：sessionStorage token 解析', () => {
  it('用共用 key 讀取，空白視為沒有車', () => {
    const calls: string[] = [];
    const storage: HandoffTokenStorage = {
      getItem(key) {
        calls.push(key);
        return ' token-1 ';
      },
    };
    expect(readHandoffToken(storage)).toBe('token-1');
    expect(calls).toEqual([HANDOFF_TOKEN_STORAGE_KEY]);

    expect(readHandoffToken({ getItem: () => '   ' })).toBeNull();
  });

  it('storage 不存在 / getItem 拋錯（隱私模式）都回 null', () => {
    expect(readHandoffToken(null)).toBeNull();
    expect(readHandoffToken(undefined)).toBeNull();
    expect(
      readHandoffToken({
        getItem() {
          throw new Error('storage disabled');
        },
      }),
    ).toBeNull();
  });
});

describe('handoffHref()', () => {
  it('拼出 /c/<token>，必要時轉義', () => {
    expect(handoffHref('abc123')).toBe('/c/abc123');
    expect(handoffHref('a/b c')).toBe('/c/a%2Fb%20c');
  });
});

describe('頁頭動作區文案：D-12 守衛', () => {
  it('新文案與生成的 aria-label 不含 AI / 助理', () => {
    const strings = [
      ...collectStrings(HEADER_ACTIONS_COPY),
      HEADER_ACTIONS_COPY.memberAriaLabel,
      HEADER_ACTIONS_COPY.emptyCartAriaLabel,
      HEADER_ACTIONS_COPY.cartAriaLabel(0),
      HEADER_ACTIONS_COPY.cartAriaLabel(1),
      HEADER_ACTIONS_COPY.cartAriaLabel(12),
    ];
    expect(aiCopyOffenders(strings, NO_ALLOWED_AI_COPY)).toEqual([]);
  });
});
