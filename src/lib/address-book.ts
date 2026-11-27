/**
 * Address Book（地址簿）的纯逻辑：本机保存的收货地址集合（D-23 / spec 0003）。
 *
 * 边界：
 * - 只存本装置，不涉及账号、网络与数据库。本模块不碰 DOM / localStorage，
 *   唯一的存储边界在 `address-book-storage.ts`，所以这里可以在 SSR、Node
 *   测试与浏览器里直接调用。
 * - 字段沿用 `RecipientDto`（D-10）：姓名 / 手机 / 地址必填，Email 选填；
 *   长度上限只从 `RECIPIENT_MAX_LENGTHS` 取，不另立规则。刻意不做手机号
 *   与地址格式校验——没有真实物流，格式校验是伪需求。
 * - 不读系统时钟、不读随机源：`addAddress` / `updateAddress` 允许注入
 *   `now: Date`，`addAddress` 允许注入 `makeId`；不注入时才分别退回
 *   `new Date()` 与 `crypto.randomUUID()`（非安全上下文没有 randomUUID 时
 *   退回时间戳+随机数，地址簿不因 http 访问而无法新增）。测试因此可复现。
 *
 * 不变量（所有导出操作都维持）：
 * - `1 <= entries.length <= ADDRESS_BOOK_MAX` 时恰好一条 `isDefault: true`，
 *   且它排在数组第一位（story 14：常用的一条排最前）；空簿没有默认项。
 * - 非空簿的 `selectedId` 一定指向 `entries` 里的一条；空簿为 `null`。
 * - 不修改入参。被拒绝的操作返回**原对象引用**，调用方可用
 *   `next === prev` 判断「没有变化」（React 也会因此跳过重渲染）。
 *
 * 失败语义（刻意不抛）：
 * - 满额、重复（`name + phone + address` 三栏完全相同）、字段为空或超长、
 *   不存在的 id：返回原簿，不写入坏数据。
 * - 不做地址正規化：只有 trim 掉字段首尾空白（与 recipient schema 一致），
 *   不做全半角、邮递区号或大小写转换。
 * - `parseAddressBook` 永不抛：整体坏掉（非 JSON / 非对象 / version 不对 /
 *   entries 非数组 / 条数超上限）返回空簿；单条坏掉只丢该条。
 */

import { RECIPIENT_MAX_LENGTHS } from '../contracts/recipient';

/** 存储格式版本。未来迁移时靠它分派；目前只接受 1。 */
export const ADDRESS_BOOK_VERSION = 1 as const;

/** 地址簿上限（D-23）。 */
export const ADDRESS_BOOK_MAX = 10;

export interface AddressBookEntry {
  id: string;
  name: string;
  phone: string;
  address: string;
  email: string | null;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AddressBook {
  version: typeof ADDRESS_BOOK_VERSION;
  entries: AddressBookEntry[];
  selectedId: string | null;
}

/** 用户可编辑的地址内容（新增与编辑共用）。 */
export interface AddressInput {
  name: string;
  phone: string;
  address: string;
  email?: string | null;
}

export interface AddAddressOptions {
  /** 是否同时设为默认。空簿的第一条无论传什么都成为默认。 */
  isDefault?: boolean;
  /** 可注入的当前时间；默认 `new Date()`。 */
  now?: Date;
  /** 可注入的 id 生成器；默认 `crypto.randomUUID()`。 */
  makeId?: () => string;
}

export interface UpdateAddressOptions {
  /** 可注入的当前时间；默认 `new Date()`。 */
  now?: Date;
}

type AddressFields = Pick<AddressBookEntry, 'name' | 'phone' | 'address' | 'email'>;

/** 空簿工厂。每次返回新对象，避免调用方共享可变状态。 */
export function emptyAddressBook(): AddressBook {
  return { version: ADDRESS_BOOK_VERSION, entries: [], selectedId: null };
}

/**
 * 新增一条地址。
 *
 * - 成功时新条目被选中（刚填的地址就是这次要用的地址）。
 * - `isDefault` 为 true 或簿为空时，新条目成为唯一默认项并排到最前，
 *   其余条目的默认标记被清掉。
 * - 满额 / 重复 / 字段非法时返回原簿（原引用）。
 */
export function addAddress(
  book: AddressBook,
  input: AddressInput,
  options: AddAddressOptions = {},
): AddressBook {
  const fields = normalizeFields(input);
  if (fields === null) return book;
  if (book.entries.length >= ADDRESS_BOOK_MAX) return book;
  if (book.entries.some((entry) => isSameAddress(fields, entry))) return book;

  const timestamp = (options.now ?? new Date()).toISOString();
  const id = (options.makeId ?? defaultMakeId)();
  const isDefault = options.isDefault === true || book.entries.length === 0;
  const entry: AddressBookEntry = {
    id,
    ...fields,
    isDefault,
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  const entries = isDefault
    ? [
        entry,
        ...book.entries.map((existing) =>
          existing.isDefault ? { ...existing, isDefault: false } : existing,
        ),
      ]
    : [...book.entries, entry];

  return { version: ADDRESS_BOOK_VERSION, entries, selectedId: id };
}

/**
 * 编辑一条地址；id 不变，`createdAt` / `isDefault` 不变，`updatedAt` 刷新。
 *
 * `input` 是整条地址的完整内容（不是部分 patch）：省略 `email` 或传空串
 * 表示清空 Email。成功后选中项不变。找不到 / 字段非法 / 与另一条重复时
 * 返回原簿（原引用）。
 */
export function updateAddress(
  book: AddressBook,
  id: string,
  input: AddressInput,
  options: UpdateAddressOptions = {},
): AddressBook {
  const fields = normalizeFields(input);
  if (fields === null) return book;

  const index = book.entries.findIndex((entry) => entry.id === id);
  if (index === -1) return book;

  const duplicated = book.entries.some(
    (entry, entryIndex) =>
      entryIndex !== index && isSameAddress(fields, entry),
  );
  if (duplicated) return book;

  const timestamp = (options.now ?? new Date()).toISOString();
  const entries = book.entries.map((entry, entryIndex) =>
    entryIndex === index
      ? { ...entry, ...fields, updatedAt: timestamp }
      : entry,
  );

  return { ...book, entries };
}

/**
 * 删除一条地址。
 *
 * - 删的是选中项：`selectedId` 落到剩余条目里的默认项，没有默认项则第一条；
 *   删光则 `null`。
 * - 删的是默认项：剩余第一条被提升为默认（维持「非空簿恰好一条默认」）。
 * - 找不到 id：返回原簿（原引用）。
 */
export function removeAddress(book: AddressBook, id: string): AddressBook {
  const index = book.entries.findIndex((entry) => entry.id === id);
  if (index === -1) return book;

  const removed = book.entries[index];
  if (removed === undefined) return book;

  const remaining = book.entries.filter((_, entryIndex) => entryIndex !== index);
  if (remaining.length === 0) return emptyAddressBook();

  const entries = removed.isDefault
    ? remaining.map((entry, entryIndex) =>
        entryIndex === 0
          ? { ...entry, isDefault: true }
          : entry.isDefault
            ? { ...entry, isDefault: false }
            : entry,
      )
    : remaining;

  const selectedExists =
    book.selectedId !== null &&
    entries.some((entry) => entry.id === book.selectedId);
  const fallbackId =
    entries.find((entry) => entry.isDefault)?.id ?? entries[0]?.id ?? null;
  const selectedId =
    removed.id === book.selectedId || !selectedExists
      ? fallbackId
      : book.selectedId;

  return { version: ADDRESS_BOOK_VERSION, entries, selectedId };
}

/**
 * 把某条设为唯一默认项，同时选中它，并排到最前（story 14）。
 * 已经是「默认 + 选中 + 第一位」时返回原簿（原引用）；找不到 id 同。
 */
export function setDefault(book: AddressBook, id: string): AddressBook {
  const index = book.entries.findIndex((entry) => entry.id === id);
  if (index === -1) return book;

  const target = book.entries[index];
  if (target === undefined) return book;
  if (target.isDefault && index === 0 && book.selectedId === id) return book;

  const rest = book.entries
    .filter((_, entryIndex) => entryIndex !== index)
    .map((entry) =>
      entry.isDefault ? { ...entry, isDefault: false } : entry,
    );
  const entries = [{ ...target, isDefault: true }, ...rest];

  return { version: ADDRESS_BOOK_VERSION, entries, selectedId: id };
}

/**
 * 切换选中地址。不会改变默认标记与顺序。
 * 找不到 id 或本来就选中它时返回原簿（原引用）。
 */
export function selectAddress(book: AddressBook, id: string): AddressBook {
  if (!book.entries.some((entry) => entry.id === id)) return book;
  if (book.selectedId === id) return book;
  return { ...book, selectedId: id };
}

/** 清空整本地址簿，返回空簿。存储层的清理由调用方 save 空簿完成。 */
export function clearAddressBook(): AddressBook {
  return emptyAddressBook();
}

/**
 * 解析 localStorage 里读出的原始字符串，永不抛。
 *
 * - `null` / 空串 / 非 JSON / 顶层不是对象 / `version !== 1` /
 *   `entries` 不是数组：空簿。
 * - 单条字段缺失、类型不对、必填为空、超长、Email 类型不对、时间戳不是
 *   非空字符串：只丢弃该条。
 * - 逐条校验后有效条目超过 `ADDRESS_BOOK_MAX`：视为整体超量损坏，空簿
 *   （story 23 的「超量」；坏条目已经先被丢掉，不会因为垃圾条目多而误杀
 *   整本簿）。
 * - 重复 id 只保留第一条；默认项只保留一个并提到最前；没有默认项时把
 *   第一条提升为默认。
 * - `selectedId` 缺失、类型不对或指向被丢弃的条目：回落到默认项。
 */
export function parseAddressBook(raw: string | null): AddressBook {
  if (raw === null) return emptyAddressBook();

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return emptyAddressBook();
  }

  if (!isRecord(value)) return emptyAddressBook();
  if (value.version !== ADDRESS_BOOK_VERSION) return emptyAddressBook();
  if (!Array.isArray(value.entries)) return emptyAddressBook();

  const seenIds = new Set<string>();
  const parsed: AddressBookEntry[] = [];
  for (const candidate of value.entries) {
    const entry = parseEntry(candidate);
    if (entry === null || seenIds.has(entry.id)) continue;
    seenIds.add(entry.id);
    parsed.push(entry);
    // 只对「通过校验的条目」计数：坏条目已经被丢掉，不扩大它的影响。
    if (parsed.length > ADDRESS_BOOK_MAX) return emptyAddressBook();
  }

  if (parsed.length === 0) return emptyAddressBook();

  const defaultIndex = parsed.findIndex((entry) => entry.isDefault);
  const defaultEntry = defaultIndex >= 0 ? parsed[defaultIndex] : parsed[0];
  if (defaultEntry === undefined) return emptyAddressBook();

  const entries: AddressBookEntry[] = [
    { ...defaultEntry, isDefault: true },
    ...parsed
      .filter((entry) => entry.id !== defaultEntry.id)
      .map((entry) =>
        entry.isDefault ? { ...entry, isDefault: false } : entry,
      ),
  ];

  const selectedId =
    typeof value.selectedId === 'string' &&
    entries.some((entry) => entry.id === value.selectedId)
      ? value.selectedId
      : defaultEntry.id;

  return { version: ADDRESS_BOOK_VERSION, entries, selectedId };
}

/** 逐字段验证一条来自存储的 entry；任何一项不合格就整条丢弃。 */
function parseEntry(value: unknown): AddressBookEntry | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== 'string' || value.id.trim() === '') return null;
  if (typeof value.name !== 'string') return null;
  if (typeof value.phone !== 'string') return null;
  if (typeof value.address !== 'string') return null;
  if (typeof value.isDefault !== 'boolean') return null;
  if (typeof value.createdAt !== 'string' || value.createdAt.trim() === '') {
    return null;
  }
  if (typeof value.updatedAt !== 'string' || value.updatedAt.trim() === '') {
    return null;
  }

  const email = value.email;
  if (email !== null && typeof email !== 'string') return null;

  const fields = normalizeFields({
    name: value.name,
    phone: value.phone,
    address: value.address,
    email,
  });
  if (fields === null) return null;

  return {
    id: value.id,
    ...fields,
    isDefault: value.isDefault,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
  };
}

function normalizeFields(input: AddressInput): AddressFields | null {
  if (typeof input.name !== 'string') return null;
  if (typeof input.phone !== 'string') return null;
  if (typeof input.address !== 'string') return null;
  if (input.email !== undefined && input.email !== null) {
    if (typeof input.email !== 'string') return null;
  }

  const name = input.name.trim();
  const phone = input.phone.trim();
  const address = input.address.trim();
  const email = (input.email ?? '').trim();

  if (name === '' || phone === '' || address === '') return null;
  if (name.length > RECIPIENT_MAX_LENGTHS.name) return null;
  if (phone.length > RECIPIENT_MAX_LENGTHS.phone) return null;
  if (address.length > RECIPIENT_MAX_LENGTHS.address) return null;
  if (email.length > RECIPIENT_MAX_LENGTHS.email) return null;

  return {
    name,
    phone,
    address,
    email: email === '' ? null : email,
  };
}

/** 去重只看三栏（spec 明确不做地址正規化）。 */
function isSameAddress(fields: AddressFields, entry: AddressBookEntry): boolean {
  return (
    fields.name === entry.name &&
    fields.phone === entry.phone &&
    fields.address === entry.address
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function defaultMakeId(): string {
  const cryptoApi = globalThis.crypto;
  if (typeof cryptoApi?.randomUUID === 'function') {
    return cryptoApi.randomUUID();
  }
  // 非安全上下文（例如手机经 LAN http 打开）没有 randomUUID：
  // 地址簿最多 10 条，时间戳 + 随机后缀的碰撞概率可忽略。
  const suffix = Math.random().toString(36).slice(2, 10);
  return `addr-${Date.now().toString(36)}-${suffix}`;
}
