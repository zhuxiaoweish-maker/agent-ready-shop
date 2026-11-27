/**
 * 地址簿存储层单测（spec 0003 T2 / D-23）。
 *
 * 用注入的内存 Storage 代替 jsdom：验证 key、存取往返、坏数据回退、
 * quota / SecurityError 被吞、SSR（没有 window）空簿，以及 setItem 抛错
 * 不影响读取路径。真实浏览器 / jsdom 不参与。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addAddress,
  emptyAddressBook,
  type AddressBook,
} from './address-book';
import {
  ADDRESS_BOOK_STORAGE_KEY,
  isStorageAvailable,
  loadAddressBook,
  saveAddressBook,
  type AddressBookStorage,
} from './address-book-storage';

const NOW = new Date('2026-11-27T09:00:00.000Z');

function buildBook(): AddressBook {
  const makeId = (() => {
    let sequence = 0;
    return () => `addr-${++sequence}`;
  })();

  let book = addAddress(
    emptyAddressBook(),
    {
      name: '王小明',
      phone: '0912345678',
      address: '台北市信義區松高路 1 號 3 樓',
      email: 'alice@example.com',
    },
    { now: NOW, makeId },
  );
  book = addAddress(
    book,
    {
      name: '陳大文',
      phone: '0987654321',
      address: '台中市西區公益路 2 號',
      email: null,
    },
    { now: NOW, makeId },
  );
  return book;
}

function createMemoryStorage(initialRaw: string | null = null) {
  const data = new Map<string, string>();
  if (initialRaw !== null) {
    data.set(ADDRESS_BOOK_STORAGE_KEY, initialRaw);
  }

  return {
    data,
    getItem: vi.fn((key: string): string | null => data.get(key) ?? null),
    setItem: vi.fn((key: string, value: string): void => {
      data.set(key, value);
    }),
    removeItem: vi.fn((key: string): void => {
      data.delete(key);
    }),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ADDRESS_BOOK_STORAGE_KEY', () => {
  it('固定为 shepherd.address-book.v1（D-23）', () => {
    expect(ADDRESS_BOOK_STORAGE_KEY).toBe('shepherd.address-book.v1');
  });
});

describe('saveAddressBook() / loadAddressBook()', () => {
  it('写入固定 key 并可原样读回', () => {
    const book = buildBook();
    const storage = createMemoryStorage();

    expect(saveAddressBook(book, storage)).toBe(true);
    expect(storage.setItem).toHaveBeenCalledTimes(1);
    expect(storage.setItem).toHaveBeenCalledWith(
      ADDRESS_BOOK_STORAGE_KEY,
      JSON.stringify(book),
    );
    expect(loadAddressBook(storage)).toEqual(book);
  });

  it('没存过时返回空簿', () => {
    const storage = createMemoryStorage();
    expect(loadAddressBook(storage)).toEqual(emptyAddressBook());
  });

  it('存入损坏 JSON 时返回空簿，不抛', () => {
    const storage = createMemoryStorage('{');
    expect(() => loadAddressBook(storage)).not.toThrow();
    expect(loadAddressBook(storage)).toEqual(emptyAddressBook());
  });

  it('存入整体形状不对的数据时返回空簿', () => {
    const storage = createMemoryStorage('{"version":2,"entries":[]}');
    expect(loadAddressBook(storage)).toEqual(emptyAddressBook());
  });

  it('存入部分坏条目时只丢坏条目（委托 parseAddressBook）', () => {
    const good = buildBook().entries[0]!;
    const storage = createMemoryStorage(
      JSON.stringify({
        version: 1,
        entries: [good, { id: 'broken' }],
        selectedId: good.id,
      }),
    );

    const loaded = loadAddressBook(storage);
    expect(loaded.entries).toHaveLength(1);
    expect(loaded.selectedId).toBe(good.id);
  });

  it('getItem 抛 SecurityError 时返回空簿', () => {
    const storage: AddressBookStorage = {
      getItem() {
        throw new DOMException('denied', 'SecurityError');
      },
      setItem() {},
      removeItem() {},
    };

    expect(() => loadAddressBook(storage)).not.toThrow();
    expect(loadAddressBook(storage)).toEqual(emptyAddressBook());
  });

  it('setItem 抛 quota 时返回 false，但读取路径仍然可用', () => {
    const raw = JSON.stringify(buildBook());
    const storage: AddressBookStorage = {
      getItem: () => raw,
      setItem() {
        throw new DOMException('quota exceeded', 'QuotaExceededError');
      },
      removeItem() {},
    };

    expect(saveAddressBook(buildBook(), storage)).toBe(false);
    expect(loadAddressBook(storage)).toEqual(buildBook());
  });

  it('显式传入 null storage 等同于没有存储', () => {
    const book = buildBook();

    expect(loadAddressBook(null)).toEqual(emptyAddressBook());
    expect(saveAddressBook(book, null)).toBe(false);
    expect(isStorageAvailable(null)).toBe(false);
  });
});

describe('isStorageAvailable()', () => {
  it('可读写时返回 true，并清掉探测键', () => {
    const storage = createMemoryStorage();

    expect(isStorageAvailable(storage)).toBe(true);
    expect(storage.setItem).toHaveBeenCalledTimes(1);
    expect(storage.setItem).toHaveBeenCalledWith(
      `${ADDRESS_BOOK_STORAGE_KEY}.probe`,
      '1',
    );
    expect(storage.removeItem).toHaveBeenCalledWith(
      `${ADDRESS_BOOK_STORAGE_KEY}.probe`,
    );
    expect(storage.data.size).toBe(0);
  });

  it('setItem 抛 quota 时返回 false', () => {
    const storage: AddressBookStorage = {
      getItem: () => null,
      setItem() {
        throw new DOMException('quota exceeded', 'QuotaExceededError');
      },
      removeItem() {},
    };

    expect(isStorageAvailable(storage)).toBe(false);
  });
});

describe('SSR：没有 window 的运行时', () => {
  it('加载返回空簿、保存返回 false、可用性 false，且都不抛', () => {
    expect(typeof window).toBe('undefined');

    expect(() => loadAddressBook()).not.toThrow();
    expect(loadAddressBook()).toEqual(emptyAddressBook());
    expect(saveAddressBook(buildBook())).toBe(false);
    expect(isStorageAvailable()).toBe(false);
  });
});

describe('浏览器默认路径：window.localStorage', () => {
  it('省略 storage 参数时读写 window.localStorage', () => {
    const storage = createMemoryStorage();
    vi.stubGlobal('window', { localStorage: storage });

    const book = buildBook();
    expect(saveAddressBook(book)).toBe(true);
    expect(loadAddressBook()).toEqual(book);
    expect(isStorageAvailable()).toBe(true);
  });

  it('window.localStorage 的 getter 抛 SecurityError 时退回空簿', () => {
    vi.stubGlobal(
      'window',
      Object.defineProperty({}, 'localStorage', {
        get() {
          throw new DOMException('denied', 'SecurityError');
        },
      }),
    );

    expect(loadAddressBook()).toEqual(emptyAddressBook());
    expect(saveAddressBook(buildBook())).toBe(false);
    expect(isStorageAvailable()).toBe(false);
  });
});
