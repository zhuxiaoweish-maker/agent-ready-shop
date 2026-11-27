/**
 * 地址簿纯函数单测（spec 0003 T2 / D-23）。
 *
 * 覆盖：新增 / 编辑 / 删除 / 设默认 / 切换选中 / 上限 10 / 重复条目 /
 * 选中项被删后的回落 / 清空 / 损坏 JSON / 部分坏条目 / 超长字段 / 空簿，
 * 以及「被拒绝时返回原引用」与「不修改入参」两条 API 契约。
 *
 * 时间与 id 全部注入，测试不读系统时钟。
 */

import { describe, expect, it, vi } from 'vitest';
import { RECIPIENT_MAX_LENGTHS } from '../contracts/recipient';
import {
  ADDRESS_BOOK_MAX,
  ADDRESS_BOOK_VERSION,
  addAddress,
  clearAddressBook,
  emptyAddressBook,
  parseAddressBook,
  removeAddress,
  selectAddress,
  setDefault,
  updateAddress,
  type AddressBook,
  type AddressBookEntry,
  type AddressInput,
} from './address-book';

const NOW = new Date('2026-11-27T09:00:00.000Z');
const LATER = new Date('2026-11-27T10:00:00.000Z');

const ALICE: AddressInput = {
  name: '王小明',
  phone: '0912345678',
  address: '台北市信義區松高路 1 號 3 樓',
  email: 'alice@example.com',
};

const BOB: AddressInput = {
  name: '陳大文',
  phone: '0987654321',
  address: '台中市西區公益路 2 號',
  email: null,
};

const CAROL: AddressInput = {
  name: '林小美',
  phone: '0922333444',
  address: '高雄市前鎮區中山路 3 號',
  email: 'carol@example.com',
};

function makeIdFactory(prefix = 'addr'): () => string {
  let sequence = 0;
  return () => `${prefix}-${++sequence}`;
}

/** 建一本有 count 条地址的簿：第一条默认，最后一条被选中。 */
function buildBook(count: number): AddressBook {
  const makeId = makeIdFactory();
  let book = emptyAddressBook();
  for (let index = 0; index < count; index += 1) {
    book = addAddress(
      book,
      {
        name: `收件人${index}`,
        phone: `09000000${String(index).padStart(2, '0')}`,
        address: `台北市測試路 ${index} 號`,
        email: null,
      },
      { now: NOW, makeId },
    );
  }
  return book;
}

function entryJson(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: 'entry-1',
    name: '王小明',
    phone: '0912345678',
    address: '台北市信義區松高路 1 號 3 樓',
    email: 'alice@example.com',
    isDefault: true,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    ...overrides,
  };
}

function rawBook(value: unknown): string {
  return JSON.stringify(value);
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}

describe('常量与空簿', () => {
  it('上限是 10、版本是 1', () => {
    expect(ADDRESS_BOOK_MAX).toBe(10);
    expect(ADDRESS_BOOK_VERSION).toBe(1);
  });

  it('emptyAddressBook() 每次返回独立的空簿', () => {
    const first = emptyAddressBook();
    const second = emptyAddressBook();

    expect(first).toEqual({ version: 1, entries: [], selectedId: null });
    expect(first).not.toBe(second);
    expect(first.entries).not.toBe(second.entries);
  });

  it('clearAddressBook() 返回空簿', () => {
    expect(clearAddressBook()).toEqual(emptyAddressBook());
  });
});

describe('addAddress()', () => {
  it('空簿的第一条自动成为默认并选中，id/时间可注入', () => {
    const book = addAddress(emptyAddressBook(), ALICE, {
      now: NOW,
      makeId: () => 'addr-1',
    });

    expect(book).toEqual({
      version: 1,
      entries: [
        {
          id: 'addr-1',
          name: '王小明',
          phone: '0912345678',
          address: '台北市信義區松高路 1 號 3 樓',
          email: 'alice@example.com',
          isDefault: true,
          createdAt: NOW.toISOString(),
          updatedAt: NOW.toISOString(),
        },
      ],
      selectedId: 'addr-1',
    });
  });

  it('trim 字段首尾空白；空 Email 归一成 null；不做地址正規化', () => {
    const book = addAddress(
      emptyAddressBook(),
      {
        name: '  王小明  ',
        phone: ' 0912345678 ',
        address: ' 台北市 信義區 松高路 1 號 ',
        email: '   ',
      },
      { now: NOW, makeId: () => 'addr-1' },
    );

    const entry = book.entries[0]!;
    expect(entry.name).toBe('王小明');
    expect(entry.phone).toBe('0912345678');
    expect(entry.address).toBe('台北市 信義區 松高路 1 號');
    expect(entry.email).toBeNull();
  });

  it('后续条目追加到尾部并被选中，默认项保持第一位', () => {
    const makeId = makeIdFactory();
    let book = addAddress(emptyAddressBook(), ALICE, {
      now: NOW,
      makeId,
    });
    book = addAddress(book, BOB, { now: NOW, makeId });

    expect(book.entries.map((entry) => entry.id)).toEqual(['addr-1', 'addr-2']);
    expect(book.entries.map((entry) => entry.isDefault)).toEqual([true, false]);
    expect(book.selectedId).toBe('addr-2');
  });

  it('isDefault: true 时清掉旧默认、排到最前、同时被选中', () => {
    const makeId = makeIdFactory();
    let book = addAddress(emptyAddressBook(), ALICE, { now: NOW, makeId });
    book = addAddress(book, BOB, { now: NOW, makeId });
    book = addAddress(book, CAROL, {
      now: NOW,
      makeId,
      isDefault: true,
    });

    expect(book.entries.map((entry) => entry.id)).toEqual([
      'addr-3',
      'addr-1',
      'addr-2',
    ]);
    expect(book.entries.filter((entry) => entry.isDefault)).toHaveLength(1);
    expect(book.entries[0]!.isDefault).toBe(true);
    expect(book.selectedId).toBe('addr-3');
  });

  it('重复判断只看 name+phone+address，Email 不同也算重复；返回原簿', () => {
    const book = addAddress(emptyAddressBook(), ALICE, {
      now: NOW,
      makeId: () => 'addr-1',
    });

    const duplicate = addAddress(
      book,
      {
        ...ALICE,
        name: ' 王小明 ',
        email: 'another@example.com',
      },
      { now: LATER, makeId: () => 'addr-2' },
    );

    expect(duplicate).toBe(book);
  });

  it('三栏不完全相同则允许：换地址或换姓名都不算重复', () => {
    const book = addAddress(emptyAddressBook(), ALICE, {
      now: NOW,
      makeId: () => 'addr-1',
    });

    const otherAddress = addAddress(
      book,
      { ...ALICE, address: '台北市信義區松高路 2 號' },
      { now: NOW, makeId: () => 'addr-2' },
    );
    const otherName = addAddress(
      book,
      { ...ALICE, name: '王大明' },
      { now: NOW, makeId: () => 'addr-3' },
    );

    expect(otherAddress.entries).toHaveLength(2);
    expect(otherName.entries).toHaveLength(2);
  });

  it('达到 10 条后再新增返回原簿，不抛错', () => {
    const full = buildBook(ADDRESS_BOOK_MAX);
    expect(full.entries).toHaveLength(ADDRESS_BOOK_MAX);

    const overflow = addAddress(
      full,
      {
        name: '第十一人',
        phone: '0900000000',
        address: '台北市測試路 99 號',
        email: null,
      },
      { now: NOW, makeId: () => 'addr-overflow' },
    );

    expect(overflow).toBe(full);
    expect(overflow.entries).toHaveLength(ADDRESS_BOOK_MAX);
  });

  it('字段为空或超长时返回原簿', () => {
    const book = emptyAddressBook();

    expect(addAddress(book, { ...ALICE, name: '   ' })).toBe(book);
    expect(addAddress(book, { ...ALICE, phone: '' })).toBe(book);
    expect(addAddress(book, { ...ALICE, address: '' })).toBe(book);
    expect(
      addAddress(book, {
        ...ALICE,
        name: '名'.repeat(RECIPIENT_MAX_LENGTHS.name + 1),
      }),
    ).toBe(book);
    expect(
      addAddress(book, {
        ...ALICE,
        phone: '0'.repeat(RECIPIENT_MAX_LENGTHS.phone + 1),
      }),
    ).toBe(book);
    expect(
      addAddress(book, {
        ...ALICE,
        address: '址'.repeat(RECIPIENT_MAX_LENGTHS.address + 1),
      }),
    ).toBe(book);
    expect(
      addAddress(book, {
        ...ALICE,
        email: 'a'.repeat(RECIPIENT_MAX_LENGTHS.email + 1),
      }),
    ).toBe(book);
  });

  it('恰好等于长度上限时允许写入', () => {
    const book = addAddress(
      emptyAddressBook(),
      {
        name: '名'.repeat(RECIPIENT_MAX_LENGTHS.name),
        phone: '0'.repeat(RECIPIENT_MAX_LENGTHS.phone),
        address: '址'.repeat(RECIPIENT_MAX_LENGTHS.address),
        email: `${'a'.repeat(RECIPIENT_MAX_LENGTHS.email - 4)}@b.c`,
      },
      { now: NOW, makeId: () => 'addr-max' },
    );

    expect(book.entries).toHaveLength(1);
    expect(book.entries[0]!.email).toHaveLength(RECIPIENT_MAX_LENGTHS.email);
  });

  it('不注入 makeId/now 时使用默认真实实现', () => {
    const before = Date.now();
    const book = addAddress(emptyAddressBook(), ALICE);
    const after = Date.now();

    const entry = book.entries[0]!;
    expect(entry.id.length).toBeGreaterThan(0);
    expect(Number.isNaN(Date.parse(entry.createdAt))).toBe(false);
    expect(Date.parse(entry.createdAt)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(entry.createdAt)).toBeLessThanOrEqual(after);
    expect(entry.createdAt).toBe(entry.updatedAt);
  });

  it('非安全上下文没有 crypto.randomUUID 时仍能生成 id', () => {
    vi.stubGlobal('crypto', {});
    try {
      const first = addAddress(emptyAddressBook(), ALICE, { now: NOW });
      const second = addAddress(first, BOB, { now: NOW });

      expect(first.entries[0]!.id).toMatch(/^addr-/);
      expect(second.entries[1]!.id).toMatch(/^addr-/);
      expect(second.entries[1]!.id).not.toBe(second.entries[0]!.id);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('updateAddress()', () => {
  it('整条替换字段并刷新 updatedAt，保留 id/createdAt/isDefault 与选中项', () => {
    const makeId = makeIdFactory();
    let book = addAddress(emptyAddressBook(), ALICE, {
      now: NOW,
      makeId,
    });
    book = addAddress(book, BOB, { now: NOW, makeId });

    const updated = updateAddress(
      book,
      'addr-1',
      {
        name: '  王大明 ',
        phone: '0900111222',
        address: '新北市板橋區文化路 5 號',
        email: '',
      },
      { now: LATER },
    );

    expect(updated).not.toBe(book);
    expect(updated.selectedId).toBe('addr-2');
    expect(updated.entries).toHaveLength(2);
    expect(updated.entries[0]).toEqual({
      id: 'addr-1',
      name: '王大明',
      phone: '0900111222',
      address: '新北市板橋區文化路 5 號',
      email: null,
      isDefault: true,
      createdAt: NOW.toISOString(),
      updatedAt: LATER.toISOString(),
    });
  });

  it('找不到 id 时返回原簿', () => {
    const book = buildBook(2);
    expect(updateAddress(book, 'missing', BOB, { now: LATER })).toBe(book);
  });

  it('编辑成与另一条三栏相同（重复）时返回原簿', () => {
    const makeId = makeIdFactory();
    let book = addAddress(emptyAddressBook(), ALICE, { now: NOW, makeId });
    book = addAddress(book, BOB, { now: NOW, makeId });

    const duplicate = updateAddress(
      book,
      'addr-2',
      { name: ALICE.name, phone: ALICE.phone, address: ALICE.address },
      { now: LATER },
    );

    expect(duplicate).toBe(book);
  });

  it('编辑自身不算重复，允许保存同样的三栏', () => {
    const book = addAddress(emptyAddressBook(), ALICE, {
      now: NOW,
      makeId: () => 'addr-1',
    });

    const updated = updateAddress(book, 'addr-1', ALICE, { now: LATER });
    expect(updated).not.toBe(book);
    expect(updated.entries[0]!.updatedAt).toBe(LATER.toISOString());
  });

  it('空字段或超长字段时返回原簿', () => {
    const book = buildBook(1);

    expect(updateAddress(book, 'addr-1', { ...ALICE, name: ' ' })).toBe(book);
    expect(
      updateAddress(book, 'addr-1', {
        ...ALICE,
        address: '址'.repeat(RECIPIENT_MAX_LENGTHS.address + 1),
      }),
    ).toBe(book);
  });
});

describe('removeAddress()', () => {
  function threeEntries(): AddressBook {
    const makeId = makeIdFactory();
    let book = addAddress(emptyAddressBook(), ALICE, { now: NOW, makeId });
    book = addAddress(book, BOB, { now: NOW, makeId });
    book = addAddress(book, CAROL, { now: NOW, makeId });
    return book; // selected = addr-3，default = addr-1
  }

  it('删除非选中、非默认项：顺序与选中项不变', () => {
    const book = threeEntries();
    const next = removeAddress(book, 'addr-2');

    expect(next.entries.map((entry) => entry.id)).toEqual(['addr-1', 'addr-3']);
    expect(next.selectedId).toBe('addr-3');
    expect(next.entries[0]!.isDefault).toBe(true);
  });

  it('删除选中项：selectedId 落到剩下的默认项', () => {
    const book = threeEntries();
    const next = removeAddress(book, 'addr-3');

    expect(next.entries.map((entry) => entry.id)).toEqual(['addr-1', 'addr-2']);
    expect(next.selectedId).toBe('addr-1');
  });

  it('删除默认项：剩余第一条提升为默认，选中项保持', () => {
    const book = threeEntries();
    const next = removeAddress(book, 'addr-1');

    expect(next.entries.map((entry) => entry.id)).toEqual(['addr-2', 'addr-3']);
    expect(next.entries.filter((entry) => entry.isDefault)).toHaveLength(1);
    expect(next.entries[0]!.isDefault).toBe(true);
    expect(next.selectedId).toBe('addr-3');
  });

  it('删掉选中的默认项：剩余第一条既成为默认也被选中', () => {
    const book = threeEntries();
    const selectedDefault = selectAddress(book, 'addr-1');
    const next = removeAddress(selectedDefault, 'addr-1');

    expect(next.entries.map((entry) => entry.id)).toEqual(['addr-2', 'addr-3']);
    expect(next.entries[0]!.isDefault).toBe(true);
    expect(next.selectedId).toBe('addr-2');
  });

  it('删除最后一条后回到空簿', () => {
    const book = buildBook(1);
    const next = removeAddress(book, 'addr-1');

    expect(next).toEqual(emptyAddressBook());
    expect(next.selectedId).toBeNull();
  });

  it('找不到 id 时返回原簿', () => {
    const book = threeEntries();
    expect(removeAddress(book, 'missing')).toBe(book);
  });
});

describe('setDefault()', () => {
  function threeEntries(): AddressBook {
    const makeId = makeIdFactory();
    let book = addAddress(emptyAddressBook(), ALICE, { now: NOW, makeId });
    book = addAddress(book, BOB, { now: NOW, makeId });
    book = addAddress(book, CAROL, { now: NOW, makeId });
    return book;
  }

  it('设为默认同时选中，并排到第一位；默认项始终只有一条', () => {
    const book = threeEntries();
    const next = setDefault(book, 'addr-2');

    expect(next.entries.map((entry) => entry.id)).toEqual([
      'addr-2',
      'addr-1',
      'addr-3',
    ]);
    expect(next.entries.filter((entry) => entry.isDefault)).toHaveLength(1);
    expect(next.entries[0]!.isDefault).toBe(true);
    expect(next.selectedId).toBe('addr-2');
    // 设默认不是编辑地址内容，时间戳不变。
    expect(next.entries[0]!.updatedAt).toBe(NOW.toISOString());
  });

  it('已经是默认 + 选中 + 第一位时返回原簿', () => {
    const book = setDefault(threeEntries(), 'addr-1');
    expect(setDefault(book, 'addr-1')).toBe(book);
  });

  it('找不到 id 时返回原簿', () => {
    const book = threeEntries();
    expect(setDefault(book, 'missing')).toBe(book);
  });
});

describe('selectAddress()', () => {
  it('切换选中地址，不改变顺序与默认项', () => {
    const book = buildBook(3); // selected = addr-3
    const next = selectAddress(book, 'addr-2');

    expect(next.selectedId).toBe('addr-2');
    expect(next.entries.map((entry) => entry.id)).toEqual([
      'addr-1',
      'addr-2',
      'addr-3',
    ]);
    expect(next.entries[0]!.isDefault).toBe(true);
  });

  it('选中已选中的项或找不到 id 时返回原簿', () => {
    const book = buildBook(2); // selected = addr-2
    expect(selectAddress(book, 'addr-2')).toBe(book);
    expect(selectAddress(book, 'missing')).toBe(book);
  });
});

describe('parseAddressBook()：坏数据永不抛', () => {
  it('null / 空串 / 非 JSON / 非对象 / version 不对 / entries 不是数组 → 空簿', () => {
    const invalidInputs: Array<string | null> = [
      null,
      '',
      '{',
      'null',
      '[]',
      '"text"',
      '42',
      '{"entries":[]}',
      '{"version":2,"entries":[]}',
      '{"version":"1","entries":[]}',
      '{"version":1,"entries":{}}',
      '{"version":1,"entries":[],"selectedId":"x"}',
    ];

    for (const raw of invalidInputs) {
      expect(() => parseAddressBook(raw)).not.toThrow();
      expect(parseAddressBook(raw)).toEqual(emptyAddressBook());
    }
  });

  it('合法簿可原样往返', () => {
    const book = buildBook(3);
    expect(parseAddressBook(JSON.stringify(book))).toEqual(book);
  });

  it('部分坏条目只丢该条，好条目保留', () => {
    const parsed = parseAddressBook(
      rawBook({
        version: 1,
        entries: [
          entryJson(),
          entryJson({
            id: 'good-2',
            name: '陳大文',
            phone: '0987654321',
            address: '台中市西區公益路 2 號',
            email: null,
            isDefault: false,
          }),
          { id: 'missing-fields' },
          null,
          'nope',
          entryJson({
            id: 'bad-name',
            name: '名'.repeat(RECIPIENT_MAX_LENGTHS.name + 1),
          }),
          entryJson({
            id: 'bad-phone',
            phone: '0'.repeat(RECIPIENT_MAX_LENGTHS.phone + 1),
          }),
          entryJson({
            id: 'bad-address',
            address: '址'.repeat(RECIPIENT_MAX_LENGTHS.address + 1),
          }),
          entryJson({
            id: 'bad-email',
            email: 'a'.repeat(RECIPIENT_MAX_LENGTHS.email + 1),
          }),
          entryJson({ id: 'bad-email-type', email: 123 }),
          entryJson({ id: 'bad-default', isDefault: 'yes' }),
          entryJson({ id: 'bad-created', createdAt: '' }),
          entryJson({ id: 'bad-updated', updatedAt: 42 }),
          entryJson({ id: 'bad-name-type', name: 7 }),
        ],
        selectedId: 'good-2',
      }),
    );

    expect(parsed.entries.map((entry) => entry.id)).toEqual([
      'entry-1',
      'good-2',
    ]);
    expect(parsed.selectedId).toBe('good-2');
    expect(parsed.entries.filter((entry) => entry.isDefault)).toHaveLength(1);
  });

  it('没有默认项时第一条被提升为默认', () => {
    const parsed = parseAddressBook(
      rawBook({
        version: 1,
        entries: [
          entryJson({ isDefault: false }),
          entryJson({ id: 'entry-2', isDefault: false }),
        ],
        selectedId: 'entry-2',
      }),
    );

    expect(parsed.entries[0]!.id).toBe('entry-1');
    expect(parsed.entries[0]!.isDefault).toBe(true);
    expect(parsed.entries[1]!.isDefault).toBe(false);
    expect(parsed.selectedId).toBe('entry-2');
  });

  it('多个默认项只保留第一个，并提到最前', () => {
    const parsed = parseAddressBook(
      rawBook({
        version: 1,
        entries: [
          entryJson({ id: 'entry-1', isDefault: false }),
          entryJson({ id: 'entry-2', isDefault: true }),
          entryJson({ id: 'entry-3', isDefault: true }),
        ],
        selectedId: 'entry-1',
      }),
    );

    expect(parsed.entries.map((entry) => entry.id)).toEqual([
      'entry-2',
      'entry-1',
      'entry-3',
    ]);
    expect(parsed.entries.map((entry) => entry.isDefault)).toEqual([
      true,
      false,
      false,
    ]);
  });

  it('默认项不在第一位时被提到最前', () => {
    const parsed = parseAddressBook(
      rawBook({
        version: 1,
        entries: [
          entryJson({ id: 'entry-1', isDefault: false }),
          entryJson({ id: 'entry-2', isDefault: false }),
          entryJson({ id: 'entry-3', isDefault: true }),
        ],
        selectedId: 'entry-3',
      }),
    );

    expect(parsed.entries[0]!.id).toBe('entry-3');
    expect(parsed.selectedId).toBe('entry-3');
  });

  it('selectedId 缺失 / 类型不对 / 指向被丢弃的条目时回落到默认项', () => {
    const entries = [
      entryJson({ isDefault: true }),
      entryJson({ id: 'entry-2', isDefault: false }),
    ];

    const missing = parseAddressBook(rawBook({ version: 1, entries }));
    const wrongType = parseAddressBook(
      rawBook({ version: 1, entries, selectedId: 42 }),
    );
    const dangling = parseAddressBook(
      rawBook({ version: 1, entries, selectedId: 'ghost' }),
    );

    for (const parsed of [missing, wrongType, dangling]) {
      expect(parsed.selectedId).toBe('entry-1');
    }
  });

  it('重复 id 只保留第一条', () => {
    const parsed = parseAddressBook(
      rawBook({
        version: 1,
        entries: [
          entryJson({ id: 'same', name: '第一条' }),
          entryJson({ id: 'same', name: '第二条' }),
        ],
        selectedId: 'same',
      }),
    );

    expect(parsed.entries).toHaveLength(1);
    expect(parsed.entries[0]!.name).toBe('第一条');
  });

  it('缺 Email 字段、时间戳非字符串的条目被丢弃', () => {
    const missingEmail = entryJson({ id: 'no-email' });
    delete missingEmail.email;

    const parsed = parseAddressBook(
      rawBook({
        version: 1,
        entries: [
          entryJson(),
          missingEmail,
          entryJson({ id: 'bad-time', createdAt: null }),
        ],
        selectedId: 'entry-1',
      }),
    );

    expect(parsed.entries.map((entry) => entry.id)).toEqual(['entry-1']);
  });

  it('条目数超过上限的存储视为整体损坏，回空簿（story 23「超量」）', () => {
    const entries = Array.from({ length: ADDRESS_BOOK_MAX + 1 }, (_, index) =>
      entryJson({ id: `entry-${index}`, isDefault: index === 0 }),
    );

    expect(
      parseAddressBook(rawBook({ version: 1, entries, selectedId: 'entry-0' })),
    ).toEqual(emptyAddressBook());
  });

  it('恰好 10 条可以解析', () => {
    const entries = Array.from({ length: ADDRESS_BOOK_MAX }, (_, index) =>
      entryJson({ id: `entry-${index}`, isDefault: index === 0 }),
    );

    const parsed = parseAddressBook(
      rawBook({ version: 1, entries, selectedId: 'entry-4' }),
    );

    expect(parsed.entries).toHaveLength(ADDRESS_BOOK_MAX);
    expect(parsed.selectedId).toBe('entry-4');
  });

  it('空 entries 回空簿', () => {
    expect(
      parseAddressBook(rawBook({ version: 1, entries: [], selectedId: null })),
    ).toEqual(emptyAddressBook());
  });
});

describe('不可变性与拒绝语义', () => {
  it('成功操作不修改入参（冻结输入不抛）', () => {
    const book = deepFreeze(buildBook(2));
    const input = deepFreeze<AddressInput>({ ...CAROL });

    expect(() =>
      addAddress(book, input, { now: NOW, makeId: () => 'addr-new' }),
    ).not.toThrow();
    expect(() => updateAddress(book, 'addr-1', input, { now: LATER })).not.toThrow();
    expect(() => removeAddress(book, 'addr-1')).not.toThrow();
    expect(() => setDefault(book, 'addr-2')).not.toThrow();
    expect(() => selectAddress(book, 'addr-1')).not.toThrow();
    expect(book.entries).toHaveLength(2);
    expect(book.selectedId).toBe('addr-2');
  });

  it('被拒绝的操作返回原对象引用，调用方可用 === 判断', () => {
    const book = buildBook(2);

    expect(addAddress(book, { ...ALICE, name: '' })).toBe(book);
    expect(updateAddress(book, 'missing', ALICE)).toBe(book);
    expect(removeAddress(book, 'missing')).toBe(book);
    expect(setDefault(book, 'missing')).toBe(book);
    expect(selectAddress(book, 'missing')).toBe(book);
  });
});
