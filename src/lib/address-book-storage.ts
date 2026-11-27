/**
 * 地址簿的存储边界（D-23）：全仓库唯一直接碰 `localStorage` 的模块。
 *
 * 设计约束：
 * - SSR 安全：`typeof window === 'undefined'` 时所有读操作返回空簿，写操作
 *   返回 `false`，模块顶层不访问 `window`。
 * - 永不因为存储不可用而抛：浏览器禁用存储（SecurityError）、配额满
 *   （QuotaExceededError）、隐私模式写入失败都被 `try/catch` 吞掉；
 *   读写失败只会让地址簿退回「空 / 不持久化」，不挡结账（story 20、23）。
 * - 可注入：三个函数都接受可选 `storage`，测试传内存 mock 即可，不依赖
 *   jsdom。省略参数 = 使用 `window.localStorage`；显式传 `null` = 当作
 *   没有存储（用于 SSR 断言与「存储不可用」分支）。
 * - 数据格式只在 `address-book.ts` 定义：这里只负责 key、序列化与异常边界；
 *   读出字符串一律交给 `parseAddressBook`，它保证坏数据不会抛。
 */

import {
  type AddressBook,
  emptyAddressBook,
  parseAddressBook,
} from './address-book';

/** localStorage key（D-23）。版本在 key 与 payload 里各留一次迁移点。 */
export const ADDRESS_BOOK_STORAGE_KEY = 'shepherd.address-book.v1';

/**
 * 存储的最小接口。真实 `Storage` 天然满足；测试用 Map 实现即可。
 * `removeItem` 只用于 `isStorageAvailable` 的探测键清理，可省略。
 */
export interface AddressBookStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

/**
 * 探测当前装置是否能真正写入 localStorage。
 *
 * 只判断「有没有 window」不够：Safari 隐私模式与禁用 cookie 的浏览器里
 * `window.localStorage` 可能取得到、`setItem` 却抛 SecurityError / Quota。
 * 因此用一次 set + remove 探测；失败返回 false。结账页自 D-24 起不再
 * 据此退回手动填写（那条路径已删除）：地址簿留在内存，写入失败被吞掉。
 */
export function isStorageAvailable(
  storage?: AddressBookStorage | null,
): boolean {
  const target = storage === undefined ? browserStorage() : storage;
  if (target === null) return false;

  const probeKey = `${ADDRESS_BOOK_STORAGE_KEY}.probe`;
  try {
    target.setItem(probeKey, '1');
    target.removeItem?.(probeKey);
    return true;
  } catch {
    return false;
  }
}

/**
 * 读取地址簿。
 *
 * - 没有 window（SSR）或显式传 `null`：空簿。
 * - 没有存过 / 读取出错（SecurityError 等）：空簿。
 * - 存过但内容坏掉：交给 `parseAddressBook` 逐条校验，坏条目丢弃，
 *   整体坏掉回空簿。
 */
export function loadAddressBook(
  storage?: AddressBookStorage | null,
): AddressBook {
  const target = storage === undefined ? browserStorage() : storage;
  if (target === null) return emptyAddressBook();

  try {
    return parseAddressBook(target.getItem(ADDRESS_BOOK_STORAGE_KEY));
  } catch {
    return emptyAddressBook();
  }
}

/**
 * 保存地址簿，返回是否写入成功。
 *
 * 失败（没有 window、SecurityError、QuotaExceededError、JSON 序列化失败）
 * 返回 `false` 而不是抛错：调用方可以照常成交，只是这次地址不会留下。
 */
export function saveAddressBook(
  book: AddressBook,
  storage?: AddressBookStorage | null,
): boolean {
  const target = storage === undefined ? browserStorage() : storage;
  if (target === null) return false;

  try {
    target.setItem(ADDRESS_BOOK_STORAGE_KEY, JSON.stringify(book));
    return true;
  } catch {
    return false;
  }
}

/** 取浏览器 localStorage；SSR 或访问本身被拒绝时返回 null。 */
function browserStorage(): AddressBookStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
