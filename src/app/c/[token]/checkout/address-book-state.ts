'use client';

/**
 * 下单页的地址簿客户端状态（D-23）。
 *
 * 边界：
 * - 所有 localStorage 读写都经 `address-book-storage.ts`，所有不变量（默认项、
 *   选中项、上限、去重）都经 `address-book.ts` 的纯函数；这个 hook 只负责
 *   「载入 / 提交后写回 / React 状态」。
 * - 服务端首屏不读存储：初始 `hydrated = false`，`useEffect` 里才载入。
 *   SSR 安全由 `address-book-storage.ts` 的 `typeof window` 判断兜住；SSR 与
 *   hydration 首帧都渲染同一份 loading 模型，不会 mismatch。
 * - 存储不可用时不退回其他表单（D-24）：地址簿留在内存里增删改选，写入失败
 *   被 `saveAddressBook` 吞掉，成交路径不受影响。
 * - 操作返回「数据是否真的变了」，表单据此决定关闭还是提示保存失败；写入
 *   失败（配额/隐私模式）不会抛，内存里仍然生效，不挡成交。
 */

import { useEffect, useState } from 'react';
import {
  type AddressBook,
  type AddressInput,
  addAddress,
  clearAddressBook,
  emptyAddressBook,
  removeAddress,
  selectAddress,
  setDefault,
  updateAddress,
} from '../../../../lib/address-book';
import {
  loadAddressBook,
  saveAddressBook,
} from '../../../../lib/address-book-storage';

export interface CheckoutAddressBookController {
  /** false = 首帧尚未读 localStorage；页面显示「地址載入中…」。 */
  hydrated: boolean;
  book: AddressBook;
  /** 以下操作返回「数据是否真的变了」；重复/满额/找不到 id 时为 false。 */
  select: (id: string) => boolean;
  create: (input: AddressInput, isDefault?: boolean) => boolean;
  update: (id: string, input: AddressInput, makeDefault?: boolean) => boolean;
  remove: (id: string) => boolean;
  makeDefault: (id: string) => boolean;
  clear: () => void;
}

export function useCheckoutAddressBook(): CheckoutAddressBookController {
  const [hydrated, setHydrated] = useState(false);
  const [book, setBook] = useState<AddressBook>(() => emptyAddressBook());

  useEffect(() => {
    // 只在挂载后读一次：服务端首屏与 hydration 首帧都不碰 localStorage。
    setBook(loadAddressBook());
    setHydrated(true);
  }, []);

  function commit(next: AddressBook): boolean {
    if (next === book) return false;
    saveAddressBook(next);
    setBook(next);
    return true;
  }

  function select(id: string): boolean {
    return commit(selectAddress(book, id));
  }

  function create(input: AddressInput, isDefault = false): boolean {
    return commit(addAddress(book, input, { isDefault }));
  }

  function update(
    id: string,
    input: AddressInput,
    makeDefault = false,
  ): boolean {
    const updated = updateAddress(book, id, input);
    if (updated === book) return false;
    // T2 的 updateAddress 不改默认项；表单勾了「設為預設」时再走同一个
    // setDefault，不在 UI 里另写一套默认转移逻辑。
    const next = makeDefault ? setDefault(updated, id) : updated;
    saveAddressBook(next);
    setBook(next);
    return true;
  }

  function remove(id: string): boolean {
    return commit(removeAddress(book, id));
  }

  function makeDefault(id: string): boolean {
    return commit(setDefault(book, id));
  }

  function clear() {
    const next = clearAddressBook();
    saveAddressBook(next);
    setBook(next);
  }

  return {
    hydrated,
    book,
    select,
    create,
    update,
    remove,
    makeDefault,
    clear,
  };
}
